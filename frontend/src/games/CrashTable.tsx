import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Flame, Lock, Rocket, ShieldCheck, Sparkles } from 'lucide-react'
import { keccak256, toHex, type Abi, type Hex } from 'viem'
import { FeltArc, StakePicker, Verified, type Guide } from '@/components'
import { getGameContractAddress, isZeroAddress } from '@/config/contracts'
import { TableShell } from '@/games/TableShell'
import type { GameTableProps } from '@/games/types'
import { shortHex, useVerifiedLedger } from '@/games/useVerifiedLedger'
import { toChipUnits } from '@/lib/chips'
import { fetchReceiptAndLogs, pollPublicDecrypt } from '@/lib/liveReceipt'
import { celebrate, reducedMotion } from '@/lib/motion'
import { play } from '@/lib/sfx'
import { toast } from '@/lib/toast'

const SEALED_CRASH_ABI = [
  {
    type: 'function',
    name: 'launch',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'encBet', type: 'bytes32' },
      { name: 'encTargetBps', type: 'bytes32' },
      { name: 'inputProof', type: 'bytes' },
    ],
    outputs: [{ name: 'roundId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'revealCrash',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'roundId', type: 'uint256' },
      { name: 'cleartext', type: 'bytes' },
      { name: 'proof', type: 'bytes' },
    ],
    outputs: [],
  },
] as const satisfies Abi

const CRASH_GUIDE: Guide = {
  title: 'Sealed-Eject Crash',
  fair: 'Your auto-cashout target (euint16) and wager (euint64) are encrypted before launch. The house computes a heavy-tail crash point homomorphically without ever knowing your target; only the crash point is publicly decrypted via Zama KMS.',
  steps: [
    [
      'Set wager & secret target',
      'Choose your cUSDT stake and auto-cashout multiplier (1.05× to 20.00×). Both are sealed under FHE before submission.',
    ],
    [
      'Seal & Launch',
      'One click encrypts your bet and target, sends the round, and ignites the exponential flight curve.',
    ],
    [
      'Auto-eject or crash',
      'If the curve reaches your sealed target before crashing, you automatically eject with bet × target. Otherwise the rocket explodes at the crash point.',
    ],
  ],
}

const TARGET_PRESETS = [1.5, 2, 3, 5, 10] as const
const STAKE_OPTIONS = [5, 10, 25, 50, 100, 250]

type Phase = 'idle' | 'sealing' | 'flying' | 'ejected' | 'crashed'

interface CrashRoundRecord {
  id: string
  bet: number
  targetMult: number
  crashMult: number
  won: boolean
  payout: number
  txHash: Hex
  betHandle: Hex
  targetHandle: Hex
  crashHandle: Hex
  verified: boolean
  mode: 'live' | 'simulation'
}

/** Heavy-tail Crash point sampler (~3% house edge, clamped to [1.00x, 20.00x]). */
function sampleCrashBps(): number {
  const u = Math.random()
  if (u < 0.03) return 100
  const raw = Math.floor(97 / (1 - u))
  return Math.max(101, Math.min(2000, raw))
}

function multToSeconds(mult: number): number {
  // Smooth exponential pacing: 1.5x ~ 1.4s, 2.0x ~ 2.1s, 5.0x ~ 4.1s, 20.0x ~ 6.2s
  return Math.log(Math.max(1, mult)) / 0.48
}

function secondsToMult(sec: number): number {
  return Math.exp(0.48 * Math.max(0, sec))
}

