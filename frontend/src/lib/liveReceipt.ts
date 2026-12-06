import {
  parseEventLogs,
  type Abi,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from 'viem'
import type { PublicDecryptResult } from '@/games/types'

export interface ParsedReceiptLog {
  address: Hex
  eventName: string
  args: Record<string, unknown>
  logIndex: number | null
  transactionHash: Hex | null
}

export interface FetchReceiptAndLogsOptions {
  /** Timeout for `waitForTransactionReceipt` fallback in ms (default: 60_000). */
  timeoutMs?: number
}

export interface FetchReceiptAndLogsResult<TArgs = Record<string, unknown>> {
  receipt: TransactionReceipt
  logs: ParsedReceiptLog[]
  log: ParsedReceiptLog | undefined
  args: TArgs | undefined
}

/**
 * Fetch a transaction receipt on live Sepolia (with `waitForTransactionReceipt` fallback)
 * and parse matching event logs cleanly using `viem`'s `parseEventLogs`.
 */
export async function fetchReceiptAndLogs<TArgs = Record<string, unknown>>(
  publicClient: PublicClient,
  txHash: Hex,
  abi: Abi,
  eventName: string,
  options?: FetchReceiptAndLogsOptions,
): Promise<FetchReceiptAndLogsResult<TArgs>> {
  let receipt: TransactionReceipt
  try {
    receipt = await publicClient.getTransactionReceipt({ hash: txHash })
  } catch {
    receipt = await publicClient.waitForTransactionReceipt({
      hash: txHash,
      timeout: options?.timeoutMs ?? 60_000,
    })
  }

  const rawLogs = parseEventLogs({
    abi,
    logs: receipt.logs,
    eventName,
    strict: false,
  })

  const logs: ParsedReceiptLog[] = rawLogs.map((entry) => ({
    address: entry.address,
    eventName: String(entry.eventName ?? eventName),
    args: (entry.args && typeof entry.args === 'object'
      ? (entry.args as unknown as Record<string, unknown>)
      : {}) as Record<string, unknown>,
    logIndex: entry.logIndex ?? null,
    transactionHash: entry.transactionHash ?? null,
  }))

  const log = logs[0]
  const args = (log?.args as unknown as TArgs) ?? undefined

  return { receipt, logs, log, args }
}

export type PublicDecryptFn = (
  handles: readonly Hex[],
  fallbackValues?: readonly (bigint | boolean | number)[],
) => Promise<PublicDecryptResult>

export interface PollPublicDecryptOptions {
  /** Maximum attempts before failing (default: 12, ~60s total backoff). */
  maxAttempts?: number
  /** Initial retry delay in ms (default: 1500). */
  initialDelayMs?: number
  /** Cap per retry delay in ms (default: 8000). */
  maxDelayMs?: number
  /** Exponential multiplier per retry (default: 1.45). */
  backoffFactor?: number
  /** Optional status callback invoked before each attempt (1-indexed). */
  onAttempt?: (attempt: number, maxAttempts: number) => void
  /** Optional AbortSignal to stop polling early. */
  signal?: AbortSignal
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    return new Promise((resolve) => setTimeout(resolve, ms))
  }
  if (signal.aborted) {
    return Promise.reject(new DOMException('Polling aborted', 'AbortError'))
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('Polling aborted', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError'
}

/**
 * Retry real Zama Sepolia KMS `publicDecrypt` with exponential backoff (up to 12 attempts / ~60s)
 * so live Sepolia rounds never fail prematurely while KMS threshold signatures are propagating.
 */
export async function pollPublicDecrypt(
  publicDecryptFn: PublicDecryptFn,
  handles: readonly Hex[],
  fallbackValues?: readonly (bigint | boolean | number)[],
  options?: PollPublicDecryptOptions,
): Promise<PublicDecryptResult> {
  const maxAttempts = Math.max(1, options?.maxAttempts ?? 12)
  const initialDelayMs = Math.max(250, options?.initialDelayMs ?? 1500)
  const maxDelayMs = Math.max(initialDelayMs, options?.maxDelayMs ?? 8000)
  const backoffFactor = Math.max(1, options?.backoffFactor ?? 1.45)

  let lastError: unknown = null

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (options?.signal?.aborted) {
      throw new DOMException('KMS publicDecrypt polling aborted', 'AbortError')
    }

    options?.onAttempt?.(attempt, maxAttempts)

    try {
      const result = await publicDecryptFn(handles, fallbackValues)
      if (result.simulated) {
        return result
      }

      const allPresent = handles.every((h) => result.clearValues[h] !== undefined)
      const hasProof =
        typeof result.decryptionProof === 'string' && result.decryptionProof.length > 2

      if (allPresent && hasProof) {
        return result
      }

      lastError = new Error('KMS publicDecrypt returned incomplete clear values or proof')
    } catch (err) {
      if (isAbortError(err)) throw err
      lastError = err
    }

    if (attempt < maxAttempts) {
      const delayMs = Math.min(
        maxDelayMs,
        Math.round(initialDelayMs * Math.pow(backoffFactor, attempt - 1)),
      )
      await sleep(delayMs, options?.signal)
    }
  }

  const detail =
    lastError instanceof Error ? lastError.message : lastError ? String(lastError) : 'Unknown error'
  throw new Error(`Zama KMS publicDecrypt timed out after ${maxAttempts} attempts: ${detail}`)
}
