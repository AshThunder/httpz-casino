import { memo, useId } from 'react'
import { CardBack } from '@/components/CardBack'
import { Chip, ChipStack } from '@/components/Chip'
import type { GameKey } from '@/config/contracts'

/** Authentic European single-zero roulette pocket order (37 pockets). */
const EUROPEAN_POCKETS = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14,
  31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
] as const

const RED_POCKETS = new Set([
  1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
])

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) }
}

function wedgePath(
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  startDeg: number,
  endDeg: number,
) {
  const p1 = polarToCartesian(cx, cy, rOuter, startDeg)
  const p2 = polarToCartesian(cx, cy, rOuter, endDeg)
  const p3 = polarToCartesian(cx, cy, rInner, endDeg)
  const p4 = polarToCartesian(cx, cy, rInner, startDeg)
  return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${rOuter} ${rOuter} 0 0 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)} A ${rInner} ${rInner} 0 0 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)} Z`
}

const WHEEL_SPOKES = Array.from({ length: 8 }, (_, i) => i * 45)
const WHEEL_DEFLECTORS = Array.from({ length: 8 }, (_, i) => i * 45 + 22.5)

/**
 * Reusable museum-grade European single-zero roulette wheel SVG.
 * Used both in the Hero centerpiece and in the Roulette table vignette.
 */
const EuropeanRouletteWheelSvg = memo(function EuropeanRouletteWheelSvg({
  spin = true,
  showBall = true,
  className = '',
}: {
  spin?: boolean
  showBall?: boolean
  className?: string
}) {
  const uid = useId()
  const cx = 220
  const cy = 220
  const step = 360 / EUROPEAN_POCKETS.length
  const spokes = WHEEL_SPOKES
  const deflectors = WHEEL_DEFLECTORS

  return (
    <svg viewBox="0 0 440 440" className={className} aria-label="European single-zero roulette wheel">
      <defs>
        <radialGradient id={`${uid}-wood-outer`} cx="45%" cy="38%" r="65%">
          <stop offset="0%" stopColor="#6D381B" />
          <stop offset="52%" stopColor="#4A230E" />
          <stop offset="86%" stopColor="#2C1307" />
          <stop offset="100%" stopColor="#1A0B04" />
        </radialGradient>
        <radialGradient id={`${uid}-wood-track`} cx="50%" cy="46%" r="55%">
          <stop offset="0%" stopColor="#2A1207" />
          <stop offset="72%" stopColor="#3F1D0C" />
          <stop offset="100%" stopColor="#5D2D15" />
        </radialGradient>
        <radialGradient id={`${uid}-cone`} cx="42%" cy="36%" r="68%">
          <stop offset="0%" stopColor="#8A5126" />
          <stop offset="48%" stopColor="#5E3214" />
          <stop offset="88%" stopColor="#351908" />
          <stop offset="100%" stopColor="#1E0E04" />
        </radialGradient>
        <linearGradient id={`${uid}-gold`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFF0B8" />
          <stop offset="35%" stopColor="#DFBA4A" />
          <stop offset="70%" stopColor="#B88E25" />
          <stop offset="100%" stopColor="#6E5111" />
        </linearGradient>
        <radialGradient id={`${uid}-cap`} cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#FFF6D1" />
          <stop offset="45%" stopColor="#D4AF37" />
          <stop offset="100%" stopColor="#6E5111" />
        </radialGradient>
        <radialGradient id={`${uid}-ball`} cx="35%" cy="30%" r="65%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="58%" stopColor="#EAE3D2" />
          <stop offset="100%" stopColor="#9E9480" />
        </radialGradient>
        <filter id={`${uid}-shadow`} x="-15%" y="-15%" width="130%" height="130%">
          <feDropShadow dx="0" dy="10" stdDeviation="12" floodColor="#000000" floodOpacity="0.65" />
        </filter>
      </defs>

      {/* Outer mahogany rim */}
      <g filter={`url(#${uid}-shadow)`}>
        <circle cx={cx} cy={cy} r="206" fill={`url(#${uid}-wood-outer)`} stroke="#140903" strokeWidth="2" />
        <circle cx={cx} cy={cy} r="204" fill="none" stroke="#9B5C34" strokeOpacity="0.24" strokeWidth="1.5" />
        {/* Ball track recess */}
        <circle cx={cx} cy={cy} r="186" fill={`url(#${uid}-wood-track)`} stroke="#1D0C04" strokeWidth="2" />
        <circle cx={cx} cy={cy} r="185" fill="none" stroke={`url(#${uid}-gold)`} strokeOpacity="0.5" strokeWidth="1.4" />
      </g>

      {/* 8 brass diamond canoe deflectors along the outer mahogany track */}
      {deflectors.map((angle) => (
        <g key={angle} transform={`rotate(${angle} ${cx} ${cy})`}>
          <polygon
            points={`${cx},38 ${cx + 8},44 ${cx},50 ${cx - 8},44`}
            fill={`url(#${uid}-gold)`}
            stroke="#3B2508"
            strokeWidth="0.7"
          />
        </g>
      ))}

      {/* Rotating wheel head */}
      <g className={spin ? 'roulette-spin' : undefined}>
        {/* Outer brass ring around pockets */}
        <circle cx={cx} cy={cy} r="160" fill="#0E1210" stroke={`url(#${uid}-gold)`} strokeWidth="2.5" />

        {/* 37 European pockets */}
        {EUROPEAN_POCKETS.map((num, i) => {
          const startDeg = i * step - step / 2
          const endDeg = startDeg + step
          const midDeg = i * step
          const fill = num === 0 ? '#116B3E' : RED_POCKETS.has(num) ? '#A31720' : '#111513'
          const innerFill = num === 0 ? '#0B4E2D' : RED_POCKETS.has(num) ? '#7D1017' : '#0A0D0C'
          const labelPos = polarToCartesian(cx, cy, 144, midDeg)

          return (
            <g key={num}>
              {/* Outer number band */}
              <path
                d={wedgePath(cx, cy, 158, 128, startDeg, endDeg)}
                fill={fill}
                stroke="#D4AF37"
                strokeWidth="0.9"
              />
              {/* Inner pocket well */}
              <path
                d={wedgePath(cx, cy, 128, 104, startDeg, endDeg)}
                fill={innerFill}
                stroke="#D4AF37"
                strokeOpacity="0.85"
                strokeWidth="0.95"
              />
              {/* Pocket number */}
              <text
                x={labelPos.x}
                y={labelPos.y}
                fill="#F5F0E6"
                fontSize="10.2"
                fontWeight="700"
                fontFamily="var(--font-display), Georgia, serif"
                textAnchor="middle"
                dominantBaseline="central"
                transform={`rotate(${midDeg} ${labelPos.x.toFixed(2)} ${labelPos.y.toFixed(2)})`}
              >
                {num}
              </text>
            </g>
          )
        })}

        {/* Brass fret dividers */}
        <circle cx={cx} cy={cy} r="128" fill="none" stroke={`url(#${uid}-gold)`} strokeWidth="1.6" />
        <circle cx={cx} cy={cy} r="104" fill="none" stroke={`url(#${uid}-gold)`} strokeWidth="2.2" />

        {/* Inner mahogany cone */}
        <circle cx={cx} cy={cy} r="102" fill={`url(#${uid}-cone)`} />
        <circle cx={cx} cy={cy} r="96" fill="none" stroke="#F2DC91" strokeOpacity="0.16" strokeWidth="1" />
        <circle cx={cx} cy={cy} r="44" fill="none" stroke={`url(#${uid}-gold)`} strokeOpacity="0.4" strokeWidth="1" />

        {/* 8-spoke brushed gold turret */}
        <g>
          {spokes.map((angle) => (
            <g key={angle} transform={`rotate(${angle} ${cx} ${cy})`}>
              {/* Soft drop shadow beneath spoke */}
              <rect
                x={cx - 3.2}
                y={cy - 76}
                width="6.4"
                height="60"
                rx="3"
                fill="#000"
                opacity="0.32"
                transform="translate(1.5, 2.5)"
              />
              {/* Tapered brass spoke */}
              <path
                d={`M ${cx - 3.6} ${cy - 18} L ${cx - 2.1} ${cy - 74} L ${cx + 2.1} ${cy - 74} L ${cx + 3.6} ${cy - 18} Z`}
                fill={`url(#${uid}-gold)`}
                stroke="#4D350A"
                strokeWidth="0.6"
              />
              {/* Finial sphere at spoke tip */}
              <circle cx={cx} cy={cy - 76} r="4.6" fill={`url(#${uid}-cap)`} stroke="#4D350A" strokeWidth="0.6" />
            </g>
          ))}
          {/* Turret central collar & cap */}
          <circle cx={cx} cy={cy} r="24" fill="#1C1408" stroke={`url(#${uid}-gold)`} strokeWidth="3.2" />
          <circle cx={cx} cy={cy} r="16" fill={`url(#${uid}-cap)`} stroke="#5B3F0B" strokeWidth="1" />
          <circle cx={cx} cy={cy} r="7.5" fill="#1A1206" stroke="#F2DC91" strokeWidth="1.1" />
          <circle cx={cx - 2} cy={cy - 2} r="2.2" fill="#FFF7D6" opacity="0.85" />
        </g>
      </g>

      {/* Ivory roulette ball resting on the outer track */}
      {showBall && (
        <g>
          <circle cx="371" cy="296" r="8.4" fill="#000" opacity="0.45" />
          <circle cx="369" cy="293" r="7.6" fill={`url(#${uid}-ball)`} stroke="#5E5649" strokeWidth="0.6" />
        </g>
      )}
    </svg>
  )
})

