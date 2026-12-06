import type { Abi, Address, Hex } from 'viem'

export const SEPOLIA_CHAIN_ID = 11155111
export const HARDHAT_CHAIN_ID = 31337

export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as Address
export const ZERO_HANDLE =
  '0x0000000000000000000000000000000000000000000000000000000000000000' as Hex

export type SupportedChainId = typeof SEPOLIA_CHAIN_ID | typeof HARDHAT_CHAIN_ID

export type GameKey =
  | 'blackjack'
  | 'mines'
  | 'crash'
  | 'dice'
  | 'roulette'
  | 'coinflip'
  | 'baccarat'
  | 'slots'
  | 'three-card-poker'
  | 'plinko'
  | 'hilo'
  | 'keno'
  | 'liars-dice'
  | 'holdem'

export interface NetworkConfig {
  chainId: SupportedChainId
  name: string
  rpcUrl: string
  explorerUrl: string
  faucetUrl: string
}

export const NETWORKS: Record<SupportedChainId, NetworkConfig> = {
  [SEPOLIA_CHAIN_ID]: {
    chainId: SEPOLIA_CHAIN_ID,
    name: 'Ethereum Sepolia',
    rpcUrl:
      (import.meta.env.VITE_SEPOLIA_RPC_URL as string | undefined) ||
      'https://ethereum-sepolia-rpc.publicnode.com',
    explorerUrl: 'https://sepolia.etherscan.io',
    faucetUrl: 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia',
  },
  [HARDHAT_CHAIN_ID]: {
    chainId: HARDHAT_CHAIN_ID,
    name: 'Local Hardhat FHEVM',
    rpcUrl:
      (import.meta.env.VITE_HARDHAT_RPC_URL as string | undefined) || 'http://127.0.0.1:8545',
    explorerUrl: 'https://sepolia.etherscan.io',
    faucetUrl: 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia',
  },
}

/** Official Zama Sepolia ERC-7984 Confidential USDT (cUSDTMock). */
export const ZAMA_SEPOLIA_CUSDT_ADDRESS =
  '0x4E7B06D78965594eB5EF5414c357ca21E1554491' as Address

/** Underlying Sepolia ERC-20 USDTMock (6 decimals, permissionless mint). */
export const ZAMA_SEPOLIA_USDT_ADDRESS =
  '0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0' as Address

function envAddress(key: string, fallback: Address = ZERO_ADDRESS): Address {
  const val = (import.meta.env as Record<string, string | undefined>)[key]
  if (val && /^0x[0-9a-fA-F]{40}$/.test(val)) {
    return val as Address
  }
  return fallback
}

export const ACTIVE_CHAIN_ID: SupportedChainId =
  Number(import.meta.env.VITE_CHAIN_ID) === HARDHAT_CHAIN_ID
    ? HARDHAT_CHAIN_ID
    : SEPOLIA_CHAIN_ID

export const CONTRACT_ADDRESSES = {
  confidentialChip: envAddress('VITE_CONFIDENTIAL_CHIP_ADDRESS', ZAMA_SEPOLIA_CUSDT_ADDRESS),
  underlyingUsdt: envAddress('VITE_UNDERLYING_USDT_ADDRESS', ZAMA_SEPOLIA_USDT_ADDRESS),
  casinoVault: envAddress('VITE_CASINO_VAULT_ADDRESS'),
  blackjack: envAddress('VITE_BLACKJACK_ADDRESS'),
  mines: envAddress('VITE_MINES_ADDRESS'),
  crash: envAddress('VITE_CRASH_ADDRESS'),
  dice: envAddress('VITE_DICE_ADDRESS'),
  roulette: envAddress('VITE_ROULETTE_ADDRESS'),
  coinflip: envAddress('VITE_COINFLIP_ADDRESS'),
  baccarat: envAddress('VITE_BACCARAT_ADDRESS'),
  slots: envAddress('VITE_SLOTS_ADDRESS'),
  threeCardPoker: envAddress('VITE_THREE_CARD_POKER_ADDRESS'),
  plinko: envAddress('VITE_PLINKO_ADDRESS'),
  hilo: envAddress('VITE_HILO_ADDRESS'),
  keno: envAddress('VITE_KENO_ADDRESS'),
  liarsDice: envAddress('VITE_LIARS_DICE_ADDRESS'),
  holdem: envAddress('VITE_HOLDEM_ADDRESS'),
} as const

export function isZeroAddress(addr: string | undefined): boolean {
  return !addr || addr.toLowerCase() === ZERO_ADDRESS.toLowerCase()
}

export function areCoreContractsDeployed(): boolean {
  return (
    !isZeroAddress(CONTRACT_ADDRESSES.confidentialChip) &&
    !isZeroAddress(CONTRACT_ADDRESSES.casinoVault)
  )
}

