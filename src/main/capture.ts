import { desktopCapturer, screen } from 'electron'
import type { FrameInfo } from '../shared/types'

const SAMPLE_W = 160
const SAMPLE_H = 90
const TARGET_FPS = 30
const CHANGE_PIXEL_DELTA = 24
const CHANGE_FRACTION = 0.0005
const JPEG_QUALITY = 72

interface InternalFrame {
  jpeg: Buffer
  dataUrl?: string
  width: number
  height: number
  seq: number
  version: number
  at: number
}

interface ChangeWaiter {
  sinceVersion: number
  resolve: (changed: boolean) => void
  timer: NodeJS.Timeout
}

function sampleGrayscale(bitmap: Buffer, width: number, height: number): Uint8Array {
  const sample = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4
      const b = bitmap[offset] ?? 0
      const g = bitmap[offset + 1] ?? 0
      const r = bitmap[offset + 2] ?? 0
      sample[y * width + x] = Math.round(0.299 * r + 0.587 * g + 0.114 * b)
    }
  }
  return sample
}

/**
 * The fraction of sampled pixels that changed noticeably, ignoring the
 * top-centre HUD band. The HUD changes with every caption and must not count
 * as the app responding to an action.
 */
export function changedFraction(previous: Uint8Array, next: Uint8Array, width: number, height: number): number {
  if (previous.length !== next.length) return 1
  let considered = 0
  let changed = 0
  for (let y = 0; y < height; y += 1) {
    const fy = (y + 0.5) / height
    for (let x = 0; x < width; x += 1) {
      const fx = (x + 0.5) / width
      if (fy < 0.18 && fx > 0.21 && fx < 0.79) continue
      const index = y * width + x
      considered += 1
      if (Math.abs((previous[index] ?? 0) - (next[index] ?? 0)) > CHANGE_PIXEL_DELTA) changed += 1
    }
  }
  return considered === 0 ? 0 : changed / considered
}

/**
 * Keeps exactly one fresh frame of the primary display in memory.
 *
 * Frames are captured continuously while a session is armed. Nothing is
 * written to disk: a model step grabs the latest frame without waiting for a
 * new capture, and waitForChange() watches for a real visual response after an
 * action.
 */
export class CaptureService {
  private latest: InternalFrame | null = null
  private running = false
  private timer: NodeJS.Timeout | null = null
  private busy = false
  private seq = 0
  private version = 0
  private previousSample: Uint8Array | null = null
  private previousSize: { width: number; height: number } | null = null
  private targetWidth = 1280
  private lastError: string | null = null
  private waiters: ChangeWaiter[] = []
  private firstFrameWaiters: Array<() => void> = []

  error(): string | null {
    return this.lastError
  }

  /** Pixel dimensions of the latest captured frame, used to map model coordinates. */
  lastSize(): { width: number; height: number } | null {
    return this.latest ? { width: this.latest.width, height: this.latest.height } : null
  }

  setWidth(width: number): void {
    this.targetWidth = Math.max(640, Math.min(1920, Math.round(width)))
  }

  async start(width: number): Promise<void> {
    this.setWidth(width)
    if (this.running) return
    this.running = true
    this.previousSample = null
    this.previousSize = null
    this.lastError = null
    void this.loop()
  }

  stop(): void {
    this.running = false
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer)
      waiter.resolve(false)
    }
    this.waiters = []
    for (const resolve of this.firstFrameWaiters.splice(0)) resolve()
    this.latest = null
    this.previousSample = null
    this.previousSize = null
    this.seq = 0
    this.version = 0
  }

  ensureFrame(timeoutMs: number): Promise<boolean> {
    if (this.latest) return Promise.resolve(true)
    if (!this.running) return Promise.resolve(false)
    return new Promise<boolean>((resolve) => {
      let settled = false
      const finish = (value: boolean): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      }
      const timer = setTimeout(() => finish(false), Math.max(100, timeoutMs))
      this.firstFrameWaiters.push(() => finish(true))
    })
  }

  async latestFrame(): Promise<FrameInfo | null> {
    const frame = this.latest
    if (!frame) return null
    if (frame.dataUrl === undefined) {
      frame.dataUrl = `data:image/jpeg;base64,${frame.jpeg.toString('base64')}`
    }
    return {
      dataUrl: frame.dataUrl,
      width: frame.width,
      height: frame.height,
      seq: frame.seq,
      version: frame.version,
      at: frame.at
    }
  }

  /** Resolves true as soon as a frame newer than sinceVersion shows a change. */
  waitForChange(sinceVersion: number, timeoutMs: number): Promise<boolean> {
    if (this.latest && this.latest.version > sinceVersion) return Promise.resolve(true)
    return new Promise<boolean>((resolve) => {
      const waiter: ChangeWaiter = {
        sinceVersion,
        resolve,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter((item) => item !== waiter)
          resolve(false)
        }, Math.max(50, timeoutMs))
      }
      this.waiters.push(waiter)
    })
  }

  private async loop(): Promise<void> {
    if (!this.running) return
    const started = Date.now()
    try {
      await this.grab()
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
    }
    if (!this.running) return
    const elapsed = Date.now() - started
    const frameMs = Math.round(1000 / TARGET_FPS)
    const delay = this.lastError ? 350 : Math.max(4, frameMs - elapsed)
    this.timer = setTimeout(() => {
      void this.loop()
    }, delay)
  }

  private async grab(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      const display = screen.getPrimaryDisplay()
      const bounds = display.bounds
      const width = this.targetWidth
      const height = Math.max(1, Math.round((width * bounds.height) / Math.max(1, bounds.width)))
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width, height },
        fetchWindowIcons: false
      })
      if (sources.length === 0) throw new Error('No screen source is available for capture.')
      const primaryId = String(display.id)
      const source =
        sources.find((item) => item.display_id === primaryId) ??
        sources.find((item) => item.id.startsWith('screen:')) ??
        sources[0]
      if (!source) throw new Error('No screen source is available for capture.')
      const image = source.thumbnail
      if (image.isEmpty()) throw new Error('Screen capture returned an empty frame.')
      const size = image.getSize()
      const jpeg = image.toJPEG(JPEG_QUALITY)
      if (jpeg.length === 0) throw new Error('Screen capture could not be encoded.')

      const tiny = image.resize({ width: SAMPLE_W, height: SAMPLE_H, quality: 'good' })
      const tinySize = tiny.getSize()
      const sample = sampleGrayscale(tiny.toBitmap(), tinySize.width, tinySize.height)

      let changed = false
      if (this.previousSample && this.previousSize) {
        if (this.previousSize.width !== tinySize.width || this.previousSize.height !== tinySize.height) {
          changed = true
        } else {
          changed = changedFraction(this.previousSample, sample, tinySize.width, tinySize.height) > CHANGE_FRACTION
        }
      } else {
        changed = true
      }
      this.previousSample = sample
      this.previousSize = { width: tinySize.width, height: tinySize.height }

      this.seq += 1
      if (changed || this.version === 0) this.version += 1
      this.latest = {
        jpeg,
        width: size.width,
        height: size.height,
        seq: this.seq,
        version: this.version,
        at: Date.now()
      }
      this.lastError = null

      if (changed) {
        const remaining: ChangeWaiter[] = []
        for (const waiter of this.waiters) {
          if (this.latest.version > waiter.sinceVersion) {
            clearTimeout(waiter.timer)
            waiter.resolve(true)
          } else {
            remaining.push(waiter)
          }
        }
        this.waiters = remaining
      }
      for (const resolve of this.firstFrameWaiters.splice(0)) resolve()
    } finally {
      this.busy = false
    }
  }
}
