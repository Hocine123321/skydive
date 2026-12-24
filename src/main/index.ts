import { app, BrowserWindow, globalShortcut, ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import type { AnnotateCommand } from '../shared/dsl'
import {
  idleSnapshot,
  type ActionResult,
  type AppSettings,
  type AppState,
  type FrameInfo,
  type ModelsResult,
  type ProviderProfile,
  type SessionRecord,
  type SessionSnapshot,
  type TestResult
} from '../shared/types'
import { CaptureService } from './capture'
import { LinuxDesktop, shouldForceX11 } from './desktop/linux'
import { assertProfileReady, listProviderModels, streamChat, testConnection, testVision } from './providers'
import { Session, type Brain } from './session'
import { SettingsStore } from './settings'
import {
  COMPOSER_HEIGHT,
  COMPOSER_WIDTH,
  HUD_HEIGHT,
  HUD_REVIEW_HEIGHT,
  OverlayController,
  createComposerWindow,
  createDeckWindow,
  createHudWindow,
  nativeWindowId,
  placeHud,
  placeHudDefault,
  topCenterBounds
} from './views'

app.setName('Skydive')
const isSmoke = process.argv.includes('--smoke')
if (isSmoke || process.env.SKYDIVE_DISABLE_GPU === '1') app.disableHardwareAcceleration()
if (shouldForceX11()) app.commandLine.appendSwitch('ozone-platform', 'x11')

let store: SettingsStore
let capture: CaptureService
let desktop: LinuxDesktop
let overlay: OverlayController

let mainWindow: BrowserWindow | null = null
let hudWindow: BrowserWindow | null = null
let composerWindow: BrowserWindow | null = null
let session: Session | null = null

let armed = false
let lastTargetWindowId: string | null = null
let hudHeight = HUD_HEIGHT
let pollTimer: NodeJS.Timeout | null = null
let previewTimer: NodeJS.Timeout | null = null
let polling = false
let rendererReady = false
let quitting = false

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function activeProfileName(): string {
  return store?.activeProfile()?.name ?? ''
}

function currentSnapshot(): SessionSnapshot {
  return session?.snapshot() ?? idleSnapshot(activeProfileName())
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of [mainWindow, hudWindow, composerWindow]) {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }
}

function ownWindowIds(): Set<string> {
  const ids = new Set<string>()
  for (const win of [mainWindow, hudWindow, composerWindow]) {
    const id = nativeWindowId(win)
    if (id) ids.add(id)
  }
  return ids
}

function desiredHudHeight(snapshot: SessionSnapshot): number {
  return snapshot.review !== null ? HUD_REVIEW_HEIGHT : HUD_HEIGHT
}

function applyHudLayout(snapshot: SessionSnapshot): void {
  const win = hudWindow
  if (!win || win.isDestroyed()) return
  const height = desiredHudHeight(snapshot)
  if (height !== hudHeight) {
    hudHeight = height
    placeHud(win, height)
  }
}

function pushSnapshot(snapshot: SessionSnapshot): void {
  broadcast('session:update', snapshot)
  const win = hudWindow
  if (!win || win.isDestroyed()) return
  if (!armed) {
    if (win.isVisible()) win.hide()
    return
  }
  applyHudLayout(snapshot)
  const composerVisible = composerWindow !== null && !composerWindow.isDestroyed() && composerWindow.isVisible()
  if (!composerVisible && !win.isVisible()) {
    win.showInactive()
    win.setAlwaysOnTop(true, 'screen-saver')
  }
}

function showHud(): void {
  if (!armed || !hudWindow || hudWindow.isDestroyed()) return
  const snapshot = currentSnapshot()
  applyHudLayout(snapshot)
  if (!hudWindow.isVisible()) {
    hudWindow.showInactive()
    hudWindow.setAlwaysOnTop(true, 'screen-saver')
  }
}

