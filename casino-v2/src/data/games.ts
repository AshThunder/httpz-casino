export type GameId =
  | 'blackjack'
  | 'mines'
  | 'crash'
  | 'plinko'
  | 'roulette'
  | 'slots'
  | 'baccarat'
  | 'three-card-poker'
  | 'coinflip'
  | 'dice'
  | 'hilo'
  | 'keno'
  | 'liars-dice'
  | 'holdem';

export type GameCategory = 'originals' | 'tables';

export type GameIconKey =
  | 'spade'
  | 'bomb'
  | 'trending-up'
  | 'triangle'
  | 'circle-dot'
  | 'cherry'
  | 'crown'
  | 'layers'
  | 'coins'
  | 'dice-5'
  | 'arrow-up-down'
  | 'grid-3x3'
  | 'dices'
  | 'trophy';

export interface GameMeta {
  id: GameId;
  name: string;
  shortName: string;
  category: GameCategory;
  artPath: `/art/${GameId}.png`;
  accentColor: string;
  fheType: string;
  fheSummary: string;
  houseEdge: string;
  maxPayout: string;
  tagline: string;
  minBet: number;
  maxBet: number;
  iconName: GameIconKey;
  contractName: string;
}

export interface CategoryMeta {
  id: GameCategory;
  label: string;
  shortLabel: string;
  description: string;
}

export const GAME_CATEGORIES: readonly CategoryMeta[] = [
  {
    id: 'originals',
    label: 'Originals',
    shortLabel: 'Originals',
    description: 'Fast cryptographic arcade tables with instant KMS settlement.',
  },
  {
    id: 'tables',
    label: 'Classic Tables',
    shortLabel: 'Tables',
    description: 'High-limit Monaco felt games backed by encrypted decks, dice, and wheels.',
  },
] as const;

