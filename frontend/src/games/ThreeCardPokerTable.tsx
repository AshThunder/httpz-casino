import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EyeOff, Lock, RotateCcw, ShieldCheck, Sparkles, Swords } from 'lucide-react'
import { type Abi, type Hex } from 'viem'
import {
  CardBack,
  FeltArc,
  PlayingCard,
  StakePicker,
  Verified,
  type Guide,
} from '@/components'
import { getGameContractAddress, isZeroAddress } from '@/config/contracts'
import { TableShell } from '@/games/TableShell'
import type { GameTableProps } from '@/games/types'
import { makeSimHandle, sleep, useVerifiedLedger } from '@/games/useVerifiedLedger'
import { code } from '@/lib/cards'
import { toChipUnits } from '@/lib/chips'
import { fetchReceiptAndLogs, pollPublicDecrypt } from '@/lib/liveReceipt'
import { celebrate, reducedMotion } from '@/lib/motion'
import { play } from '@/lib/sfx'
import { toast } from '@/lib/toast'

const OUTCOME_LOSS = 0
const OUTCOME_TIE = 1
const OUTCOME_WIN = 2
const OUTCOME_FOLD = 3
const OUTCOME_DEALER_NO_QUALIFY = 4

const HAND_HIGH_CARD = 0
const HAND_PAIR = 1
const HAND_FLUSH = 2
const HAND_STRAIGHT = 3
const HAND_THREE_OF_A_KIND = 4
const HAND_STRAIGHT_FLUSH = 5

const DEALER_QUALIFY_MIN_SCORE = 10 << 8 // Queen-high (rank 10 in 0=2..12=A)
const STAKE_OPTIONS = [5, 10, 25, 50, 100, 250]

const THREE_CARD_GUIDE: Guide = {
  title: 'Monte Carlo 3-Card Poker · Sealed Fold',
  fair: 'Your 3 cards decrypt privately via EIP-712 userDecrypt while the dealer’s 3 cards remain strictly FHE.allowThis-sealed. If you Fold, neither hand is ever decrypted on-chain — your bluff stays encrypted forever.',
  steps: [
    [
      'Ante & Private Peek',
      'Encrypt your cUSDT Ante (euint64). Your 3 cards decrypt only for your seat; dealer cards stay gold-sealed.',
    ],
    [
      'Play (Match Ante) or Fold',
      'Match your Ante to trigger a 6-card KMS showdown, or Fold to surrender the Ante while keeping all 6 cards encrypted forever.',
    ],
    [
      'Dealer Q-High Qualifier',
      'Dealer needs Queen-high or better to qualify. If Dealer fails to qualify, Ante pays 1:1 and Play pushes. If Dealer qualifies and you win, both pay 1:1.',
    ],
  ],
}

/**
 * Contract encoding in ConfidentialThreeCardPoker.sol:
 *   rank = c % 13 (0=2, 1=3, ..., 10=Q, 11=K, 12=A), suit = Math.floor(c / 13) % 4.
 * Frontend `code()` encoding in src/lib/cards.ts:
 *   rank = ui % 13 (0=A, 1=2, ..., 11=Q, 12=K), suit = Math.floor(ui / 13) % 4.
 */
function pokerCardToUiCode(contractCard: number): string {
  const c = ((contractCard % 52) + 52) % 52
  const r = c % 13
  const s = Math.floor(c / 13) % 4
  const uiRank = (r + 1) % 13
  return code(s * 13 + uiRank)
}

const POKER_RANK_NAMES = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const

