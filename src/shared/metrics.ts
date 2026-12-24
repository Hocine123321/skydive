/** Small latency summary helpers shared by the session loop and the HUD. */

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const clamped = Math.max(0, Math.min(1, p))
  const index = clamped * (sorted.length - 1)
  const low = Math.floor(index)
  const high = Math.ceil(index)
  const a = sorted[low] ?? sorted[0]!
  const b = sorted[high] ?? sorted[sorted.length - 1]!
  return Math.round(a + (b - a) * (index - low))
}

export interface LatencySummary {
  last: number | null
  p50: number | null
  p95: number | null
}

export class LatencySummaryTracker {
  private samples: number[] = []

  record(latencyMs: number): void {
    if (!Number.isFinite(latencyMs) || latencyMs < 0) return
    this.samples.push(Math.round(latencyMs))
    if (this.samples.length > 200) this.samples.shift()
  }

  summary(): LatencySummary {
    return {
      last: this.samples.length > 0 ? this.samples[this.samples.length - 1]! : null,
      p50: percentile(this.samples, 0.5),
      p95: percentile(this.samples, 0.95)
    }
  }

  reset(): void {
    this.samples = []
  }
}

export function formatMs(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—'
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`
  return `${Math.round(value)} ms`
}
