import { Star } from 'lucide-react';
import type { GameMeta } from '@/data/games';
import { GamePosterArt } from '@/components/lobby/GamePosterArt';

interface GamePosterCardProps {
  game: GameMeta;
  favorite: boolean;
  onPlay: (gameId: GameMeta['id']) => void;
  onToggleFavorite: (gameId: GameMeta['id']) => void;
}

function formatPayoutLabel(raw: string): string {
  return raw.replace(/x(\b|$)/g, '×');
}

export function GamePosterCard({
  game,
  favorite,
  onPlay,
  onToggleFavorite,
}: GamePosterCardProps) {
  return (
    <article className="group relative aspect-[3/4] w-full overflow-hidden rounded-xl bg-[#111318] border border-white/[0.07] hover:border-white/[0.2] transition-colors duration-200 select-none active:scale-[0.985]">
      {/* Primary Full-Card Launch Button (valid non-nested sibling of favorite toggle) */}
      <button
        type="button"
        onClick={() => onPlay(game.id)}
        aria-label={`Play ${game.name} (max payout ${game.maxPayout}, edge ${game.houseEdge})`}
        className="absolute inset-0 z-10 h-full w-full cursor-pointer rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#E6B23C]"
      >
        {/* Full-Bleed Unobstructed 3D Studio Poster Artwork */}
        <span className="block h-full w-full">
          <GamePosterArt gameId={game.id} gameName={game.name} />
        </span>

        {/* Bottom Dark Studio Gradient Scrim */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[44%] bg-gradient-to-t from-[#08090C] via-[#090B0F]/75 via-40% to-transparent"
        />

        {/* Clean Single-Row Bottom Typography */}
        <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-baseline justify-between gap-1.5 px-3 pb-3 pt-5">
          <span className="truncate font-display text-[15px] font-semibold tracking-tight text-[#F4F5F7] group-hover:text-white transition-colors">
            {game.shortName}
          </span>
          <span className="shrink-0 font-mono-num text-[12px] font-semibold text-[#8E95A5] whitespace-nowrap">
            {formatPayoutLabel(game.maxPayout)}
          </span>
        </span>
      </button>

      {/* Quiet Top-Right Sibling Favorite Toggle */}
      <button
        type="button"
        onClick={() => onToggleFavorite(game.id)}
        aria-label={
          favorite ? `Remove ${game.name} from favorites` : `Add ${game.name} to favorites`
        }
        aria-pressed={favorite}
        className={[
          'absolute right-2.5 top-2.5 z-20 flex h-7 w-7 items-center justify-center rounded-lg bg-[#0B0C0E]/75 backdrop-blur-sm border border-white/[0.1] hover:border-white/[0.22] hover:bg-[#14171D] transition-all cursor-pointer active:scale-90',
          favorite
            ? 'opacity-100'
            : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
        ].join(' ')}
      >
        <Star
          strokeWidth={1.8}
          className={[
            'h-3.5 w-3.5 transition-colors',
            favorite
              ? 'fill-[#E6B23C] text-[#E6B23C]'
              : 'text-[#A2A9B8] hover:text-[#F4F5F7]',
          ].join(' ')}
        />
      </button>
    </article>
  );
}
