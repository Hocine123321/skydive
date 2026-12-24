import {
  LineAssembler,
  describeCommand,
  isActionCommand,
  parseDslLine,
  type ActionCommand,
  type AnnotateCommand,
  type DslCommand
} from '../shared/dsl'
import { LatencySummaryTracker } from '../shared/metrics'
import { buildStepMessages, type ChatMessage, type HistoryEntry } from '../shared/prompt'
import type {
  FrameInfo,
  ReviewState,
  SessionRecord,
  SessionSnapshot,
  SessionStatus,
  StepMetric,
  TranscriptLine
} from '../shared/types'

/** What the session loop needs from the desktop. Implemented by LinuxDesktop and test fakes. */
export interface DesktopOps {
  latestFrame(): Promise<FrameInfo>
  waitForChange(sinceVersion: number, timeoutMs: number): Promise<{ changed: boolean; frame: FrameInfo }>
  execute(action: ActionCommand): Promise<{ ok: boolean; note: string }>
  activeWindowTitle(): Promise<string | null>
}

/** An OpenAI-compatible streaming brain. */
export interface Brain {
  name: string
  stream(messages: ChatMessage[], signal: AbortSignal): AsyncIterable<string>
}

export interface SessionCallbacks {
  emit?: (snapshot: SessionSnapshot) => void
  onAnnotation?: (command: AnnotateCommand, frame: FrameInfo) => void
  onFinish?: (record: Omit<SessionRecord, 'id' | 'at'>) => void
  now?: () => number
}

export interface SessionOptions {
  brain: Brain
  desktop: DesktopOps
  profileName: string
  confirmSeconds: number
  maxSteps: number
  customInstructions?: string
  callbacks?: SessionCallbacks
}

class AsyncQueue<T> {
  private items: T[] = []
  private closed = false
  private waiters: Array<(value: T | null) => void> = []

  push(item: T): void {
    if (this.closed) return
    const waiter = this.waiters.shift()
    if (waiter) waiter(item)
    else this.items.push(item)
  }

  close(): void {
    this.closed = true
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()
      waiter?.(null)
    }
  }

  async next(): Promise<T | null> {
    if (this.items.length > 0) return this.items.shift()!
    if (this.closed) return null
    return new Promise<T | null>((resolve) => {
      this.waiters.push(resolve)
    })
  }
}

const CHANGE_WAIT_MS = 700
const NO_CHANGE_LIMIT = 3
const VALUE_CHANGE_NOTE =
  'The screen did not visibly change after the last commands. Do not repeat them blindly: check where focus is, or try a different control or keyboard shortcut.'

/**
 * The latency-first loop.
 *
 * The brain is called with one fresh frame and a compact state. Its reply is
 * parsed line by line; every complete command is queued and executed at once
 * while the rest of the reply is still streaming. After a batch that acted on
 * the screen, the loop waits for the screen to change (bounded) and sends the
 * next frame immediately when it does.
 */
export class Session {
  private readonly brain: Brain
  private readonly desktop: DesktopOps
  private readonly profileName: string
  private readonly confirmSeconds: number
  private readonly maxSteps: number
  private readonly customInstructions: string
  private readonly callbacks: SessionCallbacks
  private readonly now: () => number

  private armed = false
  private statusValue: SessionStatus = 'idle'
  private goal = ''
  private transcript: TranscriptLine[] = []
  private history: HistoryEntry[] = []
  private steering: string[] = []
  private metrics: StepMetric[] = []
  private readonly tracker = new LatencySummaryTracker()
  private review: ReviewState | null = null
  private notice: string | null = null
  private awaitingReply = false
  private stepCount = 0
  private actionCount = 0
  private nextLineId = 1
  private taskStartedAt: number | null = null
  private finishRecorded = false
  private runController: AbortController | null = null
  private runPromise: Promise<void> | null = null
  private paused = false
  private pauseWaiters: Array<() => void> = []
  private pendingConfirm: { resolve: (value: 'approve' | 'decline') => void } | null = null

