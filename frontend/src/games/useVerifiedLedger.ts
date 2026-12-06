import { useCallback, useState } from 'react'
import { keccak256, toHex, type Hex } from 'viem'

/**
 * StrictMode-safe, idempotent bounded ledger of verified FHE rounds.
 * Deduplicates by `entry.id` so double-invoked settlement callbacks never duplicate rows.
 */
export function useVerifiedLedger<T extends { id: string }>(maxItems = 10) {
  const [entries, setEntries] = useState<T[]>([])

  const addEntry = useCallback(
    (entry: T) => {
      setEntries((prev) =>
        prev.some((r) => r.id === entry.id) ? prev : [entry, ...prev].slice(0, maxItems),
      )
    },
    [maxItems],
  )

  const clear = useCallback(() => setEntries([]), [])

  return { entries, addEntry, clear }
}

export function shortHex(hex: string, left = 10, right = 6): string {
  return hex.length <= left + right + 2 ? hex : `${hex.slice(0, left)}…${hex.slice(-right)}`
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function makeSimHandle(tag: string): Hex {
  return keccak256(toHex(`sim:${tag}:${Date.now()}:${Math.random()}`))
}
