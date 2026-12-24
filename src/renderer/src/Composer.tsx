import { useEffect, useRef, useState } from 'react'
import type { SkydiveBridge } from '../../shared/api'
import type { SessionSnapshot } from '../../shared/types'

export function Composer({ bridge }: { bridge: SkydiveBridge }): React.JSX.Element {
  const [value, setValue] = useState('')
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null)
  const [sending, setSending] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let mounted = true
    void bridge
      .getState()
      .then((state) => {
        if (mounted) setSnapshot(state.snapshot)
      })
      .catch(() => undefined)
    const offSession = bridge.onSession((next) => setSnapshot(next))
    const offPrefill = bridge.onComposerPrefill((text) => {
      setValue(text)
      requestAnimationFrame(() => {
        inputRef.current?.focus()
        const length = inputRef.current?.value.length ?? 0
        inputRef.current?.setSelectionRange(length, length)
      })
    })
    const focusInput = (): void => inputRef.current?.focus()
    window.addEventListener('focus', focusInput)
    const timer = setTimeout(focusInput, 30)
    return () => {
      mounted = false
      offSession()
      offPrefill()
      window.removeEventListener('focus', focusInput)
      clearTimeout(timer)
    }
  }, [bridge])

  const busy = snapshot?.status === 'running' || snapshot?.status === 'paused' || snapshot?.status === 'review'
  const hint = busy
    ? 'Working — this message steers the next step.'
    : snapshot?.awaitingReply
      ? 'The agent is waiting for your reply.'
      : snapshot?.status === 'error'
        ? 'Last task stopped. Send a new command or review the notice.'
        : 'Say what you want done on screen.'

  const submit = (): void => {
    const text = value.trim()
    if (text === '' || sending) return
    setSending(true)
    setValue('')
    void bridge.submit(text).finally(() => setSending(false))
  }

  return (
    <div className="composer-shell">
      <form
        className="composer-card"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <div className="composer-head">
          <span className="composer-brand">Skydive</span>
          {snapshot?.profileName && <span className="composer-profile">{snapshot.profileName}</span>}
          <span className="composer-hint">{hint}</span>
        </div>
        <div className="composer-input-row">
          <input
            ref={inputRef}
            className="composer-input"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                void bridge.hideComposer()
              }
            }}
            placeholder={busy ? 'Steer it, or change the goal…' : 'e.g. Open Files and click Export'}
            aria-label="Command for Skydive"
            autoComplete="off"
            spellCheck={false}
            autoFocus
          />
          <button type="submit" className="btn btn-primary composer-send" disabled={value.trim() === '' || sending}>
            Send
          </button>
        </div>
        <div className="composer-foot">
          <span>
            <kbd>Enter</kbd> {busy ? 'steer' : 'run'} · <kbd>Esc</kbd> close · actions stop for review before sending or deleting
          </span>
          <button
            type="button"
            className="composer-end"
            onClick={() => {
              void bridge.hideComposer().then(() => bridge.disarm())
            }}
          >
            End session
          </button>
        </div>
      </form>
    </div>
  )
}