export const GAMES: readonly GameMeta[] = [
  // Originals (7)
  {
    id: 'mines',
    name: 'Mines',
    shortName: 'Mines',
    category: 'originals',
    artPath: '/art/mines.png',
    accentColor: '#F5B841',
    fheType: 'euint32',
    fheSummary: '25-tile minefield bitmask sealed in an on-chain euint32.',
    houseEdge: '1.0%',
    maxPayout: '24.75x',
    tagline: 'Sweep hidden cipher tiles and cash out before detonation.',
    minBet: 1,
    maxBet: 500,
    iconName: 'bomb',
    contractName: 'EncryptedMines',
  },
  {
    id: 'crash',
    name: 'Crash',
    shortName: 'Crash',
    category: 'originals',
    artPath: '/art/crash.png',
    accentColor: '#34D399',
    fheType: 'euint16',
    fheSummary: 'Crash multiplier pre-committed as encrypted euint16 basis points.',
    houseEdge: '1.0%',
    maxPayout: '20x',
    tagline: 'Ride the telemetry curve and eject before the encrypted limit.',
    minBet: 1,
    maxBet: 1000,
    iconName: 'trending-up',
    contractName: 'SealedCrash',
  },
  {
    id: 'plinko',
    name: 'Plinko',
    shortName: 'Plinko',
    category: 'originals',
    artPath: '/art/plinko.png',
    accentColor: '#F5B841',
    fheType: 'euint16',
    fheSummary: 'Encrypted pin deflection bits compute the exact landing bucket.',
    houseEdge: '1.0%',
    maxPayout: '29x',
    tagline: 'Drop cipher spheres through precision pins for outer multipliers.',
    minBet: 1,
    maxBet: 500,
    iconName: 'triangle',
    contractName: 'ConfidentialPlinko',
  },
  {
    id: 'coinflip',
    name: 'Coinflip',
    shortName: 'Coinflip',
    category: 'originals',
    artPath: '/art/coinflip.png',
    accentColor: '#F5B841',
    fheType: 'ebool',
    fheSummary: 'Single encrypted ebool flip verified by Zama KMS threshold proof.',
    houseEdge: '2.0%',
    maxPayout: '1.96x',
    tagline: 'Pure 50/50 burnished gold coin toss with instant cryptographic proof.',
    minBet: 1,
    maxBet: 1000,
    iconName: 'coins',
    contractName: 'ConfidentialCoinflip',
  },
  {
    id: 'dice',
    name: 'Dice',
    shortName: 'Dice',
    category: 'originals',
    artPath: '/art/dice.png',
    accentColor: '#34D399',
    fheType: 'euint16',
    fheSummary: 'Encrypted 0 to 9999 roll compared homomorphically against target.',
    houseEdge: '1.0%',
    maxPayout: '19.8x',
    tagline: 'Dial your win probability and roll under an encrypted threshold.',
    minBet: 1,
    maxBet: 1000,
    iconName: 'dice-5',
    contractName: 'ConfidentialDice',
  },
  {
    id: 'hilo',
    name: 'Hi-Lo',
    shortName: 'Hi-Lo',
    category: 'originals',
    artPath: '/art/hilo.png',
    accentColor: '#F5B841',
    fheType: 'euint8',
    fheSummary: 'Next deck card drawn as sealed euint8 until your call settles.',
    houseEdge: '1.0%',
    maxPayout: '120x',
    tagline: 'Chain higher or lower calls and bank your escalating multiplier.',
    minBet: 1,
    maxBet: 500,
    iconName: 'arrow-up-down',
    contractName: 'ConfidentialHiLo',
  },
  {
    id: 'keno',
    name: 'Keno',
    shortName: 'Keno',
    category: 'originals',
    artPath: '/art/keno.png',
    accentColor: '#34D399',
    fheType: 'euint32',
    fheSummary: 'Five winning numbers sealed inside an encrypted euint32 bitmask.',
    houseEdge: '1.5%',
    maxPayout: '50x',
    tagline: 'Select lucky tiles on the obsidian board and match the sealed draw.',
    minBet: 1,
    maxBet: 500,
    iconName: 'grid-3x3',
    contractName: 'ConfidentialKeno',
  },

  // Classic Tables (5)
  {
    id: 'blackjack',
    name: 'Blackjack',
    shortName: 'Blackjack',
    category: 'tables',
    artPath: '/art/blackjack.png',
    accentColor: '#F5B841',
    fheType: 'euint8',
    fheSummary: 'Dealer hole card stays encrypted in euint8 until stand or bust.',
    houseEdge: '0.5%',
    maxPayout: '2.5x',
    tagline: 'Classic Monte Carlo 21 with a cryptographically sealed dealer hole card.',
    minBet: 5,
    maxBet: 2500,
    iconName: 'spade',
    contractName: 'ConfidentialBlackjack',
  },
  {
    id: 'roulette',
    name: 'Roulette',
    shortName: 'Roulette',
    category: 'tables',
    artPath: '/art/roulette.png',
    accentColor: '#F2485B',
    fheType: 'euint8',
    fheSummary: 'European single-zero pocket 0 to 36 spun inside sealed FHE state.',
    houseEdge: '2.7%',
    maxPayout: '36x',
    tagline: 'Single-zero European wheel with straight, dozen, and outside chips.',
    minBet: 1,
    maxBet: 2000,
    iconName: 'circle-dot',
    contractName: 'ConfidentialRoulette',
  },
  {
    id: 'slots',
    name: 'Slots',
    shortName: 'Slots',
    category: 'tables',
    artPath: '/art/slots.png',
    accentColor: '#F5B841',
    fheType: 'euint8[3]',
    fheSummary: 'Three weighted reel stops computed confidentially via FHEVM RNG.',
    houseEdge: '2.0%',
    maxPayout: '50x',
    tagline: 'Triple-reel Monaco vault machine with burnished gold jackpot hits.',
    minBet: 1,
    maxBet: 500,
    iconName: 'cherry',
    contractName: 'ConfidentialSlots',
  },
  {
    id: 'baccarat',
    name: 'Baccarat',
    shortName: 'Baccarat',
    category: 'tables',
    artPath: '/art/baccarat.png',
    accentColor: '#F5B841',
    fheType: 'euint8[6]',
    fheSummary: 'Player and Banker third-card tableau evaluated under encryption.',
    houseEdge: '1.06%',
    maxPayout: '9x',
    tagline: 'High-limit Punto Banco salon with Player, Banker, and Tie stakes.',
    minBet: 5,
    maxBet: 5000,
    iconName: 'crown',
    contractName: 'ConfidentialBaccarat',
  },
  {
    id: 'three-card-poker',
    name: 'Three Card Poker',
    shortName: '3-Card Poker',
    category: 'tables',
    artPath: '/art/three-card-poker.png',
    accentColor: '#F5B841',
    fheType: 'euint8[6]',
    fheSummary: 'Player hand private to signer; dealer Q-high qualifier revealed at showdown.',
    houseEdge: '2.01%',
    maxPayout: '41x',
    tagline: 'Ante, Play, and Pair Plus against a sealed Queen-high dealer hand.',
    minBet: 5,
    maxBet: 2000,
    iconName: 'layers',
    contractName: 'ConfidentialThreeCardPoker',
  },

  // Classic Tables (7, including Liar's Dice & Heads-Up Hold'em vs House)
  {
    id: 'liars-dice',
    name: "Liar's Dice",
    shortName: "Liar's Dice",
    category: 'tables',
    artPath: '/art/liars-dice.png',
    accentColor: '#34D399',
    fheType: 'euint8[5]',
    fheSummary: 'Your cup and the house cup stay sealed in euint8[5] until a challenge.',
    houseEdge: '0.0%',
    maxPayout: '2x',
    tagline: 'Conceal your encrypted cup, outbid the house, and call the bluff.',
    minBet: 5,
    maxBet: 1000,
    iconName: 'dices',
    contractName: 'LiarsDice',
  },
  {
    id: 'holdem',
    name: "Texas Hold'em",
    shortName: "Hold'em",
    category: 'tables',
    artPath: '/art/holdem.png',
    accentColor: '#F5B841',
    fheType: 'euint8[2]',
    fheSummary: 'Private hole cards vs. sealed house hand · folded cards stay encrypted.',
    houseEdge: '0.0%',
    maxPayout: 'Pot',
    tagline: 'Heads-up poker against the house with true on-chain private hole cards.',
    minBet: 10,
    maxBet: 5000,
    iconName: 'trophy',
    contractName: 'HeadsUpHoldem',
  },
] as const;

export const GAMES_BY_ID: Record<GameId, GameMeta> = GAMES.reduce(
  (acc, game) => {
    acc[game.id] = game;
    return acc;
  },
  {} as Record<GameId, GameMeta>,
);

export function getGameById(id: string | null | undefined): GameMeta | undefined {
  if (!id) return undefined;
  return (GAMES_BY_ID as Record<string, GameMeta | undefined>)[id];
}

export function getGamesByCategory(category: GameCategory): GameMeta[] {
  return GAMES.filter((game) => game.category === category);
}
