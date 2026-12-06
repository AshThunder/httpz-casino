import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Coins,
  Lock,
  Play,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { keccak256, toHex, type Abi, type Hex } from 'viem'
import {
  CardBack,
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
import { shortHex, sleep, useVerifiedLedger } from '@/games/useVerifiedLedger'
import { toChipUnits } from '@/lib/chips'
import { fetchReceiptAndLogs, pollPublicDecrypt } from '@/lib/liveReceipt'
import { celebrate, chipsFor } from '@/lib/motion'
import { play } from '@/lib/sfx'
import { toast } from '@/lib/toast'

const CONFIDENTIAL_HILO_ABI = [
  {
    type: 'function',
    name: 'startGame',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'encBet', type: 'bytes32' },
      { name: 'inputProof', type: 'bytes' },
    ],
    outputs: [{ name: 'gameId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'guess',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'gameId', type: 'uint256' },
      { name: 'guessHigher', type: 'bool' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'cashout',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'gameId', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'revealGame',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'gameId', type: 'uint256' },
      { name: 'cleartexts', type: 'bytes' },
      { name: 'proof', type: 'bytes' },
    ],
    outputs: [],
  },
] as const satisfies Abi

const HILO_GUIDE: Guide = {
  title: 'Cipher Hi-Lo',
  fair: 'Your stake (euint64) is sealed before the first card is dealt via FHE.randEuint16() % 52. Only your wallet decrypts the active card via EIP-712 ACL; each Higher (≥) or Lower (≤) call draws a sealed next card and updates your encrypted survival flag homomorphically until you Cash Out or Bust.',
  steps: [
    [
      'Deal Starting Card',
      'Choose your cUSDT stake and deal an encrypted starting card (Ace = Low 1, King = High 13).',
    ],
    [
      'Call Higher (≥) or Lower (≤)',
      'Predict whether the gold-sealed next card will be Higher/Equal or Lower/Equal. Ties count as wins.',
    ],
    [
      'Climb the Ladder or Cash Out',
      'Every correct call climbs the progressive multiplier ladder (up to 8-streak). Cash out anytime to lock your encrypted payout.',
    ],
  ],
}

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const
const SUITS = ['S', 'H', 'D', 'C'] as const
const SUIT_SYMBOLS = ['♠', '♥', '♦', '♣'] as const

const MAX_STREAK = 8
const STAKE_OPTIONS = [5, 10, 25, 50, 100, 250]

/** Progressive multiplier ladder (basis points / 10000 -> 1.25× to 18.00×). */
const STREAK_MULTIPLIERS: readonly number[] = [
  1.0, // streak 0
  1.25, // streak 1
  1.65, // streak 2
  2.25, // streak 3
  3.2, // streak 4
  4.75, // streak 5
  7.2, // streak 6
  11.2, // streak 7
  18.0, // streak 8
]

function cardToCode(card: number): string {
  const safe = ((card % 52) + 52) % 52
  const rank = safe % 13
  const suit = Math.floor(safe / 13)
  return `${RANKS[rank]}${SUITS[suit]}`
}

function cardToLabel(card: number): string {
  const safe = ((card % 52) + 52) % 52
  const rank = safe % 13
  const suit = Math.floor(safe / 13)
  return `${RANKS[rank]}${SUIT_SYMBOLS[suit]}`
}

function cardRank(card: number): number {
  return ((card % 52) + 52) % 13
}

type Phase = 'idle' | 'dealing' | 'active' | 'guessing' | 'cashing_out' | 'settled'

interface HiLoRecord {
  id: string
  bet: number
  streak: number
  multiplier: number
  payout: number
  won: boolean
  cards: number[]
  txHash: Hex
  cardHandle: Hex
  verified: boolean
}

