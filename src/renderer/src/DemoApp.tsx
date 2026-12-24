import { useCallback, useEffect, useRef, useState } from 'react'
import { BrandMark } from './Brand'
import { LatencyTape } from './LatencyTape'

type AppId = 'notes' | 'files' | 'mail'
type DemoRole = 'user' | 'agent' | 'action' | 'result' | 'system'
type TextField = 'notes' | 'mailTo' | 'mailSubject' | 'mailBody'

interface DemoDesktop {
  notes: string
  notesSaved: boolean
  exported: boolean
  mailTo: string
  mailSubject: string
  mailBody: string
  mailSent: boolean
}

interface DemoLine {
  id: number
  role: DemoRole
  text: string
}

interface DemoReview {
  summary: string
  deadline: number
  totalMs: number
}

class DemoStop extends Error {}

const APP_TITLES: Record<AppId, string> = { notes: 'Notes', files: 'Files', mail: 'Mail' }
const INITIAL_DESKTOP: DemoDesktop = {
  notes: '',
  notesSaved: false,
  exported: false,
  mailTo: '',
  mailSubject: '',
  mailBody: '',
  mailSent: false
}
const SUGGESTIONS = [
  { label: 'Type a note and save it', command: 'Type "Hello from Skydive" in Notes and save it' },
  { label: 'Switch to Files and export', command: 'Switch to Files and click Export' },
  { label: 'Draft an email, stop before sending', command: 'Draft an email to Sam about the Q3 report — pause before sending' }
]

function AppIcon({ id }: { id: AppId }): React.JSX.Element {
  if (id === 'files') {
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h3.6l2 2.2h7.4a2 2 0 0 1 2 2v7.3a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7.5Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      </svg>
    )
  }
  if (id === 'mail') {
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="3.5" y="5.5" width="17" height="13" rx="2" stroke="currentColor" strokeWidth="1.7" />
        <path d="m4.5 7 7.5 6 7.5-6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 4.5h10.5L19 8v11.5H5V4.5Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M8 10h8M8 13.5h8M8 17h5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}

function CursorIcon(): React.JSX.Element {
  return (
    <svg width="22" height="24" viewBox="0 0 22 24" fill="none" aria-hidden="true">
      <path d="M3 2.5 18.5 12l-6.8 1.9L8.6 20.8 3 2.5Z" fill="#071018" stroke="#f3f7fa" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  )
}

function demoPlan(command: string): 'note' | 'export' | 'mail' | 'unknown' {
  const lower = command.toLowerCase()
  if (/\b(email|mail|send|draft)\b/.test(lower)) return 'mail'
  if (/\b(export|files)\b/.test(lower)) return 'export'
  if (/\b(note|notes|type|write|save)\b/.test(lower)) return 'note'
  return 'unknown'
}

function noteTextFrom(command: string): string {
  const quoted = command.match(/"([^"]{1,120})"/)
  return quoted?.[1] ?? 'Hello from Skydive.'
}

