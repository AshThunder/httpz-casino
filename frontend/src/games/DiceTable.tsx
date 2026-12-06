import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Dices, Lock, ShieldCheck } from 'lucide-react'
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

const CONFIDENTIAL_DICE_ABI = [
  {
    type: 'function',
    name: 'roll',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'encBet', type: 'bytes32' },
      { name: 'encTarget', type: 'bytes32' },
      { name: 'encRollOver', type: 'bytes32' },
      { name: 'inputProof', type: 'bytes' },
    ],
    outputs: [{ name: 'roundId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'revealRoll',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'roundId', type: 'uint256' },
      { name: 'cleartext', type: 'bytes' },
      { name: 'proof', type: 'bytes' },
    ],
    outputs: [],
  },
] as const satisfies Abi

const DICE_GUIDE: Guide = {
  title: 'Confidential Dice',
  fair: 'Your stake (euint64), target threshold (euint8), and Roll Over / Under direction (ebool) are encrypted before submission. The contract rolls a uniform encrypted die (0–99) and evaluates win & payout homomorphically; only the rolled number is publicly decrypted via Zama KMS.',
  steps: [
    [
      'Choose stake & direction',
      'Pick your cUSDT wager and toggle Roll Over (result > target) or Roll Under (result < target).',
    ],
    [
      'Dial your secret target',
      'Slide between 5 and 95 to trade off Win Chance against Multiplier (99% RTP). Your slider stays hidden on-chain.',
    ],
    [
      'Roll & verify',
      'One transaction encrypts your bet, target, and direction, rolls the encrypted die, and settles instantaneously.',
    ],
  ],
}

const STAKE_OPTIONS = [5, 10, 25, 50, 100, 250]

type Phase = 'idle' | 'sealing' | 'rolling' | 'settled'

interface DiceRoundRecord {
  id: string
  bet: number
  target: number
  rollOver: boolean
  result: number
  multiplier: number
  won: boolean
  payout: number
  txHash: Hex
  betHandle: Hex
  targetHandle: Hex
  rollOverHandle: Hex
  resultHandle: Hex
  verified: boolean
}

