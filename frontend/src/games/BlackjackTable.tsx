import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  Loader2,
  Lock,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { type Abi, type Address, type Hex } from 'viem'
import {
  CardShoe,
  ChipStack,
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
import { bjValue, code, localShoe } from '@/lib/cards'
import { toChipUnits } from '@/lib/chips'
import { fetchReceiptAndLogs, pollPublicDecrypt } from '@/lib/liveReceipt'
import { celebrate, chipsFor } from '@/lib/motion'
import { play } from '@/lib/sfx'
import { toast } from '@/lib/toast'

const MAX_CARDS = 5
const NO_CARD = 255
const QUICK_STAKES = [5, 10, 25, 100, 250]

const OUTCOME_LOSS = 0
const OUTCOME_PUSH = 1
const OUTCOME_WIN = 2
const OUTCOME_BLACKJACK = 3

type Phase = 'idle' | 'encrypting' | 'confirming' | 'decrypting' | 'playing' | 'settled'
type StepStatus = 'idle' | 'active' | 'done'

interface SettledHandRecord {
  id: string
  roundNum: number
  bet: number
  payout: number
  outcome: number
  playerTotal: number
  dealerTotal: number
  holeCardCode: string
  holeCardHandle: Hex
  proofPreview: string
  txHash?: Hex
  verified: boolean
  simulated: boolean
}

const BLACKJACK_GUIDE: Guide = {
  title: '21 Noir · Confidential Blackjack',
  fair: 'All cards are drawn via FHE.randEuint16() % 52. The dealer hole card is granted FHE.allowThis ONLY—never decryptable by the player or observers—until Stand triggers KMS public decryption.',
  steps: [
    [
      'Encrypt & Deal',
      'Pick your cUSDT wager and click Deal. Your wager is sealed as an euint64 with a ZKPoK; your two cards and the dealer up-card decrypt privately via EIP-712 Salon Pass.',
    ],
    [
      'Hit or Stand',
      'Draw up to 5 cards with branchless soft-Ace (11 → 1) math. The dealer hole card remains sealed under a Gold-Foil Cipher Seal.',
    ],
    [
      'KMS Showdown',
      'Standing plays out the dealer hand homomorphically (dealer stands on all 17s), cracks open the hole card via KMS publicDecrypt, and settles: Natural 21 pays 2.5×, Win 2×, Push 1×.',
    ],
  ],
}

interface OnChainHandles {
  player: Address
  state: number
  playerCardCount: number
  betHandle: Hex
  payoutHandle: Hex
  playerCardHandles: readonly [Hex, Hex, Hex, Hex, Hex]
  dealerCardHandles: readonly [Hex, Hex, Hex, Hex, Hex]
  playerTotalHandle: Hex
  dealerTotalHandle: Hex
  playerBustHandle: Hex
  outcomeHandle: Hex
}

function outcomeLabel(outcome: number | null): { title: string; badge: string; tone: string } {
  switch (outcome) {
    case OUTCOME_BLACKJACK:
      return {
        title: 'NATURAL BLACKJACK',
        badge: '2.5× PAYOUT',
        tone: 'border-[#D4AF37] bg-[#D4AF37]/20 text-[#F2DC91]',
      }
    case OUTCOME_WIN:
      return {
        title: 'PLAYER WINS',
        badge: '2× PAYOUT',
        tone: 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200',
      }
    case OUTCOME_PUSH:
      return {
        title: 'PUSH · TIE',
        badge: '1× REFUND',
        tone: 'border-amber-300/60 bg-amber-400/15 text-amber-100',
      }
    case OUTCOME_LOSS:
      return {
        title: 'DEALER WINS',
        badge: 'HOUSE TAKES',
        tone: 'border-rose-500/60 bg-rose-950/60 text-rose-200',
      }
    default:
      return { title: '', badge: '', tone: '' }
  }
}

function evaluateBlackjackOutcome(
  playerCards: number[],
  dealerCards: number[],
): { outcome: number; payoutMultiplier: number } {
  const p = bjValue(playerCards)
  const d = bjValue(dealerCards)
  const dInit = bjValue(dealerCards.slice(0, 2))
  const pNatural = playerCards.length === 2 && p.total === 21
  const dNatural = dInit.total === 21

  if (pNatural && dNatural) return { outcome: OUTCOME_PUSH, payoutMultiplier: 1 }
  if (pNatural && !dNatural) return { outcome: OUTCOME_BLACKJACK, payoutMultiplier: 2.5 }
  if (p.total > 21) return { outcome: OUTCOME_LOSS, payoutMultiplier: 0 }
  if (dNatural && !pNatural) return { outcome: OUTCOME_LOSS, payoutMultiplier: 0 }
  if (d.total > 21 || p.total > d.total) return { outcome: OUTCOME_WIN, payoutMultiplier: 2 }
  if (p.total === d.total) return { outcome: OUTCOME_PUSH, payoutMultiplier: 1 }
  return { outcome: OUTCOME_LOSS, payoutMultiplier: 0 }
}

export const BlackjackTable: React.FC<GameTableProps> = ({
  wallet,
  fhevm,
  onBack,
  onOpenXRay,
}) => {
  const contractAddress = getGameContractAddress('blackjack')
  const useLiveChain = !wallet.isSimulationMode && !isZeroAddress(contractAddress)

  const feltRef = useRef<HTMLElement>(null)
  const shoeRef = useRef<number[]>(localShoe(6))

  const [bet, setBet] = useState<number>(25)
  const [phase, setPhase] = useState<Phase>('idle')
  const [statusText, setStatusText] = useState<string>('Place your wager to deal an encrypted hand.')

  const [gameId, setGameId] = useState<bigint | null>(null)
  const roundCounterRef = useRef<number>(0)

  const [playerCards, setPlayerCards] = useState<number[]>([])
  const [dealerCards, setDealerCards] = useState<number[]>([])
  const [holeRevealed, setHoleRevealed] = useState<boolean>(false)
  const [holeSealCracking, setHoleSealCracking] = useState<boolean>(false)
  const [holeCardHandle, setHoleCardHandle] = useState<Hex | null>(null)
  const [activeBet, setActiveBet] = useState<number>(0)

  const [outcome, setOutcome] = useState<number | null>(null)
  const [lastPayout, setLastPayout] = useState<number>(0)
  const { entries: history, addEntry: addHistory } = useVerifiedLedger<SettledHandRecord>(10)

  const drawLocalCard = useCallback((): number => {
    if (shoeRef.current.length < 24) {
      shoeRef.current = localShoe(6)
      play('shuffle', 0.4)
    }
    return shoeRef.current.pop() ?? Math.floor(Math.random() * 52)
  }, [])

  const playerHand = useMemo(() => bjValue(playerCards), [playerCards])
  const dealerVisibleHand = useMemo(() => {
    if (dealerCards.length === 0) return { total: 0, soft: false }
    if (!holeRevealed) return bjValue([dealerCards[0]])
    return bjValue(dealerCards)
  }, [dealerCards, holeRevealed])

  const isBusy = phase === 'encrypting' || phase === 'confirming' || phase === 'decrypting'
  const canDeal = (phase === 'idle' || phase === 'settled') && bet >= 5 && bet <= wallet.balance
  const canHit = phase === 'playing' && playerCards.length < MAX_CARDS && playerHand.total < 21
  const canStand = phase === 'playing'

  const stepperStates: { label: string; sub: string; state: StepStatus }[] = useMemo(() => {
    const s1: StepStatus =
      phase === 'encrypting'
        ? 'active'
        : phase === 'idle'
          ? 'idle'
          : 'done'
    const s2: StepStatus =
      phase === 'confirming'
        ? 'active'
        : phase === 'decrypting' || phase === 'playing' || phase === 'settled'
          ? 'done'
          : 'idle'
    const s3: StepStatus =
      phase === 'decrypting'
        ? 'active'
        : phase === 'playing' || phase === 'settled'
          ? 'done'
          : 'idle'

    return [
      { label: 'Encrypting Bet', sub: 'euint64 + ZKPoK', state: s1 },
      { label: 'Confirming', sub: useLiveChain ? 'Sepolia FHEVM' : 'Salon Vault', state: s2 },
      {
        label: 'KMS Decrypting',
        sub: holeRevealed ? 'Public Showdown' : 'EIP-712 User ACL',
        state: s3,
      },
    ]
  }, [phase, useLiveChain, holeRevealed])

  const resetTable = useCallback(() => {
    setPhase('idle')
    setPlayerCards([])
    setDealerCards([])
    setHoleRevealed(false)
    setHoleSealCracking(false)
    setHoleCardHandle(null)
    setOutcome(null)
    setLastPayout(0)
    setGameId(null)
    setStatusText('Place your wager to deal an encrypted hand.')
  }, [])

  const finishShowdown = useCallback(
    async (
      currentPlayerCards: number[],
      currentDealerCards: number[],
      currentBet: number,
      currentHoleHandle: Hex | null,
      currentGameId: bigint | null,
    ) => {
      setPhase('confirming')
      setStatusText('Standing — computing dealer draws homomorphically…')

      try {
        let finalDealerCards = [...currentDealerCards]
        let finalOutcome = OUTCOME_LOSS
        let finalPayout = 0
        let proofPreview = '0x…'
        let settleTxHash: Hex | undefined
        let resolvedHoleHandle = currentHoleHandle ?? makeSimHandle('dealer-hole')

        if (useLiveChain && currentGameId !== null) {
          const { GENERATED_ABIS } = await import('@/config/generatedAbis')
          const liveAbi = GENERATED_ABIS.ConfidentialBlackjack as unknown as Abi

          const standTx = await wallet.writeGameTx({
            address: contractAddress,
            abi: liveAbi,
            functionName: 'stand',
            args: [currentGameId],
          })
          settleTxHash = standTx.hash

          await fetchReceiptAndLogs(wallet.publicClient, standTx.hash, liveAbi, 'GameSettled')

          setPhase('decrypting')
          setStatusText('Awaiting Zama KMS threshold proof…')

          const handles = (await wallet.publicClient.readContract({
            address: contractAddress,
            abi: liveAbi,
            functionName: 'getShowdownHandles',
            args: [currentGameId],
          })) as readonly Hex[]

          resolvedHoleHandle = handles[0] ?? resolvedHoleHandle
          const dec = await pollPublicDecrypt(fhevm.publicDecrypt, handles, undefined, {
            onAttempt: (attempt, max) => {
              setStatusText(`Awaiting Zama KMS threshold proof… (${attempt}/${max})`)
            },
          })
          proofPreview = `${dec.decryptionProof.slice(0, 18)}…${dec.decryptionProof.slice(-8)}`

          const holeCard = Number(dec.clearValues[handles[0]] ?? currentDealerCards[1] ?? 0)
          const extra0 = Number(dec.clearValues[handles[1]] ?? NO_CARD)
          const extra1 = Number(dec.clearValues[handles[2]] ?? NO_CARD)
          const extra2 = Number(dec.clearValues[handles[3]] ?? NO_CARD)
          const outcomeVal = Number(dec.clearValues[handles[6]] ?? OUTCOME_LOSS)

          finalDealerCards = [currentDealerCards[0], holeCard]
          for (const extra of [extra0, extra1, extra2]) {
            if (extra !== NO_CARD && extra >= 0 && extra < 52) {
              finalDealerCards.push(extra)
            }
          }
          finalOutcome = outcomeVal
          finalPayout =
            finalOutcome === OUTCOME_BLACKJACK
              ? (currentBet * 5) / 2
              : finalOutcome === OUTCOME_WIN
                ? currentBet * 2
                : finalOutcome === OUTCOME_PUSH
                  ? currentBet
                  : 0

          // Submit KMS proof verification on-chain (best-effort so UI still settles cleanly)
          try {
            setStatusText('Verifying KMS showdown proof on-chain via revealShowdown()…')
            const revealTx = await wallet.writeGameTx({
              address: contractAddress,
              abi: liveAbi,
              functionName: 'revealShowdown',
              args: [currentGameId, dec.abiEncodedClearValues, dec.decryptionProof],
            })
            settleTxHash = revealTx.hash
          } catch {
            // Showdown already publicly decrypted & payout credited in stand()
          }

          await wallet.refreshBalanceHandle()
        } else {
          await sleep(260)
          setPhase('decrypting')
          setStatusText('KMS publicDecrypt — cracking Gold-Foil Cipher Seal…')

          // Unroll up to 3 conditional dealer draws (dealer hits while total < 17)
          while (bjValue(finalDealerCards).total < 17 && finalDealerCards.length < MAX_CARDS) {
            finalDealerCards.push(drawLocalCard())
          }

          const evalRes = evaluateBlackjackOutcome(currentPlayerCards, finalDealerCards)
          finalOutcome = evalRes.outcome
          finalPayout = Number((currentBet * evalRes.payoutMultiplier).toFixed(2))

          const extra0 = finalDealerCards[2] ?? NO_CARD
          const extra1 = finalDealerCards[3] ?? NO_CARD
          const extra2 = finalDealerCards[4] ?? NO_CARD
          const dTotal = bjValue(finalDealerCards).total
          const pTotal = bjValue(currentPlayerCards).total

          const showdownHandles: Hex[] = [
            resolvedHoleHandle,
            makeSimHandle('d-extra-0'),
            makeSimHandle('d-extra-1'),
            makeSimHandle('d-extra-2'),
            makeSimHandle('d-total'),
            makeSimHandle('p-total'),
            makeSimHandle('outcome'),
          ]

          const dec = await fhevm.publicDecrypt(showdownHandles, [
            finalDealerCards[1],
            extra0,
            extra1,
            extra2,
            dTotal,
            pTotal,
            finalOutcome,
          ])
          proofPreview = `${dec.decryptionProof.slice(0, 18)}…${dec.decryptionProof.slice(-8)}`
          await sleep(240)

          if (finalPayout > 0) {
            wallet.creditBalance(finalPayout, `Blackjack ${outcomeLabel(finalOutcome).title}`)
          }
        }

        // Crack the gold-foil cipher seal & flip the hole card
        setHoleSealCracking(true)
        setDealerCards(finalDealerCards)
        play('slide', 0.65)
        setTimeout(() => {
          setHoleRevealed(true)
          setHoleSealCracking(false)
        }, 180)

        const holeCode = code(finalDealerCards[1])
        wallet.updateCiphertextDecryption(
          resolvedHoleHandle,
          `${holeCode} (KMS Showdown Revealed)`,
        )

        setOutcome(finalOutcome)
        setLastPayout(finalPayout)
        setPhase('settled')

        const pFinal = bjValue(currentPlayerCards).total
        const dFinal = bjValue(finalDealerCards).total
        const meta = outcomeLabel(finalOutcome)
        setStatusText(
          `${meta.title} · You ${pFinal} vs Dealer ${dFinal}${finalPayout > 0 ? ` · +${finalPayout} cUSDT` : ''}`,
        )

        if (finalOutcome === OUTCOME_BLACKJACK || finalOutcome === OUTCOME_WIN) {
          celebrate(finalPayout, feltRef.current, {
            label: finalOutcome === OUTCOME_BLACKJACK ? 'Blackjack 3:2!' : 'You Win',
            symbol: 'cUSDT',
          })
        } else if (finalOutcome === OUTCOME_PUSH) {
          play('chip', 0.45)
          toast({
            kind: 'info',
            title: 'Push — Stake Returned',
            body: `Both hands finished at ${pFinal}. ${currentBet} cUSDT refunded.`,
          })
        } else {
          toast({
            kind: 'error',
            title: pFinal > 21 ? 'Busted' : 'Dealer Wins',
            body: `Dealer revealed ${holeCode} for ${dFinal}.`,
          })
        }

        const nextNum = ++roundCounterRef.current
        const entry: SettledHandRecord = {
          id: `BJ-${String(nextNum).padStart(3, '0')}`,
          roundNum: nextNum,
          bet: currentBet,
          payout: finalPayout,
          outcome: finalOutcome,
          playerTotal: pFinal,
          dealerTotal: dFinal,
          holeCardCode: holeCode,
          holeCardHandle: resolvedHoleHandle,
          proofPreview,
          txHash: settleTxHash,
          verified: true,
          simulated: !useLiveChain,
        }
        addHistory(entry)
      } catch (err) {
        setPhase('playing')
        const message = err instanceof Error ? err.message : 'Showdown failed'
        setStatusText(message)
        toast({ kind: 'error', title: 'Showdown Error', body: message })
      }
    },
    [addHistory, contractAddress, drawLocalCard, fhevm, useLiveChain, wallet],
  )

  const handleDeal = useCallback(async () => {
    if (bet < 5) {
      toast({ kind: 'error', title: 'Minimum wager is 5 cUSDT' })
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

    setOutcome(null)
    setLastPayout(0)
    setHoleRevealed(false)
    setHoleSealCracking(false)
    setPlayerCards([])
    setDealerCards([])
    setActiveBet(bet)

    try {
      setPhase('encrypting')
      setStatusText('Encrypting cUSDT wager as euint64 with ZKPoK…')
      play('chip', 0.5)

      const encBet = await fhevm.encrypt64(
        toChipUnits(bet),
        contractAddress,
        'Blackjack Wager (euint64)',
        'blackjack',
      )

      setPhase('confirming')
      setStatusText(
        useLiveChain
          ? 'Submitting deal() to ConfidentialBlackjack on-chain…'
          : 'Dealing encrypted cards from FHE shoe…',
      )

      let p0 = 0
      let p1 = 0
      let dUp = 0
      let dHole = 0
      let dealtHoleHandle: Hex
      let activeGameId: bigint | null = null

      if (useLiveChain) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.ConfidentialBlackjack as unknown as Abi

        const tx = await wallet.writeGameTx({
          address: contractAddress,
          abi: liveAbi,
          functionName: 'deal',
          args: [encBet.handle, encBet.inputProof],
        })

        const { args: dealtArgs } = await fetchReceiptAndLogs<{ gameId: bigint }>(
          wallet.publicClient,
          tx.hash,
          liveAbi,
          'GameDealt',
        )
        activeGameId = dealtArgs?.gameId ?? null
        if (activeGameId === null) {
          throw new Error('Could not parse GameDealt gameId from Sepolia receipt.')
        }

        setGameId(activeGameId)

        setPhase('decrypting')
        setStatusText('Decrypting your private cards via EIP-712 Salon Pass…')

        const handles = (await wallet.publicClient.readContract({
          address: contractAddress,
          abi: liveAbi,
          functionName: 'getGameHandles',
          args: [activeGameId],
        })) as unknown as OnChainHandles

        dealtHoleHandle = handles.dealerCardHandles[1]
        wallet.recordCiphertext({
          label: 'Dealer Hole Card (SEALED)',
          category: 'blackjack',
          handle: dealtHoleHandle,
          fheType: 'euint8',
          contractAddress,
          txHash: tx.hash,
          calldataPreview: 'FHE.allowThis(dHoleCard) — Player ACL Denied',
        })

        const [decP0, decP1, decDUp] = await Promise.all([
          fhevm.userDecrypt(handles.playerCardHandles[0], contractAddress),
          fhevm.userDecrypt(handles.playerCardHandles[1], contractAddress),
          fhevm.userDecrypt(handles.dealerCardHandles[0], contractAddress),
        ])

        p0 = Number(decP0)
        p1 = Number(decP1)
        dUp = Number(decDUp)
        dHole = 0 // Hidden until stand() KMS reveal

        wallet.recordCiphertext({
          label: 'Player Card #1',
          category: 'blackjack',
          handle: handles.playerCardHandles[0],
          fheType: 'euint8',
          decryptedValue: code(p0),
          contractAddress,
          txHash: tx.hash,
        })
        wallet.recordCiphertext({
          label: 'Player Card #2',
          category: 'blackjack',
          handle: handles.playerCardHandles[1],
          fheType: 'euint8',
          decryptedValue: code(p1),
          contractAddress,
          txHash: tx.hash,
        })
        wallet.recordCiphertext({
          label: 'Dealer Up-Card',
          category: 'blackjack',
          handle: handles.dealerCardHandles[0],
          fheType: 'euint8',
          decryptedValue: code(dUp),
          contractAddress,
          txHash: tx.hash,
        })
      } else {
        wallet.debitBalance(bet, 'Blackjack Wager')
        await sleep(220)

        p0 = drawLocalCard()
        p1 = drawLocalCard()
        dUp = drawLocalCard()
        dHole = drawLocalCard()

        const p0Handle = makeSimHandle(`p0-${p0}`)
        const p1Handle = makeSimHandle(`p1-${p1}`)
        const dUpHandle = makeSimHandle(`dUp-${dUp}`)
        dealtHoleHandle = makeSimHandle(`dHole-${dHole}`)

        setPhase('decrypting')
        setStatusText('Decrypting your private cards via EIP-712 Salon Pass…')

        wallet.recordCiphertext({
          label: 'Dealer Hole Card (SEALED)',
          category: 'blackjack',
          handle: dealtHoleHandle,
          fheType: 'euint8',
          contractAddress,
          calldataPreview: 'FHE.allowThis(dHoleCard) — Sealed until Stand',
        })
        wallet.recordCiphertext({
          label: 'Player Card #1',
          category: 'blackjack',
          handle: p0Handle,
          fheType: 'euint8',
          contractAddress,
        })
        wallet.recordCiphertext({
          label: 'Player Card #2',
          category: 'blackjack',
          handle: p1Handle,
          fheType: 'euint8',
          contractAddress,
        })
        wallet.recordCiphertext({
          label: 'Dealer Up-Card',
          category: 'blackjack',
          handle: dUpHandle,
          fheType: 'euint8',
          contractAddress,
        })

        await Promise.all([
          fhevm.userDecrypt(p0Handle, contractAddress, code(p0)),
          fhevm.userDecrypt(p1Handle, contractAddress, code(p1)),
          fhevm.userDecrypt(dUpHandle, contractAddress, code(dUp)),
        ])
        await sleep(200)
      }

      setHoleCardHandle(dealtHoleHandle)
      const nextPlayer = [p0, p1]
      const nextDealer = [dUp, dHole]
      setPlayerCards(nextPlayer)
      setDealerCards(nextDealer)
      play('card', 0.55)
      setTimeout(() => play('card', 0.45), 140)

      const dealtTotal = bjValue(nextPlayer).total
      if (dealtTotal === 21) {
        setPhase('playing')
        setStatusText('Natural 21! Standing automatically to crack the dealer hole card…')
        setTimeout(() => {
          void finishShowdown(nextPlayer, nextDealer, bet, dealtHoleHandle, activeGameId)
        }, 450)
      } else {
        setPhase('playing')
        setStatusText('Your turn — Hit for another encrypted card or Stand for KMS showdown.')
      }
    } catch (err) {
      setPhase('idle')
      const message = err instanceof Error ? err.message : 'Deal failed'
      setStatusText(message)
      toast({ kind: 'error', title: 'Deal Failed', body: message })
    }
  }, [bet, contractAddress, drawLocalCard, fhevm, finishShowdown, useLiveChain, wallet])

  const handleHit = useCallback(async () => {
    if (!canHit) return

    try {
      setPhase('confirming')
      setStatusText('Drawing encrypted card from FHE shoe…')

      let newCard = 0
      if (useLiveChain && gameId !== null) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.ConfidentialBlackjack as unknown as Abi

        const tx = await wallet.writeGameTx({
          address: contractAddress,
          abi: liveAbi,
          functionName: 'hit',
          args: [gameId],
        })
        const { args: hitArgs } = await fetchReceiptAndLogs<{
          cardCount: number
          newCard: Hex
        }>(wallet.publicClient, tx.hash, liveAbi, 'PlayerHit')

        setPhase('decrypting')
        setStatusText('Decrypting drawn card via EIP-712 Salon Pass…')

        let cardHandle = hitArgs?.newCard ?? null
        let slot = hitArgs?.cardCount ? Math.max(0, Number(hitArgs.cardCount) - 1) : playerCards.length
        if (!cardHandle) {
          const handles = (await wallet.publicClient.readContract({
            address: contractAddress,
            abi: liveAbi,
            functionName: 'getGameHandles',
            args: [gameId],
          })) as unknown as OnChainHandles
          slot = Math.max(0, handles.playerCardCount - 1)
          cardHandle = handles.playerCardHandles[slot]
        }
        const decCard = await fhevm.userDecrypt(cardHandle, contractAddress)
        newCard = Number(decCard)

        wallet.recordCiphertext({
          label: `Player Hit Card #${slot + 1}`,
          category: 'blackjack',
          handle: cardHandle,
          fheType: 'euint8',
          decryptedValue: code(newCard),
          contractAddress,
          txHash: tx.hash,
        })
      } else {
        await sleep(200)
        newCard = drawLocalCard()
        const hitHandle = makeSimHandle(`hit-${playerCards.length}-${newCard}`)
        setPhase('decrypting')
        setStatusText('Decrypting drawn card via EIP-712 Salon Pass…')
        wallet.recordCiphertext({
          label: `Player Hit Card #${playerCards.length + 1}`,
          category: 'blackjack',
          handle: hitHandle,
          fheType: 'euint8',
          contractAddress,
        })
        await fhevm.userDecrypt(hitHandle, contractAddress, code(newCard))
        await sleep(160)
      }

      const updatedPlayer = [...playerCards, newCard]
      setPlayerCards(updatedPlayer)
      play('card', 0.6)

      const nextVal = bjValue(updatedPlayer)
      if (nextVal.total >= 21 || updatedPlayer.length >= MAX_CARDS) {
        setPhase('playing')
        setStatusText(
          nextVal.total > 21
            ? `Bust at ${nextVal.total} — revealing dealer hole card…`
            : `Reached ${nextVal.total} — standing for KMS showdown…`,
        )
        setTimeout(() => {
          void finishShowdown(updatedPlayer, dealerCards, activeBet, holeCardHandle, gameId)
        }, 420)
      } else {
        setPhase('playing')
        setStatusText(
          `Drew ${code(newCard)} · Hand total: ${nextVal.soft ? 'Soft ' : ''}${nextVal.total}`,
        )
      }
    } catch (err) {
      setPhase('playing')
      const message = err instanceof Error ? err.message : 'Hit failed'
      setStatusText(message)
      toast({ kind: 'error', title: 'Hit Failed', body: message })
    }
  }, [
    activeBet,
    canHit,
    contractAddress,
    dealerCards,
    drawLocalCard,
    fhevm,
    finishShowdown,
    gameId,
    holeCardHandle,
    playerCards,
    useLiveChain,
    wallet,
  ])

  const handleStand = useCallback(() => {
    if (!canStand) return
    void finishShowdown(playerCards, dealerCards, activeBet, holeCardHandle, gameId)
  }, [activeBet, canStand, dealerCards, finishShowdown, gameId, holeCardHandle, playerCards])

  // Keep bet clamped if balance drops below current stake while idle
  useEffect(() => {
    if ((phase === 'idle' || phase === 'settled') && wallet.balance > 0 && bet > wallet.balance) {
      setBet(Math.max(5, Math.min(bet, Math.floor(wallet.balance))))
    }
  }, [bet, phase, wallet.balance])

  const outcomeBanner = outcomeLabel(outcome)

  return (
    <TableShell
      game="blackjack"
      eyebrow="HTTPZ Casino · Flagship Table"
      title="21 Noir Blackjack"
      guide={BLACKJACK_GUIDE}
      spacing="space-y-3"
      onBack={onBack}
      onOpenXRay={onOpenXRay}
      badge={useLiveChain ? 'Live FHEVM · Sepolia' : 'Zero-Friction Simulation'}
    >

      {/* Live FHE Phase Stepper */}
      <div className="grid grid-cols-1 gap-2 rounded-2xl border border-[#D4AF37]/25 bg-[#111614]/90 p-2 sm:grid-cols-3">
        {stepperStates.map((step, idx) => (
          <div
            key={step.label}
            className={`flex items-center gap-2.5 rounded-xl border px-3 py-1.5 transition-all ${
              step.state === 'active'
                ? 'border-[#D4AF37] bg-[#D4AF37]/12 shadow-[0_0_24px_-10px_#D4AF37]'
                : step.state === 'done'
                  ? 'border-emerald-500/35 bg-emerald-950/30'
                  : 'border-white/8 bg-black/25 opacity-65'
            }`}
          >
            <div
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${
                step.state === 'active'
                  ? 'border-[#D4AF37] bg-[#D4AF37]/20 text-[var(--gold-hi)]'
                  : step.state === 'done'
                    ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-300'
                    : 'border-white/15 text-[var(--muted)]'
              }`}
            >
              {step.state === 'active' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : step.state === 'done' ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                idx + 1
              )}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold tracking-wide text-[var(--ivory)]">
                {step.label}
              </div>
              <div className="mono truncate text-[10px] text-[var(--muted)]">{step.sub}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Main Emerald Felt Table */}
      <section ref={feltRef} className="felt relative overflow-hidden !px-4 !py-3">
        {/* Top-right Card Shoe */}
        <div className="pointer-events-none absolute right-4 top-3 hidden md:block">
          <CardShoe width={104} brand="ZAMA FHE" />
        </div>

        <div className="flex flex-col items-center gap-3">
          <FeltArc
            width={520}
            lines={[
              { text: 'BLACKJACK PAYS 3 TO 2', size: 18, r: 300 },
              {
                text: 'DEALER STANDS ON ALL 17 · HOLE CARD SEALED BY FHE',
                size: 10.5,
                r: 268,
                color: '#F5F0E6aa',
              },
            ]}
          />

          {/* Dealer Hand Zone */}
          <div className="flex w-full max-w-2xl flex-col items-center gap-1.5">
            <div className="flex items-center gap-2">
              <span className="eyebrow !mb-0 !text-[11px]">Dealer</span>
              {dealerCards.length > 0 && (
                <span className="mono rounded-full border border-[#D4AF37]/40 bg-black/45 px-2.5 py-0.5 text-xs text-[var(--gold-hi)]">
                  {holeRevealed
                    ? `${dealerVisibleHand.soft ? 'Soft ' : ''}${dealerVisibleHand.total}${dealerVisibleHand.total > 21 ? ' · BUST' : ''}`
                    : `${dealerVisibleHand.total} + ?`}
                </span>
              )}
              {dealerCards.length > 1 && !holeRevealed && (
                <span className="mono inline-flex items-center gap-1 rounded-full border border-[#D4AF37]/50 bg-[#D4AF37]/15 px-2.5 py-0.5 text-[11px] text-[#F2DC91]">
                  <Lock className="h-3 w-3" />
                  Hole Card Encrypted
                </span>
              )}
            </div>

            <div className="flex min-h-[120px] flex-wrap items-center justify-center gap-2.5">
              {dealerCards.length === 0 ? (
                <div className="flex items-center gap-2.5 opacity-45">
                  <div className="h-[118px] w-[84px] rounded-xl border border-dashed border-[#D4AF37]/40 bg-black/20" />
                  <div className="h-[118px] w-[84px] rounded-xl border border-dashed border-[#D4AF37]/40 bg-black/20" />
                </div>
              ) : (
                dealerCards.map((cardIdx, idx) => {
                  const isHole = idx === 1
                  const faceUp = !isHole || holeRevealed
                  return (
                    <div key={`dealer-${idx}-${cardIdx}`} className="relative">
                      <PlayingCard
                        code={code(cardIdx)}
                        faceUp={faceUp}
                        width={84}
                        className="transition-transform duration-300"
                      />
                      {isHole && !holeRevealed && (
                        <div
                          className={`pointer-events-none absolute inset-x-1 bottom-2 flex flex-col items-center gap-0.5 rounded-lg border border-[#F2DC91] bg-gradient-to-b from-[#3b2c0c]/95 via-[#1c1406]/95 to-[#0e0a03]/95 px-1.5 py-1 text-center shadow-[0_0_24px_rgba(212,175,55,0.55)] transition-all duration-300 ${
                            holeSealCracking ? 'scale-110 opacity-0' : 'opacity-100'
                          }`}
                        >
                          <div className="flex items-center gap-1 text-[9px] font-bold tracking-widest text-[#F2DC91]">
                            <Lock className="h-2.5 w-2.5 text-[#D4AF37]" />
                            SEALED
                          </div>
                          <span className="mono text-[8px] tracking-wider text-[#D4AF37]/90">
                            euint8 · FHE
                          </span>
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </div>

          {/* Center Pot & Outcome Ribbon */}
          <div className="flex min-h-[44px] flex-wrap items-center justify-center gap-3">
            {activeBet > 0 && phase !== 'idle' && (
              <div className="flex items-center gap-2.5 rounded-2xl border border-[#D4AF37]/35 bg-black/40 px-3.5 py-1.5 backdrop-blur-sm">
                <ChipStack values={chipsFor(activeBet, 4)} size={30} />
                <div>
                  <div className="text-[10px] uppercase tracking-[0.2em] text-[var(--muted)]">
                    Encrypted Wager
                  </div>
                  <div className="mono text-sm font-semibold text-[var(--gold-hi)]">
                    {activeBet.toLocaleString()} cUSDT
                  </div>
                </div>
              </div>
            )}

            {phase === 'settled' && outcome !== null && (
              <div
                className={`flex items-center gap-2.5 rounded-2xl border px-4 py-1.5 shadow-lg ${outcomeBanner.tone}`}
              >
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <div>
                  <div className="font-serif text-base font-semibold leading-tight tracking-wide">
                    {outcomeBanner.title}
                  </div>
                  <div className="mono text-xs opacity-90">
                    {outcomeBanner.badge}
                    {lastPayout > 0 ? ` · +${lastPayout} cUSDT` : ''}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Player Hand Zone */}
          <div className="flex w-full max-w-2xl flex-col items-center gap-1.5">
            <div className="flex min-h-[120px] flex-wrap items-center justify-center gap-2.5">
              {playerCards.length === 0 ? (
                <div className="flex items-center gap-2.5 opacity-45">
                  <div className="h-[118px] w-[84px] rounded-xl border border-dashed border-[#D4AF37]/40 bg-black/20" />
                  <div className="h-[118px] w-[84px] rounded-xl border border-dashed border-[#D4AF37]/40 bg-black/20" />
                </div>
              ) : (
                playerCards.map((cardIdx, idx) => (
                  <PlayingCard
                    key={`player-${idx}-${cardIdx}`}
                    code={code(cardIdx)}
                    faceUp
                    width={84}
                  />
                ))
              )}
            </div>

            <div className="flex items-center gap-2">
              <span className="eyebrow !mb-0 !text-[11px]">Your Hand</span>
              {playerCards.length > 0 && (
                <span
                  className={`mono rounded-full border px-3 py-0.5 text-xs font-semibold ${
                    playerHand.total > 21
                      ? 'border-rose-400/60 bg-rose-950/70 text-rose-200'
                      : playerHand.total === 21
                        ? 'border-[#D4AF37] bg-[#D4AF37]/25 text-[#F2DC91]'
                        : 'border-emerald-400/45 bg-black/45 text-emerald-200'
                  }`}
                >
                  {playerHand.soft && playerHand.total < 21 ? 'Soft ' : ''}
                  {playerHand.total}
                  {playerHand.total > 21
                    ? ' · BUST'
                    : playerHand.total === 21 && playerCards.length === 2
                      ? ' · BLACKJACK'
                      : ''}
                </span>
              )}
            </div>
          </div>

          {/* Live Status Line */}
          <div className="flex flex-wrap items-center justify-center gap-2 rounded-full border border-white/10 bg-black/40 px-3.5 py-1 text-xs text-[#cfe5d8]">
            {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--gold)]" />}
            <span>{statusText}</span>
          </div>
        </div>
      </section>

      {/* Action & Wager Control Dock */}
      <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#111614]/95 p-3.5 shadow-xl">
        {phase === 'playing' || isBusy ? (
          <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
            <div className="space-y-0.5 text-center sm:text-left">
              <div className="text-[11px] uppercase tracking-[0.2em] text-[var(--muted)]">
                Active Hand Controls
              </div>
              <div className="mono text-sm text-[var(--ivory)]">
                Wager: <span className="text-[var(--gold-hi)]">{activeBet} cUSDT</span> · Cards:{' '}
                {playerCards.length}/{MAX_CARDS}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleHit()}
                disabled={!canHit || isBusy}
                className="btn gold lg min-w-[130px]"
              >
                {isBusy ? 'Working…' : 'Hit'}
              </button>
              <button
                type="button"
                onClick={handleStand}
                disabled={!canStand || isBusy}
                className="btn ghost lg min-w-[150px] !border-[#D4AF37]/60 !text-[var(--gold-hi)]"
              >
                Stand &amp; Reveal
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 items-center gap-3 lg:grid-cols-[1fr_auto]">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <StakePicker
                options={QUICK_STAKES}
                value={bet}
                onChange={setBet}
                disabled={isBusy}
                symbol="cUSDT"
              />

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setBet((b) => Math.max(5, Math.floor(b / 2)))}
                  className="btn ghost sm mono"
                >
                  ½
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setBet((b) => Math.min(500, Math.max(5, Math.min(wallet.balance, b * 2))))
                  }
                  className="btn ghost sm mono"
                >
                  2×
                </button>
                <button
                  type="button"
                  onClick={() => setBet(25)}
                  className="btn ghost sm inline-flex items-center gap-1"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 sm:flex-nowrap">
              <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/35 px-3.5 py-2">
                <span className="text-[11px] uppercase tracking-[0.18em] text-[var(--muted)]">
                  Wager
                </span>
                <span className="mono text-base font-semibold text-[var(--gold-hi)]">
                  {bet.toLocaleString()} cUSDT
                </span>
              </div>

              <button
                type="button"
                onClick={() => void handleDeal()}
                disabled={!canDeal || isBusy}
                className="btn gold lg inline-flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <Sparkles className="h-4 w-4" />
                {phase === 'settled' ? 'New Hand' : 'Deal Encrypted Hand'}
              </button>

              {phase === 'settled' && (
                <button type="button" onClick={resetTable} className="btn ghost sm">
                  Clear
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Settled Hands · KMS Verification Ledger */}
      {history.length > 0 && (
        <section className="rounded-2xl border border-[#D4AF37]/20 bg-[#111614]/85 p-3.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div>
              <p className="eyebrow !mb-0 !text-[10px]">KMS Public Decryption Ledger</p>
              <h2 className="text-lg text-[var(--ivory)]">Verified Showdowns</h2>
            </div>
            <button type="button" onClick={onOpenXRay} className="btn ghost sm">
              Inspect All Handles
            </button>
          </div>

          <div>
            {history.map((r) => (
              <Verified
                key={r.id}
                id={r.id}
                ok={r.verified}
                summary={`${outcomeLabel(r.outcome).title} · You ${r.playerTotal} vs Dealer ${r.dealerTotal} (Hole: ${r.holeCardCode}) · ${r.payout > 0 ? `+${r.payout}` : `-${r.bet}`} cUSDT`}
              >
                <dt>Hole Handle</dt>
                <dd className="mono">{r.holeCardHandle}</dd>
                <dt>Hole Card</dt>
                <dd className="mono">{r.holeCardCode} (Unlocked on Stand)</dd>
                <dt>KMS Proof</dt>
                <dd className="mono">{r.proofPreview}</dd>
                <dt>Mode</dt>
                <dd>{r.simulated ? 'Simulation FHEVM' : 'Sepolia On-Chain FHEVM'}</dd>
              </Verified>
            ))}
          </div>
        </section>
      )}
    </TableShell>
  )
}
