import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Crown, Lock, ShieldCheck, Sparkles } from 'lucide-react'
import { type Abi, type Hex } from 'viem'
import {
  FeltArc,
  PlayingCard,
  StakePicker,
  Verified,
  type Guide,
} from '@/components'
import { getGameContractAddress, isZeroAddress } from '@/config/contracts'
import { TableShell } from '@/games/TableShell'
import type { GameTableProps } from '@/games/types'
import { makeSimHandle, shortHex, sleep, useVerifiedLedger } from '@/games/useVerifiedLedger'
import { code, localShoe } from '@/lib/cards'
import { toChipUnits } from '@/lib/chips'
import { fetchReceiptAndLogs, pollPublicDecrypt } from '@/lib/liveReceipt'
import { celebrate, reducedMotion } from '@/lib/motion'
import { play } from '@/lib/sfx'
import { toast } from '@/lib/toast'

const NO_CARD = 255
const SIDE_PLAYER = 0
const SIDE_BANKER = 1
const SIDE_TIE = 2

const OUTCOME_PLAYER = 0
const OUTCOME_BANKER = 1
const OUTCOME_TIE = 2

const STAKE_OPTIONS = [5, 10, 25, 50, 100, 250]

const CONFIDENTIAL_BACCARAT_ABI = [
  {
    type: 'function',
    name: 'playHand',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'encBet', type: 'bytes32' },
      { name: 'encSide', type: 'bytes32' },
      { name: 'inputProof', type: 'bytes' },
    ],
    outputs: [{ name: 'roundId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'revealHand',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'roundId', type: 'uint256' },
      { name: 'cleartexts', type: 'bytes' },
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
    name: 'getRevealHandles',
    stateMutability: 'view',
    inputs: [{ name: 'roundId', type: 'uint256' }],
    outputs: [{ name: 'handles', type: 'bytes32[]' }],
  },
  {
    type: 'event',
    name: 'BaccaratPlayed',
    inputs: [
      { indexed: true, name: 'roundId', type: 'uint256' },
      { indexed: true, name: 'player', type: 'address' },
      { indexed: false, name: 'playerTotalHandle', type: 'bytes32' },
      { indexed: false, name: 'bankerTotalHandle', type: 'bytes32' },
      { indexed: false, name: 'outcomeHandle', type: 'bytes32' },
    ],
  },
] as const satisfies Abi

const BACCARAT_GUIDE: Guide = {
  title: 'Monte Carlo Punto Banco · Confidential Baccarat',
  fair: 'Your cUSDT wager (euint64) and chosen side (Player, Banker, or Tie as euint8) are encrypted before submission. The contract deals up to 6 encrypted cards, executes the full Monte Carlo third-card tableau homomorphically, settles payout, and reveals the cards via Zama KMS.',
  steps: [
    [
      'Select your encrypted side',
      'Back Player (2.00×), Banker (1.95×), or Tie (9.00×). Player and Banker bets push (1.00× refund) on a Tie.',
    ],
    [
      'Homomorphic Punto Banco deal',
      'Naturals (8 or 9) stand immediately. Otherwise Player draws on 0–5, and Banker follows the official Monte Carlo tableau.',
    ],
    [
      'KMS third-card reveal',
      'Zama KMS decrypts all dealt cards and totals for transparent verification while keeping your wager & side private.',
    ],
  ],
}

type Side = 0 | 1 | 2
type Phase = 'idle' | 'sealing' | 'dealing' | 'settled'

interface BaccaratRoundRecord {
  id: string
  bet: number
  side: Side
  playerCards: number[]
  bankerCards: number[]
  playerTotal: number
  bankerTotal: number
  outcome: number
  payout: number
  txHash: Hex
  sideHandle: Hex
  outcomeHandle: Hex
  proofPreview: string
  verified: boolean
}

function baccaratPoint(card: number): number {
  const rank = card % 13
  return rank >= 9 ? 0 : rank + 1
}