export function getGameContractAddress(game: GameKey): Address {
  switch (game) {
    case 'blackjack':
      return CONTRACT_ADDRESSES.blackjack
    case 'mines':
      return CONTRACT_ADDRESSES.mines
    case 'crash':
      return CONTRACT_ADDRESSES.crash
    case 'dice':
      return CONTRACT_ADDRESSES.dice
    case 'roulette':
      return CONTRACT_ADDRESSES.roulette
    case 'coinflip':
      return CONTRACT_ADDRESSES.coinflip
    case 'baccarat':
      return CONTRACT_ADDRESSES.baccarat
    case 'slots':
      return CONTRACT_ADDRESSES.slots
    case 'three-card-poker':
      return CONTRACT_ADDRESSES.threeCardPoker
    case 'plinko':
      return CONTRACT_ADDRESSES.plinko
    case 'hilo':
      return CONTRACT_ADDRESSES.hilo
    case 'keno':
      return CONTRACT_ADDRESSES.keno
    case 'liars-dice':
      return CONTRACT_ADDRESSES.liarsDice
    case 'holdem':
      return CONTRACT_ADDRESSES.holdem
  }
}

export function etherscanTxUrl(hash: string, chainId: SupportedChainId = ACTIVE_CHAIN_ID): string {
  return `${NETWORKS[chainId].explorerUrl}/tx/${hash}`
}

export function etherscanAddressUrl(
  address: string,
  chainId: SupportedChainId = ACTIVE_CHAIN_ID,
): string {
  return `${NETWORKS[chainId].explorerUrl}/address/${address}`
}

export interface GameMeta {
  key: GameKey
  title: string
  shortTitle: string
  category: 'house' | 'pvp'
  tagline: string
  fheSecret: string
  fheType: 'euint64' | 'euint32' | 'euint16' | 'euint8' | 'ebool'
  payoutBadge: string
  minStake: number
  maxStake: number
  accent: string
}

