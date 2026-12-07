import { useId, type CSSProperties } from 'react';
import { Lock } from 'lucide-react';

export type CardSuit = 'spades' | 'hearts' | 'diamonds' | 'clubs';
export type CardRank =
  | 'A'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | '10'
  | 'J'
  | 'Q'
  | 'K';

export interface PlayingCard {
  id: string;
  rank: CardRank;
  suit: CardSuit;
}

export const CARD_SUITS: readonly CardSuit[] = ['spades', 'hearts', 'diamonds', 'clubs'] as const;

export const CARD_RANKS: readonly CardRank[] = [
  'A',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  'J',
  'Q',
  'K',
] as const;

export const RANK_STRENGTH: Record<CardRank, number> = {
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  '10': 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
};

export const SUIT_GLYPH: Record<CardSuit, string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
};

export function isRedSuit(suit: CardSuit): boolean {
  return suit === 'hearts' || suit === 'diamonds';
}

export function formatCardShort(card: PlayingCard): string {
  return `${card.rank}${SUIT_GLYPH[card.suit]}`;
}

export function createDeck(decks = 1): PlayingCard[] {
  const cards: PlayingCard[] = [];
  const seed = Math.random().toString(36).slice(2, 6);
  for (let d = 0; d < decks; d += 1) {
    for (const suit of CARD_SUITS) {
      for (const rank of CARD_RANKS) {
        cards.push({
          id: `${seed}-${d}-${rank}-${suit}`,
          rank,
          suit,
        });
      }
    }
  }
  return cards;
}

export function shuffleDeck(cards: PlayingCard[]): PlayingCard[] {
  const copy = [...cards];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function SuitEmblem({
  suit,
  className = 'w-4 h-4',
}: {
  suit: CardSuit;
  className?: string;
}) {
  const fill = isRedSuit(suit) ? '#C9263B' : '#141821';
  switch (suit) {
    case 'spades':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M12 2.2C12 2.2 4.1 9.1 4.1 13.7C4.1 16.5 6.2 18.4 8.6 18.4C10.1 18.4 11.1 17.7 11.6 16.8C11.4 18.7 10.6 20.4 9.1 21.6H14.9C13.4 20.4 12.6 18.7 12.4 16.8C12.9 17.7 13.9 18.4 15.4 18.4C17.8 18.4 19.9 16.5 19.9 13.7C19.9 9.1 12 2.2 12 2.2Z"
            fill={fill}
          />
        </svg>
      );
    case 'hearts':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M12 21.1C12 21.1 3.5 15.1 3.5 9.1C3.5 5.8 5.9 3.6 8.6 3.6C10.3 3.6 11.4 4.5 12 5.6C12.6 4.5 13.7 3.6 15.4 3.6C18.1 3.6 20.5 5.8 20.5 9.1C20.5 15.1 12 21.1 12 21.1Z"
            fill={fill}
          />
        </svg>
      );
    case 'diamonds':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M12 2.2L20.1 12L12 21.8L3.9 12L12 2.2Z"
            fill={fill}
          />
        </svg>
      );
    case 'clubs':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="7.3" r="4.1" fill={fill} />
          <circle cx="7.4" cy="13.2" r="4.0" fill={fill} />
          <circle cx="16.6" cy="13.2" r="4.0" fill={fill} />
          <path d="M10.8 13.5H13.2L15 21.5H9L10.8 13.5Z" fill={fill} />
        </svg>
      );
  }
}

export type StudioCardSize = 'xs' | 'sm' | 'md' | 'lg';
export type StudioCardHighlight = 'none' | 'win' | 'loss' | 'gold' | 'mint';

const SIZE_CLASSES: Record<
  StudioCardSize,
  {
    wrapper: string;
    rankText: string;
    cornerSuit: string;
    centerSuit: string;
    pillText: string;
    radius: string;
  }
