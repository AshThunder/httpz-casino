import type { ReactNode } from 'react'
import { ArrowLeft, Lock, Radio, Swords, Users } from 'lucide-react'
import { HowTo, type Guide } from '@/components'
import type { GameKey } from '@/config/contracts'

export type PlayMode = 'solo' | 'pvp'

export interface TableShellProps {
  game: GameKey
  onBack: () => void
  onOpenXRay: () => void
  /** Optional flagship table heading rendered next to the back button. */
  title?: string
  eyebrow?: string
  /** Optional custom HowTo guide override. */
  guide?: Guide
  /** Right-side FHE status or ciphertext type badge. */
  badge?: ReactNode
  badgeTone?: 'gold' | 'emerald'
  badgeLock?: boolean
  /** Optional Solo vs 2P PvP mode toggle. */
  playMode?: PlayMode
  onPlayModeChange?: (mode: PlayMode) => void
  spacing?: 'space-y-3' | 'space-y-4' | 'space-y-5' | 'space-y-6'
  children: ReactNode
}

/**
 * Shared top breadcrumb, HowTo trigger, Solo/2P PvP toggle, FHE badge, and
 * Ciphertext X-Ray drawer trigger used by all 14 game tables.
 */
export function TableShell({
  game,
  onBack,
  onOpenXRay,
  title,
  eyebrow,
  guide,
  badge,
  badgeTone = 'gold',
  badgeLock = false,
  playMode,
  onPlayModeChange,
  spacing = 'space-y-3',
  children,
}: TableShellProps) {
  const isFlagship = Boolean(title)
  const isPvpCapable = playMode !== undefined && onPlayModeChange !== undefined
  const compactSpacing =
    spacing === 'space-y-6' || spacing === 'space-y-5' ? 'space-y-3' : spacing

  const badgeClass =
    badgeTone === 'emerald'
      ? 'mono inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] text-emerald-200'
      : `mono ${isPvpCapable ? 'hidden sm:inline-flex' : 'inline-flex'} items-center gap-1.5 rounded-full border border-[#D4AF37]/35 bg-[#D4AF37]/10 px-2.5 py-0.5 text-[11px] text-[var(--gold-hi)]`

  const howToEl = (
    <HowTo
      game={game}
      guide={guide}
      onSecondaryAction={isFlagship || isPvpCapable ? onOpenXRay : undefined}
      secondaryLabel={isFlagship ? 'Open X-Ray Drawer' : isPvpCapable ? 'Open X-Ray' : undefined}
    />
  )

  return (
    <div className={`${compactSpacing} py-2`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={`flex items-center ${isFlagship ? 'gap-2.5' : 'gap-2'}`}>
          <button
            type="button"
            onClick={onBack}
            className="btn ghost sm inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Salon Lobby
          </button>
          {isFlagship ? (
            <div>
              {eyebrow && <p className="eyebrow !mb-0">{eyebrow}</p>}
              <h1 className="text-xl leading-tight text-[var(--ivory)] sm:text-2xl">{title}</h1>
            </div>
          ) : (
            howToEl
          )}
        </div>

        {isPvpCapable && (
          <div
            className="inline-flex rounded-full border border-[#D4AF37]/30 bg-[#0A0D0C]/85 p-0.5"
            role="tablist"
            aria-label="Game mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={playMode === 'solo'}
              onClick={() => onPlayModeChange('solo')}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition ${
                playMode === 'solo'
                  ? 'bg-gradient-to-b from-[#F2DC91] to-[#D4AF37] text-[#141006] shadow'
                  : 'text-[var(--muted)] hover:text-[var(--ivory)]'
              }`}
            >
              <Swords className="h-3.5 w-3.5" />
              Solo vs. Encrypted Bot
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={playMode === 'pvp'}
              onClick={() => onPlayModeChange('pvp')}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition ${
                playMode === 'pvp'
                  ? 'bg-gradient-to-b from-[#F2DC91] to-[#D4AF37] text-[#141006] shadow'
                  : 'text-[var(--muted)] hover:text-[var(--ivory)]'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              2P PvP Room
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {badge && (
            <span className={badgeClass}>
              {badgeLock && <Lock className="h-3 w-3" />}
              {badge}
            </span>
          )}
          <button
            type="button"
            onClick={onOpenXRay}
            className="btn ghost sm inline-flex items-center gap-1.5"
          >
            <Radio className="h-3.5 w-3.5 text-emerald-400" />
            {isPvpCapable ? 'X-Ray' : 'Ciphertext X-Ray'}
          </button>
          {isFlagship && howToEl}
        </div>
      </div>

      {children}
    </div>
  )
}