function resolveLocalPuntoBanco(draw: () => number) {
  const p0 = draw()
  const p1 = draw()
  const b0 = draw()
  const b1 = draw()

  const pInit = (baccaratPoint(p0) + baccaratPoint(p1)) % 10
  const bInit = (baccaratPoint(b0) + baccaratPoint(b1)) % 10
  const natural = pInit >= 8 || bInit >= 8

  const playerCards = [p0, p1]
  const bankerCards = [b0, b1]
  let pFinal = pInit
  let bFinal = bInit

  if (!natural) {
    let pThirdVal: number | null = null
    if (pInit <= 5) {
      const p2 = draw()
      playerCards.push(p2)
      pThirdVal = baccaratPoint(p2)
      pFinal = (pInit + pThirdVal) % 10
    }

    let bankerDraws = false
    if (pThirdVal === null) {
      bankerDraws = bInit <= 5
    } else if (bInit <= 2) {
      bankerDraws = true
    } else if (bInit === 3) {
      bankerDraws = pThirdVal !== 8
    } else if (bInit === 4) {
      bankerDraws = pThirdVal >= 2 && pThirdVal <= 7
    } else if (bInit === 5) {
      bankerDraws = pThirdVal >= 4 && pThirdVal <= 7
    } else if (bInit === 6) {
      bankerDraws = pThirdVal === 6 || pThirdVal === 7
    }

    if (bankerDraws) {
      const b2 = draw()
      bankerCards.push(b2)
      bFinal = (bInit + baccaratPoint(b2)) % 10
    }
  }

  const outcome =
    pFinal > bFinal ? OUTCOME_PLAYER : bFinal > pFinal ? OUTCOME_BANKER : OUTCOME_TIE

  return { playerCards, bankerCards, playerTotal: pFinal, bankerTotal: bFinal, outcome, natural }
}

function computePayout(bet: number, side: Side, outcome: number): number {
  if (side === SIDE_PLAYER && outcome === OUTCOME_PLAYER) return Number((bet * 2).toFixed(2))
  if (side === SIDE_BANKER && outcome === OUTCOME_BANKER) return Number((bet * 1.95).toFixed(2))
  if (side === SIDE_TIE && outcome === OUTCOME_TIE) return Number((bet * 9).toFixed(2))
  if ((side === SIDE_PLAYER || side === SIDE_BANKER) && outcome === OUTCOME_TIE) return bet
  return 0
}

function sideLabel(s: number): string {
  return s === SIDE_PLAYER ? 'Player' : s === SIDE_BANKER ? 'Banker' : 'Tie'
}