function evaluateThreeCardHand(cards: readonly [number, number, number]): {
  score: number
  category: number
  label: string
} {
  let r0 = cards[0] % 13
  let r1 = cards[1] % 13
  let r2 = cards[2] % 13
  if (r0 < r1) [r0, r1] = [r1, r0]
  if (r1 < r2) [r1, r2] = [r2, r1]
  if (r0 < r1) [r0, r1] = [r1, r0]

  const s0 = Math.floor(cards[0] / 13)
  const s1 = Math.floor(cards[1] / 13)
  const s2 = Math.floor(cards[2] / 13)
  const isFlush = s0 === s1 && s1 === s2
  const isRegularStraight = r0 === r1 + 1 && r1 === r2 + 1
  const isWheel = r0 === 12 && r1 === 1 && r2 === 0
  const isStraight = isRegularStraight || isWheel
  const straightHigh = isWheel ? 1 : r0

  const pack = (cat: number, k0: number, k1: number, k2: number) =>
    (cat << 16) | (k0 << 8) | (k1 << 4) | k2

  if (isStraight && isFlush) {
    return {
      score: pack(HAND_STRAIGHT_FLUSH, straightHigh, 0, 0),
      category: HAND_STRAIGHT_FLUSH,
      label: `Straight Flush (${POKER_RANK_NAMES[straightHigh]}-high)`,
    }
  }
  if (r0 === r1 && r1 === r2) {
    return {
      score: pack(HAND_THREE_OF_A_KIND, r0, 0, 0),
      category: HAND_THREE_OF_A_KIND,
      label: `Three of a Kind (${POKER_RANK_NAMES[r0]}s)`,
    }
  }
  if (isStraight) {
    return {
      score: pack(HAND_STRAIGHT, straightHigh, 0, 0),
      category: HAND_STRAIGHT,
      label: `Straight (${POKER_RANK_NAMES[straightHigh]}-high)`,
    }
  }
  if (isFlush) {
    return {
      score: pack(HAND_FLUSH, r0, r1, r2),
      category: HAND_FLUSH,
      label: `Flush (${POKER_RANK_NAMES[r0]}-high)`,
    }
  }
  if (r0 === r1) {
    return {
      score: pack(HAND_PAIR, r0, r2, 0),
      category: HAND_PAIR,
      label: `Pair of ${POKER_RANK_NAMES[r0]}s`,
    }
  }
  if (r1 === r2) {
    return {
      score: pack(HAND_PAIR, r1, r0, 0),
      category: HAND_PAIR,
      label: `Pair of ${POKER_RANK_NAMES[r1]}s`,
    }
  }
  return {
    score: pack(HAND_HIGH_CARD, r0, r1, r2),
    category: HAND_HIGH_CARD,
    label: `${POKER_RANK_NAMES[r0]}-High`,
  }
}

