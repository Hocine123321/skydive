import { useEffect, useState } from 'react'
import type { SkydiveBridge } from '../../shared/api'
import type { OverlayState } from '../../shared/types'

const EMPTY: OverlayState = { width: 1, height: 1, items: [] }

export function Overlay({ bridge }: { bridge: SkydiveBridge }): React.JSX.Element {
  const [state, setState] = useState<OverlayState>(EMPTY)

  useEffect(() => {
    void bridge
      .getState()
      .then((app) => undefined)
      .catch(() => undefined)
    return bridge.onOverlay((next) => setState(next))
  }, [bridge])

  return (
    <svg
      className="overlay-svg"
      viewBox={`0 0 ${Math.max(1, state.width)} ${Math.max(1, state.height)}`}
      preserveAspectRatio="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <marker id="ov-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 10 5 0 10Z" fill="#ff5b2e" />
        </marker>
      </defs>
      {state.items.map((item) => {
        if (item.kind === 'point') {
          return (
            <g key={item.id}>
              <circle cx={item.x} cy={item.y} r={22} className="ov-ring" />
              <circle cx={item.x} cy={item.y} r={5} className="ov-dot" />
            </g>
          )
        }
        if (item.kind === 'circle') {
          return <circle key={item.id} cx={item.x} cy={item.y} r={item.r ?? 30} className="ov-circle" />
        }
        if (item.kind === 'arrow') {
          return (
            <line
              key={item.id}
              x1={item.x}
              y1={item.y}
              x2={item.x2 ?? item.x}
              y2={item.y2 ?? item.y}
              className="ov-arrow"
              markerEnd="url(#ov-arrow)"
            />
          )
        }
        const label = item.text ?? ''
        const width = Math.min(420, Math.max(54, label.length * 8.4 + 26))
        return (
          <g key={item.id}>
            <rect x={item.x + 14} y={item.y - 34} width={width} height={30} rx={9} className="ov-label-bg" />
            <text x={item.x + 27} y={item.y - 14} className="ov-label-text">
              {label}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
