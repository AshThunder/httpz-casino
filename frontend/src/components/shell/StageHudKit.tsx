import type { ReactNode } from 'react';

export type PlaqueTone = 'win' | 'gold' | 'loss' | 'neutral';

export interface StageResultPlaqueProps {
  /** Short uppercase left medallion label e.g. "WIN", "TAILS · LOSS", "BANKER WINS" */
  eyebrow?: string;
  /** Primary crisp porcelain readout e.g. "2/5 Emerald Hits · 2.15x" or "Dealer Busts" */
  headline: ReactNode;
  /** Optional prominent right-aligned metallic payout/multiplier readout well e.g. "+21.50 cUSDT" */
  value?: ReactNode;
  /** Semantic metallic finish (champagne gold, sage-emerald, burnished garnet, brushed silver) */
  tone?: PlaqueTone;
  /** Full-width stage rail plaque vs compact centered table banner */
  fullWidth?: boolean;
  /** Optional extra className */
  className?: string;
}

const TONE_STYLES: Record<
  PlaqueTone,
  {
    topBar: string;
    border: string;
    dot: string;
    eyebrowText: string;
    valueWell: string;
    valueText: string;
    sheen: string;
  }
> = {
  win: {
    topBar: 'from-transparent via-[#34C693] to-transparent',
    border: 'border-[#34C693]/28',
    dot: 'bg-[#34C693] shadow-[0_0_6px_rgba(52,198,147,0.55)]',
    eyebrowText: 'text-[#8EE0C0]',
    valueWell: 'border-[#34C693]/28 bg-[#0C1915]',
    valueText: 'text-[#6EE2B8]',
    sheen: 'from-[#182924]/95 via-[#141A23]/95 to-[#10141C]/98',
  },
  gold: {
    topBar: 'from-transparent via-[#E6B23C] to-transparent',
    border: 'border-[#E6B23C]/34',
    dot: 'bg-[#E6B23C] shadow-[0_0_6px_rgba(230,178,60,0.55)]',
    eyebrowText: 'text-[#F0CB73]',
    valueWell: 'border-[#E6B23C]/32 bg-[#1A160D]',
    valueText: 'text-[#F3CE75]',
    sheen: 'from-[#241F15]/95 via-[#171A23]/95 to-[#11141C]/98',
  },
  loss: {
    topBar: 'from-transparent via-[#D1435B] to-transparent',
    border: 'border-[#D1435B]/28',
    dot: 'bg-[#D1435B] shadow-[0_0_6px_rgba(209,67,91,0.5)]',
    eyebrowText: 'text-[#E38596]',
    valueWell: 'border-[#D1435B]/26 bg-[#1C1015]',
    valueText: 'text-[#EB7C8E]',
    sheen: 'from-[#24161B]/95 via-[#171922]/95 to-[#10141C]/98',
  },
  neutral: {
    topBar: 'from-transparent via-[#8E95A5]/50 to-transparent',
    border: 'border-white/[0.1]',
    dot: 'bg-[#8E95A5]',
    eyebrowText: 'text-[#B2B8C6]',
    valueWell: 'border-white/[0.1] bg-[#0D1017]',
    valueText: 'text-[#E2E6EE]',
    sheen: 'from-[#1B202C]/95 via-[#151923]/95 to-[#10141C]/98',
  },
};

/**
 * Sculpted Monte Carlo brushed-obsidian & brass outcome plaque.
 * Replaces flat 1px dev alert rectangles and 2px vertical left-border bars
 * across all 14 games with consistent beveled casino hardware.
 */
