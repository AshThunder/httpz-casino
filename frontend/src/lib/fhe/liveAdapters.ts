import type { Hex } from 'viem';
import type { GameId } from '@/data/games';
import { GAME_ABI_MAP, ZERO_HANDLE, toCusdtUnits } from './contracts';
import { fheTelemetry } from './fheTelemetry';
import {
  fetchReceiptAndEvent,
  type FheInputSpec,
  type PublicDecryptOutput,
  type SignerBundle,
} from './fheClient';

export interface LiveFheBridge {
  ensureLiveReadyForWager: (onStatus?: (msg: string) => void) => Promise<SignerBundle>;
  liveEncryptBatch: (
    gameId: GameId,
    specs: readonly FheInputSpec[],
  ) => Promise<{ handles: Hex[]; inputProof: Hex }>;
  liveWriteGame: (
    gameId: GameId,
    functionName: string,
    args?: readonly unknown[],
    onStatus?: (msg: string) => void,
  ) => Promise<Hex>;
  liveReadGame: <T = unknown>(
    gameId: GameId,
    functionName: string,
    args?: readonly unknown[],
  ) => Promise<T>;
  liveUserDecrypt: (gameId: GameId, handle: Hex) => Promise<bigint | boolean | string>;
  liveUserDecryptBatch: (
    gameId: GameId,
    handles: readonly Hex[],
  ) => Promise<Record<Hex, bigint | boolean | string>>;
  livePollPublicDecrypt: (
    handles: readonly Hex[],
    onAttempt?: (attempt: number, max: number) => void,
  ) => Promise<PublicDecryptOutput>;
}

const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'] as const;
export type DecodedSuit = (typeof SUITS)[number];
const ACE_LOW_RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;
const ACE_HIGH_RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;
export type DecodedRank = (typeof ACE_LOW_RANKS)[number];

/** Decode 0..51 card byte for Blackjack, Baccarat, Hi-Lo (0 = Ace .. 12 = King). */
export function decodeCardAceLow(code: number): { rank: DecodedRank; suit: DecodedSuit } {
  const safe = ((Math.floor(code) % 52) + 52) % 52;
  return {
    rank: ACE_LOW_RANKS[safe % 13],
    suit: SUITS[Math.floor(safe / 13) % 4],
  };
}

/** Decode 0..51 card byte for Three Card Poker & Texas Hold'em (0 = 2 .. 12 = Ace). */
export function decodeCardAceHigh(code: number): { rank: DecodedRank; suit: DecodedSuit } {
  const safe = ((Math.floor(code) % 52) + 52) % 52;
  return {
    rank: ACE_HIGH_RANKS[safe % 13],
    suit: SUITS[Math.floor(safe / 13) % 4],
  };
}

function asBigInt(v: unknown, fallback = 0n): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return BigInt(Math.floor(v));
  if (typeof v === 'string' && v.length > 0) return BigInt(v);
  return fallback;
}

function asNumber(v: unknown, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'string') {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function asBool(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'bigint') return v !== 0n;
  if (typeof v === 'number') return v !== 0;
  return v === 'true' || v === '1';
}

function shortProof(hex: Hex): string {
  return hex.length > 18 ? `${hex.slice(0, 8)}...${hex.slice(-6)}` : hex;
}

/**
 * Reads an on-chain array of FHE reveal/showdown handles, automatically retrying
 * if a lagging RPC replica still returns empty or ZERO_HANDLE (`0x0000...0000`)
 * entries immediately after a state-changing settlement tx (`stand`, `cashout`, `callLiar`, etc.).
 */
async function readNonZeroHandles(
  bridge: LiveFheBridge,
  gameId: GameId,
  functionName: string,
  args: readonly unknown[],
  onStatus?: (msg: string) => void,
): Promise<Hex[]> {
  const delays = [1400, 2200, 3200, 4500, 6000] as const;
  const maxAttempts = delays.length + 1;
  let lastHandles: Hex[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const handles = await bridge.liveReadGame<Hex[]>(gameId, functionName, args);
    lastHandles = handles;
    const valid =
      Array.isArray(handles) &&
      handles.length > 0 &&
      handles.every((h) => typeof h === 'string' && h.length === 66 && h !== ZERO_HANDLE);
    if (valid) return handles;

    if (attempt < maxAttempts) {
      onStatus?.(`Syncing on-chain reveal handles (${attempt}/${maxAttempts})...`);
      await new Promise((resolve) => setTimeout(resolve, delays[attempt - 1]));
    }
  }

  return lastHandles;
}

// ============================================================================
// 8 Single-Shot Live Sepolia FHEVM Games
// ============================================================================

export async function playLiveCoinflip(
  bridge: LiveFheBridge,
  wagerCusdt: number,
  pickHeads: boolean,
  onStatus?: (msg: string) => void,
): Promise<{
  roundId: bigint;
  txHash: Hex;
  revealTxHash: Hex;
  handle: Hex;
  isHeads: boolean;
  proofSignature: string;
}> {
  await bridge.ensureLiveReadyForWager(onStatus);
  onStatus?.('Encrypting wager & pick (ZKPoK)...');
  const { handles, inputProof } = await bridge.liveEncryptBatch('coinflip', [
    { type: 'euint64', value: toCusdtUnits(wagerCusdt) },
    { type: 'ebool', value: pickHeads },
  ]);

  onStatus?.('Submitting sealed Coinflip tx on Sepolia...');
  const txHash = await bridge.liveWriteGame(
    'coinflip',
    'flip',
    [handles[0], handles[1], inputProof],
    onStatus,
  );

  const { args } = await fetchReceiptAndEvent<{ roundId: bigint; isHeadsHandle: Hex }>(
    txHash,
    GAME_ABI_MAP.coinflip,
    'CoinflipRolled',
  );
  if (!args) throw new Error('CoinflipRolled event missing in Sepolia receipt.');

  const dec = await bridge.livePollPublicDecrypt([args.isHeadsHandle], (a, m) => {
    onStatus?.(`Polling Zama KMS threshold proof (${a}/${m})...`);
  });

  onStatus?.('Verifying KMS proof on-chain (revealFlip)...');
  const revealTxHash = await bridge.liveWriteGame(
    'coinflip',
    'revealFlip',
    [args.roundId, dec.abiEncodedClearValues, dec.decryptionProof],
    onStatus,
  );

  const { args: rev } = await fetchReceiptAndEvent<{ isHeads: boolean }>(
    revealTxHash,
    GAME_ABI_MAP.coinflip,
    'CoinflipRevealed',
  );
  const isHeads = rev ? Boolean(rev.isHeads) : asBool(dec.clearValues[args.isHeadsHandle]);

  return {
    roundId: args.roundId,
    txHash,
    revealTxHash,
    handle: args.isHeadsHandle,
    isHeads,
    proofSignature: shortProof(dec.decryptionProof),
  };
}