async function waitForLoad(win: BrowserWindow): Promise<void> {
  if (win.isDestroyed() || !win.webContents.isLoadingMainFrame()) return
  await new Promise<void>((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      resolve()
    }
    win.webContents.once('did-finish-load', finish)
    win.webContents.once('did-fail-load', finish)
    setTimeout(finish, 2500)
  })
}

function startWatchers(): void {
  if (!pollTimer) {
    pollTimer = setInterval(() => {
      void (async () => {
        if (!armed || polling || desktop.mode !== 'x11') return
        polling = true
        try {
          const active = await desktop.getActiveWindowId()
          if (active && !ownWindowIds().has(active)) lastTargetWindowId = active
        } catch {
          // Polling is best-effort.
        } finally {
          polling = false
        }
      })()
    }, 280)
  }
  if (!previewTimer) {
    previewTimer = setInterval(() => {
      void (async () => {
        if (!armed || !mainWindow || mainWindow.isDestroyed()) return
        if (!mainWindow.isVisible() || mainWindow.isMinimized()) return
        try {
          const frame = await capture.latestFrame()
          if (frame && !mainWindow.isDestroyed()) mainWindow.webContents.send('preview:frame', frame)
        } catch {
          // A preview is optional.
        }
      })()
    }, 700)
  }
}

function stopWatchers(): void {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  if (previewTimer) {
    clearInterval(previewTimer)
    previewTimer = null
  }
}

function resolveActiveBrain(): { profile: ProviderProfile; brain: Brain; apiKey: string } {
  const profile = store.activeProfile()
  if (!profile) throw new Error('Add a brain in the Brains tab first.')
  const apiKey = store.getKey(profile.id)
  if (!apiKey) throw new Error(`Add an API key for ${profile.name} in the Brains tab.`)
  assertProfileReady(profile, apiKey)
  const brain: Brain = {
    name: profile.name,
    stream: (messages, signal) => streamChat(profile, apiKey, messages, signal)
  }
  return { profile, brain, apiKey }
}

function handleAnnotation(command: AnnotateCommand, _frame: FrameInfo): void {
  if (!overlay) return
  if (command.shape === 'clear') {
    overlay.clear()
    return
  }
  if (command.shape === 'point') {
    const point = desktop.mapToDisplay(command.x, command.y)
    overlay.add({ kind: 'point', x: point.x, y: point.y })
    return
  }
  if (command.shape === 'circle') {
    const point = desktop.mapToDisplay(command.x, command.y)
    const bounds = desktop.mapToDisplay(command.x + command.r, command.y)
    overlay.add({ kind: 'circle', x: point.x, y: point.y, r: Math.max(8, Math.abs(bounds.x - point.x)) })
    return
  }
  if (command.shape === 'arrow') {
    const from = desktop.mapToDisplay(command.x1, command.y1)
    const to = desktop.mapToDisplay(command.x2, command.y2)
    overlay.add({ kind: 'arrow', x: from.x, y: from.y, x2: to.x, y2: to.y })
    return
  }
  const point = desktop.mapToDisplay(command.x, command.y)
  overlay.add({ kind: 'label', x: point.x, y: point.y, text: command.text.slice(0, 140) })
}

async function recordFinish(record: Omit<SessionRecord, 'id' | 'at'>): Promise<void> {
  if (!store) return
  await store.addHistory({ id: randomUUID(), at: Date.now(), ...record })
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('history:update', store.getHistory())
  }
}

async function openComposerWindow(prefill?: string): Promise<void> {
  if (!armed) return
  const deckFocused = mainWindow !== null && !mainWindow.isDestroyed() && mainWindow.isFocused()
  if (deckFocused && mainWindow) {
    mainWindow.minimize()
    await delay(150)
  }
  if (desktop.mode === 'x11') {
    const active = await desktop.getActiveWindowId()
    if (active && !ownWindowIds().has(active)) lastTargetWindowId = active
  }
  const win = composerWindow
  if (!win || win.isDestroyed()) return
  await waitForLoad(win)
  if (hudWindow && !hudWindow.isDestroyed() && hudWindow.isVisible()) hudWindow.hide()
  const bounds = topCenterBounds(COMPOSER_WIDTH, COMPOSER_HEIGHT)
  win.setBounds(bounds)
  win.show()
  win.focus()
  win.webContents.send('composer:prefill', prefill ?? '')
}