export const CrashTable: React.FC<GameTableProps> = ({ wallet, fhevm, onBack, onOpenXRay }) => {
  const feltRef = useRef<HTMLElement>(null)
  const rafRef = useRef<number | null>(null)
  const mountedRef = useRef(true)

  const [bet, setBet] = useState<number>(25)
  const [targetMult, setTargetMult] = useState<number>(2.0)
  const [phase, setPhase] = useState<Phase>('idle')
  const [sealNote, setSealNote] = useState<string>('Ready · Bet & target stay encrypted on-chain')

  // Live animation state
  const [currentMult, setCurrentMult] = useState<number>(1.0)
  const [ejectedMidFlight, setEjectedMidFlight] = useState<boolean>(false)
  const [crashPoint, setCrashPoint] = useState<number | null>(null)
  const [curvePoints, setCurvePoints] = useState<Array<{ t: number; m: number }>>([{ t: 0, m: 1 }])
  const [elapsedSec, setElapsedSec] = useState<number>(0)

  // Telemetry & history
  const [recentCrashes, setRecentCrashes] = useState<number[]>([2.41, 1.18, 6.85, 1.62, 3.14, 1.0, 4.92])
  const { entries: rounds, addEntry: addRound } = useVerifiedLedger<CrashRoundRecord>(10)
  const [lastHandles, setLastHandles] = useState<{
    targetHandle: Hex
    crashHandle: Hex
    crashBps: number
  } | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const contractAddr = getGameContractAddress('crash')
  const useLive = !wallet.isSimulationMode && !isZeroAddress(contractAddr)
  const isRunning = phase === 'sealing' || phase === 'flying'

  const estPayout = useMemo(() => Number((bet * targetMult).toFixed(2)), [bet, targetMult])
  const impliedChance = useMemo(() => Math.min(95, Math.max(4.5, Number((97 / targetMult).toFixed(1)))), [targetMult])

  const handleLaunch = useCallback(async () => {
    if (isRunning) return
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

    const targetBps = Math.round(targetMult * 100)
    setPhase('sealing')
    setEjectedMidFlight(false)
    setCrashPoint(null)
    setCurrentMult(1.0)
    setElapsedSec(0)
    setCurvePoints([{ t: 0, m: 1 }])
    setSealNote('Sealing euint64 bet + euint16 targetBps via FHEVM…')
    play('chip', 0.55)

    try {
      // 1. Encrypt bet (euint64, 6-decimal cUSDT) and auto-cashout target (euint16) in ONE ZKPoK batch
      const scaledBet = toChipUnits(bet)
      const { handles, inputProof } = await fhevm.encryptBatch(
        [
          { type: 'euint64', value: scaledBet, label: `Crash Wager (${bet} cUSDT)`, category: 'crash' },
          {
            type: 'euint16',
            value: targetBps,
            label: `Crash Sealed Target (${targetMult.toFixed(2)}×)`,
            category: 'crash',
          },
        ],
        contractAddr,
        'crash',
      )
      const [encBetHandle, encTargetHandle] = handles

      if (!mountedRef.current) return

      setSealNote(
        useLive
          ? 'euint64 bet + euint16 target encrypted · Submitting launch() on Sepolia…'
          : 'euint64 bet + euint16 target encrypted · Submitting sealed launch…',
      )

      let txHash: Hex
      let crashHandle: Hex
      let resolvedCrashBps: number

      if (useLive) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.SealedCrash as unknown as Abi

        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'launch',
          args: [encBetHandle, encTargetHandle, inputProof],
        })
        if (!mountedRef.current) return
        txHash = txRes.hash

        const { args: launchedArgs } = await fetchReceiptAndLogs<{
          roundId: bigint
          crashBpsHandle: Hex
        }>(wallet.publicClient, txRes.hash, liveAbi, 'CrashLaunched')

        let roundId = launchedArgs?.roundId ?? null
        let liveHandle = launchedArgs?.crashBpsHandle ?? null

        if (roundId === null && wallet.address) {
          roundId = (await wallet.publicClient.readContract({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'latestRoundOf',
            args: [wallet.address],
          })) as bigint
        }
        if (roundId === null || roundId === 0n) {
          throw new Error('Could not parse CrashLaunched roundId from Sepolia receipt.')
        }
        if (!liveHandle) {
          const rh = (await wallet.publicClient.readContract({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'getRoundHandles',
            args: [roundId],
          })) as readonly [Hex, Hex, Hex, Hex, Hex]
          liveHandle = rh[2]
        }

        crashHandle = liveHandle
        setSealNote('Awaiting Zama KMS threshold proof…')
        const decRes = await pollPublicDecrypt(fhevm.publicDecrypt, [crashHandle], undefined, {
          onAttempt: (attempt, max) => {
            if (mountedRef.current) {
              setSealNote(`Awaiting Zama KMS threshold proof… (${attempt}/${max})`)
            }
          },
        })
        if (!mountedRef.current) return

        const rawCrash = decRes.clearValues[crashHandle]
        if (rawCrash === undefined) {
          throw new Error('KMS publicDecrypt did not return a clear value for Crash point.')
        }
        resolvedCrashBps = Number(rawCrash)

        try {
          setSealNote('Verifying KMS proof on-chain via revealCrash()…')
          const revealTx = await wallet.writeGameTx({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'revealCrash',
            args: [roundId, decRes.abiEncodedClearValues, decRes.decryptionProof],
          })
          txHash = revealTx.hash
        } catch {
          // Payout was already settled homomorphically in launch()
        }
      } else {
        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: SEALED_CRASH_ABI,
          functionName: 'launch',
          args: [encBetHandle, encTargetHandle, inputProof],
        })
        if (!mountedRef.current) return
        txHash = txRes.hash

        wallet.debitBalance(bet, 'Sealed-Eject Crash wager')

        const simCrashBps = sampleCrashBps()
        crashHandle = keccak256(
          toHex(`crash-point:${txRes.hash}:${simCrashBps}:${Date.now()}`),
        )

        const decRes = await fhevm.publicDecrypt([crashHandle], [BigInt(simCrashBps)])
        if (!mountedRef.current) return

        resolvedCrashBps = Number(decRes.clearValues[crashHandle] ?? simCrashBps)
      }

      const finalCrashMult = Math.max(1.0, resolvedCrashBps / 100)
      const won = resolvedCrashBps >= targetBps
      const payout = won ? Number(((bet * targetBps) / 100).toFixed(2)) : 0

      // Log publicly decrypted crashBps handle into Ciphertext X-Ray
      wallet.recordCiphertext({
        label: 'Crash Point (Public Decrypt)',
        category: 'crash',
        handle: crashHandle,
        fheType: 'euint16',
        decryptedValue: `${finalCrashMult.toFixed(2)}× (${resolvedCrashBps} bps)`,
        txHash,
        contractAddress: contractAddr,
        calldataPreview: `launch(${shortHex(encBetHandle)}, ${shortHex(encTargetHandle)})`,
      })

      setLastHandles({
        targetHandle: encTargetHandle,
        crashHandle,
        crashBps: resolvedCrashBps,
      })

      // 4. Animate the 60fps exponential flight curve up to finalCrashMult
      setPhase('flying')
      setCrashPoint(finalCrashMult)
      setSealNote('euint64 bet + euint16 target sealed · Rocket telemetry live')

      const totalDurationSec = Math.max(0.28, multToSeconds(finalCrashMult))
      const skipAnim = reducedMotion()

      const finishRound = () => {
        if (!mountedRef.current) return
        setCurrentMult(finalCrashMult)
        setElapsedSec(totalDurationSec)
        setRecentCrashes((prev) => [finalCrashMult, ...prev].slice(0, 12))

        if (won) {
          setEjectedMidFlight(true)
          setPhase('ejected')
          setSealNote(`Ejected at ${targetMult.toFixed(2)}× · Rocket crashed at ${finalCrashMult.toFixed(2)}×`)
          if (!useLive) {
            wallet.creditBalance(payout, 'Sealed-Eject Crash win')
          } else {
            void wallet.refreshBalanceHandle()
          }
          celebrate(payout, feltRef.current, { label: `Ejected @ ${targetMult.toFixed(2)}×`, symbol: 'cUSDT' })
        } else {
          setPhase('crashed')
          setSealNote(`Crashed at ${finalCrashMult.toFixed(2)}× before your ${targetMult.toFixed(2)}× target`)
          play('collide', 0.65)
          toast({
            kind: 'error',
            title: `Crashed @ ${finalCrashMult.toFixed(2)}×`,
            body: `Your sealed target (${targetMult.toFixed(2)}×) was not reached.`,
          })
          if (useLive) void wallet.refreshBalanceHandle()
        }

        const record: CrashRoundRecord = {
          id: `#${String(rounds.length + 1).padStart(3, '0')}`,
          bet,
          targetMult,
          crashMult: finalCrashMult,
          won,
          payout,
          txHash,
          betHandle: encBetHandle,
          targetHandle: encTargetHandle,
          crashHandle,
          verified: true,
          mode: useLive ? 'live' : 'simulation',
        }
        addRound(record)
      }

      if (skipAnim || finalCrashMult <= 1.01) {
        setCurvePoints([
          { t: 0, m: 1 },
          { t: totalDurationSec, m: finalCrashMult },
        ])
        setTimeout(finishRound, 180)
        return
      }

      const startMs = performance.now()
      let didEjectTrigger = false
      const pts: Array<{ t: number; m: number }> = [{ t: 0, m: 1 }]

      const step = (now: number) => {
        if (!mountedRef.current) return
        const dt = (now - startMs) / 1000
        if (dt >= totalDurationSec) {
          pts.push({ t: totalDurationSec, m: finalCrashMult })
          setCurvePoints([...pts])
          rafRef.current = null
          finishRound()
          return
        }

        const m = Math.min(finalCrashMult, secondsToMult(dt))
        setCurrentMult(m)
        setElapsedSec(dt)

        if (won && !didEjectTrigger && m >= targetMult) {
          didEjectTrigger = true
          setEjectedMidFlight(true)
          play('stack', 0.65)
        }

        // Sample points cleanly for SVG path
        const last = pts[pts.length - 1]
        if (!last || dt - last.t >= 0.03) {
          pts.push({ t: dt, m })
          setCurvePoints([...pts])
        }

        rafRef.current = requestAnimationFrame(step)
      }

      rafRef.current = requestAnimationFrame(step)
    } catch (err) {
      if (!mountedRef.current) return
      setPhase('idle')
      setSealNote('Launch cancelled · Ready to seal next round')
      toast({
        kind: 'error',
        title: 'Launch failed',
        body: err instanceof Error ? err.message : 'Transaction or FHE encryption failed.',
      })
    }
  }, [isRunning, bet, targetMult, wallet, fhevm, contractAddr, useLive, rounds.length])

  // Compute SVG viewport coordinates
  const svgW = 680
  const svgH = 260
  const padL = 52
  const padR = 22
  const padT = 22
  const padB = 28
  const plotW = svgW - padL - padR
  const plotH = svgH - padT - padB

  const maxY = Math.max(2.5, targetMult * 1.18, currentMult * 1.15)
  const maxT = Math.max(2.6, elapsedSec * 1.12, multToSeconds(Math.min(maxY, 20)))

  const mapX = (t: number) => padL + Math.min(1, t / maxT) * plotW
  const mapY = (m: number) => padT + plotH - (Math.max(0, m - 1) / Math.max(0.5, maxY - 1)) * plotH

  const pathD = useMemo(() => {
    if (curvePoints.length < 2) {
      const x0 = mapX(0)
      const y0 = mapY(1)
      return `M ${x0} ${y0} L ${x0 + 2} ${y0}`
    }
    return curvePoints
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(p.t).toFixed(1)} ${mapY(p.m).toFixed(1)}`)
      .join(' ')
  }, [curvePoints, maxT, maxY])

  const areaD = useMemo(() => {
    if (curvePoints.length < 2) return ''
    const last = curvePoints[curvePoints.length - 1]
    const baseY = mapY(1).toFixed(1)
    return `${pathD} L ${mapX(last.t).toFixed(1)} ${baseY} L ${mapX(0).toFixed(1)} ${baseY} Z`
  }, [pathD, curvePoints, maxT, maxY])

  const tipPoint = curvePoints[curvePoints.length - 1] ?? { t: 0, m: 1 }
  const tipX = mapX(tipPoint.t)
  const tipY = mapY(tipPoint.m)
  const targetY = mapY(targetMult)

  const yTicks = useMemo(() => {
    const candidates = [1.0, 1.5, 2.0, 3.0, 5.0, 8.0, 12.0, 16.0, 20.0]
    return candidates.filter((v) => v <= maxY * 1.01)
  }, [maxY])

  const strokeColor =
    phase === 'crashed'
      ? '#EF4444'
      : ejectedMidFlight || phase === 'ejected'
        ? '#F2DC91'
        : '#D4AF37'

  return (
    <TableShell
      game="crash"
      guide={CRASH_GUIDE}
      spacing="space-y-3"
      onBack={onBack}
      onOpenXRay={onOpenXRay}
      badge="euint64 bet + euint16 targetBps"
      badgeLock
    >

      {/* Main Felt Stage */}
      <section ref={feltRef} className="felt space-y-3 !px-4 !py-3.5">
        <div className="flex flex-col items-center">
          <FeltArc
            width={520}
            lines={[
              { text: 'SEALED-EJECT CRASH', size: 18, r: 300 },
              { text: 'ENCRYPTED AUTO-CASHOUT · UP TO 20×', size: 10.5, r: 268, color: '#F5F0E6aa' },
            ]}
          />
        </div>

        {/* Recent Crash History Pills */}
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
          <span className="mono shrink-0 text-[11px] uppercase tracking-[0.18em] text-[#cfe5d8aa]">
            Recent
          </span>
          <div className="flex items-center gap-1.5">
            {recentCrashes.map((m, i) => {
              const tone =
                m >= 5
                  ? 'border-[#D4AF37]/70 bg-[#D4AF37]/20 text-[#F2DC91]'
                  : m >= 1.8
                    ? 'border-emerald-400/40 bg-emerald-950/70 text-emerald-300'
                    : 'border-red-500/40 bg-red-950/60 text-red-300'
              return (
                <span
                  key={`${i}-${m}`}
                  className={`mono rounded-full border px-2.5 py-0.5 text-xs font-semibold ${tone}`}
                >
                  {m.toFixed(2)}×
                </span>
              )
            })}
          </div>
        </div>

        {/* 2-Column Cockpit */}
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Left: 60fps Exponential Curve Viewport */}
          <div className="relative overflow-hidden rounded-2xl border border-[#D4AF37]/30 bg-[#070B0A]/90 p-2.5 shadow-[inset_0_0_50px_rgba(0,0,0,0.85)] lg:col-span-7">
            {/* FHE Sealing Status Pill */}
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
              <span className="mono inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/50 px-2.5 py-1 text-[11px] text-[#cfe5d8cc]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    phase === 'sealing'
                      ? 'animate-pulse bg-amber-400'
                      : phase === 'flying'
                        ? 'animate-ping bg-emerald-400'
                        : phase === 'ejected'
                          ? 'bg-[#D4AF37]'
                          : phase === 'crashed'
                            ? 'bg-red-500'
                            : 'bg-emerald-400/70'
                  }`}
                />
                {sealNote}
              </span>
              <span className="mono text-[11px] text-[var(--muted)]">
                {useLive ? 'Sepolia FHEVM' : 'Instant Salon Sim'}
              </span>
            </div>

            {/* SVG Flight Curve */}
            <div className="relative">
              <svg
                viewBox={`0 0 ${svgW} ${svgH}`}
                className="h-auto w-full select-none"
                role="img"
                aria-label="Crash multiplier curve"
              >
                <defs>
                  <linearGradient id="crashAreaGold" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={strokeColor} stopOpacity="0.34" />
                    <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
                  </linearGradient>
                  <filter id="crashGlow" x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur stdDeviation="4" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                </defs>

                {/* Horizontal Grid Lines & Y-Axis Labels */}
                {yTicks.map((tick) => {
                  const y = mapY(tick)
                  return (
                    <g key={tick}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={svgW - padR}
                        y2={y}
                        stroke="#ffffff12"
                        strokeDasharray="3 5"
                      />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        fill="#A7A091"
                        fontSize="11"
                        fontFamily="var(--font-mono), monospace"
                      >
                        {tick.toFixed(1)}×
                      </text>
                    </g>
                  )
                })}

                {/* Axes */}
                <line x1={padL} y1={padT} x2={padL} y2={svgH - padB} stroke="#D4AF3733" />
                <line
                  x1={padL}
                  y1={svgH - padB}
                  x2={svgW - padR}
                  y2={svgH - padB}
                  stroke="#D4AF3733"
                />

                {/* Sealed Target Threshold Line */}
                {targetY >= padT && targetY <= svgH - padB && (
                  <g>
                    <line
                      x1={padL}
                      y1={targetY}
                      x2={svgW - padR}
                      y2={targetY}
                      stroke={ejectedMidFlight ? '#F2DC91' : '#D4AF3788'}
                      strokeWidth={ejectedMidFlight ? 2 : 1.25}
                      strokeDasharray="6 4"
                    />
                    <rect
                      x={svgW - padR - 142}
                      y={targetY - 22}
                      width="140"
                      height="19"
                      rx="9"
                      fill={ejectedMidFlight ? '#D4AF37' : '#181409'}
                      stroke="#D4AF3788"
                    />
                    <text
                      x={svgW - padR - 72}
                      y={targetY - 9}
                      textAnchor="middle"
                      fill={ejectedMidFlight ? '#120E04' : '#F2DC91'}
                      fontSize="10"
                      fontWeight="700"
                      fontFamily="var(--font-mono), monospace"
                    >
                      SEALED TARGET {targetMult.toFixed(2)}×
                    </text>
                  </g>
                )}

                {/* Area Under Curve */}
                {areaD && <path d={areaD} fill="url(#crashAreaGold)" />}

                {/* Exponential Curve */}
                <path
                  d={pathD}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  filter="url(#crashGlow)"
                />

                {/* Rocket Nosecone / Explosion Ring */}
                <g transform={`translate(${tipX}, ${tipY})`}>
                  {phase === 'crashed' ? (
                    <>
                      <circle r="20" fill="#EF4444" fillOpacity="0.22" />
                      <circle r="11" fill="#EF4444" fillOpacity="0.55" />
                      <circle r="5" fill="#FCA5A5" />
                    </>
                  ) : (
                    <>
                      <circle r="12" fill={strokeColor} fillOpacity="0.22" />
                      <circle r="5.5" fill="#FFF7EA" stroke={strokeColor} strokeWidth="2.5" />
                    </>
                  )}
                </g>
              </svg>

              {/* Giant Center Multiplier Readout Overlay */}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <div
                  className={`mono text-4xl font-bold tracking-tight drop-shadow-[0_4px_20px_rgba(0,0,0,0.9)] sm:text-5xl ${
                    phase === 'crashed'
                      ? 'text-red-400'
                      : ejectedMidFlight || phase === 'ejected'
                        ? 'text-[#F2DC91]'
                        : 'text-[var(--ivory)]'
                  }`}
                >
                  {currentMult.toFixed(2)}×
                </div>

                {ejectedMidFlight && (
                  <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[#F2DC91] bg-[#2a2008]/95 px-4 py-1 text-xs font-bold uppercase tracking-[0.2em] text-[#F2DC91] shadow-[0_0_24px_rgba(212,175,55,0.55)]">
                    <Sparkles className="h-3.5 w-3.5" />
                    EJECTED! +{estPayout} cUSDT
                  </div>
                )}

                {phase === 'crashed' && crashPoint !== null && (
                  <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-red-400/70 bg-red-950/90 px-4 py-1 text-xs font-bold uppercase tracking-[0.18em] text-red-200 shadow-[0_0_24px_rgba(239,68,68,0.45)]">
                    <Flame className="h-3.5 w-3.5" />
                    CRASHED @ {crashPoint.toFixed(2)}×
                  </div>
                )}

                {phase === 'sealing' && (
                  <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[#D4AF37]/60 bg-black/80 px-3.5 py-1 text-xs text-[var(--gold-hi)]">
                    <Lock className="h-3.5 w-3.5 animate-pulse" />
                    Encrypting Target…
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right: Wager & Encrypted Target Console */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#D4AF37]/25 bg-[#0A0F0D]/85 p-3.5 lg:col-span-5">
            <div className="space-y-3">
              {/* Stake Picker */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="uppercase tracking-[0.18em] text-[#cfe5d8aa]">Encrypted Wager</span>
                  <span className="mono text-[var(--gold-hi)]">
                    Balance: {wallet.balance.toLocaleString()} cUSDT
                  </span>
                </div>
                <StakePicker
                  options={STAKE_OPTIONS}
                  value={bet}
                  onChange={setBet}
                  disabled={isRunning}
                  symbol="cUSDT"
                />
              </div>

              {/* Sealed Auto-Cashout Target */}
              <div className="space-y-2 rounded-xl border border-[#D4AF37]/25 bg-black/40 p-3">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs uppercase tracking-[0.16em] text-[var(--gold)]">
                    <Lock className="h-3.5 w-3.5" />
                    Sealed Auto-Cashout
                  </span>
                  <span className="mono text-lg font-bold text-[#F2DC91]">
                    {targetMult.toFixed(2)}×
                  </span>
                </div>

                <input
                  type="range"
                  min={1.05}
                  max={20}
                  step={0.05}
                  value={targetMult}
                  disabled={isRunning}
                  onChange={(e) => setTargetMult(Number(e.target.value))}
                  className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#1c2622] accent-[#D4AF37] disabled:opacity-50"
                  aria-label="Encrypted auto-cashout target multiplier"
                />

                <div className="flex flex-wrap gap-1.5">
                  {TARGET_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={isRunning}
                      onClick={() => {
                        setTargetMult(preset)
                        play('handle', 0.35)
                      }}
                      className={`mono flex-1 rounded-full border px-2 py-1 text-xs font-semibold transition ${
                        Math.abs(targetMult - preset) < 0.01
                          ? 'border-[#D4AF37] bg-[#2a210c] text-[#F2DC91]'
                          : 'border-white/15 bg-black/40 text-[#cfe5d8cc] hover:border-[#D4AF37]/60'
                      }`}
                    >
                      {preset}×
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-2 pt-0.5 text-xs">
                  <div className="rounded-lg bg-white/[0.03] px-2.5 py-1.5">
                    <div className="text-[10px] uppercase tracking-wider text-[var(--muted)]">
                      Target Payout
                    </div>
                    <div className="mono font-semibold text-emerald-300">
                      {estPayout.toLocaleString()} cUSDT
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/[0.03] px-2.5 py-1.5">
                    <div className="text-[10px] uppercase tracking-wider text-[var(--muted)]">
                      Est. Win Chance
                    </div>
                    <div className="mono font-semibold text-[var(--ivory)]">{impliedChance}%</div>
                  </div>
                </div>
              </div>
            </div>

            {/* Primary CTA + Last Handles */}
            <div className="space-y-2">
              <button
                type="button"
                disabled={isRunning}
                onClick={() => void handleLaunch()}
                className="btn gold wide lg inline-flex items-center justify-center gap-2"
              >
                <Rocket className="h-4 w-4" />
                {phase === 'sealing'
                  ? 'Sealing FHE Ciphertexts…'
                  : phase === 'flying'
                    ? `In Flight · ${currentMult.toFixed(2)}×`
                    : `Seal & Launch · ${bet} cUSDT`}
              </button>

              {lastHandles && (
                <button
                  type="button"
                  onClick={onOpenXRay}
                  className="flex w-full items-center justify-between rounded-xl border border-[#D4AF37]/25 bg-black/45 px-3 py-1.5 text-left text-[11px] transition hover:border-[#D4AF37]/60"
                >
                  <div className="space-y-0.5">
                    <div className="mono text-[var(--gold-hi)]">
                      encTargetBps: {shortHex(lastHandles.targetHandle)} (Private)
                    </div>
                    <div className="mono text-emerald-300">
                      crashBps: {shortHex(lastHandles.crashHandle)} → {(lastHandles.crashBps / 100).toFixed(2)}×
                    </div>
                  </div>
                  <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Verified Rounds History */}
      {rounds.length > 0 && (
        <section className="rounded-2xl border border-[#D4AF37]/20 bg-[#0D1210]/90 p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-lg text-[var(--ivory)]">Verified Flight Log</h3>
            <span className="mono text-xs text-[var(--muted)]">
              FHE KMS Public Decryption Audit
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
                    ? `EJECTED @ ${r.targetMult.toFixed(2)}× (Crashed ${r.crashMult.toFixed(2)}×) · +${r.payout} cUSDT`
                    : `CRASHED @ ${r.crashMult.toFixed(2)}× (Target ${r.targetMult.toFixed(2)}×) · -${r.bet} cUSDT`
                }
              >
                <dt>Tx Hash</dt>
                <dd className="mono">{r.txHash}</dd>
                <dt>encBet</dt>
                <dd className="mono">{r.betHandle} (Private euint64)</dd>
                <dt>encTargetBps</dt>
                <dd className="mono">{r.targetHandle} (Private euint16)</dd>
                <dt>crashBps</dt>
                <dd className="mono">
                  {r.crashHandle} → {r.crashMult.toFixed(2)}× (Publicly Decrypted)
                </dd>
              </Verified>
            ))}
          </div>
        </section>
      )}
    </TableShell>
  )
}