export async function playLiveDice(
  bridge: LiveFheBridge,
  wagerCusdt: number,
  target: number,
  rollOver: boolean,
  onStatus?: (msg: string) => void,
): Promise<{
  roundId: bigint;
  txHash: Hex;
  revealTxHash: Hex;
  handle: Hex;
  result: number;
  proofSignature: string;
}> {
  await bridge.ensureLiveReadyForWager(onStatus);
  onStatus?.('Encrypting wager, threshold & direction (ZKPoK)...');
  const clampedTarget = Math.max(5, Math.min(95, Math.round(target)));
  const { handles, inputProof } = await bridge.liveEncryptBatch('dice', [
    { type: 'euint64', value: toCusdtUnits(wagerCusdt) },
    { type: 'euint8', value: clampedTarget },
    { type: 'ebool', value: rollOver },
  ]);

  onStatus?.('Submitting sealed Dice roll on Sepolia...');
  const txHash = await bridge.liveWriteGame(
    'dice',
    'roll',
    [handles[0], handles[1], handles[2], inputProof],
    onStatus,
  );

  const { args } = await fetchReceiptAndEvent<{ roundId: bigint; resultHandle: Hex }>(
    txHash,
    GAME_ABI_MAP.dice,
    'DiceRolled',
  );
  if (!args) throw new Error('DiceRolled event missing in Sepolia receipt.');

  const dec = await bridge.livePollPublicDecrypt([args.resultHandle], (a, m) => {
    onStatus?.(`Polling Zama KMS threshold proof (${a}/${m})...`);
  });

  onStatus?.('Verifying KMS proof on-chain (revealRoll)...');
  const revealTxHash = await bridge.liveWriteGame(
    'dice',
    'revealRoll',
    [args.roundId, dec.abiEncodedClearValues, dec.decryptionProof],
    onStatus,
  );

  const { args: rev } = await fetchReceiptAndEvent<{ result: number }>(
    revealTxHash,
    GAME_ABI_MAP.dice,
    'DiceRevealed',
  );
  const result = rev ? asNumber(rev.result) : asNumber(dec.clearValues[args.resultHandle]);

  return {
    roundId: args.roundId,
    txHash,
    revealTxHash,
    handle: args.resultHandle,
    result,
    proofSignature: shortProof(dec.decryptionProof),
  };
}

export async function playLiveCrash(
  bridge: LiveFheBridge,
  wagerCusdt: number,
  targetMult: number,
  onStatus?: (msg: string) => void,
): Promise<{
  roundId: bigint;
  txHash: Hex;
  revealTxHash: Hex;
  handle: Hex;
  crashPoint: number;
  proofSignature: string;
}> {
  await bridge.ensureLiveReadyForWager(onStatus);
  // SealedCrash uses 100 = 1.00x (MIN_TARGET_BPS=105, MAX_TARGET_BPS=2000)
  const targetBps = Math.max(105, Math.min(2000, Math.round(targetMult * 100)));

  onStatus?.('Encrypting wager & sealed auto-eject target (ZKPoK)...');
  const { handles, inputProof } = await bridge.liveEncryptBatch('crash', [
    { type: 'euint64', value: toCusdtUnits(wagerCusdt) },
    { type: 'euint16', value: targetBps },
  ]);

  onStatus?.('Launching SealedCrash round on Sepolia...');
  const txHash = await bridge.liveWriteGame(
    'crash',
    'launch',
    [handles[0], handles[1], inputProof],
    onStatus,
  );

  const { args } = await fetchReceiptAndEvent<{ roundId: bigint; crashBpsHandle: Hex }>(
    txHash,
    GAME_ABI_MAP.crash,
    'CrashLaunched',
  );
  if (!args) throw new Error('CrashLaunched event missing in Sepolia receipt.');

  const dec = await bridge.livePollPublicDecrypt([args.crashBpsHandle], (a, m) => {
    onStatus?.(`Polling Zama KMS crash multiplier (${a}/${m})...`);
  });

  onStatus?.('Verifying KMS proof on-chain (revealCrash)...');
  const revealTxHash = await bridge.liveWriteGame(
    'crash',
    'revealCrash',
    [args.roundId, dec.abiEncodedClearValues, dec.decryptionProof],
    onStatus,
  );

  const { args: rev } = await fetchReceiptAndEvent<{ crashBps: number }>(
    revealTxHash,
    GAME_ABI_MAP.crash,
    'CrashRevealed',
  );
  const crashBps = rev ? asNumber(rev.crashBps, 100) : asNumber(dec.clearValues[args.crashBpsHandle], 100);

  return {
    roundId: args.roundId,
    txHash,
    revealTxHash,
    handle: args.crashBpsHandle,
    crashPoint: Math.max(1.0, Math.round(crashBps) / 100),
    proofSignature: shortProof(dec.decryptionProof),
  };
}

export async function playLiveRoulette(
  bridge: LiveFheBridge,
  wagerCusdt: number,
  betType: 0 | 1 | 2 | 3 | 4 | 5,
  pick: number,
  onStatus?: (msg: string) => void,
): Promise<{
  roundId: bigint;
  txHash: Hex;
  revealTxHash: Hex;
  handle: Hex;
  pocket: number;
  proofSignature: string;
}> {
  await bridge.ensureLiveReadyForWager(onStatus);
  onStatus?.('Encrypting chip bet & spot selection (ZKPoK)...');
  const { handles, inputProof } = await bridge.liveEncryptBatch('roulette', [
    { type: 'euint64', value: toCusdtUnits(wagerCusdt) },
    { type: 'euint8', value: betType },
    { type: 'euint8', value: pick },
  ]);

  onStatus?.('Spinning ConfidentialRoulette on Sepolia...');
  const txHash = await bridge.liveWriteGame(
    'roulette',
    'spin',
    [handles[0], handles[1], handles[2], inputProof],
    onStatus,
  );

  const { args } = await fetchReceiptAndEvent<{ roundId: bigint; pocketHandle: Hex }>(
    txHash,
    GAME_ABI_MAP.roulette,
    'RouletteSpun',
  );
  if (!args) throw new Error('RouletteSpun event missing in Sepolia receipt.');

  const dec = await bridge.livePollPublicDecrypt([args.pocketHandle], (a, m) => {
    onStatus?.(`Polling Zama KMS pocket proof (${a}/${m})...`);
  });

  onStatus?.('Verifying pocket proof on-chain (revealSpin)...');
  const revealTxHash = await bridge.liveWriteGame(
    'roulette',
    'revealSpin',
    [args.roundId, dec.abiEncodedClearValues, dec.decryptionProof],
    onStatus,
  );

  const { args: rev } = await fetchReceiptAndEvent<{ pocket: number }>(
    revealTxHash,
    GAME_ABI_MAP.roulette,
    'RouletteRevealed',
  );
  const pocket = rev ? asNumber(rev.pocket) : asNumber(dec.clearValues[args.pocketHandle]);

  return {
    roundId: args.roundId,
    txHash,
    revealTxHash,
    handle: args.pocketHandle,
    pocket: Math.max(0, Math.min(36, pocket)),
    proofSignature: shortProof(dec.decryptionProof),
  };
}