async function hideComposer(restoreFocus: boolean): Promise<void> {
  const win = composerWindow
  if (win && !win.isDestroyed() && win.isVisible()) win.hide()
  if (armed && restoreFocus && desktop.mode === 'x11' && lastTargetWindowId) {
    await desktop.focusWindowId(lastTargetWindowId)
  }
  if (armed) showHud()
}

async function handleComposerSubmit(text: string): Promise<void> {
  const value = String(text ?? '').trim()
  if (value === '' || !armed || !session) return
  await hideComposer(true)
  session.submit(value)
}

function disarm(showDeckAfter: boolean): void {
  const wasArmed = armed
  armed = false
  stopWatchers()
  if (session) {
    session.destroy()
    session = null
  }
  capture?.stop()
  overlay?.clear()
  if (hudWindow && !hudWindow.isDestroyed() && hudWindow.isVisible()) hudWindow.hide()
  if (composerWindow && !composerWindow.isDestroyed() && composerWindow.isVisible()) composerWindow.hide()
  lastTargetWindowId = null
  if (wasArmed) broadcast('session:update', currentSnapshot())
  if (showDeckAfter) showDeck()
}

async function armSession(prefill?: string): Promise<ActionResult> {
  if (armed) {
    await openComposerWindow(prefill)
    return { ok: true }
  }
  let resolved: ReturnType<typeof resolveActiveBrain>
  try {
    resolved = resolveActiveBrain()
  } catch (error) {
    return { ok: false, message: errorMessage(error) }
  }
  capture.setWidth(store.captureWidth())
  await capture.start(store.captureWidth())
  const frameReady = await capture.ensureFrame(5000)
  if (!frameReady) {
    const detail = capture.error() ?? 'No screen frame arrived in time.'
    capture.stop()
    return { ok: false, message: `Screen capture failed: ${detail}` }
  }

  armed = true
  lastTargetWindowId = null
  hudHeight = HUD_HEIGHT
  if (hudWindow && !hudWindow.isDestroyed()) placeHudDefault(hudWindow)
  const overlayReady = overlay ?? new OverlayController()
  overlay = overlayReady

  session = new Session({
    brain: resolved.brain,
    desktop,
    profileName: resolved.profile.name,
    confirmSeconds: store.confirmSeconds(),
    maxSteps: store.maxSteps(),
    customInstructions: store.customInstructions(),
    callbacks: {
      emit: (snapshot) => pushSnapshot(snapshot),
      onAnnotation: (command, frame) => handleAnnotation(command, frame),
      onFinish: (record) => {
        void recordFinish(record)
      }
    }
  })
  session.arm()
  startWatchers()
  await openComposerWindow(prefill)
  return { ok: true }
}

function showDeck(): void {
  const win = mainWindow
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  win.webContents.send('session:update', currentSnapshot())
}

function hideDeck(): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize()
}

function appState(): AppState {
  const snapshot = currentSnapshot()
  return {
    version: app.getVersion(),
    platform: process.platform,
    sessionType: desktop.sessionType,
    driver: desktop.mode,
    capabilities: desktop.capabilities(),
    settings: store.maskedSettings(),
    snapshot,
    history: store.getHistory()
  }
}