function drawSixDistinct(): [number, number, number, number, number, number] {
  const deck = Array.from({ length: 52 }, (_, i) => i)
  const rand = new Uint32Array(6)
  crypto.getRandomValues(rand)
  for (let i = 0; i < 6; i++) {
    const j = i + (rand[i] % (52 - i))
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  return [deck[0], deck[1], deck[2], deck[3], deck[4], deck[5]]
}

type Phase = 'idle' | 'sealing' | 'acting' | 'showdown' | 'settled'

interface ThreeCardPokerRecord {
  id: string
  ante: number
  playBet: number
  payout: number
  outcome: number
  playerLabel: string
  dealerLabel: string
  dealerQualified: boolean | null
  folded: boolean
  txHash: Hex
  proofPreview: string
  verified: boolean
}

export const ThreeCardPokerTable: React.FC<GameTableProps> = ({
  wallet,
  fhevm,
  onBack,
  onOpenXRay,
}) => {
  const feltRef = useRef<HTMLElement>(null)
  const mountedRef = useRef(true)
  const roundCounterRef = useRef(0)

  const [ante, setAnte] = useState<number>(25)
  const [activeAnte, setActiveAnte] = useState<number>(0)
  const [phase, setPhase] = useState<Phase>('idle')
  const [statusNote, setStatusNote] = useState<string>(
    'Place your encrypted Ante to receive 3 private cards',
  )
  const [gameId, setGameId] = useState<bigint | null>(null)

  const [playerCards, setPlayerCards] = useState<[number, number, number] | null>(null)
  const [dealerCards, setDealerCards] = useState<[number, number, number] | null>(null)
  const [dealerRevealed, setDealerRevealed] = useState<boolean>(false)
  const [dealerHandles, setDealerHandles] = useState<[Hex, Hex, Hex] | null>(null)
  const [outcome, setOutcome] = useState<number | null>(null)
  const [dealerQualified, setDealerQualified] = useState<boolean | null>(null)
  const [lastPayout, setLastPayout] = useState<number>(0)
  const { entries: history, addEntry: addHistory } = useVerifiedLedger<ThreeCardPokerRecord>(10)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const contractAddr = getGameContractAddress('three-card-poker')
  const useLive = !wallet.isSimulationMode && !isZeroAddress(contractAddr)
  const isBusy = phase === 'sealing' || phase === 'showdown'

  const playerEval = useMemo(
    () => (playerCards ? evaluateThreeCardHand(playerCards) : null),
    [playerCards],
  )
  const dealerEval = useMemo(
    () => (dealerCards && dealerRevealed ? evaluateThreeCardHand(dealerCards) : null),
    [dealerCards, dealerRevealed],
  )

  const resetTable = useCallback(() => {
    setPhase('idle')
    setPlayerCards(null)
    setDealerCards(null)
    setDealerRevealed(false)
    setDealerHandles(null)
    setOutcome(null)
    setDealerQualified(null)
    setLastPayout(0)
    setGameId(null)
    setStatusNote('Place your encrypted Ante to receive 3 private cards')
  }, [])

  const handleDeal = useCallback(async () => {
    if (isBusy) return
    if (ante < 5) {
      toast({ kind: 'error', title: 'Minimum Ante is 5 cUSDT' })
      return
    }
    if (ante > wallet.balance) {
      toast({
        kind: 'error',
        title: 'Insufficient cUSDT balance',
        body: 'Mint & shield +1,000 cUSDT from the Cashier or lower your Ante.',
      })
      return
    }

    setPhase('sealing')
    setOutcome(null)
    setDealerQualified(null)
    setLastPayout(0)
    setDealerRevealed(false)
    setPlayerCards(null)
    setDealerCards(null)
    setActiveAnte(ante)
    setStatusNote('Encrypting cUSDT Ante (euint64) + dealing 3 private cards…')
    play('chip', 0.5)

    try {
      const encAnte = await fhevm.encrypt64(
        toChipUnits(ante),
        contractAddr,
        `3-Card Poker Ante (${ante} cUSDT)`,
        'three-card-poker',
      )
      if (!mountedRef.current) return

      let pCards: [number, number, number]
      let dCards: [number, number, number]
      let dHandles: [Hex, Hex, Hex]
      let activeId: bigint | null = null

      if (useLive) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.ConfidentialThreeCardPoker as unknown as Abi

        const tx = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'deal',
          args: [encAnte.handle, encAnte.inputProof],
        })

        const { args: dealtArgs } = await fetchReceiptAndLogs<{ gameId: bigint }>(
          wallet.publicClient,
          tx.hash,
          liveAbi,
          'ThreeCardPokerDealt',
        )
        activeId = dealtArgs?.gameId ?? null
        if (activeId === null && wallet.address) {
          activeId = (await wallet.publicClient.readContract({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'latestGameOf',
            args: [wallet.address],
          })) as bigint
        }
        if (activeId === null || activeId === 0n) {
          throw new Error('Could not parse ThreeCardPokerDealt gameId from Sepolia receipt.')
        }
        setGameId(activeId)

        setStatusNote('Decrypting your 3 private cards via EIP-712 Salon Pass…')
        const handles = (await wallet.publicClient.readContract({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'getGameHandles',
          args: [activeId],
        })) as unknown as {
          playerCardHandles: readonly [Hex, Hex, Hex]
          dealerCardHandles: readonly [Hex, Hex, Hex]
        }

        dHandles = [
          handles.dealerCardHandles[0],
          handles.dealerCardHandles[1],
          handles.dealerCardHandles[2],
        ]

        // Record dealer's strictly sealed handles (FHE.allowThis only)
        wallet.recordCiphertext({
          label: 'Dealer 3-Card Hand (SEALED)',
          category: 'three-card-poker',
          handle: dHandles[0],
          fheType: 'euint8',
          contractAddress: contractAddr,
          txHash: tx.hash,
          calldataPreview: 'FHE.allowThis(dealerCards[0..2]) — Player ACL Denied',
        })

        const [dp0, dp1, dp2] = await Promise.all([
          fhevm.userDecrypt(handles.playerCardHandles[0], contractAddr),
          fhevm.userDecrypt(handles.playerCardHandles[1], contractAddr),
          fhevm.userDecrypt(handles.playerCardHandles[2], contractAddr),
        ])
        if (!mountedRef.current) return

        pCards = [Number(dp0) % 52, Number(dp1) % 52, Number(dp2) % 52]
        dCards = [0, 1, 2] // Sealed until Play showdown
      } else {
        wallet.debitBalance(ante, '3-Card Poker Ante')
        await sleep(220)
        const six = drawSixDistinct()
        pCards = [six[0], six[1], six[2]]
        dCards = [six[3], six[4], six[5]]

        const pHandles: [Hex, Hex, Hex] = [
          makeSimHandle(`3cp-p0-${pCards[0]}`),
          makeSimHandle(`3cp-p1-${pCards[1]}`),
          makeSimHandle(`3cp-p2-${pCards[2]}`),
        ]
        dHandles = [
          makeSimHandle(`3cp-d0-${dCards[0]}`),
          makeSimHandle(`3cp-d1-${dCards[1]}`),
          makeSimHandle(`3cp-d2-${dCards[2]}`),
        ]

        wallet.recordCiphertext({
          label: 'Dealer 3-Card Hand (SEALED)',
          category: 'three-card-poker',
          handle: dHandles[0],
          fheType: 'euint8',
          contractAddress: contractAddr,
          calldataPreview: 'FHE.allowThis(dealerCards[0..2]) — Sealed Forever on Fold',
        })

        await Promise.all([
          fhevm.userDecrypt(pHandles[0], contractAddr, pokerCardToUiCode(pCards[0])),
          fhevm.userDecrypt(pHandles[1], contractAddr, pokerCardToUiCode(pCards[1])),
          fhevm.userDecrypt(pHandles[2], contractAddr, pokerCardToUiCode(pCards[2])),
        ])
        if (!mountedRef.current) return
      }

      setPlayerCards(pCards)
      setDealerCards(dCards)
      setDealerHandles(dHandles)
      setPhase('acting')
      play('fan', 0.55)

      const handInfo = evaluateThreeCardHand(pCards)
      setStatusNote(
        `Your hand: ${handInfo.label} · Match Ante (+${ante} cUSDT) to Play or Fold sealed.`,
      )
    } catch (err) {
      if (!mountedRef.current) return
      setPhase('idle')
      setStatusNote('Deal cancelled · Ready for next hand')
      toast({
        kind: 'error',
        title: 'Deal failed',
        body: err instanceof Error ? err.message : 'Transaction or FHE encryption failed.',
      })
    }
  }, [ante, contractAddr, fhevm, isBusy, useLive, wallet])

  const handleFold = useCallback(async () => {
    if (phase !== 'acting' || !playerCards) return
    setPhase('showdown')
    setStatusNote('Folding — all 6 cards remain encrypted on-chain forever…')

    try {
      let txHash: Hex = makeSimHandle('3cp-fold-tx')
      if (useLive && gameId !== null) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.ConfidentialThreeCardPoker as unknown as Abi

        const tx = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'fold',
          args: [gameId],
        })
        txHash = tx.hash
        await fetchReceiptAndLogs(wallet.publicClient, tx.hash, liveAbi, 'ThreeCardPokerFolded')
        await wallet.refreshBalanceHandle()
      } else {
        await sleep(180)
      }
      if (!mountedRef.current) return

      setOutcome(OUTCOME_FOLD)
      setDealerQualified(null)
      setLastPayout(0)
      setPhase('settled')
      play('slide', 0.45)

      setStatusNote('FOLDED · Cards never decrypted on-chain (0 KMS reveals).')
      toast({
        kind: 'info',
        title: 'Hand Folded — Cards Stay Encrypted',
        body: 'Neither your hand nor the dealer’s hand was ever decrypted.',
      })

      const nextNum = ++roundCounterRef.current
      addHistory({
        id: `3CP-${String(nextNum).padStart(3, '0')}`,
        ante: activeAnte,
        playBet: 0,
        payout: 0,
        outcome: OUTCOME_FOLD,
        playerLabel: evaluateThreeCardHand(playerCards).label,
        dealerLabel: 'SEALED FOREVER',
        dealerQualified: null,
        folded: true,
        txHash,
        proofPreview: 'NONE (Zero-Leak Fold)',
        verified: true,
      })
    } catch (err) {
      if (!mountedRef.current) return
      setPhase('acting')
      toast({
        kind: 'error',
        title: 'Fold failed',
        body: err instanceof Error ? err.message : 'Failed to fold hand.',
      })
    }
  }, [activeAnte, addHistory, contractAddr, gameId, phase, playerCards, useLive, wallet])

  const handlePlay = useCallback(async () => {
    if (phase !== 'acting' || !playerCards || !dealerCards) return
    if (activeAnte > wallet.balance) {
      toast({
        kind: 'error',
        title: 'Insufficient cUSDT to match Ante',
        body: `You need ${activeAnte} cUSDT for the Play wager, or you can Fold.`,
      })
      return
    }

    setPhase('showdown')
    setStatusNote('Matching Ante & triggering 6-card KMS showdown…')
    play('chip', 0.55)

    try {
      let txHash: Hex
      let finalPCards: [number, number, number] = playerCards
      let finalDCards: [number, number, number] = dealerCards
      let proofPreview = '0x…'

      if (useLive && gameId !== null) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.ConfidentialThreeCardPoker as unknown as Abi

        const playTx = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'play',
          args: [gameId],
        })
        txHash = playTx.hash
        await fetchReceiptAndLogs(
          wallet.publicClient,
          playTx.hash,
          liveAbi,
          'ThreeCardPokerShowdownReady',
        )

        const showdownHandles = (await wallet.publicClient.readContract({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'getShowdownHandles',
          args: [gameId],
        })) as readonly Hex[]

        setStatusNote('Awaiting Zama KMS threshold proof…')
        const dec = await pollPublicDecrypt(fhevm.publicDecrypt, showdownHandles, undefined, {
          onAttempt: (attempt, max) => {
            if (mountedRef.current) {
              setStatusNote(`Awaiting Zama KMS threshold proof… (${attempt}/${max})`)
            }
          },
        })
        if (!mountedRef.current) return

        const raw = [
          Number(dec.clearValues[showdownHandles[0]] ?? playerCards[0]) % 52,
          Number(dec.clearValues[showdownHandles[1]] ?? playerCards[1]) % 52,
          Number(dec.clearValues[showdownHandles[2]] ?? playerCards[2]) % 52,
          Number(dec.clearValues[showdownHandles[3]] ?? 0) % 52,
          Number(dec.clearValues[showdownHandles[4]] ?? 1) % 52,
          Number(dec.clearValues[showdownHandles[5]] ?? 2) % 52,
        ]
        // Mirror on-chain _resolveDistinctCards
        const used = new Set<number>()
        const distinct = raw.map((c) => {
          let v = c % 52
          while (used.has(v)) v = (v + 1) % 52
          used.add(v)
          return v
        })
        finalPCards = [distinct[0], distinct[1], distinct[2]]
        finalDCards = [distinct[3], distinct[4], distinct[5]]
        proofPreview = `${dec.decryptionProof.slice(0, 18)}…${dec.decryptionProof.slice(-8)}`

        setStatusNote('Verifying KMS proof on-chain via revealHand()…')
        const revTx = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'revealHand',
          args: [gameId, dec.abiEncodedClearValues, dec.decryptionProof],
        })
        txHash = revTx.hash
        await fetchReceiptAndLogs(wallet.publicClient, revTx.hash, liveAbi, 'ThreeCardPokerRevealed')
        await wallet.refreshBalanceHandle()
      } else {
        wallet.debitBalance(activeAnte, '3-Card Poker Play Bet')
        txHash = makeSimHandle('3cp-play-tx')
        const simHandles: Hex[] = [
          makeSimHandle('3cp-sd-p0'),
          makeSimHandle('3cp-sd-p1'),
          makeSimHandle('3cp-sd-p2'),
          dealerHandles?.[0] ?? makeSimHandle('3cp-sd-d0'),
          dealerHandles?.[1] ?? makeSimHandle('3cp-sd-d1'),
          dealerHandles?.[2] ?? makeSimHandle('3cp-sd-d2'),
        ]
        const dec = await fhevm.publicDecrypt(simHandles, [
          finalPCards[0],
          finalPCards[1],
          finalPCards[2],
          finalDCards[0],
          finalDCards[1],
          finalDCards[2],
        ])
        if (!mountedRef.current) return
        proofPreview = `${dec.decryptionProof.slice(0, 18)}…${dec.decryptionProof.slice(-8)}`
        if (!reducedMotion()) await sleep(280)
      }

      const pEval = evaluateThreeCardHand(finalPCards)
      const dEval = evaluateThreeCardHand(finalDCards)
      const dQual = dEval.score >= DEALER_QUALIFY_MIN_SCORE

      let finalOutcome: number
      let payout = 0
      if (!dQual) {
        finalOutcome = OUTCOME_DEALER_NO_QUALIFY
        payout = activeAnte * 3 // Ante pays 1:1 (2x), Play pushes (1x)
      } else if (pEval.score > dEval.score) {
        finalOutcome = OUTCOME_WIN
        payout = activeAnte * 4 // Both Ante & Play pay 1:1
      } else if (pEval.score === dEval.score) {
        finalOutcome = OUTCOME_TIE
        payout = activeAnte * 2 // Both push
      } else {
        finalOutcome = OUTCOME_LOSS
        payout = 0
      }

      if (!useLive && payout > 0) {
        wallet.creditBalance(payout, '3-Card Poker Showdown')
      }

      if (dealerHandles) {
        wallet.updateCiphertextDecryption(
          dealerHandles[0],
          `${finalDCards.map(pokerCardToUiCode).join(' ')} (${dEval.label})`,
        )
      }

      setPlayerCards(finalPCards)
      setDealerCards(finalDCards)
      setDealerRevealed(true)
      setDealerQualified(dQual)
      setOutcome(finalOutcome)
      setLastPayout(payout)
      setPhase('settled')
      play('slide', 0.6)

      if (finalOutcome === OUTCOME_WIN) {
        setStatusNote(
          `YOU WIN · ${pEval.label} beats ${dEval.label} · +${payout.toLocaleString()} cUSDT`,
        )
        celebrate(payout, feltRef.current, { label: `${pEval.label} Wins!` })
      } else if (finalOutcome === OUTCOME_DEALER_NO_QUALIFY) {
        setStatusNote(
          `DEALER NO QUALIFY (${dEval.label}) · Ante pays 1:1, Play pushes · +${payout.toLocaleString()} cUSDT`,
        )
        celebrate(payout, feltRef.current, { label: 'Dealer No Qualify' })
      } else if (finalOutcome === OUTCOME_TIE) {
        setStatusNote(`PUSH · Both hands ${pEval.label} · ${payout.toLocaleString()} cUSDT refunded`)
        toast({ kind: 'info', title: 'Push — Stake Returned', body: `Both hands tied with ${pEval.label}.` })
      } else {
        setStatusNote(`DEALER WINS · ${dEval.label} beats ${pEval.label}`)
        toast({ kind: 'error', title: 'Dealer Wins', body: `Dealer revealed ${dEval.label}.` })
      }

      const nextNum = ++roundCounterRef.current
      addHistory({
        id: `3CP-${String(nextNum).padStart(3, '0')}`,
        ante: activeAnte,
        playBet: activeAnte,
        payout,
        outcome: finalOutcome,
        playerLabel: pEval.label,
        dealerLabel: dEval.label,
        dealerQualified: dQual,
        folded: false,
        txHash,
        proofPreview,
        verified: true,
      })
    } catch (err) {
      if (!mountedRef.current) return
      setPhase('acting')
      toast({
        kind: 'error',
        title: 'Showdown failed',
        body: err instanceof Error ? err.message : 'Transaction or KMS decryption failed.',
      })
    }
  }, [
    activeAnte,
    addHistory,
    contractAddr,
    dealerCards,
    dealerHandles,
    fhevm,
    gameId,
    phase,
    playerCards,
    useLive,
    wallet,
  ])

  const shouldPlayHint = playerEval ? playerEval.score >= DEALER_QUALIFY_MIN_SCORE : false

  return (
    <TableShell
      game="three-card-poker"
      guide={THREE_CARD_GUIDE}
      onBack={onBack}
      onOpenXRay={onOpenXRay}
      badge="FHE.allowThis Dealer · Zero-Leak Fold"
      badgeLock
    >
      <section ref={feltRef} className="felt !p-4 sm:!p-5 space-y-3">
        <div className="pointer-events-none -mt-3 -mb-7 flex flex-col items-center">
          <FeltArc
            width={480}
            lines={[
              { text: 'THREE-CARD POKER', size: 22, r: 350 },
              { text: 'DEALER QUALIFIES ON QUEEN-HIGH · FOLD STAYS ENCRYPTED FOREVER', size: 11, r: 308, color: '#F5F0E6aa' },
            ]}
          />
        </div>

        <div className="grid gap-4 lg:grid-cols-12">
          {/* Left: 3-Card Felt Arena */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#D4AF37]/30 bg-[#070B0A]/90 p-4 shadow-[inset_0_0_50px_rgba(0,0,0,0.85)] lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="mono inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/50 px-2.5 py-1 text-[11px] text-[#cfe5d8cc]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    isBusy
                      ? 'animate-pulse bg-amber-400'
                      : phase === 'acting'
                        ? 'bg-sky-400'
                        : outcome === OUTCOME_WIN || outcome === OUTCOME_DEALER_NO_QUALIFY
                          ? 'bg-emerald-400'
                          : outcome === OUTCOME_FOLD
                            ? 'bg-[#D4AF37]'
                            : outcome === OUTCOME_LOSS
                              ? 'bg-rose-500'
                              : 'bg-[#D4AF37]'
                  }`}
                />
                {statusNote}
              </span>

              {/* Dealer Q-High Qualifier Badge */}
              <span
                className={`mono inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${
                  dealerQualified === true
                    ? 'border-amber-400/60 bg-amber-500/15 text-amber-200'
                    : dealerQualified === false
                      ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                      : 'border-[#D4AF37]/35 bg-[#D4AF37]/10 text-[#F2DC91]'
                }`}
              >
                {dealerQualified === true
                  ? 'DEALER QUALIFIED (Q+)'
                  : dealerQualified === false
                    ? 'DEALER NO QUALIFY · ANTE 1:1'
                    : 'QUALIFIER: QUEEN-HIGH+'}
              </span>
            </div>

            {/* Dealer Row */}
            <div className="flex flex-col items-center rounded-2xl border border-white/10 bg-black/35 p-3">
              <div className="mb-2 flex w-full items-center justify-between">
                <span className="mono text-[11px] font-semibold uppercase tracking-[0.2em] text-[#D4AF37]">
                  DEALER HAND
                </span>
                <span className="mono text-[11px] text-[var(--muted)]">
                  {dealerEval
                    ? dealerEval.label
                    : outcome === OUTCOME_FOLD
                      ? 'SEALED FOREVER (FHE.allowThis)'
                      : playerCards
                        ? 'GOLD-SEALED (euint8[3])'
                        : 'Awaiting Ante'}
                </span>
              </div>
              <div className="flex min-h-[104px] items-center justify-center gap-2.5">
                {!playerCards ? (
                  <span className="mono text-xs text-[var(--muted)]">
                    3 encrypted dealer cards deal on Ante
                  </span>
                ) : dealerRevealed && dealerCards ? (
                  dealerCards.map((c, idx) => (
                    <PlayingCard key={`d-${idx}-${c}`} code={pokerCardToUiCode(c)} width={72} />
                  ))
                ) : (
                  [0, 1, 2].map((idx) => (
                    <div key={`d-sealed-${idx}`} className="relative">
                      <CardBack width={72} />
                      <span className="mono absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded-full border border-[#F2DC91]/70 bg-[#120A07]/90 px-1.5 py-0.5 text-[8px] font-semibold text-[#F2DC91]">
                        euint8
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Player Row */}
            <div className="flex flex-col items-center rounded-2xl border border-[#D4AF37]/25 bg-emerald-950/20 p-3">
              <div className="mb-2 flex w-full items-center justify-between">
                <span className="mono text-[11px] font-semibold uppercase tracking-[0.2em] text-emerald-300">
                  YOUR PRIVATE HAND
                </span>
                {playerEval && (
                  <span className="mono inline-flex items-center gap-1 rounded-full border border-emerald-400/45 bg-emerald-950/70 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200">
                    <Sparkles className="h-3 w-3" />
                    {playerEval.label}
                  </span>
                )}
              </div>
              <div className="flex min-h-[104px] items-center justify-center gap-2.5">
                {!playerCards ? (
                  <span className="mono text-xs text-[var(--muted)]">
                    Private cards decrypt solely for your seat
                  </span>
                ) : (
                  playerCards.map((c, idx) => (
                    <PlayingCard key={`p-${idx}-${c}`} code={pokerCardToUiCode(c)} width={74} />
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Right: Controls Console */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#D4AF37]/25 bg-[#0A0F0D]/85 p-4 lg:col-span-5">
            <div className="space-y-3">
              {phase === 'acting' ? (
                <div className="space-y-2.5 rounded-xl border border-[#D4AF37]/30 bg-black/50 p-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="uppercase tracking-[0.18em] text-[var(--gold)]">
                      Decision Street
                    </span>
                    <span className="mono text-[var(--gold-hi)]">Ante: {activeAnte} cUSDT</span>
                  </div>
                  <p className="text-xs leading-relaxed text-[#cfe5d8cc]">
                    Your 3 cards decrypted privately ({playerEval?.label}).{' '}
                    {shouldPlayHint
                      ? 'Queen-high or stronger — optimal strategy favors Play.'
                      : 'Below Queen-high — folding keeps all 6 cards encrypted forever.'}
                  </p>
                  <div className="grid grid-cols-1 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void handlePlay()}
                      className="btn gold wide lg inline-flex items-center justify-center gap-2"
                    >
                      <Swords className="h-4 w-4" />
                      Play · Match Ante (+{activeAnte} cUSDT)
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleFold()}
                      className="btn ghost wide inline-flex items-center justify-center gap-2 border-amber-400/35 text-amber-200 hover:border-amber-400/70"
                    >
                      <EyeOff className="h-4 w-4" />
                      Fold (Cards Stay Encrypted Forever!)
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 uppercase tracking-[0.18em] text-[#cfe5d8aa]">
                      <Lock className="h-3.5 w-3.5 text-[var(--gold)]" />
                      Encrypted Ante (euint64)
                    </span>
                    <span className="mono text-[var(--gold-hi)]">
                      Balance: {wallet.balance.toLocaleString()} cUSDT
                    </span>
                  </div>
                  <StakePicker
                    options={STAKE_OPTIONS}
                    value={ante}
                    onChange={setAnte}
                    symbol="cUSDT"
                    disabled={isBusy}
                  />
                </div>
              )}

              {/* Hand Rank Quick Reference */}
              <div className="rounded-xl border border-white/10 bg-black/40 p-3">
                <div className="mono mb-1.5 text-[10px] uppercase tracking-[0.2em] text-[var(--gold)]">
                  3-Card Hand Hierarchy
                </div>
                <div className="grid grid-cols-2 gap-1 text-[11px] text-[#cfe5d8cc]">
                  <span>1. Straight Flush</span>
                  <span>4. Flush</span>
                  <span>2. Three of a Kind</span>
                  <span>5. Pair</span>
                  <span>3. Straight (A-3-2+)</span>
                  <span>6. High Card (Q+ Qual.)</span>
                </div>
              </div>
            </div>

            {/* Bottom Action CTA */}
            <div className="space-y-3">
              {phase === 'settled' ? (
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={resetTable}
                    className="btn ghost inline-flex items-center justify-center gap-2"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Clear Felt
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeal()}
                    className="btn gold inline-flex items-center justify-center gap-2"
                  >
                    Deal Again · {ante} cUSDT
                  </button>
                </div>
              ) : phase !== 'acting' ? (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleDeal()}
                  className="btn gold wide lg inline-flex items-center justify-center gap-2"
                >
                  <ShieldCheck className="h-4 w-4" />
                  {phase === 'sealing'
                    ? 'Encrypting Ante & Dealing…'
                    : `Seal Ante & Deal · ${ante} cUSDT`}
                </button>
              ) : null}

              {phase === 'settled' && lastPayout > 0 && (
                <div className="mono rounded-xl border border-emerald-400/40 bg-emerald-950/40 px-3 py-2 text-center text-xs font-semibold text-emerald-200">
                  Showdown Credited: +{lastPayout.toLocaleString()} cUSDT
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {history.length > 0 && (
        <section className="rounded-2xl border border-[#D4AF37]/20 bg-[#0D1210]/90 p-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-lg text-[var(--ivory)]">Verified 3-Card Poker Ledger</h3>
            <span className="mono text-xs text-[var(--muted)]">
              Dealer Q-High · Zero-Leak Fold
            </span>
          </div>
          <div>
            {history.map((r) => (
              <Verified
                key={r.id}
                id={r.id}
                ok={r.verified}
                summary={
                  r.folded
                    ? `FOLDED (${r.playerLabel}) · All 6 Cards Stayed Encrypted · -${r.ante} cUSDT`
                    : r.payout > 0
                      ? `${r.playerLabel} vs ${r.dealerLabel} · +${r.payout} cUSDT`
                      : `DEALER WINS (${r.dealerLabel} > ${r.playerLabel}) · -${r.ante + r.playBet} cUSDT`
                }
              >
                <dt>Tx Hash</dt>
                <dd className="mono">{r.txHash}</dd>
                <dt>Player Hand</dt>
                <dd className="mono">{r.playerLabel}</dd>
                <dt>Dealer Hand</dt>
                <dd className="mono">
                  {r.dealerLabel}
                  {r.dealerQualified === false ? ' (Did Not Qualify)' : ''}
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
