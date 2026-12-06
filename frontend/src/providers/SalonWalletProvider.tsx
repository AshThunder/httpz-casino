import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  http,
  keccak256,
  maxUint256,
  parseEther,
  toHex,
  type Abi,
  type Address,
  type Hex,
  type WalletClient,
} from 'viem'
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'
import { hardhat as viemHardhat, sepolia as viemSepolia } from 'viem/chains'
import {
  WagmiProvider,
  createConfig as createWagmiConfig,
  useAccount,
  useConnect,
  useDisconnect,
  useWalletClient,
} from 'wagmi'
import { getWalletClient, switchChain } from 'wagmi/actions'
import { injected } from 'wagmi/connectors'
import {
  ACTIVE_CHAIN_ID,
  CASINO_VAULT_ABI,
  CONFIDENTIAL_CHIP_ABI,
  CONTRACT_ADDRESSES,
  HARDHAT_CHAIN_ID,
  NETWORKS,
  SEPOLIA_CHAIN_ID,
  UNDERLYING_ERC20_ABI,
  ZERO_HANDLE,
  areCoreContractsDeployed,
  isZeroAddress,
} from '@/config/contracts'
import type {
  CiphertextCategory,
  CiphertextRecord,
  EncryptedScalarResult,
  SalonWalletContextValue,
  WalletMode,
  WriteGameTxRequest,
  WriteGameTxResult,
} from '@/games/types'
import type { ZamaSDK } from '@zama-fhe/sdk'
import { toast } from '@/lib/toast'
import { play } from '@/lib/sfx'

const CUSDT_UNWRAP_ABI = [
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
] as const satisfies Abi

export interface FhevmWalletBridge {
  userDecrypt: (
    handle: Hex,
    contractAddress: Address,
    fallbackPlaintext?: string | number | bigint | boolean,
  ) => Promise<bigint | boolean | string>
  encrypt64: (
    value: bigint | number,
    contractAddress: Address,
    label?: string,
    category?: CiphertextCategory,
  ) => Promise<EncryptedScalarResult>
}

let activeFhevmBridge: FhevmWalletBridge | null = null

export function registerFhevmBridge(bridge: FhevmWalletBridge | null): void {
  activeFhevmBridge = bridge
}

const GUEST_PK_KEY = 'httpz_casino_guest_pk_v1'
const GUEST_BAL_KEY = 'httpz_casino_guest_bal_v1'
const SESSION_PK_KEY = 'httpz_casino_session_pk_v1'
const SESSION_EXPIRY_KEY = 'httpz_casino_session_exp_v1'
const WALLET_MODE_KEY = 'httpz_casino_wallet_mode_v1'

const DEFAULT_DEMO_BALANCE = 1000
const FAUCET_AMOUNT = 1000
const FAUCET_AMOUNT_UNITS = 1_000_000_000n // 1,000 cUSDT (6 decimals)

const wagmiConfig = createWagmiConfig({
  chains: [viemSepolia, viemHardhat],
  connectors: [injected()],
  transports: {
    [viemSepolia.id]: http(NETWORKS[SEPOLIA_CHAIN_ID].rpcUrl),
    [viemHardhat.id]: http(NETWORKS[HARDHAT_CHAIN_ID].rpcUrl),
  },
})

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
    },
  },
})

function activeViemChain() {
  return ACTIVE_CHAIN_ID === HARDHAT_CHAIN_ID ? viemHardhat : viemSepolia
}

function makeSimulatedHandle(seed: string): Hex {
  return keccak256(toHex(`httpz-casino:${seed}`))
}

function makeSimulatedTxHash(seed: string): Hex {
  return keccak256(toHex(`httpz-casino:tx:${seed}:${Date.now()}:${Math.random()}`))
}

function loadOrCreateGuestKey(): Hex {
  if (typeof window === 'undefined') return generatePrivateKey()
  const existing = window.localStorage.getItem(GUEST_PK_KEY)
  if (existing && /^0x[0-9a-fA-F]{64}$/.test(existing)) {
    return existing as Hex
  }
  const fresh = generatePrivateKey()
  window.localStorage.setItem(GUEST_PK_KEY, fresh)
  return fresh
}

function loadSessionKey(): Hex | null {
  if (typeof window === 'undefined') return null
  const existing = window.sessionStorage.getItem(SESSION_PK_KEY)
  if (existing && /^0x[0-9a-fA-F]{64}$/.test(existing)) {
    return existing as Hex
  }
  return null
}

function loadStoredMode(): WalletMode {
  if (typeof window === 'undefined') return 'guest'
  const saved = window.localStorage.getItem(WALLET_MODE_KEY)
  if (saved === 'session' || saved === 'guest' || saved === 'direct') {
    return saved
  }
  return 'guest'
}

function loadStoredDemoBalance(): number {
  if (typeof window === 'undefined') return DEFAULT_DEMO_BALANCE
  const raw = window.localStorage.getItem(GUEST_BAL_KEY)
  const parsed = raw ? Number(raw) : NaN
  if (Number.isFinite(parsed) && parsed >= 0) return parsed
  return DEFAULT_DEMO_BALANCE
}

const SalonWalletContext = createContext<SalonWalletContextValue | null>(null)

