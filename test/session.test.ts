import { describe, expect, it } from 'vitest'
import { Session, type Brain, type DesktopOps } from '../src/main/session'
import type { ActionCommand } from '../src/shared/dsl'
import type { ChatMessage } from '../src/shared/prompt'
import type { FrameInfo, SessionRecord, SessionSnapshot } from '../src/shared/types'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await sleep(4)
  }
  throw new Error('Timed out waiting for the session')
}

function makeFrame(version = 1): FrameInfo {
  return {
    dataUrl: 'data:image/jpeg;base64,AA==',
    width: 1000,
    height: 600,
    seq: version,
    version,
    at: Date.now()
  }
}

class FakeDesktop implements DesktopOps {
  executed: ActionCommand[] = []
  version = 1
  changed = true
  frames = 0
  executeResult: { ok: boolean; note: string } = { ok: true, note: 'ok' }

  latestFrame(): Promise<FrameInfo> {
    this.frames += 1
    return Promise.resolve(makeFrame(this.version))
  }

  async waitForChange(_sinceVersion: number, _timeoutMs: number): Promise<{ changed: boolean; frame: FrameInfo }> {
    if (this.changed) this.version += 1
    return { changed: this.changed, frame: makeFrame(this.version) }
  }

  async execute(action: ActionCommand): Promise<{ ok: boolean; note: string }> {
    this.executed.push(action)
    return this.executeResult
  }

  async activeWindowTitle(): Promise<string | null> {
    return 'Test Window'
  }
}

function textOf(messages: ChatMessage[]): string {
  const user = messages.find((message) => message.role === 'user')
  if (!user) return ''
  if (typeof user.content === 'string') return user.content
  return user.content
    .filter((part): part is Extract<typeof part, { type: 'text' }> => part.type === 'text')
    .map((part) => part.text)
    .join('\n')
}

function makeSession(
  brain: Brain,
  desktop: FakeDesktop,
  overrides: Partial<{ confirmSeconds: number; maxSteps: number }> = {}
): { session: Session; snapshots: SessionSnapshot[]; records: Array<Omit<SessionRecord, 'id' | 'at'>> } {
  const snapshots: SessionSnapshot[] = []
  const records: Array<Omit<SessionRecord, 'id' | 'at'>> = []
  const session = new Session({
    brain,
    desktop,
    profileName: 'Fake Brain',
    confirmSeconds: overrides.confirmSeconds ?? 5,
    maxSteps: overrides.maxSteps ?? 10,
    callbacks: {
      emit: (snapshot) => snapshots.push(snapshot),
      onFinish: (record) => records.push(record)
    }
  })
  session.arm()
  return { session, snapshots, records }
}

