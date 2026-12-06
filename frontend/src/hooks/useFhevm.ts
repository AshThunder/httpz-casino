import { useCallback, useEffect, useRef, useState } from 'react'
import {
  encodeAbiParameters,
  keccak256,
  toHex,
  type Address,
  type Hex,
} from 'viem'
import type { ZamaSDK } from '@zama-fhe/sdk'
import { isZeroAddress } from '@/config/contracts'
import type {
  CiphertextCategory,
  EncryptBatchSpec,
  EncryptedBatchResult,
  EncryptedScalarResult,
  FheValueType,
  PublicDecryptResult,
  UseFhevmReturn,
} from '@/games/types'
import { registerFhevmBridge, useSalonWallet } from '@/providers/SalonWalletProvider'

function simHandle(tag: string, value: string): Hex {
  return keccak256(toHex(`fhevm-sim:${tag}:${value}:${Date.now()}:${Math.random()}`))
}

function simProof(handle: Hex): Hex {
  const p1 = keccak256(toHex(`zkpok:${handle}:a`))
  const p2 = keccak256(toHex(`zkpok:${handle}:b`))
  return `${p1}${p2.slice(2)}` as Hex
}

function normalizeClearValue(v: unknown): bigint | boolean | string {
  if (typeof v === 'boolean' || typeof v === 'bigint' || typeof v === 'string') return v
  if (typeof v === 'number') return BigInt(v)
  return String(v)
}