export async function playLivePlinko(
  bridge: LiveFheBridge,
  wagerCusdt: number,
  riskIdx: 0 | 1 | 2,
  onStatus?: (msg: string) => void,
): Promise<{
  roundId: bigint;
  txHash: Hex;
  revealTxHash: Hex;
  handle: Hex;
  pathBits: number;
  bucket: number;
  multiplier: number;
  proofSignature: string;
}> {
  await bridge.ensureLiveReadyForWager(onStatus);
  onStatus?.('Encrypting wager & Plinko risk tier (ZKPoK)...');
  const { handles, inputProof } = await bridge.liveEncryptBatch('plinko', [
    { type: 'euint64', value: toCusdtUnits(wagerCusdt) },
    { type: 'euint8', value: riskIdx },
  ]);

  onStatus?.('Dropping cipher sphere on Sepolia...');
  const txHash = await bridge.liveWriteGame(
    'plinko',
    'drop',
    [handles[0], handles[1], inputProof],
    onStatus,
  );

  const { args } = await fetchReceiptAndEvent<{ roundId: bigint; pathBitsHandle: Hex }>(
    txHash,
    GAME_ABI_MAP.plinko,
    'PlinkoDropped',
  );
  if (!args) throw new Error('PlinkoDropped event missing in Sepolia receipt.');

  const revealHandles = await readNonZeroHandles(
    bridge,
    'plinko',
    'getRevealHandles',
    [args.roundId],
    onStatus,
  );
  const dec = await bridge.livePollPublicDecrypt(revealHandles, (a, m) => {
    onStatus?.(`Polling Zama KMS peg path proof (${a}/${m})...`);
  });

  onStatus?.('Verifying drop proof on-chain (revealDrop)...');
  const revealTxHash = await bridge.liveWriteGame(
    'plinko',
    'revealDrop',
    [args.roundId, dec.abiEncodedClearValues, dec.decryptionProof],
    onStatus,
  );

  const { args: rev } = await fetchReceiptAndEvent<{
    pathBits: number;
    bucket: number;
    multBps: number;
  }>(revealTxHash, GAME_ABI_MAP.plinko, 'PlinkoRevealed');

  const pathBits = rev ? asNumber(rev.pathBits) : asNumber(dec.clearValues[revealHandles[0]]);
  const bucket = rev ? asNumber(rev.bucket) : asNumber(dec.clearValues[revealHandles[1]]);
  const multBps = rev ? asNumber(rev.multBps) : asNumber(dec.clearValues[revealHandles[2]]);

  return {
    roundId: args.roundId,
    txHash,
    revealTxHash,
    handle: args.pathBitsHandle,
    pathBits,
    bucket: Math.max(0, Math.min(8, bucket)),
    multiplier: Math.round(multBps) / 100,
    proofSignature: shortProof(dec.decryptionProof),
  };
}

export async function playLiveSlots(
  bridge: LiveFheBridge,
  wagerCusdt: number,
  onStatus?: (msg: string) => void,
): Promise<{
  roundId: bigint;
  txHash: Hex;
  revealTxHash: Hex;
  handle: Hex;
  reels: [number, number, number];
  multiplier: number;
  proofSignature: string;
}> {
  await bridge.ensureLiveReadyForWager(onStatus);
  onStatus?.('Encrypting slot wager (ZKPoK)...');
  const { handles, inputProof } = await bridge.liveEncryptBatch('slots', [
    { type: 'euint64', value: toCusdtUnits(wagerCusdt) },
  ]);

  onStatus?.('Spinning ConfidentialSlots reels on Sepolia...');
  const txHash = await bridge.liveWriteGame('slots', 'spin', [handles[0], inputProof], onStatus);

  const { args } = await fetchReceiptAndEvent<{
    roundId: bigint;
    reelHandles: [Hex, Hex, Hex];
  }>(txHash, GAME_ABI_MAP.slots, 'SlotsSpun');
  if (!args) throw new Error('SlotsSpun event missing in Sepolia receipt.');

  const revealHandles = await readNonZeroHandles(
    bridge,
    'slots',
    'getRevealHandles',
    [args.roundId],
    onStatus,
  );
  const dec = await bridge.livePollPublicDecrypt(revealHandles, (a, m) => {
    onStatus?.(`Polling Zama KMS 3-reel proof (${a}/${m})...`);
  });

  onStatus?.('Verifying reel proof on-chain (revealSpin)...');
  const revealTxHash = await bridge.liveWriteGame(
    'slots',
    'revealSpin',
    [args.roundId, dec.abiEncodedClearValues, dec.decryptionProof],
    onStatus,
  );

  const { args: rev } = await fetchReceiptAndEvent<{
    reels: readonly number[];
    multiplier: number;
  }>(revealTxHash, GAME_ABI_MAP.slots, 'SlotsRevealed');

  const r0 = rev ? asNumber(rev.reels[0]) : asNumber(dec.clearValues[revealHandles[0]]);
  const r1 = rev ? asNumber(rev.reels[1]) : asNumber(dec.clearValues[revealHandles[1]]);
  const r2 = rev ? asNumber(rev.reels[2]) : asNumber(dec.clearValues[revealHandles[2]]);
  const multBps = rev ? asNumber(rev.multiplier) : asNumber(dec.clearValues[revealHandles[3]]);

  return {
    roundId: args.roundId,
    txHash,
    revealTxHash,
    handle: args.reelHandles[0],
    reels: [r0 % 8, r1 % 8, r2 % 8],
    multiplier: Math.round(multBps) / 100,
    proofSignature: shortProof(dec.decryptionProof),
  };
}

