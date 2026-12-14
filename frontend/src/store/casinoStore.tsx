import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  formatEther,
  parseEther,
  type Address,
  type EIP1193Provider,
  type Hex,
} from 'viem';
import { sepolia } from 'viem/chains';
import { GAMES_BY_ID, getGameById, type GameId } from '@/data/games';
import {
  getSfxVolume,
  playSound,
  setSfxVolume as applyAudioSfxVolume,
  type SoundEffect,
} from '@/lib/audio';
import {
  GAME_ABI_MAP,
  LIVE_ADDRESSES,
  SEPOLIA_CHAIN_ID,
  SEPOLIA_RPC_URL,
  ZERO_HANDLE,
  approveVaultOperatorLive,
  clearSdkCache,
  clearStoredSessionKey,
  createEphemeralSessionKey,
  createFreshPrivateKey,
  createInjectedSigner,
  createLocalSigner,
  deleteStoredInbuiltWallet,
  downloadWalletBackupFile,
  encryptBatchLive,
  fetchGasSponsorStatus,
  fheTelemetry,
  fromCusdtUnits,
  getSepoliaPublicClient,
  markStoredWalletBackedUp,
  mintAndWrapCusdtLive,
  normalizePrivateKey,
  pollPublicDecryptLive,
  readEthBalance,
  readOnChainSnapshot,
  readStoredInbuiltWallet,
  readStoredSessionKey,
  registerSessionKeyLive,
  requestGasSponsorship,
  revokeSessionKeyLive,
  saveInbuiltWallet,
  sweepSessionEthLive,
  unlockStoredInbuiltWallet,
  unwrapCusdtLive,
  userDecryptBatchLive,
  userDecryptLive,
  waitForClientGasBalance,
  wrapExistingUsdtLive,
  writeContractAndWaitReliable,
  type FheInputSpec,
  type PublicDecryptOutput,
  type SignerBundle,
  type SponsorGasStatus,
  type StoredInbuiltWallet,
} from '@/lib/fhe';

export type WalletMode = 'session' | 'direct';
export type WalletKind = 'inbuilt' | 'external';
export type NetworkMode = 'practice' | 'sepolia';
export type WagerOutcome = 'win' | 'loss' | 'push';
export type XRayStatus = 'encrypted' | 'decrypting' | 'verified';
export type WalletDrawerTab = 'deposit' | 'unshield' | 'wallet';
export type InfoPageId = 'about' | 'fairness' | 'help' | 'my-bets' | 'terms';
export type XRaySourceId = GameId | 'vault';

export interface ConnectedWalletMeta {
  id: string;
  name: string;
  rdns?: string;
  iconDataUrl?: string;
  detected?: boolean;
  kind?: WalletKind;
}

export interface ConnectWalletResult {
  ok: boolean;
  error?: string;
}

export interface OnboardProgress {
  step: number;
  total: number;
  label: string;
  detail?: string;
  done?: boolean;
  warning?: string;
}

export interface TapeEntry {
  id: string;
  gameId: GameId;
  gameName: string;
  player: string;
  wager: number;
  multiplier: number;
  payout: number;
  profit: number;
  outcome: WagerOutcome;
  fheType: string;
  handle: string;
  txHash: string;
  network: NetworkMode;
  timestamp: number;
}

export interface XRayEntry {
  id: string;
  roundId: string;
  gameId: XRaySourceId;
  gameName: string;
  fheType: string;
  secretLabel: string;
  handle: string;
  decryptedValue: string | null;
  proofSignature: string | null;
  status: XRayStatus;
  network: NetworkMode;
  timestamp: number;
  txHash?: string;
}

export interface WagerReceipt {
  roundId: string;
  gameId: GameId;
  wager: number;
  fheType: string;
  secretLabel: string;
  handle: string;
  txHash: string;
  timestamp: number;
}

export interface SettleHandleDetail {
  handle?: string;
  roundId?: string;
  fheType?: string;
  secretLabel?: string;
  decryptedValue: string;
  txHash?: string;
  proofSignature?: string;
}

export type SettleHandlesArg =
  | string
  | string[]
  | SettleHandleDetail
  | SettleHandleDetail[];

const VALID_INFO_PAGES: ReadonlySet<string> = new Set<InfoPageId>([
  'about',
  'fairness',
  'help',
  'my-bets',
  'terms',
]);

export const SEPOLIA_CONTRACTS = {
  chainId: SEPOLIA_CHAIN_ID,
  deployer: '0xB1c0527d9353FDa9c25df2EbFD78cFb4c2472BB5',
  deployedAt: '2026-12-06T16:14:34.443Z',
  casinoVault: LIVE_ADDRESSES.casinoVault,
  cUSDT: LIVE_ADDRESSES.cUSDT,
  usdtMock: LIVE_ADDRESSES.usdtMock,
  liquidityAmount: '3,000,000 cUSDT',
  liquidityTxHash: '0xe6e582ee0c4aa1342b319bc9ebcb046746f36ad85ab76b68cff0c6b420f8272c',
  vaultBalanceHandle: '0xd5694bd802a15ecb1a8603e560f6157fdb59722922ff0000000000aa36a70500',
  zamaPortalUrl: 'https://portfolio.zama.ai',
  etherscanBaseUrl: 'https://sepolia.etherscan.io',
  githubRepoUrl: 'https://github.com/AshThunder/httpz-casino',
  games: LIVE_ADDRESSES.games,
} as const;

const HEX_CHARS = '0123456789abcdef';
const SESSION_SEED_GAS_ETH = 0.015;
const SESSION_TTL_SEC = 6 * 3600;
const AUTO_GAS_MIN_ETH = 0.004;
const PREFS_STORAGE_KEY = 'httpz_casino_v2_prefs';
const INBUILT_LOCKED_STORAGE_KEY = 'httpz_casino_v2_inbuilt_locked';
const MY_BETS_STORAGE_KEY = 'httpz_casino_v2_my_bets';
const XRAY_FEED_STORAGE_KEY = 'httpz_casino_v2_xray_feed';
const MAX_STORED_BETS = 200;
const MAX_STORED_XRAY = 150;

