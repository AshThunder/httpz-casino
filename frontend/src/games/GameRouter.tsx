import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import { Lock } from 'lucide-react';
import { GAMES_BY_ID, type GameId } from '@/data/games';
import { GameIcon } from '@/components/shell';

const MinesGame = lazy(() =>
  import('./MinesGame').then((m) => ({ default: m.MinesGame })),
);
const CrashGame = lazy(() =>
  import('./CrashGame').then((m) => ({ default: m.CrashGame })),
);
const PlinkoGame = lazy(() =>
  import('./PlinkoGame').then((m) => ({ default: m.PlinkoGame })),
);
const DiceGame = lazy(() =>
  import('./DiceGame').then((m) => ({ default: m.DiceGame })),
);
const CoinflipGame = lazy(() =>
  import('./CoinflipGame').then((m) => ({ default: m.CoinflipGame })),
);
const HiLoGame = lazy(() =>
  import('./HiLoGame').then((m) => ({ default: m.HiLoGame })),
);
const KenoGame = lazy(() =>
  import('./KenoGame').then((m) => ({ default: m.KenoGame })),
);
const BlackjackGame = lazy(() =>
  import('./BlackjackGame').then((m) => ({ default: m.BlackjackGame })),
);
const RouletteGame = lazy(() =>
  import('./RouletteGame').then((m) => ({ default: m.RouletteGame })),
);
const SlotsGame = lazy(() =>
  import('./SlotsGame').then((m) => ({ default: m.SlotsGame })),
);
const BaccaratGame = lazy(() =>
  import('./BaccaratGame').then((m) => ({ default: m.BaccaratGame })),
);
const ThreeCardPokerGame = lazy(() =>
  import('./ThreeCardPokerGame').then((m) => ({ default: m.ThreeCardPokerGame })),
);
const LiarsDiceGame = lazy(() =>
  import('./LiarsDiceGame').then((m) => ({ default: m.LiarsDiceGame })),
);
const HoldemGame = lazy(() =>
  import('./HoldemGame').then((m) => ({ default: m.HoldemGame })),
);

const GAME_COMPONENTS: Record<GameId, LazyExoticComponent<ComponentType>> = {
  mines: MinesGame,
  crash: CrashGame,
  plinko: PlinkoGame,
  dice: DiceGame,
  coinflip: CoinflipGame,
  hilo: HiLoGame,
  keno: KenoGame,
  blackjack: BlackjackGame,
  roulette: RouletteGame,
  slots: SlotsGame,
  baccarat: BaccaratGame,
  'three-card-poker': ThreeCardPokerGame,
  'liars-dice': LiarsDiceGame,
  holdem: HoldemGame,
};

function CarbonAmberStageLoader({ gameId }: { gameId: GameId }) {
  const game = GAMES_BY_ID[gameId];
  return (
    <section
      aria-label={`Loading ${game.name}`}
      className="flex h-[calc(100dvh-60px)] w-full flex-col items-center justify-center overflow-hidden bg-[#0B0C0E] px-6 text-center"
    >
      <div className="relative flex h-20 w-20 items-center justify-center">
        <div
          className="absolute inset-0 rounded-full border-2 border-[#E6B23C]/20 border-t-[#E6B23C] animate-spin"
          style={{ animationDuration: '900ms' }}
        />
        <div className="flex h-14 w-14 items-center justify-center rounded-lg border border-white/[0.08] bg-[#14171E] text-[#E6B23C]">
          <GameIcon name={game.iconName} className="h-7 w-7" />
        </div>
      </div>

      <h2 className="mt-4 font-display text-[18px] font-bold tracking-tight text-[#F4F5F7]">
        Opening {game.name}
      </h2>

      <div className="mt-2 inline-flex items-center gap-1.5 font-mono text-[12px] text-[#8E95A5]">
        <Lock className="h-3 w-3 text-[#8E95A5]/80" />
        <span>
          {game.contractName} · {game.fheType}
        </span>
      </div>
    </section>
  );
}

export interface GameRouterProps {
  gameId: GameId;
}

export function GameRouter({ gameId }: GameRouterProps) {
  const ActiveGame = GAME_COMPONENTS[gameId];

  return (
    <Suspense fallback={<CarbonAmberStageLoader gameId={gameId} />}>
      <ActiveGame key={gameId} />
    </Suspense>
  );
}

export default GameRouter;