  constructor(options: SessionOptions) {
    this.brain = options.brain
    this.desktop = options.desktop
    this.profileName = options.profileName
    this.confirmSeconds = options.confirmSeconds
    this.maxSteps = Math.max(1, Math.floor(options.maxSteps))
    this.customInstructions = options.customInstructions ?? ''
    this.callbacks = options.callbacks ?? {}
    this.now = options.callbacks?.now ?? (() => Date.now())
  }

  /** Arm the session: the HUD appears and the loop is ready for a task. */
  arm(): void {
    this.armed = true
    this.statusValue = 'ready'
    this.goal = ''
    this.transcript = []
    this.history = []
    this.steering = []
    this.metrics = []
    this.tracker.reset()
    this.review = null
    this.notice = null
    this.awaitingReply = false
    this.stepCount = 0
    this.actionCount = 0
    this.taskStartedAt = null
    this.finishRecorded = false
    this.paused = false
    this.publish()
  }

  get armedState(): boolean {
    return this.armed
  }

  get status(): SessionStatus {
    return this.statusValue
  }

  snapshot(): SessionSnapshot {
    const summary = this.tracker.summary()
    return {
      armed: this.armed,
      status: this.statusValue,
      goal: this.goal,
      step: this.stepCount,
      actions: this.actionCount,
      lastLatencyMs: summary.last,
      p50: summary.p50,
      p95: summary.p95,
      transcript: this.transcript.slice(-120),
      review: this.review ? { ...this.review } : null,
      metrics: this.metrics.slice(-40),
      notice: this.notice,
      awaitingReply: this.awaitingReply,
      profileName: this.profileName
    }
  }

  /** Resolves when the current run (if any) has stopped. Used by tests. */
  whenIdle(): Promise<void> {
    return this.runPromise ?? Promise.resolve()
  }