/**
 * Hero centerpiece: Museum-grade European roulette wheel over a deep emerald
 * felt halo, flanked by 3 floating shaded casino chips (10, 50, 250).
 */
export const HeroRouletteCenterpiece = memo(function HeroRouletteCenterpiece() {
  return (
    <div className="relative mx-auto flex aspect-square w-full max-w-[440px] items-center justify-center select-none">
      {/* Ambient emerald felt halo */}
      <div
        className="pointer-events-none absolute inset-[3%] rounded-full border border-[#D4AF37]/15"
        style={{
          background:
            'radial-gradient(circle at 50% 48%, #134637 0%, #09271E 54%, #051611 78%, transparent 100%)',
          boxShadow: '0 32px 90px -24px rgba(0, 0, 0, 0.92), inset 0 0 60px rgba(0,0,0,0.65)',
        }}
      />
      {/* Subtle outer champagne shimmer */}
      <div
        className="pointer-events-none absolute inset-[-6%] rounded-full opacity-35 blur-3xl"
        style={{
          background:
            'radial-gradient(circle at 60% 35%, rgba(212, 175, 55, 0.22), rgba(11, 43, 34, 0.35) 55%, transparent 75%)',
        }}
      />

      {/* Roulette wheel */}
      <EuropeanRouletteWheelSvg
        spin
        showBall
        className="relative z-10 h-[86%] w-[86%]"
      />

      {/* Floating chip 1: Top-left (10 cCHIP - emerald) */}
      <div
        className="chip-float-a absolute left-[6%] top-[10%] z-20"
        style={{ filter: 'drop-shadow(0 14px 18px rgba(0,0,0,0.72))' }}
      >
        <Chip value={10} size={62} />
      </div>

      {/* Floating chip 2: Bottom-left (50 cCHIP - navy/gold) */}
      <div
        className="chip-float-b absolute bottom-[12%] left-[3%] z-20"
        style={{ filter: 'drop-shadow(0 14px 18px rgba(0,0,0,0.72))' }}
      >
        <Chip value={50} size={58} />
      </div>

      {/* Floating chip 3: Bottom-right (250 cCHIP - burgundy/gold) */}
      <div
        className="chip-float-c absolute bottom-[8%] right-[2%] z-20"
        style={{ filter: 'drop-shadow(0 16px 22px rgba(0,0,0,0.78))' }}
      >
        <Chip value={250} size={74} />
      </div>
    </div>
  )
})