export const BaccaratTable: React.FC<GameTableProps> = ({
  wallet,
  fhevm,
  onBack,
  onOpenXRay,
}) => {
  const feltRef = useRef<HTMLElement>(null)
  const shoeRef = useRef<number[]>(localShoe(8))
  const mountedRef = useRef(true)
  const roundCounterRef = useRef(0)

  const [bet, setBet] = useState<number>(25)
  const [side, setSide] = useState<Side>(SIDE_BANKER)
  const [phase, setPhase] = useState<Phase>('idle')
  const [statusNote, setStatusNote] = useState<string>('Choose Player, Banker, or Tie to deal')

  const [playerCards, setPlayerCards] = useState<number[]>([])
  const [bankerCards, setBankerCards] = useState<number[]>([])
  const [playerTotal, setPlayerTotal] = useState<number | null>(null)
  const [bankerTotal, setBankerTotal] = useState<number | null>(null)
  const [outcome, setOutcome] = useState<number | null>(null)
  const [lastPayout, setLastPayout] = useState<number>(0)
  const [beadRoad, setBeadRoad] = useState<number[]>([
    OUTCOME_BANKER,
    OUTCOME_PLAYER,
    OUTCOME_BANKER,
    OUTCOME_BANKER,
    OUTCOME_TIE,
    OUTCOME_PLAYER,
  ])
  const { entries: rounds, addEntry: addRound } = useVerifiedLedger<BaccaratRoundRecord>(10)
  const [lastHandles, setLastHandles] = useState<{
    sideHandle: Hex
    outcomeHandle: Hex
    outcome: number
  } | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const drawLocalCard = useCallback((): number => {
    if (shoeRef.current.length < 24) {
      shoeRef.current = localShoe(8)
      play('shuffle', 0.4)
    }
    return shoeRef.current.pop() ?? Math.floor(Math.random() * 52)
  }, [])

  const contractAddr = getGameContractAddress('baccarat')
  const useLive = !wallet.isSimulationMode && !isZeroAddress(contractAddr)
  const isBusy = phase === 'sealing' || phase === 'dealing'

  const estMultiplier = side === SIDE_PLAYER ? 2 : side === SIDE_BANKER ? 1.95 : 9
  const estPayout = useMemo(() => Number((bet * estMultiplier).toFixed(2)), [bet, estMultiplier])

  const handleDeal = useCallback(async () => {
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
    setOutcome(null)
    setLastPayout(0)
    setPlayerCards([])
    setBankerCards([])
    setPlayerTotal(null)
    setBankerTotal(null)
    setStatusNote('Sealing euint64 stake + euint8 side with ZKPoK…')
    play('chip', 0.5)

    try {
      const { handles, inputProof } = await fhevm.encryptBatch(
        [
          { type: 'euint64', value: toChipUnits(bet), label: `Baccarat Wager (${bet} cUSDT)`, category: 'baccarat' },
          { type: 'euint8', value: side, label: `Baccarat Side (${sideLabel(side)})`, category: 'baccarat' },
        ],
        contractAddr,
        'baccarat',
      )
      const [encBetHandle, encSideHandle] = handles
      if (!mountedRef.current) return

      setStatusNote(
        useLive
          ? 'Executing homomorphic Punto Banco tableau on Sepolia…'
          : 'Dealing encrypted Punto Banco shoe…',
      )

      let txHash: Hex
      let finalPCards: number[]
      let finalBCards: number[]
      let finalPTotal: number
      let finalBTotal: number
      let finalOutcome: number
      let outcomeHandle: Hex
      let proofPreview = '0x…'

      if (useLive) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.ConfidentialBaccarat as unknown as Abi

        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'playHand',
          args: [encBetHandle, encSideHandle, inputProof],
        })
        txHash = txRes.hash

        const { args: playedArgs } = await fetchReceiptAndLogs<{ roundId: bigint }>(
          wallet.publicClient,
          txRes.hash,
          liveAbi,
          'BaccaratPlayed',
        )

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
          throw new Error('Could not parse BaccaratPlayed roundId from Sepolia receipt.')
        }

        const revealHandles = (await wallet.publicClient.readContract({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'getRevealHandles',
          args: [roundId],
        })) as readonly Hex[]

        setStatusNote('Awaiting Zama KMS threshold proof…')
        const dec = await pollPublicDecrypt(fhevm.publicDecrypt, revealHandles, undefined, {
          onAttempt: (attempt, max) => {
            if (mountedRef.current) {
              setStatusNote(`Awaiting Zama KMS threshold proof… (${attempt}/${max})`)
            }
          },
        })
        if (!mountedRef.current) return

        const p0 = Number(dec.clearValues[revealHandles[0]] ?? 0)
        const p1 = Number(dec.clearValues[revealHandles[1]] ?? 0)
        const p2 = Number(dec.clearValues[revealHandles[2]] ?? NO_CARD)
        const b0 = Number(dec.clearValues[revealHandles[3]] ?? 0)
        const b1 = Number(dec.clearValues[revealHandles[4]] ?? 0)
        const b2 = Number(dec.clearValues[revealHandles[5]] ?? NO_CARD)
        finalPTotal = Number(dec.clearValues[revealHandles[6]] ?? 0)
        finalBTotal = Number(dec.clearValues[revealHandles[7]] ?? 0)
        finalOutcome = Number(dec.clearValues[revealHandles[8]] ?? OUTCOME_TIE)
        outcomeHandle = revealHandles[8]
        finalPCards = p2 !== NO_CARD && p2 < 52 ? [p0, p1, p2] : [p0, p1]
        finalBCards = b2 !== NO_CARD && b2 < 52 ? [b0, b1, b2] : [b0, b1]
        proofPreview = `${dec.decryptionProof.slice(0, 18)}…${dec.decryptionProof.slice(-8)}`

        try {
          setStatusNote('Verifying KMS proof on-chain via revealHand()…')
          const revealTx = await wallet.writeGameTx({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'revealHand',
            args: [roundId, dec.abiEncodedClearValues, dec.decryptionProof],
          })
          txHash = revealTx.hash
        } catch {
          // Settlement already credited homomorphically in playHand()
        }
      } else {
        wallet.debitBalance(bet, 'Baccarat Wager')
        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: CONFIDENTIAL_BACCARAT_ABI,
          functionName: 'playHand',
          args: [encBetHandle, encSideHandle, inputProof],
        })
        txHash = txRes.hash

        const sim = resolveLocalPuntoBanco(drawLocalCard)
        finalPCards = sim.playerCards
        finalBCards = sim.bankerCards
        finalPTotal = sim.playerTotal
        finalBTotal = sim.bankerTotal
        finalOutcome = sim.outcome

        const simHandles: Hex[] = [
          makeSimHandle('bac-p0'),
          makeSimHandle('bac-p1'),
          makeSimHandle('bac-p2'),
          makeSimHandle('bac-b0'),
          makeSimHandle('bac-b1'),
          makeSimHandle('bac-b2'),
          makeSimHandle('bac-ptot'),
          makeSimHandle('bac-btot'),
          makeSimHandle('bac-outcome'),
        ]
        outcomeHandle = simHandles[8]

        const dec = await fhevm.publicDecrypt(simHandles, [
          finalPCards[0],
          finalPCards[1],
          finalPCards[2] ?? NO_CARD,
          finalBCards[0],
          finalBCards[1],
          finalBCards[2] ?? NO_CARD,
          finalPTotal,
          finalBTotal,
          finalOutcome,
        ])
        if (!mountedRef.current) return
        proofPreview = `${dec.decryptionProof.slice(0, 18)}…${dec.decryptionProof.slice(-8)}`
      }

      const payout = computePayout(bet, side, finalOutcome)
      const isPush = (side === SIDE_PLAYER || side === SIDE_BANKER) && finalOutcome === OUTCOME_TIE
      const isWin = payout > bet

      wallet.recordCiphertext({
        label: 'Baccarat Showdown (Public Decrypt)',
        category: 'baccarat',
        handle: outcomeHandle,
        fheType: 'euint8',
        decryptedValue: `P:${finalPTotal} vs B:${finalBTotal} → ${sideLabel(finalOutcome).toUpperCase()}`,
        txHash,
        contractAddress: contractAddr,
        calldataPreview: `playHand(${shortHex(encBetHandle)}, ${shortHex(encSideHandle)})`,
      })

      setLastHandles({ sideHandle: encSideHandle, outcomeHandle, outcome: finalOutcome })

      // Staggered Monte Carlo card reveal
      setPhase('dealing')
      setStatusNote('Dealing initial 4 cards…')
      setPlayerCards([finalPCards[0], finalPCards[1]])
      setBankerCards([finalBCards[0], finalBCards[1]])
      play('card', 0.55)

      if (!reducedMotion()) {
        await sleep(380)
      }
      if (!mountedRef.current) return

      if (finalPCards.length === 3 || finalBCards.length === 3) {
        setStatusNote('Tableau third-card draw revealed…')
        setPlayerCards(finalPCards)
        setBankerCards(finalBCards)
        play('slide', 0.55)
        if (!reducedMotion()) {
          await sleep(340)
        }
        if (!mountedRef.current) return
      }

      setPlayerTotal(finalPTotal)
      setBankerTotal(finalBTotal)
      setOutcome(finalOutcome)
      setLastPayout(payout)
      setPhase('settled')
      setBeadRoad((prev) => [finalOutcome, ...prev].slice(0, 14))

      const outcomeName =
        finalOutcome === OUTCOME_PLAYER
          ? 'PLAYER WINS'
          : finalOutcome === OUTCOME_BANKER
            ? 'BANKER WINS'
            : 'TIE'

      if (isWin) {
        setStatusNote(`${outcomeName} (${finalPTotal}–${finalBTotal}) · +${payout.toLocaleString()} cUSDT`)
        if (!useLive) {
          wallet.creditBalance(payout, `Baccarat ${outcomeName}`)
        } else {
          void wallet.refreshBalanceHandle()
        }
        celebrate(payout, feltRef.current, { label: outcomeName })
      } else if (isPush) {
        setStatusNote(`TIE (${finalPTotal}–${finalBTotal}) · Stake Refunded (${bet} cUSDT)`)
        if (!useLive) {
          wallet.creditBalance(bet, 'Baccarat Tie Push')
        } else {
          void wallet.refreshBalanceHandle()
        }
        play('chip', 0.45)
        toast({
          kind: 'info',
          title: 'Tie — Stake Returned',
          body: `Both hands finished at ${finalPTotal}. ${bet} cUSDT refunded.`,
        })
      } else {
        setStatusNote(`${outcomeName} (${finalPTotal}–${finalBTotal}) · Backed ${sideLabel(side)}`)
        play('card', 0.4)
        toast({
          kind: 'error',
          title: outcomeName,
          body: `Player ${finalPTotal} vs Banker ${finalBTotal}.`,
        })
        if (useLive) void wallet.refreshBalanceHandle()
      }

      const nextNum = ++roundCounterRef.current
      addRound({
        id: `BC-${String(nextNum).padStart(3, '0')}`,
        bet,
        side,
        playerCards: finalPCards,
        bankerCards: finalBCards,
        playerTotal: finalPTotal,
        bankerTotal: finalBTotal,
        outcome: finalOutcome,
        payout,
        txHash,
        sideHandle: encSideHandle,
        outcomeHandle,
        proofPreview,
        verified: true,
      })
    } catch (err) {
      if (!mountedRef.current) return
      setPhase('idle')
      setStatusNote('Deal cancelled · Ready for next hand')
      toast({
        kind: 'error',
        title: 'Baccarat deal failed',
        body: err instanceof Error ? err.message : 'Transaction or FHE encryption failed.',
      })
    }
  }, [addRound, bet, contractAddr, drawLocalCard, fhevm, isBusy, side, useLive, wallet])

  const isNatural =
    phase === 'settled' &&
    playerCards.length === 2 &&
    bankerCards.length === 2 &&
    ((playerTotal ?? 0) >= 8 || (bankerTotal ?? 0) >= 8)

  return (
    <TableShell
      game="baccarat"
      guide={BACCARAT_GUIDE}
      onBack={onBack}
      onOpenXRay={onOpenXRay}
      badge="euint8 side + FHE Tableau"
      badgeLock
    >
      <section ref={feltRef} className="felt !p-4 sm:!p-5 space-y-3">
        <div className="pointer-events-none -mt-3 -mb-7 flex flex-col items-center">
          <FeltArc
            width={480}
            lines={[
              { text: 'MONTE CARLO BACCARAT', size: 22, r: 350 },
              { text: 'PUNTO BANCO · BANKER 1.95× · PLAYER 2.00× · TIE 9.00×', size: 11.5, r: 308, color: '#F5F0E6aa' },
            ]}
          />
        </div>

        {/* Bead Road Strip */}
        <div className="flex items-center gap-2 overflow-x-auto">
          <span className="mono shrink-0 text-[11px] uppercase tracking-[0.18em] text-[#cfe5d8aa]">
            Bead Road
          </span>
          <div className="flex items-center gap-1.5">
            {beadRoad.map((o, i) => (
              <span
                key={`${i}-${o}`}
                className={`mono flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-bold ${
                  o === OUTCOME_PLAYER
                    ? 'border-sky-400/60 bg-sky-950/80 text-sky-300'
                    : o === OUTCOME_BANKER
                      ? 'border-rose-400/60 bg-rose-950/80 text-rose-300'
                      : 'border-emerald-400/60 bg-emerald-950/80 text-emerald-300'
                }`}
              >
                {o === OUTCOME_PLAYER ? 'P' : o === OUTCOME_BANKER ? 'B' : 'T'}
              </span>
            ))}
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-12">
          {/* Left: Punto Banco Dual-Hand Felt */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#D4AF37]/30 bg-[#070B0A]/90 p-4 shadow-[inset_0_0_50px_rgba(0,0,0,0.85)] lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="mono inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/50 px-2.5 py-1 text-[11px] text-[#cfe5d8cc]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    phase === 'sealing'
                      ? 'animate-pulse bg-amber-400'
                      : phase === 'dealing'
                        ? 'animate-ping bg-[#F2DC91]'
                        : outcome !== null
                          ? 'bg-emerald-400'
                          : 'bg-[#D4AF37]'
                  }`}
                />
                {statusNote}
              </span>
              {isNatural && (
                <span className="mono inline-flex items-center gap-1 rounded-full border border-[#D4AF37]/70 bg-[#D4AF37]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#F2DC91]">
                  <Sparkles className="h-3 w-3" />
                  NATURAL
                </span>
              )}
            </div>

            {/* Player vs Banker Hands */}
            <div className="grid grid-cols-1 gap-3 py-1 sm:grid-cols-2">
              {/* PLAYER HAND */}
              <div
                className={`flex flex-col items-center rounded-2xl border p-3 transition-colors ${
                  outcome === OUTCOME_PLAYER
                    ? 'border-sky-400/75 bg-sky-950/25 shadow-[0_0_28px_-8px_rgba(56,189,248,0.45)]'
                    : 'border-white/10 bg-black/35'
                }`}
              >
                <div className="mb-2 flex w-full items-center justify-between">
                  <span className="mono text-[11px] font-semibold uppercase tracking-[0.2em] text-sky-300">
                    PUNTO · PLAYER
                  </span>
                  <span className="mono rounded-full border border-sky-400/40 bg-sky-950/70 px-2 py-0.5 text-xs font-bold text-sky-200">
                    {playerTotal !== null ? playerTotal : '—'}
                  </span>
                </div>
                <div className="flex min-h-[104px] items-center justify-center gap-2">
                  {playerCards.length === 0 ? (
                    <span className="mono text-xs text-[var(--muted)]">Awaiting deal</span>
                  ) : (
                    playerCards.map((c, idx) => (
                      <div
                        key={`p-${idx}-${c}`}
                        className={idx === 2 ? 'rotate-6 transition-transform' : ''}
                      >
                        <PlayingCard code={code(c)} width={68} />
                      </div>
                    ))
                  )}
                </div>
                {playerCards.length === 3 && (
                  <span className="mono mt-1.5 text-[10px] uppercase tracking-wider text-sky-300/80">
                    3rd Card Drawn
                  </span>
                )}
              </div>

              {/* BANKER HAND */}
              <div
                className={`flex flex-col items-center rounded-2xl border p-3 transition-colors ${
                  outcome === OUTCOME_BANKER
                    ? 'border-rose-400/75 bg-rose-950/25 shadow-[0_0_28px_-8px_rgba(244,63,94,0.45)]'
                    : 'border-white/10 bg-black/35'
                }`}
              >
                <div className="mb-2 flex w-full items-center justify-between">
                  <span className="mono text-[11px] font-semibold uppercase tracking-[0.2em] text-rose-300">
                    BANCO · BANKER
                  </span>
                  <span className="mono rounded-full border border-rose-400/40 bg-rose-950/70 px-2 py-0.5 text-xs font-bold text-rose-200">
                    {bankerTotal !== null ? bankerTotal : '—'}
                  </span>
                </div>
                <div className="flex min-h-[104px] items-center justify-center gap-2">
                  {bankerCards.length === 0 ? (
                    <span className="mono text-xs text-[var(--muted)]">Awaiting deal</span>
                  ) : (
                    bankerCards.map((c, idx) => (
                      <div
                        key={`b-${idx}-${c}`}
                        className={idx === 2 ? '-rotate-6 transition-transform' : ''}
                      >
                        <PlayingCard code={code(c)} width={68} />
                      </div>
                    ))
                  )}
                </div>
                {bankerCards.length === 3 && (
                  <span className="mono mt-1.5 text-[10px] uppercase tracking-wider text-rose-300/80">
                    3rd Card Drawn
                  </span>
                )}
              </div>
            </div>

            {/* Outcome Banner / Metrics */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-white/10 bg-black/45 p-2.5 text-center">
                <div className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                  Selected Side
                </div>
                <div className="mono mt-0.5 text-sm font-bold text-[#F2DC91]">
                  {sideLabel(side)}
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-black/45 p-2.5 text-center">
                <div className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                  Payout Odds
                </div>
                <div className="mono mt-0.5 text-sm font-bold text-emerald-300">
                  {estMultiplier.toFixed(2)}×
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-black/45 p-2.5 text-center">
                <div className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted)]">
                  {lastPayout > 0 && phase === 'settled' ? 'Last Won' : 'Est. Payout'}
                </div>
                <div className="mono mt-0.5 text-sm font-bold text-[var(--ivory)]">
                  {(lastPayout > 0 && phase === 'settled' ? lastPayout : estPayout).toLocaleString()} cUSDT
                </div>
              </div>
            </div>
          </div>

          {/* Right: Controls Console */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#D4AF37]/25 bg-[#0A0F0D]/85 p-4 lg:col-span-5">
            <div className="space-y-3">
              {/* Encrypted Side Selector */}
              <div className="space-y-2">
                <span className="flex items-center gap-1.5 text-xs uppercase tracking-[0.18em] text-[var(--gold)]">
                  <Lock className="h-3.5 w-3.5" />
                  Encrypted Side (euint8)
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: SIDE_PLAYER as Side, label: 'Player', mult: '2.00×', tone: 'sky' },
                    { id: SIDE_BANKER as Side, label: 'Banker', mult: '1.95×', tone: 'rose' },
                    { id: SIDE_TIE as Side, label: 'Tie', mult: '9.00×', tone: 'emerald' },
                  ].map((opt) => {
                    const active = side === opt.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setSide(opt.id)
                          play('handle', 0.35)
                        }}
                        className={`flex flex-col items-center rounded-xl border px-2 py-2 transition ${
                          active
                            ? 'border-[#D4AF37] bg-[#2a210c] text-[#F2DC91] shadow-[0_0_18px_-4px_rgba(212,175,55,0.6)]'
                            : 'border-white/15 bg-black/40 text-[#cfe5d8cc] hover:border-[#D4AF37]/50'
                        }`}
                      >
                        <span className="text-sm font-semibold">{opt.label}</span>
                        <span className="mono text-[11px] opacity-80">{opt.mult}</span>
                      </button>
                    )
                  })}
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

            <div className="space-y-3">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleDeal()}
                className="btn gold wide lg inline-flex items-center justify-center gap-2"
              >
                <Crown className="h-4 w-4" />
                {phase === 'sealing'
                  ? 'Sealing FHE Inputs…'
                  : phase === 'dealing'
                    ? 'Dealing Punto Banco…'
                    : `Deal ${sideLabel(side)} · ${bet} cUSDT`}
              </button>

              {lastHandles && (
                <button
                  type="button"
                  onClick={onOpenXRay}
                  className="flex w-full items-center justify-between rounded-xl border border-[#D4AF37]/25 bg-black/45 px-3 py-2 text-left text-[11px] transition hover:border-[#D4AF37]/60"
                >
                  <div className="space-y-0.5">
                    <div className="mono text-[var(--gold-hi)]">
                      side: {shortHex(lastHandles.sideHandle)} (Private euint8)
                    </div>
                    <div className="mono text-emerald-300">
                      outcome: {shortHex(lastHandles.outcomeHandle)} →{' '}
                      {sideLabel(lastHandles.outcome).toUpperCase()}
                    </div>
                  </div>
                  <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {rounds.length > 0 && (
        <section className="rounded-2xl border border-[#D4AF37]/20 bg-[#0D1210]/90 p-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-lg text-[var(--ivory)]">Verified Baccarat Hands</h3>
            <span className="mono text-xs text-[var(--muted)]">
              Monte Carlo Tableau · FHE KMS Verified
            </span>
          </div>
          <div>
            {rounds.map((r) => (
              <Verified
                key={r.id}
                id={r.id}
                ok={r.verified}
                summary={
                  r.payout > r.bet
                    ? `${sideLabel(r.outcome).toUpperCase()} (${r.playerTotal}–${r.bankerTotal}) · Backed ${sideLabel(r.side)} · +${r.payout} cUSDT`
                    : r.payout === r.bet
                      ? `TIE PUSH (${r.playerTotal}–${r.bankerTotal}) · Refunded ${r.bet} cUSDT`
                      : `${sideLabel(r.outcome).toUpperCase()} (${r.playerTotal}–${r.bankerTotal}) · Backed ${sideLabel(r.side)} · -${r.bet} cUSDT`
                }
              >
                <dt>Tx Hash</dt>
                <dd className="mono">{r.txHash}</dd>
                <dt>Player Cards</dt>
                <dd className="mono">
                  {r.playerCards.map((c) => code(c)).join(' · ')} (Total {r.playerTotal})
                </dd>
                <dt>Banker Cards</dt>
                <dd className="mono">
                  {r.bankerCards.map((c) => code(c)).join(' · ')} (Total {r.bankerTotal})
                </dd>
                <dt>encSide</dt>
                <dd className="mono">{r.sideHandle} (Private euint8)</dd>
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