  submit(text: string): void {
    const trimmed = text.trim()
    if (trimmed === '' || !this.armed) return
    this.addLine('user', trimmed)
    if (this.statusValue === 'running' || this.statusValue === 'review' || this.statusValue === 'paused') {
      this.steering.push(trimmed)
      this.publish()
      return
    }
    if (this.statusValue === 'error') {
      this.goal = ''
      this.history = []
      this.awaitingReply = false
    }
    const isNewTask = !this.awaitingReply || this.goal.trim() === ''
    if (isNewTask) {
      this.goal = trimmed
      this.history = []
      this.steering = []
      this.metrics = []
      this.tracker.reset()
      this.stepCount = 0
      this.actionCount = 0
      this.notice = null
      this.review = null
      this.taskStartedAt = this.now()
      this.finishRecorded = false
    } else {
      this.steering.push(`User replied: ${trimmed}`)
    }
    this.awaitingReply = false
    this.notice = null
    this.statusValue = 'running'
    const controller = new AbortController()
    this.runController = controller
    this.publish()
    const run = this.runLoop(controller.signal)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          const message = error instanceof Error ? error.message : String(error)
          this.addLine('system', `Unexpected error: ${message}`)
          this.notice = message
          this.statusValue = 'error'
          this.awaitingReply = false
          this.finishIfNeeded('error')
          this.publish()
        }
      })
      .finally(() => {
        if (this.runController === controller) {
          this.runController = null
          this.runPromise = null
        }
      })
    this.runPromise = run
  }

  /** Pause after the current step; the next model call waits for resume(). */
  pause(): void {
    if (this.statusValue !== 'running') return
    this.paused = true
    this.statusValue = 'paused'
    this.publish()
  }

  resume(): void {
    if (!this.paused) return
    this.paused = false
    if (this.statusValue === 'paused') this.statusValue = 'running'
    this.wakePauseWaiters()
    this.publish()
  }

  approve(): void {
    this.pendingConfirm?.resolve('approve')
  }

  decline(): void {
    this.pendingConfirm?.resolve('decline')
  }

  /** Stop the task and return to Ready. The session stays armed. */
  stopTask(): void {
    if (this.pendingConfirm) this.pendingConfirm.resolve('decline')
    this.paused = false
    this.wakePauseWaiters()
    if (this.runController) {
      this.runController.abort()
      return
    }
    if (this.statusValue !== 'idle') {
      if (this.goal.trim() !== '') this.finishIfNeeded('stopped')
      this.resetAfterStop()
      this.publish()
    }
  }

  /** Disarm completely (used when the session is ended). */
  destroy(): void {
    if (this.pendingConfirm) this.pendingConfirm.resolve('decline')
    this.runController?.abort()
    this.paused = false
    this.wakePauseWaiters()
    this.armed = false
    this.statusValue = 'idle'
    this.goal = ''
    this.history = []
    this.steering = []
    this.review = null
    this.notice = null
    this.awaitingReply = false
    this.paused = false
  }

  private publish(): void {
    this.callbacks.emit?.(this.snapshot())
  }

  private addLine(role: TranscriptLine['role'], text: string): void {
    if (text.trim() === '') return
    this.transcript.push({ id: this.nextLineId++, role, text: text.slice(0, 1200), at: this.now() })
    if (this.transcript.length > 240) this.transcript = this.transcript.slice(-180)
  }

  private wakePauseWaiters(): void {
    const waiters = this.pauseWaiters.splice(0, this.pauseWaiters.length)
    for (const waiter of waiters) waiter()
  }

  private async waitWhilePaused(signal: AbortSignal): Promise<void> {
    while (this.paused && !signal.aborted) {
      await new Promise<void>((resolve) => {
        this.pauseWaiters.push(resolve)
      })
    }
  }

  private resetAfterStop(): void {
    this.goal = ''
    this.history = []
    this.steering = []
    this.review = null
    this.awaitingReply = false
    this.paused = false
    this.statusValue = this.armed ? 'ready' : 'idle'
    this.notice = 'Stopped.'
  }

  private finishIfNeeded(outcome: SessionRecord['outcome']): void {
    if (this.finishRecorded) return
    if (this.stepCount === 0 || this.goal.trim() === '') return
    this.finishRecorded = true
    const summary = this.tracker.summary()
    this.callbacks.onFinish?.({
      goal: this.goal,
      profileName: this.profileName,
      outcome,
      steps: this.stepCount,
      actions: this.actionCount,
      p50: summary.p50,
      p95: summary.p95,
      durationMs: Math.max(0, this.now() - (this.taskStartedAt ?? this.now()))
    })
  }

  private async runLoop(signal: AbortSignal): Promise<void> {
    let noChangeCount = 0
    let lastNote: string | null = null
    let stepsThisRun = 0

    while (true) {
      if (signal.aborted) break
      await this.waitWhilePaused(signal)
      if (signal.aborted) break

      // maxSteps bounds one run. A reply from the user starts a fresh run and
      // grants another allowance, so a long task can continue without losing
      // its step count or history.
      if (stepsThisRun >= this.maxSteps) {
        this.notice = `Paused after ${this.maxSteps} steps. Send another command to keep going.`
        this.statusValue = 'ready'
        this.awaitingReply = true
        this.publish()
        break
      }

      stepsThisRun += 1
      this.stepCount += 1
      const stepNumber = this.stepCount

      let frame: FrameInfo
      try {
        frame = await this.desktop.latestFrame()
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.addLine('system', `Could not read the screen: ${message}`)
        this.notice = `Could not read the screen: ${message}`
        this.statusValue = 'error'
        this.awaitingReply = false
        this.finishIfNeeded('error')
        this.publish()
        break
      }

      let activeWindow: string | null = null
      try {
        activeWindow = await this.desktop.activeWindowTitle()
      } catch {
        activeWindow = null
      }

      const steering = this.steering.splice(0, this.steering.length)
      const messages = buildStepMessages({
        goal: this.goal,
        steering,
        history: this.history,
        frame,
        activeWindow,
        note: lastNote,
        customInstructions: this.customInstructions
      })

      const tStep = this.now()
      let ttftMs: number | null = null
      let firstActionMs: number | null = null
      let stepActions = 0
      let ending: 'done' | 'ask' | 'budget' | null = null
      let doneText = ''
      let streamError: string | null = null
      let skipBatch = false
      let confirmDeclined = false
      const stepNotes: string[] = []
      const queue = new AsyncQueue<DslCommand>()
      const assembler = new LineAssembler()

      const recordMetric = (changed: boolean): void => {
        const totalMs = Math.max(0, this.now() - tStep)
        const latency = firstActionMs ?? ttftMs ?? totalMs
        this.metrics.push({
          step: stepNumber,
          latencyMs: Math.round(latency),
          ttftMs: ttftMs === null ? null : Math.round(ttftMs),
          firstActionMs: firstActionMs === null ? null : Math.round(firstActionMs),
          totalMs: Math.round(totalMs),
          actions: stepActions,
          changed
        })
        if (this.metrics.length > 60) this.metrics.shift()
        if (ttftMs !== null || stepActions > 0) this.tracker.record(latency)
      }

      const processor = (async () => {
        while (true) {
          const command = await queue.next()
          if (!command || signal.aborted) break

          if (command.kind === 'done') {
            ending = 'done'
            doneText = command.text
            break
          }
          if (command.kind === 'say') {
            this.addLine('agent', command.text)
            this.publish()
            continue
          }
          if (command.kind === 'ask') {
            ending = 'ask'
            this.addLine('agent', command.text)
            break
          }
          if (command.kind === 'annotate') {
            this.callbacks.onAnnotation?.(command, frame)
            if (command.shape === 'label') this.addLine('action', describeCommand(command))
            this.publish()
            continue
          }
          if (command.kind === 'confirm') {
            const summary = command.text
            const delay = Math.max(50, Math.round(this.confirmSeconds * 1000))
            this.review = {
              id: `review-${this.now()}-${Math.random().toString(36).slice(2, 8)}`,
              summary,
              deadline: this.now() + delay,
              totalMs: delay
            }
            this.statusValue = 'review'
            this.addLine('system', `Review before continuing: ${summary}`)
            this.publish()
            const decision = await new Promise<'approve' | 'decline'>((resolveDecision) => {
              const timer = setTimeout(() => {
                if (this.pendingConfirm) {
                  this.pendingConfirm = null
                  resolveDecision('approve')
                }
              }, delay)
              this.pendingConfirm = {
                resolve: (value) => {
                  clearTimeout(timer)
                  this.pendingConfirm = null
                  resolveDecision(value)
                }
              }
            })
            this.review = null
            if (signal.aborted) {
              this.statusValue = 'ready'
              break
            }
            this.statusValue = 'running'
            if (decision === 'approve') {
              this.history.push({ at: this.now(), text: `user approved: ${summary}`, ok: true })
              this.addLine('result', `Approved — ${summary}`)
            } else {
              skipBatch = true
              confirmDeclined = true
              this.history.push({ at: this.now(), text: `user cancelled: ${summary}`, ok: true })
              this.addLine('result', `Cancelled — ${summary}`)
            }
            this.publish()
            continue
          }
          if (isActionCommand(command)) {
            if (skipBatch) {
              this.history.push({
                at: this.now(),
                text: `${describeCommand(command)} -> skipped after the user cancelled`,
                ok: false
              })
              this.addLine('result', `Skipped after cancel: ${describeCommand(command)}`)
              this.publish()
              continue
            }
            if (firstActionMs === null) firstActionMs = Math.max(0, this.now() - tStep)
            this.addLine('action', describeCommand(command))
            this.publish()
            let result: { ok: boolean; note: string }
            try {
              result = await this.desktop.execute(command)
            } catch (error) {
              result = { ok: false, note: error instanceof Error ? error.message : String(error) }
            }
            stepActions += 1
            this.actionCount += 1
            this.history.push({
              at: this.now(),
              text: `${describeCommand(command)} -> ${result.ok ? 'ok' : 'failed'}${result.note ? `: ${result.note}` : ''}`,
              ok: result.ok
            })
            if (this.history.length > 40) this.history = this.history.slice(-30)
            this.addLine('result', result.ok ? result.note || 'Done.' : `Failed: ${result.note || 'unknown error'}`)
            if (!result.ok) stepNotes.push(result.note)
            this.publish()
            if (this.actionCount >= this.maxSteps * 4) {
              ending = 'budget'
              break
            }
            continue
          }
        }
      })()

      try {
        const iterator = this.brain.stream(messages, signal)
        for await (const chunk of iterator) {
          if (signal.aborted) break
          if (ttftMs === null) ttftMs = Math.max(0, this.now() - tStep)
          for (const line of assembler.push(chunk)) {
            this.routeLine(line, queue, stepNotes)
          }
        }
        if (!signal.aborted) {
          for (const line of assembler.flush()) this.routeLine(line, queue, stepNotes)
        }
      } catch (error) {
        if (!signal.aborted) streamError = error instanceof Error ? error.message : String(error)
      } finally {
        queue.close()
      }

      await processor
      if (signal.aborted) break

      const cancelNote = confirmDeclined ? 'The user cancelled the confirmation; commands after it were skipped.' : null

      if (ending === 'done') {
        recordMetric(false)
        this.finishIfNeeded('done')
        this.statusValue = 'ready'
        this.awaitingReply = false
        this.goal = ''
        this.history = []
        this.steering = []
        this.notice = null
        this.review = null
        if (doneText !== '') this.addLine('agent', doneText)
        else this.addLine('system', 'Task complete.')
        this.publish()
        break
      }

      if (ending === 'ask') {
        recordMetric(false)
        this.statusValue = 'ready'
        this.awaitingReply = true
        this.notice = null
        this.review = null
        this.publish()
        break
      }

      if (ending === 'budget') {
        recordMetric(false)
        this.statusValue = 'ready'
        this.awaitingReply = true
        this.notice = 'Paused at the action limit for this task. Send another command to keep going.'
        this.publish()
        break
      }

      if (streamError !== null) {
        recordMetric(false)
        this.addLine('system', `Provider error: ${streamError}`)
        this.notice = streamError
        this.statusValue = 'error'
        this.awaitingReply = false
        this.review = null
        this.finishIfNeeded('error')
        this.publish()
        break
      }

      if (stepActions === 0) {
        if (confirmDeclined) {
          recordMetric(false)
          lastNote = cancelNote
          this.statusValue = 'running'
          this.publish()
          continue
        }
        recordMetric(false)
        this.statusValue = 'ready'
        this.awaitingReply = true
        this.notice = stepNotes.length > 0 ? stepNotes.join(' ') : null
        this.review = null
        this.publish()
        break
      }

      let changed = false
      try {
        const gate = await this.desktop.waitForChange(frame.version, CHANGE_WAIT_MS)
        changed = gate.changed
      } catch {
        changed = false
      }
      recordMetric(changed)

      if (changed) {
        noChangeCount = 0
        lastNote =
          [stepNotes.join(' '), cancelNote ?? '']
            .filter((part) => part.trim() !== '')
            .join(' ') || null
      } else {
        noChangeCount += 1
        lastNote =
          [stepNotes.join(' '), cancelNote, VALUE_CHANGE_NOTE]
            .filter((part) => part !== undefined && part !== null && part.trim() !== '')
            .join(' ') || VALUE_CHANGE_NOTE
        if (noChangeCount >= NO_CHANGE_LIMIT) {
          this.notice = 'The screen stopped changing. Paused so you can check.'
          this.statusValue = 'ready'
          this.awaitingReply = true
          this.publish()
          break
        }
      }
      this.statusValue = 'running'
      this.publish()
    }

    if (signal.aborted) {
      this.finishIfNeeded('stopped')
      this.resetAfterStop()
      this.publish()
    }
  }

  private routeLine(line: string, queue: AsyncQueue<DslCommand>, stepNotes: string[]): void {
    const parsed = parseDslLine(line)
    if (parsed.kind === 'ignore') return
    if (parsed.kind === 'error') {
      // Prose lines are shown to the user but never executed. The next step is
      // told that they were not commands so the model stays inside the DSL.
      if (parsed.raw !== '') this.addLine('agent', parsed.raw)
      stepNotes.push(`This line was not a valid command and was not run: "${parsed.raw}" (${parsed.error})`)
      this.publish()
      return
    }
    queue.push(parsed.command)
  }
}
