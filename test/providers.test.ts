import { describe, expect, it } from 'vitest'
import {
  apiRoot,
  buildChatBody,
  listProviderModels,
  parseSseLine,
  streamChat,
  testConnection,
  testVision
} from '../src/main/providers'
import type { ProviderProfile } from '../src/shared/types'
import type { ChatMessage } from '../src/shared/prompt'

const profile: ProviderProfile = {
  id: 'openrouter',
  name: 'OpenRouter',
  kind: 'openrouter',
  baseUrl: 'https://openrouter.ai/api/v1/',
  model: 'openai/gpt-6.1-terra',
  preferLowLatency: true,
  lowReasoning: true
}

const messages: ChatMessage[] = [
  { role: 'system', content: 'Be brief.' },
  { role: 'user', content: 'Say OK.' }
]

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

function sseResponse(parts: string[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part))
      controller.close()
    }
  })
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

describe('provider request shape', () => {
  it('normalises API roots', () => {
    expect(apiRoot('https://openrouter.ai/api/v1/')).toBe('https://openrouter.ai/api/v1')
    expect(apiRoot('https://example.test/v1/chat/completions')).toBe('https://example.test/v1')
    expect(apiRoot('https://example.test/v1/models')).toBe('https://example.test/v1')
  })

  it('adds OpenRouter low-latency preferences only for OpenRouter', () => {
    const openrouter = buildChatBody(profile, messages, { stream: true })
    expect(openrouter).toMatchObject({
      model: 'openai/gpt-6.1-terra',
      stream: true,
      provider: { sort: 'latency' },
      reasoning: { effort: 'low' }
    })
    const custom = buildChatBody({ ...profile, kind: 'custom' }, messages, { stream: true })
    expect(custom.provider).toBeUndefined()
    expect(custom.reasoning).toBeUndefined()
  })
})

describe('SSE streaming', () => {
  it('parses data lines and ignores comments', () => {
    expect(parseSseLine(': keepalive')).toBeNull()
    expect(parseSseLine('data: [DONE]')).toEqual({ done: true })
    expect(parseSseLine('data: {"choices":[{"delta":{"content":"hi"}}]}')).toEqual({ done: false, text: 'hi' })
    expect(() => parseSseLine('data: {"error":{"message":"boom"}}')).toThrow(/boom/)
  })

  it('streams deltas even when lines are split across network chunks', async () => {
    const chunks = [
      'data: {"choices":[{"delta":{"content":"click "}}]}\n\ndata: {"choices":[{"delta":{"con',
      'tent":"10 20\\n"}}]}\n\n: OPENROUTER PROCESSING\n\ndata: {"choices":[{"delta":{"content":"done \\"ok\\"\\n"}}]}\n\ndata: [DONE]\n\n'
    ]
    let sentUrl = ''
    let sentInit: RequestInit | undefined
    const fakeFetch: typeof fetch = async (input, init) => {
      sentUrl = String(input)
      sentInit = init
      return sseResponse(chunks)
    }
    let text = ''
    for await (const delta of streamChat(profile, 'sk-test-key', messages, new AbortController().signal, fakeFetch)) {
      text += delta
    }
    expect(text).toBe('click 10 20\ndone "ok"\n')
    expect(sentUrl).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect((sentInit?.headers as Record<string, string>)['Authorization']).toBe('Bearer sk-test-key')
    expect((sentInit?.headers as Record<string, string>)['X-Title']).toBe('Skydive')
  })

  it('accepts a non-streamed JSON reply from a provider that ignored stream:true', async () => {
    const fakeFetch: typeof fetch = async () => jsonResponse({ choices: [{ message: { content: 'done "ok"\n' } }] })
    let text = ''
    for await (const delta of streamChat(profile, 'key', messages, new AbortController().signal, fakeFetch)) text += delta
    expect(text).toBe('done "ok"\n')
  })

  it('turns HTTP errors into readable messages and redacts the key', async () => {
    const fakeFetch: typeof fetch = async () =>
      jsonResponse({ error: { message: 'Incorrect API key provided: sk-secret-123' } }, 401)
    let caught: unknown
    try {
      for await (const _delta of streamChat(profile, 'sk-secret-123', messages, new AbortController().signal, fakeFetch)) {
        // consume
      }
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(Error)
    const message = (caught as Error).message
    expect(message).toMatch(/API key was rejected \(401\)/)
    expect(message).not.toContain('sk-secret-123')
    expect(message).toContain('[redacted]')
  })

  it('fails before calling the network when the profile is incomplete', async () => {
    let called = false
    const fakeFetch: typeof fetch = async () => {
      called = true
      return jsonResponse({})
    }
    await expect(
      (async () => {
        for await (const _delta of streamChat({ ...profile, model: '' }, 'key', messages, new AbortController().signal, fakeFetch)) {
          // consume
        }
      })()
    ).rejects.toThrow(/model ID/)
    expect(called).toBe(false)
  })
})

describe('connection and vision checks', () => {
  it('reports a successful connection', async () => {
    const fakeFetch: typeof fetch = async () => jsonResponse({ choices: [{ message: { content: 'OK' } }] })
    const result = await testConnection(profile, 'key', fakeFetch)
    expect(result.ok).toBe(true)
    expect(result.message).toMatch(/answered/)
  })

  it('passes vision only when the model reads the image in order', async () => {
    const good: typeof fetch = async () => jsonResponse({ choices: [{ message: { content: 'blue, red, yellow' } }] })
    const pass = await testVision(profile, 'key', good)
    expect(pass.ok).toBe(true)

    const blind: typeof fetch = async () => jsonResponse({ choices: [{ message: { content: 'I cannot see images.' } }] })
    const fail = await testVision(profile, 'key', blind)
    expect(fail.ok).toBe(false)
    expect(fail.message).toMatch(/image-capable/)
  })
})

describe('model discovery', () => {
  it('filters to image-capable chat models when the gateway publishes modalities', async () => {
    const fakeFetch: typeof fetch = async () =>
      jsonResponse({
        data: [
          {
            id: 'text/only',
            name: 'Text Only',
            architecture: { input_modalities: ['text'], output_modalities: ['text'] }
          },
          {
            id: 'vision/model',
            name: 'Vision Model',
            context_length: 100000,
            architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
            pricing: { prompt: '0.000001', completion: '0.000005' }
          },
          {
            id: 'video/model',
            name: 'Video Model',
            architecture: { input_modalities: ['text', 'image'], output_modalities: ['video'] }
          }
        ]
      })
    const result = await listProviderModels(profile, 'key', fakeFetch)
    expect(result.ok).toBe(true)
    expect(result.models.map((model) => model.id)).toEqual(['vision/model'])
    expect(result.models[0]).toMatchObject({ image: true, modalitiesKnown: true, promptPrice: '$1.00/M' })
  })

  it('returns plain ids when the gateway publishes no modality metadata', async () => {
    const fakeFetch: typeof fetch = async () => jsonResponse({ data: [{ id: 'auto:latency' }, { id: 'gpt-6.1-terra' }] })
    const result = await listProviderModels({ ...profile, kind: 'tokenrouter' }, 'key', fakeFetch)
    expect(result.ok).toBe(true)
    expect(result.models.map((model) => model.id)).toEqual(['auto:latency', 'gpt-6.1-terra'])
    expect(result.models.every((model) => model.modalitiesKnown === false)).toBe(true)
  })
})
