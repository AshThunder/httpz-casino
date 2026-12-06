import type { Abi, Address, Hex, PublicClient, WalletClient } from 'viem'
import type { GameKey } from '@/config/contracts'

export type WalletMode = 'session' | 'guest' | 'direct'

export type FheValueType = 'euint64' | 'euint32' | 'euint16' | 'euint8' | 'ebool'

export type CiphertextCategory = 'balance' | GameKey

export interface CiphertextRecord {
  id: string
  label: string
  category: CiphertextCategory
  handle: Hex
  fheType: FheValueType
  decryptedValue?: string
  txHash?: Hex
  contractAddress?: Address
  calldataPreview?: string
  timestamp: number
  mode: 'live' | 'simulation'
}

export interface WriteGameTxRequest {
  address: Address
  abi: Abi
  functionName: string
  args?: readonly unknown[]
  value?: bigint
}

export interface WriteGameTxResult {
  hash: Hex
  simulated: boolean
}

export interface SalonWalletContextValue {
  /** Active wallet mode ("session" | "guest" | "direct"). */
  mode: WalletMode
  setMode: (mode: WalletMode) => void

  /** Primary player address (main wallet in session/direct mode, burner in guest mode). */
  address: Address | undefined
  /**
   * Active transaction signing address (`msg.sender` on-chain):
   * `sessionAccount.address` in active session mode, `guestAccount.address` in guest mode,
   * or connected `owner` in direct mode. Always used as ZKPoK `userAddress` for FHE inputs.
   */
  actorAddress: Address | undefined
  /** Active viem WalletClient backing `actorAddress` (local burner/session or injected wagmi). */
  activeWalletClient: WalletClient | undefined
  /** Shared viem PublicClient for reading contract views & transaction receipts. */
  publicClient: PublicClient
  /** Ephemeral session key address (only populated in session mode). */
  sessionAddress: Address | undefined
  /** Whether a zero-popup session key is currently registered & active. */
  isSessionActive: boolean
  /** Session expiry unix timestamp in seconds, if active. */
  sessionExpiry: number | null
  /** Whether the user is currently in zero-friction Demo/Simulation mode. */
  isSimulationMode: boolean
  /** Whether MetaMask / injected wallet is connected. */
  isConnected: boolean
  /** Active chain ID (11155111 Sepolia or 31337 Hardhat). */
  chainId: number
  /** Native ETH balance (in wei) of the active signing address. */
  ethBalanceWei: bigint

  /** Encrypted cUSDT balance handle (bytes32) shown in X-Ray. */
  balanceHandle: Hex
  /** Decrypted cUSDT balance (whole cUSDT units, e.g. 1000). */
  balance: number
  /** Whether the balance is currently revealed in the header. */
  balanceRevealed: boolean
  setBalanceRevealed: (revealed: boolean) => void
  toggleBalanceRevealed: () => void

  /** Actions */
  connectInjected: () => Promise<void>
  disconnectWallet: () => void
  activateSession: (options?: { fundEth?: string; durationHours?: number }) => Promise<void>
  endSessionAndSweep: () => Promise<void>
  initGuestWallet: () => Address
  exportGuestPrivateKey: () => Hex | null
  claimFaucet: () => Promise<void>
  unshieldChips: (amount: number) => Promise<Hex | null>
  refreshBalance: () => Promise<void>
  refreshBalanceHandle: () => Promise<Hex | null>
  decryptLiveBalance: () => Promise<number | null>
  isDecryptingBalance: boolean
  debitBalance: (amount: number, reason?: string) => void
  creditBalance: (amount: number, reason?: string) => void

  /** Execute a game contract write transaction (0 popups in Session/Guest mode). */
  writeGameTx: (request: WriteGameTxRequest) => Promise<WriteGameTxResult>

  /** Live Ciphertext X-Ray telemetry shared across header, drawer, and all 11 tables. */
  xrayRecords: readonly CiphertextRecord[]
  recordCiphertext: (
    entry: Omit<CiphertextRecord, 'id' | 'timestamp' | 'mode'> & {
      mode?: 'live' | 'simulation'
    },
  ) => CiphertextRecord
  updateCiphertextDecryption: (handle: Hex, decryptedValue: string) => void
  clearCiphertexts: () => void

