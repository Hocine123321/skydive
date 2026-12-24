interface BrandMarkProps {
  size?: number
}

/** A canopy over three speed lines. */
export function BrandMark({ size = 30 }: BrandMarkProps): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="30" height="30" rx="9" fill="#101e2c" stroke="rgba(168,196,222,.26)" />
      <path
        d="M6.2 14.3C9 8.7 14.4 5.8 21.8 6.4c1.8.1 3.1.8 4 2-2.8 1.8-5.9 2.7-9.2 2.7-3.5 0-6.6 1.1-9.2 3.4l-1.2-.2Z"
        fill="#ff5b2e"
      />
      <path d="M12 17.2h11.4M14.3 20.7h8.9M16.8 24.2h6" stroke="#f3f7fa" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}

export function Wordmark(): React.JSX.Element {
  return (
    <div className="wordmark">
      <BrandMark />
      <div>
        <span className="wordmark-name">Skydive</span>
        <span className="wordmark-sub">Linux desktop agent</span>
      </div>
    </div>
  )
}