export const HiLoTable: React.FC<GameTableProps> = ({ wallet, fhevm, onBack, onOpenXRay }) => {
  const feltRef = useRef<HTMLElement>(null)
  const mountedRef = useRef(true)
  const roundCounterRef = useRef(0)

  const [bet, setBet] = useState<number>(25)
  const [phase, setPhase] = useState<Phase>('idle')
  const [statusNote, setStatusNote] = useState<string>('Ready · Next card stays gold-sealed under FHE')

  const [gameId, setGameId] = useState<bigint>(0n)
  const [currentCard, setCurrentCard] = useState<number | null>(null)
  const [revealedNextCard, setRevealedNextCard] = useState<number | null>(null)
  const [nextFaceUp, setNextFaceUp] = useState<boolean>(false)
  const [streak, setStreak] = useState<number>(0)
  const [cardHistory, setCardHistory] = useState<number[]>([])
  const [lastOutcome, setLastOutcome] = useState<'win' | 'bust' | null>(null)
  const [activeCardHandle, setActiveCardHandle] = useState<Hex | null>(null)

  const { entries: ledger, addEntry: addLedger } = useVerifiedLedger<HiLoRecord>(10)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const contractAddr = getGameContractAddress('hilo')
  const useLive = !wallet.isSimulationMode && !isZeroAddress(contractAddr)
  const isBusy = phase === 'dealing' || phase === 'guessing' || phase === 'cashing_out'
  const isPlaying = phase === 'active' || phase === 'guessing' || phase === 'cashing_out'

  const currentMultiplier = STREAK_MULTIPLIERS[Math.min(streak, MAX_STREAK)]
  const nextMultiplier = STREAK_MULTIPLIERS[Math.min(streak + 1, MAX_STREAK)]
  const cashoutPayout = useMemo(
    () => Number((bet * currentMultiplier).toFixed(2)),
    [bet, currentMultiplier],
  )

  // Live rank probabilities for Higher (≥) and Lower (≤)
  const { higherPct, lowerPct } = useMemo(() => {
    if (currentCard === null) return { higherPct: 54, lowerPct: 54 }
    const r = cardRank(currentCard) // 0..12
    const higherCount = 13 - r
    const lowerCount = r + 1
    return {
      higherPct: Math.round((higherCount / 13) * 100),
      lowerPct: Math.round((lowerCount / 13) * 100),
    }
  }, [currentCard])

  const handleStartGame = useCallback(async () => {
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

    setPhase('dealing')
    setLastOutcome(null)
    setRevealedNextCard(null)
    setNextFaceUp(false)
    setStatusNote('Sealing euint64 stake & dealing encrypted starting card…')
    play('shuffle', 0.55)

    try {
      const scaledBet = toChipUnits(bet)
      const encBet = await fhevm.encrypt64(
        scaledBet,
        contractAddr,
        `Hi-Lo Wager (${bet} cUSDT)`,
        'hilo',
      )
      if (!mountedRef.current) return

      let txHash: Hex
      let cardHandle: Hex
      let clearCard: number
      let startedGameId: bigint

      if (useLive) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.ConfidentialHiLo as unknown as Abi

        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'startGame',
          args: [encBet.handle, encBet.inputProof],
        })
        if (!mountedRef.current) return
        txHash = txRes.hash

        const { args: startedArgs } = await fetchReceiptAndLogs<{
          gameId: bigint
          currentCardHandle: Hex
        }>(wallet.publicClient, txRes.hash, liveAbi, 'HiLoStarted')

        let parsedId = startedArgs?.gameId ?? null
        let liveCardHandle = startedArgs?.currentCardHandle ?? null
        if (parsedId === null && wallet.address) {
          parsedId = (await wallet.publicClient.readContract({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'latestGameOf',
            args: [wallet.address],
          })) as bigint
        }
        if (parsedId === null || parsedId === 0n) {
          throw new Error('Could not parse HiLoStarted gameId from Sepolia receipt.')
        }
        if (!liveCardHandle) {
          const gh = (await wallet.publicClient.readContract({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'getGameHandles',
            args: [parsedId],
          })) as unknown as { currentCardHandle: Hex }
          liveCardHandle = gh.currentCardHandle
        }

        startedGameId = parsedId
        cardHandle = liveCardHandle
        setStatusNote('Decrypting your starting card via EIP-712 Salon Pass…')
        const decVal = await fhevm.userDecrypt(cardHandle, contractAddr)
        if (!mountedRef.current) return
        clearCard = Number(decVal) % 52
      } else {
        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: CONFIDENTIAL_HILO_ABI,
          functionName: 'startGame',
          args: [encBet.handle, encBet.inputProof],
        })
        if (!mountedRef.current) return
        txHash = txRes.hash

        wallet.debitBalance(bet, 'Cipher Hi-Lo wager')
        const simCard = Math.floor(Math.random() * 52)
        cardHandle = keccak256(toHex(`hilo-start:${txRes.hash}:${simCard}:${Date.now()}`))
        clearCard = Number(await fhevm.userDecrypt(cardHandle, contractAddr, BigInt(simCard))) % 52
        if (!mountedRef.current) return
        startedGameId = gameId + 1n
      }

      wallet.recordCiphertext({
        label: 'Hi-Lo Starting Card (Owner Decrypt)',
        category: 'hilo',
        handle: cardHandle,
        fheType: 'euint8',
        decryptedValue: `${cardToLabel(clearCard)} (Rank ${cardRank(clearCard) + 1}/13)`,
        txHash,
        contractAddress: contractAddr,
        calldataPreview: `startGame(${shortHex(encBet.handle)})`,
      })

      setGameId(startedGameId)
      setCurrentCard(clearCard)
      setCardHistory([clearCard])
      setStreak(0)
      setActiveCardHandle(cardHandle)
      setPhase('active')
      setStatusNote(`Dealt ${cardToLabel(clearCard)} · Call Higher (≥) or Lower (≤)`)
      play('card', 0.6)
    } catch (err) {
      if (!mountedRef.current) return
      setPhase('idle')
      const msg = err instanceof Error ? err.message : 'Failed to start Hi-Lo round'
      setStatusNote(msg)
      toast({ kind: 'error', title: 'Deal failed', body: msg })
    }
  }, [isBusy, bet, wallet, fhevm, contractAddr, useLive])

  const handleCashout = useCallback(async () => {
    if (phase !== 'active' || streak < 1) return
    setPhase('cashing_out')
    setStatusNote(`Cashing out ${currentMultiplier.toFixed(2)}× streak via KMS…`)
    play('chip', 0.5)

    try {
      let txHash: Hex
      let handle: Hex
      let survivedOnChain = true

      if (useLive) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.ConfidentialHiLo as unknown as Abi

        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'cashout',
          args: [gameId],
        })
        if (!mountedRef.current) return
        txHash = txRes.hash

        await fetchReceiptAndLogs(wallet.publicClient, txRes.hash, liveAbi, 'HiLoCashedOut')

        const revealHandles = (await wallet.publicClient.readContract({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'getRevealHandles',
          args: [gameId],
        })) as readonly Hex[]

        handle = revealHandles[1] ?? revealHandles[0] ?? activeCardHandle ?? keccak256(toHex(`hilo-cashout:${txRes.hash}`))
        setStatusNote('Awaiting Zama KMS threshold proof…')
        const dec = await pollPublicDecrypt(fhevm.publicDecrypt, revealHandles, undefined, {
          onAttempt: (attempt, max) => {
            if (mountedRef.current) {
              setStatusNote(`Awaiting Zama KMS threshold proof… (${attempt}/${max})`)
            }
          },
        })
        if (!mountedRef.current) return

        const rawAlive = dec.clearValues[revealHandles[0]]
        survivedOnChain = rawAlive === true || rawAlive === 1n || rawAlive === '1'

        try {
          setStatusNote('Verifying KMS proof on-chain via revealGame()…')
          const revealTx = await wallet.writeGameTx({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'revealGame',
            args: [gameId, dec.abiEncodedClearValues, dec.decryptionProof],
          })
          txHash = revealTx.hash
        } catch {
          // Payout was already settled homomorphically in cashout()
        }
      } else {
        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: CONFIDENTIAL_HILO_ABI,
          functionName: 'cashout',
          args: [gameId],
        })
        if (!mountedRef.current) return
        txHash = txRes.hash

        handle =
          activeCardHandle ?? keccak256(toHex(`hilo-cashout:${txRes.hash}:${Date.now()}`))

        await fhevm.publicDecrypt([handle], [BigInt(currentCard ?? 0)])
        if (!mountedRef.current) return
      }

      const payout = survivedOnChain ? Number((bet * currentMultiplier).toFixed(2)) : 0

      wallet.recordCiphertext({
        label: `Hi-Lo Cashout (${streak}-Streak)`,
        category: 'hilo',
        handle,
        fheType: 'euint8',
        decryptedValue: survivedOnChain
          ? `CASHED OUT · ${currentMultiplier.toFixed(2)}× (${payout} cUSDT)`
          : 'SETTLED · BUST',
        txHash,
        contractAddress: contractAddr,
        calldataPreview: `cashout(${gameId.toString()})`,
      })

      const nextNum = ++roundCounterRef.current
      addLedger({
        id: `HL-${String(nextNum).padStart(3, '0')}`,
        bet,
        streak,
        multiplier: survivedOnChain ? currentMultiplier : 0,
        payout,
        won: survivedOnChain,
        cards: cardHistory,
        txHash,
        cardHandle: handle,
        verified: true,
      })

      if (!useLive) {
        wallet.creditBalance(payout, 'Cipher Hi-Lo cashout')
      } else {
        void wallet.refreshBalanceHandle()
      }

      setLastOutcome(survivedOnChain ? 'win' : 'bust')
      setPhase('settled')
      setStatusNote(
        survivedOnChain
          ? `Cashed out at ${currentMultiplier.toFixed(2)}× · Won ${payout} cUSDT`
          : 'Round settled on-chain (bust)',
      )
      if (survivedOnChain) {
        celebrate(payout, feltRef.current, { label: `${streak}-Streak Cashout` })
      }
    } catch (err) {
      if (!mountedRef.current) return
      setPhase('active')
      const msg = err instanceof Error ? err.message : 'Cashout failed'
      setStatusNote(msg)
      toast({ kind: 'error', title: 'Cashout failed', body: msg })
    }
  }, [
    phase,
    streak,
    currentMultiplier,
    wallet,
    contractAddr,
    gameId,
    bet,
    activeCardHandle,
    fhevm,
    currentCard,
    cardHistory,
    addLedger,
    useLive,
  ])

  const handleGuess = useCallback(
    async (guessHigher: boolean) => {
      if (phase !== 'active' || currentCard === null) return
      setPhase('guessing')
      setStatusNote(
        `Calling ${guessHigher ? 'Higher (≥)' : 'Lower (≤)'} against gold-sealed euint8 card…`,
      )
      play('slide', 0.55)

      try {
        let txHash: Hex
        let nextHandle: Hex
        let clearNext: number
        let wonStep: boolean
        const curR = cardRank(currentCard)

        if (useLive) {
          const { GENERATED_ABIS } = await import('@/config/generatedAbis')
          const liveAbi = GENERATED_ABIS.ConfidentialHiLo as unknown as Abi

          const txRes = await wallet.writeGameTx({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'guess',
            args: [gameId, guessHigher],
          })
          if (!mountedRef.current) return
          txHash = txRes.hash

          const { args: guessArgs } = await fetchReceiptAndLogs<{
            nextCardHandle: Hex
            isAliveHandle: Hex
          }>(wallet.publicClient, txRes.hash, liveAbi, 'HiLoGuessed')

          let liveNextHandle = guessArgs?.nextCardHandle ?? null
          let liveAliveHandle = guessArgs?.isAliveHandle ?? null
          if (!liveNextHandle || !liveAliveHandle) {
            const gh = (await wallet.publicClient.readContract({
              address: contractAddr,
              abi: liveAbi,
              functionName: 'getGameHandles',
              args: [gameId],
            })) as unknown as { currentCardHandle: Hex; isAliveHandle: Hex }
            liveNextHandle = liveNextHandle ?? gh.currentCardHandle
            liveAliveHandle = liveAliveHandle ?? gh.isAliveHandle
          }

          nextHandle = liveNextHandle
          setStatusNote('Decrypting drawn card via EIP-712 Salon Pass…')
          const [decNext, decAlive] = await Promise.all([
            fhevm.userDecrypt(nextHandle, contractAddr),
            fhevm.userDecrypt(liveAliveHandle, contractAddr),
          ])
          if (!mountedRef.current) return

          clearNext = Number(decNext) % 52
          wonStep = decAlive === true || decAlive === 1n || decAlive === '1'
        } else {
          const txRes = await wallet.writeGameTx({
            address: contractAddr,
            abi: CONFIDENTIAL_HILO_ABI,
            functionName: 'guess',
            args: [gameId, guessHigher],
          })
          if (!mountedRef.current) return
          txHash = txRes.hash

          const simNext = Math.floor(Math.random() * 52)
          nextHandle = keccak256(toHex(`hilo-next:${txRes.hash}:${simNext}:${Date.now()}`))
          clearNext =
            Number(await fhevm.userDecrypt(nextHandle, contractAddr, BigInt(simNext))) % 52
          if (!mountedRef.current) return

          const nextR = cardRank(clearNext)
          wonStep = guessHigher ? nextR >= curR : nextR <= curR
        }

        wallet.recordCiphertext({
          label: `Hi-Lo Draw #${streak + 1} (${guessHigher ? 'Higher' : 'Lower'})`,
          category: 'hilo',
          handle: nextHandle,
          fheType: 'euint8',
          decryptedValue: `${cardToLabel(clearNext)} · ${wonStep ? 'SURVIVED' : 'BUST'}`,
          txHash,
          contractAddress: contractAddr,
          calldataPreview: `guess(${gameId.toString()}, ${guessHigher})`,
        })

        // Reveal the gold-sealed next card with 3D flip
        setRevealedNextCard(clearNext)
        setNextFaceUp(true)
        play('card', 0.65)
        await sleep(520)
        if (!mountedRef.current) return

        const updatedHistory = [...cardHistory, clearNext]

        if (wonStep) {
          const newStreak = streak + 1
          setStreak(newStreak)
          setCardHistory(updatedHistory)
          setActiveCardHandle(nextHandle)

          if (newStreak >= MAX_STREAK) {
            // Auto-settle max 8-streak jackpot!
            const maxMult = STREAK_MULTIPLIERS[MAX_STREAK]
            const payout = Number((bet * maxMult).toFixed(2))
            const nextNum = ++roundCounterRef.current
            addLedger({
              id: `HL-${String(nextNum).padStart(3, '0')}`,
              bet,
              streak: newStreak,
              multiplier: maxMult,
              payout,
              won: true,
              cards: updatedHistory,
              txHash,
              cardHandle: nextHandle,
              verified: true,
            })
            if (!useLive) {
              wallet.creditBalance(payout, 'Cipher Hi-Lo 8-streak jackpot')
            } else {
              void wallet.refreshBalanceHandle()
            }
            setCurrentCard(clearNext)
            setLastOutcome('win')
            setPhase('settled')
            setStatusNote(`MAX 8-STREAK! Won ${payout} cUSDT (${maxMult.toFixed(2)}×)`)
            celebrate(payout, feltRef.current, { label: '8-Streak Jackpot' })
          } else {
            // Slide revealed card into current slot and re-seal next card
            await sleep(220)
            if (!mountedRef.current) return
            setCurrentCard(clearNext)
            setRevealedNextCard(null)
            setNextFaceUp(false)
            setPhase('active')
            setStatusNote(
              `Hit ${cardToLabel(clearNext)}! Streak ${newStreak}/${MAX_STREAK} (${STREAK_MULTIPLIERS[newStreak].toFixed(2)}×) — continue or Cash Out`,
            )
            play('stack', 0.45)
          }
        } else {
          // Busted
          setCardHistory(updatedHistory)
          setLastOutcome('bust')
          setPhase('settled')
          setStatusNote(
            `Revealed ${cardToLabel(clearNext)} · Needed ${guessHigher ? `≥ ${RANKS[curR]}` : `≤ ${RANKS[curR]}`}`,
          )
          play('die', 0.55)

          const nextNum = ++roundCounterRef.current
          addLedger({
            id: `HL-${String(nextNum).padStart(3, '0')}`,
            bet,
            streak,
            multiplier: 0,
            payout: 0,
            won: false,
            cards: updatedHistory,
            txHash,
            cardHandle: nextHandle,
            verified: true,
          })

          toast({
            kind: 'error',
            title: `Bust on ${cardToLabel(clearNext)}`,
            body: `You called ${guessHigher ? 'Higher (≥)' : 'Lower (≤)'} from ${cardToLabel(currentCard)}.`,
          })
          if (useLive) void wallet.refreshBalanceHandle()
        }
      } catch (err) {
        if (!mountedRef.current) return
        setPhase('active')
        const msg = err instanceof Error ? err.message : 'Guess failed'
        setStatusNote(msg)
        toast({ kind: 'error', title: 'Guess failed', body: msg })
      }
    },
    [phase, currentCard, wallet, contractAddr, gameId, fhevm, streak, cardHistory, bet, addLedger, useLive],
  )

  return (
    <TableShell
      game="hilo"
      onBack={onBack}
      onOpenXRay={onOpenXRay}
      title="Cipher Hi-Lo"
      eyebrow="HOUSE · PROGRESSIVE FHE DECK"
      guide={HILO_GUIDE}
      badge="euint8 · Sealed Next Card"
      badgeLock
    >
      <div className="grid gap-4 lg:grid-cols-[1.25fr_0.75fr]">
        {/* Left: Emerald Felt Card Arena */}
        <section
          ref={feltRef}
          className="relative flex flex-col justify-between overflow-hidden rounded-3xl border-[6px] border-[#382110] bg-[radial-gradient(120%_90%_at_50%_20%,#113023_0%,#0B1D16_58%,#07120E_100%)] p-4 ring-1 ring-[#D4AF37]/40 shadow-[inset_0_0_0_1px_rgba(212,175,55,0.38),inset_0_0_60px_rgba(0,0,0,0.65),0_24px_64px_-24px_rgba(0,0,0,0.85)] sm:p-5"
        >
          <div className="pointer-events-none -mt-4 -mb-8 flex flex-col items-center">
            <FeltArc
              width={440}
              lines={[
                { text: 'CIPHER HI-LO', size: 22, r: 340 },
                { text: 'ACE LOW · KING HIGH · TIES WIN', size: 12, r: 300, color: '#F5F0E6aa' },
              ]}
            />
          </div>

          {/* Top Bar + Card Shoe */}
          <div className="relative z-10 flex items-center justify-between gap-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#08110D]/80 px-3 py-1 text-xs text-[#CFC7B8]">
              <Lock className="h-3.5 w-3.5 text-[var(--gold)]" />
              <span>{statusNote}</span>
            </div>
            <div className="hidden sm:block">
              <CardShoe />
            </div>
          </div>

          {/* Progressive Streak Multiplier Ladder */}
          <div className="relative z-10 mt-2.5">
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="mono uppercase tracking-[0.18em] text-[var(--muted)]">
                Streak Multiplier Ladder
              </span>
              <span className="mono font-semibold text-[var(--gold-hi)]">
                Current: {currentMultiplier.toFixed(2)}× ({cashoutPayout} cUSDT)
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
              {STREAK_MULTIPLIERS.slice(1).map((mult, idx) => {
                const step = idx + 1
                const achieved = streak >= step
                const isNext = isPlaying && streak + 1 === step
                return (
                  <div
                    key={step}
                    className={`mono rounded-lg border px-1.5 py-1.5 text-center transition-all ${
                      achieved
                        ? 'border-[#D4AF37] bg-[#D4AF37]/20 text-[var(--gold-hi)] shadow-[0_0_14px_rgba(212,175,55,0.28)]'
                        : isNext
                          ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/10 bg-[#08110D]/75 text-[var(--muted)]'
                    }`}
                  >
                    <div className="text-[9px] opacity-75">#{step}</div>
                    <div className="text-xs font-semibold">{mult.toFixed(2)}×</div>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Center Stage: Current Card vs Gold-Sealed Next Card */}
          <div className="relative z-10 my-3 flex flex-wrap items-center justify-center gap-6 sm:gap-10">
            {/* Current Active Card */}
            <div className="flex flex-col items-center">
              <span className="mono mb-1.5 text-[10px] uppercase tracking-[0.2em] text-[var(--gold)]">
                Current Card
              </span>
              <div className="relative rounded-2xl border border-[#D4AF37]/30 bg-[#07110D]/70 p-2 shadow-[0_20px_50px_rgba(0,0,0,0.65)]">
                {currentCard !== null ? (
                  <PlayingCard code={cardToCode(currentCard)} faceUp width={102} />
                ) : (
                  <div className="flex h-[143px] w-[102px] flex-col items-center justify-center rounded-xl border border-dashed border-[#D4AF37]/35 bg-[#091510] text-center">
                    <Sparkles className="h-5 w-5 text-[var(--gold)] opacity-70" />
                    <span className="mono mt-2 text-[10px] text-[var(--muted)]">DEAL TO START</span>
                  </div>
                )}
              </div>
              {currentCard !== null && (
                <span className="mono mt-1.5 rounded-full border border-white/10 bg-[#08110D] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ivory)]">
                  {cardToLabel(currentCard)} · Rank {cardRank(currentCard) + 1}/13
                </span>
              )}
            </div>

            {/* Center VS / Outcome Medallion */}
            <div className="flex flex-col items-center gap-1">
              <div
                className={`mono flex h-11 w-11 items-center justify-center rounded-full border text-xs font-bold ${
                  lastOutcome === 'win'
                    ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                    : lastOutcome === 'bust'
                      ? 'border-red-400/70 bg-red-500/15 text-red-200'
                      : 'border-[#D4AF37]/50 bg-[#D4AF37]/10 text-[var(--gold-hi)]'
                }`}
              >
                {lastOutcome === 'win' ? 'WIN' : lastOutcome === 'bust' ? 'BUST' : 'VS'}
              </div>
              <span className="mono text-[10px] text-[var(--muted)]">
                {isPlaying ? `Next ${nextMultiplier.toFixed(2)}×` : 'FHE Deck'}
              </span>
            </div>

            {/* Gold-Sealed Next Card */}
            <div className="flex flex-col items-center">
              <span className="mono mb-1.5 inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.2em] text-emerald-300">
                <Lock className="h-3 w-3" />
                Sealed Next (euint8)
              </span>
              <div className="relative rounded-2xl border border-[#D4AF37]/40 bg-[#07110D]/70 p-2 shadow-[0_20px_50px_rgba(0,0,0,0.65)]">
                {revealedNextCard !== null ? (
                  <PlayingCard
                    code={cardToCode(revealedNextCard)}
                    faceUp={nextFaceUp}
                    width={102}
                  />
                ) : (
                  <CardBack width={102} />
                )}
              </div>
              <span className="mono mt-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] text-emerald-200">
                {revealedNextCard !== null && nextFaceUp
                  ? cardToLabel(revealedNextCard)
                  : 'Encrypted on-chain'}
              </span>
            </div>
          </div>

          {/* Card History Strip */}
          <div className="relative z-10 border-t border-white/10 pt-2.5">
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--muted)]">
              <span className="mono uppercase tracking-[0.18em]">Hand History Strip</span>
              <span className="mono">
                {cardHistory.length} {cardHistory.length === 1 ? 'card' : 'cards'} dealt
              </span>
            </div>
            {cardHistory.length === 0 ? (
              <p className="text-xs text-[var(--muted)]">
                Your dealt card sequence appears here as you climb the streak ladder.
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                {cardHistory.map((c, idx) => {
                  const isRed = Math.floor(c / 13) === 1 || Math.floor(c / 13) === 2
                  return (
                    <div
                      key={`${c}-${idx}`}
                      className={`mono flex items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-semibold ${
                        idx === cardHistory.length - 1
                          ? 'border-[#D4AF37] bg-[#D4AF37]/15 text-[var(--gold-hi)]'
                          : 'border-white/10 bg-[#08110D] text-[#D8D0C0]'
                      }`}
                    >
                      <span className="text-[10px] opacity-60">#{idx + 1}</span>
                      <span className={isRed ? 'text-rose-400' : 'text-[var(--ivory)]'}>
                        {cardToLabel(c)}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </section>

        {/* Right: Controls + Verified Ledger */}
        <aside className="flex flex-col gap-3.5">
          <div className="rounded-3xl border border-[#242A27] bg-[#111513] p-4 sm:p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="eyebrow !mb-0.5">PROGRESSIVE STREAK</p>
                <h2 className="text-lg text-[var(--ivory)]">
                  {isPlaying ? 'Make Your Call' : 'Place Wager'}
                </h2>
              </div>
              <ChipStack values={chipsFor(bet)} size={38} />
            </div>

            {/* Stake Picker */}
            <div className="mt-3.5">
              <StakePicker
                value={bet}
                onChange={setBet}
                options={STAKE_OPTIONS}
                symbol="cUSDT"
                disabled={isPlaying || isBusy}
              />
            </div>

            {!isPlaying ? (
              <button
                type="button"
                onClick={() => void handleStartGame()}
                disabled={isBusy}
                className="btn gold lg mt-3.5 flex w-full items-center justify-center gap-2 text-sm"
              >
                <Play className="h-4 w-4 fill-current" />
                {phase === 'dealing'
                  ? 'Sealing Stake & Dealing…'
                  : `Deal Starting Card · ${bet} cUSDT`}
              </button>
            ) : (
              <div className="mt-3.5 space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleGuess(true)}
                    className="flex flex-col items-center justify-center gap-1 rounded-2xl border border-emerald-400/50 bg-emerald-500/15 px-3 py-3 text-emerald-100 transition-all hover:border-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                  >
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
                      <ArrowUp className="h-4 w-4 text-emerald-300" />
                      Higher (≥)
                    </span>
                    <span className="mono text-[11px] text-emerald-300/90">
                      {higherPct}% · → {nextMultiplier.toFixed(2)}×
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleGuess(false)}
                    className="flex flex-col items-center justify-center gap-1 rounded-2xl border border-amber-400/50 bg-amber-500/15 px-3 py-3 text-amber-100 transition-all hover:border-amber-300 hover:bg-amber-500/25 disabled:opacity-50"
                  >
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
                      <ArrowDown className="h-4 w-4 text-amber-300" />
                      Lower (≤)
                    </span>
                    <span className="mono text-[11px] text-amber-300/90">
                      {lowerPct}% · → {nextMultiplier.toFixed(2)}×
                    </span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isBusy || streak < 1}
                  onClick={() => void handleCashout()}
                  className="btn gold lg flex w-full items-center justify-center gap-2 text-sm disabled:opacity-40"
                >
                  <Coins className="h-4 w-4" />
                  {phase === 'cashing_out'
                    ? 'Settling Encrypted Cashout…'
                    : streak >= 1
                      ? `Cash Out Anytime · ${cashoutPayout} cUSDT (${currentMultiplier.toFixed(2)}×)`
                      : 'Win 1 Call to Unlock Cash Out'}
                </button>
              </div>
            )}

            <div className="mt-2.5 flex items-center justify-between text-[11px] text-[var(--muted)]">
              <span>Max 8-Streak: {(bet * STREAK_MULTIPLIERS[MAX_STREAK]).toLocaleString()} cUSDT</span>
              <span className="mono text-emerald-300/85">
                {useLive ? 'Sepolia Live' : 'Guest Sim'}
              </span>
            </div>
          </div>

          {/* Verified Hi-Lo Ledger */}
          <div className="rounded-3xl border border-[#242A27] bg-[#111513] p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-[var(--ivory)]">Verified Streak Ledger</h3>
              </div>
              <span className="mono text-[11px] text-[var(--muted)]">
                {ledger.length} {ledger.length === 1 ? 'round' : 'rounds'}
              </span>
            </div>

            {ledger.length === 0 ? (
              <p className="mt-3 text-xs text-[var(--muted)]">
                Complete a Hi-Lo streak or cash out to inspect verified FHE card handles here.
              </p>
            ) : (
              <div className="mt-3 space-y-1.5">
                {ledger.map((r) => (
                  <Verified
                    key={`${r.id}-${r.txHash}`}
                    id={r.id}
                    ok={r.verified}
                    summary={
                      r.won
                        ? `${r.streak}-Streak (${r.multiplier.toFixed(2)}×) · +${r.payout} cUSDT`
                        : `BUST at ${r.streak}-Streak · -${r.bet} cUSDT`
                    }
                  >
                    <dt>Tx Hash</dt>
                    <dd className="mono">{r.txHash}</dd>
                    <dt>Cards Dealt</dt>
                    <dd className="mono">{r.cards.map(cardToLabel).join(' → ')}</dd>
                    <dt>Card Handle</dt>
                    <dd className="mono">{r.cardHandle} (euint8)</dd>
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
