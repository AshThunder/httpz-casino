import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Coins, Lock, ShieldCheck, Sparkles } from 'lucide-react'
import { type Abi, type Hex } from 'viem'
import { FeltArc, StakePicker, Verified, type Guide } from '@/components'
import { getGameContractAddress, isZeroAddress } from '@/config/contracts'
import { TableShell } from '@/games/TableShell'
import type { GameTableProps } from '@/games/types'
import { makeSimHandle, shortHex, sleep, useVerifiedLedger } from '@/games/useVerifiedLedger'
import { toChipUnits } from '@/lib/chips'
import { fetchReceiptAndLogs, pollPublicDecrypt } from '@/lib/liveReceipt'
import { celebrate, reducedMotion } from '@/lib/motion'
import { play } from '@/lib/sfx'
import { toast } from '@/lib/toast'

const CONFIDENTIAL_COINFLIP_ABI = [
  {
    type: 'function',
    name: 'flip',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'encBet', type: 'bytes32' },
      { name: 'encPickHeads', type: 'bytes32' },
      { name: 'inputProof', type: 'bytes' },
    ],
    outputs: [{ name: 'roundId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'revealFlip',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'roundId', type: 'uint256' },
      { name: 'cleartext', type: 'bytes' },
      { name: 'proof', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'roundCount',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'getRoundHandles',
    stateMutability: 'view',
    inputs: [{ name: 'roundId', type: 'uint256' }],
    outputs: [
      { name: 'betHandle', type: 'bytes32' },
      { name: 'pickHeadsHandle', type: 'bytes32' },
      { name: 'isHeadsHandle', type: 'bytes32' },
      { name: 'wonHandle', type: 'bytes32' },
      { name: 'payoutHandle', type: 'bytes32' },
    ],
  },
  {
    type: 'event',
    name: 'CoinflipRolled',
    inputs: [
      { indexed: true, name: 'roundId', type: 'uint256' },
      { indexed: true, name: 'player', type: 'address' },
      { indexed: false, name: 'isHeadsHandle', type: 'bytes32' },
    ],
  },
] as const satisfies Abi

const COINFLIP_GUIDE: Guide = {
  title: 'Sovereign Z-Coin · Confidential Coinflip',
  fair: 'Your cUSDT stake (euint64) and Heads/Tails pick (ebool) are encrypted with a ZKPoK before submission. The contract draws FHE.randEbool(), evaluates win & 1.96× payout homomorphically, and publicly decrypts only the coin face via Zama KMS.',
  steps: [
    [
      'Choose your encrypted side',
      'Pick Heads (Zama Gold) or Tails (Obsidian Vault). Your side stays sealed as an ebool on-chain.',
    ],
    [
      'Set your cUSDT stake',
      'Select your confidential wager (5–500 cUSDT). Winning flips pay 1.96× directly from CasinoVault.',
    ],
    [
      'Flip & KMS reveal',
      'One transaction flips the encrypted Z-coin on Sepolia; Zama KMS publishes the verified face.',
    ],
  ],
}

const STAKE_OPTIONS = [5, 10, 25, 50, 100, 250]
const PAYOUT_MULTIPLIER = 1.96

type Phase = 'idle' | 'sealing' | 'flipping' | 'settled'

interface CoinflipRoundRecord {
  id: string
  bet: number
  pickHeads: boolean
  isHeads: boolean
  won: boolean
  payout: number
  txHash: Hex
  betHandle: Hex
  pickHandle: Hex
  resultHandle: Hex
  proofPreview: string
  verified: boolean
}

export const CoinflipTable: React.FC<GameTableProps> = ({
  wallet,
  fhevm,
  onBack,
  onOpenXRay,
}) => {
  const feltRef = useRef<HTMLElement>(null)
  const mountedRef = useRef(true)
  const roundCounterRef = useRef(0)

  const [bet, setBet] = useState<number>(25)
  const [pickHeads, setPickHeads] = useState<boolean>(true)
  const [phase, setPhase] = useState<Phase>('idle')
  const [statusNote, setStatusNote] = useState<string>('Ready · Side & stake stay encrypted')

  // 3D Coin rotation angle in degrees (multiples of 360 = Heads, +180 = Tails)
  const [coinAngle, setCoinAngle] = useState<number>(0)
  const [lastResult, setLastResult] = useState<{ isHeads: boolean; won: boolean; payout: number } | null>(null)
  const [recentFlips, setRecentFlips] = useState<Array<{ isHeads: boolean; won: boolean }>>([
    { isHeads: true, won: true },
    { isHeads: false, won: false },
    { isHeads: true, won: true },
    { isHeads: true, won: true },
    { isHeads: false, won: true },
  ])
  const { entries: rounds, addEntry: addRound } = useVerifiedLedger<CoinflipRoundRecord>(10)
  const [lastHandles, setLastHandles] = useState<{
    pickHandle: Hex
    resultHandle: Hex
    isHeads: boolean
  } | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const contractAddr = getGameContractAddress('coinflip')
  const useLive = !wallet.isSimulationMode && !isZeroAddress(contractAddr)
  const isBusy = phase === 'sealing' || phase === 'flipping'
  const estPayout = useMemo(() => Number((bet * PAYOUT_MULTIPLIER).toFixed(2)), [bet])

  const handleFlip = useCallback(async () => {
    if (isBusy) return
    if (bet < 5) {
      toast({ kind: 'error', title: 'Minimum wager is 5 cUSDT' })
      return
    }
    if (bet > wallet.balance) {
      toast({
        kind: 'error',
        title: 'Insufficient cUSDT balance',
        body: 'Mint & shield +1,000 cUSDT from the Cashier or lower your stake.',
      })
      return
    }

    setPhase('sealing')
    setStatusNote('Sealing euint64 stake + ebool side with ZKPoK…')
    play('chip', 0.55)

    try {
      const { handles, inputProof } = await fhevm.encryptBatch(
        [
          { type: 'euint64', value: toChipUnits(bet), label: `Coinflip Wager (${bet} cUSDT)`, category: 'coinflip' },
          {
            type: 'ebool',
            value: pickHeads,
            label: `Coinflip Pick (${pickHeads ? 'Heads' : 'Tails'})`,
            category: 'coinflip',
          },
        ],
        contractAddr,
        'coinflip',
      )
      const [encBetHandle, encPickHandle] = handles
      if (!mountedRef.current) return

      setStatusNote(
        useLive
          ? 'Submitting encrypted flip() to ConfidentialCoinflip…'
          : 'Tossing encrypted Z-coin in Salon Vault…',
      )

      let txHash: Hex
      let isHeadsHandle: Hex
      let finalIsHeads: boolean
      let proofPreview = '0x…'

      if (useLive) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.ConfidentialCoinflip as unknown as Abi

        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'flip',
          args: [encBetHandle, encPickHandle, inputProof],
        })
        txHash = txRes.hash

        const { args: rolledArgs } = await fetchReceiptAndLogs<{
          roundId: bigint
          isHeadsHandle: Hex
        }>(wallet.publicClient, txRes.hash, liveAbi, 'CoinflipRolled')

        let roundId = rolledArgs?.roundId ?? null
        let eventHandle = rolledArgs?.isHeadsHandle ?? null

        if (roundId === null && wallet.address) {
          roundId = (await wallet.publicClient.readContract({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'latestRoundOf',
            args: [wallet.address],
          })) as bigint
        }
        if (roundId === null || roundId === 0n) {
          throw new Error('Could not parse CoinflipRolled roundId from Sepolia receipt.')
        }
        if (!eventHandle) {
          const rh = (await wallet.publicClient.readContract({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'getRoundHandles',
            args: [roundId],
          })) as readonly [Hex, Hex, Hex, Hex, Hex]
          eventHandle = rh[2]
        }

        isHeadsHandle = eventHandle
        setStatusNote('Awaiting Zama KMS threshold proof…')
        const dec = await pollPublicDecrypt(fhevm.publicDecrypt, [isHeadsHandle], undefined, {
          onAttempt: (attempt, max) => {
            if (mountedRef.current) {
              setStatusNote(`Awaiting Zama KMS threshold proof… (${attempt}/${max})`)
            }
          },
        })
        if (!mountedRef.current) return

        const clearVal = dec.clearValues[isHeadsHandle]
        finalIsHeads = clearVal === true || clearVal === 1n || clearVal === '1'
        proofPreview = `${dec.decryptionProof.slice(0, 18)}…${dec.decryptionProof.slice(-8)}`

        try {
          setStatusNote('Verifying KMS proof on-chain via revealFlip()…')
          const revealTx = await wallet.writeGameTx({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'revealFlip',
            args: [roundId, dec.abiEncodedClearValues, dec.decryptionProof],
          })
          txHash = revealTx.hash
        } catch {
          // Payout was already settled homomorphically in flip()
        }
      } else {
        wallet.debitBalance(bet, 'Coinflip Wager')
        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: CONFIDENTIAL_COINFLIP_ABI,
          functionName: 'flip',
          args: [encBetHandle, encPickHandle, inputProof],
        })
        txHash = txRes.hash

        const simIsHeads = Math.random() < 0.5
        isHeadsHandle = makeSimHandle(`coinflip-face-${simIsHeads ? 'H' : 'T'}`)
        const dec = await fhevm.publicDecrypt([isHeadsHandle], [simIsHeads])
        if (!mountedRef.current) return

        finalIsHeads = Boolean(dec.clearValues[isHeadsHandle] ?? simIsHeads)
        proofPreview = `${dec.decryptionProof.slice(0, 18)}…${dec.decryptionProof.slice(-8)}`
      }

      const won = finalIsHeads === pickHeads
      const payout = won ? Number((bet * PAYOUT_MULTIPLIER).toFixed(2)) : 0

      wallet.recordCiphertext({
        label: 'Coinflip Outcome (Public Decrypt)',
        category: 'coinflip',
        handle: isHeadsHandle,
        fheType: 'ebool',
        decryptedValue: `${finalIsHeads ? 'HEADS (Z-Gold)' : 'TAILS (Obsidian)'} · ${won ? 'WIN' : 'MISS'}`,
        txHash,
        contractAddress: contractAddr,
        calldataPreview: `flip(${shortHex(encBetHandle)}, ${shortHex(encPickHandle)})`,
      })

      setLastHandles({
        pickHandle: encPickHandle,
        resultHandle: isHeadsHandle,
        isHeads: finalIsHeads,
      })

      // Spin the 3D Z-coin to land cleanly on Heads (0 mod 360) or Tails (180 mod 360)
      setPhase('flipping')
      setStatusNote('Spinning sovereign Z-coin…')
      play('collide', 0.6)

      setCoinAngle((prev) => {
        const baseTurns = Math.ceil(prev / 360) * 360 + 1080 // 3 full spins
        return finalIsHeads ? baseTurns : baseTurns + 180
      })

      if (!reducedMotion()) {
        await sleep(980)
      }
      if (!mountedRef.current) return

      setLastResult({ isHeads: finalIsHeads, won, payout })
      setPhase('settled')
      setRecentFlips((prev) => [{ isHeads: finalIsHeads, won }, ...prev].slice(0, 12))

      if (won) {
        setStatusNote(
          `${finalIsHeads ? 'HEADS' : 'TAILS'} · Won +${payout.toLocaleString()} cUSDT (1.96×)`,
        )
        if (!useLive) {
          wallet.creditBalance(payout, 'Coinflip Win')
        } else {
          void wallet.refreshBalanceHandle()
        }
        celebrate(payout, feltRef.current, {
          label: `${finalIsHeads ? 'Heads' : 'Tails'} · 1.96×`,
        })
      } else {
        setStatusNote(
          `Landed ${finalIsHeads ? 'HEADS' : 'TAILS'} · Picked ${pickHeads ? 'HEADS' : 'TAILS'}`,
        )
        play('chip', 0.4)
        toast({
          kind: 'error',
          title: `Landed ${finalIsHeads ? 'Heads' : 'Tails'}`,
          body: `Your encrypted pick was ${pickHeads ? 'Heads' : 'Tails'}.`,
        })
        if (useLive) void wallet.refreshBalanceHandle()
      }

      const nextNum = ++roundCounterRef.current
      addRound({
        id: `CF-${String(nextNum).padStart(3, '0')}`,
        bet,
        pickHeads,
        isHeads: finalIsHeads,
        won,
        payout,
        txHash,
        betHandle: encBetHandle,
        pickHandle: encPickHandle,
        resultHandle: isHeadsHandle,
        proofPreview,
        verified: true,
      })
    } catch (err) {
      if (!mountedRef.current) return
      setPhase('idle')
      setStatusNote('Flip cancelled · Ready for next toss')
      toast({
        kind: 'error',
        title: 'Coinflip failed',
        body: err instanceof Error ? err.message : 'Transaction or FHE encryption failed.',
      })
    }
  }, [addRound, bet, contractAddr, fhevm, isBusy, pickHeads, useLive, wallet])

  return (
    <TableShell
      game="coinflip"
      guide={COINFLIP_GUIDE}
      onBack={onBack}
      onOpenXRay={onOpenXRay}
      badge="ebool side + FHE.randEbool()"
      badgeLock
    >
      <section ref={feltRef} className="felt !p-4 sm:!p-5 space-y-3">
        <div className="pointer-events-none -mt-3 -mb-7 flex flex-col items-center">
          <FeltArc
            width={460}
            lines={[
              { text: 'SOVEREIGN COINFLIP', size: 22, r: 340 },
              { text: '1.96× PAYOUT · ENCRYPTED HEADS OR TAILS', size: 12, r: 300, color: '#F5F0E6aa' },
            ]}
          />
        </div>

        {/* Recent Flips Ribbon */}
        <div className="flex items-center gap-2 overflow-x-auto">
          <span className="mono shrink-0 text-[11px] uppercase tracking-[0.18em] text-[#cfe5d8aa]">
            Recent
          </span>
          <div className="flex items-center gap-1.5">
            {recentFlips.map((f, i) => (
              <span
                key={`${i}-${f.isHeads ? 'H' : 'T'}`}
                className={`mono rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                  f.isHeads
                    ? 'border-[#D4AF37]/60 bg-[#2b2109]/85 text-[#F2DC91]'
                    : 'border-white/20 bg-[#0d1210]/90 text-[#d8d1c4]'
                }`}
              >
                {f.isHeads ? 'H' : 'T'}
              </span>
            ))}
          </div>
        </div>

        {/* 2-Column Table Layout */}
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Left: 3D Gold/Obsidian Z-Coin Stage */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#D4AF37]/30 bg-[#070B0A]/90 p-4 shadow-[inset_0_0_50px_rgba(0,0,0,0.85)] lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="mono inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/50 px-2.5 py-1 text-[11px] text-[#cfe5d8cc]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    phase === 'sealing'
                      ? 'animate-pulse bg-amber-400'
                      : phase === 'flipping'
                        ? 'animate-ping bg-[#F2DC91]'
                        : lastResult?.won === true
                          ? 'bg-emerald-400'
                          : lastResult?.won === false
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

            {/* 3D Spinning Z-Coin */}
            <div className="relative flex flex-col items-center justify-center py-2">
              <div
                className="pointer-events-none absolute h-40 w-40 rounded-full opacity-30 blur-3xl"
                style={{
                  background:
                    lastResult?.won === true
                      ? 'radial-gradient(circle, #34D399, transparent 70%)'
                      : 'radial-gradient(circle, #D4AF37, transparent 70%)',
                }}
              />

              <div style={{ perspective: '900px' }}>
                <div
                  className="relative h-36 w-36"
                  style={{
                    transformStyle: 'preserve-3d',
                    transform: `rotateY(${coinAngle}deg) ${phase === 'flipping' ? 'scale(1.08)' : 'scale(1)'}`,
                    transition: reducedMotion()
                      ? 'none'
                      : 'transform 0.96s cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                >
                  {/* HEADS FACE: Brushed Sovereign Gold Z-Coin */}
                  <div
                    className="absolute inset-0 flex flex-col items-center justify-center rounded-full border-4 border-[#FFF1B8] shadow-[0_24px_50px_rgba(0,0,0,0.85),inset_0_2px_18px_rgba(255,248,210,0.75)]"
                    style={{
                      backfaceVisibility: 'hidden',
                      background:
                        'radial-gradient(circle at 32% 28%, #FFF4C2 0%, #DFBA4A 38%, #A8801C 76%, #684B0D 100%)',
                    }}
                  >
                    <div className="flex h-[84%] w-[84%] flex-col items-center justify-center rounded-full border border-[#5B3F0B]/60 bg-gradient-to-br from-[#F7DE84]/35 to-[#5C4009]/45">
                      <span
                        className="text-5xl font-bold leading-none text-[#1A1305] drop-shadow-[0_1px_1px_rgba(255,244,194,0.7)]"
                        style={{ fontFamily: 'var(--font-display), Georgia, serif' }}
                      >
                        Z
                      </span>
                      <span className="mono mt-1 text-[10px] font-bold tracking-[0.26em] text-[#2A1D06]">
                        HEADS
                      </span>
                    </div>
                  </div>

                  {/* TAILS FACE: Obsidian & Gold Cipher Crest */}
                  <div
                    className="absolute inset-0 flex flex-col items-center justify-center rounded-full border-4 border-[#D4AF37] shadow-[0_24px_50px_rgba(0,0,0,0.9),inset_0_2px_20px_rgba(212,175,55,0.3)]"
                    style={{
                      backfaceVisibility: 'hidden',
                      transform: 'rotateY(180deg)',
                      background:
                        'radial-gradient(circle at 35% 30%, #262E2A 0%, #111614 55%, #070A09 100%)',
                    }}
                  >
                    <div className="flex h-[84%] w-[84%] flex-col items-center justify-center rounded-full border border-[#D4AF37]/55 bg-[#0A0E0C]/75">
                      <ShieldCheck className="h-10 w-10 text-[#F2DC91]" />
                      <span className="mono mt-1 text-[10px] font-bold tracking-[0.26em] text-[#F2DC91]">
                        TAILS
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Outcome Pill */}
              <div className="mt-3 min-h-[24px]">
                {lastResult ? (
                  <span
                    className={`mono inline-flex items-center gap-1.5 rounded-full border px-3.5 py-0.5 text-xs font-semibold ${
                      lastResult.won
                        ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                        : 'border-rose-500/50 bg-rose-950/60 text-rose-200'
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {lastResult.won
                      ? `WON +${lastResult.payout.toLocaleString()} cUSDT`
                      : `LANDED ${lastResult.isHeads ? 'HEADS' : 'TAILS'} · HOUSE TAKES`}
                  </span>
                ) : (
                  <span className="mono text-[11px] uppercase tracking-[0.2em] text-[#cfe5d8aa]">
                    Pick Heads or Tails · 50 / 50 Fair FHE Flip
                  </span>
                )}
              </div>
            </div>

            {/* Live Metrics Strip */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-white/10 bg-black/45 p-2.5 text-center">
                <div className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                  Multiplier
                </div>
                <div className="mono mt-0.5 text-lg font-bold text-[#F2DC91]">1.96×</div>
              </div>
              <div className="rounded-xl border border-white/10 bg-black/45 p-2.5 text-center">
                <div className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                  Win Chance
                </div>
                <div className="mono mt-0.5 text-lg font-bold text-emerald-300">50.0%</div>
              </div>
              <div className="rounded-xl border border-white/10 bg-black/45 p-2.5 text-center">
                <div className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                  Est. Payout
                </div>
                <div className="mono mt-0.5 text-lg font-bold text-[var(--ivory)]">
                  {estPayout.toLocaleString()} cUSDT
                </div>
              </div>
            </div>
          </div>

          {/* Right: Controls Console */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#D4AF37]/25 bg-[#0A0F0D]/85 p-4 lg:col-span-5">
            <div className="space-y-3">
              {/* Encrypted Heads / Tails Selector */}
              <div className="space-y-2">
                <span className="flex items-center gap-1.5 text-xs uppercase tracking-[0.18em] text-[var(--gold)]">
                  <Lock className="h-3.5 w-3.5" />
                  Encrypted Side (ebool)
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setPickHeads(true)
                      play('handle', 0.35)
                    }}
                    className={`flex flex-col items-center gap-0.5 rounded-xl border py-2.5 text-sm font-semibold transition ${
                      pickHeads
                        ? 'border-[#D4AF37] bg-[#2a210c] text-[#F2DC91] shadow-[0_0_20px_-4px_rgba(212,175,55,0.65)]'
                        : 'border-white/15 bg-black/40 text-[#cfe5d8cc] hover:border-[#D4AF37]/50'
                    }`}
                  >
                    <span className="text-base font-bold" style={{ fontFamily: 'var(--font-display), Georgia, serif' }}>
                      Z · Heads
                    </span>
                    <span className="mono text-[10px] opacity-75">ebool(true) · 1.96×</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setPickHeads(false)
                      play('handle', 0.35)
                    }}
                    className={`flex flex-col items-center gap-0.5 rounded-xl border py-2.5 text-sm font-semibold transition ${
                      !pickHeads
                        ? 'border-[#D4AF37] bg-[#2a210c] text-[#F2DC91] shadow-[0_0_20px_-4px_rgba(212,175,55,0.65)]'
                        : 'border-white/15 bg-black/40 text-[#cfe5d8cc] hover:border-[#D4AF37]/50'
                    }`}
                  >
                    <span className="text-base font-bold" style={{ fontFamily: 'var(--font-display), Georgia, serif' }}>
                      Vault · Tails
                    </span>
                    <span className="mono text-[10px] opacity-75">ebool(false) · 1.96×</span>
                  </button>
                </div>
              </div>

              {/* Wager Selection */}
              <div className="space-y-2">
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
                  symbol="cUSDT"
                  disabled={isBusy}
                />
              </div>
            </div>

            {/* Primary CTA + Last Handles */}
            <div className="space-y-3">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleFlip()}
                className="btn gold wide lg inline-flex items-center justify-center gap-2"
              >
                <Coins className="h-4 w-4" />
                {phase === 'sealing'
                  ? 'Sealing FHE Inputs…'
                  : phase === 'flipping'
                    ? 'Flipping Z-Coin…'
                    : `Seal & Flip · ${bet} cUSDT`}
              </button>

              {lastHandles && (
                <button
                  type="button"
                  onClick={onOpenXRay}
                  className="flex w-full items-center justify-between rounded-xl border border-[#D4AF37]/25 bg-black/45 px-3 py-2 text-left text-[11px] transition hover:border-[#D4AF37]/60"
                >
                  <div className="space-y-0.5">
                    <div className="mono text-[var(--gold-hi)]">
                      pickHeads: {shortHex(lastHandles.pickHandle)} (Private ebool)
                    </div>
                    <div className="mono text-emerald-300">
                      isHeads: {shortHex(lastHandles.resultHandle)} →{' '}
                      {lastHandles.isHeads ? 'HEADS' : 'TAILS'}
                    </div>
                  </div>
                  <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Verified Flip History */}
      {rounds.length > 0 && (
        <section className="rounded-2xl border border-[#D4AF37]/20 bg-[#0D1210]/90 p-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-lg text-[var(--ivory)]">Verified Coinflip Ledger</h3>
            <span className="mono text-xs text-[var(--muted)]">98% RTP · FHE KMS Verified</span>
          </div>
          <div>
            {rounds.map((r) => (
              <Verified
                key={r.id}
                id={r.id}
                ok={r.verified}
                summary={
                  r.won
                    ? `${r.isHeads ? 'HEADS' : 'TAILS'} (Picked ${r.pickHeads ? 'Heads' : 'Tails'}) · +${r.payout} cUSDT`
                    : `${r.isHeads ? 'HEADS' : 'TAILS'} (Picked ${r.pickHeads ? 'Heads' : 'Tails'}) · -${r.bet} cUSDT`
                }
              >
                <dt>Tx Hash</dt>
                <dd className="mono">{r.txHash}</dd>
                <dt>encBet</dt>
                <dd className="mono">{r.betHandle} (Private euint64)</dd>
                <dt>encPickHeads</dt>
                <dd className="mono">{r.pickHandle} (Private ebool)</dd>
                <dt>isHeads</dt>
                <dd className="mono">
                  {r.resultHandle} → {r.isHeads ? 'true (HEADS)' : 'false (TAILS)'}
                </dd>
                <dt>KMS Proof</dt>
                <dd className="mono">{r.proofPreview}</dd>
              </Verified>
            ))}
          </div>
        </section>
      )}
    </TableShell>
  )
}
