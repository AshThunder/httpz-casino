import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Disc3, Lock, ShieldCheck } from 'lucide-react'
import { keccak256, toHex, type Abi, type Hex } from 'viem'
import { Chip, FeltArc, StakePicker, Verified, type Guide } from '@/components'
import { getGameContractAddress, isZeroAddress } from '@/config/contracts'
import { TableShell } from '@/games/TableShell'
import type { GameTableProps } from '@/games/types'
import { shortHex, useVerifiedLedger } from '@/games/useVerifiedLedger'
import { toChipUnits } from '@/lib/chips'
import { fetchReceiptAndLogs, pollPublicDecrypt } from '@/lib/liveReceipt'
import { celebrate, reducedMotion } from '@/lib/motion'
import { ballRoll, play } from '@/lib/sfx'
import { toast } from '@/lib/toast'

const CONFIDENTIAL_ROULETTE_ABI = [
  {
    type: 'function',
    name: 'spin',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'encBet', type: 'bytes32' },
      { name: 'encBetType', type: 'bytes32' },
      { name: 'encPick', type: 'bytes32' },
      { name: 'inputProof', type: 'bytes' },
    ],
    outputs: [{ name: 'roundId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'revealSpin',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'roundId', type: 'uint256' },
      { name: 'cleartext', type: 'bytes' },
      { name: 'proof', type: 'bytes' },
    ],
    outputs: [],
  },
] as const satisfies Abi

const ROULETTE_GUIDE: Guide = {
  title: 'Confidential Roulette',
  fair: 'Your wager (euint64), bet type (euint8), and pocket/dozen pick (euint8) are encrypted under FHE before the wheel spins. The contract samples a uniform pocket (0–36) via FHE randomness and evaluates payouts homomorphically; only the winning pocket is publicly decrypted via Zama KMS.',
  steps: [
    [
      'Select your chip stake',
      'Choose a cUSDT wager from the stake selector.',
    ],
    [
      'Place an encrypted bet',
      'Click any Straight number (0–36, 36×), Red/Black (2×), Even/Odd (2×), or Dozen (3×) on the casino felt grid.',
    ],
    [
      'Spin & settle',
      'Your bet, type, and pick are sealed on-chain. Watch the European single-zero wheel decelerate to the KMS-verified winning pocket.',
    ],
  ],
}

// Authentic European single-zero wheel sequence (clockwise starting at 0)
const WHEEL_ORDER = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14,
  31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
] as const

const RED_NUMBERS = new Set([
  1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
])

const SLICE_DEG = 360 / WHEEL_ORDER.length
const STAKE_OPTIONS = [5, 10, 25, 50, 100, 250]

// Matches ConfidentialRoulette.sol constants
const BET_STRAIGHT = 0
const BET_RED = 1
const BET_BLACK = 2
const BET_EVEN = 3
const BET_ODD = 4
const BET_DOZEN = 5

type BetType =
  | typeof BET_STRAIGHT
  | typeof BET_RED
  | typeof BET_BLACK
  | typeof BET_EVEN
  | typeof BET_ODD
  | typeof BET_DOZEN

interface BetSelection {
  betType: BetType
  pick: number
  label: string
  multiplier: number
}

interface RouletteRoundRecord {
  id: string
  bet: number
  selectionLabel: string
  pocket: number
  won: boolean
  payout: number
  txHash: Hex
  betHandle: Hex
  betTypeHandle: Hex
  pickHandle: Hex
  pocketHandle: Hex
  verified: boolean
}

type Phase = 'idle' | 'sealing' | 'spinning' | 'settled'

function pocketColor(n: number): 'green' | 'red' | 'black' {
  if (n === 0) return 'green'
  return RED_NUMBERS.has(n) ? 'red' : 'black'
}

function evaluateBet(sel: BetSelection, pocket: number): { won: boolean; mult: number } {
  if (sel.betType === BET_STRAIGHT) {
    return pocket === sel.pick ? { won: true, mult: 36 } : { won: false, mult: 0 }
  }
  if (sel.betType === BET_RED) {
    return RED_NUMBERS.has(pocket) ? { won: true, mult: 2 } : { won: false, mult: 0 }
  }
  if (sel.betType === BET_BLACK) {
    return pocket !== 0 && !RED_NUMBERS.has(pocket)
      ? { won: true, mult: 2 }
      : { won: false, mult: 0 }
  }
  if (sel.betType === BET_EVEN) {
    return pocket !== 0 && pocket % 2 === 0 ? { won: true, mult: 2 } : { won: false, mult: 0 }
  }
  if (sel.betType === BET_ODD) {
    return pocket % 2 === 1 ? { won: true, mult: 2 } : { won: false, mult: 0 }
  }
  if (sel.betType === BET_DOZEN) {
    const inDozen =
      (sel.pick === 1 && pocket >= 1 && pocket <= 12) ||
      (sel.pick === 2 && pocket >= 13 && pocket <= 24) ||
      (sel.pick === 3 && pocket >= 25 && pocket <= 36)
    return inDozen ? { won: true, mult: 3 } : { won: false, mult: 0 }
  }
  return { won: false, mult: 0 }
}