> = {
  xs: {
    wrapper: 'w-[56px] h-[78px]',
    rankText: 'text-[11px] leading-none',
    cornerSuit: 'w-2.5 h-2.5',
    centerSuit: 'w-6 h-6',
    pillText: 'text-[6.5px] px-1 py-0.5',
    radius: 'rounded-[8px]',
  },
  sm: {
    wrapper: 'w-[70px] h-[98px]',
    rankText: 'text-[13px] leading-none',
    cornerSuit: 'w-3 h-3',
    centerSuit: 'w-7 h-7',
    pillText: 'text-[7px] px-1.5 py-0.5',
    radius: 'rounded-[10px]',
  },
  md: {
    wrapper: 'w-[84px] h-[118px]',
    rankText: 'text-[15px] leading-none',
    cornerSuit: 'w-3.5 h-3.5',
    centerSuit: 'w-9 h-9',
    pillText: 'text-[8px] px-1.5 py-0.5',
    radius: 'rounded-[11px]',
  },
  lg: {
    wrapper: 'w-[96px] h-[136px]',
    rankText: 'text-[17px] leading-none',
    cornerSuit: 'w-4 h-4',
    centerSuit: 'w-11 h-11',
    pillText: 'text-[8.5px] px-2 py-0.5',
    radius: 'rounded-[12px]',
  },
};

const HIGHLIGHT_RING: Record<StudioCardHighlight, string> = {
  none: '',
  win: 'ring-1 ring-[#34D399]/80',
  loss: 'ring-1 ring-[#F2485B]/75',
  gold: 'ring-1 ring-[#E6B23C]/85',
  mint: 'ring-1 ring-white/25',
};

export interface StudioCardProps {
  card?: PlayingCard | null;
  faceDown?: boolean;
  size?: StudioCardSize;
  sealedLabel?: string;
  highlight?: StudioCardHighlight;
  dimmed?: boolean;
  className?: string;
  style?: CSSProperties;
}

