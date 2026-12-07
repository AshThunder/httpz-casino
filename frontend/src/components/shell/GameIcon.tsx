import {
  ArrowUpDown,
  Bomb,
  Cherry,
  CircleDot,
  Coins,
  Crown,
  Dice5,
  Dices,
  Grid3x3,
  Layers,
  Spade,
  TrendingUp,
  Triangle,
  Trophy,
  type LucideProps,
} from 'lucide-react';
import type { GameIconKey } from '@/data/games';

interface GameIconProps extends LucideProps {
  name: GameIconKey;
}

export function GameIcon({ name, strokeWidth = 1.75, ...props }: GameIconProps) {
  switch (name) {
    case 'spade':
      return <Spade strokeWidth={strokeWidth} {...props} />;
    case 'bomb':
      return <Bomb strokeWidth={strokeWidth} {...props} />;
    case 'trending-up':
      return <TrendingUp strokeWidth={strokeWidth} {...props} />;
    case 'triangle':
      return <Triangle strokeWidth={strokeWidth} {...props} />;
    case 'circle-dot':
      return <CircleDot strokeWidth={strokeWidth} {...props} />;
    case 'cherry':
      return <Cherry strokeWidth={strokeWidth} {...props} />;
    case 'crown':
      return <Crown strokeWidth={strokeWidth} {...props} />;
    case 'layers':
      return <Layers strokeWidth={strokeWidth} {...props} />;
    case 'coins':
      return <Coins strokeWidth={strokeWidth} {...props} />;
    case 'dice-5':
      return <Dice5 strokeWidth={strokeWidth} {...props} />;
    case 'arrow-up-down':
      return <ArrowUpDown strokeWidth={strokeWidth} {...props} />;
    case 'grid-3x3':
      return <Grid3x3 strokeWidth={strokeWidth} {...props} />;
    case 'dices':
      return <Dices strokeWidth={strokeWidth} {...props} />;
    case 'trophy':
      return <Trophy strokeWidth={strokeWidth} {...props} />;
  }
}
