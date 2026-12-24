export type ProviderKind = 'openrouter' | 'tokenrouter' | 'custom'

/** A brain profile. API keys are only ever placed in drafts in the renderer. */
export interface ProviderProfile {
  id: string
  name: string
  kind: ProviderKind
  baseUrl: string
  model: string
  apiKey?: string
  hasKey?: boolean
  preferLowLatency: boolean
  lowReasoning: boolean
}

export interface AppSettings {
  activeProfileId: string
  profiles: ProviderProfile[]
  captureWidth: number
  confirmSeconds: number
  maxSteps: number
  customInstructions: string
}

export interface Capability {
  id: string
  label: string
  ok: boolean
  detail: string
  fix?: string
}

export type SessionStatus = 'idle' | 'ready' | 'running' | 'review' | 'paused' | 'error'

export interface TranscriptLine {
  id: number
  role: 'user' | 'agent' | 'system' | 'action' | 'result'
  text: string
  at: number
}

export interface ReviewState {
  id: string
  summary: string
  deadline: number
  totalMs: number
}

export interface StepMetric {
  step: number
  latencyMs: number
  ttftMs: number | null
  firstActionMs: number | null
  totalMs: number
  actions: number
  changed: boolean
}

export interface SessionSnapshot {
  armed: boolean
  status: SessionStatus
  goal: string
  step: number
  actions: number
  lastLatencyMs: number | null
  p50: number | null
  p95: number | null
  transcript: TranscriptLine[]
  review: ReviewState | null
  metrics: StepMetric[]
  notice: string | null
  awaitingReply: boolean
  profileName: string
}

export interface SessionRecord {
  id: string
  at: number
  goal: string
  profileName: string
  outcome: 'done' | 'asked' | 'stopped' | 'error' | 'limit'
  steps: number
  actions: number
  p50: number | null
  p95: number | null
  durationMs: number
}

export interface FrameInfo {
  dataUrl: string
  width: number
  height: number
  seq: number
  version: number
  at: number
}

export type PreviewFrame = FrameInfo

export interface ModelOption {
  id: string
  name: string
  context?: number
  promptPrice?: string
  completionPrice?: string
  image: boolean
  modalitiesKnown: boolean
}

export interface OverlayItem {
  id: string
  kind: 'point' | 'circle' | 'arrow' | 'label'
  x: number
  y: number
  x2?: number
  y2?: number
  r?: number
  text?: string
}

export interface OverlayState {
  width: number
  height: number
  items: OverlayItem[]
}

export interface AppState {
  version: string
  platform: string
  sessionType: 'x11' | 'wayland' | 'unknown'
  driver: 'x11' | 'wayland' | 'none'
  capabilities: Capability[]
  settings: AppSettings
  snapshot: SessionSnapshot
  history: SessionRecord[]
}

export interface TestResult {
  ok: boolean
  message: string
}

export interface ModelsResult extends TestResult {
  models: ModelOption[]
}

export interface ActionResult {
  ok: boolean
  message?: string
}

export const PREFS_DEFAULTS = {
  captureWidth: 1280,
  confirmSeconds: 5,
  maxSteps: 25
} as const

export function defaultSettings(): AppSettings {
  return {
    activeProfileId: 'openrouter',
    profiles: [
      {
        id: 'openrouter',
        name: 'OpenRouter',
        kind: 'openrouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        model: 'openai/gpt-6.1-terra',
        preferLowLatency: true,
        lowReasoning: true,
        hasKey: false
      },
      {
        id: 'tokenrouter',
        name: 'TokenRouter',
        kind: 'tokenrouter',
        baseUrl: 'https://api.tokenrouter.io/v1',
        model: '',
        preferLowLatency: false,
        lowReasoning: false,
        hasKey: false
      }
    ],
    captureWidth: PREFS_DEFAULTS.captureWidth,
    confirmSeconds: PREFS_DEFAULTS.confirmSeconds,
    maxSteps: PREFS_DEFAULTS.maxSteps,
    customInstructions: ''
  }
}

export function idleSnapshot(profileName = ''): SessionSnapshot {
  return {
    armed: false,
    status: 'idle',
    goal: '',
    step: 0,
    actions: 0,
    lastLatencyMs: null,
    p50: null,
    p95: null,
    transcript: [],
    review: null,
    metrics: [],
    notice: null,
    awaitingReply: false,
    profileName
  }
}