export function StudioCard({
  card,
  faceDown = false,
  size = 'md',
  sealedLabel = 'SEALED · euint8',
  highlight = 'none',
  dimmed = false,
  className = '',
  style,
}: StudioCardProps) {
  const patternId = useId();
  const s = SIZE_CLASSES[size];
  const showBack = faceDown || !card;
  const red = card ? isRedSuit(card.suit) : false;
  const isCourt = card
    ? card.rank === 'A' || card.rank === 'K' || card.rank === 'Q' || card.rank === 'J'
    : false;

  return (
    <div
      className={[
        'relative shrink-0 select-none',
        s.wrapper,
        dimmed ? 'opacity-50' : '',
        className,
      ].join(' ')}
      style={{
        perspective: '950px',
        ...style,
      }}
    >
      <div
        className={[
          'relative h-full w-full transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
          s.radius,
          HIGHLIGHT_RING[highlight],
        ].join(' ')}
        style={{
          transformStyle: 'preserve-3d',
          transform: showBack ? 'rotateY(180deg)' : 'rotateY(0deg)',
        }}
      >
        {/* CARD FRONT: Porcelain-Ivory Luxury Surface */}
        <div
          className={[
            'absolute inset-0 overflow-hidden border border-[#D4C5A3]/90',
            s.radius,
          ].join(' ')}
          style={{
            backfaceVisibility: 'hidden',
            WebkitBackfaceVisibility: 'hidden',
            background:
              'linear-gradient(155deg, #FCFBF7 0%, #F4F0E5 56%, #E8E1D0 100%)',
            boxShadow:
              '0 12px 24px rgba(0,0,0,0.48), inset 0 1px 0 rgba(255,255,255,0.95)',
          }}
        >
          {/* Subtle burnished-gold inner architectural frame */}
          <div
            className="pointer-events-none absolute inset-[4px] rounded-[7px] border border-[#C69B3C]/35"
            aria-hidden="true"
          />

          {card && (
            <>
              {/* Top-left rank + suit index */}
              <div
                className="absolute left-[6px] top-[6px] flex flex-col items-center gap-[1px]"
                style={{ color: red ? '#C9263B' : '#141821' }}
              >
                <span className={['font-display font-bold tracking-tight', s.rankText].join(' ')}>
                  {card.rank}
                </span>
                <SuitEmblem suit={card.suit} className={s.cornerSuit} />
              </div>

              {/* Centerpiece geometric emblem */}
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="relative flex items-center justify-center">
                  {isCourt && (
                    <div
                      className="pointer-events-none absolute h-[145%] w-[145%] rounded-full border border-[#C69B3C]/35"
                      style={{
                        background:
                          'radial-gradient(circle, rgba(198,155,60,0.10) 0%, rgba(198,155,60,0) 70%)',
                      }}
                    />
                  )}
                  <SuitEmblem suit={card.suit} className={s.centerSuit} />
                </div>
              </div>

              {/* Bottom-right mirrored index */}
              <div
                className="absolute bottom-[6px] right-[6px] flex rotate-180 flex-col items-center gap-[1px]"
                style={{ color: red ? '#C9263B' : '#141821' }}
              >
                <span className={['font-display font-bold tracking-tight', s.rankText].join(' ')}>
                  {card.rank}
                </span>
                <SuitEmblem suit={card.suit} className={s.cornerSuit} />
              </div>
            </>
          )}
        </div>

        {/* CARD BACK: Matte-Obsidian Engraved FHE Seal */}
        <div
          className={[
            'absolute inset-0 flex flex-col items-center justify-between overflow-hidden border border-white/10 p-1.5',
            s.radius,
          ].join(' ')}
          style={{
            backfaceVisibility: 'hidden',
            WebkitBackfaceVisibility: 'hidden',
            transform: 'rotateY(180deg)',
            background:
              'linear-gradient(160deg, #14171E 0%, #0E1117 58%, #0A0C10 100%)',
            boxShadow:
              '0 10px 22px rgba(0,0,0,0.52), inset 0 1px 0 rgba(255,255,255,0.06)',
          }}
        >
          {/* Subtle Engraved Hairline Lattice Pattern */}
          <svg
            viewBox="0 0 80 112"
            className="pointer-events-none absolute inset-0 h-full w-full opacity-55"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <pattern
                id={patternId}
                width="10"
                height="10"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M 5 0 L 10 5 L 5 10 L 0 5 Z"
                  fill="none"
                  stroke="#F4F5F7"
                  strokeWidth="0.45"
                  strokeOpacity="0.12"
                />
              </pattern>
            </defs>
            <rect width="80" height="112" fill={`url(#${patternId})`} />
            <rect
              x="5"
              y="5"
              width="70"
              height="102"
              rx="5"
              fill="none"
              stroke="#E6B23C"
              strokeWidth="0.6"
              strokeOpacity="0.28"
            />
          </svg>

          {/* Top engraved index */}
          <div className="relative z-10 flex w-full items-center justify-between px-0.5 font-mono text-[6.5px] tracking-wider text-[#8E95A5]/65">
            <span>0xF4</span>
            <span>ACL</span>
          </div>

          {/* Center engraved hairline crest */}
          <div className="relative z-10 flex h-8 w-8 items-center justify-center rounded-md border border-white/10 bg-[#12151B]/95">
            <Lock strokeWidth={1.75} className="h-3.5 w-3.5 text-[#E6B23C]/85" />
          </div>

          {/* Bottom understated engraved seal label */}
          <div
            className={[
              'relative z-10 max-w-full truncate font-mono font-medium tracking-tight text-[#8E95A5]/80',
              s.pillText,
            ].join(' ')}
          >
            {sealedLabel}
          </div>
        </div>
      </div>
    </div>
  );
}

export function EmptyCardSlot({
  size = 'sm',
  label,
  className = '',
}: {
  size?: StudioCardSize;
  label?: string;
  className?: string;
}) {
  const s = SIZE_CLASSES[size];
  return (
    <div
      className={[
        'flex shrink-0 flex-col items-center justify-center border border-dashed border-white/[0.12] bg-[#11141B]/65 text-center',
        s.wrapper,
        s.radius,
        className,
      ].join(' ')}
    >
      {label ? (
        <span className="font-mono text-[9px] font-medium uppercase tracking-wider text-[#8E95A5]/65">
          {label}
        </span>
      ) : null}
    </div>
  );
}