export async function playLiveBaccarat(
  bridge: LiveFheBridge,
  wagerCusdt: number,
  sideIdx: 0 | 1 | 2,
  onStatus?: (msg: string) => void,
): Promise<{
  roundId: bigint;
  txHash: Hex;
  revealTxHash: Hex;
  handle: Hex;
  playerCards: number[];
  bankerCards: number[];
  playerTotal: number;
  bankerTotal: number;
  outcome: 0 | 1 | 2;
  proofSignature: string;
}> {
  await bridge.ensureLiveReadyForWager(onStatus);
  onStatus?.('Encrypting stake & Punto Banco side (ZKPoK)...');
  const { handles, inputProof } = await bridge.liveEncryptBatch('baccarat', [
    { type: 'euint64', value: toCusdtUnits(wagerCusdt) },
    { type: 'euint8', value: sideIdx },
  ]);

  onStatus?.('Dealing ConfidentialBaccarat shoe on Sepolia...');
  const txHash = await bridge.liveWriteGame(
    'baccarat',
    'playHand',
    [handles[0], handles[1], inputProof],
    onStatus,
  );

  const { args } = await fetchReceiptAndEvent<{ roundId: bigint; outcomeHandle: Hex }>(
    txHash,
    GAME_ABI_MAP.baccarat,
    'BaccaratPlayed',
  );
  if (!args) throw new Error('BaccaratPlayed event missing in Sepolia receipt.');

  const revealHandles = await readNonZeroHandles(
    bridge,
    'baccarat',
    'getRevealHandles',
    [args.roundId],
    onStatus,
  );
  const dec = await bridge.livePollPublicDecrypt(revealHandles, (a, m) => {
    onStatus?.(`Polling Zama KMS shoe proof (${a}/${m})...`);
  });

  onStatus?.('Verifying tableau proof on-chain (revealHand)...');
  const revealTxHash = await bridge.liveWriteGame(
    'baccarat',
    'revealHand',
    [args.roundId, dec.abiEncodedClearValues, dec.decryptionProof],
    onStatus,
  );

  const { args: rev } = await fetchReceiptAndEvent<{
    playerCards: readonly number[];
    bankerCards: readonly number[];
    playerTotal: number;
    bankerTotal: number;
    outcome: number;
  }>(revealTxHash, GAME_ABI_MAP.baccarat, 'BaccaratRevealed');

  if (!rev) throw new Error('BaccaratRevealed event missing in Sepolia receipt.');

  return {
    roundId: args.roundId,
    txHash,
    revealTxHash,
    handle: args.outcomeHandle,
    playerCards: Array.from(rev.playerCards, (c) => asNumber(c)).filter((c) => c !== 255),
    bankerCards: Array.from(rev.bankerCards, (c) => asNumber(c)).filter((c) => c !== 255),
    playerTotal: asNumber(rev.playerTotal),
    bankerTotal: asNumber(rev.bankerTotal),
    outcome: asNumber(rev.outcome) as 0 | 1 | 2,
    proofSignature: shortProof(dec.decryptionProof),
  };
}

export async function playLiveKeno(
  bridge: LiveFheBridge,
  wagerCusdt: number,
  picks1To25: readonly number[],
  onStatus?: (msg: string) => void,
): Promise<{
  roundId: bigint;
  txHash: Hex;
  revealTxHash: Hex;
  handle: Hex;
  drawnNumbers: number[];
  hits: number;
  proofSignature: string;
}> {
  await bridge.ensureLiveReadyForWager(onStatus);
  let pickMask = 0;
  for (const num of picks1To25) {
    if (num >= 1 && num <= 25) pickMask |= 1 << (num - 1);
  }

  onStatus?.('Encrypting stake & 25-bit tile mask (ZKPoK)...');
  const { handles, inputProof } = await bridge.liveEncryptBatch('keno', [
    { type: 'euint64', value: toCusdtUnits(wagerCusdt) },
    { type: 'euint32', value: pickMask >>> 0 },
  ]);

  onStatus?.('Drawing 5 sealed Keno balls on Sepolia...');
  const txHash = await bridge.liveWriteGame(
    'keno',
    'play',
    [picks1To25.length, handles[0], handles[1], inputProof],
    onStatus,
  );

  const { args } = await fetchReceiptAndEvent<{ roundId: bigint; drawMaskHandle: Hex }>(
    txHash,
    GAME_ABI_MAP.keno,
    'KenoPlayed',
  );
  if (!args) throw new Error('KenoPlayed event missing in Sepolia receipt.');

  const revealHandles = await readNonZeroHandles(
    bridge,
    'keno',
    'getRevealHandles',
    [args.roundId],
    onStatus,
  );
  const dec = await bridge.livePollPublicDecrypt(revealHandles, (a, m) => {
    onStatus?.(`Polling Zama KMS 5-ball draw (${a}/${m})...`);
  });

  onStatus?.('Verifying Keno proof on-chain (revealKeno)...');
  const revealTxHash = await bridge.liveWriteGame(
    'keno',
    'revealKeno',
    [args.roundId, dec.abiEncodedClearValues, dec.decryptionProof],
    onStatus,
  );

  const { args: rev } = await fetchReceiptAndEvent<{ drawMask: number; hits: number }>(
    revealTxHash,
    GAME_ABI_MAP.keno,
    'KenoRevealed',
  );

  const drawMask = rev ? asNumber(rev.drawMask) >>> 0 : asNumber(dec.clearValues[revealHandles[0]]) >>> 0;
  const drawnNumbers: number[] = [];
  for (let bit = 0; bit < 25; bit += 1) {
    if ((drawMask & (1 << bit)) !== 0) drawnNumbers.push(bit + 1);
  }
  const hits = rev ? asNumber(rev.hits) : asNumber(dec.clearValues[revealHandles[1]]);

  return {
    roundId: args.roundId,
    txHash,
    revealTxHash,
    handle: args.drawMaskHandle,
    drawnNumbers,
    hits,
    proofSignature: shortProof(dec.decryptionProof),
  };
}

// ============================================================================
// 6 Stateful Multi-Step Live Sepolia FHEVM Games
// ============================================================================

export async function liveMinesStart(
  bridge: LiveFheBridge,
  wagerCusdt: number,
  mineCount: number,
  onStatus?: (msg: string) => void,
): Promise<{ gameId: bigint; txHash: Hex; betHandle: Hex }> {
  await bridge.ensureLiveReadyForWager(onStatus);
  onStatus?.('Encrypting Mines stake (ZKPoK)...');
  const { handles, inputProof } = await bridge.liveEncryptBatch('mines', [
    { type: 'euint64', value: toCusdtUnits(wagerCusdt) },
  ]);
  onStatus?.('Sealing 5×5 encrypted minefield on Sepolia...');
  const txHash = await bridge.liveWriteGame(
    'mines',
    'startGame',
    [mineCount, handles[0], inputProof],
    onStatus,
  );
  const { args } = await fetchReceiptAndEvent<{ gameId: bigint; actualBet: Hex }>(
    txHash,
    GAME_ABI_MAP.mines,
    'GameStarted',
  );
  if (!args) throw new Error('GameStarted event missing in Sepolia receipt.');
  return { gameId: asBigInt(args.gameId), txHash, betHandle: args.actualBet };
}

export async function liveMinesRevealTile(
  bridge: LiveFheBridge,
  gameId: bigint,
  tileIdx: number,
  onStatus?: (msg: string) => void,
): Promise<{ txHash: Hex; hitMineHandle: Hex; hitMine: boolean }> {
  onStatus?.(`Sweeping tile #${tileIdx + 1} on Sepolia...`);
  let txHash: Hex = ('0x' + '0'.repeat(64)) as Hex;
  let hitMineHandle: Hex | undefined;
  try {
    txHash = await bridge.liveWriteGame('mines', 'revealTile', [gameId, tileIdx], onStatus);
    const { args } = await fetchReceiptAndEvent<{ hitMine: Hex }>(
      txHash,
      GAME_ABI_MAP.mines,
      'TileRevealed',
    );
    hitMineHandle = args?.hitMine;
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    // Recover seamlessly if tile was already revealed on-chain during a prior attempt whose decrypt dropped
    if (!msg.includes('tilealreadyrevealed')) {
      throw err;
    }
  }
  if (!hitMineHandle) {
    hitMineHandle = await bridge.liveReadGame<Hex>('mines', 'getTileResultHandle', [
      gameId,
      tileIdx,
    ]);
  }
  onStatus?.('Decrypting private tile result via EIP-712...');
  const clear = await bridge.liveUserDecrypt('mines', hitMineHandle);
  return { txHash, hitMineHandle, hitMine: asBool(clear) };
}

