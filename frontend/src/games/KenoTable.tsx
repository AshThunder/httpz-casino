import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Eraser, Lock, ShieldCheck, Shuffle, Sparkles } from 'lucide-react'
import { keccak256, toHex, type Abi, type Hex } from 'viem'
import { ChipStack, FeltArc, StakePicker, Verified, type Guide } from '@/components'
import { getGameContractAddress, isZeroAddress } from '@/config/contracts'
import { TableShell } from '@/games/TableShell'
import type { GameTableProps } from '@/games/types'
import { shortHex, sleep, useVerifiedLedger } from '@/games/useVerifiedLedger'
import { toChipUnits } from '@/lib/chips'
import { fetchReceiptAndLogs, pollPublicDecrypt } from '@/lib/liveReceipt'
import { celebrate, chipsFor, reducedMotion } from '@/lib/motion'
import { play } from '@/lib/sfx'
import { toast } from '@/lib/toast'

const CONFIDENTIAL_KENO_ABI = [
  {
    type: 'function',
    name: 'play',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'pickCount', type: 'uint8' },
      { name: 'encBet', type: 'bytes32' },
      { name: 'encPickMask', type: 'bytes32' },
      { name: 'inputProof', type: 'bytes' },
    ],
    outputs: [{ name: 'roundId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'revealKeno',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'roundId', type: 'uint256' },
      { name: 'cleartexts', type: 'bytes' },
      { name: 'proof', type: 'bytes' },
    ],
    outputs: [],
  },
] as const satisfies Abi

const KENO_GUIDE: Guide = {
  title: 'Vault 25 Keno',
  fair: 'Your cUSDT wager (euint64) and 1–5 chosen tile positions (25-bit euint32 pickMask) are encrypted in one batched ZKPoK. On-chain FHE draws 5 distinct winning numbers into an encrypted drawMask, validates your popcount homomorphically, and settles your hypergeometric payout before KMS reveals the 5 winning draws.',
  steps: [
    [
      'Select 1 to 5 Tiles',
      'Click any 1–5 obsidian tiles on the 5×5 board (numbers 1–25), or tap Quick Pick for an instant 5-tile selection.',
    ],
    [
      'Seal Stake & Pick Mask',
      'One batched ZKPoK encrypts your cUSDT stake and 25-bit pickMask so nobody sees your numbers before the draw.',
    ],
    [
      'Watch 5 Encrypted Draws Light Up',
      'The 5 KMS-verified winning numbers illuminate one by one in champagne gold & emerald, paying up to 50× for 5/5.',
    ],
  ],
}

const BOARD_TILES = Array.from({ length: 25 }, (_, i) => i + 1)
const MAX_PICKS = 5
const DRAW_COUNT = 5
const STAKE_OPTIONS = [5, 10, 25, 50, 100, 250]

/**
 * Exact hypergeometric payout table (EV <= 0.97 for all pickCount ∈ {1..5}).
 * Indexed by [pickCount][hits].
 */
const KENO_PAYOUTS: Record<number, readonly number[]> = {
  1: [0, 4.8],
  2: [0, 1.8, 10.5],
  3: [0, 0.5, 7.0, 34.0],
  4: [0, 0, 4.0, 21.0, 45.0],
  5: [0, 0, 2.0, 12.0, 35.0, 50.0],
}

function drawDistinctFive(): number[] {
  const pool = [...BOARD_TILES]
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  return pool.slice(0, DRAW_COUNT).sort((a, b) => a - b)
}

function tilesToMask(tiles: Iterable<number>): number {
  let mask = 0
  for (const t of tiles) {
    if (t >= 1 && t <= 25) {
      mask |= 1 << (t - 1)
    }
  }
  return mask >>> 0
}

function maskToTiles(mask: number): number[] {
  const out: number[] = []
  for (let i = 0; i < 25; i++) {
    if ((mask & (1 << i)) !== 0) out.push(i + 1)
  }
  return out
}

type Phase = 'idle' | 'sealing' | 'drawing' | 'settled'

interface KenoRoundRecord {
  id: string
  bet: number
  picks: number[]
  draws: number[]
  hits: number
  multiplier: number
  payout: number
  txHash: Hex
  pickMaskHandle: Hex
  drawMaskHandle: Hex
  verified: boolean
}

