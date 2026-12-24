import { spawn } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { join } from 'node:path'
import { screen } from 'electron'
import type { ActionCommand } from '../../shared/dsl'
import type { Capability, FrameInfo } from '../../shared/types'
import { xdotoolChord, wtypeArgs, ydotoolKeyArgs } from '../chords'
import type { CaptureService } from '../capture'

export type SessionKind = 'x11' | 'wayland' | 'unknown'
export type DriverMode = 'x11' | 'wayland' | 'none'

export function findInPath(bin: string, env: NodeJS.ProcessEnv = process.env): string | null {
  for (const dir of (env.PATH ?? '').split(':')) {
    if (dir.trim() === '') continue
    const candidate = join(dir, bin)
    try {
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {
      // Keep looking.
    }
  }
  return null
}

export function detectSession(env: NodeJS.ProcessEnv = process.env): SessionKind {
  const type = (env.XDG_SESSION_TYPE ?? '').toLowerCase()
  if (type === 'wayland' || Boolean(env.WAYLAND_DISPLAY)) return 'wayland'
  if (type === 'x11' || Boolean(env.DISPLAY)) return 'x11'
  return 'unknown'
}

/** Run Electron under XWayland when a Wayland session has no Wayland input tools. */
export function shouldForceX11(env: NodeJS.ProcessEnv = process.env): boolean {
  if (detectSession(env) !== 'wayland') return false
  if (env.SKYDIVE_FORCE_X11 === '1') return true
  return findInPath('ydotool', env) === null && findInPath('wtype', env) === null
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function run(bin: string, args: string[], options: { timeoutMs?: number; input?: string } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let done = false
    const finish = (error: Error | null): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(stdout)
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        // Already gone.
      }
      finish(new Error(`${bin} timed out`))
    }, options.timeoutMs ?? 6000)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('error', (error) => finish(new Error(`${bin}: ${error.message}`)))
    child.on('close', (code) => {
      if (code === 0) finish(null)
      else finish(new Error((stderr.trim() || `${bin} exited with code ${String(code)}`).slice(0, 300)))
    })
    child.stdin.end(options.input ?? '', 'utf8')
  })
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value))
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Linux desktop operations: input through xdotool on X11/XWayland, or
 * ydotool (with wtype where available) on Wayland. All arguments are passed as
 * arrays to spawn — model output never reaches a shell.
 */
export class LinuxDesktop {
  readonly sessionType: SessionKind
  readonly mode: DriverMode
  private readonly hasXdotool: boolean
  private readonly hasWmctrl: boolean
  private readonly hasYdotool: boolean
  private readonly hasWtype: boolean

  constructor(private readonly capture: CaptureService) {
    this.sessionType = detectSession()
    this.hasXdotool = findInPath('xdotool') !== null
    this.hasWmctrl = findInPath('wmctrl') !== null
    this.hasYdotool = findInPath('ydotool') !== null
    this.hasWtype = findInPath('wtype') !== null
    if (this.sessionType === 'wayland' && this.hasYdotool) {
      this.mode = 'wayland'
    } else if (this.hasXdotool) {
      this.mode = 'x11'
    } else if (this.sessionType === 'wayland' && (this.hasYdotool || this.hasWtype)) {
      this.mode = 'wayland'
    } else {
      this.mode = 'none'
    }
  }