export function StageResultPlaque({
  eyebrow,
  headline,
  value,
  tone = 'neutral',
  fullWidth = false,
  className,
}: StageResultPlaqueProps) {
  const s = TONE_STYLES[tone];

  return (
    <div
      className={[
        'relative overflow-hidden rounded-xl border bg-gradient-to-b',
        s.sheen,
        s.border,
        'shadow-[inset_0_1px_0_rgba(255,255,255,0.11),inset_0_-1px_0_rgba(0,0,0,0.65),0_10px_28px_rgba(0,0,0,0.48)]',
        'transition-all duration-200',
        fullWidth ? 'w-full min-w-0' : 'inline-flex max-w-full min-w-0',
        className ?? '',
      ].join(' ')}
    >
      {/* Top chamfered metallic accent hairline */}
      <span
        aria-hidden="true"
        className={['pointer-events-none absolute inset-x-4 sm:inset-x-6 top-0 h-[1.5px] bg-gradient-to-r', s.topBar].join(' ')}
      />

      {/* Subtle machined brass corner micro-rivets */}
      <span aria-hidden="true" className="pointer-events-none absolute left-1.5 top-1.5 sm:left-2 sm:top-2 h-[2.5px] w-[2.5px] rounded-full bg-white/15" />
      <span aria-hidden="true" className="pointer-events-none absolute right-1.5 top-1.5 sm:right-2 sm:top-2 h-[2.5px] w-[2.5px] rounded-full bg-white/15" />
      <span aria-hidden="true" className="pointer-events-none absolute left-1.5 bottom-1.5 sm:left-2 sm:bottom-2 h-[2.5px] w-[2.5px] rounded-full bg-white/10" />
      <span aria-hidden="true" className="pointer-events-none absolute right-1.5 bottom-1.5 sm:right-2 sm:bottom-2 h-[2.5px] w-[2.5px] rounded-full bg-white/10" />

      <div
        className={[
          'flex min-w-0 items-center gap-2 px-2.5 py-1.5 sm:gap-3 sm:px-4 sm:py-2',
          fullWidth ? 'w-full justify-between' : 'justify-center',
        ].join(' ')}
      >
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
          {eyebrow && (
            <span
              className={[
                'inline-flex min-w-0 max-w-[54%] sm:max-w-none shrink-0 items-center gap-1 sm:gap-1.5 rounded-md border border-white/[0.08] bg-[#0C0F16]/85 px-1.5 sm:px-2.5 py-0.5',
                'font-display text-[10.5px] sm:text-[11.5px] font-bold uppercase tracking-[0.08em] sm:tracking-[0.12em]',
                'shadow-[inset_0_1px_2px_rgba(0,0,0,0.6)]',
                s.eyebrowText,
              ].join(' ')}
            >
              <span aria-hidden="true" className={['h-[5px] w-[5px] shrink-0 rounded-full', s.dot].join(' ')} />
              <span className="truncate">{eyebrow}</span>
            </span>
          )}

          <span className="truncate font-sans text-[12.5px] sm:text-[14.5px] font-semibold tracking-[-0.01em] text-[#F4F5F7]">
            {headline}
          </span>
        </div>

        {value !== undefined && value !== null && (
          <span
            className={[
              'shrink-0 rounded-md border px-1.5 sm:px-2.5 py-0.5 font-mono-num text-[11.5px] sm:text-[13.5px] font-bold tabular-nums whitespace-nowrap',
              'shadow-[inset_0_1px_2px_rgba(0,0,0,0.55)]',
              s.valueWell,
              s.valueText,
            ].join(' ')}
          >
            {value}
          </span>
        )}
      </div>
    </div>
  );
}

export interface StageKenoDrawRailProps {
  drawnNumbers: number[];
  pickedNumbers: ReadonlySet<number>;
  isDrawing: boolean;
  hitCount: number;
  drawCount?: number;
}

/**
 * Machined brushed-titanium & brass telemetry rail displaying glossy 3D-shaded
 * Keno ball tokens matching the live 3D brass draw rail below.
 */