function setInbuiltLockedFlag(locked: boolean) {
  if (typeof window === 'undefined') return;
  try {
    if (locked) {
      window.localStorage.setItem(INBUILT_LOCKED_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(INBUILT_LOCKED_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

function isInbuiltExplicitlyLocked(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(INBUILT_LOCKED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function generateCipherHandle(bytes = 32): string {
  let out = '0x';
  for (let i = 0; i < bytes * 2; i += 1) {
    out += HEX_CHARS[Math.floor(Math.random() * 16)];
  }
  return out;
}

export function truncateHex(hex: string, lead = 8, tail = 6): string {
  if (!hex || hex.length <= lead + tail + 3) return hex;
  return `${hex.slice(0, lead)}...${hex.slice(-tail)}`;
}

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatErrorMessage(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (typeof err === 'string') return err;
  const anyErr = err as { shortMessage?: string; message?: string; code?: number };
  if (anyErr.code === 4001) return 'Request was rejected in your wallet.';
  const raw = anyErr.shortMessage || anyErr.message || fallback;
  if (raw.toLowerCase().includes('user rejected') || raw.toLowerCase().includes('denied')) {
    return 'Request was rejected in your wallet.';
  }
  return raw.length > 220 ? `${raw.slice(0, 217)}...` : raw;
}

function createInitialTape(): TapeEntry[] {
  const now = Date.now();
  return [
    {
      id: 'seed-tape-1',
      gameId: 'blackjack',
      gameName: 'Blackjack',
      player: '0x8b4a...91e2',
      wager: 120,
      multiplier: 2.5,
      payout: 300,
      profit: 180,
      outcome: 'win',
      fheType: 'euint8',
      handle: '0x94c2f7e8104a3d5b8e1102a77c9f4b3e62a018d44f9c2e81b6a77e3c55109d4a',
      txHash: '0xe3dbfffc2204949bbddee50b42fc342821c20ca89ead247fc0f8a9337a1c6d82',
      network: 'sepolia',
      timestamp: now - 14_000,
    },
    {
      id: 'seed-tape-2',
      gameId: 'mines',
      gameName: 'Mines',
      player: '0x31f9...c408',
      wager: 50,
      multiplier: 3.42,
      payout: 171,
      profit: 121,
      outcome: 'win',
      fheType: 'euint32',
      handle: '0x41a8d92c03e7b65f910c3e8a7d22b1448e5f9c0a11b2c3d4e5f60718293a4b5c',
      txHash: '0xc318bc19a0fb94193b914598f580a84bbcdece42c3c2d9a9fdfb10cd0c29db25',
      network: 'sepolia',
      timestamp: now - 39_000,
    },
    {
      id: 'seed-tape-3',
      gameId: 'crash',
      gameName: 'Crash',
      player: '0xa72e...55b1',
      wager: 200,
      multiplier: 1.85,
      payout: 370,
      profit: 170,
      outcome: 'win',
      fheType: 'euint16',
      handle: '0x7e551a0c92b48d6f33a1e0c4b7d9f2081a3c5e7b9d0f2468ace13579bdf02468',
      txHash: '0x99a2d0f14f9a83e2028526d17fda9a217f1c2ee96cfedce084f6d7af295afc35',
      network: 'sepolia',
      timestamp: now - 68_000,
    },
    {
      id: 'seed-tape-4',
      gameId: 'roulette',
      gameName: 'Roulette',
      player: '0x54d0...18fa',
      wager: 40,
      multiplier: 0,
      payout: 0,
      profit: -40,
      outcome: 'loss',
      fheType: 'euint8',
      handle: '0x2b89f4e1c7a6309d551e8c40a2b7d9e3f10482a6c8e0b2d4f6081a2c3e4f5061',
      txHash: '0x4c0aacbbd887d90dc84878c15aa694780eb2f391d55b79e18b21b3da9ab570c2',
      network: 'sepolia',
      timestamp: now - 115_000,
    },
    {
      id: 'seed-tape-5',
      gameId: 'plinko',
      gameName: 'Plinko',
      player: '0xc901...7d33',
      wager: 25,
      multiplier: 4.0,
      payout: 100,
      profit: 75,
      outcome: 'win',
      fheType: 'euint16',
      handle: '0x6d14a9f0c83b2e7541d0f9a8c7b6e5d4a3f2e1d0c9b8a7f6e5d4c3b2a1908f7e',
      txHash: '0x2cd3d273304947db2ca1fa4f8e2f29b5fa8b043ca9b7929d08a84ff9034e37f6',
      network: 'sepolia',
      timestamp: now - 172_000,
    },
    {
      id: 'seed-tape-6',
      gameId: 'baccarat',
      gameName: 'Baccarat',
      player: '0x19e3...a02f',
      wager: 250,
      multiplier: 2.0,
      payout: 500,
      profit: 250,
      outcome: 'win',
      fheType: 'euint8[6]',
      handle: '0x88f3d2c1b0a9e8d7c6b5a4938271605f4e3d2c1b0a9f8e7d6c5b4a39281706f5',
      txHash: '0x232359d1be79a624905e712368356fed687408587c05b22e8a596b043cb4eb11',
      network: 'sepolia',
      timestamp: now - 234_000,
    },
    {
      id: 'seed-tape-7',
      gameId: 'keno',
      gameName: 'Keno',
      player: '0x62ab...e491',
      wager: 30,
      multiplier: 4.5,
      payout: 135,
      profit: 105,
      outcome: 'win',
      fheType: 'euint32',
      handle: '0x3a7c9e1b5d8f0246813579acef0123456789abcdef0123456789abcdef102938',
      txHash: '0x55772aa45492c0911c8c085b8a690682d231c0446aec80f4f24bf232f39859eb',
      network: 'sepolia',
      timestamp: now - 310_000,
    },
    {
      id: 'seed-tape-8',
      gameId: 'holdem',
      gameName: "Texas Hold'em",
      player: '0xdf08...6bc4',
      wager: 150,
      multiplier: 2.0,
      payout: 300,
      profit: 150,
      outcome: 'win',
      fheType: 'euint8[2]',
      handle: '0xf0e1d2c3b4a5968778695a4b3c2d1e0f112233445566778899aabbccddeeff00',
      txHash: '0x0fced2a315d784383aaffb1129b57871bba67c28d480cb0bdca92897fa89d49c',
      network: 'sepolia',
      timestamp: now - 402_000,
    },
  ];
}

function createInitialXRay(): XRayEntry[] {
  const now = Date.now();
  return [
    {
      id: 'seed-xray-1',
      roundId: 'rnd-8401',
      gameId: 'blackjack',
      gameName: 'Blackjack',
      fheType: 'euint8',
      secretLabel: 'Dealer Hole Card',
      handle: '0x94c2f7e8104a3d5b8e1102a77c9f4b3e62a018d44f9c2e81b6a77e3c55109d4a',
      decryptedValue: 'K♠ (Total 18 vs Player 21)',
      proofSignature: '0x71e4b8...9a02f1',
      status: 'verified',
      network: 'sepolia',
      timestamp: now - 14_000,
    },
    {
      id: 'seed-xray-2',
      roundId: 'rnd-8400',
      gameId: 'mines',
      gameName: 'Mines',
      fheType: 'euint32',
      secretLabel: 'Minefield Bitmask (3 Mines)',
      handle: '0x41a8d92c03e7b65f910c3e8a7d22b1448e5f9c0a11b2c3d4e5f60718293a4b5c',
      decryptedValue: 'Mines at [4, 13, 22] | 7 Safe Cleared',
      proofSignature: '0x3c91d4...b24e88',
      status: 'verified',
      network: 'sepolia',
      timestamp: now - 39_000,
    },
    {
      id: 'seed-xray-3',
      roundId: 'rnd-8399',
      gameId: 'plinko',
      gameName: 'Plinko',
      fheType: 'euint16',
      secretLabel: 'Pin Deflection Path',
      handle: '0x6d14a9f0c83b2e7541d0f9a8c7b6e5d4a3f2e1d0c9b8a7f6e5d4c3b2a1908f7e',
      decryptedValue: 'path=0b11111110 | Bucket 8/9 (4.00x)',
      proofSignature: '0x59a2c0...e1174d',
      status: 'verified',
      network: 'sepolia',
      timestamp: now - 172_000,
    },
    {
      id: 'seed-xray-4',
      roundId: 'rnd-8398',
      gameId: 'baccarat',
      gameName: 'Baccarat',
      fheType: 'euint8[6]',
      secretLabel: 'Shoe Deal Tableau',
      handle: '0x88f3d2c1b0a9e8d7c6b5a4938271605f4e3d2c1b0a9f8e7d6c5b4a39281706f5',
      decryptedValue: 'Player [9♣, K♠] = 9 vs Banker [6♥, Q♣] = 6',
      proofSignature: '0xa8d109...4f72c3',
      status: 'verified',
      network: 'sepolia',
      timestamp: now - 234_000,
    },
  ];
}

interface ParsedHashRoute {
  gameId: GameId | null;
  page: InfoPageId | null;
  helpFocusGameId: GameId | null;
}

function readRouteFromHash(): ParsedHashRoute {
  if (typeof window === 'undefined') {
    return { gameId: null, page: null, helpFocusGameId: null };
  }
  const raw = window.location.hash.replace(/^#\/?/, '').trim();
  if (!raw || raw === 'lobby') {
    return { gameId: null, page: null, helpFocusGameId: null };
  }
  const [head, sub] = raw.split('/');
  if (head === 'game' && sub) {
    const aliased = getGameById(sub);
    return { gameId: aliased ? aliased.id : null, page: null, helpFocusGameId: null };
  }
  if (VALID_INFO_PAGES.has(head)) {
    const focus = head === 'help' && sub ? getGameById(sub)?.id ?? null : null;
    return { gameId: null, page: head as InfoPageId, helpFocusGameId: focus };
  }
  const game = getGameById(head);
  return { gameId: game ? game.id : null, page: null, helpFocusGameId: null };
}

function loadInitialTape(): TapeEntry[] {
  const seeds = createInitialTape();
  if (typeof window === 'undefined') return seeds;
  try {
    const raw = window.localStorage.getItem(MY_BETS_STORAGE_KEY);
    if (!raw) return seeds;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return seeds;
    const seen = new Set<string>();
    const saved: TapeEntry[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.gameId === 'string' &&
        typeof item.gameName === 'string' &&
        typeof item.wager === 'number' &&
        typeof item.timestamp === 'number' &&
        item.player === 'You' &&
        !seen.has(item.id)
      ) {
        seen.add(item.id);
        saved.push(item as TapeEntry);
      }
    }
    if (saved.length === 0) return seeds;
    return [...saved.slice(0, MAX_STORED_BETS), ...seeds.filter((s) => !seen.has(s.id))];
  } catch {
    return seeds;
  }
}

function loadInitialXRay(): XRayEntry[] {
  const seeds = createInitialXRay();
  if (typeof window === 'undefined') return seeds;
  try {
    const raw = window.localStorage.getItem(XRAY_FEED_STORAGE_KEY);
    if (!raw) return seeds;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return seeds;
    const seen = new Set<string>();
    const saved: XRayEntry[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.gameId === 'string' &&
        typeof item.handle === 'string' &&
        typeof item.timestamp === 'number' &&
        !item.id.startsWith('seed-') &&
        !seen.has(item.id)
      ) {
        seen.add(item.id);
        saved.push(item as XRayEntry);
      }
    }
    if (saved.length === 0) return seeds;
    return [...saved.slice(0, MAX_STORED_XRAY), ...seeds.filter((s) => !seen.has(s.id))];
  } catch {
    return seeds;
  }
}

interface StoredPrefs {
  sfxVolume?: number;
  reducedMotionPref?: boolean;
  hideBalanceOnLoad?: boolean;
  hotkeysEnabled?: boolean;
  lossLimit?: number | null;
}

function readStoredPrefs(): StoredPrefs {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as StoredPrefs;
  } catch {
    return {};
  }
}

export interface CasinoStoreValue {
  // Financial & account state
  balance: number;
  practiceBalance: number;
  sepoliaBalance: number;
  cusdtBalanceHandle: Hex;
  unshieldedUsdt: number;
  ethBalance: number;
  sessionEthBalance: number;
  balanceHidden: boolean;
  balanceDecrypted: boolean;
  balanceDecrypting: boolean;
  balanceLastSyncedAt: number | null;
  walletConnected: boolean;
  walletKind: WalletKind | null;
  isLiveSepolia: boolean;
  connectedWallet: ConnectedWalletMeta | null;
  walletAddress: Address | null;
  activeChainId: number;
  wrongNetwork: boolean;
  switchingNetwork: boolean;
  operatorApproved: boolean;
  operatorApproving: boolean;
  walletMode: WalletMode;
  networkMode: NetworkMode;
  sessionActive: boolean;
  sessionAuthorizing: boolean;
  sessionAddress: string;
  sessionExpiresAt: number | null;

  // Inbuilt self-custodial wallet state
  storedInbuiltWallet: StoredInbuiltWallet | null;
  inbuiltPrivateKey: Hex | null;
  inbuiltBackedUp: boolean;
  inbuiltEncrypted: boolean;

  // Gas Sponsor & Live TX status
  sponsorStatus: SponsorGasStatus | null;
  sponsoringGas: boolean;
  liveBusyLabel: string | null;
  lastWalletError: string | null;
  clearWalletError: () => void;

  // Audio & preferences
  soundOn: boolean;
  sfxVolume: number;
  reducedMotionPref: boolean;
  hideBalanceOnLoad: boolean;
  hotkeysEnabled: boolean;
  lossLimit: number | null;
  sessionNetPnl: number;
  lossLimitExceeded: boolean;
  lossLimitAlertDismissed: boolean;

  // Navigation & personalization
  activeGameId: GameId | null;
  activePage: InfoPageId | null;
  helpFocusGameId: GameId | null;
  favorites: GameId[];
  recentGames: GameId[];

  // Live feeds
  liveTape: TapeEntry[];
  xrayFeed: XRayEntry[];

  // Shell overlay state
  sidebarCollapsed: boolean;
  mobileNavOpen: boolean;
  connectModalOpen: boolean;
  connectModalReason: string | null;
  walletDrawerOpen: boolean;
  walletDrawerTab: WalletDrawerTab;
  xrayDrawerOpen: boolean;
  xrayFilterGameId: XRaySourceId | 'all';
  commandSearchOpen: boolean;
  preferencesOpen: boolean;

  // Core game wagering ledger actions
  placeWager: (
    gameId: GameId,
    amount: number,
    fheType: string,
    secretLabel: string,
    options?: { handle?: string; txHash?: string; skipBalanceCheck?: boolean },
  ) => WagerReceipt | null;
  settleWager: (
    gameId: GameId,
    wager: number,
    payout: number,
    outcome: WagerOutcome,
    handles?: SettleHandlesArg,
    options?: { txHash?: string; skipBalanceCredit?: boolean },
  ) => void;

  // Live Sepolia FHEVM primitives (used by all 14 games when isLiveSepolia === true)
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
  refreshLiveAccount: (options?: { decryptBalance?: boolean }) => Promise<void>;

  // Inbuilt self-custodial wallet actions
  createInbuiltWallet: (options?: {
    passphrase?: string;
    autoOnboard?: boolean;
    onProgress?: (progress: OnboardProgress) => void;
  }) => Promise<ConnectWalletResult>;
  importInbuiltWallet: (
    rawPrivateKey: string,
    options?: { passphrase?: string; requestGas?: boolean },
  ) => Promise<ConnectWalletResult>;
  unlockInbuiltWallet: (passphrase?: string) => Promise<ConnectWalletResult>;
  lockInbuiltWallet: () => void;
  updateInbuiltPassphrase: (passphrase: string) => Promise<boolean>;
  markInbuiltBackedUp: () => void;
  downloadInbuiltBackup: () => void;
  burnInbuiltWallet: () => void;

  // External wallet & gas sponsorship actions
  connectWallet: (
    providerMeta: ConnectedWalletMeta,
    eip1193Provider?: EIP1193Provider | null,
  ) => Promise<ConnectWalletResult>;
  disconnectWallet: () => void;
  switchToSepolia: () => Promise<void>;
  requestGasTopUp: (target?: 'owner' | 'session') => Promise<{ ok: boolean; message: string }>;
  refreshSponsorStatus: () => Promise<void>;

  // Vault & session actions
  approveOperator: () => Promise<boolean>;
  revealEncryptedBalance: () => Promise<boolean>;
  resyncEncryptedBalance: () => Promise<boolean>;
  sealEncryptedBalance: () => void;
  depositFaucet: (amount?: number) => Promise<boolean>;
  wrapPublicUsdt: (amount: number) => Promise<boolean>;
  unshieldFunds: (amount: number) => Promise<boolean>;
  resetPracticeBalance: () => void;
  toggleBalanceHidden: () => void;
  setWalletMode: (mode: WalletMode) => void;
  setNetworkMode: (mode: NetworkMode) => void;
  activateSession: () => Promise<boolean>;
  topUpSessionGas: (amountEth?: number) => Promise<boolean>;
  revokeAndSweepSession: () => Promise<number>;
  revokeSession: () => void;

  // Audio & preference actions
  toggleSound: () => void;
  setSfxVolume: (volume: number) => void;
  setReducedMotionPref: (enabled: boolean) => void;
  setHideBalanceOnLoad: (enabled: boolean) => void;
  setHotkeysEnabled: (enabled: boolean) => void;
  setLossLimit: (limit: number | null) => void;
  dismissLossLimitAlert: () => void;
  playSfx: (effect: SoundEffect) => void;

  // Navigation & overlays
  openGame: (gameId: GameId) => void;
  openPage: (page: InfoPageId, focusGameId?: GameId | null) => void;
  openLobby: () => void;
  toggleFavorite: (gameId: GameId) => void;
  isFavorite: (gameId: GameId) => boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  openMobileNav: () => void;
  closeMobileNav: () => void;
  toggleMobileNav: () => void;
  openConnectModal: (reason?: string | null) => void;
  closeConnectModal: () => void;
  openWalletDrawer: (tab?: WalletDrawerTab) => void;
  closeWalletDrawer: () => void;
  setWalletDrawerTab: (tab: WalletDrawerTab) => void;
  openXrayDrawer: (gameId?: XRaySourceId | 'all') => void;
  closeXrayDrawer: () => void;
  setXrayFilterGameId: (filter: XRaySourceId | 'all') => void;
  openCommandSearch: () => void;
  closeCommandSearch: () => void;
  openPreferences: () => void;
  closePreferences: () => void;

  // Formatting
  formatCUSDT: (amount: number, options?: { hideable?: boolean; showSign?: boolean }) => string;
}

const CasinoStoreContext = createContext<CasinoStoreValue | null>(null);

export function CasinoProvider({ children }: { children: ReactNode }) {
  const initialPrefs = useMemo(readStoredPrefs, []);
  const initialRoute = useMemo(readRouteFromHash, []);

  // Financial balances
  const [practiceBalance, setPracticeBalance] = useState<number>(1000.0);
  const [sepoliaBalance, setSepoliaBalance] = useState<number>(0.0);
  const [cusdtBalanceHandle, setCusdtBalanceHandle] = useState<Hex>(ZERO_HANDLE);
  const [unshieldedUsdt, setUnshieldedUsdt] = useState<number>(0.0);
  const [ethBalance, setEthBalance] = useState<number>(0.0);
  const [sessionEthBalance, setSessionEthBalance] = useState<number>(0.0);

  // Privacy & balance decrypt state
  const [balanceHidden, setBalanceHidden] = useState<boolean>(() =>
    Boolean(initialPrefs.hideBalanceOnLoad),
  );
  const [balanceDecrypted, setBalanceDecrypted] = useState<boolean>(false);
  const [balanceDecrypting, setBalanceDecrypting] = useState<boolean>(false);
  const [balanceLastSyncedAt, setBalanceLastSyncedAt] = useState<number | null>(null);

  // Connection & network state
  const [walletConnected, setWalletConnected] = useState<boolean>(false);
  const [walletKind, setWalletKind] = useState<WalletKind | null>(null);
  const [connectedWallet, setConnectedWallet] = useState<ConnectedWalletMeta | null>(null);
  const [walletAddress, setWalletAddress] = useState<Address | null>(null);
  const [activeChainId, setActiveChainId] = useState<number>(SEPOLIA_CHAIN_ID);
  const [wrongNetwork, setWrongNetwork] = useState<boolean>(false);
  const [switchingNetwork, setSwitchingNetwork] = useState<boolean>(false);
  const [operatorApproved, setOperatorApproved] = useState<boolean>(false);
  const [operatorApproving, setOperatorApproving] = useState<boolean>(false);

  const [walletMode, setWalletModeState] = useState<WalletMode>('direct');
  const [networkMode, setNetworkModeState] = useState<NetworkMode>('practice');
  const [sessionActive, setSessionActive] = useState<boolean>(false);
  const [sessionAuthorizing, setSessionAuthorizing] = useState<boolean>(false);
  const [sessionAddress, setSessionAddress] = useState<string>('');
  const [sessionExpiresAt, setSessionExpiresAt] = useState<number | null>(null);

  // Inbuilt local wallet state
  const [storedInbuiltWallet, setStoredInbuiltWallet] = useState<StoredInbuiltWallet | null>(() =>
    readStoredInbuiltWallet(),
  );
  const [inbuiltPrivateKey, setInbuiltPrivateKey] = useState<Hex | null>(null);

  // Gas Sponsor & Live TX status
  const [sponsorStatus, setSponsorStatus] = useState<SponsorGasStatus | null>(null);
  const [sponsoringGas, setSponsoringGas] = useState<boolean>(false);
  const [liveBusyLabel, setLiveBusyLabel] = useState<string | null>(null);
  const [lastWalletError, setLastWalletError] = useState<string | null>(null);

  // Live viem signer refs (never serialized to React state)
  const injectedProviderRef = useRef<EIP1193Provider | null>(null);
  const ownerSignerRef = useRef<SignerBundle | null>(null);
  const sessionSignerRef = useRef<SignerBundle | null>(null);

  // Audio & prefs
  const [soundOn, setSoundOn] = useState<boolean>(true);
  const [sfxVolume, setSfxVolumeState] = useState<number>(() => {
    const v =
      typeof initialPrefs.sfxVolume === 'number' ? initialPrefs.sfxVolume : getSfxVolume();
    applyAudioSfxVolume(v);
    return v;
  });
  const [reducedMotionPref, setReducedMotionPrefState] = useState<boolean>(() =>
    Boolean(initialPrefs.reducedMotionPref),
  );
  const [hideBalanceOnLoad, setHideBalanceOnLoadState] = useState<boolean>(() =>
    Boolean(initialPrefs.hideBalanceOnLoad),
  );
  const [hotkeysEnabled, setHotkeysEnabledState] = useState<boolean>(() =>
    initialPrefs.hotkeysEnabled === undefined ? true : Boolean(initialPrefs.hotkeysEnabled),
  );
  const [lossLimit, setLossLimitState] = useState<number | null>(() =>
    typeof initialPrefs.lossLimit === 'number' && initialPrefs.lossLimit > 0
      ? initialPrefs.lossLimit
      : null,
  );
  const [lossLimitAlertDismissed, setLossLimitAlertDismissed] = useState<boolean>(false);

  // Navigation
  const [activeGameId, setActiveGameId] = useState<GameId | null>(initialRoute.gameId);
  const [activePage, setActivePage] = useState<InfoPageId | null>(initialRoute.page);
  const [helpFocusGameId, setHelpFocusGameId] = useState<GameId | null>(
    initialRoute.helpFocusGameId,
  );
  const [favorites, setFavorites] = useState<GameId[]>(['blackjack', 'mines', 'crash']);
  const [recentGames, setRecentGames] = useState<GameId[]>([
    'mines',
    'blackjack',
    'plinko',
    'roulette',
  ]);
  const [liveTape, setLiveTape] = useState<TapeEntry[]>(loadInitialTape);
  const [xrayFeed, setXrayFeed] = useState<XRayEntry[]>(loadInitialXRay);

  // Shell overlays
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const [connectModalOpen, setConnectModalOpen] = useState<boolean>(false);
  const [connectModalReason, setConnectModalReason] = useState<string | null>(null);
  const [walletDrawerOpen, setWalletDrawerOpen] = useState<boolean>(false);
  const [walletDrawerTab, setWalletDrawerTab] = useState<WalletDrawerTab>('deposit');
  const [xrayDrawerOpen, setXrayDrawerOpen] = useState<boolean>(false);
  const [xrayFilterGameId, setXrayFilterGameId] = useState<XRaySourceId | 'all'>('all');
  const [commandSearchOpen, setCommandSearchOpen] = useState<boolean>(false);
  const [preferencesOpen, setPreferencesOpen] = useState<boolean>(false);

  const isLiveSepolia = walletConnected && networkMode === 'sepolia' && !wrongNetwork;
  const balance = networkMode === 'sepolia' && walletConnected ? sepoliaBalance : practiceBalance;
  const inbuiltBackedUp = Boolean(storedInbuiltWallet?.backedUp);
  const inbuiltEncrypted = Boolean(storedInbuiltWallet?.encrypted);

  const clearWalletError = useCallback(() => setLastWalletError(null), []);

  const refreshSponsorStatus = useCallback(async () => {
    const status = await fetchGasSponsorStatus();
    setSponsorStatus(status);
  }, []);

  // Fetch public gas sponsor status once on mount
  useEffect(() => {
    void refreshSponsorStatus();
  }, [refreshSponsorStatus]);

  // Hash routing sync
  useEffect(() => {
    const syncRoute = () => {
      const parsed = readRouteFromHash();
      setActiveGameId(parsed.gameId);
      setActivePage(parsed.page);
      setHelpFocusGameId(parsed.helpFocusGameId);
    };
    window.addEventListener('hashchange', syncRoute);
    window.addEventListener('popstate', syncRoute);
    return () => {
      window.removeEventListener('hashchange', syncRoute);
      window.removeEventListener('popstate', syncRoute);
    };
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      if (reducedMotionPref) {
        document.documentElement.setAttribute('data-reduced-motion', 'true');
      } else {
        document.documentElement.removeAttribute('data-reduced-motion');
      }
    }
  }, [reducedMotionPref]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const payload: StoredPrefs = {
        sfxVolume,
        reducedMotionPref,
        hideBalanceOnLoad,
        hotkeysEnabled,
        lossLimit,
      };
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [sfxVolume, reducedMotionPref, hideBalanceOnLoad, hotkeysEnabled, lossLimit]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const personalBets = liveTape
        .filter((entry) => entry.player === 'You')
        .slice(0, MAX_STORED_BETS);
      window.localStorage.setItem(MY_BETS_STORAGE_KEY, JSON.stringify(personalBets));
    } catch {
      // Ignore storage quota errors
    }
  }, [liveTape]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const userEntries = xrayFeed
        .filter((entry) => !entry.id.startsWith('seed-'))
        .slice(0, MAX_STORED_XRAY);
      window.localStorage.setItem(XRAY_FEED_STORAGE_KEY, JSON.stringify(userEntries));
    } catch {
      // Ignore storage quota errors
    }
  }, [xrayFeed]);

  // Listen to external EIP-1193 provider account/chain events while connected
  useEffect(() => {
    const provider = injectedProviderRef.current;
    if (!walletConnected || walletKind !== 'external' || !provider) return;

    const handleAccountsChanged = (accounts: unknown) => {
      const list = Array.isArray(accounts) ? (accounts as string[]) : [];
      if (list.length === 0) {
        injectedProviderRef.current = null;
        ownerSignerRef.current = null;
        sessionSignerRef.current = null;
        setWalletConnected(false);
        setWalletKind(null);
        setConnectedWallet(null);
        setWalletAddress(null);
        setSessionActive(false);
        setSessionAddress('');
        setSessionExpiresAt(null);
        setNetworkModeState('practice');
        return;
      }
      const nextAddr = list[0] as Address;
      setWalletAddress(nextAddr);
      ownerSignerRef.current = createInjectedSigner(provider, nextAddr);
      setBalanceDecrypted(false);
      void readOnChainSnapshot(nextAddr)
        .then((snap) => {
          setEthBalance(snap.ethBalance);
          setUnshieldedUsdt(snap.publicUsdt);
          setCusdtBalanceHandle(snap.cusdtHandle);
          setOperatorApproved(snap.operatorApproved);
        })
        .catch(() => {});
    };

    const handleChainChanged = (hexChainId: unknown) => {
      const parsed =
        typeof hexChainId === 'string'
          ? Number.parseInt(hexChainId, hexChainId.startsWith('0x') ? 16 : 10)
          : Number(hexChainId);
      if (Number.isFinite(parsed)) {
        setActiveChainId(parsed);
        setWrongNetwork(parsed !== SEPOLIA_CHAIN_ID);
      }
    };

    provider.on?.('accountsChanged', handleAccountsChanged);
    provider.on?.('chainChanged', handleChainChanged);
    return () => {
      provider.removeListener?.('accountsChanged', handleAccountsChanged);
      provider.removeListener?.('chainChanged', handleChainChanged);
    };
  }, [walletConnected, walletKind]);

  const appendVaultXray = useCallback(
    (entry: {
      gameName: string;
      fheType: string;
      secretLabel: string;
      handle: string;
      decryptedValue: string;
      network: NetworkMode;
      txHash?: string;
    }) => {
      const timestamp = Date.now();
      setXrayFeed((prev) =>
        [
          {
            id: `xray-vault-${timestamp}-${Math.random().toString(36).slice(2, 6)}`,
            roundId: `vlt-${timestamp.toString(36).slice(-4)}`,
            gameId: 'vault' as XRaySourceId,
            gameName: entry.gameName,
            fheType: entry.fheType,
            secretLabel: entry.secretLabel,
            handle: entry.handle,
            decryptedValue: entry.decryptedValue,
            proofSignature: entry.txHash
              ? truncateHex(entry.txHash, 8, 6)
              : truncateHex(generateCipherHandle(32), 8, 6),
            status: 'verified' as XRayStatus,
            network: entry.network,
            timestamp,
            txHash: entry.txHash,
          },
          ...prev,
        ].slice(0, MAX_STORED_XRAY),
      );
    },
    [],
  );

  // Sync live on-chain ETH, public USDT, cUSDT handle, operator status (and optional EIP-712 balance decrypt)
  const refreshLiveAccount = useCallback(
    async (options?: { decryptBalance?: boolean }) => {
      const owner = ownerSignerRef.current;
      if (!owner) return;

      const snap = await readOnChainSnapshot(owner.address);
      setEthBalance(snap.ethBalance);
      setUnshieldedUsdt(snap.publicUsdt);
      setCusdtBalanceHandle(snap.cusdtHandle);
      setOperatorApproved(snap.operatorApproved);

      if (sessionSignerRef.current) {
        const sEth = await readEthBalance(sessionSignerRef.current.address).catch(() => 0);
        setSessionEthBalance(sEth);
      }

      if (snap.cusdtHandle === ZERO_HANDLE) {
        setSepoliaBalance(0);
        if (options?.decryptBalance || owner.isLocal) {
          setBalanceDecrypted(true);
          setBalanceLastSyncedAt(Date.now());
        }
        return;
      }

      if (options?.decryptBalance) {
        setBalanceDecrypting(true);
        try {
          const clear = await userDecryptLive(owner, snap.cusdtHandle, LIVE_ADDRESSES.cUSDT);
          const units = typeof clear === 'bigint' ? clear : BigInt(String(clear || '0'));
          setSepoliaBalance(fromCusdtUnits(units));
          setBalanceDecrypted(true);
          setBalanceHidden(false);
          setBalanceLastSyncedAt(Date.now());
        } finally {
          setBalanceDecrypting(false);
        }
      }
    },
    [],
  );

  // Silently ensure an active signer has enough sponsored Sepolia ETH before a live tx
  const ensureSponsoredGasFor = useCallback(
    async (
      authSigner: SignerBundle,
      recipient: Address = authSigner.address,
      onStatus?: (msg: string) => void,
    ): Promise<number> => {
      const currentEth = await readEthBalance(recipient);
      if (currentEth >= AUTO_GAS_MIN_ETH) return currentEth;

      // For external wallets signing interactively, don't force an extra signMessage unless requested,
      // except for local inbuilt wallets & session keys where signing is 100% silent & zero-popup!
      if (!authSigner.isLocal) {
        return currentEth;
      }

      onStatus?.('Sponsoring free Sepolia gas...');
      setSponsoringGas(true);
      try {
        const res = await requestGasSponsorship(authSigner, recipient);
        if (res.ok) {
          const nextEth = res.balanceEth
            ? Math.round(Number(res.balanceEth) * 100000) / 100000
            : await readEthBalance(recipient);
          if (recipient.toLowerCase() === ownerSignerRef.current?.address.toLowerCase()) {
            setEthBalance(nextEth);
          } else if (recipient.toLowerCase() === sessionSignerRef.current?.address.toLowerCase()) {
            setSessionEthBalance(nextEth);
          }
          if (res.status === 'sponsored' && res.txHash) {
            onStatus?.('Waiting for Sepolia RPC to index gas drip...');
            await waitForClientGasBalance(recipient, 0.002, res.txHash).catch(() => {});
            appendVaultXray({
              gameName: 'Gas Sponsor',
              fheType: 'ETH',
              secretLabel: `Sponsored +${res.amountEth ?? '0.015'} Sepolia ETH`,
              handle: res.txHash,
              decryptedValue: `Gas-free refill (${nextEth.toFixed(4)} ETH ready)`,
              network: 'sepolia',
              txHash: res.txHash,
            });
            void refreshSponsorStatus();
          }
          return nextEth;
        }
        return currentEth;
      } catch {
        return currentEth;
      } finally {
        setSponsoringGas(false);
      }
    },
    [appendVaultXray, refreshSponsorStatus],
  );

  const requestGasTopUp = useCallback(
    async (target: 'owner' | 'session' = 'owner'): Promise<{ ok: boolean; message: string }> => {
      const owner = ownerSignerRef.current;
      const session = sessionSignerRef.current;
      if (!owner) {
        return { ok: false, message: 'Connect or create a wallet first.' };
      }

      const recipient = target === 'session' && session ? session.address : owner.address;
      const authSigner = target === 'session' && session ? session : owner;

      setSponsoringGas(true);
      setLastWalletError(null);
      try {
        const res = await requestGasSponsorship(authSigner, recipient);
        if (!res.ok) {
          const msg = res.error ?? 'Gas sponsorship unavailable right now.';
          setLastWalletError(msg);
          return { ok: false, message: msg };
        }
        const nextEth = res.balanceEth
          ? Math.round(Number(res.balanceEth) * 100000) / 100000
          : await readEthBalance(recipient);
        if (recipient.toLowerCase() === owner.address.toLowerCase()) {
          setEthBalance(nextEth);
        } else {
          setSessionEthBalance(nextEth);
        }
        if (res.status === 'already_funded') {
          return {
            ok: true,
            message: `Already funded (${nextEth.toFixed(4)} Sepolia ETH available).`,
          };
        }
        if (res.txHash) {
          await waitForClientGasBalance(recipient, 0.002, res.txHash).catch(() => {});
          appendVaultXray({
            gameName: 'Gas Sponsor',
            fheType: 'ETH',
            secretLabel: `Sponsored +${res.amountEth ?? '0.015'} Sepolia ETH`,
            handle: res.txHash,
            decryptedValue: `Gas-free top-up (${nextEth.toFixed(4)} ETH)`,
            network: 'sepolia',
            txHash: res.txHash,
          });
        }
        void refreshSponsorStatus();
        playSound('reveal', soundOn);
        return {
          ok: true,
          message: `Sponsored +${res.amountEth ?? '0.015'} Sepolia ETH (free gas active).`,
        };
      } catch (err) {
        const msg = formatErrorMessage(err, 'Unable to sponsor gas.');
        setLastWalletError(msg);
        return { ok: false, message: msg };
      } finally {
        setSponsoringGas(false);
      }
    },
    [appendVaultXray, refreshSponsorStatus, soundOn],
  );

  // Internal helper to attach an unlocked local inbuilt wallet into store state
  const bindInbuiltAccount = useCallback(
    async (privateKey: Hex, record: StoredInbuiltWallet) => {
      const signer = createLocalSigner(privateKey);
      injectedProviderRef.current = null;
      ownerSignerRef.current = signer;
      sessionSignerRef.current = null;
      clearSdkCache();

      setStoredInbuiltWallet(record);
      setInbuiltPrivateKey(privateKey);
      setWalletConnected(true);
      setWalletKind('inbuilt');
      setConnectedWallet({
        id: 'httpz-inbuilt',
        name: 'HTTPZ Wallet',
        kind: 'inbuilt',
      });
      setWalletAddress(signer.address);
      setActiveChainId(SEPOLIA_CHAIN_ID);
      setWrongNetwork(false);
      setWalletModeState('direct');
      setSessionActive(false);
      setSessionAddress('');
      setSessionExpiresAt(null);
      setSessionEthBalance(0);
      setNetworkModeState('sepolia');
      setBalanceDecrypted(false);
      setLastWalletError(null);
      return signer;
    },
    [],
  );

  // ============================================================================
  // Inbuilt Self-Custodial Wallet Actions
  // ============================================================================

  const createInbuiltWallet = useCallback(
    async (options?: {
      passphrase?: string;
      autoOnboard?: boolean;
      onProgress?: (progress: OnboardProgress) => void;
    }): Promise<ConnectWalletResult> => {
      const autoOnboard = options?.autoOnboard !== false;
      const total = autoOnboard ? 4 : 1;
      setLastWalletError(null);
      playSound('click', soundOn);

      try {
        options?.onProgress?.({
          step: 1,
          total,
          label: 'Generating secp256k1 wallet locally...',
          detail: 'Your private key never leaves this browser.',
        });

        const { privateKey } = createFreshPrivateKey();
        const record = await saveInbuiltWallet(privateKey, {
          passphrase: options?.passphrase,
          backedUp: false,
          label: 'HTTPZ Instant Wallet',
        });
        setInbuiltLockedFlag(false);

        const signer = await bindInbuiltAccount(privateKey, record);

        if (!autoOnboard) {
          await refreshLiveAccount({ decryptBalance: false }).catch(() => {});
          options?.onProgress?.({ step: 1, total: 1, label: 'Wallet ready', done: true });
          playSound('reveal', soundOn);
          return { ok: true };
        }

        // Step 2: Request free sponsored Sepolia ETH gas
        options?.onProgress?.({
          step: 2,
          total,
          label: 'Sponsoring free Sepolia gas...',
          detail: 'Verifying signed wallet ownership via /api/sponsor-gas',
        });
        setSponsoringGas(true);
        const sponsorRes = await requestGasSponsorship(signer);
        setSponsoringGas(false);

        if (!sponsorRes.ok) {
          // Wallet is still created and connected cleanly; let user open Vault to see address/faucet
          await refreshLiveAccount({ decryptBalance: false }).catch(() => {});
          const warnMsg =
            sponsorRes.error ||
            'Gas sponsor reserve unavailable. Fund address with Sepolia ETH or retry in Vault.';
          options?.onProgress?.({
            step: 2,
            total,
            label: 'Wallet created (gas sponsor paused)',
            warning: warnMsg,
            done: true,
          });
          setLastWalletError(warnMsg);
          playSound('reveal', soundOn);
          return { ok: true };
        }

        const fundedEth = sponsorRes.balanceEth
          ? Math.round(Number(sponsorRes.balanceEth) * 100000) / 100000
          : await readEthBalance(signer.address);
        setEthBalance(fundedEth);
        if (sponsorRes.txHash) {
          appendVaultXray({
            gameName: 'Gas Sponsor',
            fheType: 'ETH',
            secretLabel: `Sponsored +${sponsorRes.amountEth ?? '0.015'} Sepolia ETH`,
            handle: sponsorRes.txHash,
            decryptedValue: `Gas-free onboarding (${fundedEth.toFixed(4)} ETH)`,
            network: 'sepolia',
            txHash: sponsorRes.txHash,
          });
        }
        void refreshSponsorStatus();

        // Wait for the browser's Sepolia RPC edge node to index the newly confirmed gas drip
        if (sponsorRes.txHash) {
          options?.onProgress?.({
            step: 2,
            total,
            label: 'Confirming sponsored gas on RPC...',
            detail: 'Waiting for Sepolia edge node to index +0.015 ETH before minting',
          });
          await waitForClientGasBalance(signer.address, 0.002, sponsorRes.txHash).catch(() => {});
        }

        // Steps 3 & 4 are non-destructive: if a transient RPC error occurs, keep wallet connected
        // and still show the Private Key Backup screen with a 1-click Vault retry warning.
        try {
          // Step 3: Mint & Shield 1,000 official Zama Sepolia cUSDT
          options?.onProgress?.({
            step: 3,
            total,
            label: 'Minting & shielding 1,000 cUSDT...',
            detail: 'Wrapping Sepolia USDTMock → ERC-7984 cUSDT (0 popups)',
          });
          const { wrapTxHash, balanceHandle } = await mintAndWrapCusdtLive(signer, 1000, (sub) => {
            options?.onProgress?.({
              step: 3,
              total,
              label: 'Minting & shielding 1,000 cUSDT...',
              detail: sub,
            });
          });
          setCusdtBalanceHandle(balanceHandle);
          setSepoliaBalance(1000);
          setUnshieldedUsdt(0);
          setBalanceDecrypted(true);
          setBalanceHidden(false);
          setBalanceLastSyncedAt(Date.now());
          appendVaultXray({
            gameName: 'Vault Shield',
            fheType: 'euint64',
            secretLabel: 'cUSDT.wrap(1,000 USDT)',
            handle: balanceHandle !== ZERO_HANDLE ? balanceHandle : wrapTxHash,
            decryptedValue: '+1,000.00 cUSDT shielded on Sepolia',
            network: 'sepolia',
            txHash: wrapTxHash,
          });

          // Step 4: One-time CasinoVault operator approval
          options?.onProgress?.({
            step: 4,
            total,
            label: 'Authorizing CasinoVault operator...',
            detail: 'One-time ERC-7984 setOperator approval across all 14 tables',
          });
          const opHash = await approveVaultOperatorLive(signer, 30);
          setOperatorApproved(true);
          if (opHash) {
            appendVaultXray({
              gameName: 'Vault Operator',
              fheType: 'ERC-7984',
              secretLabel: 'cUSDT.setOperator(CasinoVault)',
              handle: opHash,
              decryptedValue: 'CasinoVault authorized (30-day window)',
              network: 'sepolia',
              txHash: opHash,
            });
          }
        } catch (setupErr) {
          const warnMsg = `${formatErrorMessage(setupErr, 'Sepolia RPC lagged during mint/approval.')} Your wallet is funded with gas. Back up your key, then finish the remaining step in the Vault drawer.`;
          setLastWalletError(warnMsg);
          await refreshLiveAccount({ decryptBalance: false }).catch(() => {});
          options?.onProgress?.({
            step: 4,
            total,
            label: 'Wallet funded (finish setup in Vault)',
            warning: warnMsg,
            done: true,
          });
          playSound('reveal', soundOn);
          return { ok: true };
        }

        const finalEth = await readEthBalance(signer.address).catch(() => fundedEth);
        setEthBalance(finalEth);

        options?.onProgress?.({
          step: 4,
          total,
          label: 'Gas-free wallet ready!',
          detail: 'Back up your private key before closing this browser.',
          done: true,
        });
        playSound('win', soundOn);
        return { ok: true };
      } catch (err) {
        setSponsoringGas(false);
        const msg = formatErrorMessage(err, 'Failed to create gas-free wallet.');
        setLastWalletError(msg);
        return { ok: false, error: msg };
      }
    },
    [appendVaultXray, bindInbuiltAccount, refreshLiveAccount, refreshSponsorStatus, soundOn],
  );

  const importInbuiltWallet = useCallback(
    async (
      rawPrivateKey: string,
      options?: { passphrase?: string; requestGas?: boolean },
    ): Promise<ConnectWalletResult> => {
      setLastWalletError(null);
      try {
        const { privateKey } = normalizePrivateKey(rawPrivateKey);
        const record = await saveInbuiltWallet(privateKey, {
          passphrase: options?.passphrase,
          backedUp: true,
          label: 'Imported HTTPZ Wallet',
        });
        setInbuiltLockedFlag(false);
        const signer = await bindInbuiltAccount(privateKey, record);
        await refreshLiveAccount({ decryptBalance: false });

        if (options?.requestGas !== false) {
          await ensureSponsoredGasFor(signer);
        }

        setConnectModalOpen(false);
        setConnectModalReason(null);
        setWalletDrawerTab('deposit');
        setWalletDrawerOpen(true);
        playSound('reveal', soundOn);
        return { ok: true };
      } catch (err) {
        const msg = formatErrorMessage(err, 'Invalid private key.');
        setLastWalletError(msg);
        return { ok: false, error: msg };
      }
    },
    [bindInbuiltAccount, ensureSponsoredGasFor, refreshLiveAccount, soundOn],
  );

  const unlockInbuiltWallet = useCallback(
    async (passphrase?: string): Promise<ConnectWalletResult> => {
      setLastWalletError(null);
      const record = readStoredInbuiltWallet();
      if (!record) {
        return { ok: false, error: 'No saved HTTPZ wallet found in this browser.' };
      }
      try {
        const { privateKey } = await unlockStoredInbuiltWallet(record, passphrase);
        setInbuiltLockedFlag(false);
        const signer = await bindInbuiltAccount(privateKey, record);
        await refreshLiveAccount({ decryptBalance: false });
        void ensureSponsoredGasFor(signer);
        setConnectModalOpen(false);
        setConnectModalReason(null);
        playSound('reveal', soundOn);
        return { ok: true };
      } catch (err) {
        const msg = formatErrorMessage(err, 'Unable to unlock saved wallet.');
        setLastWalletError(msg);
        return { ok: false, error: msg };
      }
    },
    [bindInbuiltAccount, ensureSponsoredGasFor, refreshLiveAccount, soundOn],
  );

  const lockInbuiltWallet = useCallback(() => {
    setInbuiltLockedFlag(true);
    ownerSignerRef.current = null;
    clearSdkCache();
    setInbuiltPrivateKey(null);
    setWalletConnected(false);
    setWalletKind(null);
    setConnectedWallet(null);
    setWalletAddress(null);
    setBalanceDecrypted(false);
    setNetworkModeState('practice');
    setWalletDrawerOpen(false);
    playSound('click', soundOn);
  }, [soundOn]);

  // Auto-restore unencrypted inbuilt wallet across reloads unless explicitly locked
  const autoRestoredInbuiltRef = useRef(false);
  useEffect(() => {
    if (autoRestoredInbuiltRef.current) return;
    autoRestoredInbuiltRef.current = true;
    const record = readStoredInbuiltWallet();
    if (!record || record.encrypted || isInbuiltExplicitlyLocked()) return;
    void unlockStoredInbuiltWallet(record)
      .then(async ({ privateKey }) => {
        const signer = await bindInbuiltAccount(privateKey, record);
        await refreshLiveAccount({ decryptBalance: false }).catch(() => {});
        void ensureSponsoredGasFor(signer);
      })
      .catch(() => {});
  }, [bindInbuiltAccount, ensureSponsoredGasFor, refreshLiveAccount]);

  const updateInbuiltPassphrase = useCallback(
    async (passphrase: string): Promise<boolean> => {
      if (!inbuiltPrivateKey) return false;
      try {
        const next = await saveInbuiltWallet(inbuiltPrivateKey, {
          passphrase: passphrase.trim() || undefined,
          backedUp: storedInbuiltWallet?.backedUp ?? false,
          createdAt: storedInbuiltWallet?.createdAt,
          label: storedInbuiltWallet?.label,
        });
        setStoredInbuiltWallet(next);
        playSound('cipher', soundOn);
        return true;
      } catch (err) {
        setLastWalletError(formatErrorMessage(err, 'Failed to update passphrase lock.'));
        return false;
      }
    },
    [inbuiltPrivateKey, soundOn, storedInbuiltWallet],
  );

  const markInbuiltBackedUp = useCallback(() => {
    const updated = markStoredWalletBackedUp(true);
    if (updated) setStoredInbuiltWallet(updated);
    playSound('toggle', soundOn);
  }, [soundOn]);

  const downloadInbuiltBackup = useCallback(() => {
    if (!walletAddress || !inbuiltPrivateKey) return;
    downloadWalletBackupFile(walletAddress, inbuiltPrivateKey);
    const updated = markStoredWalletBackedUp(true);
    if (updated) setStoredInbuiltWallet(updated);
    playSound('reveal', soundOn);
  }, [inbuiltPrivateKey, soundOn, walletAddress]);

  const burnInbuiltWallet = useCallback(() => {
    setInbuiltLockedFlag(false);
    deleteStoredInbuiltWallet();
    ownerSignerRef.current = null;
    clearSdkCache();
    setStoredInbuiltWallet(null);
    setInbuiltPrivateKey(null);
    setWalletConnected(false);
    setWalletKind(null);
    setConnectedWallet(null);
    setWalletAddress(null);
    setSepoliaBalance(0);
    setUnshieldedUsdt(0);
    setEthBalance(0);
    setCusdtBalanceHandle(ZERO_HANDLE);
    setOperatorApproved(false);
    setBalanceDecrypted(false);
    setNetworkModeState('practice');
    setWalletDrawerOpen(false);
    playSound('click', soundOn);
  }, [soundOn]);

  // ============================================================================
  // External Browser Wallet (Real EIP-6963 / window.ethereum)
  // ============================================================================

  const connectWallet = useCallback(
    async (
      providerMeta: ConnectedWalletMeta,
      eip1193Provider?: EIP1193Provider | null,
    ): Promise<ConnectWalletResult> => {
      setLastWalletError(null);
      playSound('click', soundOn);

      const provider =
        eip1193Provider ??
        (typeof window !== 'undefined'
          ? ((window as unknown as { ethereum?: EIP1193Provider }).ethereum ?? null)
          : null);

      if (!provider) {
        return {
          ok: false,
          error: `${providerMeta.name} was not detected in this browser. Install the extension or create an Instant Gas-Free Wallet above.`,
        };
      }

      try {
        const accounts = (await provider.request({
          method: 'eth_requestAccounts',
        })) as string[];
        if (!accounts || accounts.length === 0) {
          return { ok: false, error: 'No account returned by your wallet.' };
        }

        const addr = accounts[0] as Address;
        const rawChainId = (await provider.request({ method: 'eth_chainId' })) as string | number;
        const parsedChain =
          typeof rawChainId === 'string'
            ? Number.parseInt(rawChainId, rawChainId.startsWith('0x') ? 16 : 10)
            : Number(rawChainId);

        const isWrong = parsedChain !== SEPOLIA_CHAIN_ID;
        injectedProviderRef.current = provider;
        ownerSignerRef.current = createInjectedSigner(provider, addr);
        setInbuiltPrivateKey(null);
        clearSdkCache();

        setWalletConnected(true);
        setWalletKind('external');
        setConnectedWallet({ ...providerMeta, kind: 'external' });
        setWalletAddress(addr);
        setActiveChainId(Number.isFinite(parsedChain) ? parsedChain : SEPOLIA_CHAIN_ID);
        setWrongNetwork(isWrong);
        setNetworkModeState('sepolia');
        setBalanceDecrypted(false);
        setBalanceLastSyncedAt(null);

        // Restore any valid saved ephemeral session key for this owner
        const savedSession = readStoredSessionKey(addr);
        if (savedSession) {
          sessionSignerRef.current = createLocalSigner(savedSession.privateKey);
          setSessionAddress(savedSession.address);
          setSessionExpiresAt(savedSession.expiresAt);
          setSessionActive(true);
          setWalletModeState('session');
        } else {
          sessionSignerRef.current = null;
          setSessionAddress('');
          setSessionExpiresAt(null);
          setSessionActive(false);
          setWalletModeState('direct');
        }

        const snap = await readOnChainSnapshot(addr).catch(() => null);
        if (snap) {
          setEthBalance(snap.ethBalance);
          setUnshieldedUsdt(snap.publicUsdt);
          setCusdtBalanceHandle(snap.cusdtHandle);
          setOperatorApproved(snap.operatorApproved);
          if (snap.cusdtHandle === ZERO_HANDLE) {
            setSepoliaBalance(0);
          }
        }

        if (savedSession) {
          const sEth = await readEthBalance(savedSession.address).catch(() => 0);
          setSessionEthBalance(sEth);
        }

        setConnectModalOpen(false);
        setConnectModalReason(null);

        if (isWrong || !snap?.operatorApproved || snap?.cusdtHandle === ZERO_HANDLE) {
          setWalletDrawerTab('deposit');
          setWalletDrawerOpen(true);
        }

        playSound('reveal', soundOn);
        return { ok: true };
      } catch (err) {
        playSound('loss', soundOn);
        return {
          ok: false,
          error: formatErrorMessage(err, `Failed to connect ${providerMeta.name}.`),
        };
      }
    },
    [soundOn],
  );

  const disconnectWallet = useCallback(() => {
    injectedProviderRef.current = null;
    ownerSignerRef.current = null;
    sessionSignerRef.current = null;
    clearSdkCache();
    setInbuiltPrivateKey(null);
    setWalletConnected(false);
    setWalletKind(null);
    setConnectedWallet(null);
    setWalletAddress(null);
    setWrongNetwork(false);
    setActiveChainId(SEPOLIA_CHAIN_ID);
    setBalanceDecrypted(false);
    setBalanceDecrypting(false);
    setBalanceLastSyncedAt(null);
    setSessionActive(false);
    setSessionAddress('');
    setSessionExpiresAt(null);
    setSessionEthBalance(0);
    setWalletModeState('direct');
    setNetworkModeState('practice');
    setWalletDrawerOpen(false);
    setLastWalletError(null);
    playSound('click', soundOn);
  }, [soundOn]);

  const switchToSepolia = useCallback(async () => {
    if (walletKind === 'inbuilt') {
      setActiveChainId(SEPOLIA_CHAIN_ID);
      setWrongNetwork(false);
      return;
    }
    const provider = injectedProviderRef.current;
    if (!provider) return;

    setSwitchingNetwork(true);
    setLastWalletError(null);
    try {
      await provider.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: '0xaa36a7' }],
      });
      setActiveChainId(SEPOLIA_CHAIN_ID);
      setWrongNetwork(false);
      playSound('cipher', soundOn);
      await refreshLiveAccount({ decryptBalance: false }).catch(() => {});
    } catch (err) {
      const code = (err as { code?: number })?.code;
      if (code === 4902) {
        try {
          await provider.request({
            method: 'wallet_addEthereumChain',
            params: [
              {
                chainId: '0xaa36a7',
                chainName: 'Ethereum Sepolia',
                nativeCurrency: { name: 'Sepolia ETH', symbol: 'ETH', decimals: 18 },
                rpcUrls: [SEPOLIA_RPC_URL],
                blockExplorerUrls: ['https://sepolia.etherscan.io'],
              },
            ],
          });
          setActiveChainId(SEPOLIA_CHAIN_ID);
          setWrongNetwork(false);
          playSound('cipher', soundOn);
        } catch (addErr) {
          setLastWalletError(formatErrorMessage(addErr, 'Failed to add Sepolia network.'));
        }
      } else {
        setLastWalletError(formatErrorMessage(err, 'Failed to switch to Sepolia.'));
      }
    } finally {
      setSwitchingNetwork(false);
    }
  }, [refreshLiveAccount, soundOn, walletKind]);

  // ============================================================================
  // Live Vault Operations (ERC-7984 cUSDT wrap / unwrap / decrypt / operator)
  // ============================================================================

  const approveOperator = useCallback(async (): Promise<boolean> => {
    const owner = ownerSignerRef.current;
    if (!owner || wrongNetwork || operatorApproving) return false;
    setOperatorApproving(true);
    setLiveBusyLabel('Authorizing CasinoVault operator on Sepolia...');
    setLastWalletError(null);
    try {
      await ensureSponsoredGasFor(owner, owner.address, setLiveBusyLabel);
      const txHash = await approveVaultOperatorLive(owner, 30);
      setOperatorApproved(true);
      if (txHash) {
        appendVaultXray({
          gameName: 'Vault Operator',
          fheType: 'ERC-7984',
          secretLabel: 'cUSDT.setOperator(CasinoVault)',
          handle: txHash,
          decryptedValue: 'CasinoVault authorized (30-day window)',
          network: 'sepolia',
          txHash,
        });
      }
      await refreshLiveAccount({ decryptBalance: false }).catch(() => {});
      playSound('reveal', soundOn);
      return true;
    } catch (err) {
      setLastWalletError(formatErrorMessage(err, 'Failed to approve CasinoVault operator.'));
      return false;
    } finally {
      setOperatorApproving(false);
      setLiveBusyLabel(null);
    }
  }, [appendVaultXray, ensureSponsoredGasFor, operatorApproving, refreshLiveAccount, soundOn, wrongNetwork]);

  const revealEncryptedBalance = useCallback(async (): Promise<boolean> => {
    const owner = ownerSignerRef.current;
    if (!owner || balanceDecrypting) return false;
    setLastWalletError(null);
    setBalanceDecrypting(true);
    playSound('cipher', soundOn);
    try {
      await refreshLiveAccount({ decryptBalance: true });
      playSound('reveal', soundOn);
      return true;
    } catch (err) {
      setLastWalletError(formatErrorMessage(err, 'EIP-712 balance decryption failed.'));
      return false;
    } finally {
      setBalanceDecrypting(false);
    }
  }, [balanceDecrypting, refreshLiveAccount, soundOn]);

  const resyncEncryptedBalance = useCallback(async (): Promise<boolean> => {
    return revealEncryptedBalance();
  }, [revealEncryptedBalance]);

  const sealEncryptedBalance = useCallback(() => {
    setBalanceDecrypted(false);
    playSound('toggle', soundOn);
  }, [soundOn]);

  const depositFaucet = useCallback(
    async (amount = 1000): Promise<boolean> => {
      const clean = roundCurrency(Math.max(1, amount));
      if (!isLiveSepolia) {
        setPracticeBalance((prev) => roundCurrency(prev + clean));
        appendVaultXray({
          gameName: 'Practice Faucet',
          fheType: 'euint64',
          secretLabel: 'practice.credit(simulated cUSDT)',
          handle: generateCipherHandle(32),
          decryptedValue: `+${clean.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} cUSDT (Practice)`,
          network: 'practice',
        });
        playSound('reveal', soundOn);
        return true;
      }

      const owner = ownerSignerRef.current;
      if (!owner) return false;
      setLastWalletError(null);
      setLiveBusyLabel(`Preparing +${clean.toLocaleString('en-US')} cUSDT mint...`);
      try {
        await ensureSponsoredGasFor(owner, owner.address, setLiveBusyLabel);
        const { wrapTxHash, balanceHandle } = await mintAndWrapCusdtLive(
          owner,
          clean,
          setLiveBusyLabel,
        );
        setCusdtBalanceHandle(balanceHandle);
        setSepoliaBalance((prev) => roundCurrency(prev + clean));
        setBalanceDecrypted(true);
        setBalanceHidden(false);
        setBalanceLastSyncedAt(Date.now());
        appendVaultXray({
          gameName: 'Vault Shield',
          fheType: 'euint64',
          secretLabel: `cUSDT.wrap(+${clean.toLocaleString('en-US')} USDT)`,
          handle: balanceHandle !== ZERO_HANDLE ? balanceHandle : wrapTxHash,
          decryptedValue: `+${clean.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} cUSDT shielded`,
          network: 'sepolia',
          txHash: wrapTxHash,
        });
        await new Promise((resolve) => setTimeout(resolve, 1_800));
        await refreshLiveAccount({ decryptBalance: owner.isLocal }).catch(() => {});
        playSound('reveal', soundOn);
        return true;
      } catch (err) {
        setLastWalletError(formatErrorMessage(err, 'cUSDT mint & shield failed.'));
        return false;
      } finally {
        setLiveBusyLabel(null);
      }
    },
    [appendVaultXray, ensureSponsoredGasFor, isLiveSepolia, refreshLiveAccount, soundOn],
  );

  const wrapPublicUsdt = useCallback(
    async (amount: number): Promise<boolean> => {
      const clean = roundCurrency(amount);
      const owner = ownerSignerRef.current;
      if (!isLiveSepolia || !owner || !Number.isFinite(clean) || clean <= 0 || clean > unshieldedUsdt) {
        return false;
      }
      setLastWalletError(null);
      setLiveBusyLabel('Shielding public USDT → cUSDT...');
      try {
        await ensureSponsoredGasFor(owner, owner.address, setLiveBusyLabel);
        const { wrapTxHash, balanceHandle } = await wrapExistingUsdtLive(
          owner,
          clean,
          setLiveBusyLabel,
        );
        setCusdtBalanceHandle(balanceHandle);
        setUnshieldedUsdt((prev) => roundCurrency(Math.max(0, prev - clean)));
        setSepoliaBalance((prev) => roundCurrency(prev + clean));
        setBalanceDecrypted(true);
        setBalanceLastSyncedAt(Date.now());
        appendVaultXray({
          gameName: 'Vault Shield',
          fheType: 'euint64',
          secretLabel: 'ERC20 USDT → cUSDT.wrap()',
          handle: balanceHandle !== ZERO_HANDLE ? balanceHandle : wrapTxHash,
          decryptedValue: `${clean.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} cUSDT encrypted`,
          network: 'sepolia',
          txHash: wrapTxHash,
        });
        await refreshLiveAccount({ decryptBalance: owner.isLocal }).catch(() => {});
        playSound('reveal', soundOn);
        return true;
      } catch (err) {
        setLastWalletError(formatErrorMessage(err, 'Failed to wrap public USDT.'));
        return false;
      } finally {
        setLiveBusyLabel(null);
      }
    },
    [appendVaultXray, ensureSponsoredGasFor, isLiveSepolia, refreshLiveAccount, soundOn, unshieldedUsdt],
  );

  const unshieldFunds = useCallback(
    async (amount: number): Promise<boolean> => {
      const clean = roundCurrency(amount);
      if (!Number.isFinite(clean) || clean <= 0) return false;

      if (!isLiveSepolia) {
        if (clean > practiceBalance) return false;
        setPracticeBalance((prev) => roundCurrency(Math.max(0, prev - clean)));
        setUnshieldedUsdt((prev) => roundCurrency(prev + clean));
        appendVaultXray({
          gameName: 'Vault Unshield',
          fheType: 'euint64',
          secretLabel: 'cUSDT.unwrap → ERC20 USDT',
          handle: generateCipherHandle(32),
          decryptedValue: `${clean.toFixed(2)} USDT released (Practice)`,
          network: 'practice',
        });
        playSound('cipher', soundOn);
        return true;
      }

      const owner = ownerSignerRef.current;
      if (!owner || (balanceDecrypted && clean > sepoliaBalance)) return false;
      setLastWalletError(null);
      setLiveBusyLabel('Preparing ERC-7984 unshield...');
      try {
        await ensureSponsoredGasFor(owner, owner.address, setLiveBusyLabel);
        const { unwrapTxHash, encryptedHandle } = await unwrapCusdtLive(
          owner,
          clean,
          setLiveBusyLabel,
        );
        setSepoliaBalance((prev) => roundCurrency(Math.max(0, prev - clean)));
        setBalanceLastSyncedAt(Date.now());
        appendVaultXray({
          gameName: 'Vault Unshield',
          fheType: 'euint64',
          secretLabel: 'cUSDT.unwrap → ERC20 USDT',
          handle: encryptedHandle,
          decryptedValue: `Unshield of ${clean.toFixed(2)} cUSDT submitted on Sepolia`,
          network: 'sepolia',
          txHash: unwrapTxHash,
        });
        await refreshLiveAccount({ decryptBalance: owner.isLocal }).catch(() => {});
        playSound('cipher', soundOn);
        return true;
      } catch (err) {
        setLastWalletError(formatErrorMessage(err, 'Failed to submit cUSDT unshield.'));
        return false;
      } finally {
        setLiveBusyLabel(null);
      }
    },
    [
      appendVaultXray,
      balanceDecrypted,
      ensureSponsoredGasFor,
      isLiveSepolia,
      practiceBalance,
      refreshLiveAccount,
      sepoliaBalance,
      soundOn,
    ],
  );

  // ============================================================================
  // Ephemeral Session Key (for external MetaMask/Rabby wallets)
  // ============================================================================

  const activateSession = useCallback(async (): Promise<boolean> => {
    const owner = ownerSignerRef.current;
    if (!owner || walletKind !== 'external' || wrongNetwork || sessionAuthorizing) return false;
    setSessionAuthorizing(true);
    setLastWalletError(null);
    setLiveBusyLabel('1/2 Registering 6h Session Key on CasinoVault...');
    try {
      const fresh = createEphemeralSessionKey(owner.address, SESSION_TTL_SEC);
      const expirySec = Math.floor(fresh.expiresAt / 1000);
      const regHash = await registerSessionKeyLive(owner, fresh.address, expirySec);

      const sSigner = createLocalSigner(fresh.privateKey);
      sessionSignerRef.current = sSigner;
      setSessionAddress(fresh.address);
      setSessionExpiresAt(fresh.expiresAt);
      setSessionActive(true);
      setWalletModeState('session');

      // Sponsor gas directly into the new ephemeral session key (0 ETH cost to user!)
      setLiveBusyLabel('2/2 Sponsoring free gas for Session Key...');
      const sponsored = await requestGasSponsorship(sSigner, fresh.address);
      if (sponsored.ok) {
        const sEth = sponsored.balanceEth
          ? Math.round(Number(sponsored.balanceEth) * 100000) / 100000
          : await readEthBalance(fresh.address);
        setSessionEthBalance(sEth);
        void refreshSponsorStatus();
      } else {
        // Fallback: user can fund session key manually from primary wallet
        setLiveBusyLabel('2/2 Funding Session Key from connected wallet...');
        const client = getSepoliaPublicClient();
        const fundHash = await owner.walletClient.sendTransaction({
          account: owner.account,
          chain: sepolia,
          to: fresh.address,
          value: parseEther(String(SESSION_SEED_GAS_ETH)),
        });
        await client.waitForTransactionReceipt({ hash: fundHash, timeout: 60_000 });
        const sEth = await readEthBalance(fresh.address);
        setSessionEthBalance(sEth);
      }

      appendVaultXray({
        gameName: 'Session Key',
        fheType: 'ACL',
        secretLabel: 'CasinoVault.registerSessionKey (6h)',
        handle: regHash,
        decryptedValue: `Ephemeral signer ${truncateHex(fresh.address, 6, 4)} active`,
        network: 'sepolia',
        txHash: regHash,
      });
      await refreshLiveAccount({ decryptBalance: false }).catch(() => {});
      playSound('cipher', soundOn);
      return true;
    } catch (err) {
      setLastWalletError(formatErrorMessage(err, 'Failed to authorize session key.'));
      return false;
    } finally {
      setSessionAuthorizing(false);
      setLiveBusyLabel(null);
    }
  }, [
    appendVaultXray,
    refreshLiveAccount,
    refreshSponsorStatus,
    sessionAuthorizing,
    soundOn,
    walletKind,
    wrongNetwork,
  ]);

  const topUpSessionGas = useCallback(
    async (amountEth = 0.01): Promise<boolean> => {
      const owner = ownerSignerRef.current;
      const session = sessionSignerRef.current;
      if (!owner || !session || wrongNetwork || !sessionActive) return false;
      setLastWalletError(null);
      setLiveBusyLabel('Refilling Session Key gas...');
      try {
        // Try free gas sponsor first!
        const sponsored = await requestGasSponsorship(session, session.address);
        if (sponsored.ok && sponsored.status === 'sponsored') {
          const sEth = await readEthBalance(session.address);
          setSessionEthBalance(sEth);
          void refreshSponsorStatus();
          playSound('chip', soundOn);
          return true;
        }
        // Fallback: send from connected wallet
        const client = getSepoliaPublicClient();
        const hash = await owner.walletClient.sendTransaction({
          account: owner.account,
          chain: sepolia,
          to: session.address,
          value: parseEther(String(amountEth)),
        });
        await client.waitForTransactionReceipt({ hash, timeout: 60_000 });
        const [sEth, oEth] = await Promise.all([
          readEthBalance(session.address),
          readEthBalance(owner.address),
        ]);
        setSessionEthBalance(sEth);
        setEthBalance(oEth);
        playSound('chip', soundOn);
        return true;
      } catch (err) {
        setLastWalletError(formatErrorMessage(err, 'Failed to top up session gas.'));
        return false;
      } finally {
        setLiveBusyLabel(null);
      }
    },
    [refreshSponsorStatus, sessionActive, soundOn, wrongNetwork],
  );

  const revokeAndSweepSession = useCallback(async (): Promise<number> => {
    const owner = ownerSignerRef.current;
    const session = sessionSignerRef.current;
    if (!owner || wrongNetwork) return 0;
    setLastWalletError(null);
    setLiveBusyLabel('Revoking Session Key & sweeping leftover ETH...');
    let swept = 0;
    try {
      if (session) {
        const res = await sweepSessionEthLive(session, owner.address).catch(() => ({
          txHash: null,
          sweptEth: 0,
        }));
        swept = res.sweptEth;
        await revokeSessionKeyLive(owner, session.address);
      }
      clearStoredSessionKey();
      sessionSignerRef.current = null;
      setSessionActive(false);
      setSessionAddress('');
      setSessionExpiresAt(null);
      setSessionEthBalance(0);
      setWalletModeState('direct');
      await refreshLiveAccount({ decryptBalance: false }).catch(() => {});
      playSound('click', soundOn);
      return swept;
    } catch (err) {
      setLastWalletError(formatErrorMessage(err, 'Failed to revoke session key.'));
      return swept;
    } finally {
      setLiveBusyLabel(null);
    }
  }, [refreshLiveAccount, soundOn, wrongNetwork]);

  const revokeSession = useCallback(() => {
    void revokeAndSweepSession();
  }, [revokeAndSweepSession]);

  // ============================================================================
  // Live Sepolia FHEVM Primitives for All 14 Games
  // ============================================================================

  const getActiveSigner = useCallback((): SignerBundle | null => {
    if (walletKind === 'inbuilt') return ownerSignerRef.current;
    if (walletMode === 'session' && sessionActive && sessionSignerRef.current) {
      return sessionSignerRef.current;
    }
    return ownerSignerRef.current;
  }, [sessionActive, walletKind, walletMode]);

  const ensureLiveReadyForWager = useCallback(
    async (onStatus?: (msg: string) => void): Promise<SignerBundle> => {
      if (!walletConnected || !ownerSignerRef.current) {
        setConnectModalReason('Create a gas-free wallet or connect MetaMask to wager on Sepolia.');
        setConnectModalOpen(true);
        throw new Error('Wallet not connected.');
      }
      if (wrongNetwork) {
        throw new Error('Switch to Ethereum Sepolia (chainId 11155111) before wagering.');
      }

      const owner = ownerSignerRef.current;
      const actor = getActiveSigner() ?? owner;

      // Auto-sponsor free gas silently if local/session signer ETH dips low
      const actorEth = await ensureSponsoredGasFor(actor, actor.address, onStatus);
      if (actorEth < 0.0004) {
        throw new Error(
          `Insufficient Sepolia ETH for gas (${actorEth.toFixed(4)} ETH). Click "Sponsor Free Gas" in the Vault drawer.`,
        );
      }

      // Auto-ensure CasinoVault operator approval (`setOperator`) so ERC-7984 never reverts
      const client = getSepoliaPublicClient();
      const isOp = (await client.readContract({
        address: LIVE_ADDRESSES.cUSDT,
        abi: [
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
        ] as const,
        functionName: 'isOperator',
        args: [owner.address, LIVE_ADDRESSES.casinoVault],
      })) as boolean;

      if (!isOp) {
        onStatus?.('One-time ERC-7984 setOperator approval for CasinoVault...');
        await ensureSponsoredGasFor(owner, owner.address, onStatus);
        await approveVaultOperatorLive(owner, 30);
        setOperatorApproved(true);
      }

      return actor;
    },
    [ensureSponsoredGasFor, getActiveSigner, walletConnected, wrongNetwork],
  );

  const liveEncryptBatch = useCallback(
    async (gameId: GameId, specs: readonly FheInputSpec[]) => {
      const actor = getActiveSigner();
      if (!actor) throw new Error('Connect a wallet to encrypt FHE inputs.');
      fheTelemetry.startEncrypt(
        gameId,
        specs.map((s) => s.type),
      );
      try {
        const res = await encryptBatchLive(actor, LIVE_ADDRESSES.games[gameId], specs, {
          onRetry: (attempt, max) => {
            fheTelemetry.setMessage(
              gameId,
              `Zama Sepolia relayer busy (503) — retrying ZKPoK (${attempt}/${max})...`,
            );
          },
        });
        const proofBytes =
          typeof res.inputProof === 'string' && res.inputProof.startsWith('0x')
            ? Math.max(0, Math.floor((res.inputProof.length - 2) / 2))
            : 0;
        fheTelemetry.finishEncrypt(gameId, proofBytes, res.handles);
        return res;
      } catch (err) {
        fheTelemetry.failRun(
          gameId,
          err instanceof Error ? err.message : 'Local TFHE ZKPoK encryption failed.',
        );
        throw err;
      }
    },
    [getActiveSigner],
  );

  const liveWriteGame = useCallback(
    async (
      gameId: GameId,
      functionName: string,
      args: readonly unknown[] = [],
      onStatus?: (msg: string) => void,
    ): Promise<Hex> => {
      const actor = getActiveSigner();
      if (!actor) throw new Error('Connect a wallet to send Sepolia transactions.');

      fheTelemetry.startSubmit(gameId, functionName);
      try {
        await ensureSponsoredGasFor(actor, actor.address, onStatus);
        // LiarsDice solo-bot branches on `block.prevrandao` inside placeBid: a raise costs
        // ~160k gas but a bot LIAR call runs the full FHE dice count (~2.7M gas).
        const minGas =
          gameId === 'liars-dice' && functionName === 'placeBid' ? 3_500_000n : undefined;
        const { hash } = await writeContractAndWaitReliable(actor, {
          address: LIVE_ADDRESSES.games[gameId],
          abi: GAME_ABI_MAP[gameId],
          functionName,
          args,
          retryOnReplicaLag: true,
          minGas,
          onTxHash: (txHash) => {
            fheTelemetry.attachTxHash(gameId, functionName, txHash);
          },
        });
        fheTelemetry.finishSubmit(gameId, functionName, hash);

        // Refresh signer ETH balance quietly in background
        void getSepoliaPublicClient()
          .getBalance({ address: actor.address })
          .then((wei) => {
            const eth = Math.round(Number(formatEther(wei)) * 100000) / 100000;
            if (actor.address.toLowerCase() === ownerSignerRef.current?.address.toLowerCase()) {
              setEthBalance(eth);
            } else {
              setSessionEthBalance(eth);
            }
          })
          .catch(() => {});

        return hash;
      } catch (err) {
        fheTelemetry.failRun(
          gameId,
          err instanceof Error ? err.message : `Sepolia ${functionName}() failed.`,
        );
        throw err;
      }
    },
    [ensureSponsoredGasFor, getActiveSigner],
  );

  const liveReadGame = useCallback(
    async <T = unknown,>(
      gameId: GameId,
      functionName: string,
      args: readonly unknown[] = [],
    ): Promise<T> => {
      const client = getSepoliaPublicClient();
      const maxAttempts = 4;
      let lastErr: unknown = null;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          const result = await client.readContract({
            address: LIVE_ADDRESSES.games[gameId],
            abi: GAME_ABI_MAP[gameId],
            functionName,
            args,
          });
          return result as T;
        } catch (err) {
          lastErr = err;
          const lower = (err instanceof Error ? err.message : String(err)).toLowerCase();
          const retryable =
            lower.includes('notfound') ||
            lower.includes('gamenotsettled') ||
            lower.includes('header not found') ||
            lower.includes('http request failed') ||
            lower.includes('timeout');
          if (attempt < maxAttempts && retryable) {
            await new Promise((resolve) => setTimeout(resolve, 1_300 * attempt));
            continue;
          }
          throw err;
        }
      }
      throw lastErr;
    },
    [],
  );

  const liveUserDecrypt = useCallback(
    async (gameId: GameId, handle: Hex) => {
      const actor = getActiveSigner();
      if (!actor) throw new Error('Wallet signer unavailable for EIP-712 userDecrypt.');
      fheTelemetry.startPrivateDecrypt(gameId, [handle]);
      try {
        const res = await userDecryptLive(actor, handle, LIVE_ADDRESSES.games[gameId]);
        fheTelemetry.finishPrivateDecrypt(gameId);
        return res;
      } catch (err) {
        fheTelemetry.failRun(
          gameId,
          err instanceof Error ? err.message : 'EIP-712 userDecrypt failed.',
        );
        throw err;
      }
    },
    [getActiveSigner],
  );

  const liveUserDecryptBatch = useCallback(
    async (gameId: GameId, handles: readonly Hex[]) => {
      const actor = getActiveSigner();
      if (!actor) throw new Error('Wallet signer unavailable for EIP-712 userDecrypt.');
      const contractAddress = LIVE_ADDRESSES.games[gameId];
      fheTelemetry.startPrivateDecrypt(gameId, handles);
      try {
        const res = await userDecryptBatchLive(
          actor,
          handles.map((handle) => ({ handle, contractAddress })),
        );
        fheTelemetry.finishPrivateDecrypt(gameId);
        return res;
      } catch (err) {
        fheTelemetry.failRun(
          gameId,
          err instanceof Error ? err.message : 'EIP-712 batch userDecrypt failed.',
        );
        throw err;
      }
    },
    [getActiveSigner],
  );

  const livePollPublicDecrypt = useCallback(
    async (handles: readonly Hex[], onAttempt?: (attempt: number, max: number) => void) => {
      const actor = getActiveSigner();
      if (!actor) throw new Error('Wallet signer unavailable for KMS publicDecrypt.');
      const targetGameId = fheTelemetry.getLastGameId() ?? activeGameId;
      fheTelemetry.startPublicDecrypt(targetGameId, handles);
      try {
        const res = await pollPublicDecryptLive(actor, handles, {
          onAttempt: (attempt, max) => {
            fheTelemetry.updatePublicDecryptPoll(targetGameId, attempt, max);
            onAttempt?.(attempt, max);
          },
        });
        const sig =
          res.decryptionProof.length > 18
            ? `${res.decryptionProof.slice(0, 8)}...${res.decryptionProof.slice(-6)}`
            : res.decryptionProof;
        fheTelemetry.finishPublicDecrypt(targetGameId, sig);
        return res;
      } catch (err) {
        fheTelemetry.failRun(
          targetGameId,
          err instanceof Error ? err.message : 'Zama KMS publicDecrypt failed.',
        );
        throw err;
      }
    },
    [activeGameId, getActiveSigner],
  );

  // ============================================================================
  // Ledger Wager & Settlement Recording (Supports Practice & Live Sepolia!)
  // ============================================================================

  const placeWager = useCallback(
    (
      gameId: GameId,
      amount: number,
      fheType: string,
      secretLabel: string,
      options?: { handle?: string; txHash?: string; skipBalanceCheck?: boolean },
    ): WagerReceipt | null => {
      if (networkMode === 'sepolia') {
        if (!walletConnected) {
          setConnectModalReason('Create a gas-free wallet or connect MetaMask to wager on Sepolia.');
          setConnectModalOpen(true);
          return null;
        }
        if (wrongNetwork) {
          setWalletDrawerTab('deposit');
          setWalletDrawerOpen(true);
          return null;
        }
      }

      const cleanAmount = roundCurrency(amount);
      if (
        !options?.skipBalanceCheck &&
        (!Number.isFinite(cleanAmount) || cleanAmount <= 0 || cleanAmount > balance)
      ) {
        return null;
      }

      const game = GAMES_BY_ID[gameId];
      const timestamp = Date.now();
      const roundId = `rnd-${timestamp.toString(36).slice(-5)}-${Math.floor(Math.random() * 900 + 100)}`;
      const handle = options?.handle || generateCipherHandle(32);
      const txHash = options?.txHash || generateCipherHandle(32);

      if (networkMode === 'sepolia' && walletConnected) {
        setSepoliaBalance((prev) => roundCurrency(Math.max(0, prev - cleanAmount)));
        setBalanceLastSyncedAt(timestamp);
      } else {
        setPracticeBalance((prev) => roundCurrency(Math.max(0, prev - cleanAmount)));
      }
      setRecentGames((prev) => [gameId, ...prev.filter((id) => id !== gameId)].slice(0, 8));

      const xrayEntry: XRayEntry = {
        id: `xray-${timestamp}-${Math.random().toString(36).slice(2, 7)}`,
        roundId,
        gameId,
        gameName: game.name,
        fheType: fheType || game.fheType,
        secretLabel: secretLabel || 'Encrypted Game State',
        handle,
        decryptedValue: null,
        proofSignature: null,
        status: 'encrypted',
        network: networkMode,
        timestamp,
        txHash: options?.txHash,
      };

      setXrayFeed((prev) => [xrayEntry, ...prev].slice(0, MAX_STORED_XRAY));
      playSound('chip', soundOn);

      return {
        roundId,
        gameId,
        wager: cleanAmount,
        fheType: xrayEntry.fheType,
        secretLabel: xrayEntry.secretLabel,
        handle,
        txHash,
        timestamp,
      };
    },
    [balance, networkMode, soundOn, walletConnected, wrongNetwork],
  );

  const settleWager = useCallback(
    (
      gameId: GameId,
      wager: number,
      payout: number,
      outcome: WagerOutcome,
      handles?: SettleHandlesArg,
      options?: { txHash?: string; skipBalanceCredit?: boolean },
    ) => {
      const cleanWager = roundCurrency(Math.max(0, wager));
      const cleanPayout = roundCurrency(Math.max(0, payout));
      const profit = roundCurrency(cleanPayout - cleanWager);
      const multiplier = cleanWager > 0 ? Math.round((cleanPayout / cleanWager) * 100) / 100 : 0;
      const game = GAMES_BY_ID[gameId];
      const timestamp = Date.now();

      if (cleanPayout > 0 && !options?.skipBalanceCredit) {
        if (networkMode === 'sepolia' && walletConnected) {
          setSepoliaBalance((prev) => roundCurrency(prev + cleanPayout));
          setBalanceLastSyncedAt(timestamp);
        } else {
          setPracticeBalance((prev) => roundCurrency(prev + cleanPayout));
        }
      }

      const normalizedDetails: SettleHandleDetail[] = [];
      if (typeof handles === 'string') {
        normalizedDetails.push({ decryptedValue: handles });
      } else if (Array.isArray(handles)) {
        for (const item of handles) {
          if (typeof item === 'string') {
            if (item.startsWith('0x') && item.length >= 18) {
              normalizedDetails.push({
                handle: item,
                decryptedValue:
                  outcome === 'win'
                    ? `Settled ${multiplier.toFixed(2)}x (${cleanPayout.toFixed(2)} cUSDT)`
                    : outcome === 'push'
                      ? 'Push (Stake Refunded)'
                      : 'Settled 0.00x',
              });
            } else {
              normalizedDetails.push({ decryptedValue: item });
            }
          } else if (item && typeof item === 'object') {
            normalizedDetails.push(item);
          }
        }
      } else if (handles && typeof handles === 'object') {
        normalizedDetails.push(handles);
      }

      const txHash = options?.txHash || normalizedDetails[0]?.txHash || generateCipherHandle(32);
      const proofSig =
        normalizedDetails[0]?.proofSignature || truncateHex(txHash, 8, 6);

      let primaryHandle =
        normalizedDetails[0]?.handle && normalizedDetails[0].handle.startsWith('0x')
          ? normalizedDetails[0].handle
          : generateCipherHandle(32);

      setXrayFeed((prev) => {
        const next = [...prev];
        const targetRoundId = normalizedDetails[0]?.roundId;
        const targetHandle = normalizedDetails[0]?.handle;
        let pendingIndex = targetRoundId
          ? next.findIndex(
              (entry) =>
                entry.gameId === gameId &&
                entry.status !== 'verified' &&
                entry.roundId === targetRoundId,
            )
          : -1;
        if (pendingIndex < 0 && targetHandle) {
          pendingIndex = next.findIndex(
            (entry) =>
              entry.gameId === gameId &&
              entry.status !== 'verified' &&
              entry.handle.toLowerCase() === targetHandle.toLowerCase(),
          );
        }
        if (pendingIndex < 0) {
          pendingIndex = next.findIndex(
            (entry) => entry.gameId === gameId && entry.status !== 'verified',
          );
        }

        const defaultDecrypted =
          normalizedDetails[0]?.decryptedValue ??
          (outcome === 'win'
            ? `Payout ${cleanPayout.toFixed(2)} cUSDT (${multiplier.toFixed(2)}x)`
            : outcome === 'push'
              ? `Push (${cleanPayout.toFixed(2)} cUSDT returned)`
              : `No payout (0.00x)`);

        if (pendingIndex >= 0) {
          const existing = next[pendingIndex];
          primaryHandle = normalizedDetails[0]?.handle || existing.handle;
          next[pendingIndex] = {
            ...existing,
            handle: primaryHandle,
            fheType: normalizedDetails[0]?.fheType || existing.fheType,
            secretLabel: normalizedDetails[0]?.secretLabel || existing.secretLabel,
            decryptedValue: defaultDecrypted,
            proofSignature: proofSig,
            status: 'verified',
            timestamp,
            txHash,
          };

          // Only sweep additional secondary leg entries in Practice mode (e.g. Blackjack Double / TCP Play).
          // Never overwrite an older orphaned live Sepolia round's unverified handle with another round's proof.
          if (existing.network !== 'sepolia') {
            for (let j = 0; j < next.length; j += 1) {
              if (
                j !== pendingIndex &&
                next[j].gameId === gameId &&
                next[j].network !== 'sepolia' &&
                next[j].status !== 'verified'
              ) {
                next[j] = {
                  ...next[j],
                  decryptedValue: defaultDecrypted,
                  proofSignature: proofSig,
                  status: 'verified',
                  timestamp,
                  txHash,
                };
              }
            }
          }

          for (let i = 1; i < normalizedDetails.length; i += 1) {
            const extra = normalizedDetails[i];
            next.unshift({
              id: `xray-${timestamp}-${i}-${Math.random().toString(36).slice(2, 6)}`,
              roundId: extra.roundId || existing.roundId,
              gameId,
              gameName: game.name,
              fheType: extra.fheType || game.fheType,
              secretLabel: extra.secretLabel || 'KMS Decrypted Output',
              handle: extra.handle || generateCipherHandle(32),
              decryptedValue: extra.decryptedValue,
              proofSignature: extra.proofSignature || proofSig,
              status: 'verified',
              network: networkMode,
              timestamp,
              txHash: extra.txHash || txHash,
            });
          }
        } else {
          const itemsToAdd =
            normalizedDetails.length > 0
              ? normalizedDetails
              : [{ decryptedValue: defaultDecrypted }];
          itemsToAdd.forEach((detail, idx) => {
            const h = detail.handle || (idx === 0 ? primaryHandle : generateCipherHandle(32));
            if (idx === 0) primaryHandle = h;
            next.unshift({
              id: `xray-${timestamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
              roundId: detail.roundId || `rnd-${timestamp.toString(36).slice(-5)}`,
              gameId,
              gameName: game.name,
              fheType: detail.fheType || game.fheType,
              secretLabel: detail.secretLabel || 'KMS Proof Settlement',
              handle: h,
              decryptedValue: detail.decryptedValue,
              proofSignature: detail.proofSignature || proofSig,
              status: 'verified',
              network: networkMode,
              timestamp,
              txHash: detail.txHash || txHash,
            });
          });
        }

        return next.slice(0, MAX_STORED_XRAY);
      });

      const tapeEntry: TapeEntry = {
        id: `tape-${timestamp}-${Math.random().toString(36).slice(2, 6)}`,
        gameId,
        gameName: game.name,
        player: 'You',
        wager: cleanWager,
        multiplier,
        payout: cleanPayout,
        profit,
        outcome,
        fheType: normalizedDetails[0]?.fheType || game.fheType,
        handle: primaryHandle,
        txHash,
        network: networkMode,
        timestamp,
      };

      setLiveTape((prev) => [tapeEntry, ...prev].slice(0, MAX_STORED_BETS));

      if (outcome === 'win') {
        playSound(multiplier >= 3 ? 'bigWin' : 'win', soundOn);
      } else if (outcome === 'push') {
        playSound('reveal', soundOn);
      } else {
        playSound('loss', soundOn);
      }

      // Silently resync exact decrypted on-chain cUSDT balance for inbuilt wallets after live settlement
      if (networkMode === 'sepolia' && walletConnected && ownerSignerRef.current?.isLocal) {
        void refreshLiveAccount({ decryptBalance: true }).catch(() => {});
      }
    },
    [networkMode, refreshLiveAccount, soundOn, walletConnected],
  );

  // ============================================================================
  // Preferences, Mode Switching & Overlays
  // ============================================================================

  const sessionNetPnl = useMemo(() => {
    let sum = 0;
    for (const entry of liveTape) {
      if (entry.player === 'You') sum += entry.profit;
    }
    return Math.round(sum * 100) / 100;
  }, [liveTape]);

  const lossLimitExceeded = lossLimit !== null && sessionNetPnl <= -lossLimit;

  const setSfxVolume = useCallback((volume: number) => {
    const clamped = Math.max(0, Math.min(1, Math.round(volume * 100) / 100));
    setSfxVolumeState(clamped);
    applyAudioSfxVolume(clamped);
  }, []);

  const setReducedMotionPref = useCallback((enabled: boolean) => {
    setReducedMotionPrefState(enabled);
  }, []);

  const setHideBalanceOnLoad = useCallback((enabled: boolean) => {
    setHideBalanceOnLoadState(enabled);
  }, []);

  const setHotkeysEnabled = useCallback((enabled: boolean) => {
    setHotkeysEnabledState(enabled);
  }, []);

  const setLossLimit = useCallback((limit: number | null) => {
    const next = limit !== null && Number.isFinite(limit) && limit > 0 ? Math.round(limit) : null;
    setLossLimitState(next);
    setLossLimitAlertDismissed(false);
  }, []);

  const dismissLossLimitAlert = useCallback(() => setLossLimitAlertDismissed(true), []);

  const playSfx = useCallback((effect: SoundEffect) => playSound(effect, soundOn), [soundOn]);

  const resetPracticeBalance = useCallback(() => {
    setPracticeBalance(1000.0);
    playSound('reveal', soundOn);
  }, [soundOn]);

  const toggleBalanceHidden = useCallback(() => {
    setBalanceHidden((prev) => !prev);
    playSound('toggle', soundOn);
  }, [soundOn]);

  const openConnectModal = useCallback(
    (reason: string | null = null) => {
      setXrayDrawerOpen(false);
      setCommandSearchOpen(false);
      setMobileNavOpen(false);
      setLastWalletError(null);
      setConnectModalReason(reason);
      setConnectModalOpen(true);
      playSound('click', soundOn);
    },
    [soundOn],
  );

  const closeConnectModal = useCallback(() => {
    setConnectModalOpen(false);
    setConnectModalReason(null);
  }, []);

  const setWalletMode = useCallback(
    (mode: WalletMode) => {
      if (!walletConnected) {
        openConnectModal('Connect or create a wallet to configure Sepolia signing.');
        return;
      }
      if (walletKind === 'inbuilt') {
        setWalletModeState('direct');
        return;
      }
      if (mode === 'session') {
        if (sessionActive) {
          setWalletModeState('session');
          playSound('toggle', soundOn);
        } else {
          void activateSession();
        }
      } else {
        setWalletModeState('direct');
        playSound('toggle', soundOn);
      }
    },
    [activateSession, openConnectModal, sessionActive, soundOn, walletConnected, walletKind],
  );

  const setNetworkMode = useCallback(
    (mode: NetworkMode) => {
      if (mode === 'sepolia' && !walletConnected) {
        openConnectModal('Create an instant gas-free wallet or connect MetaMask for live Sepolia.');
        return;
      }
      setNetworkModeState(mode);
      playSound('toggle', soundOn);
    },
    [openConnectModal, soundOn, walletConnected],
  );

  const openGame = useCallback(
    (gameId: GameId) => {
      setActiveGameId(gameId);
      setActivePage(null);
      setHelpFocusGameId(null);
      setMobileNavOpen(false);
      setRecentGames((prev) => [gameId, ...prev.filter((id) => id !== gameId)].slice(0, 8));
      if (typeof window !== 'undefined' && window.location.hash !== `#/${gameId}`) {
        window.history.pushState(null, '', `#/${gameId}`);
      }
      playSound('click', soundOn);
    },
    [soundOn],
  );

  const openPage = useCallback(
    (page: InfoPageId, focusGameId?: GameId | null) => {
      const nextFocus = page === 'help' ? focusGameId ?? null : null;
      setActiveGameId(null);
      setActivePage(page);
      setHelpFocusGameId(nextFocus);
      setMobileNavOpen(false);
      const targetHash = nextFocus ? `#/${page}/${nextFocus}` : `#/${page}`;
      if (typeof window !== 'undefined' && window.location.hash !== targetHash) {
        window.history.pushState(null, '', targetHash);
      }
      playSound('click', soundOn);
    },
    [soundOn],
  );

  const openLobby = useCallback(() => {
    setActiveGameId(null);
    setActivePage(null);
    setHelpFocusGameId(null);
    setMobileNavOpen(false);
    if (typeof window !== 'undefined' && window.location.hash) {
      window.history.pushState(null, '', '#');
    }
    playSound('click', soundOn);
  }, [soundOn]);

  const toggleFavorite = useCallback(
    (gameId: GameId) => {
      setFavorites((prev) =>
        prev.includes(gameId) ? prev.filter((id) => id !== gameId) : [gameId, ...prev],
      );
      playSound('toggle', soundOn);
    },
    [soundOn],
  );

  const isFavorite = useCallback((gameId: GameId) => favorites.includes(gameId), [favorites]);

  const toggleSound = useCallback(() => {
    setSoundOn((prev) => {
      const next = !prev;
      if (next) playSound('toggle', true);
      return next;
    });
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => !prev);
    playSound('click', soundOn);
  }, [soundOn]);

  const openWalletDrawer = useCallback(
    (tab: WalletDrawerTab = 'deposit') => {
      setXrayDrawerOpen(false);
      setWalletDrawerTab(tab);
      setWalletDrawerOpen(true);
      playSound('click', soundOn);
    },
    [soundOn],
  );

  const closeWalletDrawer = useCallback(() => setWalletDrawerOpen(false), []);

  const openXrayDrawer = useCallback(
    (gameId?: XRaySourceId | 'all') => {
      setWalletDrawerOpen(false);
      if (gameId !== undefined) setXrayFilterGameId(gameId);
      setXrayDrawerOpen(true);
      playSound('cipher', soundOn);
    },
    [soundOn],
  );

  const closeXrayDrawer = useCallback(() => setXrayDrawerOpen(false), []);
  const openCommandSearch = useCallback(() => {
    setCommandSearchOpen(true);
    playSound('click', soundOn);
  }, [soundOn]);
  const closeCommandSearch = useCallback(() => setCommandSearchOpen(false), []);
  const openMobileNav = useCallback(() => {
    setMobileNavOpen(true);
    playSound('click', soundOn);
  }, [soundOn]);
  const closeMobileNav = useCallback(() => setMobileNavOpen(false), []);
  const toggleMobileNav = useCallback(() => {
    setMobileNavOpen((prev) => !prev);
    playSound('click', soundOn);
  }, [soundOn]);
  const openPreferences = useCallback(() => {
    setPreferencesOpen(true);
    setMobileNavOpen(false);
    playSound('click', soundOn);
  }, [soundOn]);
  const closePreferences = useCallback(() => setPreferencesOpen(false), []);

  const formatCUSDT = useCallback(
    (amount: number, options?: { hideable?: boolean; showSign?: boolean }) => {
      if (options?.hideable) {
        if (networkMode === 'sepolia' && walletConnected && !balanceDecrypted) {
          return 'Sealed';
        }
        if (balanceHidden) {
          return '••••••';
        }
      }
      const abs = Math.abs(amount).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      if (options?.showSign) {
        if (amount > 0) return `+${abs}`;
        if (amount < 0) return `-${abs}`;
      }
      return amount < 0 ? `-${abs}` : abs;
    },
    [balanceDecrypted, balanceHidden, networkMode, walletConnected],
  );

  const value = useMemo<CasinoStoreValue>(
    () => ({
      balance,
      practiceBalance,
      sepoliaBalance,
      cusdtBalanceHandle,
      unshieldedUsdt,
      ethBalance,
      sessionEthBalance,
      balanceHidden,
      balanceDecrypted,
      balanceDecrypting,
      balanceLastSyncedAt,
      walletConnected,
      walletKind,
      isLiveSepolia,
      connectedWallet,
      walletAddress,
      activeChainId,
      wrongNetwork,
      switchingNetwork,
      operatorApproved,
      operatorApproving,
      walletMode,
      networkMode,
      sessionActive,
      sessionAuthorizing,
      sessionAddress,
      sessionExpiresAt,
      storedInbuiltWallet,
      inbuiltPrivateKey,
      inbuiltBackedUp,
      inbuiltEncrypted,
      sponsorStatus,
      sponsoringGas,
      liveBusyLabel,
      lastWalletError,
      clearWalletError,
      soundOn,
      sfxVolume,
      reducedMotionPref,
      hideBalanceOnLoad,
      hotkeysEnabled,
      lossLimit,
      sessionNetPnl,
      lossLimitExceeded,
      lossLimitAlertDismissed,
      activeGameId,
      activePage,
      helpFocusGameId,
      favorites,
      recentGames,
      liveTape,
      xrayFeed,
      sidebarCollapsed,
      mobileNavOpen,
      connectModalOpen,
      connectModalReason,
      walletDrawerOpen,
      walletDrawerTab,
      xrayDrawerOpen,
      xrayFilterGameId,
      commandSearchOpen,
      preferencesOpen,
      placeWager,
      settleWager,
      ensureLiveReadyForWager,
      liveEncryptBatch,
      liveWriteGame,
      liveReadGame,
      liveUserDecrypt,
      liveUserDecryptBatch,
      livePollPublicDecrypt,
      refreshLiveAccount,
      createInbuiltWallet,
      importInbuiltWallet,
      unlockInbuiltWallet,
      lockInbuiltWallet,
      updateInbuiltPassphrase,
      markInbuiltBackedUp,
      downloadInbuiltBackup,
      burnInbuiltWallet,
      connectWallet,
      disconnectWallet,
      switchToSepolia,
      requestGasTopUp,
      refreshSponsorStatus,
      approveOperator,
      revealEncryptedBalance,
      resyncEncryptedBalance,
      sealEncryptedBalance,
      depositFaucet,
      wrapPublicUsdt,
      unshieldFunds,
      resetPracticeBalance,
      toggleBalanceHidden,
      setWalletMode,
      setNetworkMode,
      activateSession,
      topUpSessionGas,
      revokeAndSweepSession,
      revokeSession,
      toggleSound,
      setSfxVolume,
      setReducedMotionPref,
      setHideBalanceOnLoad,
      setHotkeysEnabled,
      setLossLimit,
      dismissLossLimitAlert,
      playSfx,
      openGame,
      openPage,
      openLobby,
      toggleFavorite,
      isFavorite,
      setSidebarCollapsed,
      toggleSidebar,
      openMobileNav,
      closeMobileNav,
      toggleMobileNav,
      openConnectModal,
      closeConnectModal,
      openWalletDrawer,
      closeWalletDrawer,
      setWalletDrawerTab,
      openXrayDrawer,
      closeXrayDrawer,
      setXrayFilterGameId,
      openCommandSearch,
      closeCommandSearch,
      openPreferences,
      closePreferences,
      formatCUSDT,
    }),
    [
      balance,
      practiceBalance,
      sepoliaBalance,
      cusdtBalanceHandle,
      unshieldedUsdt,
      ethBalance,
      sessionEthBalance,
      balanceHidden,
      balanceDecrypted,
      balanceDecrypting,
      balanceLastSyncedAt,
      walletConnected,
      walletKind,
      isLiveSepolia,
      connectedWallet,
      walletAddress,
      activeChainId,
      wrongNetwork,
      switchingNetwork,
      operatorApproved,
      operatorApproving,
      walletMode,
      networkMode,
      sessionActive,
      sessionAuthorizing,
      sessionAddress,
      sessionExpiresAt,
      storedInbuiltWallet,
      inbuiltPrivateKey,
      inbuiltBackedUp,
      inbuiltEncrypted,
      sponsorStatus,
      sponsoringGas,
      liveBusyLabel,
      lastWalletError,
      clearWalletError,
      soundOn,
      sfxVolume,
      reducedMotionPref,
      hideBalanceOnLoad,
      hotkeysEnabled,
      lossLimit,
      sessionNetPnl,
      lossLimitExceeded,
      lossLimitAlertDismissed,
      activeGameId,
      activePage,
      helpFocusGameId,
      favorites,
      recentGames,
      liveTape,
      xrayFeed,
      sidebarCollapsed,
      mobileNavOpen,
      connectModalOpen,
      connectModalReason,
      walletDrawerOpen,
      walletDrawerTab,
      xrayDrawerOpen,
      xrayFilterGameId,
      commandSearchOpen,
      preferencesOpen,
      placeWager,
      settleWager,
      ensureLiveReadyForWager,
      liveEncryptBatch,
      liveWriteGame,
      liveReadGame,
      liveUserDecrypt,
      liveUserDecryptBatch,
      livePollPublicDecrypt,
      refreshLiveAccount,
      createInbuiltWallet,
      importInbuiltWallet,
      unlockInbuiltWallet,
      lockInbuiltWallet,
      updateInbuiltPassphrase,
      markInbuiltBackedUp,
      downloadInbuiltBackup,
      burnInbuiltWallet,
      connectWallet,
      disconnectWallet,
      switchToSepolia,
      requestGasTopUp,
      refreshSponsorStatus,
      approveOperator,
      revealEncryptedBalance,
      resyncEncryptedBalance,
      sealEncryptedBalance,
      depositFaucet,
      wrapPublicUsdt,
      unshieldFunds,
      resetPracticeBalance,
      toggleBalanceHidden,
      setWalletMode,
      setNetworkMode,
      activateSession,
      topUpSessionGas,
      revokeAndSweepSession,
      revokeSession,
      toggleSound,
      setSfxVolume,
      setReducedMotionPref,
      setHideBalanceOnLoad,
      setHotkeysEnabled,
      setLossLimit,
      dismissLossLimitAlert,
      playSfx,
      openGame,
      openPage,
      openLobby,
      toggleFavorite,
      isFavorite,
      toggleSidebar,
      openMobileNav,
      closeMobileNav,
      toggleMobileNav,
      openConnectModal,
      closeConnectModal,
      openWalletDrawer,
      closeWalletDrawer,
      openXrayDrawer,
      closeXrayDrawer,
      openCommandSearch,
      closeCommandSearch,
      openPreferences,
      closePreferences,
      formatCUSDT,
    ],
  );

  return <CasinoStoreContext.Provider value={value}>{children}</CasinoStoreContext.Provider>;
}

export function useCasino(): CasinoStoreValue {
  const ctx = useContext(CasinoStoreContext);
  if (!ctx) {
    throw new Error('useCasino must be used inside <CasinoProvider>');
  }
  return ctx;
}
