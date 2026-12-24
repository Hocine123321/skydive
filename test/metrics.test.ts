import { describe, expect, it } from 'vitest'
import { LatencySummaryTracker, percentile } from '../src/shared/metrics'

describe('latency summaries', () => {
  it('returns null for no samples', () => {
    expect(percentile([], 0.5)).toBeNull()
    expect(new LatencySummaryTracker().summary()).toEqual({ last: null, p50: null, p95: null })
  })

  it('computes p50 and p95 without mutating the input', () => {
    const values = [400, 100, 300, 200, 500]
    expect(percentile(values, 0.5)).toBe(300)
    expect(percentile(values, 0.95)).toBe(480)
    expect(values).toEqual([400, 100, 300, 200, 500])
  })

  it('tracks the last value and summary', () => {
    const tracker = new LatencySummaryTracker()
    tracker.record(120)
    tracker.record(80)
    tracker.record(1000)
    expect(tracker.summary()).toEqual({ last: 1000, p50: 120, p95: 920 })
    tracker.reset()
    expect(tracker.summary().last).toBeNull()
  })
})
