import { useEffect, useState } from 'react'
import type { SkydiveBridge } from '../../shared/api'
import type { SessionSnapshot } from '../../shared/types'
import { LatencyTape } from './LatencyTape'

const STATUS_LABEL: Record<SessionSnapshot['status'], string> = {
  idle: 'Idle',
  ready: 'Ready',
  running: 'Working',
  review: 'Review',
  paused: 'Paused',
  error: 'Error'
}

function latestLine(snapshot: SessionSnapshot): string {
  const lines = snapshot.transcript
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]
    if (!line) continue
    if (line.role === 'action' || line.role === 'result') continue
    if (line.text.trim() !== '') return line.text
  }
  return ''
}

export function Hud({ bridge }: { bridge: SkydiveBridge }): React.JSX.Element | null {
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let mounted = true
    void bridge
      .getState()
      .then((state) => {
        if (mounted) setSnapshot(state.snapshot)
      })
      .catch(() => undefined)
    const off = bridge.onSession((next) => setSnapshot(next))
    return () => {
      mounted = false
      off()
    }
  }, [bridge])

  useEffect(() => {
    if (!snapshot?.review) return
    const timer = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(timer)
  }, [snapshot?.review])

  if (!snapshot || !snapshot.armed) return null

  const review = snapshot.review
  const remaining = review ? Math.max(0, review.deadline - now) : 0
  const progress = review ? Math.max(0, Math.min(100, (remaining / Math.max(1, review.totalMs)) * 100)) : 0
  const caption = review ? review.summary : snapshot.notice ?? (latestLine(snapshot) || (snapshot.awaitingReply ? 'Waiting for your reply.' : 'Type a command to begin.'))
  const working = snapshot.status === 'running' || snapshot.status === 'paused' || snapshot.status === 'review'
  const status = STATUS_LABEL[snapshot.status]

  return (
    <div className={`hud hud--${snapshot.status}`}>
      <div className="hud-row">
        <div className="hud-status">
          <span className={`hud-dot hud-dot--${snapshot.status}`} aria-hidden="true" />
          <span className="hud-status-text">{status}</span>
        </div>
        <div className="hud-caption" aria-live="polite">
          {caption}
        </div>
        <div className="hud-meter">
          <LatencyTape value={snapshot.lastLatencyMs} size="compact" />
        </div>
        <div className="hud-actions">
          <button type="button" className="hud-btn hud-btn--type" onClick={() => void bridge.openComposer()}>
            Type
          </button>
          {snapshot.status === 'running' && (
            <button type="button" className="hud-btn" onClick={() => void bridge.pause()}>
              Pause
            </button>
          )}
          {snapshot.status === 'paused' && (
            <button type="button" className="hud-btn" onClick={() => void bridge.resume()}>
              Resume
            </button>
          )}
          {working && (
            <button type="button" className="hud-btn hud-btn--stop" onClick={() => void bridge.stopTask()}>
              Stop
            </button>
          )}
          <button type="button" className="hud-btn" onClick={() => void bridge.showDeck()}>
            Deck
          </button>
          <button type="button" className="hud-btn hud-btn--end" aria-label="End session" title="End session" onClick={() => void bridge.disarm()}>
            ×
          </button>
        </div>
      </div>
      {review && (
        <div className="hud-review" role="alertdialog" aria-label="Review before continuing">
          <div className="hud-review-head">
            <span className="hud-review-kicker">Check before it happens</span>
            <span className="hud-review-time">{Math.ceil(remaining / 1000)}s</span>
          </div>
          <div className="hud-review-bar">
            <span style={{ width: `${progress}%` }} />
          </div>
          <div className="hud-review-actions">
            <button type="button" className="hud-btn hud-btn--approve" onClick={() => void bridge.approve()}>
              Approve now
            </button>
            <button type="button" className="hud-btn hud-btn--cancel" onClick={() => void bridge.decline()}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