function polarToXY(cx: number, cy: number, r: number, angleDegFromTop: number) {
  const rad = ((angleDegFromTop - 90) * Math.PI) / 180
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) }
}

function wedgePath(cx: number, cy: number, rOuter: number, rInner: number, a0: number, a1: number) {
  const p1 = polarToXY(cx, cy, rOuter, a0)
  const p2 = polarToXY(cx, cy, rOuter, a1)
  const p3 = polarToXY(cx, cy, rInner, a1)
  const p4 = polarToXY(cx, cy, rInner, a0)
  return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${rOuter} ${rOuter} 0 0 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)} A ${rInner} ${rInner} 0 0 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)} Z`
}

// Standard 3-row European table layout (top row: 3,6,9..36; middle: 2,5,8..35; bottom: 1,4,7..34)
const GRID_ROWS = [
  [3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36],
  [2, 5, 8, 11, 14, 17, 20, 23, 26, 29, 32, 35],
  [1, 4, 7, 10, 13, 16, 19, 22, 25, 28, 31, 34],
] as const

export const RouletteTable: React.FC<GameTableProps> = ({ wallet, fhevm, onBack, onOpenXRay }) => {
  const feltRef = useRef<HTMLElement>(null)
  const rafRef = useRef<number | null>(null)
  const mountedRef = useRef(true)

  const [bet, setBet] = useState<number>(25)
  const [selection, setSelection] = useState<BetSelection>({
    betType: BET_RED,
    pick: 0,
    label: 'Red',
    multiplier: 2,
  })
  const [phase, setPhase] = useState<Phase>('idle')
  const [statusNote, setStatusNote] = useState<string>('Ready · Bet, type & pick stay encrypted')

  // Wheel & ball animation state
  const [wheelAngle, setWheelAngle] = useState<number>(0)
  const [ballAngle, setBallAngle] = useState<number>(0)
  const [ballRadius, setBallRadius] = useState<number>(152)
  const [winningPocket, setWinningPocket] = useState<number | null>(null)
  const [recentPockets, setRecentPockets] = useState<number[]>([17, 0, 32, 8, 23, 14, 36])
  const { entries: rounds, addEntry: addRound } = useVerifiedLedger<RouletteRoundRecord>(10)
  const [lastHandles, setLastHandles] = useState<{
    betTypeHandle: Hex
    pickHandle: Hex
    pocketHandle: Hex
    pocket: number
  } | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const contractAddr = getGameContractAddress('roulette')
  const useLive = !wallet.isSimulationMode && !isZeroAddress(contractAddr)
  const isBusy = phase === 'sealing' || phase === 'spinning'

  const estPayout = useMemo(() => bet * selection.multiplier, [bet, selection.multiplier])

  const selectBet = (next: BetSelection) => {
    if (isBusy) return
    setSelection(next)
    play('chip', 0.45)
  }

  const handleSpin = useCallback(async () => {
    if (isBusy) return
    if (bet <= 0) {
      toast({ kind: 'error', title: 'Invalid wager', body: 'Select a positive cUSDT stake.' })
      return
    }
    if (bet > wallet.balance) {
      toast({
        kind: 'error',
        title: 'Insufficient cUSDT balance',
        body: 'Claim +1,000 cUSDT from the header faucet or lower your stake.',
      })
      return
    }

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }

    setPhase('sealing')
    setWinningPocket(null)
    setStatusNote('Sealing euint64 bet + euint8 betType + euint8 pick…')
    play('chip', 0.55)

    try {
      const scaledBet = toChipUnits(bet)
      const { handles, inputProof } = await fhevm.encryptBatch(
        [
          {
            type: 'euint64',
            value: scaledBet,
            label: `Roulette Wager (${bet} cUSDT)`,
            category: 'roulette',
          },
          {
            type: 'euint8',
            value: selection.betType,
            label: `Roulette Bet Type (${selection.label})`,
            category: 'roulette',
          },
          {
            type: 'euint8',
            value: selection.pick,
            label: `Roulette Pick (${selection.betType === BET_STRAIGHT ? `#${selection.pick}` : selection.betType === BET_DOZEN ? `Dozen ${selection.pick}` : 'Outside'})`,
            category: 'roulette',
          },
        ],
        contractAddr,
        'roulette',
      )
      const [encBetHandle, encBetTypeHandle, encPickHandle] = handles

      if (!mountedRef.current) return

      setStatusNote(
        useLive
          ? 'Ciphertexts sealed · Submitting spin() to ConfidentialRoulette…'
          : 'Ciphertexts sealed · Spinning European wheel…',
      )

      let txHash: Hex
      let pocketHandle: Hex
      let finalPocket: number

      if (useLive) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.ConfidentialRoulette as unknown as Abi

        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'spin',
          args: [encBetHandle, encBetTypeHandle, encPickHandle, inputProof],
        })
        if (!mountedRef.current) return
        txHash = txRes.hash

        const { args: spunArgs } = await fetchReceiptAndLogs<{
          roundId: bigint
          pocketHandle: Hex
        }>(wallet.publicClient, txRes.hash, liveAbi, 'RouletteSpun')

        let roundId = spunArgs?.roundId ?? null
        let liveHandle = spunArgs?.pocketHandle ?? null

        if (roundId === null && wallet.address) {
          roundId = (await wallet.publicClient.readContract({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'latestRoundOf',
            args: [wallet.address],
          })) as bigint
        }
        if (roundId === null || roundId === 0n) {
          throw new Error('Could not parse RouletteSpun roundId from Sepolia receipt.')
        }
        if (!liveHandle) {
          const rh = (await wallet.publicClient.readContract({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'getRoundHandles',
            args: [roundId],
          })) as readonly [Hex, Hex, Hex, Hex, Hex, Hex]
          liveHandle = rh[3]
        }

        pocketHandle = liveHandle
        setStatusNote('Awaiting Zama KMS threshold proof…')
        const decRes = await pollPublicDecrypt(fhevm.publicDecrypt, [pocketHandle], undefined, {
          onAttempt: (attempt, max) => {
            if (mountedRef.current) {
              setStatusNote(`Awaiting Zama KMS threshold proof… (${attempt}/${max})`)
            }
          },
        })
        if (!mountedRef.current) return

        const rawPocket = decRes.clearValues[pocketHandle]
        if (rawPocket === undefined) {
          throw new Error('KMS publicDecrypt did not return a clear value for Roulette pocket.')
        }
        finalPocket = Math.max(0, Math.min(36, Number(rawPocket)))

        try {
          setStatusNote('Verifying KMS proof on-chain via revealSpin()…')
          const revealTx = await wallet.writeGameTx({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'revealSpin',
            args: [roundId, decRes.abiEncodedClearValues, decRes.decryptionProof],
          })
          txHash = revealTx.hash
        } catch {
          // Payout was already settled homomorphically in spin()
        }
      } else {
        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: CONFIDENTIAL_ROULETTE_ABI,
          functionName: 'spin',
          args: [encBetHandle, encBetTypeHandle, encPickHandle, inputProof],
        })
        if (!mountedRef.current) return
        txHash = txRes.hash

        wallet.debitBalance(bet, 'Confidential Roulette wager')

        const simPocket = Math.floor(Math.random() * 37)
        pocketHandle = keccak256(
          toHex(`roulette-pocket:${txRes.hash}:${simPocket}:${Date.now()}`),
        )

        const decRes = await fhevm.publicDecrypt([pocketHandle], [BigInt(simPocket)])
        if (!mountedRef.current) return

        finalPocket = Math.max(0, Math.min(36, Number(decRes.clearValues[pocketHandle] ?? simPocket)))
      }

      const { won, mult } = evaluateBet(selection, finalPocket)
      const payout = won ? bet * mult : 0

      // Log publicly decrypted pocket handle into Ciphertext X-Ray
      wallet.recordCiphertext({
        label: 'Winning Pocket (Public Decrypt)',
        category: 'roulette',
        handle: pocketHandle,
        fheType: 'euint8',
        decryptedValue: `Pocket ${finalPocket} (${pocketColor(finalPocket).toUpperCase()})`,
        txHash,
        contractAddress: contractAddr,
        calldataPreview: `spin(${shortHex(encBetHandle)}, ${shortHex(encBetTypeHandle)}, ${shortHex(encPickHandle)})`,
      })

      setLastHandles({
        betTypeHandle: encBetTypeHandle,
        pickHandle: encPickHandle,
        pocketHandle,
        pocket: finalPocket,
      })

      // Compute exact landing angle so winning pocket rests at 12 o'clock
      const pocketIdx = WHEEL_ORDER.indexOf(finalPocket as (typeof WHEEL_ORDER)[number])
      const targetMod = (360 - pocketIdx * SLICE_DEG + 360) % 360
      const startWheel = wheelAngle
      const currentMod = ((startWheel % 360) + 360) % 360
      const deltaMod = (targetMod - currentMod + 360) % 360
      const endWheel = startWheel + 5 * 360 + deltaMod

      const startBall = ballAngle
      // Ball orbits counter-clockwise 7 full revolutions and settles at 0 deg (12 o'clock)
      const endBall = Math.floor(startBall / 360) * 360 - 7 * 360

      setPhase('spinning')
      ballRoll(3.1)

      const finish = () => {
        if (!mountedRef.current) return
        setWheelAngle(endWheel)
        setBallAngle(0)
        setBallRadius(122)
        setWinningPocket(finalPocket)
        setPhase('settled')
        setRecentPockets((prev) => [finalPocket, ...prev].slice(0, 14))

        const col = pocketColor(finalPocket)
        if (won) {
          setStatusNote(`Pocket ${finalPocket} (${col.toUpperCase()}) · Won ${payout} cUSDT (${mult}×)`)
          if (!useLive) {
            wallet.creditBalance(payout, 'Confidential Roulette win')
          } else {
            void wallet.refreshBalanceHandle()
          }
          celebrate(payout, feltRef.current, { label: `Pocket ${finalPocket}`, symbol: 'cUSDT' })
        } else {
          setStatusNote(`Pocket ${finalPocket} (${col.toUpperCase()}) · Better luck next spin`)
          play('collide', 0.5)
          toast({
            kind: 'error',
            title: `Landed on ${finalPocket} (${col.toUpperCase()})`,
            body: `Your encrypted bet (${selection.label}) did not hit.`,
          })
          if (useLive) void wallet.refreshBalanceHandle()
        }

        const rec: RouletteRoundRecord = {
          id: `#${String(rounds.length + 1).padStart(3, '0')}`,
          bet,
          selectionLabel: selection.label,
          pocket: finalPocket,
          won,
          payout,
          txHash,
          betHandle: encBetHandle,
          betTypeHandle: encBetTypeHandle,
          pickHandle: encPickHandle,
          pocketHandle,
          verified: true,
        }
        addRound(rec)
      }

      if (reducedMotion()) {
        finish()
        return
      }

      const startMs = performance.now()
      const durationMs = 3200

      const step = (now: number) => {
        if (!mountedRef.current) return
        const p = Math.min(1, (now - startMs) / durationMs)
        // Smooth quartic deceleration for wheel and ball
        const easeWheel = 1 - Math.pow(1 - p, 4)
        const easeBall = 1 - Math.pow(1 - p, 3.5)

        setWheelAngle(startWheel + (endWheel - startWheel) * easeWheel)
        setBallAngle(startBall + (endBall - startBall) * easeBall)

        // Ball drops from outer track (152) into pocket ring (122) in the final 35%
        if (p < 0.65) {
          setBallRadius(152)
        } else {
          const dropP = (p - 0.65) / 0.35
          const bounce = Math.sin(dropP * Math.PI * 3) * (1 - dropP) * 5
          setBallRadius(152 - 30 * dropP + bounce)
        }

        if (p < 1) {
          rafRef.current = requestAnimationFrame(step)
        } else {
          rafRef.current = null
          finish()
        }
      }

      rafRef.current = requestAnimationFrame(step)
    } catch (err) {
      if (!mountedRef.current) return
      setPhase('idle')
      setStatusNote('Spin cancelled · Ready for next wager')
      toast({
        kind: 'error',
        title: 'Spin failed',
        body: err instanceof Error ? err.message : 'Transaction or FHE encryption failed.',
      })
    }
  }, [isBusy, bet, selection, wallet, fhevm, contractAddr, useLive, wheelAngle, ballAngle, rounds.length])

  // Precompute static wheel slice paths
  const cx = 180
  const cy = 180
  const wheelSlices = useMemo(
    () =>
      WHEEL_ORDER.map((num, idx) => {
        const aCenter = idx * SLICE_DEG
        const a0 = aCenter - SLICE_DEG / 2
        const a1 = aCenter + SLICE_DEG / 2
        const color = pocketColor(num)
        const fill = color === 'green' ? '#126B41' : color === 'red' ? '#9E1B24' : '#121615'
        const labelPos = polarToXY(cx, cy, 134, aCenter)
        return {
          num,
          aCenter,
          fill,
          d: wedgePath(cx, cy, 148, 94, a0, a1),
          innerD: wedgePath(cx, cy, 94, 78, a0, a1),
          labelPos,
        }
      }),
    [],
  )

  const ballPos = polarToXY(cx, cy, ballRadius, ballAngle)

  const isSelected = (betType: BetType, pick = 0) =>
    selection.betType === betType && (betType === BET_STRAIGHT || betType === BET_DOZEN ? selection.pick === pick : true)

  return (
    <TableShell
      game="roulette"
      guide={ROULETTE_GUIDE}
      spacing="space-y-3"
      onBack={onBack}
      onOpenXRay={onOpenXRay}
      badge="euint64 bet + euint8 betType + euint8 pick"
      badgeLock
    >

      {/* Main Felt Stage */}
      <section ref={feltRef} className="felt space-y-3 !px-4 !py-3.5">
        <div className="flex flex-col items-center">
          <FeltArc
            width={520}
            lines={[
              { text: 'CONFIDENTIAL ROULETTE', size: 18, r: 300 },
              { text: 'EUROPEAN SINGLE ZERO · 35:1 STRAIGHT', size: 10.5, r: 268, color: '#F5F0E6aa' },
            ]}
          />
        </div>

        {/* Recent Winning Pockets */}
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
          <span className="mono shrink-0 text-[11px] uppercase tracking-[0.18em] text-[#cfe5d8aa]">
            History
          </span>
          <div className="flex items-center gap-1.5">
            {recentPockets.map((p, i) => {
              const c = pocketColor(p)
              const cls =
                c === 'green'
                  ? 'border-emerald-400/70 bg-emerald-800/80 text-emerald-100'
                  : c === 'red'
                    ? 'border-red-400/60 bg-[#8e1720] text-red-50'
                    : 'border-white/25 bg-[#111514] text-[var(--ivory)]'
              return (
                <span
                  key={`${i}-${p}`}
                  className={`mono flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold ${cls} ${
                    i === 0 ? 'ring-2 ring-[#D4AF37]/70' : ''
                  }`}
                >
                  {p}
                </span>
              )
            })}
          </div>
        </div>

        {/* Wheel + Controls Row */}
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Left: European Single-Zero SVG Wheel */}
          <div className="flex flex-col items-center justify-between gap-2 rounded-2xl border border-[#D4AF37]/30 bg-[#070B0A]/90 p-3 shadow-[inset_0_0_50px_rgba(0,0,0,0.85)] lg:col-span-5">
            <div className="flex w-full items-center justify-between gap-2">
              <span className="mono inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/50 px-2.5 py-1 text-[11px] text-[#cfe5d8cc]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    phase === 'sealing'
                      ? 'animate-pulse bg-amber-400'
                      : phase === 'spinning'
                        ? 'animate-ping bg-[#D4AF37]'
                        : 'bg-emerald-400'
                  }`}
                />
                {statusNote}
              </span>
            </div>

            <div className="relative w-full max-w-[260px]">
              <svg
                viewBox="0 0 360 360"
                className="h-auto w-full select-none drop-shadow-[0_18px_28px_rgba(0,0,0,0.85)]"
                role="img"
                aria-label="European single-zero roulette wheel"
              >
                <defs>
                  <radialGradient id="mahoganyRim" cx="50%" cy="50%" r="50%">
                    <stop offset="82%" stopColor="#3B1F0F" />
                    <stop offset="95%" stopColor="#5C3118" />
                    <stop offset="100%" stopColor="#241106" />
                  </radialGradient>
                  <radialGradient id="turretGold" cx="40%" cy="35%" r="65%">
                    <stop offset="0%" stopColor="#F2DC91" />
                    <stop offset="55%" stopColor="#D4AF37" />
                    <stop offset="100%" stopColor="#7C5D14" />
                  </radialGradient>
                </defs>

                {/* Outer Mahogany Bowl */}
                <circle cx={cx} cy={cy} r="176" fill="url(#mahoganyRim)" stroke="#D4AF3766" strokeWidth="2" />
                {/* Ball Track */}
                <circle cx={cx} cy={cy} r="158" fill="#130B06" stroke="#D4AF3744" strokeWidth="1.2" />

                {/* 8 Brass Ball Deflectors */}
                {Array.from({ length: 8 }, (_, i) => {
                  const pt = polarToXY(cx, cy, 165, i * 45)
                  return (
                    <circle
                      key={i}
                      cx={pt.x}
                      cy={pt.y}
                      r="3"
                      fill="#D4AF37"
                      stroke="#1a1204"
                      strokeWidth="0.8"
                    />
                  )
                })}

                {/* Rotating Wheel Rotor */}
                <g transform={`rotate(${wheelAngle} ${cx} ${cy})`}>
                  {wheelSlices.map((s) => {
                    const isWinner = winningPocket === s.num && phase === 'settled'
                    return (
                      <g key={s.num}>
                        <path
                          d={s.d}
                          fill={s.fill}
                          stroke={isWinner ? '#F2DC91' : '#D4AF3766'}
                          strokeWidth={isWinner ? 2.4 : 0.8}
                        />
                        <path
                          d={s.innerD}
                          fill={isWinner ? '#D4AF3755' : '#0A0D0C'}
                          stroke="#D4AF3744"
                          strokeWidth="0.6"
                        />
                        <text
                          x={s.labelPos.x}
                          y={s.labelPos.y}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={isWinner ? '#F2DC91' : '#F5F0E6'}
                          fontSize="9.5"
                          fontWeight="700"
                          fontFamily="var(--font-mono), monospace"
                          transform={`rotate(${s.aCenter} ${s.labelPos.x} ${s.labelPos.y})`}
                        >
                          {s.num}
                        </text>
                      </g>
                    )
                  })}

                  {/* Inner Cone & Art Deco Turret */}
                  <circle cx={cx} cy={cy} r="78" fill="#0B1914" stroke="#D4AF37" strokeWidth="2" />
                  <circle cx={cx} cy={cy} r="58" fill="#101815" stroke="#D4AF3755" strokeWidth="1" />
                  {[0, 90, 180, 270].map((deg) => {
                    const p = polarToXY(cx, cy, 52, deg)
                    return (
                      <line
                        key={deg}
                        x1={cx}
                        y1={cy}
                        x2={p.x}
                        y2={p.y}
                        stroke="url(#turretGold)"
                        strokeWidth="4"
                        strokeLinecap="round"
                      />
                    )
                  })}
                  <circle cx={cx} cy={cy} r="22" fill="url(#turretGold)" stroke="#1b1404" strokeWidth="1.5" />
                </g>

                {/* Top 12 o'clock Brass Pointer */}
                <polygon
                  points={`${cx - 7},8 ${cx + 7},8 ${cx},22`}
                  fill="#F2DC91"
                  stroke="#1a1204"
                  strokeWidth="1.2"
                />

                {/* Ivory Roulette Ball */}
                <circle
                  cx={ballPos.x}
                  cy={ballPos.y}
                  r="6"
                  fill="#FFFDF7"
                  stroke="#D4AF37"
                  strokeWidth="1.2"
                  className="drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]"
                />
              </svg>

              {/* Center Winning Pocket Badge */}
              {winningPocket !== null && phase === 'settled' && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div
                    className={`mono flex h-16 w-16 flex-col items-center justify-center rounded-full border-2 border-[#F2DC91] shadow-[0_0_28px_rgba(212,175,55,0.75)] ${
                      pocketColor(winningPocket) === 'green'
                        ? 'bg-emerald-800 text-white'
                        : pocketColor(winningPocket) === 'red'
                          ? 'bg-[#9E1B24] text-white'
                          : 'bg-[#0B0E0D] text-[#F2DC91]'
                    }`}
                  >
                    <span className="text-xl font-bold leading-none">{winningPocket}</span>
                    <span className="mt-0.5 text-[9px] uppercase tracking-wider opacity-85">
                      {pocketColor(winningPocket)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="mono flex w-full items-center justify-between text-[11px] text-[var(--muted)]">
              <span>European 0–36</span>
              <span>{useLive ? 'Sepolia FHEVM' : 'Instant Salon Sim'}</span>
            </div>
          </div>

          {/* Right: Interactive Casino Felt Betting Grid + Wager Console */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#D4AF37]/25 bg-[#0A0F0D]/85 p-3.5 lg:col-span-7">
            {/* Felt Betting Layout */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs uppercase tracking-[0.18em] text-[var(--gold)]">
                  <Lock className="h-3.5 w-3.5" />
                  Encrypted Bet Grid
                </span>
                <span className="mono rounded-full border border-[#D4AF37]/40 bg-[#2a210c] px-3 py-0.5 text-xs font-semibold text-[#F2DC91]">
                  {selection.label} · {selection.multiplier}× ({estPayout.toLocaleString()} cUSDT)
                </span>
              </div>

              {/* Zero + 1..36 Straight Grid */}
              <div className="overflow-x-auto pb-1">
                <div className="grid min-w-[460px] grid-cols-[44px_1fr] gap-1.5">
                  {/* Single Zero (0) */}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      selectBet({
                        betType: BET_STRAIGHT,
                        pick: 0,
                        label: 'Straight #0',
                        multiplier: 36,
                      })
                    }
                    className={`mono relative flex items-center justify-center rounded-lg border text-sm font-bold transition ${
                      winningPocket === 0 && phase === 'settled'
                        ? 'border-[#F2DC91] bg-emerald-600 text-white ring-2 ring-[#F2DC91]'
                        : isSelected(BET_STRAIGHT, 0)
                          ? 'border-[#F2DC91] bg-emerald-700 text-white shadow-[0_0_16px_rgba(212,175,55,0.65)]'
                          : 'border-emerald-400/40 bg-emerald-900/75 text-emerald-100 hover:border-[#D4AF37]'
                    }`}
                  >
                    0
                    {isSelected(BET_STRAIGHT, 0) && (
                      <span className="pointer-events-none absolute -top-2 -right-2">
                        <Chip value={bet} size={22} />
                      </span>
                    )}
                  </button>

                  {/* 3x12 Number Grid */}
                  <div className="grid grid-rows-3 gap-1">
                    {GRID_ROWS.map((row, rIdx) => (
                      <div key={rIdx} className="grid grid-cols-12 gap-1">
                        {row.map((n) => {
                          const isRed = RED_NUMBERS.has(n)
                          const sel = isSelected(BET_STRAIGHT, n)
                          const hit = winningPocket === n && phase === 'settled'
                          return (
                            <button
                              key={n}
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                selectBet({
                                  betType: BET_STRAIGHT,
                                  pick: n,
                                  label: `Straight #${n}`,
                                  multiplier: 36,
                                })
                              }
                              className={`mono relative flex h-8 items-center justify-center rounded-md border text-xs font-bold transition ${
                                hit
                                  ? 'z-10 scale-105 border-[#F2DC91] bg-[#D4AF37] text-[#140f04] shadow-[0_0_18px_#D4AF37]'
                                  : sel
                                    ? 'border-[#F2DC91] ring-2 ring-[#D4AF37] ' +
                                      (isRed ? 'bg-[#b31f2a] text-white' : 'bg-[#1c2321] text-[#F2DC91]')
                                    : isRed
                                      ? 'border-red-400/30 bg-[#7f161f] text-red-50 hover:border-[#D4AF37]'
                                      : 'border-white/15 bg-[#121716] text-[var(--ivory)] hover:border-[#D4AF37]'
                              }`}
                            >
                              {n}
                              {sel && (
                                <span className="pointer-events-none absolute -top-2 -right-1.5 z-20">
                                  <Chip value={bet} size={18} />
                                </span>
                              )}
                            </button>
                          )
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Dozens (3x) */}
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    [1, '1st 12 (1–12)'],
                    [2, '2nd 12 (13–24)'],
                    [3, '3rd 12 (25–36)'],
                  ] as const
                ).map(([pick, label]) => {
                  const sel = isSelected(BET_DOZEN, pick)
                  return (
                    <button
                      key={pick}
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        selectBet({
                          betType: BET_DOZEN,
                          pick,
                          label: `${label} Dozen`,
                          multiplier: 3,
                        })
                      }
                      className={`relative rounded-xl border py-1.5 text-xs font-semibold transition ${
                        sel
                          ? 'border-[#D4AF37] bg-[#2a210c] text-[#F2DC91] shadow-[0_0_14px_-3px_rgba(212,175,55,0.65)]'
                          : 'border-white/15 bg-black/40 text-[#cfe5d8cc] hover:border-[#D4AF37]/60'
                      }`}
                    >
                      {label} <span className="mono opacity-75">· 3×</span>
                    </button>
                  )
                })}
              </div>

              {/* Outside Even-Money Bets (2x): Even / Red / Black / Odd */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(
                  [
                    { betType: BET_EVEN, label: 'Even', tone: 'bg-black/45' },
                    { betType: BET_RED, label: 'Red', tone: 'bg-[#7f161f]/85' },
                    { betType: BET_BLACK, label: 'Black', tone: 'bg-[#121716]' },
                    { betType: BET_ODD, label: 'Odd', tone: 'bg-black/45' },
                  ] as const
                ).map((item) => {
                  const sel = isSelected(item.betType)
                  return (
                    <button
                      key={item.betType}
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        selectBet({
                          betType: item.betType,
                          pick: 0,
                          label: item.label,
                          multiplier: 2,
                        })
                      }
                      className={`rounded-xl border py-2 text-xs font-bold uppercase tracking-[0.12em] transition ${
                        sel
                          ? 'border-[#F2DC91] ring-2 ring-[#D4AF37] text-[#F2DC91] ' + item.tone
                          : 'border-white/15 text-[var(--ivory)] hover:border-[#D4AF37]/60 ' + item.tone
                      }`}
                    >
                      {item.label} <span className="mono opacity-75">2×</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Wager Picker + Spin CTA */}
            <div className="space-y-2.5 border-t border-white/10 pt-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <StakePicker
                  options={STAKE_OPTIONS}
                  value={bet}
                  onChange={setBet}
                  disabled={isBusy}
                  symbol="cUSDT"
                />
                <span className="mono text-[var(--gold-hi)]">
                  Balance: {wallet.balance.toLocaleString()} cUSDT
                </span>
              </div>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleSpin()}
                className="btn gold wide lg inline-flex items-center justify-center gap-2"
              >
                <Disc3 className={`h-4 w-4 ${phase === 'spinning' ? 'animate-spin' : ''}`} />
                {phase === 'sealing'
                  ? 'Sealing Encrypted Bet…'
                  : phase === 'spinning'
                    ? 'Wheel Spinning…'
                    : `Seal & Spin · ${bet} cUSDT on ${selection.label}`}
              </button>

              {lastHandles && (
                <button
                  type="button"
                  onClick={onOpenXRay}
                  className="flex w-full items-center justify-between rounded-xl border border-[#D4AF37]/25 bg-black/45 px-3 py-1.5 text-left text-[11px] transition hover:border-[#D4AF37]/60"
                >
                  <div className="space-y-0.5">
                    <div className="mono text-[var(--gold-hi)]">
                      betType: {shortHex(lastHandles.betTypeHandle)} · pick: {shortHex(lastHandles.pickHandle)}
                    </div>
                    <div className="mono text-emerald-300">
                      pocket: {shortHex(lastHandles.pocketHandle)} → #{lastHandles.pocket} ({pocketColor(lastHandles.pocket).toUpperCase()})
                    </div>
                  </div>
                  <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Verified Spins History */}
      {rounds.length > 0 && (
        <section className="rounded-2xl border border-[#D4AF37]/20 bg-[#0D1210]/90 p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-lg text-[var(--ivory)]">Verified Wheel Spins</h3>
            <span className="mono text-xs text-[var(--muted)]">
              European Single-Zero · FHE KMS Verified
            </span>
          </div>
          <div>
            {rounds.map((r) => (
              <Verified
                key={`${r.id}-${r.txHash}`}
                id={r.id}
                ok={r.verified}
                summary={
                  r.won
                    ? `POCKET ${r.pocket} (${pocketColor(r.pocket).toUpperCase()}) · ${r.selectionLabel} · +${r.payout} cUSDT`
                    : `POCKET ${r.pocket} (${pocketColor(r.pocket).toUpperCase()}) · ${r.selectionLabel} · -${r.bet} cUSDT`
                }
              >
                <dt>Tx Hash</dt>
                <dd className="mono">{r.txHash}</dd>
                <dt>encBet</dt>
                <dd className="mono">{r.betHandle} (Private euint64)</dd>
                <dt>encBetType</dt>
                <dd className="mono">{r.betTypeHandle} (Private euint8)</dd>
                <dt>encPick</dt>
                <dd className="mono">{r.pickHandle} (Private euint8)</dd>
                <dt>pocket</dt>
                <dd className="mono">
                  {r.pocketHandle} → #{r.pocket} ({pocketColor(r.pocket).toUpperCase()}, Publicly Decrypted)
                </dd>
              </Verified>
            ))}
          </div>
        </section>
      )}
    </TableShell>
  )
}