/* ========================================================================== */
/* Individual Emerald-Felt Game Vignettes                                     */
/* ========================================================================== */

function BlackjackVignette({ tall }: { tall?: boolean }) {
  const uid = useId()
  const cardW = tall ? 112 : 76
  const cardH = Math.round(cardW * 1.4)

  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center px-5 py-6">
      {/* Curved felt arc typography */}
      <svg
        viewBox="0 0 360 110"
        className={`pointer-events-none absolute inset-x-0 ${tall ? 'bottom-4' : 'bottom-1'} mx-auto w-[92%] opacity-85`}
        aria-hidden="true"
      >
        <defs>
          <path id={`${uid}-arc`} d="M 28 32 Q 180 104 332 32" fill="none" />
          <path id={`${uid}-sub`} d="M 56 54 Q 180 112 304 54" fill="none" />
        </defs>
        <text
          fill="#D4AF37"
          fillOpacity="0.65"
          fontSize={tall ? '11.5' : '11'}
          letterSpacing="3.8"
          fontWeight="600"
          fontFamily="var(--font-display), Georgia, serif"
        >
          <textPath href={`#${uid}-arc`} startOffset="50%" textAnchor="middle">
            BLACKJACK PAYS 3 TO 2
          </textPath>
        </text>
        {tall && (
          <text
            fill="#F2DC91"
            fillOpacity="0.34"
            fontSize="7.6"
            letterSpacing="3"
            fontWeight="500"
            fontFamily="var(--font-mono), monospace"
          >
            <textPath href={`#${uid}-sub`} startOffset="50%" textAnchor="middle">
              DEALER HOLE CARD SEALED UNDER FHE
            </textPath>
          </text>
        )}
      </svg>

      {/* Fanned real playing cards + sealed crimson Z-crested CardBack */}
      <div
        className={`relative flex items-center justify-center ${tall ? '-mt-10' : '-mt-5'}`}
        style={{ width: tall ? 255 : 178, height: cardH + 22 }}
      >
        {/* Ace of Hearts */}
        <img
          src="/assets/cards/AH.png"
          alt="Ace of Hearts"
          width={cardW}
          height={cardH}
          className="absolute rounded-[7%] bg-white shadow-[0_14px_28px_rgba(0,0,0,0.65)]"
          style={{
            left: tall ? '8%' : '6%',
            top: '8%',
            transform: 'rotate(-13deg)',
            width: cardW,
            height: cardH,
          }}
        />
        {/* King of Spades */}
        <img
          src="/assets/cards/KS.png"
          alt="King of Spades"
          width={cardW}
          height={cardH}
          className="absolute rounded-[7%] bg-white shadow-[0_16px_30px_rgba(0,0,0,0.7)]"
          style={{
            left: tall ? '32%' : '30%',
            top: '2%',
            transform: 'rotate(2deg)',
            width: cardW,
            height: cardH,
          }}
        />
        {/* Sealed Hole Card (CardBack + gold euint8 cipher seal) */}
        <div
          className="absolute"
          style={{
            right: tall ? '4%' : '3%',
            top: '10%',
            transform: 'rotate(16deg)',
            filter: 'drop-shadow(0 16px 24px rgba(0,0,0,0.72))',
          }}
        >
          <CardBack width={cardW} />
          <span className="mono absolute bottom-2.5 left-1/2 -translate-x-1/2 rounded-full border border-[#F2DC91]/70 bg-[#120A07]/90 px-2 py-0.5 text-[9px] font-semibold tracking-wider text-[#F2DC91] shadow-md">
            euint8
          </span>
        </div>
      </div>

      {/* Stacked chips at bottom-right */}
      <div className={`absolute ${tall ? 'bottom-3 right-3.5' : 'bottom-2.5 right-3'}`}>
        <ChipStack values={tall ? [25, 100, 25] : [25, 100]} size={tall ? 36 : 28} />
      </div>
    </div>
  )
}