export const GAMES_META: readonly GameMeta[] = [
  {
    key: 'blackjack',
    title: '21 Noir Blackjack',
    shortTitle: 'Blackjack',
    category: 'house',
    tagline: 'Dealer hole card stays encrypted under FHE until you stand or bust.',
    fheSecret: 'Encrypted Dealer Hole Card (euint8)',
    fheType: 'euint8',
    payoutBadge: '3:2 Natural',
    minStake: 5,
    maxStake: 500,
    accent: '#D4AF37',
  },
  {
    key: 'mines',
    title: 'Vault Grid Mines',
    shortTitle: 'Mines',
    category: 'house',
    tagline: 'A 5×5 encrypted minefield sealed on-chain; each tile checks FHE bitmasks.',
    fheSecret: '5×5 Encrypted Mine Bitmask (euint32)',
    fheType: 'euint32',
    payoutBadge: 'Up to 24×',
    minStake: 5,
    maxStake: 500,
    accent: '#34D399',
  },
  {
    key: 'crash',
    title: 'Sealed-Eject Crash',
    shortTitle: 'Crash',
    category: 'house',
    tagline: 'Submit your encrypted target multiplier before the curve ignites.',
    fheSecret: 'Sealed Crash Target & Multiplier (euint16)',
    fheType: 'euint16',
    payoutBadge: 'Up to 100×',
    minStake: 5,
    maxStake: 500,
    accent: '#F59E0B',
  },
  {
    key: 'dice',
    title: 'Confidential Dice',
    shortTitle: 'Dice',
    category: 'house',
    tagline: 'Encrypted roll-under / roll-over settled homomorphically in one tx.',
    fheSecret: 'Encrypted Target & Random Roll (euint8)',
    fheType: 'euint8',
    payoutBadge: 'Up to 49×',
    minStake: 5,
    maxStake: 500,
    accent: '#60A5FA',
  },
  {
    key: 'roulette',
    title: 'Confidential Roulette',
    shortTitle: 'Roulette',
    category: 'house',
    tagline: 'European single-zero wheel with encrypted pocket selection and spin.',
    fheSecret: 'Encrypted Winning Pocket (euint8)',
    fheType: 'euint8',
    payoutBadge: '35:1 Straight',
    minStake: 5,
    maxStake: 500,
    accent: '#F87171',
  },
  {
    key: 'coinflip',
    title: 'Encrypted Coinflip',
    shortTitle: 'Coinflip',
    category: 'house',
    tagline: 'Pick Heads or Tails under FHE; an encrypted on-chain coin settles in one tx.',
    fheSecret: 'Encrypted Coin Toss & Pick (ebool)',
    fheType: 'ebool',
    payoutBadge: '1.96× Flip',
    minStake: 5,
    maxStake: 500,
    accent: '#FBBF24',
  },
  {
    key: 'baccarat',
    title: 'Monte Carlo Baccarat',
    shortTitle: 'Baccarat',
    category: 'house',
    tagline: 'Punto Banco dealt & scored homomorphically, including third-card draws.',
    fheSecret: 'Encrypted Player & Banker Hands (euint8)',
    fheType: 'euint8',
    payoutBadge: '2× · 9× Tie',
    minStake: 5,
    maxStake: 500,
    accent: '#2DD4BF',
  },
  {
    key: 'slots',
    title: 'Vault 777 Slots',
    shortTitle: 'Slots',
    category: 'house',
    tagline: 'Three encrypted reels spin on-chain with homomorphic paytable settlement.',
    fheSecret: '3 Encrypted Reels (euint8[3])',
    fheType: 'euint8',
    payoutBadge: 'Up to 50×',
    minStake: 5,
    maxStake: 500,
    accent: '#E879F9',
  },
  {
    key: 'three-card-poker',
    title: '3-Card Noir Poker',
    shortTitle: '3-Card Poker',
    category: 'house',
    tagline: 'Peek your 3 private cards via EIP-712; fold and your hand stays secret forever.',
    fheSecret: 'Private 3-Card Hand vs Sealed Dealer (euint8)',
    fheType: 'euint8',
    payoutBadge: '1:1 Ante & Play',
    minStake: 5,
    maxStake: 500,
    accent: '#38BDF8',
  },
  {
    key: 'plinko',
    title: 'Art Deco Plinko',
    shortTitle: 'Plinko',
    category: 'house',
    tagline: '8-row encrypted peg path settles homomorphically into Low, Medium, or High risk slots.',
    fheSecret: '8-Bit Encrypted Bounce Path (euint8)',
    fheType: 'euint8',
    payoutBadge: 'Up to 29×',
    minStake: 5,
    maxStake: 500,
    accent: '#F59E0B',
  },
  {
    key: 'hilo',
    title: 'Cipher Hi-Lo',
    shortTitle: 'Hi-Lo',
    category: 'house',
    tagline: 'Call Higher or Lower against a gold-sealed FHE deck; build your streak or cash out anytime.',
    fheSecret: 'Encrypted Next Card & Streak (euint8)',
    fheType: 'euint8',
    payoutBadge: 'Up to 18×',
    minStake: 5,
    maxStake: 500,
    accent: '#34D399',
  },
  {
    key: 'keno',
    title: 'Vault 25 Keno',
    shortTitle: 'Keno',
    category: 'house',
    tagline: 'Seal 1–5 lucky tiles in a 25-bit FHE mask and match against 5 encrypted draws.',
    fheSecret: '25-Tile Encrypted Pick & Draw Masks (euint32)',
    fheType: 'euint32',
    payoutBadge: 'Up to 50×',
    minStake: 5,
    maxStake: 500,
    accent: '#EAB308',
  },
  {
    key: 'liars-dice',
    title: "Liar's Dice",
    shortTitle: "Liar's Dice",
    category: 'pvp',
    tagline: 'Your 5 dice stay private under your cup; call Liar to trigger KMS reveal.',
    fheSecret: 'Private 5-Dice Cup (euint8[5])',
    fheType: 'euint8',
    payoutBadge: '2× Pot · PvP / Bot',
    minStake: 10,
    maxStake: 500,
    accent: '#A78BFA',
  },
  {
    key: 'holdem',
    title: "Heads-Up Hold'em",
    shortTitle: "Hold'em",
    category: 'pvp',
    tagline: 'Two private hole cards per seat, decrypted solely by their owner until showdown.',
    fheSecret: 'Private Hole Cards (euint8[2])',
    fheType: 'euint8',
    payoutBadge: 'No-Limit · PvP / Bot',
    minStake: 10,
    maxStake: 500,
    accent: '#F43F5E',
  },
] as const

export const HOUSE_GAMES = GAMES_META.filter((g) => g.category === 'house')
export const PVP_GAMES = GAMES_META.filter((g) => g.category === 'pvp')

export function getGameMeta(key: GameKey): GameMeta {
  const found = GAMES_META.find((g) => g.key === key)
  if (!found) throw new Error(`Unknown game key: ${key}`)
  return found
}

// ============================================================================
// Minimal Typed Contract ABIs (keeps full Hardhat artifacts out of initial JS)
// ============================================================================

export const UNDERLYING_ERC20_ABI = [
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
] as const satisfies Abi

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
    name: 'claimFaucet',
    stateMutability: 'nonpayable',
    inputs: [],
    outputs: [{ name: 'transferred', type: 'bytes32' }],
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
] as const satisfies Abi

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
] as const satisfies Abi
