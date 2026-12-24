import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import type { OverlayItem, OverlayState } from '../shared/types'

export type ViewName = 'deck' | 'hud' | 'composer' | 'overlay'

export const HUD_WIDTH = 680
export const HUD_HEIGHT = 78
export const HUD_REVIEW_HEIGHT = 208
export const COMPOSER_WIDTH = 760
export const COMPOSER_HEIGHT = 154
const TOP_MARGIN = 16

export function preloadPath(): string {
  return join(__dirname, '../preload/index.js')
}

export function loadView(win: BrowserWindow, view: ViewName): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(`${devUrl}#${view}`)
  else void win.loadFile(join(__dirname, '../renderer/index.html'), { hash: view })
}

function webPreferences(): Electron.WebPreferences {
  return {
    preload: preloadPath(),
    sandbox: false,
    contextIsolation: true,
    nodeIntegration: false
  }
}

export function createDeckWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1180,
    height: 810,
    minWidth: 940,
    minHeight: 640,
    show: false,
    backgroundColor: '#071018',
    title: 'Skydive',
    autoHideMenuBar: true,
    webPreferences: webPreferences()
  })
  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show()
  })
  loadView(win, 'deck')
  return win
}

export function topCenterBounds(width: number, height: number): { x: number; y: number; width: number; height: number } {
  const bounds = screen.getPrimaryDisplay().bounds
  const w = Math.min(width, Math.max(320, bounds.width - 24))
  return {
    x: bounds.x + Math.round((bounds.width - w) / 2),
    y: bounds.y + TOP_MARGIN,
    width: w,
    height
  }
}

export function createHudWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...topCenterBounds(HUD_WIDTH, HUD_HEIGHT),
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    focusable: false,
    show: false,
    backgroundColor: '#00000000',
    title: 'Skydive HUD',
    webPreferences: webPreferences()
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  try {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  } catch {
    // Not every window manager supports workspaces.
  }
  loadView(win, 'hud')
  return win
}

export function createComposerWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...topCenterBounds(COMPOSER_WIDTH, COMPOSER_HEIGHT),
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    focusable: true,
    show: false,
    backgroundColor: '#00000000',
    title: 'Skydive command bar',
    webPreferences: webPreferences()
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  try {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  } catch {
    // Not every window manager supports workspaces.
  }
  loadView(win, 'composer')
  return win
}

export function placeHud(win: BrowserWindow, height: number): void {
  if (win.isDestroyed()) return
  win.setBounds(topCenterBounds(HUD_WIDTH, height))
}

export function placeComposer(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  win.setBounds(topCenterBounds(COMPOSER_WIDTH, COMPOSER_HEIGHT))
}

export function placeHudDefault(win: BrowserWindow): void {
  if (win.isDestroyed()) return
  win.setBounds(topCenterBounds(HUD_WIDTH, HUD_HEIGHT))
}

/** The X11 window id of an Electron window (used only to tell our own windows apart). */
export function nativeWindowId(win: BrowserWindow | null): string | null {
  if (!win || win.isDestroyed()) return null
  try {
    const handle = win.getNativeWindowHandle()
    if (handle.length >= 4) return String(handle.readUInt32LE(0))
  } catch {
    // Not available on this window manager.
  }
  return null
}

/**
 * A transparent, click-through, always-on-top window over the primary display
 * where guide-mode annotations are drawn. It never takes focus or clicks.
 */
export class OverlayController {
  private win: BrowserWindow | null = null
  private state: OverlayState = { width: 1, height: 1, items: [] }
  private loaded = false
  private nextId = 1

  add(item: Omit<OverlayItem, 'id'>): void {
    const bounds = screen.getPrimaryDisplay().bounds
    this.state = {
      width: bounds.width,
      height: bounds.height,
      items: [...this.state.items, { ...item, id: `ann-${this.nextId++}` }]
    }
    const win = this.ensure()
    if (this.loaded && !win.isDestroyed()) {
      this.send()
      if (!win.isVisible()) {
        win.showInactive()
        win.setAlwaysOnTop(true, 'screen-saver')
      }
    }
  }

  clear(): void {
    const bounds = screen.getPrimaryDisplay().bounds
    this.state = { width: bounds.width, height: bounds.height, items: [] }
    const win = this.win
    if (win && !win.isDestroyed()) {
      if (this.loaded) this.send()
      if (win.isVisible()) win.hide()
    }
  }

  close(): void {
    const win = this.win
    this.win = null
    this.loaded = false
    this.state = { width: 1, height: 1, items: [] }
    if (win && !win.isDestroyed()) win.destroy()
  }

  private ensure(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) return this.win
    const bounds = screen.getPrimaryDisplay().bounds
    const win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      transparent: true,
      frame: false,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      hasShadow: false,
      backgroundColor: '#00000000',
      show: false,
      title: 'Skydive overlay',
      webPreferences: webPreferences()
    })
    win.setIgnoreMouseEvents(true)
    win.setAlwaysOnTop(true, 'screen-saver')
    try {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    } catch {
      // Not every window manager supports workspaces.
    }
    win.webContents.on('did-finish-load', () => {
      if (this.win !== win) return
      this.loaded = true
      this.send()
      if (this.state.items.length > 0 && !win.isDestroyed()) {
        win.showInactive()
        win.setAlwaysOnTop(true, 'screen-saver')
      }
    })
    win.on('closed', () => {
      if (this.win === win) {
        this.win = null
        this.loaded = false
      }
    })
    loadView(win, 'overlay')
    this.win = win
    return win
  }

  private send(): void {
    const win = this.win
    if (!win || win.isDestroyed() || !this.loaded) return
    win.webContents.send('overlay:update', this.state)
  }
}