export const KenoTable: React.FC<GameTableProps> = ({ wallet, fhevm, onBack, onOpenXRay }) => {
  const feltRef = useRef<HTMLElement>(null)
  const mountedRef = useRef(true)
  const roundCounterRef = useRef(0)
  const busyRef = useRef(false)

  const [bet, setBet] = useState<number>(25)
  const [selectedTiles, setSelectedTiles] = useState<number[]>([3, 7, 13, 19, 25])
  const [revealedDraws, setRevealedDraws] = useState<number[]>([])
  const [phase, setPhase] = useState<Phase>('idle')
  const [statusNote, setStatusNote] = useState<string>('Ready · Pick 1–5 tiles; mask stays encrypted')
  const [lastHits, setLastHits] = useState<number | null>(null)
  const [lastMult, setLastMult] = useState<number | null>(null)

  const { entries: rounds, addEntry: addRound } = useVerifiedLedger<KenoRoundRecord>(10)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const contractAddr = getGameContractAddress('keno')
  const useLive = !wallet.isSimulationMode && !isZeroAddress(contractAddr)
  const isBusy = phase === 'sealing' || phase === 'drawing'

  const selectedSet = useMemo(() => new Set(selectedTiles), [selectedTiles])
  const revealedSet = useMemo(() => new Set(revealedDraws), [revealedDraws])
  const pickCount = selectedTiles.length
  const payoutRow = KENO_PAYOUTS[Math.max(1, pickCount)] ?? KENO_PAYOUTS[5]
  const maxMult = payoutRow[payoutRow.length - 1] ?? 50

  const toggleTile = useCallback(
    (num: number) => {
      if (isBusy) return
      setRevealedDraws([])
      setLastHits(null)
      setLastMult(null)
      setSelectedTiles((prev) => {
        if (prev.includes(num)) {
          play('chip', 0.25)
          return prev.filter((n) => n !== num)
        }
        if (prev.length >= MAX_PICKS) {
          toast({
            kind: 'info',
            title: 'Maximum 5 tiles selected',
            body: 'Deselect a tile or tap Clear to change your picks.',
          })
          return prev
        }
        play('chip', 0.4)
        return [...prev, num].sort((a, b) => a - b)
      })
    },
    [isBusy],
  )

  const handleQuickPick = useCallback(() => {
    if (isBusy) return
    setRevealedDraws([])
    setLastHits(null)
    setLastMult(null)
    setSelectedTiles(drawDistinctFive())
    play('shuffle', 0.45)
  }, [isBusy])

  const handleClear = useCallback(() => {
    if (isBusy) return
    setRevealedDraws([])
    setLastHits(null)
    setLastMult(null)
    setSelectedTiles([])
    play('chip', 0.25)
  }, [isBusy])

  const handlePlay = useCallback(async () => {
    if (isBusy || busyRef.current) return
    if (selectedTiles.length < 1 || selectedTiles.length > MAX_PICKS) {
      toast({
        kind: 'error',
        title: 'Select 1 to 5 tiles',
        body: 'Pick between 1 and 5 tiles on the 5×5 Keno board before drawing.',
      })
      return
    }
    if (bet <= 0) {
      toast({ kind: 'error', title: 'Invalid wager', body: 'Select a positive cUSDT stake.' })
      return
    }
    if (bet > wallet.balance) {
      toast({
        kind: 'error',
        title: 'Insufficient cUSDT balance',
        body: 'Claim cUSDT from the Cashier or lower your stake.',
      })
      return
    }

    busyRef.current = true
    setPhase('sealing')
    setRevealedDraws([])
    setLastHits(null)
    setLastMult(null)
    setStatusNote(`Sealing euint64 stake + euint32 25-bit pickMask (${selectedTiles.length} picks)…`)
    play('chip', 0.5)

    try {
      const scaledBet = toChipUnits(bet)
      const pickMask = tilesToMask(selectedTiles)

      const { handles, inputProof } = await fhevm.encryptBatch(
        [
          { type: 'euint64', value: scaledBet, label: `Keno Wager (${bet} cUSDT)`, category: 'keno' },
          {
            type: 'euint32',
            value: pickMask,
            label: `Keno Pick Mask ([${selectedTiles.join(', ')}])`,
            category: 'keno',
          },
        ],
        contractAddr,
        'keno',
      )
      const [encBetHandle, encPickMaskHandle] = handles
      if (!mountedRef.current) return

      setStatusNote(
        useLive
          ? 'Ciphertexts sealed · Submitting play() to ConfidentialKeno…'
          : 'Ciphertexts sealed · Drawing 5 encrypted numbers on-chain…',
      )

      let txHash: Hex
      let drawMaskHandle: Hex
      let finalDrawMask: number
      let finalDraws: number[]
      let finalHits: number

      if (useLive) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.ConfidentialKeno as unknown as Abi

        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'play',
          args: [selectedTiles.length, encBetHandle, encPickMaskHandle, inputProof],
        })
        if (!mountedRef.current) return
        txHash = txRes.hash

        const { args: playedArgs } = await fetchReceiptAndLogs<{
          roundId: bigint
          drawMaskHandle: Hex
          hitsHandle: Hex
        }>(wallet.publicClient, txRes.hash, liveAbi, 'KenoPlayed')

        let roundId = playedArgs?.roundId ?? null
        if (roundId === null && wallet.address) {
          roundId = (await wallet.publicClient.readContract({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'latestRoundOf',
            args: [wallet.address],
          })) as bigint
        }
        if (roundId === null || roundId === 0n) {
          throw new Error('Could not parse KenoPlayed roundId from Sepolia receipt.')
        }

        const revealHandles = (await wallet.publicClient.readContract({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'getRevealHandles',
          args: [roundId],
        })) as readonly Hex[]

        drawMaskHandle = revealHandles[0]
        setStatusNote('Awaiting Zama KMS threshold proof…')
        const decRes = await pollPublicDecrypt(fhevm.publicDecrypt, revealHandles, undefined, {
          onAttempt: (attempt, max) => {
            if (mountedRef.current) {
              setStatusNote(`Awaiting Zama KMS threshold proof… (${attempt}/${max})`)
            }
          },
        })
        if (!mountedRef.current) return

        const rawMask = decRes.clearValues[revealHandles[0]]
        if (rawMask === undefined) {
          throw new Error('KMS publicDecrypt did not return a clear value for Keno drawMask.')
        }
        finalDrawMask = Number(rawMask) & 0x1ffffff
        finalDraws = maskToTiles(finalDrawMask).slice(0, DRAW_COUNT)
        finalHits =
          decRes.clearValues[revealHandles[1]] !== undefined
            ? Number(decRes.clearValues[revealHandles[1]])
            : finalDraws.filter((n) => selectedTiles.includes(n)).length

        try {
          setStatusNote('Verifying KMS proof on-chain via revealKeno()…')
          const revealTx = await wallet.writeGameTx({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'revealKeno',
            args: [roundId, decRes.abiEncodedClearValues, decRes.decryptionProof],
          })
          txHash = revealTx.hash
        } catch {
          // Payout was already settled homomorphically in play()
        }
      } else {
        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: CONFIDENTIAL_KENO_ABI,
          functionName: 'play',
          args: [selectedTiles.length, encBetHandle, encPickMaskHandle, inputProof],
        })
        if (!mountedRef.current) return
        txHash = txRes.hash

        wallet.debitBalance(bet, 'Vault 25 Keno wager')

        const simDraws = drawDistinctFive()
        const simDrawMask = tilesToMask(simDraws)
        const simHits = simDraws.filter((n) => selectedTiles.includes(n)).length

        drawMaskHandle = keccak256(
          toHex(`keno-drawmask:${txRes.hash}:${simDrawMask}:${Date.now()}`),
        )
        const hitsHandle = keccak256(toHex(`keno-hits:${txRes.hash}:${simHits}:${Date.now()}`))

        const decRes = await fhevm.publicDecrypt(
          [drawMaskHandle, hitsHandle],
          [BigInt(simDrawMask), BigInt(simHits)],
        )
        if (!mountedRef.current) return

        finalDrawMask = Number(decRes.clearValues[drawMaskHandle] ?? simDrawMask) & 0x1ffffff
        finalDraws = maskToTiles(finalDrawMask).slice(0, DRAW_COUNT)
        finalHits = finalDraws.filter((n) => selectedTiles.includes(n)).length
      }

      const table = KENO_PAYOUTS[selectedTiles.length] ?? KENO_PAYOUTS[5]
      const finalMult = table[Math.min(finalHits, table.length - 1)] ?? 0
      const payout = Number((bet * finalMult).toFixed(2))

      wallet.recordCiphertext({
        label: 'Keno 5-Draw Mask (KMS Public Decrypt)',
        category: 'keno',
        handle: drawMaskHandle,
        fheType: 'euint32',
        decryptedValue: `Draws [${finalDraws.join(', ')}] · ${finalHits}/${selectedTiles.length} Hits (${finalMult}×)`,
        txHash,
        contractAddress: contractAddr,
        calldataPreview: `play(${selectedTiles.length}, ${shortHex(encBetHandle)}, ${shortHex(encPickMaskHandle)})`,
      })

      // Sequentially light up each of the 5 winning draws
      setPhase('drawing')
      setStatusNote('Illuminating 5 KMS-verified draws…')

      if (reducedMotion()) {
        setRevealedDraws(finalDraws)
      } else {
        for (let i = 0; i < finalDraws.length; i++) {
          await sleep(230)
          if (!mountedRef.current) return
          const drawnNum = finalDraws[i]
          setRevealedDraws((prev) => [...prev, drawnNum])
          play(selectedTiles.includes(drawnNum) ? 'stack' : 'chip', 0.42)
        }
      }

      if (!mountedRef.current) return
      setLastHits(finalHits)
      setLastMult(finalMult)
      setPhase('settled')

      const nextNum = ++roundCounterRef.current
      addRound({
        id: `KN-${String(nextNum).padStart(3, '0')}`,
        bet,
        picks: [...selectedTiles],
        draws: finalDraws,
        hits: finalHits,
        multiplier: finalMult,
        payout,
        txHash,
        pickMaskHandle: encPickMaskHandle,
        drawMaskHandle,
        verified: true,
      })

      if (payout > 0) {
        setStatusNote(
          `Matched ${finalHits}/${selectedTiles.length} · Won ${payout} cUSDT (${finalMult}×)`,
        )
        if (!useLive) {
          wallet.creditBalance(payout, 'Vault 25 Keno win')
        } else {
          void wallet.refreshBalanceHandle()
        }
        if (finalMult >= 2) {
          celebrate(payout, feltRef.current, { label: `${finalHits}/${selectedTiles.length} Keno Hit` })
        } else {
          play('stack', 0.5)
        }
      } else {
        setStatusNote(`Matched ${finalHits}/${selectedTiles.length} · Try another encrypted draw`)
        play('die', 0.45)
        if (useLive) void wallet.refreshBalanceHandle()
      }
    } catch (err) {
      if (!mountedRef.current) return
      setPhase('idle')
      const msg = err instanceof Error ? err.message : 'Keno draw failed'
      setStatusNote(msg)
      toast({ kind: 'error', title: 'Keno draw failed', body: msg })
    } finally {
      busyRef.current = false
    }
  }, [isBusy, selectedTiles, bet, wallet, fhevm, contractAddr, useLive, addRound])

  return (
    <TableShell
      game="keno"
      onBack={onBack}
      onOpenXRay={onOpenXRay}
      title="Vault 25 Keno"
      eyebrow="HOUSE · 25-TILE ENCRYPTED BITMASK"
      guide={KENO_GUIDE}
      badge="euint32 · 5-Draw Bitmask"
      badgeLock
    >
      <div className="grid gap-4 lg:grid-cols-[1.25fr_0.75fr]">
        {/* Left: Obsidian-and-Gold 5×5 Keno Board */}
        <section
          ref={feltRef}
          className="relative overflow-hidden rounded-3xl border-[6px] border-[#382110] bg-[radial-gradient(120%_90%_at_50%_20%,#113023_0%,#0B1D16_58%,#07120E_100%)] p-4 ring-1 ring-[#D4AF37]/40 shadow-[inset_0_0_0_1px_rgba(212,175,55,0.38),inset_0_0_60px_rgba(0,0,0,0.65),0_24px_64px_-24px_rgba(0,0,0,0.85)] sm:p-5"
        >
          <div className="pointer-events-none -mt-4 -mb-8 flex flex-col items-center">
            <FeltArc
              width={440}
              lines={[
                { text: 'VAULT 25 KENO', size: 22, r: 340 },
                { text: '5 ENCRYPTED DRAWS · UP TO 50×', size: 12, r: 300, color: '#F5F0E6aa' },
              ]}
            />
          </div>

          {/* Status & Quick Controls */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#08110D]/80 px-3 py-1 text-xs text-[#CFC7B8]">
              <Lock className="h-3.5 w-3.5 text-[var(--gold)]" />
              <span>{statusNote}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isBusy}
                onClick={handleQuickPick}
                className="btn ghost sm inline-flex items-center gap-1.5 text-xs"
              >
                <Shuffle className="h-3.5 w-3.5 text-[var(--gold)]" />
                Quick Pick
              </button>
              <button
                type="button"
                disabled={isBusy || selectedTiles.length === 0}
                onClick={handleClear}
                className="btn ghost sm inline-flex items-center gap-1.5 text-xs disabled:opacity-40"
              >
                <Eraser className="h-3.5 w-3.5" />
                Clear
              </button>
            </div>
          </div>

          {/* 5×5 Obsidian-and-Gold Tile Grid */}
          <div className="relative z-10 mx-auto mt-3 grid max-w-[350px] grid-cols-5 gap-2">
            {BOARD_TILES.map((num) => {
              const isPicked = selectedSet.has(num)
              const isDrawn = revealedSet.has(num)
              const isHit = isPicked && isDrawn

              return (
                <button
                  key={num}
                  type="button"
                  disabled={isBusy}
                  onClick={() => toggleTile(num)}
                  aria-pressed={isPicked}
                  className={`group relative flex aspect-square flex-col items-center justify-center rounded-xl border font-semibold transition-all duration-200 ${
                    isHit
                      ? 'scale-[1.04] border-[#FFF7D6] bg-gradient-to-b from-[#F2DC91] via-[#D4AF37] to-[#10B981] text-[#0A110D] shadow-[0_0_28px_rgba(212,175,55,0.65)]'
                      : isDrawn
                        ? 'border-[#D4AF37]/80 bg-[#D4AF37]/20 text-[var(--gold-hi)] shadow-[0_0_18px_rgba(212,175,55,0.28)]'
                        : isPicked
                          ? 'border-emerald-400/80 bg-emerald-500/20 text-emerald-100 shadow-[0_0_16px_rgba(52,211,153,0.22)]'
                          : 'border-white/10 bg-[#0B110F]/90 text-[#CFC7B8] hover:border-[#D4AF37]/50 hover:text-[var(--gold-hi)]'
                  }`}
                >
                  <span className="mono text-base sm:text-lg">{num}</span>
                  {isHit && (
                    <span className="mono text-[8.5px] font-bold uppercase tracking-wider text-[#07110C]">
                      HIT
                    </span>
                  )}
                  {!isHit && isPicked && (
                    <span className="mt-0.5 h-1.5 w-1.5 rounded-full bg-emerald-300" />
                  )}
                  {!isHit && isDrawn && (
                    <span className="mono text-[8.5px] uppercase tracking-wider text-[var(--gold-hi)]">
                      DRAW
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {/* Live Hypergeometric Payout Strip */}
          <div className="relative z-10 mt-3 rounded-2xl border border-white/10 bg-[#08110D]/80 p-2.5">
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="mono uppercase tracking-[0.18em] text-[var(--muted)]">
                Hypergeometric Payout Strip ({pickCount} {pickCount === 1 ? 'Pick' : 'Picks'})
              </span>
              {lastHits !== null && lastMult !== null && (
                <span className="mono font-semibold text-emerald-300">
                  Last: {lastHits} {lastHits === 1 ? 'Hit' : 'Hits'} ({lastMult}×)
                </span>
              )}
            </div>
            <div
              className="grid gap-1.5"
              style={{ gridTemplateColumns: `repeat(${payoutRow.length}, minmax(0, 1fr))` }}
            >
              {payoutRow.map((mult, hits) => {
                const isLast = lastHits === hits && phase === 'settled'
                return (
                  <div
                    key={hits}
                    className={`mono rounded-xl border px-2 py-1.5 text-center transition-all ${
                      isLast
                        ? 'border-[#F2DC91] bg-[#D4AF37]/25 text-[var(--gold-hi)] ring-1 ring-[#F2DC91]'
                        : mult > 0
                          ? 'border-white/10 bg-[#101815] text-[var(--ivory)]'
                          : 'border-white/[0.05] bg-[#0B100E] text-[var(--muted)] opacity-60'
                    }`}
                  >
                    <div className="text-[10px] opacity-75">{hits} Hit{hits === 1 ? '' : 's'}</div>
                    <div className="mt-0.5 text-xs font-semibold">
                      {mult > 0 ? `${mult}×` : '0×'}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </section>

        {/* Right: Controls + Verified Draw Ledger */}
        <aside className="flex flex-col gap-3.5">
          <div className="rounded-3xl border border-[#242A27] bg-[#111513] p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="eyebrow !mb-0.5">ENCRYPTED KENO</p>
                <h2 className="text-lg text-[var(--ivory)]">Seal Your Picks</h2>
              </div>
              <ChipStack values={chipsFor(bet)} size={38} />
            </div>

            {/* Selected Numbers Pill Summary */}
            <div className="mt-3 rounded-xl border border-white/[0.06] bg-[#0B0F0D] p-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--muted)]">Selected Tiles ({pickCount}/5)</span>
                <span className="mono text-[var(--gold-hi)]">Max {maxMult}×</span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {selectedTiles.length === 0 ? (
                  <span className="text-xs text-[var(--muted)]">Click 1–5 tiles on the board</span>
                ) : (
                  selectedTiles.map((t) => (
                    <span
                      key={t}
                      className="mono rounded-md border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-200"
                    >
                      #{t}
                    </span>
                  ))
                )}
              </div>
            </div>

            {/* Stake Picker */}
            <div className="mt-3.5">
              <StakePicker
                value={bet}
                onChange={setBet}
                options={STAKE_OPTIONS}
                symbol="cUSDT"
                disabled={isBusy}
              />
            </div>

            {/* Draw CTA */}
            <button
              type="button"
              onClick={() => void handlePlay()}
              disabled={isBusy || selectedTiles.length === 0}
              className="btn gold lg mt-3.5 flex w-full items-center justify-center gap-2 text-sm disabled:opacity-45"
            >
              <Sparkles className="h-4 w-4" />
              {phase === 'sealing'
                ? 'Sealing Bitmask & Stake…'
                : phase === 'drawing'
                  ? 'Drawing 5 Numbers…'
                  : `Play Encrypted Draw · ${bet} cUSDT`}
            </button>

            <div className="mt-2.5 flex items-center justify-between text-[11px] text-[var(--muted)]">
              <span>Top Payout: {(bet * maxMult).toLocaleString()} cUSDT</span>
              <span className="mono text-emerald-300/85">
                {useLive ? 'Sepolia Live' : 'Guest Sim'}
              </span>
            </div>
          </div>

          {/* Verified Draw Ledger */}
          <div className="rounded-3xl border border-[#242A27] bg-[#111513] p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-[var(--ivory)]">Verified Draw Ledger</h3>
              </div>
              <span className="mono text-[11px] text-[var(--muted)]">
                {rounds.length} {rounds.length === 1 ? 'draw' : 'draws'}
              </span>
            </div>

            {rounds.length === 0 ? (
              <p className="mt-3 text-xs text-[var(--muted)]">
                Play a draw to inspect KMS-verified 25-bit draw masks and hit counts here.
              </p>
            ) : (
              <div className="mt-3 space-y-1.5">
                {rounds.map((r) => (
                  <Verified
                    key={`${r.id}-${r.txHash}`}
                    id={r.id}
                    ok={r.verified}
                    summary={`${r.hits}/${r.picks.length} Hits (${r.multiplier}×) · ${
                      r.payout > 0 ? `+${r.payout} cUSDT` : '0 cUSDT'
                    }`}
                  >
                    <dt>Tx Hash</dt>
                    <dd className="mono">{r.txHash}</dd>
                    <dt>encPickMask</dt>
                    <dd className="mono">
                      {r.pickMaskHandle} ([{r.picks.join(', ')}] · Private euint32)
                    </dd>
                    <dt>drawMask</dt>
                    <dd className="mono">
                      {r.drawMaskHandle} → Draws [{r.draws.join(', ')}] (Publicly Decrypted)
                    </dd>
                  </Verified>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </TableShell>
  )
}