export function DemoApp({ embedded = false, onBack }: { embedded?: boolean; onBack?: () => void }): React.JSX.Element {
  const [desktop, setDesktop] = useState<DemoDesktop>(INITIAL_DESKTOP)
  const [active, setActive] = useState<AppId>('notes')
  const [cursor, setCursor] = useState({ visible: false, x: 0, y: 0, click: false })
  const [status, setStatus] = useState<'ready' | 'running' | 'review'>('ready')
  const [transcript, setTranscript] = useState<DemoLine[]>([
    { id: 1, role: 'system', text: 'Demo ready. Run a suggestion or type a command — the mock desktop is yours.' }
  ])
  const [latency, setLatency] = useState<number | null>(null)
  const [review, setReview] = useState<DemoReview | null>(null)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [toast, setToast] = useState<string | null>(null)
  const [command, setCommand] = useState('')

  const screenRef = useRef<HTMLDivElement>(null)
  const notesRef = useRef<HTMLTextAreaElement>(null)
  const saveNoteRef = useRef<HTMLButtonElement>(null)
  const exportRef = useRef<HTMLButtonElement>(null)
  const mailToRef = useRef<HTMLInputElement>(null)
  const mailSubjectRef = useRef<HTMLInputElement>(null)
  const mailBodyRef = useRef<HTMLTextAreaElement>(null)
  const sendRef = useRef<HTMLButtonElement>(null)
  const dockRefs = useRef<Record<AppId, HTMLButtonElement | null>>({ notes: null, files: null, mail: null })
  const logRef = useRef<HTMLDivElement>(null)
  const lineId = useRef(1)
  const runId = useRef(0)
  const reviewResolve = useRef<((approved: boolean) => void) | null>(null)
  const reviewTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const busy = status !== 'ready'

  const pushLine = useCallback((role: DemoRole, text: string): void => {
    lineId.current += 1
    const id = lineId.current
    setTranscript((previous) => [...previous.slice(-30), { id, role, text }])
  }, [])

  const showToast = useCallback((text: string): void => {
    setToast(text)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2200)
  }, [])

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [transcript.length])

  useEffect(() => {
    if (!review) return
    const timer = setInterval(() => setNowTick(Date.now()), 100)
    return () => clearInterval(timer)
  }, [review])

  useEffect(() => {
    return () => {
      if (reviewTimer.current) clearTimeout(reviewTimer.current)
      if (toastTimer.current) clearTimeout(toastTimer.current)
      runId.current += 1
    }
  }, [])

  const stopDemo = (): void => {
    if (status === 'ready') return
    runId.current += 1
    if (reviewResolve.current) {
      const resolve = reviewResolve.current
      reviewResolve.current = null
      if (reviewTimer.current) clearTimeout(reviewTimer.current)
      reviewTimer.current = null
      resolve(false)
    }
    setReview(null)
    setStatus('ready')
    setCursor((previous) => ({ ...previous, click: false }))
    pushLine('system', 'Stopped. Your draft or note is still on the mock desktop.')
  }

  const resolveReview = (approved: boolean): void => {
    const resolve = reviewResolve.current
    if (!resolve) return
    reviewResolve.current = null
    if (reviewTimer.current) clearTimeout(reviewTimer.current)
    reviewTimer.current = null
    resolve(approved)
  }

  const runTask = async (raw?: string): Promise<void> => {
    const text = (raw ?? command).trim()
    if (text === '' || busy) return
    const myRun = runId.current + 1
    runId.current = myRun
    setCommand('')
    setStatus('running')
    setLatency(null)
    setToast(null)
    setReview(null)
    pushLine('user', text)
    const t0 = performance.now()

    let finished = false
    try {
      const wait = (ms: number): Promise<void> =>
        new Promise<void>((resolve, reject) => {
          setTimeout(() => {
            if (runId.current !== myRun) reject(new DemoStop())
            else resolve()
          }, ms)
        })
      const check = (): void => {
        if (runId.current !== myRun) throw new DemoStop()
      }
      const screen = (): HTMLDivElement => {
        const element = screenRef.current
        if (!element) throw new DemoStop()
        return element
      }
      const moveCursorTo = async (element: HTMLElement | null): Promise<void> => {
        if (!element) return
        const bounds = element.getBoundingClientRect()
        const frame = screen().getBoundingClientRect()
        setCursor({
          visible: true,
          x: bounds.left - frame.left + Math.min(bounds.width / 2, 80),
          y: bounds.top - frame.top + Math.min(bounds.height / 2, 30),
          click: false
        })
        await wait(130)
        setCursor((previous) => ({ ...previous, click: true }))
        await wait(50)
        setCursor((previous) => ({ ...previous, click: false }))
      }
      const clickElement = async (element: HTMLElement | null): Promise<void> => {
        if (!element) return
        await moveCursorTo(element)
        element.click()
        await wait(120)
      }
      const switchTo = async (app: AppId): Promise<void> => {
        if (active === app) return
        pushLine('action', `Switch to ${APP_TITLES[app]}`)
        await clickElement(dockRefs.current[app])
        setActive(app)
        await wait(170)
        check()
        pushLine('result', `${APP_TITLES[app]} is in front.`)
      }
      const focusField = async (element: HTMLElement | null): Promise<void> => {
        if (!element) return
        await moveCursorTo(element)
        element.focus()
        await wait(50)
      }
      const clearField = async (field: TextField): Promise<void> => {
        setDesktop((previous) => {
          const next: DemoDesktop = { ...previous, [field]: '' }
          if (field === 'notes') next.notesSaved = false
          return next
        })
        await wait(25)
      }
      const typeInto = async (field: TextField, value: string): Promise<void> => {
        for (const character of value) {
          setDesktop((previous) => {
            const next: DemoDesktop = { ...previous, [field]: previous[field] + character }
            if (field === 'notes') next.notesSaved = false
            return next
          })
          await wait(character === ' ' ? 8 : 12)
        }
      }

      const plan = demoPlan(text)
      await wait(170)
      check()
      setLatency(Math.round(performance.now() - t0))

      if (plan === 'unknown') {
        pushLine('agent', 'This demo knows three flows: save a note, export a file, or draft an email. Pick a suggestion or ask for one of those.')
        finished = true
        return
      }

      if (plan === 'note') {
        const note = noteTextFrom(text)
        await switchTo('notes')
        pushLine('action', 'Click the note box and type')
        await focusField(notesRef.current)
        if (desktop.notes !== '') await clearField('notes')
        await typeInto('notes', note)
        check()
        pushLine('action', 'Click Save')
        await clickElement(saveNoteRef.current)
        setDesktop((previous) => ({ ...previous, notesSaved: true }))
        showToast('Note saved')
        pushLine('result', 'Note saved.')
        pushLine('agent', `Saved "${note}" in Notes.`)
        finished = true
        return
      }

      if (plan === 'export') {
        await switchTo('files')
        pushLine('action', 'Click Export')
        await clickElement(exportRef.current)
        setDesktop((previous) => ({ ...previous, exported: true }))
        showToast('Report exported')
        pushLine('result', 'Export complete — Q3-report.pdf is ready.')
        pushLine('agent', 'Switched to Files and exported the report.')
        finished = true
        return
      }

      await switchTo('mail')
      pushLine('action', 'Fill in To, Subject and Body')
      await focusField(mailToRef.current)
      await clearField('mailTo')
      await typeInto('mailTo', 'sam@example.com')
      await focusField(mailSubjectRef.current)
      await clearField('mailSubject')
      await typeInto('mailSubject', 'Q3 report')
      await focusField(mailBodyRef.current)
      await clearField('mailBody')
      await typeInto('mailBody', 'Hi Sam — the Q3 report is ready for review.')
      check()
      pushLine('result', 'Draft is ready. It has not been sent.')

      const totalMs = 5000
      setStatus('review')
      setNowTick(Date.now())
      setReview({ summary: 'Send this email to Sam Rivera — subject "Q3 report"', deadline: Date.now() + totalMs, totalMs })
      pushLine('system', 'Waiting for review before sending.')
      const approved = await new Promise<boolean>((resolve) => {
        reviewResolve.current = resolve
        reviewTimer.current = setTimeout(() => {
          reviewResolve.current = null
          reviewTimer.current = null
          resolve(true)
        }, totalMs)
      })
      check()
      setReview(null)
      setStatus('running')
      if (!approved) {
        pushLine('result', 'Cancelled — the draft is still open in Mail.')
        pushLine('agent', 'Held off on sending. The draft is ready when you are.')
        finished = true
        return
      }
      pushLine('result', 'Approved — sending now.')
      pushLine('action', 'Click Send')
      await clickElement(sendRef.current)
      setDesktop((previous) => ({ ...previous, mailSent: true }))
      showToast('Email sent')
      pushLine('result', 'Email sent to sam@example.com.')
      pushLine('agent', 'Drafted the email, waited for your approval, and sent it.')
      finished = true
    } catch (error) {
      if (!(error instanceof DemoStop)) {
        pushLine('system', error instanceof Error ? error.message : String(error))
      }
    } finally {
      if (runId.current === myRun) {
        if (finished) setStatus('ready')
        else if (status !== 'review') setStatus('ready')
        setCursor((previous) => ({ ...previous, click: false }))
      }
    }
  }

  const reviewRemaining = review ? Math.max(0, review.deadline - nowTick) : 0
  const reviewProgress = review ? Math.max(0, Math.min(100, (reviewRemaining / Math.max(1, review.totalMs)) * 100)) : 0
  const lastLine = transcript[transcript.length - 1]
  const statusLabel = status === 'running' ? 'Demo agent working' : status === 'review' ? 'Review before sending' : 'Demo ready'

  return (
    <div className={`demo ${embedded ? 'demo--embedded' : ''}`}>
      <header className="demo-top">
        <div className="demo-brand">
          <BrandMark size={32} />
          <div>
            <span className="wordmark-name">Skydive</span>
            <span className="wordmark-sub">Linux desktop agent</span>
          </div>
        </div>
        <span className="demo-badge">Interactive demo · simulated desktop</span>
        {embedded && onBack ? (
          <button type="button" className="btn btn-ghost demo-back" onClick={onBack}>
            Back to Flight Deck
          </button>
        ) : (
          <span className="demo-top-note">In the installed app, this desktop is yours.</span>
        )}
      </header>

      <main className="demo-main">
        <section className="demo-intro">
          <p className="demo-kicker">Latency-first computer use for Linux</p>
          <h1 className="demo-title">
            Type it.
            <span>Watch it happen.</span>
          </h1>
          <p className="demo-lede">
            Skydive watches your primary screen and operates your mouse, keyboard and windows. Actions run as the model streams
            them — and sending, submitting or deleting pauses for your review first.
          </p>
          <p className="demo-lede demo-lede--quiet">
            This page drives a mock desktop with a scripted agent so you can try the loop from your phone or browser. The
            installed app does the same thing on your real screen through OpenRouter, TokenRouter or any OpenAI-compatible
            vision model.
          </p>

          <div className="demo-suggestions" aria-label="Demo tasks">
            {SUGGESTIONS.map((suggestion, index) => (
              <button
                key={suggestion.label}
                type="button"
                className="demo-suggestion"
                onClick={() => void runTask(suggestion.command)}
                disabled={busy}
              >
                <span className="demo-suggestion-num">{index + 1}</span>
                {suggestion.label}
              </button>
            ))}
          </div>

          <div className="demo-facts">
            <div>
              <strong>Streamed actions</strong>
              <span>Each line runs the moment it arrives.</span>
            </div>
            <div>
              <strong>Review before send</strong>
              <span>The email waits for your approval.</span>
            </div>
            <div>
              <strong>Your own brain</strong>
              <span>OpenRouter, TokenRouter, or a custom gateway.</span>
            </div>
          </div>
        </section>

        <section className="demo-stage" aria-label="Interactive demo">
          <div className={`demo-hud demo-hud--${status}`}>
            <div className="demo-hud-row">
              <div className="demo-hud-status">
                <span className={`demo-status-dot demo-status-dot--${status}`} aria-hidden="true" />
                <span>{statusLabel}</span>
              </div>
              <div className="demo-hud-caption" aria-live="polite">
                {review ? review.summary : lastLine?.text ?? ''}
              </div>
              <div className="demo-hud-meter">
                <LatencyTape value={latency} label="Time to first action" size="compact" />
              </div>
              {busy ? (
                <button type="button" className="demo-stop" onClick={stopDemo}>
                  Stop
                </button>
              ) : (
                <span className="demo-hud-tag">Demo</span>
              )}
            </div>
            {review && (
              <div className="demo-review">
                <div className="demo-review-bar" aria-hidden="true">
                  <span style={{ width: `${reviewProgress}%` }} />
                </div>
                <div className="demo-review-row">
                  <span>
                    Sending in <strong>{Math.ceil(reviewRemaining / 1000)}s</strong> · Cancel keeps the draft open
                  </span>
                  <div>
                    <button type="button" className="demo-review-approve" onClick={() => resolveReview(true)}>
                      Approve now
                    </button>
                    <button type="button" className="demo-review-cancel" onClick={() => resolveReview(false)}>
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className={`demo-screen demo-screen--${active}`} ref={screenRef}>
            <div className="demo-osbar">
              <span className="demo-osbar-left">
                <i className="demo-os-dot" />
                Skydive demo desktop
              </span>
              <span className="demo-osbar-right">Primary display · mock apps</span>
            </div>

            <div className="mock-window">
              <div className="mock-titlebar">
                <div className="mock-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </div>
                <strong>{APP_TITLES[active]}</strong>
                <span className="mock-window-tag">mock app</span>
              </div>

              {active === 'notes' && (
                <div className="mock-app mock-notes">
                  <div className="mock-toolbar">
                    <div>
                      <span className="mock-app-title">Scratch note</span>
                      <span className="mock-app-sub">A plain text box to watch the agent type.</span>
                    </div>
                    <span className={`mock-state ${desktop.notesSaved ? 'is-ok' : ''}`}>{desktop.notesSaved ? 'Saved' : 'Unsaved'}</span>
                  </div>
                  <textarea
                    ref={notesRef}
                    className="mock-textarea"
                    aria-label="Scratch note"
                    value={desktop.notes}
                    placeholder="Type here yourself, or let the demo agent do it…"
                    onChange={(event) => setDesktop((previous) => ({ ...previous, notes: event.target.value, notesSaved: false }))}
                  />
                  <div className="mock-actions">
                    <span className="mock-hint">Agent tip: click Save after typing.</span>
                    <button
                      ref={saveNoteRef}
                      type="button"
                      className="mock-btn mock-btn--primary"
                      onClick={() => {
                        setDesktop((previous) => ({ ...previous, notesSaved: true }))
                        showToast('Note saved')
                      }}
                    >
                      Save note
                    </button>
                  </div>
                </div>
              )}

              {active === 'files' && (
                <div className="mock-app mock-files">
                  <div className="mock-toolbar">
                    <div>
                      <span className="mock-app-title">Reports</span>
                      <span className="mock-app-sub">Home / Reports · 3 files</span>
                    </div>
                    <span className={`mock-state ${desktop.exported ? 'is-ok' : ''}`}>{desktop.exported ? 'Exported' : 'Not exported'}</span>
                  </div>
                  <div className="mock-file-list">
                    {[
                      ['Q3-report.pdf', '2.4 MB', 'PDF'],
                      ['Budget.xlsx', '184 KB', 'Sheet'],
                      ['Launch-notes.txt', '6 KB', 'Text']
                    ].map(([name, size, kind]) => (
                      <div key={name} className="mock-file-row">
                        <span className="mock-file-icon">{kind.slice(0, 1)}</span>
                        <span className="mock-file-name">{name}</span>
                        <span className="mock-file-size">{size}</span>
                      </div>
                    ))}
                  </div>
                  <div className="mock-actions">
                    <span className="mock-hint">Export packs the selected report for sharing.</span>
                    <button
                      ref={exportRef}
                      type="button"
                      className="mock-btn mock-btn--primary"
                      onClick={() => {
                        setDesktop((previous) => ({ ...previous, exported: true }))
                        showToast('Report exported')
                      }}
                    >
                      Export
                    </button>
                  </div>
                </div>
              )}

              {active === 'mail' && (
                <div className="mock-app mock-mail">
                  <div className="mock-toolbar">
                    <div>
                      <span className="mock-app-title">New message</span>
                      <span className="mock-app-sub">Sending waits for a five-second review.</span>
                    </div>
                    <span className={`mock-state ${desktop.mailSent ? 'is-ok' : ''}`}>{desktop.mailSent ? 'Sent' : 'Draft'}</span>
                  </div>
                  <div className="mock-mail-grid">
                    <label>
                      <span>To</span>
                      <input
                        ref={mailToRef}
                        aria-label="Email recipient"
                        value={desktop.mailTo}
                        placeholder="name@example.com"
                        onChange={(event) => setDesktop((previous) => ({ ...previous, mailTo: event.target.value }))}
                      />
                    </label>
                    <label>
                      <span>Subject</span>
                      <input
                        ref={mailSubjectRef}
                        aria-label="Email subject"
                        value={desktop.mailSubject}
                        placeholder="What is it about?"
                        onChange={(event) => setDesktop((previous) => ({ ...previous, mailSubject: event.target.value }))}
                      />
                    </label>
                  </div>
                  <textarea
                    ref={mailBodyRef}
                    className="mock-textarea mock-textarea--mail"
                    aria-label="Email body"
                    value={desktop.mailBody}
                    placeholder="Write the message…"
                    onChange={(event) => setDesktop((previous) => ({ ...previous, mailBody: event.target.value }))}
                  />
                  <div className="mock-actions">
                    <span className="mock-hint">{desktop.mailSent ? 'Delivered to sam@example.com.' : 'Draft only — nothing is sent yet.'}</span>
                    <button
                      ref={sendRef}
                      type="button"
                      className="mock-btn mock-btn--primary"
                      onClick={() => {
                        setDesktop((previous) => ({ ...previous, mailSent: true }))
                        showToast('Email sent')
                      }}
                    >
                      Send
                    </button>
                  </div>
                </div>
              )}
            </div>

            {cursor.visible && (
              <div className={`demo-cursor ${cursor.click ? 'is-clicking' : ''}`} style={{ left: `${cursor.x}px`, top: `${cursor.y}px` }}>
                <CursorIcon />
              </div>
            )}
            {toast && <div className="demo-toast">{toast}</div>}

            <div className="demo-dock" aria-label="Demo apps">
              {(Object.keys(APP_TITLES) as AppId[]).map((id) => (
                <button
                  key={id}
                  ref={(element) => {
                    dockRefs.current[id] = element
                  }}
                  type="button"
                  className={`demo-dock-item ${active === id ? 'is-active' : ''}`}
                  onClick={() => setActive(id)}
                  aria-pressed={active === id}
                >
                  <AppIcon id={id} />
                  <span>{APP_TITLES[id]}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="demo-console">
            <form
              className="demo-command"
              onSubmit={(event) => {
                event.preventDefault()
                void runTask()
              }}
            >
              <input
                value={command}
                onChange={(event) => setCommand(event.target.value)}
                placeholder={busy ? 'Stop the demo first, or use the HUD…' : 'Type a command, e.g. "Switch to Files and click Export"'}
                aria-label="Demo command"
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
              />
              <button type="submit" className="demo-run" disabled={busy || command.trim() === ''}>
                Run
              </button>
            </form>
            <div className="demo-log" ref={logRef} aria-live="polite">
              {transcript.map((line) => (
                <div key={line.id} className={`demo-log-line demo-log-line--${line.role}`}>
                  <span>{line.role === 'user' ? 'You' : line.role === 'agent' ? 'Skydive' : line.role === 'action' ? 'Action' : line.role === 'result' ? 'Result' : 'System'}</span>
                  <p>{line.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="demo-foot">
        <span>Skydive demo · independent project, not affiliated with OpenAI</span>
        <span>Real app: Linux AppImage and .deb · actions and screenshots stay in memory</span>
      </footer>
    </div>
  )
}
