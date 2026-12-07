import { useState } from 'react';
import type { GameId } from '@/data/games';

export const STUDIO_RENDER_MAP: Record<GameId, string> = {
  blackjack: '/art/blackjack.jpg',
  mines: '/art/mines.jpg',
  crash: '/art/crash.png',
  plinko: '/art/plinko.jpg',
  roulette: '/art/roulette.jpg',
  slots: '/art/slots.jpg',
  baccarat: '/art/baccarat.jpg',
  'three-card-poker': '/art/three-card-poker.jpg',
  coinflip: '/art/coinflip.png',
  dice: '/art/dice.jpg',
  hilo: '/art/hilo.jpg',
  keno: '/art/keno.jpg',
  'liars-dice': '/art/liars-dice.jpg',
  holdem: '/art/holdem.jpg',
};

interface GamePosterArtProps {
  gameId: GameId;
  gameName: string;
}

function StudioPosterFallback({ gameName }: { gameName: string }) {
  const monogram = gameName
    .split(/\s+/)
    .map((word) => word[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div
      aria-hidden="true"
      className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#0B0C0E]"
      style={{
        backgroundImage:
          'radial-gradient(64% 58% at 50% 42%, rgba(245,184,65,0.16) 0%, rgba(46,229,157,0.06) 44%, rgba(11,12,14,0) 78%)',
      }}
    >
      <div className="flex h-20 w-20 items-center justify-center rounded-full border border-[#F5B841]/35 bg-[#12151D]/90 shadow-[0_14px_34px_rgba(0,0,0,0.7)]">
        <span className="font-display text-xl font-bold tracking-wider text-[#F5B841]">
          {monogram}
        </span>
      </div>
    </div>
  );
}

export function GamePosterArt({ gameId, gameName }: GamePosterArtProps) {
  const studioSrc = STUDIO_RENDER_MAP[gameId];
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const hasFailed = failedSrc === studioSrc;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#0B0C0E]">
      {hasFailed ? (
        <StudioPosterFallback gameName={gameName} />
      ) : (
        <img
          src={studioSrc}
          alt={`${gameName} luxury studio artwork`}
          loading="eager"
          decoding="async"
          draggable={false}
          onError={() => setFailedSrc(studioSrc)}
          className="h-full w-full object-cover object-center brightness-[0.98] contrast-[1.04] saturate-[1.04] transition-transform duration-500 ease-out group-hover:scale-[1.06]"
        />
      )}

      {/* Unified studio luminance radial vignette across all 14 renders */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(102% 88% at 50% 42%, rgba(11,12,14,0) 48%, rgba(8,10,13,0.48) 100%)',
        }}
      />

      {/* Crisp bottom vignette anchoring poster metadata readability */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[44%]"
        style={{
          background:
            'linear-gradient(to top, rgba(8,9,12,0.72) 0%, rgba(8,9,12,0.22) 48%, rgba(8,9,12,0) 100%)',
        }}
      />
    </div>
  );
}
