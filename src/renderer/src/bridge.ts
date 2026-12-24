import type { SkydiveBridge } from '../../shared/api'

declare global {
  interface Window {
    skydive?: SkydiveBridge
  }
}

export function getBridge(): SkydiveBridge | undefined {
  if (typeof window === 'undefined') return undefined
  return window.skydive
}