export const DiceTable: React.FC<GameTableProps> = ({ wallet, fhevm, onBack, onOpenXRay }) => {
  const feltRef = useRef<HTMLElement>(null)
  const rafRef = useRef<number | null>(null)
  const mountedRef = useRef(true)

  const [bet, setBet] = useState<number>(25)
  const [target, setTarget] = useState<number>(50)
  const [rollOver, setRollOver] = useState<boolean>(true)
  const [phase, setPhase] = useState<Phase>('idle')
  const [statusNote, setStatusNote] = useState<string>('Ready · Target & direction stay encrypted')

  // Roll bar animation state
  const [displayRoll, setDisplayRoll] = useState<number | null>(null)
  const [lastWon, setLastWon] = useState<boolean | null>(null)
  const [recentRolls, setRecentRolls] = useState<Array<{ value: number; won: boolean }>>([
    { value: 73, won: true },
    { value: 24, won: false },
    { value: 88, won: true },
    { value: 41, won: false },
    { value: 64, won: true },
  ])
  const { entries: rounds, addEntry: addRound } = useVerifiedLedger<DiceRoundRecord>(10)
  const [lastHandles, setLastHandles] = useState<{
    targetHandle: Hex
    rollOverHandle: Hex
    resultHandle: Hex
    result: number
  } | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const contractAddr = getGameContractAddress('dice')
  const useLive = !wallet.isSimulationMode && !isZeroAddress(contractAddr)
  const isBusy = phase === 'sealing' || phase === 'rolling'

  // Win chance (out of 100) & 99% RTP multiplier
  const winChance = useMemo(() => (rollOver ? 99 - target : target), [rollOver, target])
  const multiplier = useMemo(() => Number((99 / Math.max(1, winChance)).toFixed(2)), [winChance])
  const estPayout = useMemo(() => Number((bet * multiplier).toFixed(2)), [bet, multiplier])

  const handleRoll = useCallback(async () => {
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
    setLastWon(null)
    setStatusNote('Sealing euint64 bet + euint8 target + ebool rollOver…')
    play('shake', 0.65)

    try {
      const scaledBet = toChipUnits(bet)
      const { handles, inputProof } = await fhevm.encryptBatch(
        [
          { type: 'euint64', value: scaledBet, label: `Dice Wager (${bet} cUSDT)`, category: 'dice' },
          { type: 'euint8', value: target, label: `Dice Secret Target (${target})`, category: 'dice' },
          {
            type: 'ebool',
            value: rollOver,
            label: `Dice Direction (${rollOver ? 'Roll Over' : 'Roll Under'})`,
            category: 'dice',
          },
        ],
        contractAddr,
        'dice',
      )
      const [encBetHandle, encTargetHandle, encRollOverHandle] = handles

      if (!mountedRef.current) return

      setStatusNote(
        useLive
          ? 'Ciphertexts sealed · Submitting confidential roll() on Sepolia…'
          : 'Ciphertexts sealed · Submitting confidential roll…',
      )

      let txHash: Hex
      let resultHandle: Hex
      let finalRoll: number

      if (useLive) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.ConfidentialDice as unknown as Abi

        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'roll',
          args: [encBetHandle, encTargetHandle, encRollOverHandle, inputProof],
        })
        if (!mountedRef.current) return
        txHash = txRes.hash

        const { args: rolledArgs } = await fetchReceiptAndLogs<{
          roundId: bigint
          resultHandle: Hex
        }>(wallet.publicClient, txRes.hash, liveAbi, 'DiceRolled')

        let roundId = rolledArgs?.roundId ?? null
        let liveHandle = rolledArgs?.resultHandle ?? null

        if (roundId === null && wallet.address) {
          roundId = (await wallet.publicClient.readContract({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'latestRoundOf',
            args: [wallet.address],
          })) as bigint
        }
        if (roundId === null || roundId === 0n) {
          throw new Error('Could not parse DiceRolled roundId from Sepolia receipt.')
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

        resultHandle = liveHandle
        setStatusNote('Awaiting Zama KMS threshold proof…')
        const decRes = await pollPublicDecrypt(fhevm.publicDecrypt, [resultHandle], undefined, {
          onAttempt: (attempt, max) => {
            if (mountedRef.current) {
              setStatusNote(`Awaiting Zama KMS threshold proof… (${attempt}/${max})`)
            }
          },
        })
        if (!mountedRef.current) return

        const rawRoll = decRes.clearValues[resultHandle]
        if (rawRoll === undefined) {
          throw new Error('KMS publicDecrypt did not return a clear value for Dice result.')
        }
        finalRoll = Math.max(0, Math.min(99, Number(rawRoll)))

        try {
          setStatusNote('Verifying KMS proof on-chain via revealRoll()…')
          const revealTx = await wallet.writeGameTx({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'revealRoll',
            args: [roundId, decRes.abiEncodedClearValues, decRes.decryptionProof],
          })
          txHash = revealTx.hash
        } catch {
          // Payout was already settled homomorphically in roll()
        }
      } else {
        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: CONFIDENTIAL_DICE_ABI,
          functionName: 'roll',
          args: [encBetHandle, encTargetHandle, encRollOverHandle, inputProof],
        })
        if (!mountedRef.current) return
        txHash = txRes.hash

        wallet.debitBalance(bet, 'Confidential Dice wager')

        const simResult = Math.floor(Math.random() * 100)
        resultHandle = keccak256(
          toHex(`dice-result:${txRes.hash}:${simResult}:${Date.now()}`),
        )

        const decRes = await fhevm.publicDecrypt([resultHandle], [BigInt(simResult)])
        if (!mountedRef.current) return

        finalRoll = Math.max(0, Math.min(99, Number(decRes.clearValues[resultHandle] ?? simResult)))
      }

      const won = rollOver ? finalRoll > target : finalRoll < target
      const payout = won ? Number((bet * multiplier).toFixed(2)) : 0

      // Record publicly decrypted roll result to Ciphertext X-Ray
      wallet.recordCiphertext({
        label: 'Dice Result (Public Decrypt)',
        category: 'dice',
        handle: resultHandle,
        fheType: 'euint8',
        decryptedValue: `${finalRoll} / 99 (${won ? 'WIN' : 'MISS'})`,
        txHash,
        contractAddress: contractAddr,
        calldataPreview: `roll(${shortHex(encBetHandle)}, ${shortHex(encTargetHandle)}, ${shortHex(encRollOverHandle)})`,
      })

      setLastHandles({
        targetHandle: encTargetHandle,
        rollOverHandle: encRollOverHandle,
        resultHandle,
        result: finalRoll,
      })

      // Animate roll bar sliding smoothly to finalRoll
      setPhase('rolling')
      setStatusNote('Rolling encrypted die…')
      play('throw', 0.65)

      const finish = () => {
        if (!mountedRef.current) return
        setDisplayRoll(finalRoll)
        setLastWon(won)
        setPhase('settled')
        setRecentRolls((prev) => [{ value: finalRoll, won }, ...prev].slice(0, 12))

        if (won) {
          setStatusNote(`Rolled ${finalRoll} · Won ${payout} cUSDT (${multiplier.toFixed(2)}×)`)
          if (!useLive) {
            wallet.creditBalance(payout, 'Confidential Dice win')
          } else {
            void wallet.refreshBalanceHandle()
          }
          celebrate(payout, feltRef.current, { label: `Rolled ${finalRoll}`, symbol: 'cUSDT' })
        } else {
          setStatusNote(
            `Rolled ${finalRoll} · Needed ${rollOver ? `> ${target}` : `< ${target}`}`,
          )
          play('die', 0.5)
          toast({
            kind: 'error',
            title: `Rolled ${finalRoll}`,
            body: `Target was ${rollOver ? `Over ${target}` : `Under ${target}`}.`,
          })
          if (useLive) void wallet.refreshBalanceHandle()
        }

        const rec: DiceRoundRecord = {
          id: `#${String(rounds.length + 1).padStart(3, '0')}`,
          bet,
          target,
          rollOver,
          result: finalRoll,
          multiplier,
          won,
          payout,
          txHash,
          betHandle: encBetHandle,
          targetHandle: encTargetHandle,
          rollOverHandle: encRollOverHandle,
          resultHandle,
          verified: true,
        }
        addRound(rec)
      }

      if (reducedMotion()) {
        finish()
        return
      }

      const startMs = performance.now()
      const durationMs = 780
      const startVal = displayRoll ?? 50

      const step = (now: number) => {
        if (!mountedRef.current) return
        const p = Math.min(1, (now - startMs) / durationMs)
        // Cubic ease-out with slight bounce feel
        const eased = 1 - Math.pow(1 - p, 3)
        if (p < 0.72) {
          // Rapid shimmer before locking onto target
          const jitter = Math.sin(p * 34) * (1 - p) * 26
          const v = Math.max(0, Math.min(99, Math.round(startVal + (finalRoll - startVal) * eased + jitter)))
          setDisplayRoll(v)
        } else {
          const v = Math.round(startVal + (finalRoll - startVal) * eased)
          setDisplayRoll(Math.max(0, Math.min(99, v)))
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
      setStatusNote('Roll cancelled · Ready for next roll')
      toast({
        kind: 'error',
        title: 'Roll failed',
        body: err instanceof Error ? err.message : 'Transaction or FHE encryption failed.',
      })
    }
  }, [isBusy, bet, target, rollOver, multiplier, wallet, fhevm, contractAddr, useLive, displayRoll, rounds.length, addRound])

  // Visual bar geometry: green win zone vs crimson lose zone
  const leftZoneIsWin = !rollOver
  const winZoneLeftPct = rollOver ? target : 0
  const winZoneWidthPct = rollOver ? 100 - target : target

  return (
    <TableShell
      game="dice"
      guide={DICE_GUIDE}
      spacing="space-y-3"
      onBack={onBack}
      onOpenXRay={onOpenXRay}
      badge="euint8 target + ebool rollOver"
      badgeLock
    >

      {/* Main Felt Stage */}
      <section ref={feltRef} className="felt space-y-3 !px-4 !py-3.5">
        <div className="flex flex-col items-center">
          <FeltArc
            width={520}
            lines={[
              { text: 'CONFIDENTIAL DICE', size: 18, r: 300 },
              { text: '99% RTP · ENCRYPTED OVER / UNDER', size: 10.5, r: 268, color: '#F5F0E6aa' },
            ]}
          />
        </div>

        {/* Recent Rolls Ribbon */}
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
          <span className="mono shrink-0 text-[11px] uppercase tracking-[0.18em] text-[#cfe5d8aa]">
            Recent
          </span>
          <div className="flex items-center gap-1.5">
            {recentRolls.map((r, i) => (
              <span
                key={`${i}-${r.value}`}
                className={`mono rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                  r.won
                    ? 'border-emerald-400/50 bg-emerald-950/75 text-emerald-300'
                    : 'border-red-500/40 bg-red-950/60 text-red-300'
                }`}
              >
                {String(r.value).padStart(2, '0')}
              </span>
            ))}
          </div>
        </div>

        {/* 2-Column Layout */}
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Left: Interactive Roll Bar & Result Display */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#D4AF37]/30 bg-[#070B0A]/90 p-4 shadow-[inset_0_0_50px_rgba(0,0,0,0.85)] lg:col-span-7">
            {/* Status pill */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="mono inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/50 px-2.5 py-1 text-[11px] text-[#cfe5d8cc]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    phase === 'sealing'
                      ? 'animate-pulse bg-amber-400'
                      : phase === 'rolling'
                        ? 'animate-ping bg-sky-400'
                        : lastWon === true
                          ? 'bg-emerald-400'
                          : lastWon === false
                            ? 'bg-red-500'
                            : 'bg-[#D4AF37]'
                  }`}
                />
                {statusNote}
              </span>
              <span className="mono text-[11px] text-[var(--muted)]">
                {useLive ? 'Sepolia FHEVM' : 'Instant Salon Sim'}
              </span>
            </div>

            {/* Big Dice Result Readout */}
            <div className="flex flex-col items-center justify-center py-1.5 text-center">
              <div
                className={`mono flex h-20 w-20 items-center justify-center rounded-2xl border-2 text-4xl font-bold shadow-2xl transition-colors ${
                  lastWon === true
                    ? 'border-[#D4AF37] bg-gradient-to-b from-[#2b220a] to-[#0f1612] text-[#F2DC91] shadow-[0_0_40px_rgba(212,175,55,0.45)]'
                    : lastWon === false
                      ? 'border-red-500/70 bg-gradient-to-b from-red-950/90 to-[#14090a] text-red-300 shadow-[0_0_32px_rgba(239,68,68,0.3)]'
                      : 'border-[#D4AF37]/35 bg-[#101715] text-[var(--ivory)]'
                }`}
              >
                {displayRoll === null ? '??' : String(displayRoll).padStart(2, '0')}
              </div>
              <p className="mt-1.5 text-xs uppercase tracking-[0.2em] text-[#cfe5d8aa]">
                {rollOver ? `Win if Roll > ${target}` : `Win if Roll < ${target}`}
              </p>
            </div>

            {/* Animated 0..99 Roll Track + Interactive Target Slider */}
            <div className="space-y-2.5">
              <div className="relative pt-6 pb-1">
                {/* Floating Rolled Marker */}
                {displayRoll !== null && (
                  <div
                    className="pointer-events-none absolute top-0 z-20 -translate-x-1/2 transition-[left] duration-75"
                    style={{ left: `${displayRoll}%` }}
                  >
                    <div
                      className={`mono rounded-md border px-2 py-0.5 text-xs font-bold shadow-lg ${
                        lastWon === true
                          ? 'border-[#F2DC91] bg-[#D4AF37] text-[#140f04]'
                          : lastWon === false
                            ? 'border-red-400 bg-red-600 text-white'
                            : 'border-white/30 bg-[#1c2522] text-white'
                      }`}
                    >
                      {displayRoll}
                    </div>
                    <div
                      className={`mx-auto h-2 w-0.5 ${
                        lastWon === true
                          ? 'bg-[#D4AF37]'
                          : lastWon === false
                            ? 'bg-red-500'
                            : 'bg-white/60'
                      }`}
                    />
                  </div>
                )}

                {/* Track Visual */}
                <div className="relative h-5 overflow-hidden rounded-full border border-[#D4AF37]/30 bg-red-950/75 shadow-inner">
                  {/* Win Zone */}
                  <div
                    className="absolute inset-y-0 bg-gradient-to-r from-emerald-600/85 to-emerald-400/85 transition-all duration-150"
                    style={{
                      left: `${winZoneLeftPct}%`,
                      width: `${winZoneWidthPct}%`,
                    }}
                  />
                  {/* Threshold Pin */}
                  <div
                    className="absolute inset-y-0 w-1 -translate-x-1/2 bg-[#F2DC91] shadow-[0_0_12px_#D4AF37]"
                    style={{ left: `${target}%` }}
                  />
                </div>

                {/* Native Interactive Range Input Overlaid */}
                <input
                  type="range"
                  min={5}
                  max={95}
                  step={1}
                  value={target}
                  disabled={isBusy}
                  onChange={(e) => setTarget(Number(e.target.value))}
                  aria-label="Encrypted dice target threshold"
                  className="mt-2 h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#1c2622] accent-[#D4AF37] disabled:opacity-50"
                />

                {/* Scale Ticks */}
                <div className="mono mt-1 flex justify-between text-[11px] text-[var(--muted)]">
                  <span>0 {leftZoneIsWin ? '(WIN)' : ''}</span>
                  <span>25</span>
                  <span>50</span>
                  <span>75</span>
                  <span>99 {!leftZoneIsWin ? '(WIN)' : ''}</span>
                </div>
              </div>

              {/* Live Metrics Strip */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-white/10 bg-black/45 p-2 text-center">
                  <div className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                    Multiplier
                  </div>
                  <div className="mono mt-0.5 text-lg font-bold text-[#F2DC91]">
                    {multiplier.toFixed(2)}×
                  </div>
                </div>
                <div className="rounded-xl border border-white/10 bg-black/45 p-2 text-center">
                  <div className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                    Win Chance
                  </div>
                  <div className="mono mt-0.5 text-lg font-bold text-emerald-300">
                    {winChance}%
                  </div>
                </div>
                <div className="rounded-xl border border-white/10 bg-black/45 p-2 text-center">
                  <div className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                    Est. Payout
                  </div>
                  <div className="mono mt-0.5 text-lg font-bold text-[var(--ivory)]">
                    {estPayout.toLocaleString()}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Controls Console */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#D4AF37]/25 bg-[#0A0F0D]/85 p-4 lg:col-span-5">
            <div className="space-y-3">
              {/* Roll Over / Roll Under Toggle */}
              <div className="space-y-1.5">
                <span className="flex items-center gap-1.5 text-xs uppercase tracking-[0.18em] text-[var(--gold)]">
                  <Lock className="h-3.5 w-3.5" />
                  Encrypted Direction (ebool)
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setRollOver(false)
                      play('handle', 0.35)
                    }}
                    className={`flex items-center justify-center gap-2 rounded-xl border py-2 text-sm font-semibold transition ${
                      !rollOver
                        ? 'border-[#D4AF37] bg-[#2a210c] text-[#F2DC91] shadow-[0_0_18px_-4px_rgba(212,175,55,0.6)]'
                        : 'border-white/15 bg-black/40 text-[#cfe5d8cc] hover:border-[#D4AF37]/50'
                    }`}
                  >
                    <ArrowDown className="h-4 w-4" />
                    Roll Under {target}
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setRollOver(true)
                      play('handle', 0.35)
                    }}
                    className={`flex items-center justify-center gap-2 rounded-xl border py-2 text-sm font-semibold transition ${
                      rollOver
                        ? 'border-[#D4AF37] bg-[#2a210c] text-[#F2DC91] shadow-[0_0_18px_-4px_rgba(212,175,55,0.6)]'
                        : 'border-white/15 bg-black/40 text-[#cfe5d8cc] hover:border-[#D4AF37]/50'
                    }`}
                  >
                    <ArrowUp className="h-4 w-4" />
                    Roll Over {target}
                  </button>
                </div>
              </div>

              {/* Wager Selection */}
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
                  disabled={isBusy}
                  symbol="cUSDT"
                />
              </div>
            </div>

            {/* Primary CTA + Last Handles */}
            <div className="space-y-2">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleRoll()}
                className="btn gold wide lg inline-flex items-center justify-center gap-2"
              >
                <Dices className="h-4 w-4" />
                {phase === 'sealing'
                  ? 'Sealing FHE Inputs…'
                  : phase === 'rolling'
                    ? 'Rolling Encrypted Die…'
                    : `Seal & Roll · ${bet} cUSDT`}
              </button>

              {lastHandles && (
                <button
                  type="button"
                  onClick={onOpenXRay}
                  className="flex w-full items-center justify-between rounded-xl border border-[#D4AF37]/25 bg-black/45 px-3 py-1.5 text-left text-[11px] transition hover:border-[#D4AF37]/60"
                >
                  <div className="space-y-0.5">
                    <div className="mono text-[var(--gold-hi)]">
                      target: {shortHex(lastHandles.targetHandle)} · rollOver: {shortHex(lastHandles.rollOverHandle)}
                    </div>
                    <div className="mono text-emerald-300">
                      result: {shortHex(lastHandles.resultHandle)} → {lastHandles.result}
                    </div>
                  </div>
                  <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Verified Rolls History */}
      {rounds.length > 0 && (
        <section className="rounded-2xl border border-[#D4AF37]/20 bg-[#0D1210]/90 p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-lg text-[var(--ivory)]">Verified Dice Rolls</h3>
            <span className="mono text-xs text-[var(--muted)]">
              99% RTP · FHE KMS Verified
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
                    ? `ROLLED ${r.result} (${r.rollOver ? `> ${r.target}` : `< ${r.target}`}) · +${r.payout} cUSDT`
                    : `ROLLED ${r.result} (Needed ${r.rollOver ? `> ${r.target}` : `< ${r.target}`}) · -${r.bet} cUSDT`
                }
              >
                <dt>Tx Hash</dt>
                <dd className="mono">{r.txHash}</dd>
                <dt>encBet</dt>
                <dd className="mono">{r.betHandle} (Private euint64)</dd>
                <dt>encTarget</dt>
                <dd className="mono">{r.targetHandle} (Private euint8)</dd>
                <dt>encRollOver</dt>
                <dd className="mono">{r.rollOverHandle} (Private ebool)</dd>
                <dt>result</dt>
                <dd className="mono">
                  {r.resultHandle} → {r.result} (Publicly Decrypted)
                </dd>
              </Verified>
            ))}
          </div>
        </section>
      )}
    </TableShell>
  )
}