function SalonWalletInner({ children }: { children: ReactNode }) {
  const { address: injectedAddress, isConnected: isInjectedConnected, chainId: wagmiChainId } =
    useAccount()
  const { connectAsync, connectors } = useConnect()
  const { disconnect } = useDisconnect()
  const { data: wagmiWalletClient } = useWalletClient()

  const resolveInjectedWalletClient = useCallback(async (): Promise<WalletClient> => {
    if (wagmiWalletClient) return wagmiWalletClient
    try {
      if (wagmiChainId && wagmiChainId !== ACTIVE_CHAIN_ID) {
        await switchChain(wagmiConfig, { chainId: ACTIVE_CHAIN_ID })
      }
    } catch {
      // User may already be on Sepolia or switch via getWalletClient
    }
    try {
      const fresh = await getWalletClient(wagmiConfig, { chainId: ACTIVE_CHAIN_ID })
      if (fresh) return fresh
    } catch {
      // Fall through to helpful error
    }
    throw new Error('Switch MetaMask to Ethereum Sepolia (or reconnect in Cashier) to sign.')
  }, [wagmiWalletClient, wagmiChainId])

  const [mode, setModeState] = useState<WalletMode>(() => loadStoredMode())
  const [guestPk, setGuestPk] = useState<Hex>(() => loadOrCreateGuestKey())
  const [sessionPk, setSessionPk] = useState<Hex | null>(() => loadSessionKey())
  const [sessionExpiry, setSessionExpiry] = useState<number | null>(() => {
    if (typeof window === 'undefined') return null
    const raw = window.sessionStorage.getItem(SESSION_EXPIRY_KEY)
    const exp = raw ? Number(raw) : NaN
    return Number.isFinite(exp) && exp > Math.floor(Date.now() / 1000) ? exp : null
  })

  const [ethBalanceWei, setEthBalanceWei] = useState<bigint>(0n)
  const [balance, setBalance] = useState<number>(() => loadStoredDemoBalance())
  const [balanceHandle, setBalanceHandle] = useState<Hex>(() =>
    makeSimulatedHandle(`balance:${loadStoredDemoBalance()}`),
  )
  const [balanceRevealed, setBalanceRevealed] = useState<boolean>(true)
  const [isDecryptingBalance, setIsDecryptingBalance] = useState<boolean>(false)
  const [isBusy, setIsBusy] = useState<boolean>(false)
  const [busyLabel, setBusyLabel] = useState<string | null>(null)
  const ownerSdkRef = useRef<{ address: Address; sdk: ZamaSDK } | null>(null)

  const [xrayRecords, setXrayRecords] = useState<CiphertextRecord[]>(() => [
    {
      id: 'init-balance',
      label: 'cUSDT Confidential Balance',
      category: 'balance',
      handle: makeSimulatedHandle(`balance:${loadStoredDemoBalance()}`),
      fheType: 'euint64',
      decryptedValue: `${loadStoredDemoBalance().toLocaleString()} cUSDT`,
      contractAddress: CONTRACT_ADDRESSES.confidentialChip,
      timestamp: Date.now(),
      mode: 'simulation',
    },
  ])

  const guestAccount: PrivateKeyAccount = useMemo(() => privateKeyToAccount(guestPk), [guestPk])
  const sessionAccount: PrivateKeyAccount | null = useMemo(
    () => (sessionPk ? privateKeyToAccount(sessionPk) : null),
    [sessionPk],
  )

  const publicClient = useMemo(
    () =>
      createPublicClient({
        chain: activeViemChain(),
        transport: http(NETWORKS[ACTIVE_CHAIN_ID].rpcUrl),
      }),
    [],
  )

  const setMode = useCallback((next: WalletMode) => {
    setModeState(next)
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(WALLET_MODE_KEY, next)
    }
  }, [])

  const isSessionActive = Boolean(
    mode === 'session' &&
      sessionAccount &&
      sessionExpiry &&
      sessionExpiry > Math.floor(Date.now() / 1000),
  )

  const activeAddress: Address | undefined = useMemo(() => {
    if (mode === 'guest') return guestAccount.address
    return injectedAddress
  }, [mode, guestAccount.address, injectedAddress])

  const signingAddress: Address | undefined = useMemo(() => {
    if (mode === 'guest') return guestAccount.address
    if (mode === 'session' && isSessionActive && sessionAccount) return sessionAccount.address
    return injectedAddress
  }, [mode, guestAccount.address, isSessionActive, sessionAccount, injectedAddress])

  const guestWalletClient: WalletClient = useMemo(
    () =>
      createWalletClient({
        account: guestAccount,
        chain: activeViemChain(),
        transport: http(NETWORKS[ACTIVE_CHAIN_ID].rpcUrl),
      }),
    [guestAccount],
  )

  const sessionWalletClient: WalletClient | undefined = useMemo(
    () =>
      sessionAccount
        ? createWalletClient({
            account: sessionAccount,
            chain: activeViemChain(),
            transport: http(NETWORKS[ACTIVE_CHAIN_ID].rpcUrl),
          })
        : undefined,
    [sessionAccount],
  )

  const activeWalletClient: WalletClient | undefined = useMemo(() => {
    if (mode === 'guest') return guestWalletClient
    if (mode === 'session' && isSessionActive && sessionWalletClient) return sessionWalletClient
    return wagmiWalletClient
  }, [mode, guestWalletClient, isSessionActive, sessionWalletClient, wagmiWalletClient])

  const contractsDeployed = areCoreContractsDeployed()

  // Demo/Simulation mode activates seamlessly whenever contracts are not yet deployed,
  // or when Guest mode has 0 Sepolia ETH, or when Session/Direct has no connected wallet yet.
  const isSimulationMode = useMemo(() => {
    if (!contractsDeployed) return true
    if (mode === 'guest') return ethBalanceWei === 0n
    if (!isInjectedConnected) return true
    return false
  }, [contractsDeployed, mode, ethBalanceWei, isInjectedConnected])

  const recordCiphertext = useCallback(
    (
      entry: Omit<CiphertextRecord, 'id' | 'timestamp' | 'mode'> & {
        mode?: 'live' | 'simulation'
      },
    ): CiphertextRecord => {
      const rec: CiphertextRecord = {
        ...entry,
        id: `${entry.category}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        mode: entry.mode ?? (isSimulationMode ? 'simulation' : 'live'),
      }
      setXrayRecords((prev) => {
        const filtered = prev.filter((item) => item.handle !== rec.handle)
        return [rec, ...filtered].slice(0, 40)
      })
      return rec
    },
    [isSimulationMode],
  )

  const updateCiphertextDecryption = useCallback((handle: Hex, decryptedValue: string) => {
    setXrayRecords((prev) =>
      prev.map((item) =>
        item.handle.toLowerCase() === handle.toLowerCase() ? { ...item, decryptedValue } : item,
      ),
    )
  }, [])

  const clearCiphertexts = useCallback(() => {
    setXrayRecords([])
  }, [])

  // Persist demo balance
  useEffect(() => {
    if (typeof window !== 'undefined' && isSimulationMode) {
      window.localStorage.setItem(GUEST_BAL_KEY, String(balance))
    }
  }, [balance, isSimulationMode])

  // Poll native ETH balance for the active signing address
  useEffect(() => {
    let cancelled = false
    if (!signingAddress) {
      setEthBalanceWei(0n)
      return
    }
    publicClient
      .getBalance({ address: signingAddress })
      .then((wei) => {
        if (!cancelled) setEthBalanceWei(wei)
      })
      .catch(() => {
        if (!cancelled) setEthBalanceWei(0n)
      })
    return () => {
      cancelled = true
    }
  }, [publicClient, signingAddress])

  const getOwnerZamaSdk = useCallback(
    async (owner: Address, ownerClient: WalletClient): Promise<ZamaSDK> => {
      if (
        ownerSdkRef.current &&
        ownerSdkRef.current.address.toLowerCase() === owner.toLowerCase()
      ) {
        return ownerSdkRef.current.sdk
      }
      const [
        { ZamaSDK: ZamaSDKCtor, indexedDBStorage },
        { sepolia: zamaSepolia },
        { createConfig: createZamaViemConfig },
        { web: webRelayer },
      ] = await Promise.all([
        import('@zama-fhe/sdk'),
        import('@zama-fhe/sdk/chains'),
        import('@zama-fhe/sdk/viem'),
        import('@zama-fhe/sdk/web'),
      ])
      const config = createZamaViemConfig({
        chains: [zamaSepolia],
        publicClient,
        walletClient: ownerClient,
        relayers: {
          [zamaSepolia.id]: webRelayer({ offloadEncrypt: 'auto' }),
        },
        storage: indexedDBStorage,
      })
      const instance = new ZamaSDKCtor(config)
      ownerSdkRef.current = { address: owner, sdk: instance }
      return instance
    },
    [publicClient],
  )

  const refreshBalanceHandle = useCallback(async (): Promise<Hex | null> => {
    if (!activeAddress) return null
    if (isSimulationMode || isZeroAddress(CONTRACT_ADDRESSES.confidentialChip)) {
      const simHandle = makeSimulatedHandle(`balance:${activeAddress}:${balance}`)
      setBalanceHandle(simHandle)
      recordCiphertext({
        label: 'cUSDT Confidential Balance',
        category: 'balance',
        handle: simHandle,
        fheType: 'euint64',
        decryptedValue: `${balance.toLocaleString()} cUSDT`,
        contractAddress: CONTRACT_ADDRESSES.confidentialChip,
        mode: 'simulation',
      })
      return simHandle
    }

    try {
      const handle = (await publicClient.readContract({
        address: CONTRACT_ADDRESSES.confidentialChip,
        abi: CONFIDENTIAL_CHIP_ABI,
        functionName: 'confidentialBalanceOf',
        args: [activeAddress],
      })) as Hex
      const resolved = handle || ZERO_HANDLE
      setBalanceHandle(resolved)
      recordCiphertext({
        label: 'cUSDT Confidential Balance',
        category: 'balance',
        handle: resolved,
        fheType: 'euint64',
        decryptedValue: balanceRevealed ? `${balance.toLocaleString()} cUSDT` : undefined,
        contractAddress: CONTRACT_ADDRESSES.confidentialChip,
        mode: 'live',
      })
      return resolved
    } catch {
      // Fall back quietly to current state if RPC fails
      return null
    }
  }, [activeAddress, isSimulationMode, balance, publicClient, recordCiphertext, balanceRevealed])

  const refreshBalance = useCallback(async () => {
    await refreshBalanceHandle()
  }, [refreshBalanceHandle])

  const decryptLiveBalance = useCallback(async (): Promise<number | null> => {
    if (!activeAddress) {
      toast({
        kind: 'info',
        title: 'Connect a wallet first',
        body: 'Connect MetaMask or activate Guest Play to inspect your cUSDT balance.',
      })
      return null
    }

    if (isSimulationMode || isZeroAddress(CONTRACT_ADDRESSES.confidentialChip)) {
      await refreshBalanceHandle()
      setBalanceRevealed(true)
      play('chip', 0.25)
      toast({
        kind: 'info',
        title: 'Salon Preview Balance',
        body: `${balance.toLocaleString()} cUSDT (simulated local bankroll).`,
      })
      return balance
    }

    setIsDecryptingBalance(true)
    try {
      const handle = await refreshBalanceHandle()
      if (!handle) {
        throw new Error('Unable to read confidentialBalanceOf(owner) from Sepolia.')
      }

      // Uninitialized FHEVM euint64 handle is bytes32(0) -> balance is 0 cUSDT
      if (handle.toLowerCase() === ZERO_HANDLE.toLowerCase()) {
        setBalance(0)
        setBalanceRevealed(true)
        recordCiphertext({
          label: 'cUSDT Live Balance (Decrypted)',
          category: 'balance',
          handle,
          fheType: 'euint64',
          decryptedValue: '0 cUSDT',
          contractAddress: CONTRACT_ADDRESSES.confidentialChip,
          mode: 'live',
        })
        play('chip', 0.25)
        toast({
          kind: 'info',
          title: 'Live cUSDT Balance: 0 cUSDT',
          body: 'Mint & shield 1,000 cUSDT in Cashier to fund your Sepolia bankroll.',
        })
        return 0
      }

      let rawClear: bigint | boolean | string | undefined
      const canUseActiveBridge = Boolean(activeFhevmBridge && mode !== 'session')

      if (canUseActiveBridge && activeFhevmBridge) {
        rawClear = await activeFhevmBridge.userDecrypt(
          handle,
          CONTRACT_ADDRESSES.confidentialChip,
        )
      } else {
        const owner = mode === 'guest' ? guestAccount.address : injectedAddress
        if (!owner) {
          throw new Error('Connect your wallet to sign the EIP-712 Salon Pass.')
        }
        const ownerClient =
          mode === 'guest' ? guestWalletClient : await resolveInjectedWalletClient()
        const sdk = await getOwnerZamaSdk(owner, ownerClient)
        const result = await sdk.decryption.decryptValues([
          { encryptedValue: handle, contractAddress: CONTRACT_ADDRESSES.confidentialChip },
        ])
        const clear = result[handle]
        if (clear !== undefined) {
          rawClear =
            typeof clear === 'bigint' || typeof clear === 'boolean' || typeof clear === 'string'
              ? clear
              : BigInt(clear as number)
        }
      }

      if (rawClear === undefined) {
        throw new Error('Zama KMS did not return a decrypted balance for this ciphertext handle.')
      }

      const rawBigInt = typeof rawClear === 'bigint' ? rawClear : BigInt(String(rawClear))
      const decryptedBalance = Math.round((Number(rawBigInt) / 1_000_000) * 100) / 100
      const formatted = `${decryptedBalance.toLocaleString(undefined, { maximumFractionDigits: 2 })} cUSDT`

      setBalance(decryptedBalance)
      setBalanceRevealed(true)
      updateCiphertextDecryption(handle, formatted)
      recordCiphertext({
        label: 'cUSDT Live Balance (Decrypted)',
        category: 'balance',
        handle,
        fheType: 'euint64',
        decryptedValue: formatted,
        contractAddress: CONTRACT_ADDRESSES.confidentialChip,
        mode: 'live',
      })
      play('chip', 0.35)
      toast({
        kind: 'success',
        title: `Live Balance: ${formatted}`,
        body: 'Decrypted on-chain Sepolia cUSDT via cached EIP-712 Salon Pass.',
      })
      return decryptedBalance
    } catch (err) {
      toast({
        kind: 'error',
        title: 'Live balance decrypt failed',
        body:
          err instanceof Error
            ? err.message
            : 'Unable to decrypt cUSDT balance via Zama KMS.',
      })
      return null
    } finally {
      setIsDecryptingBalance(false)
    }
  }, [
    activeAddress,
    isSimulationMode,
    refreshBalanceHandle,
    balance,
    mode,
    guestAccount.address,
    injectedAddress,
    guestWalletClient,
    resolveInjectedWalletClient,
    getOwnerZamaSdk,
    updateCiphertextDecryption,
    recordCiphertext,
  ])

  const debitBalance = useCallback(
    (amount: number, reason?: string) => {
      if (amount <= 0) return
      setBalance((prev) => {
        const next = Math.max(0, Math.round((prev - amount) * 100) / 100)
        const nextHandle = makeSimulatedHandle(`balance:debit:${next}:${Date.now()}`)
        setBalanceHandle(nextHandle)
        recordCiphertext({
          label: reason ? `cUSDT Balance (${reason})` : 'cUSDT Confidential Balance',
          category: 'balance',
          handle: nextHandle,
          fheType: 'euint64',
          decryptedValue: `${next.toLocaleString()} cUSDT`,
          contractAddress: CONTRACT_ADDRESSES.confidentialChip,
        })
        return next
      })
    },
    [recordCiphertext],
  )

  const creditBalance = useCallback(
    (amount: number, reason?: string) => {
      if (amount <= 0) return
      setBalance((prev) => {
        const next = Math.round((prev + amount) * 100) / 100
        const nextHandle = makeSimulatedHandle(`balance:credit:${next}:${Date.now()}`)
        setBalanceHandle(nextHandle)
        recordCiphertext({
          label: reason ? `cUSDT Balance (${reason})` : 'cUSDT Confidential Balance',
          category: 'balance',
          handle: nextHandle,
          fheType: 'euint64',
          decryptedValue: `${next.toLocaleString()} cUSDT`,
          contractAddress: CONTRACT_ADDRESSES.confidentialChip,
        })
        return next
      })
    },
    [recordCiphertext],
  )

  const connectInjected = useCallback(async () => {
    const injectedConnector = connectors.find((c) => c.id === 'injected') ?? connectors[0]
    if (!injectedConnector) {
      toast({
        kind: 'error',
        title: 'No browser wallet detected',
        body: 'Install MetaMask or switch to Instant Guest Play (zero wallet required).',
      })
      return
    }
    setIsBusy(true)
    setBusyLabel('Connecting wallet…')
    try {
      await connectAsync({ connector: injectedConnector })
      toast({
        kind: 'success',
        title: 'Wallet connected',
        body: 'Ready for HTTPZ Casino on Ethereum Sepolia.',
      })
    } catch (err) {
      toast({
        kind: 'error',
        title: 'Wallet connection cancelled',
        body: err instanceof Error ? err.message : 'Unable to connect injected wallet.',
      })
    } finally {
      setIsBusy(false)
      setBusyLabel(null)
    }
  }, [connectAsync, connectors])

  const disconnectWallet = useCallback(() => {
    disconnect()
    toast({
      kind: 'info',
      title: 'Wallet disconnected',
      body: 'You can continue playing anytime in Instant Guest mode.',
    })
  }, [disconnect])

  const initGuestWallet = useCallback((): Address => {
    const pk = loadOrCreateGuestKey()
    setGuestPk(pk)
    setMode('guest')
    const acct = privateKeyToAccount(pk)
    toast({
      kind: 'success',
      title: 'Instant Guest Salon Ready',
      body: `Local burner ${acct.address.slice(0, 6)}…${acct.address.slice(-4)} active with zero popups.`,
    })
    return acct.address
  }, [setMode])

  const exportGuestPrivateKey = useCallback((): Hex | null => {
    return guestPk || null
  }, [guestPk])

  const activateSession = useCallback(
    async (options?: { fundEth?: string; durationHours?: number }) => {
      const durationHours = options?.durationHours ?? 6
      const fundEth = options?.fundEth ?? '0.01'
      const expiry = Math.floor(Date.now() / 1000) + durationHours * 3600

      setIsBusy(true)
      setBusyLabel('Activating Zero-Popup Session…')
      try {
        let pk = sessionPk
        if (!pk) {
          pk = generatePrivateKey()
          setSessionPk(pk)
          if (typeof window !== 'undefined') {
            window.sessionStorage.setItem(SESSION_PK_KEY, pk)
          }
        }
        const ephemeral = privateKeyToAccount(pk)

        if (!isSimulationMode && wagmiWalletClient && isInjectedConnected) {
          // 1. Grant CasinoVault operator approval on ConfidentialChip
          setBusyLabel('1/3 Authorizing CasinoVault operator…')
          const opHash = await wagmiWalletClient.writeContract({
            address: CONTRACT_ADDRESSES.confidentialChip,
            abi: CONFIDENTIAL_CHIP_ABI,
            functionName: 'setOperator',
            args: [CONTRACT_ADDRESSES.casinoVault, expiry],
          })
          await publicClient.waitForTransactionReceipt({ hash: opHash })

          // 2. Register ephemeral session key on CasinoVault
          setBusyLabel('2/3 Registering Session Key…')
          const regHash = await wagmiWalletClient.writeContract({
            address: CONTRACT_ADDRESSES.casinoVault,
            abi: CASINO_VAULT_ABI,
            functionName: 'registerSessionKey',
            args: [ephemeral.address, expiry],
          })
          await publicClient.waitForTransactionReceipt({ hash: regHash })

          // 3. Optional gas drip to ephemeral session key
          const fundValue = parseEther(fundEth)
          if (fundValue > 0n) {
            setBusyLabel(`3/3 Funding Session Key (${fundEth} ETH)…`)
            const fundHash = await wagmiWalletClient.sendTransaction({
              to: ephemeral.address,
              value: fundValue,
            })
            await publicClient.waitForTransactionReceipt({ hash: fundHash })
          }
        }

        setSessionExpiry(expiry)
        if (typeof window !== 'undefined') {
          window.sessionStorage.setItem(SESSION_EXPIRY_KEY, String(expiry))
        }
        setMode('session')
        play('stack', 0.5)
        toast({
          kind: 'success',
          title: 'Zero-Popup Session Active',
          body: `Ephemeral key ${ephemeral.address.slice(0, 6)}…${ephemeral.address.slice(-4)} authorized for ${durationHours}h.`,
        })
      } catch (err) {
        toast({
          kind: 'error',
          title: 'Session activation failed',
          body: err instanceof Error ? err.message : 'Transaction rejected or failed.',
        })
      } finally {
        setIsBusy(false)
        setBusyLabel(null)
      }
    },
    [sessionPk, isSimulationMode, wagmiWalletClient, isInjectedConnected, publicClient, setMode],
  )

  const endSessionAndSweep = useCallback(async () => {
    setIsBusy(true)
    setBusyLabel('Ending session & sweeping ETH…')
    try {
      if (!isSimulationMode && wagmiWalletClient && isInjectedConnected && injectedAddress) {
        // 1. Revoke session key on CasinoVault
        if (sessionAccount) {
          const revHash = await wagmiWalletClient.writeContract({
            address: CONTRACT_ADDRESSES.casinoVault,
            abi: CASINO_VAULT_ABI,
            functionName: 'revokeSessionKey',
            args: [sessionAccount.address],
          })
          await publicClient.waitForTransactionReceipt({ hash: revHash })
        }

        // 2. Sweep remaining ETH back to main wallet
        if (sessionAccount) {
          const remaining = await publicClient.getBalance({ address: sessionAccount.address })
          const gasPrice = await publicClient.getGasPrice()
          const gasCost = gasPrice * 21_000n
          if (remaining > gasCost) {
            const sessionWallet = createWalletClient({
              account: sessionAccount,
              chain: activeViemChain(),
              transport: http(NETWORKS[ACTIVE_CHAIN_ID].rpcUrl),
            })
            const sweepHash = await sessionWallet.sendTransaction({
              to: injectedAddress,
              value: remaining - gasCost,
              gas: 21_000n,
              gasPrice,
            })
            await publicClient.waitForTransactionReceipt({ hash: sweepHash })
          }
        }
      }

      setSessionPk(null)
      setSessionExpiry(null)
      if (typeof window !== 'undefined') {
        window.sessionStorage.removeItem(SESSION_PK_KEY)
        window.sessionStorage.removeItem(SESSION_EXPIRY_KEY)
      }
      toast({
        kind: 'info',
        title: 'Session closed & swept',
        body: 'Ephemeral key revoked and cleared from browser memory.',
      })
    } catch (err) {
      toast({
        kind: 'error',
        title: 'Failed to close session',
        body: err instanceof Error ? err.message : 'Could not revoke session key.',
      })
    } finally {
      setIsBusy(false)
      setBusyLabel(null)
    }
  }, [isSimulationMode, wagmiWalletClient, isInjectedConnected, injectedAddress, publicClient, sessionAccount])

  const writeGameTx = useCallback(
    async (request: WriteGameTxRequest): Promise<WriteGameTxResult> => {
      let calldataPreview: string | undefined
      try {
        calldataPreview = encodeFunctionData({
          abi: request.abi,
          functionName: request.functionName,
          args: request.args ?? [],
        })
      } catch {
        calldataPreview = `${request.functionName}(...)`
      }

      // Simulation mode: instant local execution with authentic tx hash & calldata preview
      if (isSimulationMode || isZeroAddress(request.address)) {
        const simHash = makeSimulatedTxHash(`${request.functionName}:${calldataPreview}`)
        return { hash: simHash, simulated: true }
      }

      // Ensure CasinoVault is an approved ERC-7984 operator for the player's cUSDT balance
      // (one-time approval covering all 11 game contracts; prevents ERC7984UnauthorizedSpender reverts).
      const ownerForOp = mode === 'guest' ? guestAccount.address : injectedAddress
      if (
        ownerForOp &&
        !isZeroAddress(CONTRACT_ADDRESSES.confidentialChip) &&
        !isZeroAddress(CONTRACT_ADDRESSES.casinoVault) &&
        request.address.toLowerCase() !== CONTRACT_ADDRESSES.confidentialChip.toLowerCase() &&
        request.address.toLowerCase() !== CONTRACT_ADDRESSES.casinoVault.toLowerCase()
      ) {
        const alreadyApproved = await publicClient.readContract({
          address: CONTRACT_ADDRESSES.confidentialChip,
          abi: CONFIDENTIAL_CHIP_ABI,
          functionName: 'isOperator',
          args: [ownerForOp, CONTRACT_ADDRESSES.casinoVault],
        })
        if (!alreadyApproved) {
          toast({
            kind: 'info',
            title: 'One-time Vault approval',
            body: 'Approving CasinoVault as your ERC-7984 cUSDT operator for all 11 tables…',
          })
          const until = Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60
          let opHash: Hex
          if (mode === 'guest') {
            opHash = await guestWalletClient.writeContract({
              account: guestAccount,
              chain: activeViemChain(),
              address: CONTRACT_ADDRESSES.confidentialChip,
              abi: CONFIDENTIAL_CHIP_ABI,
              functionName: 'setOperator',
              args: [CONTRACT_ADDRESSES.casinoVault, until],
            })
          } else {
            const client = await resolveInjectedWalletClient()
            opHash = await client.writeContract({
              account: ownerForOp,
              chain: activeViemChain(),
              address: CONTRACT_ADDRESSES.confidentialChip,
              abi: CONFIDENTIAL_CHIP_ABI,
              functionName: 'setOperator',
              args: [CONTRACT_ADDRESSES.casinoVault, until],
            })
          }
          await publicClient.waitForTransactionReceipt({ hash: opHash })
          toast({
            kind: 'success',
            title: 'CasinoVault approved',
            body: 'Sending your encrypted game move now…',
          })
        }
      }

      // Mode 1: Zero-Popup Session Key
      if (mode === 'session' && isSessionActive && sessionAccount && sessionWalletClient) {
        const hash = await sessionWalletClient.writeContract({
          account: sessionAccount,
          chain: activeViemChain(),
          address: request.address,
          abi: request.abi,
          functionName: request.functionName,
          args: request.args ?? [],
          value: request.value,
        })
        await publicClient.waitForTransactionReceipt({ hash })
        return { hash, simulated: false }
      }

      // Mode 2: Funded Guest Burner Wallet
      if (mode === 'guest') {
        const hash = await guestWalletClient.writeContract({
          account: guestAccount,
          chain: activeViemChain(),
          address: request.address,
          abi: request.abi,
          functionName: request.functionName,
          args: request.args ?? [],
          value: request.value,
        })
        await publicClient.waitForTransactionReceipt({ hash })
        return { hash, simulated: false }
      }

      // Mode 3: Direct MetaMask signing
      if (!injectedAddress) {
        throw new Error('Connect your wallet or switch to Guest Play to place a wager.')
      }
      const directClient = await resolveInjectedWalletClient()
      const hash = await directClient.writeContract({
        account: injectedAddress,
        chain: activeViemChain(),
        address: request.address,
        abi: request.abi,
        functionName: request.functionName,
        args: request.args ?? [],
        value: request.value,
      })
      await publicClient.waitForTransactionReceipt({ hash })
      return { hash, simulated: false }
    },
    [
      isSimulationMode,
      mode,
      isSessionActive,
      sessionAccount,
      sessionWalletClient,
      guestAccount,
      guestWalletClient,
      resolveInjectedWalletClient,
      injectedAddress,
      publicClient,
    ],
  )

  const claimFaucet = useCallback(async () => {
    setIsBusy(true)
    setBusyLabel('Minting & shielding 1,000 cUSDT…')
    try {
      const nextBal = balance + FAUCET_AMOUNT

      // Instant Guest/Simulation mode: zero-latency +1,000 cUSDT credit
      if (
        isSimulationMode ||
        isZeroAddress(CONTRACT_ADDRESSES.confidentialChip) ||
        isZeroAddress(CONTRACT_ADDRESSES.underlyingUsdt)
      ) {
        const simHash = makeSimulatedTxHash(`wrap:${activeAddress ?? 'guest'}:${nextBal}`)
        const nextHandle = makeSimulatedHandle(`faucet:${nextBal}:${simHash}`)
        setBalance(nextBal)
        setBalanceHandle(nextHandle)
        recordCiphertext({
          label: 'Zama cUSDT Shield (+1,000 cUSDT)',
          category: 'balance',
          handle: nextHandle,
          fheType: 'euint64',
          decryptedValue: `${nextBal.toLocaleString()} cUSDT`,
          txHash: simHash,
          contractAddress: CONTRACT_ADDRESSES.confidentialChip,
          calldataPreview: `wrap(${activeAddress ?? 'player'}, 1000000000)`,
          mode: 'simulation',
        })
        play('stack', 0.55)
        toast({
          kind: 'win',
          title: '+1,000 cUSDT Credited',
          body: 'Confidential cUSDT balance updated in Salon Preview mode.',
        })
        return
      }

      // Live Sepolia mode: 1) USDTMock.mint -> 2) USDTMock.approve (if needed) -> 3) cUSDT.wrap
      const owner = mode === 'guest' ? guestAccount.address : injectedAddress
      if (!owner) {
        throw new Error('Connect your wallet or switch to Guest Play to mint cUSDT.')
      }

      const ownerClient =
        mode === 'guest' ? guestWalletClient : await resolveInjectedWalletClient()
      const ownerAccount = mode === 'guest' ? guestAccount : owner
      const chain = activeViemChain()

      // 1) Mint 1,000 underlying Sepolia USDTMock
      setBusyLabel('1/3 Minting 1,000 Sepolia USDT…')
      const mintHash = await ownerClient.writeContract({
        account: ownerAccount,
        chain,
        address: CONTRACT_ADDRESSES.underlyingUsdt,
        abi: UNDERLYING_ERC20_ABI,
        functionName: 'mint',
        args: [owner, FAUCET_AMOUNT_UNITS],
      })
      await publicClient.waitForTransactionReceipt({ hash: mintHash })

      // 2) Approve official Zama cUSDT wrapper if allowance < 1,000 USDT
      const currentAllowance = (await publicClient.readContract({
        address: CONTRACT_ADDRESSES.underlyingUsdt,
        abi: UNDERLYING_ERC20_ABI,
        functionName: 'allowance',
        args: [owner, CONTRACT_ADDRESSES.confidentialChip],
      })) as bigint

      if (currentAllowance < FAUCET_AMOUNT_UNITS) {
        setBusyLabel('2/3 Approving Zama cUSDT Wrapper…')
        const approveHash = await ownerClient.writeContract({
          account: ownerAccount,
          chain,
          address: CONTRACT_ADDRESSES.underlyingUsdt,
          abi: UNDERLYING_ERC20_ABI,
          functionName: 'approve',
          args: [CONTRACT_ADDRESSES.confidentialChip, maxUint256],
        })
        await publicClient.waitForTransactionReceipt({ hash: approveHash })
      }

      // 3) Shield 1,000 USDT -> 1,000 official Zama cUSDT (ERC-7984)
      setBusyLabel('3/3 Shielding 1,000 cUSDT (ERC-7984)…')
      const wrapHash = await ownerClient.writeContract({
        account: ownerAccount,
        chain,
        address: CONTRACT_ADDRESSES.confidentialChip,
        abi: CONFIDENTIAL_CHIP_ABI,
        functionName: 'wrap',
        args: [owner, FAUCET_AMOUNT_UNITS],
      })
      await publicClient.waitForTransactionReceipt({ hash: wrapHash })

      let liveHandle: Hex = makeSimulatedHandle(`faucet:${nextBal}:${wrapHash}`)
      try {
        const onChainHandle = (await publicClient.readContract({
          address: CONTRACT_ADDRESSES.confidentialChip,
          abi: CONFIDENTIAL_CHIP_ABI,
          functionName: 'confidentialBalanceOf',
          args: [owner],
        })) as Hex
        if (onChainHandle) liveHandle = onChainHandle
      } catch {
        // Keep fallback handle if balance read temporarily fails
      }

      setBalance(nextBal)
      setBalanceHandle(liveHandle)
      recordCiphertext({
        label: 'Zama cUSDT Shield (+1,000 cUSDT)',
        category: 'balance',
        handle: liveHandle,
        fheType: 'euint64',
        decryptedValue: `${nextBal.toLocaleString()} cUSDT`,
        txHash: wrapHash,
        contractAddress: CONTRACT_ADDRESSES.confidentialChip,
        calldataPreview: `wrap(${owner}, 1000000000)`,
        mode: 'live',
      })
      play('stack', 0.55)
      toast({
        kind: 'win',
        title: '+1,000 cUSDT Shielded',
        body: 'Official Zama Sepolia cUSDT (ERC-7984) minted directly into your wallet.',
      })
    } catch (err) {
      toast({
        kind: 'error',
        title: 'cUSDT mint & shield failed',
        body: err instanceof Error ? err.message : 'Unable to mint & shield cUSDT.',
      })
    } finally {
      setIsBusy(false)
      setBusyLabel(null)
    }
  }, [
    balance,
    isSimulationMode,
    activeAddress,
    mode,
    guestAccount,
    injectedAddress,
    guestWalletClient,
    resolveInjectedWalletClient,
    publicClient,
    recordCiphertext,
  ])

  const unshieldChips = useCallback(
    async (amount: number): Promise<Hex | null> => {
      if (!Number.isFinite(amount) || amount <= 0) {
        toast({
          kind: 'error',
          title: 'Invalid unshield amount',
          body: 'Enter a positive cUSDT amount to unshield back to USDT.',
        })
        return null
      }

      const cleanAmount = Math.round(amount * 100) / 100
      const units = BigInt(Math.round(cleanAmount * 1_000_000))

      setIsBusy(true)
      setBusyLabel(`Unshielding ${cleanAmount.toLocaleString()} cUSDT…`)
      try {
        if (isSimulationMode || isZeroAddress(CONTRACT_ADDRESSES.confidentialChip)) {
          const nextBal = Math.max(0, Math.round((balance - cleanAmount) * 100) / 100)
          const simHash = makeSimulatedTxHash(`unwrap:${activeAddress ?? 'guest'}:${units}`)
          const nextHandle = makeSimulatedHandle(`unwrap:${nextBal}:${simHash}`)
          setBalance(nextBal)
          setBalanceHandle(nextHandle)
          recordCiphertext({
            label: `cUSDT Unshield (-${cleanAmount.toLocaleString()} cUSDT)`,
            category: 'balance',
            handle: nextHandle,
            fheType: 'euint64',
            decryptedValue: `${nextBal.toLocaleString()} cUSDT`,
            txHash: simHash,
            contractAddress: CONTRACT_ADDRESSES.confidentialChip,
            calldataPreview: `unwrap(${activeAddress ?? 'player'}, ${units})`,
            mode: 'simulation',
          })
          play('stack', 0.45)
          toast({
            kind: 'success',
            title: `Unshielded ${cleanAmount.toLocaleString()} cUSDT (Preview)`,
            body: 'Simulated ERC-7984 unwrap completed. Switch to Live Sepolia to unwrap on-chain.',
          })
          return simHash
        }

        const owner = mode === 'guest' ? guestAccount.address : injectedAddress
        if (!owner) {
          throw new Error('Connect your wallet to unshield cUSDT back to USDT.')
        }

        const ownerClient =
          mode === 'guest' ? guestWalletClient : await resolveInjectedWalletClient()
        const ownerAccount = mode === 'guest' ? guestAccount : owner
        const chain = activeViemChain()

        // 1) Encrypt euint64 unwrap amount bound to (cUSDT, owner)
        setBusyLabel('1/2 Encrypting unwrap amount (ZKPoK)…')
        let encryptedHandle: Hex
        let inputProof: Hex

        if (activeFhevmBridge && mode !== 'session') {
          const enc = await activeFhevmBridge.encrypt64(
            units,
            CONTRACT_ADDRESSES.confidentialChip,
            `Unshield ${cleanAmount.toLocaleString()} cUSDT`,
            'balance',
          )
          encryptedHandle = enc.handle
          inputProof = enc.inputProof
        } else {
          const sdk = await getOwnerZamaSdk(owner, ownerClient)
          const enc = await sdk.encrypt({
            values: [{ type: 'euint64', value: units }],
            contractAddress: CONTRACT_ADDRESSES.confidentialChip,
            userAddress: owner,
          })
          encryptedHandle = enc.encryptedValues[0] as Hex
          inputProof = enc.inputProof as Hex
          recordCiphertext({
            label: `Unshield ${cleanAmount.toLocaleString()} cUSDT`,
            category: 'balance',
            handle: encryptedHandle,
            fheType: 'euint64',
            decryptedValue: `${cleanAmount.toLocaleString()} cUSDT`,
            contractAddress: CONTRACT_ADDRESSES.confidentialChip,
            calldataPreview: `ZKPoK(euint64) · ${inputProof.slice(0, 18)}…`,
            mode: 'live',
          })
        }

        // 2) Submit cUSDT.unwrap(owner, owner, encryptedAmount, inputProof)
        setBusyLabel('2/2 Submitting ERC-7984 unwrap on Sepolia…')
        const unwrapHash = await ownerClient.writeContract({
          account: ownerAccount,
          chain,
          address: CONTRACT_ADDRESSES.confidentialChip,
          abi: CUSDT_UNWRAP_ABI,
          functionName: 'unwrap',
          args: [owner, owner, encryptedHandle, inputProof],
        })
        await publicClient.waitForTransactionReceipt({ hash: unwrapHash })

        const nextBal = Math.max(0, Math.round((balance - cleanAmount) * 100) / 100)
        setBalance(nextBal)
        const updatedHandle = await refreshBalanceHandle()
        recordCiphertext({
          label: `Zama cUSDT Unshield (-${cleanAmount.toLocaleString()} cUSDT)`,
          category: 'balance',
          handle: updatedHandle ?? encryptedHandle,
          fheType: 'euint64',
          decryptedValue: `${nextBal.toLocaleString()} cUSDT`,
          txHash: unwrapHash,
          contractAddress: CONTRACT_ADDRESSES.confidentialChip,
          calldataPreview: `unwrap(${owner}, ${owner}, ${encryptedHandle.slice(0, 10)}…, proof)`,
          mode: 'live',
        })
        play('stack', 0.5)
        toast({
          kind: 'success',
          title: `Unshield Submitted (${cleanAmount.toLocaleString()} cUSDT)`,
          body: 'ERC-7984 unwrap queued on Sepolia. Finalize USDT release anytime at app.zama.org.',
        })
        return unwrapHash
      } catch (err) {
        toast({
          kind: 'error',
          title: 'cUSDT unshield failed',
          body: err instanceof Error ? err.message : 'Unable to submit ERC-7984 unwrap.',
        })
        return null
      } finally {
        setIsBusy(false)
        setBusyLabel(null)
      }
    },
    [
      isSimulationMode,
      balance,
      activeAddress,
      mode,
      guestAccount,
      injectedAddress,
      guestWalletClient,
      resolveInjectedWalletClient,
      getOwnerZamaSdk,
      publicClient,
      refreshBalanceHandle,
      recordCiphertext,
    ],
  )

  const toggleBalanceRevealed = useCallback(() => {
    setBalanceRevealed((v) => !v)
  }, [])

  const value: SalonWalletContextValue = useMemo(
    () => ({
      mode,
      setMode,
      address: activeAddress,
      actorAddress: signingAddress,
      activeWalletClient,
      publicClient,
      sessionAddress: sessionAccount?.address,
      isSessionActive,
      sessionExpiry,
      isSimulationMode,
      isConnected: mode === 'guest' ? true : isInjectedConnected,
      chainId: wagmiChainId ?? ACTIVE_CHAIN_ID,
      ethBalanceWei,
      balanceHandle,
      balance,
      balanceRevealed,
      setBalanceRevealed,
      toggleBalanceRevealed,
      connectInjected,
      disconnectWallet,
      activateSession,
      endSessionAndSweep,
      initGuestWallet,
      exportGuestPrivateKey,
      claimFaucet,
      unshieldChips,
      refreshBalance,
      refreshBalanceHandle,
      decryptLiveBalance,
      isDecryptingBalance,
      debitBalance,
      creditBalance,
      writeGameTx,
      xrayRecords,
      recordCiphertext,
      updateCiphertextDecryption,
      clearCiphertexts,
      isBusy,
      busyLabel,
    }),
    [
      mode,
      setMode,
      activeAddress,
      signingAddress,
      activeWalletClient,
      publicClient,
      sessionAccount?.address,
      isSessionActive,
      sessionExpiry,
      isSimulationMode,
      isInjectedConnected,
      wagmiChainId,
      ethBalanceWei,
      balanceHandle,
      balance,
      balanceRevealed,
      toggleBalanceRevealed,
      connectInjected,
      disconnectWallet,
      activateSession,
      endSessionAndSweep,
      initGuestWallet,
      exportGuestPrivateKey,
      claimFaucet,
      unshieldChips,
      refreshBalance,
      refreshBalanceHandle,
      decryptLiveBalance,
      isDecryptingBalance,
      debitBalance,
      creditBalance,
      writeGameTx,
      xrayRecords,
      recordCiphertext,
      updateCiphertextDecryption,
      clearCiphertexts,
      isBusy,
      busyLabel,
    ],
  )

  return <SalonWalletContext.Provider value={value}>{children}</SalonWalletContext.Provider>
}

export function SalonWalletProvider({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <SalonWalletInner>{children}</SalonWalletInner>
      </QueryClientProvider>
    </WagmiProvider>
  )
}

export function useSalonWallet(): SalonWalletContextValue {
  const ctx = useContext(SalonWalletContext)
  if (!ctx) {
    throw new Error('useSalonWallet must be used inside <SalonWalletProvider>')
  }
  return ctx
}
