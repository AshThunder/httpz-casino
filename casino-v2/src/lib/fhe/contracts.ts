import type { Abi, Address, Hex } from 'viem';
import type { GameId } from '@/data/games';
import { GENERATED_ABIS } from './generatedAbis';

export const SEPOLIA_CHAIN_ID = 11155111;
export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as Address;
export const ZERO_HANDLE =
  '0x0000000000000000000000000000000000000000000000000000000000000000' as Hex;

export const CUSDT_DECIMALS = 6;
export const CUSDT_SCALE = 1_000_000;

export function toCusdtUnits(amount: number): bigint {
  if (!Number.isFinite(amount) || amount <= 0) return 0n;
  return BigInt(Math.round(amount * CUSDT_SCALE));
}

export function fromCusdtUnits(units: bigint): number {
  const num = Number(units) / CUSDT_SCALE;
  return Math.round(num * 100) / 100;
}

function envAddress(key: string, fallback: Address): Address {
  const val = (import.meta.env as Record<string, string | undefined>)[key];
  if (val && /^0x[0-9a-fA-F]{40}$/.test(val)) {
    return val as Address;
  }
  return fallback;
}

export const SEPOLIA_RPC_URL: string =
  (import.meta.env.VITE_SEPOLIA_RPC_URL as string | undefined)?.trim() ||
  'https://ethereum-sepolia-rpc.publicnode.com';

export const SEPOLIA_FALLBACK_RPC_URLS: readonly string[] = [
  SEPOLIA_RPC_URL,
  'https://ethereum-sepolia-rpc.publicnode.com',
  'https://sepolia.gateway.tenderly.co',
].filter((url, idx, arr) => Boolean(url) && arr.indexOf(url) === idx);

export const LIVE_ADDRESSES = {
  casinoVault: envAddress(
    'VITE_CASINO_VAULT_ADDRESS',
    '0x3C71f8C4149579D629819A393E1155d4505B53A0',
  ),
  cUSDT: envAddress(
    'VITE_CONFIDENTIAL_CHIP_ADDRESS',
    '0x4E7B06D78965594eB5EF5414c357ca21E1554491',
  ),
  usdtMock: envAddress(
    'VITE_UNDERLYING_USDT_ADDRESS',
    '0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0',
  ),
  games: {
    blackjack: envAddress('VITE_BLACKJACK_ADDRESS', '0x8dE92a8Df4492B8e71171B97181F14b632645129'),
    mines: envAddress('VITE_MINES_ADDRESS', '0x1A5D4B01e48aEa692a35882D1F02F29bccE9aA7B'),
    crash: envAddress('VITE_CRASH_ADDRESS', '0xCAF8B6cf11be145A8bcA7f977dcfC7589dD1ac5b'),
    dice: envAddress('VITE_DICE_ADDRESS', '0xB6D73445E40C15D530C60907c05A1554A88d16A3'),
    roulette: envAddress('VITE_ROULETTE_ADDRESS', '0x1f6DDB3e4fE5D80B6797282E88dDDE7B1731D934'),
    coinflip: envAddress('VITE_COINFLIP_ADDRESS', '0xd6fc601EeD5b323D422871B919fEFC4a442B7057'),
    baccarat: envAddress('VITE_BACCARAT_ADDRESS', '0x9cADBdF1bf7c2b1e239E75aD2068C4044E0a3AD9'),
    slots: envAddress('VITE_SLOTS_ADDRESS', '0x1B545e3504231F11e51373De7Ae38E2B2f61b021'),
    'three-card-poker': envAddress(
      'VITE_THREE_CARD_POKER_ADDRESS',
      '0xC87a51214b1509A2e68D861c5fE8Ae6AC60801E9',
    ),
    plinko: envAddress('VITE_PLINKO_ADDRESS', '0xAd1dcEd6C1e95A93daD285227a6Fd7Eb5D7C9A98'),
    hilo: envAddress('VITE_HILO_ADDRESS', '0x53773C6E277198F500B9A2ECFA28F0D272243350'),
    keno: envAddress('VITE_KENO_ADDRESS', '0x52fAF031465c20EeD4B5800A88CF72Ab915b0790'),
    'liars-dice': envAddress(
      'VITE_LIARS_DICE_ADDRESS',
      '0x861B3884A2DD10B61dB02993AC1D1fe0Eff77ceA',
    ),
    holdem: envAddress('VITE_HOLDEM_ADDRESS', '0x37ACc81E6868F2d443C6431ec9D9a392170c0301'),
  } as Record<GameId, Address>,
} as const;

export const GAME_ABI_MAP: Record<GameId, Abi> = {
  blackjack: GENERATED_ABIS.ConfidentialBlackjack as unknown as Abi,
  mines: GENERATED_ABIS.EncryptedMines as unknown as Abi,
  crash: GENERATED_ABIS.SealedCrash as unknown as Abi,
  dice: GENERATED_ABIS.ConfidentialDice as unknown as Abi,
  roulette: GENERATED_ABIS.ConfidentialRoulette as unknown as Abi,
  coinflip: GENERATED_ABIS.ConfidentialCoinflip as unknown as Abi,
  baccarat: GENERATED_ABIS.ConfidentialBaccarat as unknown as Abi,
  slots: GENERATED_ABIS.ConfidentialSlots as unknown as Abi,
  'three-card-poker': GENERATED_ABIS.ConfidentialThreeCardPoker as unknown as Abi,
  plinko: GENERATED_ABIS.ConfidentialPlinko as unknown as Abi,
  hilo: GENERATED_ABIS.ConfidentialHiLo as unknown as Abi,
  keno: GENERATED_ABIS.ConfidentialKeno as unknown as Abi,
  'liars-dice': GENERATED_ABIS.LiarsDice as unknown as Abi,
  holdem: GENERATED_ABIS.HeadsUpHoldem as unknown as Abi,
};

export const UNDERLYING_ERC20_ABI = [
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'mint',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'to', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'allowance',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
] as const satisfies Abi;

export const CONFIDENTIAL_CHIP_ABI = [
  {
    type: 'function',
    name: 'wrap',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'to', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'unwrap',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'encryptedAmount', type: 'bytes32' },
      { name: 'inputProof', type: 'bytes' },
    ],
    outputs: [{ name: '', type: 'bytes32' }],
  },
  {
    type: 'function',
    name: 'confidentialBalanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'bytes32' }],
  },
  {
    type: 'function',
    name: 'isOperator',
    stateMutability: 'view',
    inputs: [
      { name: 'holder', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'setOperator',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'operator', type: 'address' },
      { name: 'until', type: 'uint48' },
    ],
    outputs: [],
  },
] as const satisfies Abi;

export const CASINO_VAULT_ABI = [
  {
    type: 'function',
    name: 'registerSessionKey',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'sessionKey', type: 'address' },
      { name: 'expiry', type: 'uint48' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'revokeSessionKey',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'sessionKey', type: 'address' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'isActiveSessionKey',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'sessionKey', type: 'address' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const satisfies Abi;