function MinesVignette() {
  const safeIndices = new Set([2, 8, 16])
  const mineIndex = 13

  return (
    <div className="relative flex h-full w-full items-center justify-center px-5 py-4">
      {/* Subtle euint32 badge */}
      <span className="mono absolute right-3.5 top-3 rounded-full border border-[#D4AF37]/35 bg-[#071611]/85 px-2 py-0.5 text-[9.5px] font-medium tracking-wider text-[#F2DC91]">
        euint32
      </span>

      {/* 5x5 obsidian-gold vault grid */}
      <div className="relative scale-[0.86] overflow-hidden rounded-xl border border-[#D4AF37]/25 bg-[#09120F]/90 p-2.5 shadow-[0_18px_40px_rgba(0,0,0,0.7)]">
        {/* Subtle emerald cipher scanline */}
        <div
          className="cipher-scanline pointer-events-none absolute inset-x-0 top-0 h-10"
          style={{
            background:
              'linear-gradient(180deg, transparent, rgba(52, 211, 153, 0.22), transparent)',
          }}
        />
        <div className="grid grid-cols-5 gap-1.5">
          {Array.from({ length: 25 }, (_, i) => {
            const isSafe = safeIndices.has(i)
            const isMine = i === mineIndex
            return (
              <div
                key={i}
                className={`relative grid h-7 w-7 place-items-center rounded-[5px] border transition-colors ${
                  isSafe
                    ? 'border-[#D4AF37]/75 bg-gradient-to-br from-[#2B220B] to-[#141108] shadow-[0_0_12px_rgba(212,175,55,0.38)]'
                    : isMine
                      ? 'border-[#A8161F]/80 bg-gradient-to-br from-[#3D1016] to-[#1A080B] shadow-[0_0_12px_rgba(168,22,31,0.45)]'
                      : 'border-white/[0.07] bg-gradient-to-b from-[#171E1B] to-[#0E1311]'
                }`}
              >
                {isSafe && (
                  <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
                    <polygon
                      points="12,3 20,10 12,21 4,10"
                      fill="#F2DC91"
                      stroke="#8C6D1F"
                      strokeWidth="1.2"
                    />
                    <polygon points="12,3 16,10 12,21 8,10" fill="#FFF7D6" opacity="0.45" />
                  </svg>
                )}
                {isMine && (
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" aria-hidden="true">
                    <circle cx="12" cy="12" r="5" fill="#E0434E" />
                    <path
                      d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.2 2.2M16.2 16.2l2.2 2.2M18.4 5.6l-2.2 2.2M7.8 16.2l-2.2 2.2"
                      stroke="#FF9A9A"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  </svg>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function CoinflipVignette() {
  const uid = useId()
  return (
    <div className="relative flex h-full w-full items-center justify-center px-5 py-4">
      <span className="mono absolute right-3.5 top-3 rounded-full border border-[#D4AF37]/35 bg-[#071611]/85 px-2 py-0.5 text-[9.5px] font-medium tracking-wider text-[#F2DC91]">
        ebool · 1.96×
      </span>
      <div
        className="pointer-events-none absolute h-28 w-28 rounded-full opacity-35 blur-2xl"
        style={{ background: 'radial-gradient(circle, #D4AF37, transparent 70%)' }}
      />
      <svg
        width="172"
        height="132"
        viewBox="0 0 172 132"
        className="drop-shadow-[0_14px_22px_rgba(0,0,0,0.72)]"
        aria-label="Sovereign gold and obsidian Z-coin mid-flip"
      >
        <defs>
          <linearGradient id={`${uid}-coin-gold`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FFF5C4" />
            <stop offset="40%" stopColor="#DFBA4A" />
            <stop offset="80%" stopColor="#A67D1A" />
            <stop offset="100%" stopColor="#6A4D0D" />
          </linearGradient>
          <linearGradient id={`${uid}-coin-obs`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#2A332E" />
            <stop offset="60%" stopColor="#121715" />
            <stop offset="100%" stopColor="#080B0A" />
          </linearGradient>
        </defs>
        {/* Motion spin arcs */}
        <path
          d="M 24 72 A 64 26 -14 0 1 148 56"
          fill="none"
          stroke="#F2DC91"
          strokeOpacity="0.35"
          strokeWidth="1.4"
          strokeDasharray="4 4"
        />
        <path
          d="M 32 88 A 56 20 -14 0 0 142 72"
          fill="none"
          stroke="#D4AF37"
          strokeOpacity="0.28"
          strokeWidth="1.2"
        />
        {/* Obsidian reverse coin trailing */}
        <g transform="translate(50, 74) rotate(-18)">
          <ellipse cx="0" cy="0" rx="28" ry="34" fill={`url(#${uid}-coin-obs)`} stroke="#D4AF37" strokeWidth="2.2" />
          <ellipse cx="0" cy="0" rx="21" ry="26" fill="none" stroke="#D4AF37" strokeOpacity="0.45" strokeWidth="1" />
          <text
            x="0"
            y="6"
            textAnchor="middle"
            fill="#F2DC91"
            fontSize="16"
            fontWeight="700"
            fontFamily="var(--font-mono), monospace"
          >
            0x
          </text>
        </g>
        {/* Gleaming gold Z-coin front mid-flip */}
        <g transform="translate(106, 62) rotate(12)">
          <ellipse cx="4" cy="2" rx="34" ry="42" fill="#5D420B" />
          <ellipse cx="0" cy="0" rx="34" ry="42" fill={`url(#${uid}-coin-gold)`} stroke="#FFF5C4" strokeWidth="2" />
          <ellipse cx="0" cy="0" rx="26" ry="33" fill="none" stroke="#5B3F0B" strokeOpacity="0.6" strokeWidth="1.2" />
          <text
            x="0"
            y="11"
            textAnchor="middle"
            fill="#1D1404"
            fontSize="34"
            fontWeight="800"
            fontFamily="var(--font-display), Georgia, serif"
          >
            Z
          </text>
        </g>
      </svg>
      <div className="absolute bottom-5 right-4">
        <ChipStack values={[25, 100]} size={30} />
      </div>
    </div>
  )
}

function BaccaratVignette() {
  const uid = useId()
  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center px-4 py-4">
      <svg
        viewBox="0 0 320 68"
        className="pointer-events-none absolute bottom-0.5 inset-x-0 mx-auto w-[92%] opacity-80"
        aria-hidden="true"
      >
        <defs>
          <path id={`${uid}-bac-arc`} d="M 24 26 Q 160 64 296 26" fill="none" />
        </defs>
        <text
          fill="#D4AF37"
          fillOpacity="0.7"
          fontSize="10.2"
          letterSpacing="3.4"
          fontWeight="600"
          fontFamily="var(--font-display), Georgia, serif"
        >
          <textPath href={`#${uid}-bac-arc`} startOffset="50%" textAnchor="middle">
            PUNTO 9 · BANCO 9
          </textPath>
        </text>
      </svg>

      <div className="-mt-8 flex items-center justify-center gap-6">
        {/* Player Natural 9 */}
        <div className="relative flex flex-col items-center">
          <div className="relative h-[80px] w-[90px]">
            <img
              src="/assets/cards/9H.png"
              alt="9 of Hearts"
              width={56}
              height={78}
              className="absolute left-0 top-1 rounded-[6%] bg-white shadow-[0_10px_18px_rgba(0,0,0,0.68)]"
              style={{ transform: 'rotate(-9deg)', width: 56, height: 78 }}
            />
            <img
              src="/assets/cards/KS.png"
              alt="King of Spades"
              width={56}
              height={78}
              className="absolute right-0 top-0 rounded-[6%] bg-white shadow-[0_12px_20px_rgba(0,0,0,0.72)]"
              style={{ transform: 'rotate(7deg)', width: 56, height: 78 }}
            />
          </div>
          <span className="mono mt-1.5 rounded-full border border-sky-400/50 bg-sky-950/85 px-2 py-0.5 text-[9px] font-bold text-sky-200">
            PLAYER · 9
          </span>
        </div>

        {/* Banker Natural 9 */}
        <div className="relative flex flex-col items-center">
          <div className="relative h-[80px] w-[90px]">
            <img
              src="/assets/cards/4D.png"
              alt="4 of Diamonds"
              width={56}
              height={78}
              className="absolute left-0 top-1 rounded-[6%] bg-white shadow-[0_10px_18px_rgba(0,0,0,0.68)]"
              style={{ transform: 'rotate(-8deg)', width: 56, height: 78 }}
            />
            <img
              src="/assets/cards/5S.png"
              alt="5 of Spades"
              width={56}
              height={78}
              className="absolute right-0 top-0 rounded-[6%] bg-white shadow-[0_12px_20px_rgba(0,0,0,0.72)]"
              style={{ transform: 'rotate(8deg)', width: 56, height: 78 }}
            />
          </div>
          <span className="mono mt-1.5 rounded-full border border-rose-400/50 bg-rose-950/85 px-2 py-0.5 text-[9px] font-bold text-rose-200">
            BANKER · 9
          </span>
        </div>
      </div>
    </div>
  )
}

function SlotsVignette() {
  return (
    <div className="relative flex h-full w-full items-center justify-center px-5 py-4">
      <span className="mono absolute right-3.5 top-3 rounded-full border border-[#D4AF37]/45 bg-[#2A1F08]/90 px-2 py-0.5 text-[9.5px] font-semibold tracking-wider text-[#F2DC91]">
        Up to 50×
      </span>
      <div className="relative rounded-2xl border-2 border-[#D4AF37]/65 bg-gradient-to-b from-[#1A1F1D] via-[#0A0E0C] to-[#141816] p-3 shadow-[0_18px_38px_rgba(0,0,0,0.78)]">
        {/* Payline */}
        <div className="pointer-events-none absolute inset-x-2 top-1/2 -translate-y-1/2 border-t border-dashed border-[#D4AF37]/50" />
        <div className="grid grid-cols-3 gap-2">
          {[0, 1, 2].map((reel) => (
            <div
              key={reel}
              className="flex h-[74px] w-[54px] flex-col items-center justify-center rounded-lg border border-[#F2DC91]/55 bg-gradient-to-b from-[#29200A] via-[#131715] to-[#1E1708] shadow-[inset_0_0_16px_rgba(212,175,55,0.22)]"
            >
              <span
                className="text-4xl font-bold leading-none text-[#FFF2BE] drop-shadow-[0_2px_10px_rgba(212,175,55,0.65)]"
                style={{ fontFamily: 'var(--font-display), Georgia, serif' }}
              >
                7
              </span>
              <span className="mono mt-0.5 text-[7.5px] tracking-widest text-[#D4AF37]">
                CIPHER
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function ThreeCardPokerVignette() {
  return (
    <div className="relative flex h-full w-full items-center justify-center gap-4 px-4 py-4">
      {/* 3 Fanned Player Cards (Straight Flush Q-K-A Spades) */}
      <div className="relative h-[96px] w-[114px]">
        <img
          src="/assets/cards/QS.png"
          alt="Queen of Spades"
          width={58}
          height={81}
          className="absolute left-0 top-2 rounded-[6%] bg-white shadow-[0_12px_20px_rgba(0,0,0,0.68)]"
          style={{ transform: 'rotate(-14deg)', width: 58, height: 81 }}
        />
        <img
          src="/assets/cards/KS.png"
          alt="King of Spades"
          width={58}
          height={81}
          className="absolute left-[26px] top-0.5 rounded-[6%] bg-white shadow-[0_14px_22px_rgba(0,0,0,0.72)]"
          style={{ transform: 'rotate(-1deg)', width: 58, height: 81 }}
        />
        <img
          src="/assets/cards/AS.png"
          alt="Ace of Spades"
          width={58}
          height={81}
          className="absolute right-0 top-2 rounded-[6%] bg-white shadow-[0_14px_24px_rgba(0,0,0,0.75)]"
          style={{ transform: 'rotate(13deg)', width: 58, height: 81 }}
        />
      </div>

      {/* 3 Sealed Dealer CardBacks */}
      <div className="relative h-[96px] w-[108px]">
        <div
          className="absolute left-0 top-2"
          style={{ transform: 'rotate(-10deg)', filter: 'drop-shadow(0 10px 14px rgba(0,0,0,0.65))' }}
        >
          <CardBack width={56} />
        </div>
        <div
          className="absolute left-[24px] top-1"
          style={{ transform: 'rotate(2deg)', filter: 'drop-shadow(0 12px 16px rgba(0,0,0,0.7))' }}
        >
          <CardBack width={56} />
        </div>
        <div
          className="absolute right-0 top-2.5"
          style={{ transform: 'rotate(13deg)', filter: 'drop-shadow(0 12px 18px rgba(0,0,0,0.72))' }}
        >
          <CardBack width={56} />
          <span className="mono absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded-full border border-[#F2DC91]/70 bg-[#120A07]/90 px-1.5 py-0.5 text-[7.5px] font-semibold text-[#F2DC91]">
            SEALED
          </span>
        </div>
      </div>
    </div>
  )
}

function HoldemVignette() {
  return (
    <div className="relative flex h-full w-full items-center justify-center px-5 py-4">
      <div className="relative h-[126px] w-[184px]">
        {/* Crimson CardBack with cipher seal */}
        <div
          className="absolute left-0 top-3"
          style={{
            transform: 'rotate(-14deg)',
            filter: 'drop-shadow(0 12px 18px rgba(0,0,0,0.65))',
          }}
        >
          <CardBack width={76} />
          <span className="mono absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border border-[#F2DC91]/70 bg-[#120A07]/90 px-1.5 py-0.5 text-[8px] font-semibold tracking-wider text-[#F2DC91]">
            ACL
          </span>
        </div>
        {/* Ace of Spades */}
        <img
          src="/assets/cards/AS.png"
          alt="Ace of Spades"
          width={76}
          height={106}
          className="absolute left-[46px] top-1 rounded-[7%] bg-white shadow-[0_14px_24px_rgba(0,0,0,0.7)]"
          style={{ transform: 'rotate(-2deg)', width: 76, height: 106 }}
        />
        {/* King of Hearts */}
        <img
          src="/assets/cards/KH.png"
          alt="King of Hearts"
          width={76}
          height={106}
          className="absolute right-1 top-2 rounded-[7%] bg-white shadow-[0_14px_24px_rgba(0,0,0,0.72)]"
          style={{ transform: 'rotate(11deg)', width: 76, height: 106 }}
        />
      </div>
      <div className="absolute bottom-6 right-5">
        <ChipStack values={[10, 25, 10]} size={34} />
      </div>
    </div>
  )
}

/** Crisp ivory die face rendered in SVG for Liar's Dice. */
function IvoryDie({ pips, size = 34 }: { pips: number; size?: number }) {
  const coords: Record<number, [number, number][]> = {
    2: [
      [14, 14],
      [34, 34],
    ],
    5: [
      [13, 13],
      [35, 13],
      [24, 24],
      [13, 35],
      [35, 35],
    ],
    6: [
      [14, 12],
      [34, 12],
      [14, 24],
      [34, 24],
      [14, 36],
      [34, 36],
    ],
  }
  const dots = coords[pips] ?? coords[5]
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      className="drop-shadow-[0_8px_12px_rgba(0,0,0,0.65)]"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`iv-${pips}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FFFDF7" />
          <stop offset="65%" stopColor="#EFE6D5" />
          <stop offset="100%" stopColor="#D2C5AE" />
        </linearGradient>
      </defs>
      <rect
        x="2"
        y="2"
        width="44"
        height="44"
        rx="9"
        fill={`url(#iv-${pips})`}
        stroke="#B8AA92"
        strokeWidth="1.2"
      />
      {dots.map(([cx, cy], idx) => (
        <circle key={idx} cx={cx} cy={cy} r="3.6" fill="#181512" />
      ))}
    </svg>
  )
}

function LiarsDiceVignette() {
  const uid = useId()
  return (
    <div className="relative flex h-full w-full items-center justify-center gap-5 px-5 py-4">
      {/* Bespoke mahogany/leather dice cup */}
      <svg
        width="74"
        height="94"
        viewBox="0 0 88 112"
        className="drop-shadow-[0_14px_18px_rgba(0,0,0,0.72)]"
        aria-label="Leather dice cup"
      >
        <defs>
          <linearGradient id={`${uid}-cup`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#3B1A0D" />
            <stop offset="32%" stopColor="#6F351C" />
            <stop offset="68%" stopColor="#552713" />
            <stop offset="100%" stopColor="#261007" />
          </linearGradient>
          <linearGradient id={`${uid}-rim`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#9A761F" />
            <stop offset="45%" stopColor="#F2DC91" />
            <stop offset="100%" stopColor="#8C6D1F" />
          </linearGradient>
        </defs>
        <ellipse cx="44" cy="102" rx="34" ry="6" fill="#000" opacity="0.45" />
        {/* Cup body */}
        <path
          d="M 18 16 L 70 16 L 78 96 Q 44 104 10 96 Z"
          fill={`url(#${uid}-cup)`}
          stroke="#1E0C05"
          strokeWidth="1.2"
        />
        {/* Top lip */}
        <ellipse cx="44" cy="16" rx="26" ry="5" fill="#2A1208" stroke="#854426" strokeWidth="1" />
        {/* Brass base band */}
        <path
          d="M 11 86 Q 44 93 77 86 L 78 96 Q 44 103 10 96 Z"
          fill={`url(#${uid}-rim)`}
        />
        {/* Subtle vertical stitch highlight */}
        <line x1="34" y1="22" x2="31" y2="84" stroke="#E0A97E" strokeOpacity="0.16" strokeWidth="2" />
      </svg>

      {/* 3 crisp ivory casino dice */}
      <div className="flex items-center gap-2.5 pt-6">
        <IvoryDie pips={5} size={35} />
        <IvoryDie pips={6} size={35} />
        <IvoryDie pips={2} size={35} />
      </div>
    </div>
  )
}

function RouletteVignette() {
  return (
    <div className="relative flex h-full w-full items-end justify-center overflow-hidden">
      <div className="-mb-[74px] w-[235px]">
        <EuropeanRouletteWheelSvg spin={false} showBall={false} className="h-auto w-full" />
      </div>
    </div>
  )
}

/** Translucent ruby casino die with white pips for Confidential Dice. */
function RubyDie({
  pips,
  rotate,
  size = 54,
}: {
  pips: number
  rotate: number
  size?: number
}) {
  const uid = useId()
  const coords: Record<number, [number, number][]> = {
    5: [
      [15, 15],
      [39, 15],
      [27, 27],
      [15, 39],
      [39, 39],
    ],
    6: [
      [16, 14],
      [38, 14],
      [16, 27],
      [38, 27],
      [16, 40],
      [38, 40],
    ],
  }
  const dots = coords[pips] ?? coords[6]
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 54 54"
      style={{
        transform: `rotate(${rotate}deg)`,
        filter: 'drop-shadow(0 12px 16px rgba(0,0,0,0.68))',
      }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${uid}-ruby`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#D92B38" />
          <stop offset="52%" stopColor="#A61420" />
          <stop offset="100%" stopColor="#690A12" />
        </linearGradient>
      </defs>
      <rect
        x="2"
        y="2"
        width="50"
        height="50"
        rx="10"
        fill={`url(#${uid}-ruby)`}
        stroke="#F47C84"
        strokeOpacity="0.45"
        strokeWidth="1.2"
      />
      {/* Specular top edge */}
      <path d="M 10 5 H 44" stroke="#FFFFFF" strokeOpacity="0.35" strokeWidth="1.5" strokeLinecap="round" />
      {dots.map(([cx, cy], idx) => (
        <circle key={idx} cx={cx} cy={cy} r="3.9" fill="#FFFDF8" />
      ))}
    </svg>
  )
}

function DiceVignette() {
  return (
    <div className="relative flex h-full w-full items-center justify-center gap-6 px-5 py-4">
      <RubyDie pips={6} rotate={-14} size={56} />
      <RubyDie pips={5} rotate={11} size={54} />
      <div
        className="ml-1"
        style={{ filter: 'drop-shadow(0 10px 14px rgba(0,0,0,0.65))' }}
      >
        <Chip value={10} size={46} />
      </div>
    </div>
  )
}

function CrashVignette() {
  const uid = useId()
  return (
    <div className="relative flex h-full w-full items-center justify-center px-6 py-4">
      {/* Crisp Cormorant Garamond multiplier readout */}
      <div className="pointer-events-none absolute top-5 z-10 text-center">
        <span
          className="text-3xl font-semibold tracking-tight text-[var(--ivory)]"
          style={{ fontFamily: 'var(--font-display), Georgia, serif' }}
        >
          2.48×
        </span>
      </div>

      {/* Exponential curve + sealed target line */}
      <svg viewBox="0 0 320 130" className="h-full w-full" aria-hidden="true">
        <defs>
          <linearGradient id={`${uid}-area`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#D4AF37" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#D4AF37" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${uid}-stroke`} x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stopColor="#B68B22" />
            <stop offset="65%" stopColor="#E6C55A" />
            <stop offset="100%" stopColor="#FFF2BF" />
          </linearGradient>
        </defs>

        {/* Dashed sealed target line */}
        <line
          x1="28"
          y1="44"
          x2="292"
          y2="44"
          stroke="#D4AF37"
          strokeOpacity="0.35"
          strokeDasharray="4 5"
          strokeWidth="1"
        />
        <text
          x="32"
          y="38"
          fill="#D4AF37"
          fillOpacity="0.65"
          fontSize="8"
          letterSpacing="1.8"
          fontFamily="var(--font-mono), monospace"
        >
          SEALED TARGET
        </text>

        {/* Area gradient under curve */}
        <path
          d="M 38 112 C 118 109, 182 88, 250 22 L 250 112 Z"
          fill={`url(#${uid}-area)`}
        />

        {/* Luminous exponential curve */}
        <path
          d="M 38 112 C 118 109, 182 88, 250 22"
          fill="none"
          stroke={`url(#${uid}-stroke)`}
          strokeWidth="2.8"
          strokeLinecap="round"
        />

        {/* Apex glow & dot */}
        <circle cx="250" cy="22" r="11" fill="#F2DC91" opacity="0.22" className="apex-pulse" />
        <circle cx="250" cy="22" r="4.5" fill="#FFF7D6" stroke="#D4AF37" strokeWidth="1.4" />
      </svg>
    </div>
  )
}

function PlinkoVignette() {
  const uid = useId()
  const rows = 5
  const pegs: Array<{ x: number; y: number; lit: boolean }> = []
  for (let r = 0; r < rows; r++) {
    const count = r + 3
    const gap = 24
    const startX = 160 - ((count - 1) * gap) / 2
    for (let c = 0; c < count; c++) {
      const lit = (r === 0 && c === 1) || (r === 1 && c === 2) || (r === 2 && c === 2) || (r === 3 && c === 3)
      pegs.push({ x: startX + c * gap, y: 26 + r * 20, lit })
    }
  }
  const slots = ['29×', '4×', '1.4×', '0.2×', '1.4×', '4×', '29×']

  return (
    <div className="relative flex h-full w-full items-center justify-center px-4 py-2">
      <svg viewBox="0 0 320 146" className="h-full w-full" aria-hidden="true">
        <defs>
          <radialGradient id={`${uid}-peg`} cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#FFF7D6" />
            <stop offset="50%" stopColor="#D4AF37" />
            <stop offset="100%" stopColor="#6B4F10" />
          </radialGradient>
          <radialGradient id={`${uid}-ball`} cx="32%" cy="28%" r="70%">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="45%" stopColor="#F2DC91" />
            <stop offset="100%" stopColor="#A67C1E" />
          </radialGradient>
        </defs>

        {/* Glowing bounce path */}
        <path
          d="M 160 12 L 160 22 L 172 42 L 160 62 L 172 82 L 184 102 L 198 122"
          fill="none"
          stroke="#F2DC91"
          strokeOpacity="0.45"
          strokeWidth="1.6"
          strokeDasharray="3 3"
        />

        {/* Gold pegs */}
        {pegs.map((p, idx) => (
          <g key={idx}>
            {p.lit && <circle cx={p.x} cy={p.y} r="7.5" fill="#F2DC91" opacity="0.22" />}
            <circle cx={p.x} cy={p.y} r={p.lit ? 3.4 : 2.8} fill={`url(#${uid}-peg)`} />
          </g>
        ))}

        {/* Falling gold ball */}
        <circle cx="172" cy="76" r="6.2" fill={`url(#${uid}-ball)`} stroke="#FFF7D6" strokeWidth="1" />

        {/* Multiplier slots */}
        {slots.map((label, idx) => {
          const x = 62 + idx * 32.5
          const isEdge = idx === 0 || idx === slots.length - 1
          const isHit = idx === 4
          return (
            <g key={idx}>
              <rect
                x={x - 14}
                y={121}
                width="28"
                height="18"
                rx="4.5"
                fill={isHit ? '#D4AF37' : isEdge ? '#3D2E0A' : '#10241C'}
                stroke={isHit ? '#FFF7D6' : '#D4AF37'}
                strokeOpacity={isHit ? 1 : 0.45}
                strokeWidth="1"
              />
              <text
                x={x}
                y={130.5}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize="8"
                fontWeight="700"
                fontFamily="var(--font-mono), monospace"
                fill={isHit ? '#140F05' : isEdge ? '#F2DC91' : '#DFD8C8'}
              >
                {label}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

function HiLoVignette() {
  return (
    <div className="relative flex h-full w-full items-center justify-center gap-4 px-5 py-3">
      {/* Fanned current card */}
      <div
        className="-rotate-6 overflow-hidden rounded-lg border border-[#D4AF37]/50 shadow-[0_14px_28px_rgba(0,0,0,0.65)]"
        style={{ width: 68, height: 95 }}
      >
        <img
          src="/assets/cards/QS.png"
          alt="Queen of Spades"
          className="h-full w-full object-cover"
          draggable={false}
        />
      </div>

      {/* Gold ↑ / ↓ arrows */}
      <div className="flex flex-col items-center gap-1.5">
        <span className="mono flex h-7 w-7 items-center justify-center rounded-full border border-emerald-400/60 bg-emerald-500/20 text-xs font-bold text-emerald-200 shadow-[0_0_12px_rgba(52,211,153,0.3)]">
          ↑
        </span>
        <span className="mono text-[9px] font-semibold tracking-widest text-[var(--gold-hi)]">
          HI·LO
        </span>
        <span className="mono flex h-7 w-7 items-center justify-center rounded-full border border-[#D4AF37]/60 bg-[#D4AF37]/20 text-xs font-bold text-[var(--gold-hi)] shadow-[0_0_12px_rgba(212,175,55,0.28)]">
          ↓
        </span>
      </div>

      {/* Gold-sealed ? next card */}
      <div className="relative rotate-6 shadow-[0_14px_28px_rgba(0,0,0,0.65)]">
        <CardBack width={68} />
        <span className="mono absolute inset-0 flex items-center justify-center text-lg font-bold text-[#FFF2BF] drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
          ?
        </span>
      </div>
    </div>
  )
}

function KenoVignette() {
  const hits = new Set([3, 8, 13, 19, 23])
  return (
    <div className="relative flex h-full w-full items-center justify-center px-6 py-3">
      <div className="grid grid-cols-5 gap-1.5 rounded-xl border border-[#D4AF37]/30 bg-[#08110D]/80 p-2.5 shadow-[0_14px_32px_rgba(0,0,0,0.6)]">
        {Array.from({ length: 25 }, (_, i) => {
          const n = i + 1
          const isHit = hits.has(n)
          return (
            <div
              key={n}
              className={`mono flex h-5 w-6 items-center justify-center rounded text-[9px] font-bold ${
                isHit
                  ? 'border border-[#FFF7D6] bg-gradient-to-b from-[#F2DC91] to-[#D4AF37] text-[#140F05] shadow-[0_0_10px_rgba(212,175,55,0.65)]'
                  : 'border border-white/10 bg-[#111916] text-[#8E8779]'
              }`}
            >
              {n}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/**
 * Dispatches to the bespoke emerald-felt luxury vignette for each table.
 */
export const GameVignette = memo(function GameVignette({
  gameKey,
  tall = false,
}: {
  gameKey: GameKey
  tall?: boolean
}) {
  return (
    <div
      className={`felt-vignette w-full ${
        tall ? 'h-[260px] sm:h-[310px] lg:h-[360px]' : 'h-[172px] sm:h-[184px]'
      }`}
    >
      <div className="h-full w-full transition-transform duration-500 ease-out group-hover:scale-[1.035]">
        {gameKey === 'blackjack' && <BlackjackVignette tall={tall} />}
        {gameKey === 'mines' && <MinesVignette />}
        {gameKey === 'coinflip' && <CoinflipVignette />}
        {gameKey === 'baccarat' && <BaccaratVignette />}
        {gameKey === 'slots' && <SlotsVignette />}
        {gameKey === 'three-card-poker' && <ThreeCardPokerVignette />}
        {gameKey === 'plinko' && <PlinkoVignette />}
        {gameKey === 'hilo' && <HiLoVignette />}
        {gameKey === 'keno' && <KenoVignette />}
        {gameKey === 'holdem' && <HoldemVignette />}
        {gameKey === 'liars-dice' && <LiarsDiceVignette />}
        {gameKey === 'roulette' && <RouletteVignette />}
        {gameKey === 'dice' && <DiceVignette />}
        {gameKey === 'crash' && <CrashVignette />}
      </div>
    </div>
  )
})
