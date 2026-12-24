import type { ChatMessage, ChatContentPart } from '../shared/prompt'
import type { ModelOption, ModelsResult, ProviderProfile, TestResult } from '../shared/types'
import { TEST_IMAGE_COLORS, visionTestAnswerMatches, visionTestDataUrl } from './testImage'

/**
 * The provider layer is deliberately a single OpenAI-compatible
 * `/chat/completions` client. OpenRouter and TokenRouter both speak it, and
 * the same code works for any custom gateway or local server that does too.
 */

export function apiRoot(baseUrl: string): string {
  return baseUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/(chat\/completions|models|responses)$/i, '')
}

export function isValidBaseUrl(baseUrl: string): boolean {
  try {
    const url = new URL(baseUrl.trim())
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

export function bodyText(content: string | ChatContentPart[]): string {
  if (typeof content === 'string') return content
  return content
    .filter((part): part is Extract<ChatContentPart, { type: 'text' }> => part.type === 'text')
    .map((part) => part.text)
    .join('\n')
}

export function buildChatBody(
  profile: ProviderProfile,
  messages: ChatMessage[],
  options: { stream?: boolean; maxTokens?: number } = {}
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: profile.model.trim(),
    messages,
    stream: options.stream ?? true,
    temperature: 0,
    max_tokens: options.maxTokens ?? 400
  }
  if (profile.kind === 'openrouter') {
    if (profile.preferLowLatency) body.provider = { sort: 'latency' }
    if (profile.lowReasoning) body.reasoning = { effort: 'low' }
  }
  return body
}

function headersFor(profile: ProviderProfile, apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey.trim()}`,
    'Content-Type': 'application/json'
  }
  if (profile.kind === 'openrouter') {
    headers['HTTP-Referer'] = 'https://github.com/Hocine123321/skydive'
    headers['X-Title'] = 'Skydive'
  }
  return headers
}

export function redactKey(message: string, apiKey: string): string {
  const key = apiKey.trim()
  if (!key) return message
  return message.split(key).join('[redacted]')
}

function friendlyStatus(status: number): string {
  if (status === 401) return 'The API key was rejected (401)'
  if (status === 402) return 'The provider account is out of credits (402)'
  if (status === 403) return 'This key is not allowed to use that model (403)'
  if (status === 404) return 'The endpoint or model was not found (404)'
  if (status === 429) return 'The provider rate-limited the request (429)'
  if (status >= 500) return `The provider had a server error (${status})`
  return `The provider returned HTTP ${status}`
}

function errorDetail(raw: string): string {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed === 'object' && parsed !== null) {
      const record = parsed as { error?: unknown; message?: unknown; detail?: unknown }
      if (typeof record.error === 'string') return record.error
      if (typeof record.error === 'object' && record.error !== null) {
        const nested = record.error as { message?: unknown }
        if (typeof nested.message === 'string') return nested.message
      }
      if (typeof record.message === 'string') return record.message
      if (typeof record.detail === 'string') return record.detail
    }
  } catch {
    // Not JSON; fall back to a trimmed raw snippet.
  }
  return raw.replace(/\s+/g, ' ').trim().slice(0, 220)
}

async function describeHttpError(response: Response, apiKey: string): Promise<string> {
  let raw = ''
  try {
    raw = await response.text()
  } catch {
    raw = ''
  }
  const detail = errorDetail(raw)
  const base = friendlyStatus(response.status)
  return redactKey(detail ? `${base}: ${detail}` : `${base}.`, apiKey)
}

export function assertProfileReady(profile: ProviderProfile, apiKey: string): void {
  if (!isValidBaseUrl(profile.baseUrl)) throw new Error('Base URL must start with https:// or http://.')
  if (profile.model.trim() === '') throw new Error('Set a model ID first.')
  if (apiKey.trim() === '') throw new Error('Add an API key first.')
}

interface SseLine {
  done: boolean
  text?: string
}

export function parseSseLine(line: string, apiKey = ''): SseLine | null {
  const trimmed = line.replace(/\r$/, '')
  if (trimmed === '' || trimmed.startsWith(':')) return null
  if (!trimmed.startsWith('data:')) return null
  const payload = trimmed.slice(5).trim()
  if (payload === '') return null
  if (payload === '[DONE]') return { done: true }
  let parsed: unknown
  try {
    parsed = JSON.parse(payload)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const record = parsed as {
    error?: { message?: unknown } | string
    choices?: Array<{
      delta?: { content?: unknown }
      message?: { content?: unknown }
      finish_reason?: unknown
    }>
  }
  if (record.error) {
    const message =
      typeof record.error === 'string'
        ? record.error
        : typeof record.error.message === 'string'
          ? record.error.message
          : 'the provider reported an error'
    throw new Error(redactKey(`Provider stream error: ${message}`, apiKey))
  }
  const choice = record.choices?.[0]
  if (!choice) return null
  const delta = choice.delta?.content ?? choice.message?.content
  if (typeof delta === 'string' && delta.length > 0) return { done: false, text: delta }
  return null
}

export async function* streamChat(
  profile: ProviderProfile,
  apiKey: string,
  messages: ChatMessage[],
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch
): AsyncGenerator<string, void, unknown> {
  assertProfileReady(profile, apiKey)
  const response = await fetchImpl(`${apiRoot(profile.baseUrl)}/chat/completions`, {
    method: 'POST',
    headers: headersFor(profile, apiKey),
    body: JSON.stringify(buildChatBody(profile, messages, { stream: true })),
    signal
  })
  if (!response.ok) throw new Error(await describeHttpError(response, apiKey))

  const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
  if (contentType.includes('application/json')) {
    const parsed = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>
    }
    const content = parsed.choices?.[0]?.message?.content
    if (typeof content === 'string' && content !== '') yield content
    else throw new Error('The provider returned no text.')
    return
  }

  if (!response.body) throw new Error('The provider returned an empty stream.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    let finished = false
    while (!finished) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        const parsed = parseSseLine(line, apiKey)
        if (parsed?.done) {
          finished = true
          break
        }
        if (parsed?.text) yield parsed.text
        newline = buffer.indexOf('\n')
      }
    }
    buffer += decoder.decode()
    if (!finished && buffer.trim() !== '') {
      const parsed = parseSseLine(buffer, apiKey)
      if (parsed?.text) yield parsed.text
    }
  } finally {
    reader.releaseLock()
  }
}

export async function chatOnce(
  profile: ProviderProfile,
  apiKey: string,
  messages: ChatMessage[],
  maxTokens: number,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  assertProfileReady(profile, apiKey)
  const response = await fetchImpl(`${apiRoot(profile.baseUrl)}/chat/completions`, {
    method: 'POST',
    headers: headersFor(profile, apiKey),
    body: JSON.stringify(buildChatBody(profile, messages, { stream: false, maxTokens }))
  })
  if (!response.ok) throw new Error(await describeHttpError(response, apiKey))
  const parsed = (await response.json()) as {
    choices?: Array<{ message?: { content?: unknown } }>
    error?: { message?: unknown } | string
  }
  if (parsed.error) {
    const message =
      typeof parsed.error === 'string'
        ? parsed.error
        : typeof parsed.error.message === 'string'
          ? parsed.error.message
          : 'the provider reported an error'
    throw new Error(redactKey(message, apiKey))
  }
  const content = parsed.choices?.[0]?.message?.content
  if (typeof content !== 'string' || content.trim() === '') throw new Error('The provider returned no text.')
  return content
}

export async function testConnection(
  profile: ProviderProfile,
  apiKey: string,
  fetchImpl: typeof fetch = fetch
): Promise<TestResult> {
  try {
    const started = Date.now()
    await chatOnce(
      profile,
      apiKey,
      [
        { role: 'system', content: 'Reply with exactly: OK' },
        { role: 'user', content: 'Say OK.' }
      ],
      8,
      fetchImpl
    )
    const elapsed = Math.max(1, Date.now() - started)
    return { ok: true, message: `Connected in ${elapsed} ms. ${profile.model.trim()} answered.` }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

export async function testVision(
  profile: ProviderProfile,
  apiKey: string,
  fetchImpl: typeof fetch = fetch
): Promise<TestResult> {
  try {
    const started = Date.now()
    const reply = await chatOnce(
      profile,
      apiKey,
      [
        {
          role: 'system',
          content: 'You are checking whether an image reached you. Answer only from the image.'
        },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Name the three solid square colors in this image from left to right. Answer with only the color names separated by commas. Expected vocabulary: ${TEST_IMAGE_COLORS.join(', ')}.`
            },
            { type: 'image_url', image_url: { url: visionTestDataUrl() } }
          ]
        }
      ],
      24,
      fetchImpl
    )
    const elapsed = Math.max(1, Date.now() - started)
    if (visionTestAnswerMatches(reply)) {
      return { ok: true, message: `Vision passed in ${elapsed} ms — the model read ${TEST_IMAGE_COLORS.join(', ')} in order.` }
    }
    return {
      ok: false,
      message: `The model did not read the test image correctly after ${elapsed} ms. It replied: "${reply.replace(/\s+/g, ' ').trim().slice(0, 120)}". Pick an image-capable model.`
    }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

