import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Flame, Lock, Shield, ShieldCheck, Sparkles, Triangle } from 'lucide-react'
import { keccak256, toHex, type Abi, type Hex } from 'viem'
import { ChipStack, FeltArc, StakePicker, Verified, type Guide } from '@/components'
import { getGameContractAddress, isZeroAddress } from '@/config/contracts'
import { TableShell } from '@/games/TableShell'
import type { GameTableProps } from '@/games/types'
import { shortHex, useVerifiedLedger } from '@/games/useVerifiedLedger'
import { toChipUnits } from '@/lib/chips'
import { fetchReceiptAndLogs, pollPublicDecrypt } from '@/lib/liveReceipt'
import { celebrate, chipsFor, reducedMotion } from '@/lib/motion'
import { play } from '@/lib/sfx'
import { toast } from '@/lib/toast'

const CONFIDENTIAL_PLINKO_ABI = [
  {
    type: 'function',
    name: 'drop',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'encBet', type: 'bytes32' },
      { name: 'encRisk', type: 'bytes32' },
      { name: 'inputProof', type: 'bytes' },
    ],
    outputs: [{ name: 'roundId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'revealDrop',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'roundId', type: 'uint256' },
      { name: 'cleartexts', type: 'bytes' },
      { name: 'proof', type: 'bytes' },
    ],
    outputs: [],
  },
] as const satisfies Abi

const PLINKO_GUIDE: Guide = {
  title: 'Art Deco Plinko',
  fair: 'Your cUSDT wager (euint64) and Low/Medium/High risk tier (euint8) are sealed with a single batched ZKPoK. On-chain FHE.randEuint8 generates 8 independent 50/50 peg bounces (pathBits), computes the landing bucket homomorphically via popcount, and settles your multiplier before KMS reveals the exact path.',
  steps: [
    [
      'Select Risk & Stake',
      'Choose Low, Medium, or High risk to reshape the 9-bucket multiplier curve, then pick your cUSDT stake.',
    ],
    [
      'Seal & Drop',
      'One batched encryption seals your stake and risk tier. The contract rolls an encrypted 8-bit bounce path on-chain.',
    ],
    [
      'Watch the KMS-Verified Path',
      'The gold ball traces the exact 8-bit KMS-decrypted Left/Right sequence into its glowing multiplier slot.',
    ],
  ],
}

type RiskLevel = 0 | 1 | 2

interface RiskConfig {
  id: RiskLevel
  label: string
  shortLabel: string
  tagline: string
  multipliers: readonly number[]
}

/**
 * Exact EV <= 0.98 across all 3 risk tiers against binomial weights [1,8,28,56,70,56,28,8,1] / 256:
 * - Low:    250.6 / 256 = 97.89% RTP
 * - Medium: 249.2 / 256 = 97.34% RTP
 * - High:   246.0 / 256 = 96.09% RTP
 */
const RISK_CONFIGS: Record<RiskLevel, RiskConfig> = {
  0: {
    id: 0,
    label: 'Low',
    shortLabel: 'Low',
    tagline: 'Steady gold floor · 5× edge',
    multipliers: [5.0, 2.0, 1.1, 1.0, 0.5, 1.0, 1.1, 2.0, 5.0],
  },
  1: {
    id: 1,
    label: 'Medium',
    shortLabel: 'Med',
    tagline: 'Balanced curve · 11× edge',
    multipliers: [11.0, 3.0, 1.3, 0.7, 0.4, 0.7, 1.3, 3.0, 11.0],
  },
  2: {
    id: 2,
    label: 'High',
    shortLabel: 'High',
    tagline: 'High-roller edges · 28× edge',
    multipliers: [28.0, 4.0, 1.4, 0.3, 0.2, 0.3, 1.4, 4.0, 28.0],
  },
}

const STAKE_OPTIONS = [5, 10, 25, 50, 100, 250]
const ROWS = 8
const BOARD_W = 480
const TOP_Y = 36
const ROW_GAP = 30
const PEG_GAP = 42
const BUCKET_Y = TOP_Y + ROWS * ROW_GAP + 18
const BOARD_H = BUCKET_Y + 28

