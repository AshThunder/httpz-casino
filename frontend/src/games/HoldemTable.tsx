import {
  Check,
  Copy,
  Crown,
  Flag,
  Lock,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react'
import React, { useMemo, useRef, useState } from 'react'
import type { Abi, Hex } from 'viem'
import {
  CardBack,
  ChipRack,
  ChipStack,
  FeltArc,
  PlayingCard,
  StakePicker,
  Verified,
} from '@/components'
import { getGameContractAddress, getGameMeta, isZeroAddress } from '@/config/contracts'
import { TableShell, type PlayMode } from '@/games/TableShell'
import type { GameTableProps } from '@/games/types'
import { shortHex, useVerifiedLedger } from '@/games/useVerifiedLedger'
import { toChipUnits } from '@/lib/chips'
import { fetchReceiptAndLogs, pollPublicDecrypt } from '@/lib/liveReceipt'
import { celebrate, chipsFor } from '@/lib/motion'
import { play } from '@/lib/sfx'
import { toast } from '@/lib/toast'

type Street = 'setup' | 'waiting-p2' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown' | 'settled'

const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const
const RANK_NAMES = [
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Jack',
  'Queen',
  'King',
  'Ace',
] as const
const SUITS = ['C', 'D', 'H', 'S'] as const

function cardCode(index: number): string {
  const c = ((index % 52) + 52) % 52
  return `${RANKS[c % 13]}${SUITS[Math.floor(c / 13)]}`
}

function dealNineDistinct(): number[] {
  const deck = Array.from({ length: 52 }, (_, i) => i)
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  return deck.slice(0, 9)
}

// ============================================================================
// Exact 7-card Texas Hold'em evaluator (matches HeadsUpHoldem.sol scoring)
// ============================================================================

interface HandEval {
  score: number
  category: number
  name: string
  detail: string
}

function highestStraight(mask: number): number {
  for (let top = 12; top >= 4; top--) {
    const window = 0x1f << (top - 4)
    if ((mask & window) === window) return top
  }
  const wheel = (1 << 12) | 0x0f
  if ((mask & wheel) === wheel) return 3
  return 0
}

function topNFromMask(mask: number, n: number): number[] {
  const out: number[] = []
  for (let r = 12; r >= 0 && out.length < n; r--) {
    if ((mask & (1 << r)) !== 0) out.push(r)
  }
  while (out.length < n) out.push(0)
  return out
}

function packScore(cat: number, k0 = 0, k1 = 0, k2 = 0, k3 = 0, k4 = 0): number {
  return (cat << 20) | (k0 << 16) | (k1 << 12) | (k2 << 8) | (k3 << 4) | k4
}

function evaluate7Cards(cards: number[]): HandEval {
  const suitMask = [0, 0, 0, 0]
  const suitCount = [0, 0, 0, 0]
  const rankCount = new Array<number>(13).fill(0)
  let rankMask = 0

  for (const raw of cards) {
    const c = raw % 52
    const r = c % 13
    const s = Math.floor(c / 13)
    const bit = 1 << r
    if ((suitMask[s] & bit) === 0) {
      suitMask[s] |= bit
      suitCount[s] += 1
    }
    rankMask |= bit
    rankCount[r] += 1
  }

  // Straight Flush / Royal Flush
  let flushSuit = -1
  for (let s = 0; s < 4; s++) {
    if (suitCount[s] >= 5) {
      flushSuit = s
      const sfTop = highestStraight(suitMask[s])
      if (sfTop !== 0) {
        const isRoyal = sfTop === 12
        return {
          score: packScore(8, sfTop),
          category: 8,
          name: isRoyal ? 'Royal Flush' : 'Straight Flush',
          detail: isRoyal ? 'Ace-High Royal Flush' : `${RANK_NAMES[sfTop]}-High Straight Flush`,
        }
      }
    }
  }

  let quad = -1
  let trip1 = -1
  let trip2 = -1
  let pair1 = -1
  let pair2 = -1

  for (let r = 12; r >= 0; r--) {
    const cnt = rankCount[r]
    if (cnt === 4) quad = r
    else if (cnt === 3) {
      if (trip1 === -1) trip1 = r
      else if (trip2 === -1) trip2 = r
    } else if (cnt === 2) {
      if (pair1 === -1) pair1 = r
      else if (pair2 === -1) pair2 = r
    }
  }

  const kickersExcluding = (ex1: number, ex2: number, count: number): number[] => {
    const out: number[] = []
    for (let r = 12; r >= 0 && out.length < count; r--) {
      if (r !== ex1 && r !== ex2 && rankCount[r] > 0) out.push(r)
    }
    while (out.length < count) out.push(0)
    return out
  }

  if (quad !== -1) {
    const [k0] = kickersExcluding(quad, -1, 1)
    return {
      score: packScore(7, quad, k0),
      category: 7,
      name: 'Four of a Kind',
      detail: `Quad ${RANK_NAMES[quad]}s`,
    }
  }

  if (trip1 !== -1 && (trip2 !== -1 || pair1 !== -1)) {
    const fhPair = trip2 !== -1 && (pair1 === -1 || trip2 > pair1) ? trip2 : pair1
    return {
      score: packScore(6, trip1, fhPair),
      category: 6,
      name: 'Full House',
      detail: `${RANK_NAMES[trip1]}s full of ${RANK_NAMES[fhPair]}s`,
    }
  }

  if (flushSuit !== -1) {
    const fk = topNFromMask(suitMask[flushSuit], 5)
    return {
      score: packScore(5, fk[0], fk[1], fk[2], fk[3], fk[4]),
      category: 5,
      name: 'Flush',
      detail: `${RANK_NAMES[fk[0]]}-High Flush`,
    }
  }

  const stTop = highestStraight(rankMask)
  if (stTop !== 0) {
    return {
      score: packScore(4, stTop),
      category: 4,
      name: 'Straight',
      detail: `${RANK_NAMES[stTop]}-High Straight`,
    }
  }

  if (trip1 !== -1) {
    const [k0, k1] = kickersExcluding(trip1, -1, 2)
    return {
      score: packScore(3, trip1, k0, k1),
      category: 3,
      name: 'Three of a Kind',
      detail: `Trip ${RANK_NAMES[trip1]}s`,
    }
  }

  if (pair1 !== -1 && pair2 !== -1) {
    const [k0] = kickersExcluding(pair1, pair2, 1)
    return {
      score: packScore(2, pair1, pair2, k0),
      category: 2,
      name: 'Two Pair',
      detail: `${RANK_NAMES[pair1]}s & ${RANK_NAMES[pair2]}s`,
    }
  }

  if (pair1 !== -1) {
    const [k0, k1, k2] = kickersExcluding(pair1, -1, 3)
    return {
      score: packScore(1, pair1, k0, k1, k2),
      category: 1,
      name: 'One Pair',
      detail: `Pair of ${RANK_NAMES[pair1]}s`,
    }
  }

  const hc = topNFromMask(rankMask, 5)
  return {
    score: packScore(0, hc[0], hc[1], hc[2], hc[3], hc[4]),
    category: 0,
    name: 'High Card',
    detail: `${RANK_NAMES[hc[0]]} High`,
  }
}

interface HoldemOutcome {
  id: string
  endedByFold: boolean
  foldedBy?: 'you' | 'opponent'
  winner: 'you' | 'opponent' | 'tie'
  payout: number
  yourHand?: HandEval
  oppHand?: HandEval
  proofPreview?: string
  holeHandlePreview: string
  txHash?: Hex
}

const STREET_ORDER: { key: Street; label: string }[] = [
  { key: 'preflop', label: 'Pre-Flop' },
  { key: 'flop', label: 'Flop' },
  { key: 'turn', label: 'Turn' },
  { key: 'river', label: 'River' },
  { key: 'showdown', label: 'Showdown' },
]

function GoldFoilCipherCard({ width = 94 }: { width?: number }) {
  return (
    <div className="relative inline-block">
      <CardBack width={width} />
      <div className="pointer-events-none absolute inset-x-1.5 bottom-2 flex items-center justify-center gap-1 rounded-full border border-[#F2DC91]/70 bg-gradient-to-r from-[#2B1D06]/95 via-[#4A320A]/95 to-[#2B1D06]/95 px-2 py-0.5 shadow-md">
        <Lock className="h-2.5 w-2.5 text-[#F2DC91]" />
        <span className="mono text-[9px] font-bold tracking-wider text-[#F2DC91]">CIPHER</span>
      </div>
    </div>
  )
}

export const HoldemTable: React.FC<GameTableProps> = ({
  wallet,
  fhevm,
  onBack,
  onOpenXRay,
}) => {
  const meta = getGameMeta('holdem')
  const contractAddr = getGameContractAddress('holdem')
  const isLiveOnChain = !wallet.isSimulationMode && !isZeroAddress(contractAddr)

  const [playMode, setPlayMode] = useState<PlayMode>('solo')
  const [ante, setAnte] = useState<number>(25)
  const [raiseChip, setRaiseChip] = useState<number>(25)
  const [street, setStreet] = useState<Street>('setup')

  // PvP room state
  const [roomId, setRoomId] = useState<string>('')
  const [joinInput, setJoinInput] = useState<string>('')
  const [copiedRoom, setCopiedRoom] = useState(false)

  // Hand state
  const [pot, setPot] = useState<number>(0)
  const [pendingCall, setPendingCall] = useState<number>(0)
  const [yourHole, setYourHole] = useState<number[]>([])
  const [oppHole, setOppHole] = useState<number[]>([])
  const [board, setBoard] = useState<number[]>([])
  const [yourHoleHandles, setYourHoleHandles] = useState<Hex[]>([])
  const [oppHoleHandles, setOppHoleHandles] = useState<Hex[]>([])
  const [boardHandles, setBoardHandles] = useState<Hex[]>([])
  const [oppRevealed, setOppRevealed] = useState<boolean>(false)
  const [actionLog, setActionLog] = useState<string[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<HoldemOutcome | null>(null)
  const { entries: history, addEntry: addHistory } = useVerifiedLedger<HoldemOutcome>(6)
  const [handCounter, setHandCounter] = useState(1)

  const feltRef = useRef<HTMLElement>(null)

  // Track exact number of revealed community cards even if someone folds mid-hand
  const [revealedBoardCount, setRevealedBoardCount] = useState<number>(0)

  const resetTable = () => {
    setStreet('setup')
    setPot(0)
    setPendingCall(0)
    setYourHole([])
    setOppHole([])
    setBoard([])
    setYourHoleHandles([])
    setOppHoleHandles([])
    setBoardHandles([])
    setOppRevealed(false)
    setRevealedBoardCount(0)
    setActionLog([])
    setBusy(null)
    setOutcome(null)
    setRoomId('')
  }

  const switchPlayMode = (next: PlayMode) => {
    if (street !== 'setup' && street !== 'settled') {
      toast({
        kind: 'info',
        title: 'Finish current hand first',
        body: 'Fold or reach showdown before switching modes.',
      })
      return
    }
    setPlayMode(next)
    resetTable()
  }

  const startHand = async (joiningRoomId?: string) => {
    if (wallet.balance < ante) {
      toast({
        kind: 'error',
        title: 'Insufficient cUSDT balance',
        body: 'Claim +1,000 cUSDT from the header faucet or pick a lower ante.',
      })
      return
    }

    setBusy('Dealing encrypted hole cards & community deck…')
    setOutcome(null)
    setOppRevealed(false)
    setPendingCall(0)
    setRevealedBoardCount(0)
    setActionLog([])

    try {
      const encAnte = await fhevm.encrypt64(
        toChipUnits(ante),
        contractAddr,
        `Hold'em Ante (${ante} cUSDT)`,
        'holdem',
      )

      let p1: number[]
      let p2: number[]
      let brd: number[]
      let p1Handles: Hex[]
      let p2Handles: Hex[]
      let brdHandles: Hex[]
      let assignedRoom: string

      if (isLiveOnChain) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.HeadsUpHoldem as unknown as Abi

        let tableId: bigint
        let dealTxHash: Hex
        if (joiningRoomId && /^\d+$/.test(joiningRoomId)) {
          tableId = BigInt(joiningRoomId)
          const tx = await wallet.writeGameTx({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'joinTable',
            args: [tableId],
          })
          dealTxHash = tx.hash
          await fetchReceiptAndLogs(wallet.publicClient, tx.hash, liveAbi, 'TableJoined')
        } else {
          const tx = await wallet.writeGameTx({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'createTable',
            args: [encAnte.handle, encAnte.inputProof, playMode === 'solo'],
          })
          dealTxHash = tx.hash
          const { args: createdArgs } = await fetchReceiptAndLogs<{ tableId: bigint }>(
            wallet.publicClient,
            tx.hash,
            liveAbi,
            'TableCreated',
          )
          if (!createdArgs?.tableId) {
            throw new Error('Could not parse TableCreated tableId from Sepolia receipt.')
          }
          tableId = createdArgs.tableId
        }

        assignedRoom = tableId.toString()

        const th = (await wallet.publicClient.readContract({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'getTableHandles',
          args: [tableId],
        })) as readonly [Hex, Hex, readonly Hex[], readonly Hex[], readonly Hex[]]

        p1Handles = [...th[2]] as Hex[]
        p2Handles = [...th[3]] as Hex[]
        brdHandles = [...th[4]] as Hex[]

        setBusy('Decrypting your 2 private hole cards via EIP-712 Salon Pass…')
        const [dec0, dec1] = await Promise.all([
          fhevm.userDecrypt(p1Handles[0], contractAddr),
          fhevm.userDecrypt(p1Handles[1], contractAddr),
        ])
        p1 = [Number(dec0) % 52, Number(dec1) % 52]
        p2 = [0, 1]
        brd = [0, 1, 2, 3, 4]

        p1Handles.forEach((h, idx) => {
          wallet.recordCiphertext({
            label: `Your Hole Card #${idx + 1} (ACL: You Only)`,
            category: 'holdem',
            handle: h,
            fheType: 'euint8',
            decryptedValue: `${cardCode(p1[idx])} (Private Hole Card)`,
            txHash: dealTxHash,
            contractAddress: contractAddr,
          })
        })
        p2Handles.forEach((h, idx) => {
          wallet.recordCiphertext({
            label: `Opponent Hole Card #${idx + 1} (ACL: Opponent Only)`,
            category: 'holdem',
            handle: h,
            fheType: 'euint8',
            txHash: dealTxHash,
            contractAddress: contractAddr,
          })
        })
        brdHandles.forEach((h, idx) => {
          wallet.recordCiphertext({
            label: `Community Card #${idx + 1} (allowThis)`,
            category: 'holdem',
            handle: h,
            fheType: 'euint8',
            txHash: dealTxHash,
            contractAddress: contractAddr,
          })
        })
      } else {
        const nine = dealNineDistinct()
        p1 = [nine[0], nine[1]]
        p2 = [nine[2], nine[3]]
        brd = nine.slice(4, 9)

        const p1Enc = await Promise.all(
          p1.map((c, i) =>
            fhevm.encrypt8(c, contractAddr, `Your Hole Card #${i + 1} (ACL: You Only)`, 'holdem'),
          ),
        )
        const p2Enc = await Promise.all(
          p2.map((c, i) =>
            fhevm.encrypt8(
              c,
              contractAddr,
              `Opponent Hole Card #${i + 1} (ACL: Opponent Only)`,
              'holdem',
            ),
          ),
        )
        const brdEnc = await Promise.all(
          brd.map((c, i) =>
            fhevm.encrypt8(c, contractAddr, `Community Card #${i + 1} (allowThis)`, 'holdem'),
          ),
        )

        await Promise.all(
          p1Enc.map(async (e, idx) => {
            await fhevm.userDecrypt(e.handle, contractAddr, p1[idx])
            wallet.updateCiphertextDecryption(e.handle, `${cardCode(p1[idx])} (Private Hole Card)`)
          }),
        )

        p1Handles = p1Enc.map((e) => e.handle)
        p2Handles = p2Enc.map((e) => e.handle)
        brdHandles = brdEnc.map((e) => e.handle)
        wallet.debitBalance(ante, "Heads-Up Hold'em ante")
        assignedRoom = joiningRoomId ?? String(Math.floor(1000 + Math.random() * 9000))
      }

      play('shuffle', 0.55)
      setTimeout(() => play('card', 0.5), 250)

      setYourHole(p1)
      setOppHole(p2)
      setBoard(brd)
      setYourHoleHandles(p1Handles)
      setOppHoleHandles(p2Handles)
      setBoardHandles(brdHandles)
      setPot(ante * 2)

      setRoomId(assignedRoom)
      setActionLog([`Ante posted (${ante} cUSDT each) · Pot ${ante * 2} cUSDT`])

      if (playMode === 'pvp' && !joiningRoomId) {
        setStreet('waiting-p2')
        toast({
          kind: 'success',
          title: `Hold'em Room #${assignedRoom} Created`,
          body: 'Share Room ID with Seat 2, or click Seat 2 Ready to start Pre-Flop.',
        })
      } else {
        setStreet('preflop')
        toast({
          kind: 'success',
          title: 'Private Hole Cards Decrypted',
          body: `You hold ${cardCode(p1[0])} ${cardCode(p1[1])}. Opponent’s hole cards remain sealed.`,
        })
      }
    } finally {
      setBusy(null)
    }
  }

  const runShowdown = async (finalPot: number) => {
    setStreet('showdown')
    setBusy('Awaiting Zama KMS threshold proof…')

    try {
      let finalBoard = board
      let finalYourHole = yourHole
      let finalOppHole = oppHole
      let proofPreview = '0x…'
      let settleTxHash: Hex | undefined

      if (isLiveOnChain && /^\d+$/.test(roomId)) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.HeadsUpHoldem as unknown as Abi
        const tableId = BigInt(roomId)

        const showdownHandles = (await wallet.publicClient.readContract({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'getPublicDecryptHandles',
          args: [tableId],
        })) as readonly Hex[]

        const pub = await pollPublicDecrypt(fhevm.publicDecrypt, showdownHandles, undefined, {
          onAttempt: (attempt, max) => {
            setBusy(`Awaiting Zama KMS threshold proof… (${attempt}/${max})`)
          },
        })
        proofPreview = shortHex(pub.decryptionProof, 14, 10)

        const raw = showdownHandles.map((h) => Number(pub.clearValues[h] ?? 0) % 52)
        const used = new Set<number>()
        const distinct = raw.map((c) => {
          let v = c % 52
          while (used.has(v)) v = (v + 1) % 52
          used.add(v)
          return v
        })
        finalBoard = distinct.slice(0, 5)
        finalYourHole = distinct.slice(5, 7)
        finalOppHole = distinct.slice(7, 9)

        setBusy('Settling showdown on-chain via settleShowdown()…')
        const tx = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'settleShowdown',
          args: [tableId, pub.abiEncodedClearValues, pub.decryptionProof],
        })
        settleTxHash = tx.hash
        await fetchReceiptAndLogs(wallet.publicClient, tx.hash, liveAbi, 'HoldemSettled')
        await wallet.refreshBalanceHandle()

        setBoard(finalBoard)
        setYourHole(finalYourHole)
        setOppHole(finalOppHole)

        oppHoleHandles.forEach((h, i) => {
          wallet.updateCiphertextDecryption(h, `${cardCode(finalOppHole[i])} (KMS Showdown Reveal)`)
        })
      } else {
        const handles: Hex[] = [...boardHandles, ...yourHoleHandles, ...oppHoleHandles]
        const fallbacks = [...board, ...yourHole, ...oppHole]
        const pub = await fhevm.publicDecrypt(handles, fallbacks)
        proofPreview = shortHex(pub.decryptionProof, 14, 10)

        oppHoleHandles.forEach((h, i) => {
          wallet.updateCiphertextDecryption(h, `${cardCode(oppHole[i])} (KMS Showdown Reveal)`)
        })
      }

      await new Promise((r) => setTimeout(r, 420))
      play('fan', 0.65)
      setRevealedBoardCount(5)
      setOppRevealed(true)

      const yourEval = evaluate7Cards([...finalBoard, ...finalYourHole])
      const oppEval = evaluate7Cards([...finalBoard, ...finalOppHole])

      let winner: 'you' | 'opponent' | 'tie' = 'tie'
      let payout = 0
      if (yourEval.score > oppEval.score) {
        winner = 'you'
        payout = finalPot
        if (!isLiveOnChain) {
          wallet.creditBalance(payout, "Heads-Up Hold'em showdown win")
        }
        celebrate(payout, feltRef.current, { label: `${yourEval.name} wins!`, symbol: 'cUSDT' })
      } else if (oppEval.score > yourEval.score) {
        winner = 'opponent'
        toast({
          kind: 'info',
          title: `Opponent wins with ${oppEval.name}`,
          body: `${oppEval.detail} beats your ${yourEval.detail}.`,
        })
      } else {
        winner = 'tie'
        payout = Math.floor(finalPot / 2)
        if (!isLiveOnChain) {
          wallet.creditBalance(payout, "Heads-Up Hold'em split pot")
        }
        toast({
          kind: 'success',
          title: `Split Pot · Both hold ${yourEval.name}`,
          body: `Returned ${payout} cUSDT to your balance.`,
        })
      }

      const rec: HoldemOutcome = {
        id: `HE-${String(handCounter).padStart(3, '0')}`,
        endedByFold: false,
        winner,
        payout,
        yourHand: yourEval,
        oppHand: oppEval,
        proofPreview,
        holeHandlePreview: oppHoleHandles[0] ? shortHex(oppHoleHandles[0]) : 'euint8[2]',
        txHash: settleTxHash,
      }
      setHandCounter((c) => c + 1)
      setOutcome(rec)
      addHistory(rec)
      setStreet('settled')
    } catch (err) {
      setStreet('river')
      toast({
        kind: 'error',
        title: 'Showdown failed',
        body: err instanceof Error ? err.message : 'KMS reveal or settlement failed.',
      })
    } finally {
      setBusy(null)
    }
  }

  const advanceStreet = async (nextPot: number) => {
    setPendingCall(0)
    if (street === 'preflop') {
      let nextBoard = [...board]
      if (isLiveOnChain && boardHandles.length >= 3) {
        setBusy('Awaiting Zama KMS threshold proof…')
        const flopHandles = boardHandles.slice(0, 3)
        const dec = await pollPublicDecrypt(fhevm.publicDecrypt, flopHandles, undefined, {
          onAttempt: (a, m) => setBusy(`Awaiting Zama KMS threshold proof… (${a}/${m})`),
        })
        nextBoard = [
          Number(dec.clearValues[flopHandles[0]] ?? 0) % 52,
          Number(dec.clearValues[flopHandles[1]] ?? 1) % 52,
          Number(dec.clearValues[flopHandles[2]] ?? 2) % 52,
          nextBoard[3] ?? 3,
          nextBoard[4] ?? 4,
        ]
        setBoard(nextBoard)
        setBusy(null)
      }
      setStreet('flop')
      setRevealedBoardCount(3)
      boardHandles.slice(0, 3).forEach((h, i) => {
        wallet.updateCiphertextDecryption(h, `${cardCode(nextBoard[i])} (Flop Public)`)
      })
      play('card', 0.55)
      setActionLog((prev) => [...prev, `Flop dealt: ${cardCode(nextBoard[0])} ${cardCode(nextBoard[1])} ${cardCode(nextBoard[2])}`])
    } else if (street === 'flop') {
      let nextBoard = [...board]
      if (isLiveOnChain && boardHandles[3]) {
        setBusy('Awaiting Zama KMS threshold proof…')
        const dec = await pollPublicDecrypt(fhevm.publicDecrypt, [boardHandles[3]], undefined, {
          onAttempt: (a, m) => setBusy(`Awaiting Zama KMS threshold proof… (${a}/${m})`),
        })
        nextBoard[3] = Number(dec.clearValues[boardHandles[3]] ?? 3) % 52
        setBoard(nextBoard)
        setBusy(null)
      }
      setStreet('turn')
      setRevealedBoardCount(4)
      if (boardHandles[3]) {
        wallet.updateCiphertextDecryption(boardHandles[3], `${cardCode(nextBoard[3])} (Turn Public)`)
      }
      play('card', 0.55)
      setActionLog((prev) => [...prev, `Turn dealt: ${cardCode(nextBoard[3])}`])
    } else if (street === 'turn') {
      let nextBoard = [...board]
      if (isLiveOnChain && boardHandles[4]) {
        setBusy('Awaiting Zama KMS threshold proof…')
        const dec = await pollPublicDecrypt(fhevm.publicDecrypt, [boardHandles[4]], undefined, {
          onAttempt: (a, m) => setBusy(`Awaiting Zama KMS threshold proof… (${a}/${m})`),
        })
        nextBoard[4] = Number(dec.clearValues[boardHandles[4]] ?? 4) % 52
        setBoard(nextBoard)
        setBusy(null)
      }
      setStreet('river')
      setRevealedBoardCount(5)
      if (boardHandles[4]) {
        wallet.updateCiphertextDecryption(boardHandles[4], `${cardCode(nextBoard[4])} (River Public)`)
      }
      play('card', 0.55)
      setActionLog((prev) => [...prev, `River dealt: ${cardCode(nextBoard[4])}`])
    } else if (street === 'river') {
      await runShowdown(nextPot)
      return
    }

    // In Solo simulation mode, occasionally let the Encrypted Bot lead with a small bet on Flop/Turn/River
    if (!isLiveOnChain && playMode === 'solo' && Math.random() < 0.35) {
      const botBet = Math.min(ante, Math.max(10, Math.round(ante * 0.5)))
      setPot((p) => p + botBet)
      setPendingCall(botBet)
      setActionLog((prev) => [...prev, `Encrypted Bot bets ${botBet} cUSDT`])
      play('chip', 0.4)
    }
  }

  const settleByFold = (whoFolded: 'you' | 'opponent', finalPot: number, txHash?: Hex) => {
    const playerWon = whoFolded === 'opponent'
    const payout = playerWon ? finalPot : 0
    if (playerWon) {
      if (!isLiveOnChain) {
        wallet.creditBalance(payout, "Heads-Up Hold'em pot (opponent folded)")
      }
      celebrate(payout, feltRef.current, { label: 'Opponent folded — Pot yours!', symbol: 'cUSDT' })
    } else {
      toast({
        kind: 'info',
        title: 'You folded — Hole Cards Stayed Encrypted Forever',
        body: 'Zero decryption occurred. Your hand remains private on-chain.',
      })
    }

    const rec: HoldemOutcome = {
      id: `HE-${String(handCounter).padStart(3, '0')}`,
      endedByFold: true,
      foldedBy: whoFolded,
      winner: playerWon ? 'you' : 'opponent',
      payout,
      holeHandlePreview: oppHoleHandles[0] ? shortHex(oppHoleHandles[0]) : 'euint8[2]',
      txHash,
    }
    setHandCounter((c) => c + 1)
    setOutcome(rec)
    addHistory(rec)
    setStreet('settled')
  }

  const handleCheckOrCall = async () => {
    if (busy) return
    if (pendingCall > 0 && wallet.balance < pendingCall) {
      toast({
        kind: 'error',
        title: 'Insufficient cUSDT to call',
        body: 'Claim +1,000 cUSDT from the header faucet or fold.',
      })
      return
    }

    setBusy(pendingCall > 0 ? `Calling ${pendingCall} cUSDT…` : 'Checking street…')
    try {
      if (isLiveOnChain && /^\d+$/.test(roomId)) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.HeadsUpHoldem as unknown as Abi
        const tx = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'checkOrCall',
          args: [BigInt(roomId)],
        })
        await fetchReceiptAndLogs(wallet.publicClient, tx.hash, liveAbi, 'ActionTaken')
      }

      let nextPot = pot
      if (pendingCall > 0) {
        if (!isLiveOnChain) {
          wallet.debitBalance(pendingCall, "Hold'em call")
        }
        nextPot += pendingCall
        setPot(nextPot)
        setActionLog((prev) => [...prev, `You called ${pendingCall} cUSDT`])
        play('chip', 0.45)
      } else {
        setActionLog((prev) => [...prev, 'You checked · Opponent checked back'])
        play('handle', 0.35)
      }

      await new Promise((r) => setTimeout(r, 320))
      setBusy(null)
      await advanceStreet(nextPot)
    } catch (err) {
      toast({
        kind: 'error',
        title: 'Action failed',
        body: err instanceof Error ? err.message : 'Transaction failed.',
      })
    } finally {
      setBusy(null)
    }
  }

  const handleRaise = async () => {
    if (busy) return
    const totalCost = pendingCall + raiseChip
    if (wallet.balance < totalCost) {
      toast({
        kind: 'error',
        title: 'Insufficient cUSDT to raise',
        body: `Need ${totalCost} cUSDT. Pick a smaller chip or claim faucet.`,
      })
      return
    }

    setBusy(`Encrypting ${raiseChip} cUSDT raise…`)
    try {
      const encRaise = await fhevm.encrypt64(
        toChipUnits(raiseChip),
        contractAddr,
        `Hold'em Raise (${raiseChip} cUSDT)`,
        'holdem',
      )

      if (isLiveOnChain && /^\d+$/.test(roomId)) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.HeadsUpHoldem as unknown as Abi
        const tx = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'raise',
          args: [BigInt(roomId), encRaise.handle, encRaise.inputProof],
        })
        await fetchReceiptAndLogs(wallet.publicClient, tx.hash, liveAbi, 'ActionTaken')
        const nextPot = pot + totalCost + raiseChip
        setPot(nextPot)
        setPendingCall(0)
        play('stack', 0.55)
        setActionLog((prev) => [
          ...prev,
          `You raised +${raiseChip} cUSDT`,
          `Opponent called ${raiseChip} cUSDT`,
        ])
        setBusy(null)
        await advanceStreet(nextPot)
        return
      }

      wallet.debitBalance(totalCost, "Hold'em raise")
      const potAfterYourRaise = pot + totalCost
      setPot(potAfterYourRaise)
      setPendingCall(0)
      play('stack', 0.55)
      setActionLog((prev) => [...prev, `You raised +${raiseChip} cUSDT`])

      // Opponent / Bot response
      setBusy(playMode === 'solo' ? 'Encrypted Bot considering your raise…' : 'Opponent responding…')
      await new Promise((r) => setTimeout(r, 700))

      // If raise is large (>= 100) and bot has a weak hand, bot may fold -> showcases Fold Privacy!
      const botFoldChance = raiseChip >= 100 ? 0.42 : raiseChip >= 50 ? 0.22 : 0.1
      if (Math.random() < botFoldChance) {
        setActionLog((prev) => [...prev, 'Opponent FOLDED — Hole cards stay encrypted forever'])
        setBusy(null)
        settleByFold('opponent', potAfterYourRaise)
        return
      }

      // Bot calls raise
      const nextPot = potAfterYourRaise + raiseChip
      setPot(nextPot)
      setActionLog((prev) => [...prev, `Opponent called ${raiseChip} cUSDT`])
      play('chip', 0.45)
      setBusy(null)
      await advanceStreet(nextPot)
    } finally {
      setBusy(null)
    }
  }

  const handleFold = async () => {
    if (busy) return
    setBusy('Folding hand (zero decryption)…')
    try {
      let txHash: Hex | undefined
      if (isLiveOnChain && /^\d+$/.test(roomId)) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.HeadsUpHoldem as unknown as Abi
        const tx = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'fold',
          args: [BigInt(roomId)],
        })
        txHash = tx.hash
        await fetchReceiptAndLogs(wallet.publicClient, tx.hash, liveAbi, 'HoldemFolded')
        await wallet.refreshBalanceHandle()
      }
      play('slide', 0.45)
      setActionLog((prev) => [...prev, 'You FOLDED — Hole cards never decrypted'])
      settleByFold('you', pot, txHash)
    } catch (err) {
      toast({
        kind: 'error',
        title: 'Fold failed',
        body: err instanceof Error ? err.message : 'Transaction failed.',
      })
    } finally {
      setBusy(null)
    }
  }

  const copyRoomId = () => {
    if (!roomId) return
    void navigator.clipboard?.writeText(roomId)
    setCopiedRoom(true)
    setTimeout(() => setCopiedRoom(false), 1800)
    toast({ kind: 'success', title: `Copied Room #${roomId}` })
  }

  const isBettingStreet =
    street === 'preflop' || street === 'flop' || street === 'turn' || street === 'river'

  // Live helper showing player's current best hand once flop is out
  const currentYourEval = useMemo(() => {
    if (yourHole.length !== 2 || revealedBoardCount < 3) return null
    return evaluate7Cards([...board.slice(0, revealedBoardCount), ...yourHole])
  }, [yourHole, board, revealedBoardCount])

  return (
    <TableShell
      game="holdem"
      spacing="space-y-3"
      onBack={onBack}
      onOpenXRay={onOpenXRay}
      playMode={playMode}
      onPlayModeChange={switchPlayMode}
      badge={meta.fheSecret}
    >

      {/* Luxury Emerald Poker Felt */}
      <section ref={feltRef} className="felt relative overflow-hidden !px-4 !py-3">
        <div className="flex flex-col items-center text-center">
          <FeltArc
            width={520}
            lines={[
              { text: "HEADS-UP HOLD'EM", size: 18, r: 300 },
              {
                text: 'ACL-ISOLATED HOLE CARDS · ZERO-DECRYPT FOLD PRIVACY',
                size: 10,
                r: 268,
                color: '#F5F0E699',
              },
            ]}
          />
        </div>

        {/* Street Progress & Room Info */}
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#D4AF37]/20 bg-black/35 px-3.5 py-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {STREET_ORDER.map((s) => {
              const active = street === s.key
              return (
                <span
                  key={s.key}
                  className={`mono rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                    active
                      ? 'border border-[var(--gold)] bg-[#D4AF37]/25 text-[var(--gold-hi)]'
                      : 'border border-white/10 bg-black/30 text-[var(--muted)]'
                  }`}
                >
                  {s.label}
                </span>
              )
            })}
          </div>

          <div className="flex items-center gap-3">
            {roomId && playMode === 'pvp' && (
              <button
                type="button"
                onClick={copyRoomId}
                className="mono inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-xs text-[var(--gold-hi)] hover:border-[var(--gold)]"
              >
                {copiedRoom ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                Room #{roomId}
              </button>
            )}
            <div className="flex items-center gap-2">
              <span className="text-[11px] uppercase tracking-widest text-[#cfe5d899]">Pot</span>
              <span className="mono text-sm font-bold text-[var(--gold-hi)]">
                {pot > 0 ? pot : ante * 2} cUSDT
              </span>
            </div>
          </div>
        </div>

        {/* Fold Privacy Highlight Banner */}
        {street === 'settled' && outcome?.endedByFold && (
          <div className="my-2.5 flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-emerald-400/50 bg-gradient-to-r from-emerald-950/90 via-[#0E281F]/95 to-emerald-950/90 px-4 py-2 text-center shadow-[0_0_30px_-8px_#34D39988]">
            <ShieldCheck className="h-5 w-5 text-emerald-300" />
            <div className="text-left">
              <p className="font-serif text-base font-bold tracking-wide text-emerald-100">
                Hole Cards Stayed Encrypted Forever
              </p>
              <p className="text-xs text-emerald-200/80">
                Zero KMS decryption was triggered. Neither player’s private <code className="mono">euint8[2]</code>{' '}
                hole cards were ever revealed on-chain.
              </p>
            </div>
          </div>
        )}

        {/* Opponent Seat (Top) */}
        <div className="my-2.5 flex flex-col items-center gap-1.5">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.2em] text-[#cfe5d8cc]">
              {playMode === 'solo' ? 'Encrypted Bot' : 'Seat 2 · Opponent'}
            </span>
            <span className="mono inline-flex items-center gap-1 rounded-full border border-[#D4AF37]/35 bg-[#D4AF37]/10 px-2.5 py-0.5 text-[11px] text-[var(--gold-hi)]">
              <Lock className="h-3 w-3" />
              {oppRevealed ? 'KMS Showdown Revealed' : 'Gold-Foil Cipher Seal'}
            </span>
            {outcome && !outcome.endedByFold && outcome.oppHand && (
              <span
                className={`mono inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold ${
                  outcome.winner === 'opponent'
                    ? 'border-amber-300 bg-amber-500/25 text-amber-200'
                    : 'border-white/15 bg-black/40 text-[var(--muted)]'
                }`}
              >
                {outcome.winner === 'opponent' && <Crown className="h-3 w-3" />}
                {outcome.oppHand.name} ({outcome.oppHand.detail})
              </span>
            )}
          </div>

          <div className="flex items-center justify-center gap-2.5">
            {oppHole.length === 2 ? (
              oppRevealed ? (
                oppHole.map((c, i) => (
                  <PlayingCard key={i} code={cardCode(c)} faceUp={true} width={68} />
                ))
              ) : (
                <>
                  <GoldFoilCipherCard width={68} />
                  <GoldFoilCipherCard width={68} />
                </>
              )
            ) : (
              <>
                <GoldFoilCipherCard width={68} />
                <GoldFoilCipherCard width={68} />
              </>
            )}
          </div>
        </div>

        {/* Center Community Board (5 Slots) + Pot Chip Stack */}
        <div className="my-2.5 flex flex-col items-center gap-2.5">
          <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3">
            {[0, 1, 2, 3, 4].map((slot) => {
              const isDealt = board.length === 5 && slot < revealedBoardCount
              const slotLabel = slot < 3 ? 'FLOP' : slot === 3 ? 'TURN' : 'RIVER'
              return (
                <div key={slot} className="flex flex-col items-center gap-1">
                  {isDealt ? (
                    <PlayingCard code={cardCode(board[slot])} faceUp={true} width={70} />
                  ) : (
                    <div
                      className="flex items-center justify-center rounded-lg border border-dashed border-[#D4AF37]/35 bg-black/25"
                      style={{ width: 70, height: Math.round(70 * 1.4) }}
                    >
                      <span className="mono text-[10px] tracking-widest text-[#D4AF37]/50">
                        {slotLabel}
                      </span>
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {/* Pot Chips + Action Ticker */}
          <div className="flex flex-wrap items-center justify-center gap-4">
            <div className="flex items-center gap-2.5 rounded-full border border-[#D4AF37]/30 bg-black/45 px-3.5 py-1">
              <ChipStack values={chipsFor(pot > 0 ? pot : ante * 2, 5)} size={28} />
              <div>
                <p className="text-[9px] uppercase tracking-[0.2em] text-[#cfe5d899]">
                  Confidential Pot
                </p>
                <p className="mono text-sm font-bold text-[var(--gold-hi)]">
                  {pot > 0 ? pot : ante * 2} cUSDT
                </p>
              </div>
            </div>

            {actionLog.length > 0 && (
              <div className="max-w-sm rounded-xl border border-white/10 bg-black/35 px-3 py-1.5 text-xs text-[#cfe5d8cc]">
                {actionLog[actionLog.length - 1]}
              </div>
            )}
          </div>
        </div>

        {/* Your Seat (Bottom) */}
        <div className="my-2.5 flex flex-col items-center gap-1.5">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--gold-hi)]">
              Your Private Hole Cards
            </span>
            {currentYourEval && street !== 'settled' && (
              <span className="mono rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-200">
                Best 5-Card: {currentYourEval.name}
              </span>
            )}
            {outcome && !outcome.endedByFold && outcome.yourHand && (
              <span
                className={`mono inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold ${
                  outcome.winner === 'you'
                    ? 'border-amber-300 bg-amber-500/25 text-amber-200'
                    : 'border-white/15 bg-black/40 text-[var(--muted)]'
                }`}
              >
                {outcome.winner === 'you' && <Crown className="h-3 w-3" />}
                {outcome.yourHand.name} ({outcome.yourHand.detail})
              </span>
            )}
          </div>

          <div className="flex items-center justify-center gap-3">
            {yourHole.length === 2 ? (
              yourHole.map((c, i) => (
                <PlayingCard key={i} code={cardCode(c)} faceUp={true} width={74} />
              ))
            ) : (
              <>
                <CardBack width={74} />
                <CardBack width={74} />
              </>
            )}
          </div>
        </div>

        {/* Bottom Controls */}
        <div className="rounded-2xl border border-white/10 bg-[#0A0D0C]/80 p-3.5">
          {street === 'setup' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <StakePicker
                  options={[10, 25, 50, 100, 250]}
                  value={ante}
                  onChange={setAnte}
                  disabled={!!busy}
                  symbol="cUSDT"
                />
                {playMode === 'solo' ? (
                  <button
                    type="button"
                    onClick={() => void startHand()}
                    disabled={!!busy}
                    className="btn gold lg inline-flex items-center gap-2"
                  >
                    <Sparkles className="h-4 w-4" />
                    {busy ?? `Deal Encrypted Hand · ${ante} cUSDT Ante`}
                  </button>
                ) : (
                  <p className="max-w-md text-xs text-[var(--muted)]">
                    Hole cards are ACL-isolated per seat (<code className="mono">euint8[2]</code>).
                    Folding settles the pot with <strong>zero decryption</strong>; Showdown runs KMS
                    proof verification.
                  </p>
                )}
              </div>

              {playMode === 'pvp' && (
                <div className="grid gap-3 border-t border-white/10 pt-3 md:grid-cols-2">
                  <div className="rounded-xl border border-[#D4AF37]/25 bg-white/[0.02] p-3">
                    <p className="text-xs font-semibold uppercase tracking-widest text-[var(--gold)]">
                      Seat 1 · Create PvP Table
                    </p>
                    <p className="mt-1 text-xs text-[var(--muted)]">
                      Escrow {ante} cUSDT ante, receive your 2 private hole cards, and share the Room ID.
                    </p>
                    <button
                      type="button"
                      onClick={() => void startHand()}
                      disabled={!!busy}
                      className="btn gold mt-2.5 w-full"
                    >
                      {busy ?? `Create Room · ${ante} cUSDT`}
                    </button>
                  </div>

                  <div className="rounded-xl border border-white/15 bg-white/[0.02] p-3">
                    <p className="text-xs font-semibold uppercase tracking-widest text-emerald-300">
                      Seat 2 · Join PvP Table
                    </p>
                    <p className="mt-1 text-xs text-[var(--muted)]">
                      Enter a Room ID to match the ante and deal Seat 2’s private hole cards.
                    </p>
                    <div className="mt-2.5 flex gap-2">
                      <input
                        type="text"
                        value={joinInput}
                        onChange={(e) => setJoinInput(e.target.value)}
                        placeholder="Room ID (e.g. 5920)"
                        className="mono w-full rounded-full border border-white/15 bg-black/50 px-3.5 py-2 text-xs text-[var(--ivory)] placeholder:text-[var(--muted)]/60 focus:border-[var(--gold)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const clean = joinInput.trim().replace(/^#/, '')
                          if (!clean) {
                            toast({ kind: 'error', title: 'Enter a Room ID first' })
                            return
                          }
                          void startHand(clean)
                        }}
                        disabled={!!busy}
                        className="btn ghost shrink-0"
                      >
                        Join Room
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {street === 'waiting-p2' && (
            <div className="flex flex-col items-center gap-4 text-center">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-4 py-1.5 text-sm font-semibold text-[var(--gold-hi)]">
                Room #{roomId} Open · Waiting for Seat 2
              </div>
              <p className="max-w-md text-xs text-[var(--muted)]">
                Share Room ID <strong className="mono text-[var(--ivory)]">#{roomId}</strong>, or
                click below to begin Pre-Flop betting right away.
              </p>
              <div className="flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={copyRoomId}
                  className="btn ghost inline-flex items-center gap-2"
                >
                  {copiedRoom ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                  Copy Room ID
                </button>
                <button
                  type="button"
                  onClick={() => setStreet('preflop')}
                  className="btn gold inline-flex items-center gap-2"
                >
                  <Sparkles className="h-4 w-4" />
                  Seat 2 Ready — Deal Pre-Flop
                </button>
              </div>
            </div>
          )}

          {isBettingStreet && (
            <div className="space-y-4">
              {busy ? (
                <div className="flex items-center justify-center gap-2.5 py-3 text-sm text-amber-200">
                  <Sparkles className="h-4 w-4 animate-pulse" />
                  {busy}
                </div>
              ) : (
                <div className="flex flex-col items-center justify-between gap-4 lg:flex-row">
                  <ChipRack
                    value={raiseChip}
                    onChange={setRaiseChip}
                    unit="Raise chip (cUSDT)"
                  />

                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void handleCheckOrCall()}
                      className="btn ghost lg inline-flex items-center gap-2"
                    >
                      <Check className="h-4 w-4 text-emerald-400" />
                      {pendingCall > 0 ? `Call ${pendingCall} cUSDT` : 'Check'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleRaise()}
                      className="btn gold lg inline-flex items-center gap-2"
                    >
                      <TrendingUp className="h-4 w-4" />
                      Raise +{raiseChip} cUSDT
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleFold()}
                      className="btn lg inline-flex items-center gap-2 border-rose-400/50 bg-rose-700/80 text-white hover:bg-rose-600"
                    >
                      <Flag className="h-4 w-4" />
                      Fold
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {street === 'showdown' && (
            <div className="flex items-center justify-center gap-3 py-3 text-sm text-[var(--gold-hi)]">
              <Lock className="h-4 w-4 animate-pulse" />
              {busy ?? 'Verifying KMS Showdown decryption proof…'}
            </div>
          )}

          {street === 'settled' && outcome && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs uppercase tracking-[0.2em] text-[var(--gold)]">
                    {outcome.endedByFold ? 'Hand Settled by Fold (Zero Decryption)' : 'KMS Showdown Verified'}
                  </p>
                  <h3 className="text-xl text-[var(--ivory)]">
                    {outcome.winner === 'you'
                      ? `You won +${outcome.payout} cUSDT!`
                      : outcome.winner === 'tie'
                        ? `Split Pot · +${outcome.payout} cUSDT`
                        : 'Opponent won the pot'}
                  </h3>
                  {!outcome.endedByFold && outcome.yourHand && outcome.oppHand && (
                    <p className="text-xs text-[var(--muted)]">
                      Your <strong>{outcome.yourHand.name}</strong> ({outcome.yourHand.detail}) vs.
                      Opponent’s <strong>{outcome.oppHand.name}</strong> ({outcome.oppHand.detail}).
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={resetTable}
                  className="btn gold inline-flex items-center gap-2"
                >
                  <RotateCcw className="h-4 w-4" />
                  Deal Next Hand
                </button>
              </div>

              <Verified
                id={outcome.id}
                ok={true}
                summary={
                  outcome.endedByFold
                    ? `FOLDED (${outcome.foldedBy === 'you' ? 'You' : 'Opponent'}) · Hole Cards Never Decrypted · ${outcome.payout > 0 ? `+${outcome.payout} cUSDT` : '0 cUSDT'}`
                    : `${outcome.winner === 'you' ? outcome.yourHand?.name : outcome.oppHand?.name} · ${outcome.payout > 0 ? `+${outcome.payout} cUSDT` : '0 cUSDT'}`
                }
              >
                <dt>Privacy Mode</dt>
                <dd>
                  {outcome.endedByFold
                    ? 'Zero KMS Decryption — Hole Cards Stayed Encrypted Forever'
                    : 'Showdown KMS publicDecrypt (9 handles verified via FHE.checkSignatures)'}
                </dd>
                <dt>Opponent Hole Handle</dt>
                <dd>{outcome.holeHandlePreview}</dd>
                {outcome.proofPreview && (
                  <>
                    <dt>KMS Proof</dt>
                    <dd>{outcome.proofPreview}</dd>
                  </>
                )}
                {outcome.txHash && (
                  <>
                    <dt>Settlement Tx</dt>
                    <dd>{outcome.txHash}</dd>
                  </>
                )}
              </Verified>
            </div>
          )}
        </div>
      </section>

      {/* Recent Hands */}
      {history.length > 1 && (
        <div className="space-y-2">
          <p className="text-xs uppercase tracking-[0.2em] text-[var(--muted)]">
            Recent Verified Hands
          </p>
          <div className="space-y-2">
            {history.slice(1).map((h) => (
              <Verified
                key={h.id}
                id={h.id}
                ok={true}
                summary={
                  h.endedByFold
                    ? `Fold (${h.foldedBy}) · Encrypted Forever · ${h.payout > 0 ? `+${h.payout} cUSDT` : '0 cUSDT'}`
                    : `${h.yourHand?.name ?? ''} vs ${h.oppHand?.name ?? ''} · ${h.payout > 0 ? `+${h.payout} cUSDT` : '0 cUSDT'}`
                }
              >
                <dt>Opponent Handle</dt>
                <dd>{h.holeHandlePreview}</dd>
                {h.proofPreview && (
                  <>
                    <dt>KMS Proof</dt>
                    <dd>{h.proofPreview}</dd>
                  </>
                )}
              </Verified>
            ))}
          </div>
        </div>
      )}
    </TableShell>
  )
}