export async function liveMinesFinishAndReveal(
  bridge: LiveFheBridge,
  gameId: bigint,
  shouldCashout: boolean,
  onStatus?: (msg: string) => void,
  onCashoutConfirmed?: (info: { cashoutTxHash: Hex; multiplierBps?: number }) => void,
): Promise<{
  revealTxHash: Hex;
  cashoutTxHash?: Hex;
  multiplierBps?: number;
  mineIndices: number[];
  survived: boolean;
  proofSignature: string;
}> {
  let cashoutTxHash: Hex | undefined;
  let multiplierBps: number | undefined;
  if (shouldCashout) {
    onStatus?.('Settling EncryptedMines cashout on Sepolia...');
    cashoutTxHash = await bridge.liveWriteGame('mines', 'cashout', [gameId], onStatus);
    const { args: co } = await fetchReceiptAndEvent<{ multiplierBps: bigint }>(
      cashoutTxHash,
      GAME_ABI_MAP.mines,
      'GameCashedOut',
    ).catch(() => ({ args: undefined }));
    if (co?.multiplierBps !== undefined) {
      multiplierBps = asNumber(co.multiplierBps);
    }
    onCashoutConfirmed?.({ cashoutTxHash, multiplierBps });
  }
  const revealHandles = await readNonZeroHandles(
    bridge,
    'mines',
    'getRevealHandles',
    [gameId],
    onStatus,
  );
  const dec = await bridge.livePollPublicDecrypt(revealHandles, (a, m) => {
    onStatus?.(`Polling Zama KMS minefield reveal (${a}/${m})...`);
  });
  onStatus?.('Verifying minefield proof on-chain...');
  const revealTxHash = await bridge.liveWriteGame(
    'mines',
    'revealBoard',
    [gameId, dec.abiEncodedClearValues, dec.decryptionProof],
    onStatus,
  );
  const { args: rev } = await fetchReceiptAndEvent<{ mineMaskPlain: number; survived: boolean }>(
    revealTxHash,
    GAME_ABI_MAP.mines,
    'BoardRevealed',
  );
  const mask = rev ? asNumber(rev.mineMaskPlain) >>> 0 : asNumber(dec.clearValues[revealHandles[0]]) >>> 0;
  const mineIndices: number[] = [];
  for (let i = 0; i < 25; i += 1) {
    if ((mask & (1 << i)) !== 0) mineIndices.push(i);
  }
  return {
    revealTxHash,
    cashoutTxHash,
    multiplierBps,
    mineIndices,
    survived: rev ? Boolean(rev.survived) : true,
    proofSignature: shortProof(dec.decryptionProof),
  };
}

export async function liveHiLoStart(
  bridge: LiveFheBridge,
  wagerCusdt: number,
  onStatus?: (msg: string) => void,
): Promise<{ gameId: bigint; txHash: Hex; cardHandle: Hex; cardCode: number }> {
  await bridge.ensureLiveReadyForWager(onStatus);
  onStatus?.('Encrypting Hi-Lo stake (ZKPoK)...');
  const { handles, inputProof } = await bridge.liveEncryptBatch('hilo', [
    { type: 'euint64', value: toCusdtUnits(wagerCusdt) },
  ]);
  onStatus?.('Dealing sealed opening card on Sepolia...');
  const txHash = await bridge.liveWriteGame('hilo', 'startGame', [handles[0], inputProof], onStatus);
  const { args } = await fetchReceiptAndEvent<{ gameId: bigint; currentCardHandle: Hex }>(
    txHash,
    GAME_ABI_MAP.hilo,
    'HiLoStarted',
  );
  if (!args) throw new Error('HiLoStarted event missing.');
  onStatus?.('Decrypting opening card (EIP-712)...');
  const clear = await bridge.liveUserDecrypt('hilo', args.currentCardHandle);
  return {
    gameId: asBigInt(args.gameId),
    txHash,
    cardHandle: args.currentCardHandle,
    cardCode: asNumber(clear) % 52,
  };
}

export async function liveHiLoGuess(
  bridge: LiveFheBridge,
  gameId: bigint,
  guessHigher: boolean,
  onStatus?: (msg: string) => void,
): Promise<{ txHash: Hex; nextCardHandle: Hex; nextCardCode: number; isAlive: boolean }> {
  onStatus?.(`Submitting ${guessHigher ? 'HIGHER' : 'LOWER'} call on Sepolia...`);
  const txHash = await bridge.liveWriteGame('hilo', 'guess', [gameId, guessHigher], onStatus);
  const { args } = await fetchReceiptAndEvent<{ nextCardHandle: Hex; isAliveHandle: Hex }>(
    txHash,
    GAME_ABI_MAP.hilo,
    'HiLoGuessed',
  );
  if (!args) throw new Error('HiLoGuessed event missing.');
  onStatus?.('Decrypting next card (EIP-712)...');
  const clearMap = await bridge.liveUserDecryptBatch('hilo', [
    args.nextCardHandle,
    args.isAliveHandle,
  ]);
  return {
    txHash,
    nextCardHandle: args.nextCardHandle,
    nextCardCode: asNumber(clearMap[args.nextCardHandle]) % 52,
    isAlive: asBool(clearMap[args.isAliveHandle]),
  };
}

export async function liveHiLoCashoutAndReveal(
  bridge: LiveFheBridge,
  gameId: bigint,
  onStatus?: (msg: string) => void,
): Promise<{ txHash: Hex; multiplier: number; proofSignature: string }> {
  onStatus?.('Cashing out Hi-Lo streak on Sepolia...');
  const txHash = await bridge.liveWriteGame('hilo', 'cashout', [gameId], onStatus);
  const { args } = await fetchReceiptAndEvent<{ multiplierBps: bigint }>(
    txHash,
    GAME_ABI_MAP.hilo,
    'HiLoCashedOut',
  );
  const multBps = args ? asNumber(args.multiplierBps, 10000) : 10000;
  return {
    txHash,
    multiplier: multBps / 10000,
    proofSignature: shortProof(txHash),
  };
}

