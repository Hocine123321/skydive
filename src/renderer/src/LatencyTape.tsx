import { formatMs } from '../../shared/metrics'

interface LatencyTapeProps {
  value: number | null
  label?: string
  size?: 'compact' | 'large'
}

const MAX_MS = 2000

/**
 * The latency tape: a real readout from measured requests, not a decoration.
 * It maps 0–2000 ms across the track; anything above 2 s pins to the end.
 */
export function LatencyTape({ value, label = 'Time to first action', size = 'compact' }: LatencyTapeProps): React.JSX.Element {
  const percent = value === null ? 0 : Math.max(0, Math.min(100, (value / MAX_MS) * 100))
  const tone = value === null ? 'idle' : value <= 600 ? 'fast' : value <= 1300 ? 'mid' : 'slow'
  return (
    <div className={`latency-tape latency-tape--${size} latency-tape--${tone}`} role="img" aria-label={value === null ? 'No latency measured yet' : `${label}: ${formatMs(value)}`}>
      <div className="latency-tape-head">
        <span className="latency-tape-label">{label}</span>
        <span className="latency-tape-value">{formatMs(value)}</span>
      </div>
      <div className="latency-tape-track">
        <div className="latency-tape-fill" style={{ width: `${percent}%` }} />
        {value !== null && <span className="latency-tape-marker" style={{ left: `${percent}%` }} />}
      </div>
      <div className="latency-tape-scale" aria-hidden="true">
        <span>0</span>
        <span>1 s</span>
        <span>2 s+</span>
      </div>
    </div>
  )
}