  capabilities(): Capability[] {
    const capabilities: Capability[] = []
    const sessionDetail =
      this.sessionType === 'x11'
        ? `X11 / XWayland session (DISPLAY=${process.env.DISPLAY ?? ''})`
        : this.sessionType === 'wayland'
          ? 'Wayland session detected'
          : 'No DISPLAY or WAYLAND_DISPLAY was found'
    capabilities.push({
      id: 'session',
      label: 'Display session',
      ok: this.sessionType !== 'unknown',
      detail: sessionDetail,
      fix: this.sessionType === 'unknown' ? 'Run Skydive inside a graphical Linux desktop session.' : undefined
    })
    capabilities.push({
      id: 'capture',
      label: 'Screen capture',
      ok: this.sessionType !== 'unknown',
      detail:
        this.sessionType === 'wayland'
          ? 'Electron captures the primary display; approve the screen-sharing portal dialog if one appears.'
          : 'The primary display is captured continuously while a session is armed. Nothing is written to disk.',
      fix: this.sessionType === 'unknown' ? 'Start Skydive from a terminal inside your desktop session.' : undefined
    })
    if (this.mode === 'x11') {
      capabilities.push({
        id: 'input',
        label: 'Mouse and keyboard',
        ok: this.hasXdotool,
        detail: this.hasXdotool
          ? 'xdotool drives clicks, typing, keys, dragging and scrolling.'
          : 'xdotool was not found in PATH.',
        fix: this.hasXdotool ? undefined : 'sudo apt install xdotool'
      })
      capabilities.push({
        id: 'windows',
        label: 'Window switching',
        ok: this.hasXdotool,
        detail: this.hasWmctrl
          ? 'focus "title" uses wmctrl; alt+Tab works through xdotool.'
          : 'focus "title" falls back to xdotool search; install wmctrl for better window matching.',
        fix: this.hasXdotool ? (this.hasWmctrl ? undefined : 'sudo apt install wmctrl') : 'sudo apt install xdotool'
      })
    } else if (this.mode === 'wayland') {
      capabilities.push({
        id: 'input',
        label: 'Mouse and keyboard',
        ok: this.hasYdotool,
        detail: this.hasYdotool
          ? `ydotool handles mouse input${this.hasWtype ? '; wtype handles typing and key chords.' : '; typing and keys use ydotool (install wtype for more reliable chords).'}`
          : 'ydotool was not found in PATH; Wayland needs it for mouse input.',
        fix: this.hasYdotool ? undefined : 'sudo apt install ydotool wtype (and make sure ydotoold is running)'
      })
      capabilities.push({
        id: 'windows',
        label: 'Window switching',
        ok: true,
        detail: 'Use key alt+Tab in commands. focus "title" is not available under Wayland.'
      })
    } else {
      capabilities.push({
        id: 'input',
        label: 'Mouse and keyboard',
        ok: false,
        detail: this.hasXdotool
          ? 'xdotool is installed, but no supported display session was detected.'
          : 'Install xdotool, or ydotool + wtype on Wayland.',
        fix: 'sudo apt install xdotool wmctrl'
      })
      capabilities.push({
        id: 'windows',
        label: 'Window switching',
        ok: false,
        detail: 'Needs a graphical session and xdotool.',
        fix: 'sudo apt install xdotool wmctrl'
      })
    }
    return capabilities
  }

  async latestFrame(): Promise<FrameInfo> {
    const frame = await this.capture.latestFrame()
    if (!frame) throw new Error('No screen frame is available yet.')
    return frame
  }

  async waitForChange(sinceVersion: number, timeoutMs: number): Promise<{ changed: boolean; frame: FrameInfo }> {
    const changed = await this.capture.waitForChange(sinceVersion, timeoutMs)
    const frame = await this.latestFrame()
    return { changed, frame }
  }

  async execute(action: ActionCommand): Promise<{ ok: boolean; note: string }> {
    try {
      if (action.kind === 'wait') {
        const ms = clamp(Math.round(action.ms), 0, 5000)
        await sleep(ms)
        return { ok: true, note: `Waited ${ms} ms.` }
      }
      if (this.mode === 'none') return { ok: false, note: 'No input driver is available. Install xdotool (or ydotool on Wayland).' }
      if (action.kind === 'key') {
        return this.mode === 'wayland' ? await this.waylandKey(action.chord) : await this.x11Key(action.chord)
      }
      if (action.kind === 'type') {
        return this.mode === 'wayland' ? await this.waylandType(action.text) : await this.x11Type(action.text)
      }
      if (action.kind === 'focus') {
        if (this.mode !== 'x11') return { ok: false, note: 'focus is not available under Wayland; use key alt+Tab to switch windows.' }
        return await this.x11Focus(action.title)
      }
      if (this.mode === 'wayland') return await this.waylandPointer(action)
      return await this.x11Pointer(action)
    } catch (error) {
      return { ok: false, note: error instanceof Error ? error.message : String(error) }
    }
  }

  mapPoint(frameX: number, frameY: number): { x: number; y: number } {
    const bounds = screen.getPrimaryDisplay().bounds
    const size = this.capture.lastSize()
    const fw = Math.max(1, size?.width ?? bounds.width)
    const fh = Math.max(1, size?.height ?? bounds.height)
    const x = bounds.x + (frameX / fw) * bounds.width
    const y = bounds.y + (frameY / fh) * bounds.height
    return {
      x: clamp(Math.round(x), bounds.x, bounds.x + bounds.width - 1),
      y: clamp(Math.round(y), bounds.y, bounds.y + bounds.height - 1)
    }
  }

  /** Converts a frame pixel to a point relative to the primary display (overlay/window coords). */
  mapToDisplay(frameX: number, frameY: number): { x: number; y: number } {
    const bounds = screen.getPrimaryDisplay().bounds
    const size = this.capture.lastSize()
    const fw = Math.max(1, size?.width ?? bounds.width)
    const fh = Math.max(1, size?.height ?? bounds.height)
    return {
      x: clamp((frameX / fw) * bounds.width, 0, bounds.width - 1),
      y: clamp((frameY / fh) * bounds.height, 0, bounds.height - 1)
    }
  }