export async function liveBlackjackDeal(
  bridge: LiveFheBridge,
  wagerCusdt: number,
  onStatus?: (msg: string) => void,
): Promise<{
  gameId: bigint;
  txHash: Hex;
  holeHandle: Hex;
  playerCards: [number, number];
  dealerUpCard: number;
}> {
  await bridge.ensureLiveReadyForWager(onStatus);
  onStatus?.('Encrypting Blackjack wager (ZKPoK)...');
  const { handles, inputProof } = await bridge.liveEncryptBatch('blackjack', [
    { type: 'euint64', value: toCusdtUnits(wagerCusdt) },
  ]);
  onStatus?.('Dealing ConfidentialBlackjack on Sepolia...');
  const txHash = await bridge.liveWriteGame('blackjack', 'deal', [handles[0], inputProof], onStatus);
  const { args } = await fetchReceiptAndEvent<{
    gameId: bigint;
    playerCard0: Hex;
    playerCard1: Hex;
    dealerUpCard: Hex;
    dealerHoleCard: Hex;
  }>(txHash, GAME_ABI_MAP.blackjack, 'GameDealt');
  if (!args) throw new Error('GameDealt event missing.');
  onStatus?.('Decrypting your hand & dealer upcard (EIP-712)...');
  const clear = await bridge.liveUserDecryptBatch('blackjack', [
    args.playerCard0,
    args.playerCard1,
    args.dealerUpCard,
  ]);
  return {
    gameId: asBigInt(args.gameId),
    txHash,
    holeHandle: args.dealerHoleCard,
    playerCards: [asNumber(clear[args.playerCard0]) % 52, asNumber(clear[args.playerCard1]) % 52],
    dealerUpCard: asNumber(clear[args.dealerUpCard]) % 52,
  };
}

export async function liveBlackjackHit(
  bridge: LiveFheBridge,
  gameId: bigint,
  onStatus?: (msg: string) => void,
): Promise<{ txHash: Hex; newCard: number; newCardHandle: Hex; updatedTotal: number }> {
  onStatus?.('Drawing encrypted Hit card on Sepolia...');
  const txHash = await bridge.liveWriteGame('blackjack', 'hit', [gameId], onStatus);
  const { args } = await fetchReceiptAndEvent<{ newCard: Hex; updatedTotal: Hex }>(
    txHash,
    GAME_ABI_MAP.blackjack,
    'PlayerHit',
  );
  if (!args) throw new Error('PlayerHit event missing.');
  onStatus?.('Decrypting drawn card (EIP-712)...');
  const clear = await bridge.liveUserDecryptBatch('blackjack', [args.newCard, args.updatedTotal]);
  return {
    txHash,
    newCard: asNumber(clear[args.newCard]) % 52,
    newCardHandle: args.newCard,
    updatedTotal: asNumber(clear[args.updatedTotal]),
  };
}

export async function liveBlackjackStandAndReveal(
  bridge: LiveFheBridge,
  gameId: bigint,
  onStatus?: (msg: string) => void,
  options?: { skipStand?: boolean; onStandConfirmed?: () => void },
): Promise<{
  revealTxHash: Hex;
  dealerHoleCard: number;
  dealerExtraCards: number[];
  dealerTotal: number;
  playerTotal: number;
  outcome: 0 | 1 | 2 | 3;
  proofSignature: string;
}> {
  if (!options?.skipStand) {
    onStatus?.('Standing & requesting dealer hole card resolution...');
    await bridge.liveWriteGame('blackjack', 'stand', [gameId], onStatus);
    options?.onStandConfirmed?.();
  }
  const showHandles = await readNonZeroHandles(
    bridge,
    'blackjack',
    'getShowdownHandles',
    [gameId],
    onStatus,
  );
  const dec = await bridge.livePollPublicDecrypt(showHandles, (a, m) => {
    onStatus?.(`Polling Zama KMS dealer reveal (${a}/${m})...`);
  });
  onStatus?.('Verifying showdown proof on-chain...');
  const revealTxHash = await bridge.liveWriteGame(
    'blackjack',
    'revealShowdown',
    [gameId, dec.abiEncodedClearValues, dec.decryptionProof],
    onStatus,
  );
  const { args: rev } = await fetchReceiptAndEvent<{
    dealerHoleCard: number;
    dealerExtraCards: readonly number[];
    dealerTotal: number;
    playerTotal: number;
    outcome: number;
  }>(revealTxHash, GAME_ABI_MAP.blackjack, 'ShowdownRevealed');
  if (!rev) throw new Error('ShowdownRevealed event missing.');
  return {
    revealTxHash,
    dealerHoleCard: asNumber(rev.dealerHoleCard) % 52,
    dealerExtraCards: Array.from(rev.dealerExtraCards, (c) => asNumber(c)).filter((c) => c !== 255),
    dealerTotal: asNumber(rev.dealerTotal),
    playerTotal: asNumber(rev.playerTotal),
    outcome: asNumber(rev.outcome) as 0 | 1 | 2 | 3,
    proofSignature: shortProof(dec.decryptionProof),
  };
}

export async function liveTcpDeal(
  bridge: LiveFheBridge,
  anteCusdt: number,
  onStatus?: (msg: string) => void,
): Promise<{ gameId: bigint; txHash: Hex; handle: Hex; playerCards: [number, number, number] }> {
  await bridge.ensureLiveReadyForWager(onStatus);
  onStatus?.('Encrypting 3-Card Poker Ante (ZKPoK)...');
  const { handles, inputProof } = await bridge.liveEncryptBatch('three-card-poker', [
    { type: 'euint64', value: toCusdtUnits(anteCusdt) },
  ]);
  onStatus?.('Dealing sealed 3-card hands on Sepolia...');
  const txHash = await bridge.liveWriteGame(
    'three-card-poker',
    'deal',
    [handles[0], inputProof],
    onStatus,
  );
  const { args } = await fetchReceiptAndEvent<{
    gameId: bigint;
    playerCardHandles: [Hex, Hex, Hex];
    dealerCardHandles: [Hex, Hex, Hex];
  }>(txHash, GAME_ABI_MAP['three-card-poker'], 'ThreeCardPokerDealt');
  if (!args) throw new Error('ThreeCardPokerDealt event missing.');
  onStatus?.('Decrypting your 3 private cards (EIP-712)...');
  const clear = await bridge.liveUserDecryptBatch('three-card-poker', args.playerCardHandles);
  return {
    gameId: asBigInt(args.gameId),
    txHash,
    handle: args.dealerCardHandles[0],
    playerCards: [
      asNumber(clear[args.playerCardHandles[0]]) % 52,
      asNumber(clear[args.playerCardHandles[1]]) % 52,
      asNumber(clear[args.playerCardHandles[2]]) % 52,
    ],
  };
}