function pricePerMillion(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric < 0) return undefined
  const perMillion = numeric * 1_000_000
  return `$${perMillion < 0.01 && perMillion > 0 ? perMillion.toFixed(4) : perMillion.toFixed(2)}/M`
}

interface RawModel {
  id?: unknown
  name?: unknown
  context_length?: unknown
  architecture?: {
    input_modalities?: unknown
    output_modalities?: unknown
  }
  pricing?: {
    prompt?: unknown
    completion?: unknown
  }
}

export async function listProviderModels(
  profile: ProviderProfile,
  apiKey: string,
  fetchImpl: typeof fetch = fetch
): Promise<ModelsResult> {
  try {
    if (!isValidBaseUrl(profile.baseUrl)) throw new Error('Base URL must start with https:// or http://.')
    if (apiKey.trim() === '') throw new Error('Add an API key first.')
    const response = await fetchImpl(`${apiRoot(profile.baseUrl)}/models`, {
      method: 'GET',
      headers: headersFor(profile, apiKey)
    })
    if (!response.ok) throw new Error(await describeHttpError(response, apiKey))
    const parsed = (await response.json()) as { data?: unknown }
    if (!Array.isArray(parsed.data)) throw new Error('This provider did not return a model list. Type the model ID instead.')
    const raw = parsed.data as RawModel[]
    const mapped: ModelOption[] = []
    for (const entry of raw) {
      if (typeof entry.id !== 'string' || entry.id === '') continue
      const rawInputs: unknown = entry.architecture?.input_modalities
      const rawOutputs: unknown = entry.architecture?.output_modalities
      const inputs = Array.isArray(rawInputs)
        ? rawInputs.filter((item: unknown): item is string => typeof item === 'string')
        : null
      const outputs = Array.isArray(rawOutputs)
        ? rawOutputs.filter((item: unknown): item is string => typeof item === 'string')
        : null
      const modalitiesKnown = inputs !== null
      const image = inputs ? inputs.includes('image') : false
      if (outputs && !outputs.includes('text')) continue
      mapped.push({
        id: entry.id,
        name: typeof entry.name === 'string' && entry.name.trim() !== '' ? entry.name : entry.id,
        context: typeof entry.context_length === 'number' ? entry.context_length : undefined,
        promptPrice: pricePerMillion(entry.pricing?.prompt),
        completionPrice: pricePerMillion(entry.pricing?.completion),
        image,
        modalitiesKnown
      })
    }
    const anyKnown = mapped.some((model) => model.modalitiesKnown)
    const filtered = anyKnown ? mapped.filter((model) => model.image) : mapped
    filtered.sort((a, b) => a.id.localeCompare(b.id))
    const cap = 400
    return {
      ok: true,
      message:
        filtered.length === 0
          ? 'No image-capable models were listed. Type a model ID manually.'
          : `${filtered.length} model${filtered.length === 1 ? '' : 's'} listed${filtered.length > cap ? ` (showing the first ${cap})` : ''}.`,
      models: filtered.slice(0, cap)
    }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
      models: []
    }
  }
}