  async activeWindowTitle(): Promise<string | null> {
    if (this.mode !== 'x11' || !this.hasXdotool) return null
    try {
      const out = await run('xdotool', ['getactivewindow', 'getwindowname'], { timeoutMs: 1500 })
      const title = out.trim()
      return title === '' ? null : title.slice(0, 200)
    } catch {
      return null
    }
  }

  async getActiveWindowId(): Promise<string | null> {
    if (this.mode !== 'x11' || !this.hasXdotool) return null
    try {
      const out = (await run('xdotool', ['getactivewindow'], { timeoutMs: 1200 })).trim()
      return /^\d+$/.test(out) ? out : null
    } catch {
      return null
    }
  }

  async focusWindowId(windowId: string): Promise<void> {
    if (this.mode !== 'x11' || !this.hasXdotool || !/^\d+$/.test(windowId)) return
    try {
      await run('xdotool', ['windowactivate', '--sync', windowId], { timeoutMs: 1500 })
    } catch {
      // Restoring focus is best-effort; the next command can use focus or alt+Tab.
    }
  }

  private async x11Pointer(action: Exclude<ActionCommand, { kind: 'wait' | 'key' | 'type' | 'focus' }>): Promise<{ ok: boolean; note: string }> {
    if (!this.hasXdotool) return { ok: false, note: 'xdotool was not found in PATH.' }
    if (action.kind === 'move') {
      const point = this.mapPoint(action.x, action.y)
      await run('xdotool', ['mousemove', String(point.x), String(point.y)])
      return { ok: true, note: 'Pointer moved.' }
    }
    if (action.kind === 'click') {
      const point = this.mapPoint(action.x, action.y)
      const code = action.button === 'right' ? '3' : action.button === 'middle' ? '2' : '1'
      await run('xdotool', [
        'mousemove',
        String(point.x),
        String(point.y),
        'click',
        '--repeat',
        String(action.count),
        '--delay',
        '70',
        code
      ])
      return { ok: true, note: action.count === 2 ? 'Double-clicked.' : `Clicked ${action.button}.` }
    }
    if (action.kind === 'drag') {
      const from = this.mapPoint(action.x1, action.y1)
      const to = this.mapPoint(action.x2, action.y2)
      await run('xdotool', [
        'mousemove',
        String(from.x),
        String(from.y),
        'mousedown',
        '1',
        'mousemove',
        '--sync',
        String(to.x),
        String(to.y),
        'mouseup',
        '1'
      ])
      return { ok: true, note: 'Dragged.' }
    }
    const point = this.mapPoint(action.x, action.y)
    const stepsY = action.dy === 0 ? 0 : clamp(Math.round(Math.abs(action.dy) / 100), 1, 20)
    const stepsX = action.dx === 0 ? 0 : clamp(Math.round(Math.abs(action.dx) / 100), 1, 20)
    if (stepsY === 0 && stepsX === 0) return { ok: true, note: 'Nothing to scroll.' }
    let last = ''
    if (stepsY > 0) {
      last = await run('xdotool', [
        'mousemove',
        String(point.x),
        String(point.y),
        'click',
        '--repeat',
        String(stepsY),
        '--delay',
        '12',
        action.dy > 0 ? '5' : '4'
      ])
    }
    if (stepsX > 0) {
      last = await run('xdotool', [
        'mousemove',
        String(point.x),
        String(point.y),
        'click',
        '--repeat',
        String(stepsX),
        '--delay',
        '12',
        action.dx > 0 ? '7' : '6'
      ])
    }
    void last
    return { ok: true, note: 'Scrolled.' }
  }

  private async waylandPointer(action: Exclude<ActionCommand, { kind: 'wait' | 'key' | 'type' | 'focus' }>): Promise<{ ok: boolean; note: string }> {
    if (!this.hasYdotool) return { ok: false, note: 'ydotool was not found in PATH.' }
    const move = async (x: number, y: number): Promise<void> => {
      const point = this.mapPoint(x, y)
      await run('ydotool', ['mousemove', '--absolute', '-x', String(point.x), '-y', String(point.y)])
    }
    if (action.kind === 'move') {
      await move(action.x, action.y)
      return { ok: true, note: 'Pointer moved.' }
    }
    if (action.kind === 'click') {
      await move(action.x, action.y)
      const mask = action.button === 'right' ? '0xC1' : action.button === 'middle' ? '0xC2' : '0xC0'
      for (let i = 0; i < action.count; i += 1) {
        await run('ydotool', ['click', mask])
        if (i + 1 < action.count) await sleep(70)
      }
      return { ok: true, note: action.count === 2 ? 'Double-clicked.' : `Clicked ${action.button}.` }
    }
    if (action.kind === 'drag') {
      await move(action.x1, action.y1)
      await run('ydotool', ['mousedown', '0xC0'])
      try {
        await move(action.x2, action.y2)
      } finally {
        await run('ydotool', ['mouseup', '0xC0'])
      }
      return { ok: true, note: 'Dragged.' }
    }
    await move(action.x, action.y)
    const unitsY = action.dy === 0 ? 0 : Math.sign(action.dy) * clamp(Math.round(Math.abs(action.dy) / 100), 1, 20)
    const unitsX = action.dx === 0 ? 0 : Math.sign(action.dx) * clamp(Math.round(Math.abs(action.dx) / 100), 1, 20)
    if (unitsY === 0 && unitsX === 0) return { ok: true, note: 'Nothing to scroll.' }
    await run('ydotool', ['mousemove', '--wheel', '-x', String(-unitsX), '-y', String(-unitsY)])
    return { ok: true, note: 'Scrolled.' }
  }

