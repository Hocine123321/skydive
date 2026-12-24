import type {
  ActionResult,
  AppSettings,
  AppState,
  ModelOption,
  ModelsResult,
  OverlayState,
  PreviewFrame,
  ProviderProfile,
  SessionSnapshot,
  TestResult
} from './types'

/** The API the preload script exposes to the renderer as `window.skydive`. */
export interface SkydiveBridge {
  getState(): Promise<AppState>
  saveSettings(settings: AppSettings): Promise<AppState>

  testProfile(profile: ProviderProfile): Promise<TestResult>
  testVision(profile: ProviderProfile): Promise<TestResult>
  listModels(profile: ProviderProfile): Promise<ModelsResult>

  arm(prefill?: string): Promise<ActionResult>
  disarm(): Promise<void>
  openComposer(prefill?: string): Promise<void>
  hideComposer(): Promise<void>
  submit(text: string): Promise<void>
  steer(text: string): Promise<void>
  approve(): Promise<void>
  decline(): Promise<void>
  pause(): Promise<void>
  resume(): Promise<void>
  stopTask(): Promise<void>
  showDeck(): Promise<void>
  hideDeck(): Promise<void>

  onSession(callback: (snapshot: SessionSnapshot) => void): () => void
  onPreview(callback: (frame: PreviewFrame) => void): () => void
  onComposerPrefill(callback: (text: string) => void): () => void
  onOverlay(callback: (state: OverlayState) => void): () => void
}

export type { AppSettings, AppState, ModelOption, ModelsResult, OverlayState, PreviewFrame, ProviderProfile, SessionSnapshot, TestResult, ActionResult }