export async function liveTcpPlayAndReveal(
  bridge: LiveFheBridge,
  gameId: bigint,
  onStatus?: (msg: string) => void,
): Promise<{
  revealTxHash: Hex;
  playerCards: [number, number, number];
  dealerCards: [number, number, number];
  dealerQualified: boolean;
  outcome: number;
  proofSignature: string;
}> {
  onStatus?.('Matching Play bet on Sepolia...');
  await bridge.liveWriteGame('three-card-poker', 'play', [gameId], onStatus);
  const showHandles = await readNonZeroHandles(
    bridge,
    'three-card-poker',
    'getShowdownHandles',
    [gameId],
    onStatus,
  );
  const dec = await bridge.livePollPublicDecrypt(showHandles, (a, m) => {
    onStatus?.(`Polling Zama KMS showdown proof (${a}/${m})...`);
  });
  onStatus?.('Verifying showdown proof on-chain...');
  const revealTxHash = await bridge.liveWriteGame(
    'three-card-poker',
    'revealHand',
    [gameId, dec.abiEncodedClearValues, dec.decryptionProof],
    onStatus,
  );
  const { args: rev } = await fetchReceiptAndEvent<{
    playerCards: readonly number[];
    dealerCards: readonly number[];
    dealerQualified: boolean;
    outcome: number;
  }>(revealTxHash, GAME_ABI_MAP['three-card-poker'], 'ThreeCardPokerRevealed');
  if (!rev) throw new Error('ThreeCardPokerRevealed event missing.');
  return {
    revealTxHash,
    playerCards: [
      asNumber(rev.playerCards[0]) % 52,
      asNumber(rev.playerCards[1]) % 52,
      asNumber(rev.playerCards[2]) % 52,
    ],
    dealerCards: [
      asNumber(rev.dealerCards[0]) % 52,
      asNumber(rev.dealerCards[1]) % 52,
      asNumber(rev.dealerCards[2]) % 52,
    ],
    dealerQualified: Boolean(rev.dealerQualified),
    outcome: asNumber(rev.outcome),
    proofSignature: shortProof(dec.decryptionProof),
  };
}

export async function liveTcpFold(
  bridge: LiveFheBridge,
  gameId: bigint,
  onStatus?: (msg: string) => void,
): Promise<Hex> {
  onStatus?.('Folding hand (cards stay encrypted on-chain forever)...');
  return bridge.liveWriteGame('three-card-poker', 'fold', [gameId], onStatus);
}

export async function liveLiarsCreate(
  bridge: LiveFheBridge,
  stakeCusdt: number,
  onStatus?: (msg: string) => void,
): Promise<{ matchId: bigint; txHash: Hex; stakeHandle: Hex; playerDice: number[] }> {
  await bridge.ensureLiveReadyForWager(onStatus);
  onStatus?.("Encrypting Liar's Dice stake (ZKPoK)...");
  const { handles, inputProof } = await bridge.liveEncryptBatch('liars-dice', [
    { type: 'euint64', value: toCusdtUnits(stakeCusdt) },
  ]);
  onStatus?.('Rolling sealed leather cups vs. House on Sepolia...');
  const txHash = await bridge.liveWriteGame(
    'liars-dice',
    'createMatch',
    [handles[0], inputProof, true],
    onStatus,
  );
  const { args } = await fetchReceiptAndEvent<{ matchId: bigint; stake: Hex }>(
    txHash,
    GAME_ABI_MAP['liars-dice'],
    'MatchCreated',
  );
  if (!args) throw new Error('MatchCreated event missing.');
  const mh = await bridge.liveReadGame<readonly unknown[]>('liars-dice', 'getMatchHandles', [
    args.matchId,
  ]);
  const p1DiceHandles = mh[2] as Hex[];
  onStatus?.('Decrypting your 5 private dice (EIP-712)...');
  const clear = await bridge.liveUserDecryptBatch('liars-dice', p1DiceHandles);
  return {
    matchId: asBigInt(args.matchId),
    txHash,
    stakeHandle: args.stake,
    playerDice: p1DiceHandles.map((h) => Math.max(1, Math.min(6, asNumber(clear[h], 1)))),
  };
}

export async function liveLiarsBid(
  bridge: LiveFheBridge,
  matchId: bigint,
  qty: number,
  face: number,
  onStatus?: (msg: string) => void,
): Promise<{
  txHash: Hex;
  state: number;
  lastBidQty: number;
  lastBidFace: number;
  lastBidder: string;
}> {
  onStatus?.(`Submitting bid ${qty}× [${face}] on Sepolia...`);
  const txHash = await bridge.liveWriteGame('liars-dice', 'placeBid', [matchId, qty, face], onStatus);

  // Read the solo bot's reply straight from this tx's receipt events (deterministic),
  // instead of a follow-up getMatch() read that a lagging RPC replica may answer with
  // pre-bid state (which would make the UI suggest a bid lower than the real on-chain bid).
  const ZERO_ADDR = '0x0000000000000000000000000000000000000000';
  const { allArgs: bids } = await fetchReceiptAndEvent<{
    matchId: bigint;
    bidder: string;
    quantity: number | bigint;
    face: number | bigint;
  }>(txHash, GAME_ABI_MAP['liars-dice'], 'BidPlaced');
  const botBid = bids.find((b) => String(b.bidder).toLowerCase() === ZERO_ADDR);
  if (botBid) {
    return {
      txHash,
      state: 2, // MatchState.Active — bot raised, player's turn again
      lastBidder: ZERO_ADDR,
      lastBidQty: asNumber(botBid.quantity),
      lastBidFace: asNumber(botBid.face),
    };
  }

  const { args: liar } = await fetchReceiptAndEvent<{ matchId: bigint }>(
    txHash,
    GAME_ABI_MAP['liars-dice'],
    'LiarCalled',
  );
  if (liar) {
    return {
      txHash,
      state: 3, // MatchState.ReadyToSettle — bot called LIAR on our bid
      lastBidder: '',
      lastBidQty: qty,
      lastBidFace: face,
    };
  }

  // Fallback: read on-chain state
  const info = await bridge.liveReadGame<readonly unknown[]>('liars-dice', 'getMatch', [matchId]);
  return {
    txHash,
    state: asNumber(info[3]),
    lastBidder: String(info[5] ?? ''),
    lastBidQty: asNumber(info[7]),
    lastBidFace: asNumber(info[8]),
  };
}

export async function liveLiarsCallAndSettle(
  bridge: LiveFheBridge,
  matchId: bigint,
  alreadyCalled: boolean,
  onStatus?: (msg: string) => void,
): Promise<{
  revealTxHash: Hex;
  p1Dice: number[];
  p2Dice: number[];
  totalMatching: number;
  bidWasValid: boolean;
  winner: string;
  proofSignature: string;
}> {
  if (!alreadyCalled) {
    onStatus?.('Calling LIAR! Lifting both sealed cups on Sepolia...');
    await bridge.liveWriteGame('liars-dice', 'callLiar', [matchId], onStatus);
  }
  const pubHandles = await readNonZeroHandles(
    bridge,
    'liars-dice',
    'getPublicDecryptHandles',
    [matchId],
    onStatus,
  );
  const dec = await bridge.livePollPublicDecrypt(pubHandles, (a, m) => {
    onStatus?.(`Polling Zama KMS 10-dice showdown (${a}/${m})...`);
  });
  onStatus?.('Settling Liar’s Dice pot on-chain...');
  const revealTxHash = await bridge.liveWriteGame(
    'liars-dice',
    'settleMatch',
    [matchId, dec.abiEncodedClearValues, dec.decryptionProof],
    onStatus,
  );
  const { args: rev } = await fetchReceiptAndEvent<{
    p1Dice: readonly number[];
    p2Dice: readonly number[];
    totalMatching: number;
    bidWasValid: boolean;
    winner: string;
  }>(revealTxHash, GAME_ABI_MAP['liars-dice'], 'LiarsDiceSettled');
  if (!rev) throw new Error('LiarsDiceSettled event missing.');
  return {
    revealTxHash,
    p1Dice: Array.from(rev.p1Dice, (d) => asNumber(d, 1)),
    p2Dice: Array.from(rev.p2Dice, (d) => asNumber(d, 1)),
    totalMatching: asNumber(rev.totalMatching),
    bidWasValid: Boolean(rev.bidWasValid),
    winner: String(rev.winner),
    proofSignature: shortProof(dec.decryptionProof),
  };
}

