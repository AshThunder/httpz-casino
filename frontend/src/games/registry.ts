import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import type { GameKey } from '@/config/contracts'
import type { GameTableProps } from '@/games/types'

/**
 * Central lazy-loaded table registry (14 tables: 12 House-Banked + 2 PvP/Solo-Bot).
 * Visiting the Lobby loads zero game-table code; each table chunk loads on demand.
 */
export const GAME_REGISTRY: Record<GameKey, LazyExoticComponent<ComponentType<GameTableProps>>> = {
  blackjack: lazy(() => import('@/games/BlackjackTable').then((m) => ({ default: m.BlackjackTable }))),
  mines: lazy(() => import('@/games/MinesTable').then((m) => ({ default: m.MinesTable }))),
  crash: lazy(() => import('@/games/CrashTable').then((m) => ({ default: m.CrashTable }))),
  dice: lazy(() => import('@/games/DiceTable').then((m) => ({ default: m.DiceTable }))),
  roulette: lazy(() => import('@/games/RouletteTable').then((m) => ({ default: m.RouletteTable }))),
  coinflip: lazy(() => import('@/games/CoinflipTable').then((m) => ({ default: m.CoinflipTable }))),
  baccarat: lazy(() => import('@/games/BaccaratTable').then((m) => ({ default: m.BaccaratTable }))),
  slots: lazy(() => import('@/games/SlotsTable').then((m) => ({ default: m.SlotsTable }))),
  'three-card-poker': lazy(() =>
    import('@/games/ThreeCardPokerTable').then((m) => ({ default: m.ThreeCardPokerTable })),
  ),
  plinko: lazy(() => import('@/games/PlinkoTable').then((m) => ({ default: m.PlinkoTable }))),
  hilo: lazy(() => import('@/games/HiLoTable').then((m) => ({ default: m.HiLoTable }))),
  keno: lazy(() => import('@/games/KenoTable').then((m) => ({ default: m.KenoTable }))),
  'liars-dice': lazy(() => import('@/games/LiarsDiceTable').then((m) => ({ default: m.LiarsDiceTable }))),
  holdem: lazy(() => import('@/games/HoldemTable').then((m) => ({ default: m.HoldemTable }))),
}
