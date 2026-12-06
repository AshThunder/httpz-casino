import { useId } from 'react'

/** Printed felt text along an arc, as on a real table layout. */
export function FeltArc({
  lines,
  width = 760,
}: {
  lines: { text: string; size: number; color?: string; r: number }[]
  width?: number
}) {
  const uid = useId()
  return (
    <svg
      className="felt-arc max-w-full"
      width={width}
      height={Math.round(width * 0.135)}
      viewBox="-400 78 800 108"
      style={{ margin: '-6px 0 -4px' }}
      aria-hidden="true"
    >
      {lines.map((l, i) => {
        const pathId = `arc-${uid}-${i}-${l.r}`
        const yOffset = i * 37
        return (
          <g key={i}>
            <path
              id={pathId}
              d={`M${-l.r} ${yOffset}A${l.r} ${l.r * 0.42} 0 0 0 ${l.r} ${yOffset}`}
              fill="none"
            />
            <text
              fontFamily="var(--font-display), serif"
              fontWeight="700"
              fontSize={l.size}
              letterSpacing={l.size * 0.22}
              fill={l.color ?? '#D4AF37'}
              textAnchor="middle"
            >
              <textPath href={`#${pathId}`} startOffset="50%">
                {l.text}
              </textPath>
            </text>
          </g>
        )
      })}
    </svg>
  )
}