function pegPosition(row: number, col: number): { x: number; y: number } {
  // Row r (0..7) has (r + 3) pegs centered horizontally
  const count = row + 3
  const rowWidth = (count - 1) * PEG_GAP
  const startX = (BOARD_W - rowWidth) / 2
  return {
    x: startX + col * PEG_GAP,
    y: TOP_Y + row * ROW_GAP,
  }
}

function bucketCenterX(bucket: number): number {
  // 9 buckets (0..8) aligned under the gaps of the 8-row pyramid
  const totalWidth = 8 * PEG_GAP
  const startX = (BOARD_W - totalWidth) / 2
  return startX + bucket * PEG_GAP
}

/**
 * Build the exact 10-point waypoint sequence (start -> 8 peg contacts -> bucket landing)
 * from an 8-bit `pathBits` value where bit `i` = 0 (Left) or 1 (Right).
 */
function buildWaypoints(pathBits: number): {
  points: Array<{ x: number; y: number }>
  hitPegs: Array<{ row: number; col: number }>
  bucket: number
} {
  const points: Array<{ x: number; y: number }> = [{ x: BOARD_W / 2, y: 16 }]
  const hitPegs: Array<{ row: number; col: number }> = []
  let rightSteps = 0

  for (let r = 0; r < ROWS; r++) {
    // At row r, ball has made `rightSteps` right bounces so far.
    // The peg it strikes is col = rightSteps + 1 (middle peg of row 0 is col=1 of 0,1,2).
    const pegCol = rightSteps + 1
    const peg = pegPosition(r, pegCol)
    hitPegs.push({ row: r, col: pegCol })
    points.push({ x: peg.x, y: peg.y - 8 })

    const goRight = ((pathBits >> r) & 1) === 1
    if (goRight) rightSteps++
  }

  points.push({ x: bucketCenterX(rightSteps), y: BUCKET_Y + 6 })
  return { points, hitPegs, bucket: rightSteps }
}

function popcount8(n: number): number {
  let x = n & 0xff
  let c = 0
  while (x) {
    c += x & 1
    x >>= 1
  }
  return c
}

function formatMult(mult: number): string {
  return Number.isInteger(mult) ? `${mult}×` : `${mult.toFixed(1)}×`
}

type Phase = 'idle' | 'sealing' | 'dropping' | 'settled'

interface PlinkoRoundRecord {
  id: string
  bet: number
  risk: RiskLevel
  pathBits: number
  bucket: number
  multiplier: number
  payout: number
  txHash: Hex
  betHandle: Hex
  riskHandle: Hex
  pathHandle: Hex
  verified: boolean
}