  private async x11Type(text: string): Promise<{ ok: boolean; note: string }> {
    if (!this.hasXdotool) return { ok: false, note: 'xdotool was not found in PATH.' }
    await run('xdotool', ['type', '--clearmodifiers', '--delay', '0', '--file', '-'], {
      input: text,
      timeoutMs: Math.max(6000, text.length * 40)
    })
    return { ok: true, note: `Typed ${text.length} character${text.length === 1 ? '' : 's'}.` }
  }

  private async waylandType(text: string): Promise<{ ok: boolean; note: string }> {
    if (this.hasWtype) {
      try {
        await run('wtype', ['--', text], { timeoutMs: Math.max(6000, text.length * 40) })
        return { ok: true, note: `Typed ${text.length} character${text.length === 1 ? '' : 's'}.` }
      } catch {
        // Fall through to ydotool type below.
      }
    }
    if (!this.hasYdotool) return { ok: false, note: 'Install wtype or ydotool to type on Wayland.' }
    await run('ydotool', ['type', '--', text], { timeoutMs: Math.max(6000, text.length * 40) })
    return { ok: true, note: `Typed ${text.length} character${text.length === 1 ? '' : 's'}.` }
  }

  private async x11Key(chord: string): Promise<{ ok: boolean; note: string }> {
    if (!this.hasXdotool) return { ok: false, note: 'xdotool was not found in PATH.' }
    const normalized = xdotoolChord(chord)
    if (!normalized) return { ok: false, note: `Unsupported key chord "${chord}".` }
    await run('xdotool', ['key', '--clearmodifiers', normalized])
    return { ok: true, note: `Pressed ${chord}.` }
  }

  private async waylandKey(chord: string): Promise<{ ok: boolean; note: string }> {
    if (this.hasWtype) {
      const args = wtypeArgs(chord)
      if (args) {
        await run('wtype', args)
        return { ok: true, note: `Pressed ${chord}.` }
      }
    }
    if (this.hasYdotool) {
      const args = ydotoolKeyArgs(chord)
      if (args) {
        await run('ydotool', args)
        return { ok: true, note: `Pressed ${chord}.` }
      }
    }
    return { ok: false, note: `Unsupported key chord "${chord}" on Wayland.` }
  }

  private async x11Focus(title: string): Promise<{ ok: boolean; note: string }> {
    if (!this.hasXdotool) return { ok: false, note: 'xdotool was not found in PATH.' }
    const query = title.trim().toLowerCase()
    if (query === '') return { ok: false, note: 'focus needs a window title.' }
    if (this.hasWmctrl) {
      try {
        const listing = await run('wmctrl', ['-l'], { timeoutMs: 2000 })
        for (const line of listing.split('\n')) {
          const match = line.match(/^(\S+)\s+\S+\s+\S+\s+(.*)$/)
          if (!match) continue
          const id = match[1] ?? ''
          const windowTitle = match[2] ?? ''
          if (windowTitle.toLowerCase().includes(query)) {
            await run('wmctrl', ['-ia', id], { timeoutMs: 2000 })
            return { ok: true, note: `Focused "${windowTitle.slice(0, 60)}".` }
          }
        }
      } catch {
        // Try xdotool search below.
      }
    }
    try {
      const found = await run('xdotool', ['search', '--onlyvisible', '--name', escapeRegex(title)], { timeoutMs: 2000 })
      const id = found
        .split('\n')
        .map((line) => line.trim())
        .find((line) => /^\d+$/.test(line))
      if (id) {
        await run('xdotool', ['windowactivate', '--sync', id], { timeoutMs: 2000 })
        return { ok: true, note: `Focused a window matching "${title.slice(0, 40)}".` }
      }
    } catch {
      // Reported below.
    }
    return { ok: false, note: `No window title contains "${title.slice(0, 60)}".` }
  }
}