export function useFhevm(): UseFhevmReturn {
  const wallet = useSalonWallet()
  const activeWalletClient = wallet.activeWalletClient
  const sdkRef = useRef<ZamaSDK | null>(null)
  const initPromiseRef = useRef<Promise<ZamaSDK> | null>(null)
  const simStoreRef = useRef<Map<Hex, bigint | boolean | string>>(new Map())

  const [status, setStatus] = useState<UseFhevmReturn['status']>(
    wallet.isSimulationMode ? 'simulation' : 'idle',
  )
  const [error, setError] = useState<string | null>(null)

  const initSdk = useCallback(async (): Promise<ZamaSDK> => {
    if (sdkRef.current) return sdkRef.current
    if (initPromiseRef.current) return initPromiseRef.current
    if (!activeWalletClient) {
      throw new Error('Connect a wallet or switch to Guest/Demo mode before encrypting live Sepolia inputs.')
    }

    const promise = (async () => {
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
        publicClient: wallet.publicClient,
        walletClient: activeWalletClient,
        relayers: {
          [zamaSepolia.id]: webRelayer({ offloadEncrypt: 'auto' }),
        },
        storage: indexedDBStorage,
      })

      const instance = new ZamaSDKCtor(config)
      sdkRef.current = instance
      return instance
    })()

    initPromiseRef.current = promise
    try {
      return await promise
    } catch (err) {
      initPromiseRef.current = null
      throw err
    }
  }, [activeWalletClient, wallet.publicClient])

  useEffect(() => {
    sdkRef.current = null
    initPromiseRef.current = null

    if (wallet.isSimulationMode || !activeWalletClient) {
      setStatus('simulation')
      setError(null)
      return
    }

    let cancelled = false
    setStatus('initializing')
    setError(null)

    void initSdk()
      .then(() => {
        if (!cancelled) setStatus('ready')
      })
      .catch((err) => {
        if (!cancelled) {
          console.error('[HTTPZ FHEVM] SDK init failed:', err)
          sdkRef.current = null
          setError(err instanceof Error ? err.message : 'FHEVM SDK initialization failed')
          setStatus('error')
        }
      })

    return () => {
      cancelled = true
    }
  }, [wallet.isSimulationMode, activeWalletClient, initSdk])

  const encryptBatch = useCallback(
    async (
      specs: readonly EncryptBatchSpec[],
      contractAddress: Address,
      defaultCategory: CiphertextCategory = 'balance',
    ): Promise<EncryptedBatchResult> => {
      if (specs.length === 0) {
        return {
          handles: [],
          inputProof: '0x' as Hex,
          simulated: wallet.isSimulationMode,
        }
      }

      const normalizedSpecs = specs.map((spec) => {
        if (spec.type === 'ebool') {
          const val = Boolean(spec.value)
          return {
            spec,
            typedInput: { type: 'ebool' as const, value: val },
            simValue: val as bigint | boolean,
            displayVal: val ? 'true' : 'false',
          }
        }
        if (spec.type === 'euint8') {
          const val = BigInt(Math.max(0, Math.min(255, Math.floor(spec.value))))
          return {
            spec,
            typedInput: { type: 'euint8' as const, value: val },
            simValue: val as bigint | boolean,
            displayVal: String(val),
          }
        }
        if (spec.type === 'euint16') {
          const val = BigInt(Math.max(0, Math.min(65535, Math.floor(spec.value))))
          return {
            spec,
            typedInput: { type: 'euint16' as const, value: val },
            simValue: val as bigint | boolean,
            displayVal: String(val),
          }
        }
        if (spec.type === 'euint32') {
          const val = BigInt(Math.max(0, Math.min(0xffffffff, Math.floor(spec.value))) >>> 0)
          return {
            spec,
            typedInput: { type: 'euint32' as const, value: val },
            simValue: val as bigint | boolean,
            displayVal: String(val),
          }
        }
        const val = BigInt(spec.value)
        return {
          spec,
          typedInput: { type: 'euint64' as const, value: val },
          simValue: val as bigint | boolean,
          displayVal: String(val),
        }
      })

      // Bind ZKPoK strictly to the active transaction signer (`actorAddress` === on-chain `msg.sender`)
      const signerAddress = wallet.actorAddress

      // Live FHEVM batched encryption via @zama-fhe/sdk (single inputProof for all handles).
      // NEVER silently fall back to fake simulated handles in live mode (doing so triggers Panic(0x21) in FHE.fromExternal).
      if (!wallet.isSimulationMode && !isZeroAddress(contractAddress)) {
        if (!signerAddress) {
          throw new Error('Wallet signer address unavailable for FHEVM encryption.')
        }
        try {
          const sdk = await initSdk()
          const res = await sdk.encrypt({
            values: normalizedSpecs.map((item) => item.typedInput),
            contractAddress,
            userAddress: signerAddress,
          })

          const handles = res.encryptedValues.map((h) => h as Hex)
          const inputProof = res.inputProof as Hex

          normalizedSpecs.forEach((item, idx) => {
            const handle = handles[idx]
            const category = item.spec.category ?? defaultCategory
            wallet.recordCiphertext({
              label: item.spec.label ?? `Encrypted ${item.spec.type}`,
              category,
              handle,
              fheType: item.spec.type,
              decryptedValue: item.displayVal,
              contractAddress,
              calldataPreview:
                normalizedSpecs.length > 1
                  ? `ZKPoK(batch:${normalizedSpecs.length}:${item.spec.type}) · ${inputProof.slice(0, 18)}…`
                  : `ZKPoK(${item.spec.type}) · ${inputProof.slice(0, 18)}…`,
              mode: 'live',
            })
          })

          return { handles, inputProof, simulated: false }
        } catch (err) {
          console.error('[HTTPZ FHEVM] Live encryptBatch failed:', err)
          const msg = err instanceof Error ? err.message : String(err)
          throw new Error(`FHEVM live encryption failed: ${msg}`)
        }
      }

      // Deterministic local simulation mode (exact 32-byte handles + single shared proof)
      const handles = normalizedSpecs.map((item) => {
        const category = item.spec.category ?? defaultCategory
        const handle = simHandle(`${category}:${item.spec.type}`, item.displayVal)
        simStoreRef.current.set(handle, item.simValue)
        return handle
      })
      const batchSeed = keccak256(toHex(handles.join(':')))
      const inputProof = simProof(batchSeed)

      normalizedSpecs.forEach((item, idx) => {
        const handle = handles[idx]
        const category = item.spec.category ?? defaultCategory
        wallet.recordCiphertext({
          label: item.spec.label ?? `Encrypted ${item.spec.type}`,
          category,
          handle,
          fheType: item.spec.type,
          decryptedValue: item.displayVal,
          contractAddress,
          calldataPreview:
            normalizedSpecs.length > 1
              ? `ZKPoK(batch:${normalizedSpecs.length}:${item.spec.type}) · ${inputProof.slice(0, 18)}…`
              : `ZKPoK(${item.spec.type}) · ${inputProof.slice(0, 18)}…`,
          mode: 'simulation',
        })
      })

      return { handles, inputProof, simulated: true }
    },
    [wallet, initSdk],
  )

  const encryptScalar = useCallback(
    async (
      fheType: Exclude<FheValueType, 'euint32'>,
      value: bigint | number | boolean,
      contractAddress: Address,
      label?: string,
      category: CiphertextCategory = 'balance',
    ): Promise<EncryptedScalarResult> => {
      const spec: EncryptBatchSpec =
        fheType === 'ebool'
          ? { type: 'ebool', value: Boolean(value), label, category }
          : fheType === 'euint8'
            ? { type: 'euint8', value: Number(value), label, category }
            : fheType === 'euint16'
              ? { type: 'euint16', value: Number(value), label, category }
              : { type: 'euint64', value: BigInt(value as number | bigint), label, category }

      const { handles, inputProof, simulated } = await encryptBatch(
        [spec],
        contractAddress,
        category,
      )
      return { handle: handles[0], inputProof, fheType, simulated }
    },
    [encryptBatch],
  )

  const encrypt64 = useCallback(
    (
      value: bigint | number,
      contractAddress: Address,
      label?: string,
      category: CiphertextCategory = 'balance',
    ) => encryptScalar('euint64', BigInt(value), contractAddress, label, category),
    [encryptScalar],
  )

  const encrypt16 = useCallback(
    (
      value: number,
      contractAddress: Address,
      label?: string,
      category: CiphertextCategory = 'crash',
    ) => encryptScalar('euint16', Math.max(0, Math.floor(value)), contractAddress, label, category),
    [encryptScalar],
  )

  const encrypt8 = useCallback(
    (
      value: number,
      contractAddress: Address,
      label?: string,
      category: CiphertextCategory = 'dice',
    ) =>
      encryptScalar(
        'euint8',
        Math.max(0, Math.min(255, Math.floor(value))),
        contractAddress,
        label,
        category,
      ),
    [encryptScalar],
  )

  const encryptBool = useCallback(
    (
      value: boolean,
      contractAddress: Address,
      label?: string,
      category: CiphertextCategory = 'coinflip',
    ) => encryptScalar('ebool', value, contractAddress, label, category),
    [encryptScalar],
  )

  const userDecrypt = useCallback(
    async (
      handle: Hex,
      contractAddress: Address,
      fallbackPlaintext?: string | number | bigint | boolean,
    ): Promise<bigint | boolean | string> => {
      if (!wallet.isSimulationMode && !isZeroAddress(contractAddress)) {
        try {
          const sdk = await initSdk()
          const result = await sdk.decryption.decryptValues([
            { encryptedValue: handle, contractAddress },
          ])
          const clear = result[handle]
          if (clear !== undefined) {
            const normalized = normalizeClearValue(clear)
            wallet.updateCiphertextDecryption(handle, String(normalized))
            return normalized
          }
        } catch (err) {
          console.error('[HTTPZ FHEVM] Live userDecrypt failed:', err)
          throw err
        }
      }

      const stored = simStoreRef.current.get(handle)
      const resolved =
        stored !== undefined
          ? stored
          : fallbackPlaintext !== undefined
            ? typeof fallbackPlaintext === 'number'
              ? BigInt(fallbackPlaintext)
              : fallbackPlaintext
            : 0n

      wallet.updateCiphertextDecryption(handle, String(resolved))
      return resolved
    },
    [wallet, initSdk],
  )

  const publicDecrypt = useCallback(
    async (
      handles: readonly Hex[],
      fallbackValues?: readonly (bigint | boolean | number)[],
    ): Promise<PublicDecryptResult> => {
      if (!wallet.isSimulationMode && handles.length > 0) {
        try {
          const sdk = await initSdk()
          const res = await sdk.decryption.decryptPublicValues([...handles])
          const clearValues: Record<Hex, bigint | boolean | string> = {}
          for (const h of handles) {
            const v = res.clearValues[h]
            if (v !== undefined) {
              const normalized = normalizeClearValue(v)
              clearValues[h] = normalized
              wallet.updateCiphertextDecryption(h, String(normalized))
            }
          }
          return {
            clearValues,
            abiEncodedClearValues: res.abiEncodedClearValues as Hex,
            decryptionProof: res.decryptionProof as Hex,
            simulated: false,
          }
        } catch (err) {
          console.error('[HTTPZ FHEVM] Live publicDecrypt failed:', err)
          throw err
        }
      }

      const clearValues: Record<Hex, bigint | boolean | string> = {}
      const numericList: bigint[] = []

      handles.forEach((h, idx) => {
        const stored = simStoreRef.current.get(h)
        const fb = fallbackValues?.[idx]
        const val =
          stored !== undefined
            ? stored
            : fb !== undefined
              ? typeof fb === 'number'
                ? BigInt(fb)
                : fb
              : 0n
        clearValues[h] = val
        numericList.push(typeof val === 'boolean' ? (val ? 1n : 0n) : BigInt(val))
        wallet.updateCiphertextDecryption(h, String(val))
      })

      const abiEncodedClearValues = encodeAbiParameters(
        numericList.map(() => ({ type: 'uint256' as const })),
        numericList,
      )
      const decryptionProof = simProof(handles[0] ?? simHandle('kms', 'empty'))

      return {
        clearValues,
        abiEncodedClearValues,
        decryptionProof,
        simulated: true,
      }
    },
    [wallet, initSdk],
  )

  useEffect(() => {
    registerFhevmBridge({ userDecrypt, encrypt64 })
    return () => {
      registerFhevmBridge(null)
    }
  }, [userDecrypt, encrypt64])

  return {
    isReady: status === 'ready' || status === 'simulation',
    isSimulation: status === 'simulation' || wallet.isSimulationMode,
    status,
    error,
    encrypt64,
    encrypt16,
    encrypt8,
    encryptBool,
    encryptBatch,
    userDecrypt,
    publicDecrypt,
    recordCiphertext: wallet.recordCiphertext,
    refreshBalanceHandle: wallet.refreshBalanceHandle,
    decryptLiveBalance: wallet.decryptLiveBalance,
  }
}