export async function liveHoldemCreate(
  bridge: LiveFheBridge,
  anteCusdt: number,
  onStatus?: (msg: string) => void,
): Promise<{
  tableId: bigint;
  txHash: Hex;
  anteHandle: Hex;
  playerHole: [number, number];
  boardHandles: Hex[];
}> {
  await bridge.ensureLiveReadyForWager(onStatus);
  onStatus?.("Encrypting Hold'em blind ante (ZKPoK)...");
  const { handles, inputProof } = await bridge.liveEncryptBatch('holdem', [
    { type: 'euint64', value: toCusdtUnits(anteCusdt) },
  ]);
  onStatus?.("Dealing ACL-private Hold'em table on Sepolia...");
  const txHash = await bridge.liveWriteGame(
    'holdem',
    'createTable',
    [handles[0], inputProof, true],
    onStatus,
  );
  const { args } = await fetchReceiptAndEvent<{ tableId: bigint; ante: Hex }>(
    txHash,
    GAME_ABI_MAP.holdem,
    'TableCreated',
  );
  if (!args) throw new Error('TableCreated event missing.');
  const th = await bridge.liveReadGame<readonly unknown[]>('holdem', 'getTableHandles', [
    args.tableId,
  ]);
  const p1HoleHandles = th[2] as [Hex, Hex];
  const boardHandles = th[4] as Hex[];
  onStatus?.('Decrypting your 2 private hole cards (EIP-712)...');
  const clear = await bridge.liveUserDecryptBatch('holdem', p1HoleHandles);
  return {
    tableId: asBigInt(args.tableId),
    txHash,
    anteHandle: args.ante,
    playerHole: [asNumber(clear[p1HoleHandles[0]]) % 52, asNumber(clear[p1HoleHandles[1]]) % 52],
    boardHandles,
  };
}

export async function liveHoldemCheckOrCall(
  bridge: LiveFheBridge,
  tableId: bigint,
  onStatus?: (msg: string) => void,
): Promise<{ txHash: Hex; street: number; hasPendingCall: boolean }> {
  onStatus?.('Submitting Check / Call on Sepolia...');
  const txHash = await bridge.liveWriteGame('holdem', 'checkOrCall', [tableId], onStatus);
  const info = await bridge.liveReadGame<readonly unknown[]>('holdem', 'getTable', [tableId]);
  return { txHash, street: asNumber(info[3]), hasPendingCall: Boolean(info[5]) };
}

export async function liveHoldemRaise(
  bridge: LiveFheBridge,
  tableId: bigint,
  raiseCusdt: number,
  onStatus?: (msg: string) => void,
): Promise<{ txHash: Hex; street: number; hasPendingCall: boolean }> {
  onStatus?.('Encrypting raise amount (ZKPoK)...');
  const { handles, inputProof } = await bridge.liveEncryptBatch('holdem', [
    { type: 'euint64', value: toCusdtUnits(raiseCusdt) },
  ]);
  onStatus?.('Submitting encrypted Raise on Sepolia...');
  const txHash = await bridge.liveWriteGame(
    'holdem',
    'raise',
    [tableId, handles[0], inputProof],
    onStatus,
  );
  const info = await bridge.liveReadGame<readonly unknown[]>('holdem', 'getTable', [tableId]);
  return { txHash, street: asNumber(info[3]), hasPendingCall: Boolean(info[5]) };
}

export async function liveHoldemDecryptBoardSlice(
  bridge: LiveFheBridge,
  handles: readonly Hex[],
  streetLabel: string,
  onStatus?: (msg: string) => void,
): Promise<number[]> {
  if (handles.length === 0) return [];
  const dec = await bridge.livePollPublicDecrypt(handles, (a, m) => {
    onStatus?.(`Decrypting ${streetLabel} board cards (${a}/${m})...`);
  });
  fheTelemetry.finishStandaloneDecrypt(
    'holdem',
    `${streetLabel} community cards KMS decrypted · Hole cards stay ACL-private`,
  );
  return handles.map((h) => asNumber(dec.clearValues[h]) % 52);
}

export async function liveHoldemFold(
  bridge: LiveFheBridge,
  tableId: bigint,
  onStatus?: (msg: string) => void,
): Promise<Hex> {
  onStatus?.('Folding (hole cards stay encrypted on-chain forever)...');
  return bridge.liveWriteGame('holdem', 'fold', [tableId], onStatus);
}

export async function liveHoldemSettleShowdown(
  bridge: LiveFheBridge,
  tableId: bigint,
  onStatus?: (msg: string) => void,
): Promise<{
  revealTxHash: Hex;
  board: number[];
  p1Hole: [number, number];
  p2Hole: [number, number];
  winner: string;
  isTie: boolean;
  proofSignature: string;
}> {
  const pubHandles = await readNonZeroHandles(
    bridge,
    'holdem',
    'getPublicDecryptHandles',
    [tableId],
    onStatus,
  );
  const dec = await bridge.livePollPublicDecrypt(pubHandles, (a, m) => {
    onStatus?.(`Polling Zama KMS Hold'em showdown (${a}/${m})...`);
  });
  onStatus?.('Verifying 7-card showdown proof on-chain...');
  const revealTxHash = await bridge.liveWriteGame(
    'holdem',
    'settleShowdown',
    [tableId, dec.abiEncodedClearValues, dec.decryptionProof],
    onStatus,
  );
  const [{ args: rev }, cards] = await Promise.all([
    fetchReceiptAndEvent<{ winner: string; isTie: boolean }>(
      revealTxHash,
      GAME_ABI_MAP.holdem,
      'HoldemSettled',
    ),
    bridge.liveReadGame<readonly [readonly number[], readonly number[], readonly number[]]>(
      'holdem',
      'getRevealedCards',
      [tableId],
    ),
  ]);
  return {
    revealTxHash,
    board: Array.from(cards[0], (c) => asNumber(c) % 52),
    p1Hole: [asNumber(cards[1][0]) % 52, asNumber(cards[1][1]) % 52],
    p2Hole: [asNumber(cards[2][0]) % 52, asNumber(cards[2][1]) % 52],
    winner: String(rev?.winner ?? ''),
    isTie: Boolean(rev?.isTie),
    proofSignature: shortProof(dec.decryptionProof),
  };
}