describe('streaming loop', () => {
  it('executes a command while the model is still writing the same reply', async () => {
    const desktop = new FakeDesktop()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const brain: Brain = {
      name: 'fake',
      async *stream() {
        yield 'click 100 200\n'
        await gate
        yield 'done "Finished the task."\n'
      }
    }
    const { session, records } = makeSession(brain, desktop)
    session.submit('Click the button')
    await waitFor(() => desktop.executed.length === 1)
    expect(desktop.executed[0]).toEqual({ kind: 'click', x: 100, y: 200, button: 'left', count: 1 })
    release()
    await session.whenIdle()
    const snapshot = session.snapshot()
    expect(snapshot.status).toBe('ready')
    expect(snapshot.armed).toBe(true)
    expect(snapshot.transcript.some((line) => line.text.includes('Finished the task.'))).toBe(true)
    expect(records).toHaveLength(1)
    expect(records[0]?.outcome).toBe('done')
    expect(snapshot.goal).toBe('')
  })

  it('blocks the commands after confirm until the user approves', async () => {
    const desktop = new FakeDesktop()
    const brain: Brain = {
      name: 'fake',
      async *stream() {
        yield 'click 10 10\nconfirm "Send the email"\nclick 20 20\ndone "Sent."\n'
      }
    }
    const { session } = makeSession(brain, desktop)
    session.submit('Send the email')
    await waitFor(() => session.snapshot().review !== null)
    expect(session.snapshot().status).toBe('review')
    expect(desktop.executed).toHaveLength(1)
    expect(session.snapshot().review?.summary).toBe('Send the email')
    session.approve()
    await session.whenIdle()
    expect(desktop.executed).toHaveLength(2)
    expect(desktop.executed[1]).toMatchObject({ kind: 'click', x: 20, y: 20 })
    expect(session.snapshot().status).toBe('ready')
    expect(session.snapshot().review).toBeNull()
    expect(session.snapshot().transcript.some((line) => line.text.startsWith('Approved'))).toBe(true)
  })

  it('skips the rest of the batch after a cancel and lets the model adapt', async () => {
    const desktop = new FakeDesktop()
    let call = 0
    const brain: Brain = {
      name: 'fake',
      async *stream() {
        call += 1
        if (call === 1) {
          yield 'click 10 10\nconfirm "Send the email"\nclick 20 20\n'
        } else {
          yield 'say "Holding off for now."\n'
        }
      }
    }
    const { session } = makeSession(brain, desktop)
    session.submit('Send the email')
    await waitFor(() => session.snapshot().review !== null)
    session.decline()
    await waitFor(() => session.snapshot().status === 'ready' && session.snapshot().step === 2)
    await session.whenIdle()
    expect(desktop.executed).toHaveLength(1)
    expect(session.snapshot().awaitingReply).toBe(true)
    expect(session.snapshot().transcript.some((line) => line.text.includes('Holding off'))).toBe(true)
    expect(session.snapshot().transcript.some((line) => line.text.startsWith('Skipped after cancel'))).toBe(true)
  })

  it('auto-approves a review after the countdown', async () => {
    const desktop = new FakeDesktop()
    const brain: Brain = {
      name: 'fake',
      async *stream() {
        yield 'confirm "Send it"\nclick 30 30\ndone "Sent."\n'
      }
    }
    const { session } = makeSession(brain, desktop, { confirmSeconds: 0.05 })
    session.submit('Send it')
    await session.whenIdle()
    expect(desktop.executed).toHaveLength(1)
    expect(session.snapshot().status).toBe('ready')
    expect(session.snapshot().transcript.some((line) => line.text.startsWith('Approved'))).toBe(true)
  })

  it('stops during a streamed reply and releases the task state', async () => {
    const desktop = new FakeDesktop()
    const brain: Brain = {
      name: 'fake',
      async *stream(_messages, signal) {
        yield 'click 5 5\n'
        await new Promise<void>((resolve) => {
          if (signal.aborted) resolve()
          else signal.addEventListener('abort', () => resolve(), { once: true })
        })
      }
    }
    const { session } = makeSession(brain, desktop)
    session.submit('Click once')
    await waitFor(() => desktop.executed.length === 1)
    session.stopTask()
    await session.whenIdle()
    await waitFor(() => session.snapshot().status === 'ready')
    expect(session.snapshot().notice).toBe('Stopped.')
    expect(session.snapshot().goal).toBe('')
    expect(session.snapshot().armed).toBe(true)
  })

  it('delivers steering typed while the model is working on the next step', async () => {
    const desktop = new FakeDesktop()
    let call = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let secondUser = ''
    const brain: Brain = {
      name: 'fake',
      async *stream(messages) {
        call += 1
        if (call === 1) {
          yield 'click 1 1\n'
          await gate
        } else {
          secondUser = textOf(messages)
          yield 'done "ok"\n'
        }
      }
    }
    const { session } = makeSession(brain, desktop)
    session.submit('Open the first item')
    await waitFor(() => desktop.executed.length === 1)
    session.submit('Use the second button instead')
    release()
    await waitFor(() => call === 2)
    await session.whenIdle()
    expect(secondUser).toContain('Use the second button instead')
    expect(session.snapshot().transcript.some((line) => line.role === 'user' && line.text.includes('second button'))).toBe(true)
  })

  it('feeds invalid prose back as a note instead of executing it', async () => {
    const desktop = new FakeDesktop()
    let call = 0
    let secondUser = ''
    const brain: Brain = {
      name: 'fake',
      async *stream(messages) {
        call += 1
        if (call === 1) {
          yield 'Sure, I will click that now.\nclick 10 20\n'
        } else {
          secondUser = textOf(messages)
          yield 'done "ok"\n'
        }
      }
    }
    const { session } = makeSession(brain, desktop)
    session.submit('Click it')
    await session.whenIdle()
    expect(desktop.executed).toHaveLength(1)
    expect(secondUser).toContain('was not a valid command')
  })

  it('pauses when the screen stops changing after repeated actions', async () => {
    const desktop = new FakeDesktop()
    desktop.changed = false
    const brain: Brain = {
      name: 'fake',
      async *stream() {
        yield 'click 10 10\n'
      }
    }
    const { session } = makeSession(brain, desktop, { maxSteps: 10 })
    session.submit('Keep clicking')
    await waitFor(() => session.snapshot().status === 'ready' && session.snapshot().awaitingReply)
    await session.whenIdle()
    expect(session.snapshot().step).toBe(3)
    expect(desktop.executed).toHaveLength(3)
    expect(session.snapshot().notice).toMatch(/stopped changing/)
    expect(session.snapshot().p50).not.toBeNull()
  })

  it('pauses at the step limit and continues when the user replies', async () => {
    const desktop = new FakeDesktop()
    let call = 0
    let replyText = ''
    const brain: Brain = {
      name: 'fake',
      async *stream(messages) {
        call += 1
        if (call >= 3) replyText += `${textOf(messages)}\n`
        if (call === 4) {
          yield 'done "Finished after continuing."\n'
        } else {
          yield 'click 10 10\n'
        }
      }
    }
    const { session } = makeSession(brain, desktop, { maxSteps: 2 })
    session.submit('Keep going')
    await waitFor(() => session.snapshot().status === 'ready' && session.snapshot().awaitingReply)
    await session.whenIdle()
    expect(session.snapshot().notice).toMatch(/Paused after 2 steps/)
    expect(desktop.executed).toHaveLength(2)
    session.submit('Continue please')
    await session.whenIdle()
    expect(replyText).toContain('Continue please')
    expect(session.snapshot().transcript.some((line) => line.text.includes('Finished after continuing.'))).toBe(true)
  })

  it('reports a provider error without leaving the session running', async () => {
    const desktop = new FakeDesktop()
    const brain: Brain = {
      name: 'fake',
      async *stream() {
        yield 'say "Looking"\n'
        throw new Error('rate limited (429)')
      }
    }
    const { session, records } = makeSession(brain, desktop)
    session.submit('Do something')
    await session.whenIdle()
    const snapshot = session.snapshot()
    expect(snapshot.status).toBe('error')
    expect(snapshot.notice).toMatch(/rate limited/)
    expect(records[0]?.outcome).toBe('error')
  })
})