  /** Busy / loading states */
  isBusy: boolean
  busyLabel: string | null
}

export interface EncryptedScalarResult {
  handle: Hex
  inputProof: Hex
  fheType: FheValueType
  simulated: boolean
}

export type EncryptBatchSpec =
  | {
      type: 'euint64'
      value: bigint | number
      label?: string
      category?: CiphertextCategory
    }
  | {
      type: 'euint32'
      value: number
      label?: string
      category?: CiphertextCategory
    }
  | {
      type: 'euint16'
      value: number
      label?: string
      category?: CiphertextCategory
    }
  | {
      type: 'euint8'
      value: number
      label?: string
      category?: CiphertextCategory
    }
  | {
      type: 'ebool'
      value: boolean
      label?: string
      category?: CiphertextCategory
    }

export interface EncryptedBatchResult {
  handles: Hex[]
  inputProof: Hex
  simulated: boolean
}

export interface PublicDecryptResult {
  clearValues: Record<Hex, bigint | boolean | string>
  abiEncodedClearValues: Hex
  decryptionProof: Hex
  simulated: boolean
}

export interface UseFhevmReturn {
  isReady: boolean
  isSimulation: boolean
  status: 'idle' | 'initializing' | 'ready' | 'simulation' | 'error'
  error: string | null

  encrypt64: (
    value: bigint | number,
    contractAddress: Address,
    label?: string,
    category?: CiphertextCategory,
  ) => Promise<EncryptedScalarResult>
  encrypt16: (
    value: number,
    contractAddress: Address,
    label?: string,
    category?: CiphertextCategory,
  ) => Promise<EncryptedScalarResult>
  encrypt8: (
    value: number,
    contractAddress: Address,
    label?: string,
    category?: CiphertextCategory,
  ) => Promise<EncryptedScalarResult>
  encryptBool: (
    value: boolean,
    contractAddress: Address,
    label?: string,
    category?: CiphertextCategory,
  ) => Promise<EncryptedScalarResult>

  /**
   * Encrypt multiple FHE inputs in a single batched ZKPoK call (`sdk.encrypt`),
   * returning all handles in order alongside one shared `inputProof` bound to
   * `(contractAddress, wallet.actorAddress)`.
   */
  encryptBatch: (
    specs: readonly EncryptBatchSpec[],
    contractAddress: Address,
    defaultCategory?: CiphertextCategory,
  ) => Promise<EncryptedBatchResult>

  /** Off-chain user decryption using the cached EIP-712 Salon Pass. */
  userDecrypt: (
    handle: Hex,
    contractAddress: Address,
    fallbackPlaintext?: string | number | bigint | boolean,
  ) => Promise<bigint | boolean | string>

  /** 3-step KMS public decryption returning clearValues + ABI-encoded bytes + KMS proof. */
  publicDecrypt: (
    handles: readonly Hex[],
    fallbackValues?: readonly (bigint | boolean | number)[],
  ) => Promise<PublicDecryptResult>

  /** Convenience helper to register an on-chain/simulated ciphertext handle into X-Ray. */
  recordCiphertext: SalonWalletContextValue['recordCiphertext']

  /** Read on-chain cUSDT ciphertext handle (`confidentialBalanceOf(owner)`). */
  refreshBalanceHandle: SalonWalletContextValue['refreshBalanceHandle']

  /** Decrypt real on-chain cUSDT balance via EIP-712 Salon Pass and sync UI & X-Ray. */
  decryptLiveBalance: SalonWalletContextValue['decryptLiveBalance']
}

/**
 * Standard props passed to every table component in `src/games/<GameName>Table.tsx`.
 * Parallel table builders implement `React.FC<GameTableProps>` against this contract.
 */
export interface GameTableProps {
  wallet: SalonWalletContextValue
  fhevm: UseFhevmReturn
  onBack: () => void
  onOpenXRay: () => void
}
