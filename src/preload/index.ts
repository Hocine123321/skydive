import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { SkydiveBridge } from '../shared/api'
import type {
  ActionResult,
  AppSettings,
  AppState,
  ModelsResult,
  OverlayState,
  PreviewFrame,
  ProviderProfile,
  SessionSnapshot,
  TestResult
} from '../shared/types'

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T): void => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: SkydiveBridge = {
  getState: () => ipcRenderer.invoke('app:getState') as Promise<AppState>,
  saveSettings: (settings: AppSettings) => ipcRenderer.invoke('settings:save', settings) as Promise<AppState>,

  testProfile: (profile: ProviderProfile) => ipcRenderer.invoke('profiles:test', profile) as Promise<TestResult>,
  testVision: (profile: ProviderProfile) => ipcRenderer.invoke('profiles:vision', profile) as Promise<TestResult>,
  listModels: (profile: ProviderProfile) => ipcRenderer.invoke('profiles:models', profile) as Promise<ModelsResult>,

  arm: (prefill?: string) => ipcRenderer.invoke('session:arm', prefill) as Promise<ActionResult>,
  disarm: () => ipcRenderer.invoke('session:disarm') as Promise<void>,
  openComposer: (prefill?: string) => ipcRenderer.invoke('composer:open', prefill) as Promise<void>,
  hideComposer: () => ipcRenderer.invoke('composer:hide') as Promise<void>,
  submit: (text: string) => ipcRenderer.invoke('composer:submit', text) as Promise<void>,
  steer: (text: string) => ipcRenderer.invoke('session:submit', text) as Promise<void>,
  approve: () => ipcRenderer.invoke('session:approve') as Promise<void>,
  decline: () => ipcRenderer.invoke('session:decline') as Promise<void>,
  pause: () => ipcRenderer.invoke('session:pause') as Promise<void>,
  resume: () => ipcRenderer.invoke('session:resume') as Promise<void>,
  stopTask: () => ipcRenderer.invoke('session:stop') as Promise<void>,
  showDeck: () => ipcRenderer.invoke('deck:show') as Promise<void>,
  hideDeck: () => ipcRenderer.invoke('deck:hide') as Promise<void>,

  onSession: (callback: (snapshot: SessionSnapshot) => void) => subscribe('session:update', callback),
  onPreview: (callback: (frame: PreviewFrame) => void) => subscribe('preview:frame', callback),
  onComposerPrefill: (callback: (text: string) => void) => subscribe('composer:prefill', callback),
  onOverlay: (callback: (state: OverlayState) => void) => subscribe('overlay:update', callback)
}

contextBridge.exposeInMainWorld('skydive', api)