function registerIpc(): void {
  ipcMain.handle('app:getState', () => {
    rendererReady = true
    return appState()
  })

  ipcMain.handle('settings:save', async (_event, incoming: AppSettings) => {
    await store.save(incoming)
    return appState()
  })

  ipcMain.handle('profiles:test', async (_event, draft: ProviderProfile): Promise<TestResult> => {
    const resolved = store.resolveDraft(draft)
    return testConnection(resolved.profile, resolved.apiKey)
  })

  ipcMain.handle('profiles:vision', async (_event, draft: ProviderProfile): Promise<TestResult> => {
    const resolved = store.resolveDraft(draft)
    return testVision(resolved.profile, resolved.apiKey)
  })

  ipcMain.handle('profiles:models', async (_event, draft: ProviderProfile): Promise<ModelsResult> => {
    const resolved = store.resolveDraft(draft)
    return listProviderModels(resolved.profile, resolved.apiKey)
  })

  ipcMain.handle('session:arm', async (_event, prefill?: string): Promise<ActionResult> => armSession(prefill))
  ipcMain.handle('session:disarm', async () => disarm(true))

  ipcMain.handle('composer:open', async (_event, prefill?: string) => openComposerWindow(prefill))
  ipcMain.handle('composer:hide', async () => hideComposer(true))
  ipcMain.handle('composer:submit', async (_event, text: string) => handleComposerSubmit(text))

  ipcMain.handle('session:submit', async (_event, text: string) => {
    session?.submit(String(text ?? ''))
  })
  ipcMain.handle('session:approve', async () => session?.approve())
  ipcMain.handle('session:decline', async () => session?.decline())
  ipcMain.handle('session:pause', async () => session?.pause())
  ipcMain.handle('session:resume', async () => session?.resume())
  ipcMain.handle('session:stop', async () => session?.stopTask())

  ipcMain.handle('deck:show', async () => showDeck())
  ipcMain.handle('deck:hide', async () => hideDeck())
}

function registerShortcuts(): void {
  try {
    globalShortcut.register('CommandOrControl+Shift+Space', () => {
      if (!armed) {
        void armSession().then((result) => {
          if (!result.ok) showDeck()
        })
      } else {
        void openComposerWindow()
      }
    })
    globalShortcut.register('CommandOrControl+Shift+X', () => {
      if (!armed) return
      const status = session?.status ?? 'ready'
      if (status === 'running' || status === 'paused' || status === 'review') session?.stopTask()
      else disarm(true)
    })
  } catch {
    // Global shortcuts are a convenience; HUD buttons still work.
  }
}

function smokeStart(): void {
  let finished = false
  const finish = (code: number): void => {
    if (finished) return
    finished = true
    console.log(code === 0 ? 'SKYDIVE_SMOKE_OK' : 'SKYDIVE_SMOKE_FAIL')
    app.exit(code)
  }
  const timeout = setTimeout(() => finish(1), 25_000)
  const check = setInterval(() => {
    if (rendererReady && mainWindow && !mainWindow.isDestroyed()) {
      clearInterval(check)
      clearTimeout(timeout)
      setTimeout(() => finish(0), 350)
    }
  }, 100)
  mainWindow?.webContents.once('did-fail-load', (_event, code, description) => {
    console.error(`did-fail-load ${code}: ${description}`)
    clearInterval(check)
    clearTimeout(timeout)
    finish(1)
  })
  mainWindow?.webContents.on('render-process-gone', (_event, details) => {
    console.error(`render-process-gone: ${details.reason}`)
    clearInterval(check)
    clearTimeout(timeout)
    finish(1)
  })
}

function cleanup(): void {
  if (quitting) return
  quitting = true
  stopWatchers()
  try {
    globalShortcut.unregisterAll()
  } catch {
    // Nothing to unregister.
  }
  if (session) {
    session.destroy()
    session = null
  }
  armed = false
  capture?.stop()
  overlay?.close()
}

app.on('before-quit', cleanup)

app.whenReady().then(async () => {
  store = new SettingsStore(app.getPath('userData'))
  await store.load()
  capture = new CaptureService()
  desktop = new LinuxDesktop(capture)
  overlay = new OverlayController()
  registerIpc()

  mainWindow = createDeckWindow()
  mainWindow.on('closed', () => {
    mainWindow = null
    if (!isSmoke && !quitting) app.quit()
  })

  if (isSmoke) {
    smokeStart()
    return
  }

  hudWindow = createHudWindow()
  composerWindow = createComposerWindow()
  registerShortcuts()
})

app.on('window-all-closed', () => {
  if (!isSmoke) app.quit()
})