export function StageKenoDrawRail({
  drawnNumbers,
  pickedNumbers,
  isDrawing,
  hitCount,
  drawCount = 5,
}: StageKenoDrawRailProps) {
  const hasHits = hitCount > 0;

  return (
    <div
      className={[
        'relative flex w-full max-w-[600px] shrink-0 items-center justify-between gap-1.5 sm:gap-3 overflow-hidden rounded-xl',
        'border border-white/[0.09] bg-gradient-to-b from-[#1B212E] to-[#11151E] px-2.5 py-1.5 sm:px-4 sm:py-2',
        'shadow-[inset_0_1px_0_rgba(255,255,255,0.1),inset_0_-1px_0_rgba(0,0,0,0.65),0_8px_24px_rgba(0,0,0,0.45)]',
      ].join(' ')}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-6 sm:inset-x-10 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-[#E6B23C]/45 to-transparent"
      />

      {/* Engraved Rail Title */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <span
          aria-hidden="true"
          className={[
            'h-[6px] w-[6px] rounded-full',
            isDrawing
              ? 'bg-[#E6B23C] shadow-[0_0_8px_rgba(230,178,60,0.75)]'
              : drawnNumbers.length > 0
                ? 'bg-[#E6B23C]/80'
                : 'bg-white/20',
          ].join(' ')}
        />
        <span className="font-display text-[10.5px] sm:text-[12px] font-bold uppercase tracking-[0.1em] sm:tracking-[0.14em] text-[#D0D6E2]">
          <span className="sm:hidden">Draw</span>
          <span className="hidden sm:inline">Sealed Draw</span>
        </span>
      </div>

      {/* 5 Recessed Felt Sockets with 3D-Shaded Glossy Spheres */}
      <div className="flex items-center gap-1 sm:gap-2 rounded-lg border border-white/[0.05] bg-[#0B0E14]/90 px-1.5 py-1 sm:px-2.5 sm:py-1 shadow-[inset_0_2px_6px_rgba(0,0,0,0.75)]">
        {Array.from({ length: drawCount }, (_, idx) => {
          const val = drawnNumbers[idx];
          const isHit = val !== undefined && pickedNumbers.has(val);

          if (val === undefined) {
            return (
              <div
                key={idx}
                className="flex h-6.5 w-6.5 sm:h-7.5 sm:w-7.5 items-center justify-center rounded-full border border-white/[0.07] bg-[#131823] font-mono text-[10px] sm:text-[11px] font-semibold text-[#535B6C] shadow-[inset_0_2px_4px_rgba(0,0,0,0.75)]"
              >
                {isDrawing ? '·' : ''}
              </div>
            );
          }

          return (
            <div
              key={idx}
              className={[
                'relative flex h-6.5 w-6.5 sm:h-7.5 sm:w-7.5 items-center justify-center rounded-full font-mono-num text-[11.5px] sm:text-[13px] font-bold tabular-nums transition-transform duration-200',
                isHit
                  ? 'scale-105 bg-[#109C6B] text-[#FFFFFF] ring-[1.5px] ring-[#E6B23C] shadow-[0_2px_8px_rgba(16,156,107,0.45)]'
                  : 'bg-[#DFA62A] text-[#0B0E14] ring-1 ring-[#F4CE6A]/60 shadow-[0_2px_6px_rgba(0,0,0,0.45)]',
              ].join(' ')}
            >
              {val}
            </div>
          );
        })}
      </div>

      {/* Recessed Hit Counter Readout */}
      <div
        className={[
          'flex shrink-0 items-center gap-1 sm:gap-1.5 rounded-md border px-2 py-0.5 sm:px-2.5 sm:py-1 font-mono-num text-[11px] sm:text-[12.5px] font-bold tabular-nums whitespace-nowrap',
          'shadow-[inset_0_1px_3px_rgba(0,0,0,0.6)]',
          drawnNumbers.length === 0
            ? 'border-white/[0.08] bg-[#0D1017] text-[#7D8596]'
            : hasHits
              ? 'border-[#34C693]/35 bg-[#0D1E19] text-[#6EE2B8]'
              : 'border-white/[0.08] bg-[#0D1017] text-[#9BA3B4]',
        ].join(' ')}
      >
        <span>
          {drawnNumbers.length > 0
            ? `${hitCount}/${drawCount} ${hitCount === 1 ? 'Hit' : 'Hits'}`
            : 'Ready'}
        </span>
      </div>
    </div>
  );
}

export interface StageKenoPayoutRailProps {
  tiers: readonly number[];
  activeHitCount: number | null;
}

/**
 * Machined stepped brass-and-slate payout rail replacing flat bordered Keno multiplier tiles.
 */
export function StageKenoPayoutRail({ tiers, activeHitCount }: StageKenoPayoutRailProps) {
  return (
    <div
      style={{
        gridTemplateColumns: `repeat(${Math.max(1, tiers.length)}, minmax(0, 1fr))`,
      }}
      className={[
        'grid w-full max-w-[600px] shrink-0 gap-1 sm:gap-1.5 rounded-xl border border-white/[0.08]',
        'bg-[#0D1119]/95 p-1 sm:p-1.5 shadow-[inset_0_2px_8px_rgba(0,0,0,0.65)]',
      ].join(' ')}
    >
      {tiers.map((mult, idx) => {
        const isMatched = activeHitCount === idx;
        const isWinTier = isMatched && mult > 0;
        const isTopTier = idx === tiers.length - 1 && mult >= 10;

        return (
          <div
            key={idx}
            className={[
              'relative flex flex-col items-center justify-center overflow-hidden rounded-lg border px-0.5 py-1 sm:px-1.5 sm:py-1.5 text-center transition-all duration-200',
              isWinTier
                ? '-translate-y-[1px] border-[#34C693]/55 bg-gradient-to-b from-[#17362C] to-[#0E201B] shadow-[inset_0_1px_0_rgba(142,224,192,0.35),0_4px_12px_rgba(0,0,0,0.45)]'
                : isMatched
                  ? 'border-white/[0.16] bg-gradient-to-b from-[#232938] to-[#161B26] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                  : isTopTier
                    ? 'border-[#E6B23C]/38 bg-gradient-to-b from-[#2A2214] to-[#17130C] shadow-[inset_0_1px_0_rgba(245,210,120,0.28),0_2px_0_#090C12]'
                    : 'border-white/[0.07] bg-gradient-to-b from-[#1D2330] to-[#131721] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_0_#090C12]',
            ].join(' ')}
          >
            {(isWinTier || isTopTier) && (
              <span
                aria-hidden="true"
                className={[
                  'pointer-events-none absolute inset-x-1.5 sm:inset-x-2 top-0 h-[1.5px] bg-gradient-to-r',
                  isWinTier
                    ? 'from-transparent via-[#5ED4A8] to-transparent'
                    : 'from-transparent via-[#E6B23C] to-transparent',
                ].join(' ')}
              />
            )}

            <span
              className={[
                'font-display text-[12px] sm:text-[15px] font-bold tabular-nums leading-tight',
                isWinTier
                  ? 'text-[#7BE6BE]'
                  : isTopTier
                    ? 'text-[#F2CB6B]'
                    : isMatched
                      ? 'text-[#F4F5F7]'
                      : 'text-[#E1E5EE]',
              ].join(' ')}
            >
              {mult === 0 ? '0×' : `${mult % 1 === 0 ? mult : mult.toFixed(2)}×`}
            </span>
            <span
              className={[
                'mt-0.5 font-mono text-[9.5px] sm:text-[10.5px] font-semibold uppercase tracking-[0.02em] sm:tracking-[0.05em] whitespace-nowrap',
                isWinTier
                  ? 'text-[#7BE6BE]/90'
                  : isTopTier
                    ? 'text-[#E5BE62]/90'
                    : 'text-[#9098AA]',
              ].join(' ')}
            >
              {idx} {idx === 1 ? 'Hit' : 'Hits'}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export interface StageCoinSideSelectorProps {
  selected: 'heads' | 'tails';
  onSelect: (side: 'heads' | 'tails') => void;
  disabled?: boolean;
  multiplierLabel?: string;
}

/**
 * Physical machined brass & obsidian coin-medallion selector paddle rail for Coinflip.
 */
export function StageCoinSideSelector({
  selected,
  onSelect,
  disabled = false,
  multiplierLabel = '1.96×',
}: StageCoinSideSelectorProps) {
  const options: ReadonlyArray<{
    id: 'heads' | 'tails';
    title: string;
    subtitle: string;
    emblem: string;
  }> = [
    { id: 'heads', title: 'HEADS', subtitle: 'Sovereign Z', emblem: 'Z' },
    { id: 'tails', title: 'TAILS', subtitle: 'Cipher Seal', emblem: 'T' },
  ];

  return (
    <div
      className={[
        'grid w-full max-w-[520px] shrink-0 grid-cols-2 gap-1.5 sm:gap-2.5 rounded-2xl border border-white/[0.08]',
        'bg-[#0D1119]/95 p-1 sm:p-1.5 shadow-[inset_0_2px_10px_rgba(0,0,0,0.7)]',
      ].join(' ')}
    >
      {options.map((opt) => {
        const active = selected === opt.id;
        const isHeads = opt.id === 'heads';

        return (
          <button
            key={opt.id}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(opt.id)}
            className={[
              'group relative flex min-w-0 items-center justify-between gap-1.5 sm:gap-2.5 overflow-hidden rounded-xl border px-2.5 py-2 sm:px-3.5 sm:py-2.5 text-left transition-all duration-150 cursor-pointer disabled:opacity-50 active:translate-y-[1px]',
              active
                ? isHeads
                  ? 'border-[#E6B23C]/60 bg-gradient-to-b from-[#2B2315] to-[#18140D] shadow-[inset_0_1px_0_rgba(255,226,146,0.38),0_4px_14px_rgba(0,0,0,0.45)]'
                  : 'border-[#9BA6BC]/45 bg-gradient-to-b from-[#232A39] to-[#151A25] shadow-[inset_0_1px_0_rgba(220,230,250,0.24),0_4px_14px_rgba(0,0,0,0.45)]'
                : 'border-white/[0.06] bg-gradient-to-b from-[#181D29] to-[#121620] hover:border-white/[0.14] hover:from-[#1E2433] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_2px_0_#090C12]',
            ].join(' ')}
          >
            {active && (
              <span
                aria-hidden="true"
                className={[
                  'pointer-events-none absolute inset-x-3 sm:inset-x-4 top-0 h-[1.5px] bg-gradient-to-r',
                  isHeads
                    ? 'from-transparent via-[#F2CA68] to-transparent'
                    : 'from-transparent via-[#C6D0E4] to-transparent',
                ].join(' ')}
              />
            )}

            <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
              {/* Miniature 3D-shaded metallic coin crest */}
              <span
                aria-hidden="true"
                style={{
                  background: isHeads
                    ? 'radial-gradient(circle at 30% 26%, #FDE9AD 0%, #DCA432 52%, #7D5611 100%)'
                    : 'radial-gradient(circle at 30% 26%, #4D576C 0%, #232937 54%, #0E121B 100%)',
                }}
                className={[
                  'flex h-7 w-7 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-full font-display font-extrabold tracking-tight',
                  isHeads
                    ? 'text-[11.5px] sm:text-[13px] text-[#281A04] ring-1 ring-[#F7DC8C]/70 shadow-[0_2px_8px_rgba(230,178,60,0.3),inset_0_1px_1px_rgba(255,255,255,0.75)]'
                    : 'text-[11px] sm:text-[12.5px] text-[#E6B23C] ring-1 ring-[#E6B23C]/45 shadow-[0_2px_8px_rgba(0,0,0,0.5),inset_0_1px_1px_rgba(255,255,255,0.3)]',
                ].join(' ')}
              >
                {opt.emblem}
              </span>

              <div className="min-w-0">
                <div
                  className={[
                    'truncate font-display text-[12.5px] sm:text-[14.5px] font-bold tracking-[0.03em] leading-tight',
                    active ? 'text-[#F7F8FA]' : 'text-[#B5BDCC] group-hover:text-[#E2E6F0]',
                  ].join(' ')}
                >
                  {opt.title}
                </div>
                <div className="hidden min-[400px]:block mt-0.5 whitespace-nowrap font-mono text-[10px] sm:text-[11px] font-semibold tracking-[0.02em] text-[#8E97AB]">
                  {opt.subtitle}
                </div>
              </div>
            </div>

            <span
              className={[
                'shrink-0 rounded-md border px-1.5 sm:px-2 py-0.5 font-mono-num text-[11px] sm:text-[12.5px] font-bold tabular-nums',
                active
                  ? isHeads
                    ? 'border-[#E6B23C]/40 bg-[#141008] text-[#F2CB6B]'
                    : 'border-[#9BA6BC]/35 bg-[#0F131D] text-[#E2E8F4]'
                  : 'border-white/[0.07] bg-[#0D1017] text-[#778094]',
              ].join(' ')}
            >
              {multiplierLabel}
            </span>
          </button>
        );
      })}
    </div>
  );
}