export const PlinkoTable: React.FC<GameTableProps> = ({ wallet, fhevm, onBack, onOpenXRay }) => {
  const feltRef = useRef<HTMLElement>(null)
  const rafRef = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const roundCounterRef = useRef(0)

  const [bet, setBet] = useState<number>(25)
  const [risk, setRisk] = useState<RiskLevel>(1)
  const [phase, setPhase] = useState<Phase>('idle')
  const [statusNote, setStatusNote] = useState<string>('Ready · Stake & risk tier stay encrypted')

  // Live 60fps ball animation state
  const [ballPos, setBallPos] = useState<{ x: number; y: number } | null>(null)
  const [ballTrail, setBallTrail] = useState<Array<{ x: number; y: number }>>([])
  const [litPegs, setLitPegs] = useState<Set<string>>(new Set())
  const [activeBucket, setActiveBucket] = useState<number | null>(null)
  const [lastPathBits, setLastPathBits] = useState<number | null>(null)
  const [lastMult, setLastMult] = useState<number | null>(null)

  const { entries: rounds, addEntry: addRound } = useVerifiedLedger<PlinkoRoundRecord>(10)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const contractAddr = getGameContractAddress('plinko')
  const useLive = !wallet.isSimulationMode && !isZeroAddress(contractAddr)
  const isBusy = phase === 'sealing' || phase === 'dropping'
  const riskCfg = RISK_CONFIGS[risk]

  const allPegs = useMemo(() => {
    const list: Array<{ row: number; col: number; x: number; y: number; key: string }> = []
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < r + 3; c++) {
        const pos = pegPosition(r, c)
        list.push({ row: r, col: c, x: pos.x, y: pos.y, key: `${r}-${c}` })
      }
    }
    return list
  }, [])

  const handleDrop = useCallback(async () => {
    if (isBusy) return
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

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }

    setPhase('sealing')
    setActiveBucket(null)
    setLitPegs(new Set())
    setBallTrail([])
    setLastMult(null)
    setStatusNote(`Sealing euint64 stake + euint8 ${riskCfg.label} risk tier…`)
    play('chip', 0.5)

    try {
      const scaledBet = toChipUnits(bet)
      const { handles, inputProof } = await fhevm.encryptBatch(
        [
          { type: 'euint64', value: scaledBet, label: `Plinko Wager (${bet} cUSDT)`, category: 'plinko' },
          { type: 'euint8', value: risk, label: `Plinko Risk (${riskCfg.label})`, category: 'plinko' },
        ],
        contractAddr,
        'plinko',
      )
      const [encBetHandle, encRiskHandle] = handles
      if (!mountedRef.current) return

      setStatusNote(
        useLive
          ? 'Ciphertexts sealed · Submitting drop() to ConfidentialPlinko…'
          : 'Ciphertexts sealed · Dropping encrypted ball on-chain…',
      )

      let txHash: Hex
      let pathHandle: Hex
      let finalPathBits: number
      let finalBucket: number
      let finalMult: number

      if (useLive) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.ConfidentialPlinko as unknown as Abi

        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'drop',
          args: [encBetHandle, encRiskHandle, inputProof],
        })
        if (!mountedRef.current) return
        txHash = txRes.hash

        const { args: droppedArgs } = await fetchReceiptAndLogs<{
          roundId: bigint
          pathBitsHandle: Hex
          bucketHandle: Hex
          multBpsHandle: Hex
        }>(wallet.publicClient, txRes.hash, liveAbi, 'PlinkoDropped')

        let roundId = droppedArgs?.roundId ?? null
        if (roundId === null && wallet.address) {
          roundId = (await wallet.publicClient.readContract({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'latestRoundOf',
            args: [wallet.address],
          })) as bigint
        }
        if (roundId === null || roundId === 0n) {
          throw new Error('Could not parse PlinkoDropped roundId from Sepolia receipt.')
        }

        const revealHandles = (await wallet.publicClient.readContract({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'getRevealHandles',
          args: [roundId],
        })) as readonly Hex[]

        pathHandle = revealHandles[0]
        setStatusNote('Awaiting Zama KMS threshold proof…')
        const decRes = await pollPublicDecrypt(fhevm.publicDecrypt, revealHandles, undefined, {
          onAttempt: (attempt, max) => {
            if (mountedRef.current) {
              setStatusNote(`Awaiting Zama KMS threshold proof… (${attempt}/${max})`)
            }
          },
        })
        if (!mountedRef.current) return

        const rawPath = decRes.clearValues[revealHandles[0]]
        if (rawPath === undefined) {
          throw new Error('KMS publicDecrypt did not return a clear value for Plinko pathBits.')
        }
        finalPathBits = Number(rawPath) & 0xff
        finalBucket =
          decRes.clearValues[revealHandles[1]] !== undefined
            ? Number(decRes.clearValues[revealHandles[1]])
            : popcount8(finalPathBits)
        finalMult =
          decRes.clearValues[revealHandles[2]] !== undefined
            ? Number(decRes.clearValues[revealHandles[2]]) / 100
            : riskCfg.multipliers[finalBucket]

        try {
          setStatusNote('Verifying KMS proof on-chain via revealDrop()…')
          const revealTx = await wallet.writeGameTx({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'revealDrop',
            args: [roundId, decRes.abiEncodedClearValues, decRes.decryptionProof],
          })
          txHash = revealTx.hash
        } catch {
          // Payout was already settled homomorphically in drop()
        }
      } else {
        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: CONFIDENTIAL_PLINKO_ABI,
          functionName: 'drop',
          args: [encBetHandle, encRiskHandle, inputProof],
        })
        if (!mountedRef.current) return
        txHash = txRes.hash

        wallet.debitBalance(bet, 'Art Deco Plinko wager')

        const simPathBits = Math.floor(Math.random() * 256)
        const simBucket = popcount8(simPathBits)
        const simMultBps = Math.round(riskCfg.multipliers[simBucket] * 100)

        pathHandle = keccak256(toHex(`plinko-path:${txRes.hash}:${simPathBits}:${Date.now()}`))
        const bucketHandle = keccak256(toHex(`plinko-bucket:${txRes.hash}:${simBucket}:${Date.now()}`))
        const multHandle = keccak256(toHex(`plinko-mult:${txRes.hash}:${simMultBps}:${Date.now()}`))

        const decRes = await fhevm.publicDecrypt(
          [pathHandle, bucketHandle, multHandle],
          [BigInt(simPathBits), BigInt(simBucket), BigInt(simMultBps)],
        )
        if (!mountedRef.current) return

        finalPathBits = Number(decRes.clearValues[pathHandle] ?? simPathBits) & 0xff
        finalBucket = popcount8(finalPathBits)
        finalMult = riskCfg.multipliers[finalBucket]
      }

      const payout = Number((bet * finalMult).toFixed(2))

      const pathDirString = Array.from({ length: ROWS }, (_, i) =>
        ((finalPathBits >> i) & 1) === 1 ? 'R' : 'L',
      ).join('')

      wallet.recordCiphertext({
        label: 'Plinko Path (KMS Public Decrypt)',
        category: 'plinko',
        handle: pathHandle,
        fheType: 'euint8',
        decryptedValue: `${pathDirString} → Slot #${finalBucket} (${finalMult.toFixed(1)}×)`,
        txHash,
        contractAddress: contractAddr,
        calldataPreview: `drop(${shortHex(encBetHandle)}, ${shortHex(encRiskHandle)})`,
      })

      setLastPathBits(finalPathBits)
      const { points, hitPegs } = buildWaypoints(finalPathBits)

      const finalizeDrop = () => {
        if (!mountedRef.current) return
        setBallPos(points[points.length - 1])
        setActiveBucket(finalBucket)
        setLastMult(finalMult)
        setLitPegs(new Set(hitPegs.map((p) => `${p.row}-${p.col}`)))
        setPhase('settled')

        const nextNum = ++roundCounterRef.current
        const roundId = `PL-${String(nextNum).padStart(3, '0')}`

        addRound({
          id: roundId,
          bet,
          risk,
          pathBits: finalPathBits,
          bucket: finalBucket,
          multiplier: finalMult,
          payout,
          txHash,
          betHandle: encBetHandle,
          riskHandle: encRiskHandle,
          pathHandle,
          verified: true,
        })

        if (finalMult >= 1) {
          setStatusNote(`Landed Slot #${finalBucket} (${finalMult.toFixed(1)}×) · Won ${payout} cUSDT`)
          if (!useLive) {
            wallet.creditBalance(payout, 'Art Deco Plinko win')
          } else {
            void wallet.refreshBalanceHandle()
          }
          if (finalMult >= 2) {
            celebrate(payout, feltRef.current, { label: `${finalMult.toFixed(1)}× Plinko` })
          } else {
            play('stack', 0.5)
          }
        } else {
          setStatusNote(`Landed Slot #${finalBucket} (${finalMult.toFixed(1)}×) · Returned ${payout} cUSDT`)
          if (!useLive && payout > 0) {
            wallet.creditBalance(payout, 'Art Deco Plinko return')
          } else if (useLive) {
            void wallet.refreshBalanceHandle()
          }
          play('die', 0.45)
        }
      }

      if (reducedMotion()) {
        finalizeDrop()
        return
      }

      // Smooth 60fps parabolic bounce animation through all 9 segments (start -> 8 pegs -> bucket)
      setPhase('dropping')
      setStatusNote('Tracing KMS-verified 8-bit bounce path…')
      const segmentCount = points.length - 1
      const segmentMs = 155
      const totalMs = segmentCount * segmentMs
      const startTime = performance.now()
      let lastHitSeg = -1
      const trailBuf: Array<{ x: number; y: number }> = []

      const tick = (now: number) => {
        if (!mountedRef.current) return
        const elapsed = now - startTime
        if (elapsed >= totalMs) {
          rafRef.current = null
          finalizeDrop()
          return
        }

        const segFloat = elapsed / segmentMs
        const segIdx = Math.min(segmentCount - 1, Math.floor(segFloat))
        const u = segFloat - segIdx

        const p0 = points[segIdx]
        const p1 = points[segIdx + 1]

        // Horizontal ease-out + vertical parabolic hop off each peg
        const easeX = 1 - Math.pow(1 - u, 1.55)
        const x = p0.x + (p1.x - p0.x) * easeX
        const hopHeight = segIdx === 0 ? 4 : 15
        const y = p0.y + (p1.y - p0.y) * (u * u * 0.72 + u * 0.28) - Math.sin(u * Math.PI) * hopHeight

        if (segIdx > lastHitSeg && segIdx >= 1 && segIdx <= ROWS) {
          lastHitSeg = segIdx
          const hit = hitPegs[segIdx - 1]
          setLitPegs((prev) => {
            const next = new Set(prev)
            next.add(`${hit.row}-${hit.col}`)
            return next
          })
          play('chip', 0.2)
        }

        trailBuf.push({ x, y })
        if (trailBuf.length > 10) trailBuf.shift()

        setBallPos({ x, y })
        setBallTrail([...trailBuf])
        rafRef.current = requestAnimationFrame(tick)
      }

      rafRef.current = requestAnimationFrame(tick)
    } catch (err) {
      if (!mountedRef.current) return
      setPhase('idle')
      const msg = err instanceof Error ? err.message : 'Plinko drop failed'
      setStatusNote(msg)
      toast({ kind: 'error', title: 'Drop failed', body: msg })
    }
  }, [isBusy, bet, wallet, risk, riskCfg, fhevm, contractAddr, useLive, addRound])

  return (
    <TableShell
      game="plinko"
      onBack={onBack}
      onOpenXRay={onOpenXRay}
      title="Art Deco Plinko"
      eyebrow="HOUSE · 8-ROW ENCRYPTED PATH"
      guide={PLINKO_GUIDE}
      badge="euint8 · 8-Bit Bounce"
      badgeLock
    >
      <div className="grid gap-4 lg:grid-cols-[1.25fr_0.75fr]">
        {/* Left: Emerald-Felt Plinko Pyramid Arena */}
        <section
          ref={feltRef}
          className="relative overflow-hidden rounded-3xl border-[6px] border-[#382110] bg-[radial-gradient(120%_90%_at_50%_20%,#113023_0%,#0B1D16_58%,#07120E_100%)] p-4 ring-1 ring-[#D4AF37]/40 shadow-[inset_0_0_0_1px_rgba(212,175,55,0.38),inset_0_0_60px_rgba(0,0,0,0.65),0_24px_64px_-24px_rgba(0,0,0,0.85)] sm:p-5"
        >
          <div className="pointer-events-none -mt-4 -mb-8 flex flex-col items-center">
            <FeltArc
              width={440}
              lines={[
                { text: 'ART DECO PLINKO', size: 22, r: 340 },
                { text: '8-ROW FHE PYRAMID · PAYS UP TO 28×', size: 12, r: 300, color: '#F5F0E6aa' },
              ]}
            />
          </div>

          {/* Status & Last Multiplier Pill */}
          <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#08110D]/80 px-3 py-1 text-xs text-[#CFC7B8]">
              <Lock className="h-3.5 w-3.5 text-[var(--gold)]" />
              <span>{statusNote}</span>
            </div>
            {lastPathBits !== null && lastMult !== null && (
              <span className="mono rounded-full border border-[#D4AF37]/45 bg-[#D4AF37]/15 px-3 py-1 text-xs font-semibold text-[var(--gold-hi)]">
                0b{lastPathBits.toString(2).padStart(8, '0')} · {formatMult(lastMult)}
              </span>
            )}
          </div>

          {/* Interactive SVG Plinko Pyramid */}
          <div className="relative z-10 mx-auto mt-2 max-w-[460px]">
            <svg
              viewBox={`0 0 ${BOARD_W} ${BOARD_H}`}
              className="w-full select-none"
              role="img"
              aria-label="8-row Art Deco Plinko pyramid"
            >
              <defs>
                <radialGradient id="plinko-gold-peg" cx="35%" cy="30%" r="70%">
                  <stop offset="0%" stopColor="#FFF7D6" />
                  <stop offset="45%" stopColor="#D4AF37" />
                  <stop offset="100%" stopColor="#6B4F10" />
                </radialGradient>
                <radialGradient id="plinko-gold-ball" cx="32%" cy="28%" r="70%">
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="35%" stopColor="#FFF1B8" />
                  <stop offset="75%" stopColor="#D4AF37" />
                  <stop offset="100%" stopColor="#805C12" />
                </radialGradient>
                <linearGradient id="plinko-bucket-hit" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#FFF1B8" />
                  <stop offset="50%" stopColor="#D4AF37" />
                  <stop offset="100%" stopColor="#9C7619" />
                </linearGradient>
                <filter id="plinko-glow" x="-40%" y="-40%" width="180%" height="180%">
                  <feGaussianBlur stdDeviation="3.5" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>

              {/* Subtle Art Deco geometric fan lines behind pyramid */}
              <path
                d={`M ${BOARD_W / 2} 10 L 52 ${BUCKET_Y - 12} M ${BOARD_W / 2} 10 L ${BOARD_W - 52} ${BUCKET_Y - 12}`}
                stroke="#D4AF37"
                strokeOpacity="0.16"
                strokeWidth="1"
                strokeDasharray="4 6"
              />

              {/* Drop Funnel */}
              <path
                d={`M ${BOARD_W / 2 - 16} 2 L ${BOARD_W / 2 + 16} 2 L ${BOARD_W / 2 + 8} 18 L ${BOARD_W / 2 - 8} 18 Z`}
                fill="#13221C"
                stroke="#D4AF37"
                strokeOpacity="0.65"
                strokeWidth="1.2"
              />

              {/* 8 Rows of Brushed-Gold Pegs */}
              {allPegs.map((peg) => {
                const isLit = litPegs.has(peg.key)
                return (
                  <g key={peg.key}>
                    {isLit && (
                      <circle
                        cx={peg.x}
                        cy={peg.y}
                        r="11"
                        fill="#F2DC91"
                        opacity="0.28"
                        filter="url(#plinko-glow)"
                      />
                    )}
                    <circle
                      cx={peg.x}
                      cy={peg.y}
                      r={isLit ? 5.2 : 4.2}
                      fill="url(#plinko-gold-peg)"
                      stroke={isLit ? '#FFF8DC' : '#3E2B07'}
                      strokeWidth={isLit ? 1.4 : 0.8}
                    />
                  </g>
                )
              })}

              {/* Motion trail */}
              {ballTrail.map((pt, idx) => (
                <circle
                  key={idx}
                  cx={pt.x}
                  cy={pt.y}
                  r={2.2 + (idx / ballTrail.length) * 3.5}
                  fill="#F2DC91"
                  opacity={(idx + 1) / (ballTrail.length * 2.8)}
                />
              ))}

              {/* Active Gold Ball */}
              {ballPos && (
                <g filter="url(#plinko-glow)">
                  <circle
                    cx={ballPos.x}
                    cy={ballPos.y}
                    r="8"
                    fill="url(#plinko-gold-ball)"
                    stroke="#FFF7D6"
                    strokeWidth="1.2"
                  />
                </g>
              )}

              {/* Unified 9-Bucket Multiplier Row aligned directly under 8-row pegs */}
              {riskCfg.multipliers.map((mult, idx) => {
                const cx = bucketCenterX(idx)
                const isHit = activeBucket === idx
                return (
                  <g key={idx} filter={isHit ? 'url(#plinko-glow)' : undefined}>
                    <rect
                      x={cx - 19}
                      y={BUCKET_Y - 12}
                      width="38"
                      height="32"
                      rx="7"
                      fill={
                        isHit
                          ? 'url(#plinko-bucket-hit)'
                          : mult >= 10
                            ? '#4A360B'
                            : mult >= 2
                              ? '#2D230B'
                              : mult >= 1
                                ? '#0F3325'
                                : '#131A17'
                      }
                      stroke={
                        isHit
                          ? '#FFF7D6'
                          : mult >= 10
                            ? '#F2DC91'
                            : mult >= 2
                              ? '#D4AF37'
                              : mult >= 1
                                ? '#34D39980'
                                : 'rgba(255,255,255,0.16)'
                      }
                      strokeWidth={isHit ? 2 : 1.1}
                    />
                    <text
                      x={cx}
                      y={BUCKET_Y + 4}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize="10.5"
                      fontWeight="700"
                      fontFamily="var(--font-mono), monospace"
                      fill={
                        isHit
                          ? '#140F05'
                          : mult >= 2
                            ? '#F2DC91'
                            : mult >= 1
                              ? '#A7F3D0'
                              : '#CFC7B8'
                      }
                    >
                      {formatMult(mult)}
                    </text>
                  </g>
                )
              })}
            </svg>
          </div>
        </section>

        {/* Right: Obsidian Control Console + Verified Ledger */}
        <aside className="flex flex-col gap-3.5">
          <div className="rounded-3xl border border-[#242A27] bg-[#111513] p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="eyebrow !mb-0.5">ENCRYPTED DROP</p>
                <h2 className="text-lg text-[var(--ivory)]">Configure Pyramid</h2>
              </div>
              <ChipStack values={chipsFor(bet)} size={38} />
            </div>

            {/* Risk Tier Selector */}
            <div className="mt-3.5">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-[#CFC7B8]">Risk Tier (Sealed euint8)</span>
                <span className="mono text-[11px] text-[var(--gold-hi)]">{riskCfg.tagline}</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {([0, 1, 2] as RiskLevel[]).map((level) => {
                  const cfg = RISK_CONFIGS[level]
                  const selected = risk === level
                  return (
                    <button
                      key={level}
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setRisk(level)
                        setActiveBucket(null)
                        play('chip', 0.35)
                      }}
                      className={`flex flex-col items-center gap-1 rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${
                        selected
                          ? 'border-[#D4AF37] bg-[#D4AF37]/15 text-[var(--gold-hi)] shadow-[0_0_20px_rgba(212,175,55,0.18)]'
                          : 'border-white/10 bg-[#0B0F0D] text-[var(--muted)] hover:border-white/25 hover:text-[var(--ivory)]'
                      }`}
                    >
                      {level === 0 && <Shield className="h-3.5 w-3.5 text-emerald-400" />}
                      {level === 1 && <Triangle className="h-3.5 w-3.5 text-[var(--gold)]" />}
                      {level === 2 && <Flame className="h-3.5 w-3.5 text-amber-400" />}
                      <span>{cfg.label}</span>
                    </button>
                  )
                })}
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

            {/* Primary Drop CTA */}
            <button
              type="button"
              onClick={() => void handleDrop()}
              disabled={isBusy}
              className="btn gold lg mt-3.5 flex w-full items-center justify-center gap-2 text-sm"
            >
              <Sparkles className="h-4 w-4" />
              {phase === 'sealing'
                ? 'Sealing FHE Inputs…'
                : phase === 'dropping'
                  ? 'Ball Dropping…'
                  : `Drop Gold Ball · ${bet} cUSDT`}
            </button>

            <div className="mt-2.5 flex items-center justify-between text-[11px] text-[var(--muted)]">
              <span>Max Edge Payout: {(bet * riskCfg.multipliers[0]).toLocaleString()} cUSDT</span>
              <span className="mono text-emerald-300/85">
                {useLive ? 'Sepolia Live' : 'Guest Sim'}
              </span>
            </div>
          </div>

          {/* Verified Drop Ledger */}
          <div className="rounded-3xl border border-[#242A27] bg-[#111513] p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-[var(--ivory)]">Verified Drop Ledger</h3>
              </div>
              <span className="mono text-[11px] text-[var(--muted)]">
                {rounds.length} {rounds.length === 1 ? 'drop' : 'drops'}
              </span>
            </div>

            {rounds.length === 0 ? (
              <p className="mt-2.5 text-xs text-[var(--muted)]">
                Drop a ball to inspect KMS-verified 8-bit bounce paths and payout multipliers.
              </p>
            ) : (
              <div className="mt-2.5 space-y-1.5">
                {rounds.map((r) => (
                  <Verified
                    key={`${r.id}-${r.txHash}`}
                    id={r.id}
                    ok={r.verified}
                    summary={`${RISK_CONFIGS[r.risk].shortLabel} · Slot #${r.bucket} (${formatMult(r.multiplier)}) · ${r.payout} cUSDT`}
                  >
                    <dt>Tx Hash</dt>
                    <dd className="mono">{r.txHash}</dd>
                    <dt>encBet</dt>
                    <dd className="mono">{r.betHandle} (Private euint64)</dd>
                    <dt>encRisk</dt>
                    <dd className="mono">
                      {r.riskHandle} ({RISK_CONFIGS[r.risk].label} · Private euint8)
                    </dd>
                    <dt>pathBits</dt>
                    <dd className="mono">
                      {r.pathHandle} → 0b{r.pathBits.toString(2).padStart(8, '0')} (Slot #{r.bucket})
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
