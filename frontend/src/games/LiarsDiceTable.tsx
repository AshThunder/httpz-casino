import {
  AlertTriangle,
  Check,
  Copy,
  Dices,
  Eye,
  Lock,
  RotateCcw,
  Sparkles,
} from 'lucide-react'
import React, { useMemo, useRef, useState } from 'react'
import type { Abi, Hex } from 'viem'
import {
  ChipStack,
  FeltArc,
  StakePicker,
  Verified,
  type Guide,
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

const LIARS_GUIDE: Guide = {
  title: "Liar's Dice",
  fair: 'All 10 dice are rolled on-chain via FHE randomness (euint8[5] per cup). Your 5 dice are ACL-granted solely to your wallet; opponent dice remain FHE.allowThis only until LIAR is called.',
  steps: [
    [
      'Roll & Lift Cup',
      'Lock your stake to roll 5 encrypted dice under each cup. Click Lift Cup (userDecrypt) to privately view your 5 dice.',
    ],
    [
      'Raise the Bid',
      'Bid a higher quantity (1–10) or same quantity with a higher face (1–6) of total matching dice across both cups.',
    ],
    [
      'Call LIAR!',
      'Challenge a bluff to run homomorphic counting (FHE.eq + FHE.add) and KMS publicDecrypt across all 10 dice.',
    ],
  ],
}

type Phase = 'setup' | 'waiting-p2' | 'active' | 'revealing' | 'settled'
type Actor = 'you' | 'opponent'

interface BidEntry {
  by: Actor
  qty: number
  face: number
}

interface LiarsVerification {
  id: string
  challengedQty: number
  challengedFace: number
  onesWild: boolean
  totalMatching: number
  bidWasValid: boolean
  challenger: Actor
  playerWon: boolean
  payout: number
  p1Dice: number[]
  p2Dice: number[]
  countHandle: Hex
  proofPreview: string
  txHash?: Hex
}

const PIP_POSITIONS: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [
    [28, 28],
    [72, 72],
  ],
  3: [
    [28, 28],
    [50, 50],
    [72, 72],
  ],
  4: [
    [28, 28],
    [72, 28],
    [28, 72],
    [72, 72],
  ],
  5: [
    [28, 28],
    [72, 28],
    [50, 50],
    [28, 72],
    [72, 72],
  ],
  6: [
    [28, 24],
    [72, 24],
    [28, 50],
    [72, 50],
    [28, 76],
    [72, 76],
  ],
}

function ObsidianDie({
  value,
  sealed = false,
  highlighted = false,
  wildHighlight = false,
  size = 64,
}: {
  value: number
  sealed?: boolean
  highlighted?: boolean
  wildHighlight?: boolean
  size?: number
}) {
  const pips = PIP_POSITIONS[value] ?? PIP_POSITIONS[1]
  return (
    <div
      className={`relative flex flex-col items-center transition-all duration-300 ${
        highlighted ? 'scale-110 -translate-y-1' : ''
      }`}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 100 100"
        className={`drop-shadow-[0_10px_14px_rgba(0,0,0,0.65)] ${
          highlighted
            ? 'drop-shadow-[0_0_16px_rgba(212,175,55,0.75)]'
            : ''
        }`}
        aria-label={sealed ? 'Sealed encrypted die' : `Die showing ${value}`}
      >
        <defs>
          <linearGradient id={`die-bg-${sealed ? 's' : 'o'}-${value}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={sealed ? '#1A1F1D' : '#1E2320'} />
            <stop offset="100%" stopColor="#090C0B" />
          </linearGradient>
          <linearGradient id="die-gold" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FFF0B8" />
            <stop offset="50%" stopColor="#D4AF37" />
            <stop offset="100%" stopColor="#8C6D1F" />
          </linearGradient>
        </defs>
        <rect
          x="5"
          y="5"
          width="90"
          height="90"
          rx="18"
          fill={`url(#die-bg-${sealed ? 's' : 'o'}-${value})`}
          stroke={highlighted ? '#F2DC91' : sealed ? '#D4AF3766' : '#D4AF37AA'}
          strokeWidth={highlighted ? 4 : 2.2}
        />
        <rect
          x="12"
          y="12"
          width="76"
          height="76"
          rx="12"
          fill="none"
          stroke={highlighted ? '#F2DC9166' : '#D4AF3725'}
          strokeWidth="1.2"
        />
        {sealed ? (
          <>
            <circle cx="50" cy="50" r="22" fill="#D4AF3714" stroke="#D4AF3755" strokeWidth="1.2" />
            <text
              x="50"
              y="60"
              textAnchor="middle"
              fontFamily="var(--font-display), serif"
              fontWeight="700"
              fontSize="34"
              fill="#D4AF37"
            >
              ?
            </text>
          </>
        ) : (
          pips.map(([cx, cy], idx) => (
            <circle
              key={idx}
              cx={cx}
              cy={cy}
              r={value === 1 ? 11 : 7.8}
              fill={highlighted ? '#FFF0B8' : 'url(#die-gold)'}
              stroke="#4A360A"
              strokeWidth="1"
            />
          ))
        )}
      </svg>
      {highlighted && (
        <span className="mono mt-1 rounded-full border border-amber-300/70 bg-amber-500/25 px-2 py-0.5 text-[10px] font-bold text-amber-200">
          {wildHighlight ? 'WILD' : 'MATCH'}
        </span>
      )}
    </div>
  )
}

function rollFiveDice(): number[] {
  return Array.from({ length: 5 }, () => 1 + Math.floor(Math.random() * 6))
}

function isStrictlyHigher(qty: number, face: number, prev: BidEntry | null): boolean {
  if (!prev) return qty >= 1 && qty <= 10 && face >= 1 && face <= 6
  return qty > prev.qty || (qty === prev.qty && face > prev.face)
}

function nextLegalBid(prev: BidEntry): { qty: number; face: number } {
  if (prev.face < 6) return { qty: prev.qty, face: prev.face + 1 }
  return { qty: Math.min(10, prev.qty + 1), face: 1 }
}

export const LiarsDiceTable: React.FC<GameTableProps> = ({
  wallet,
  fhevm,
  onBack,
  onOpenXRay,
}) => {
  const meta = getGameMeta('liars-dice')
  const contractAddr = getGameContractAddress('liars-dice')
  const isLiveOnChain = !wallet.isSimulationMode && !isZeroAddress(contractAddr)

  const [playMode, setPlayMode] = useState<PlayMode>('solo')
  const [stake, setStake] = useState<number>(25)
  const [onesWild, setOnesWild] = useState<boolean>(false)
  const [phase, setPhase] = useState<Phase>('setup')

  // PvP room state
  const [roomId, setRoomId] = useState<string>('')
  const [joinInput, setJoinInput] = useState<string>('')
  const [copiedRoom, setCopiedRoom] = useState(false)

  // Dice & encrypted handles
  const [yourDice, setYourDice] = useState<number[]>([1, 2, 3, 4, 5])
  const [oppDice, setOppDice] = useState<number[]>([1, 2, 3, 4, 5])
  const [yourHandles, setYourHandles] = useState<Hex[]>([])
  const [oppHandles, setOppHandles] = useState<Hex[]>([])
  const [cupPeeked, setCupPeeked] = useState(false)
  const [oppRevealed, setOppRevealed] = useState(false)

  // Bidding state
  const [bids, setBids] = useState<BidEntry[]>([])
  const [selQty, setSelQty] = useState<number>(2)
  const [selFace, setSelFace] = useState<number>(4)
  const [turn, setTurn] = useState<Actor>('you')
  const [busy, setBusy] = useState<string | null>(null)
  const [verification, setVerification] = useState<LiarsVerification | null>(null)
  const { entries: history, addEntry: addHistory } = useVerifiedLedger<LiarsVerification>(6)
  const [roundCounter, setRoundCounter] = useState(1)

  const feltRef = useRef<HTMLElement>(null)

  const lastBid = bids.length > 0 ? bids[bids.length - 1] : null
  const bidIsValidSelection = useMemo(
    () => isStrictlyHigher(selQty, selFace, lastBid),
    [selQty, selFace, lastBid],
  )

  const resetTable = () => {
    setPhase('setup')
    setCupPeeked(false)
    setOppRevealed(false)
    setBids([])
    setSelQty(2)
    setSelFace(4)
    setTurn('you')
    setBusy(null)
    setVerification(null)
    setRoomId('')
  }

  const switchPlayMode = (next: PlayMode) => {
    if (phase !== 'setup' && phase !== 'settled') {
      toast({
        kind: 'info',
        title: 'Finish current match first',
        body: 'Complete or reset the current cup before switching modes.',
      })
      return
    }
    setPlayMode(next)
    resetTable()
  }

  const startMatch = async (joiningRoomId?: string) => {
    if (wallet.balance < stake) {
      toast({
        kind: 'error',
        title: 'Insufficient cUSDT balance',
        body: 'Claim +1,000 cUSDT from the header faucet or pick a smaller stake.',
      })
      return
    }

    setBusy('Rolling 10 encrypted dice under FHE…')
    setVerification(null)
    setCupPeeked(false)
    setOppRevealed(false)
    setBids([])
    setSelQty(2)
    setSelFace(4)
    setTurn('you')

    try {
      const encStake = await fhevm.encrypt64(
        toChipUnits(stake),
        contractAddr,
        `Liar's Dice Stake (${stake} cUSDT)`,
        'liars-dice',
      )

      let assignedRoom: string

      if (isLiveOnChain) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.LiarsDice as unknown as Abi

        let matchId: bigint
        let createTxHash: Hex
        if (joiningRoomId && /^\d+$/.test(joiningRoomId)) {
          matchId = BigInt(joiningRoomId)
          const tx = await wallet.writeGameTx({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'joinMatch',
            args: [matchId],
          })
          createTxHash = tx.hash
          await fetchReceiptAndLogs(wallet.publicClient, tx.hash, liveAbi, 'MatchJoined')
        } else {
          const tx = await wallet.writeGameTx({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'createMatch',
            args: [encStake.handle, encStake.inputProof, playMode === 'solo'],
          })
          createTxHash = tx.hash
          const { args: createdArgs } = await fetchReceiptAndLogs<{ matchId: bigint }>(
            wallet.publicClient,
            tx.hash,
            liveAbi,
            'MatchCreated',
          )
          if (!createdArgs?.matchId) {
            throw new Error('Could not parse MatchCreated matchId from Sepolia receipt.')
          }
          matchId = createdArgs.matchId
        }

        assignedRoom = matchId.toString()

        const mh = (await wallet.publicClient.readContract({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'getMatchHandles',
          args: [matchId],
        })) as readonly [Hex, Hex, readonly Hex[], readonly Hex[], Hex, Hex]

        const p1Handles = [...mh[2]] as Hex[]
        const p2Handles = [...mh[3]] as Hex[]
        setYourHandles(p1Handles)
        setOppHandles(p2Handles)
        setYourDice([1, 2, 3, 4, 5])
        setOppDice([1, 2, 3, 4, 5])

        p1Handles.forEach((h, i) => {
          wallet.recordCiphertext({
            label: `Your Die #${i + 1} (ACL: You Only)`,
            category: 'liars-dice',
            handle: h,
            fheType: 'euint8',
            txHash: createTxHash,
            contractAddress: contractAddr,
          })
        })
        p2Handles.forEach((h, i) => {
          wallet.recordCiphertext({
            label: `Opponent Die #${i + 1} (allowThis Only)`,
            category: 'liars-dice',
            handle: h,
            fheType: 'euint8',
            txHash: createTxHash,
            contractAddress: contractAddr,
          })
        })
      } else {
        const p1Roll = rollFiveDice()
        const p2Roll = rollFiveDice()
        setYourDice(p1Roll)
        setOppDice(p2Roll)

        // Seal player's 5 dice (ACL: Player Only) and opponent's 5 dice (FHE.allowThis only)
        const p1Enc = await Promise.all(
          p1Roll.map((d, i) =>
            fhevm.encrypt8(d, contractAddr, `Your Die #${i + 1} (ACL: You Only)`, 'liars-dice'),
          ),
        )
        const p2Enc = await Promise.all(
          p2Roll.map((d, i) =>
            fhevm.encrypt8(d, contractAddr, `Opponent Die #${i + 1} (allowThis Only)`, 'liars-dice'),
          ),
        )

        setYourHandles(p1Enc.map((x) => x.handle))
        setOppHandles(p2Enc.map((x) => x.handle))
        wallet.debitBalance(stake, "Liar's Dice stake")
        assignedRoom = joiningRoomId ?? String(Math.floor(1000 + Math.random() * 9000))
      }

      play('shake', 0.6)
      setTimeout(() => play('throw', 0.5), 240)

      setRoomId(assignedRoom)

      if (playMode === 'pvp' && !joiningRoomId) {
        setPhase('waiting-p2')
        toast({
          kind: 'success',
          title: `PvP Room #${assignedRoom} Created`,
          body: 'Share the Room ID or click Opponent Ready to start bidding.',
        })
      } else {
        setPhase('active')
        toast({
          kind: 'success',
          title: '10 Encrypted Dice Rolled',
          body: 'Click Lift Cup (userDecrypt) to privately view your 5 dice.',
        })
      }
    } finally {
      setBusy(null)
    }
  }

  const handleLiftCup = async () => {
    if (cupPeeked || yourHandles.length !== 5) return
    setBusy('Decrypting your 5 dice via userDecrypt…')
    try {
      const decryptedDice = await Promise.all(
        yourHandles.map(async (h, idx) => {
          const val = isLiveOnChain
            ? await fhevm.userDecrypt(h, contractAddr)
            : await fhevm.userDecrypt(h, contractAddr, yourDice[idx])
          const face = Math.max(1, Math.min(6, Number(val)))
          wallet.updateCiphertextDecryption(h, `Die #${idx + 1}: ${face} (Private Cup)`)
          return face
        }),
      )
      setYourDice(decryptedDice)
      setCupPeeked(true)
      play('handle', 0.45)
      toast({
        kind: 'success',
        title: 'Your Cup Decrypted Privately',
        body: `You hold [${decryptedDice.join(', ')}]. Opponent’s 5 dice remain FHE-sealed.`,
      })
    } finally {
      setBusy(null)
    }
  }

  const executeLiarReveal = async (
    challenger: Actor,
    challengedBid: BidEntry,
    alreadyCalledOnChain = false,
  ) => {
    setPhase('revealing')
    setBusy('Running homomorphic count (FHE.eq + FHE.add) & KMS publicDecrypt…')

    try {
      let finalP1Dice = yourDice
      let finalP2Dice = oppDice
      let totalMatching: number
      let bidWasValid: boolean
      let countHandle: Hex
      let proofPreview: string
      let settleTxHash: Hex | undefined

      if (isLiveOnChain && /^\d+$/.test(roomId)) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.LiarsDice as unknown as Abi
        const matchId = BigInt(roomId)

        if (!alreadyCalledOnChain) {
          const callTx = await wallet.writeGameTx({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'callLiar',
            args: [matchId],
          })
          await fetchReceiptAndLogs(wallet.publicClient, callTx.hash, liveAbi, 'LiarCalled')
        }

        const decryptHandles = (await wallet.publicClient.readContract({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'getPublicDecryptHandles',
          args: [matchId],
        })) as readonly Hex[]

        setBusy('Awaiting Zama KMS threshold proof…')
        const pub = await pollPublicDecrypt(fhevm.publicDecrypt, decryptHandles, undefined, {
          onAttempt: (attempt, max) => {
            setBusy(`Awaiting Zama KMS threshold proof… (${attempt}/${max})`)
          },
        })

        finalP1Dice = decryptHandles.slice(0, 5).map((h) => Math.max(1, Math.min(6, Number(pub.clearValues[h] ?? 1))))
        finalP2Dice = decryptHandles.slice(5, 10).map((h) => Math.max(1, Math.min(6, Number(pub.clearValues[h] ?? 1))))
        totalMatching = Number(pub.clearValues[decryptHandles[10]] ?? 0)
        const rawValid = pub.clearValues[decryptHandles[11]]
        bidWasValid = rawValid === true || rawValid === 1n || rawValid === '1'
        countHandle = decryptHandles[10]
        proofPreview = shortHex(pub.decryptionProof, 14, 10)

        setBusy('Settling match on-chain via settleMatch()…')
        const settleTx = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'settleMatch',
          args: [matchId, pub.abiEncodedClearValues, pub.decryptionProof],
        })
        settleTxHash = settleTx.hash
        await fetchReceiptAndLogs(wallet.publicClient, settleTx.hash, liveAbi, 'LiarsDiceSettled')
        await wallet.refreshBalanceHandle()

        setYourDice(finalP1Dice)
        setOppDice(finalP2Dice)

        oppHandles.forEach((h, i) => {
          wallet.updateCiphertextDecryption(h, `Die #${i + 1}: ${finalP2Dice[i]} (KMS Reveal)`)
        })
        wallet.recordCiphertext({
          label: `Homomorphic Count (Face ${challengedBid.face})`,
          category: 'liars-dice',
          handle: countHandle,
          fheType: 'euint8',
          decryptedValue: `${totalMatching} matching (Bid ${challengedBid.qty}×${challengedBid.face} was ${bidWasValid ? 'VALID' : 'A LIE'})`,
          txHash: settleTxHash,
          contractAddress: contractAddr,
        })
      } else {
        const matchesFace = (d: number) =>
          d === challengedBid.face || (onesWild && challengedBid.face !== 1 && d === 1)

        totalMatching =
          yourDice.filter(matchesFace).length + oppDice.filter(matchesFace).length
        bidWasValid = totalMatching >= challengedBid.qty

        const countEnc = await fhevm.encrypt8(
          totalMatching,
          contractAddr,
          `Homomorphic Count (Face ${challengedBid.face}${onesWild ? ' + 1s Wild' : ''})`,
          'liars-dice',
        )

        const allHandles: Hex[] = [...yourHandles, ...oppHandles, countEnc.handle]
        const allFallbacks: (number | boolean)[] = [...yourDice, ...oppDice, totalMatching]
        const pub = await fhevm.publicDecrypt(allHandles, allFallbacks)
        countHandle = countEnc.handle
        proofPreview = shortHex(pub.decryptionProof, 14, 10)

        oppHandles.forEach((h, i) => {
          wallet.updateCiphertextDecryption(h, `Die #${i + 1}: ${oppDice[i]} (KMS Reveal)`)
        })
        wallet.updateCiphertextDecryption(
          countEnc.handle,
          `${totalMatching} matching (Bid ${challengedBid.qty}×${challengedBid.face} was ${bidWasValid ? 'VALID' : 'A LIE'})`,
        )
      }

      await new Promise((r) => setTimeout(r, 400))
      play('throw', 0.65)
      setCupPeeked(true)
      setOppRevealed(true)

      const winner: Actor = bidWasValid ? challengedBid.by : challenger
      const playerWon = winner === 'you'
      const pot = stake * 2

      if (playerWon) {
        if (!isLiveOnChain) {
          wallet.creditBalance(pot, "Liar's Dice pot win")
        }
        celebrate(pot, feltRef.current, { label: 'Liar caught — You win!', symbol: 'cUSDT' })
      } else {
        toast({
          kind: 'info',
          title: bidWasValid ? 'The bid held up!' : 'Caught bluffing!',
          body: `Table had ${totalMatching} matching ${challengedBid.face}s vs. bid of ${challengedBid.qty}.`,
        })
      }

      const rec: LiarsVerification = {
        id: `LD-${String(roundCounter).padStart(3, '0')}`,
        challengedQty: challengedBid.qty,
        challengedFace: challengedBid.face,
        onesWild,
        totalMatching,
        bidWasValid,
        challenger,
        playerWon,
        payout: playerWon ? pot : 0,
        p1Dice: finalP1Dice,
        p2Dice: finalP2Dice,
        countHandle,
        proofPreview,
        txHash: settleTxHash,
      }

      setRoundCounter((c) => c + 1)
      setVerification(rec)
      addHistory(rec)
      setPhase('settled')
    } catch (err) {
      setPhase('active')
      toast({
        kind: 'error',
        title: "Liar's Dice reveal failed",
        body: err instanceof Error ? err.message : 'KMS reveal or settlement failed.',
      })
    } finally {
      setBusy(null)
    }
  }

  const handlePlaceBid = async () => {
    if (!bidIsValidSelection || phase !== 'active' || turn !== 'you') return

    const playerBid: BidEntry = { by: 'you', qty: selQty, face: selFace }
    setBids((prev) => [...prev, playerBid])
    play('chip', 0.45)

    if (isLiveOnChain && /^\d+$/.test(roomId)) {
      setTurn('opponent')
      setBusy('Submitting placeBid() on Sepolia…')
      try {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.LiarsDice as unknown as Abi
        const tx = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'placeBid',
          args: [BigInt(roomId), selQty, selFace],
        })
        const { logs: liarLogs } = await fetchReceiptAndLogs(
          wallet.publicClient,
          tx.hash,
          liveAbi,
          'LiarCalled',
        )
        if (liarLogs.length > 0) {
          setBusy(null)
          toast({
            kind: 'info',
            title: 'Opponent called LIAR!',
            body: `Challenging your bid of ${selQty}× face ${selFace}.`,
          })
          await executeLiarReveal('opponent', playerBid, true)
          return
        }

        const { logs: bidLogs } = await fetchReceiptAndLogs(
          wallet.publicClient,
          tx.hash,
          liveAbi,
          'BidPlaced',
        )
        const botLog = bidLogs.find(
          (l) => String(l.args.bidder ?? '').toLowerCase() === '0x0000000000000000000000000000000000000000',
        )
        if (botLog) {
          const botBid: BidEntry = {
            by: 'opponent',
            qty: Number(botLog.args.quantity),
            face: Number(botLog.args.face),
          }
          setBids((prev) => [...prev, botBid])
          const autoNext = nextLegalBid(botBid)
          setSelQty(autoNext.qty)
          setSelFace(autoNext.face)
          play('die', 0.45)
        }
        setTurn('you')
      } catch (err) {
        setTurn('you')
        toast({
          kind: 'error',
          title: 'Bid failed',
          body: err instanceof Error ? err.message : 'Transaction failed.',
        })
      } finally {
        setBusy(null)
      }
      return
    }

    // Bot / simulated opponent responds
    setTurn('opponent')
    setBusy(playMode === 'solo' ? 'Encrypted Bot evaluating your bid…' : 'Opponent responding…')
    await new Promise((r) => setTimeout(r, 850))

    // Smart bot logic: calls LIAR if bid >= 6 or exceeds expected count significantly
    const oppMatches = oppDice.filter(
      (d) => d === selFace || (onesWild && selFace !== 1 && d === 1),
    ).length
    const expectedTotal = oppMatches + (onesWild && selFace !== 1 ? 1.67 : 0.85)
    const shouldCallLiar =
      selQty >= 6 ||
      (selQty === 10 && selFace === 6) ||
      (selQty >= Math.ceil(expectedTotal + 2.2) && Math.random() < 0.72)

    setBusy(null)
    if (shouldCallLiar) {
      toast({
        kind: 'info',
        title: 'Opponent called LIAR!',
        body: `Challenging your bid of ${selQty}× face ${selFace}.`,
      })
      await executeLiarReveal('opponent', playerBid)
      return
    }

    // Otherwise counter-bid strictly higher
    let botQty = selQty
    let botFace = selFace
    if (selFace < 6 && Math.random() < 0.55) {
      botFace = selFace + 1
    } else {
      botQty = Math.min(10, selQty + 1)
      // Favor a face the bot actually holds
      botFace = oppDice[Math.floor(Math.random() * oppDice.length)]
    }
    if (!isStrictlyHigher(botQty, botFace, playerBid)) {
      const nxt = nextLegalBid(playerBid)
      botQty = nxt.qty
      botFace = nxt.face
    }

    const botBid: BidEntry = { by: 'opponent', qty: botQty, face: botFace }
    setBids((prev) => [...prev, botBid])
    const autoNext = nextLegalBid(botBid)
    setSelQty(autoNext.qty)
    setSelFace(autoNext.face)
    setTurn('you')
    play('die', 0.45)
  }

  const handleCallLiar = async () => {
    if (!lastBid || phase !== 'active' || turn !== 'you') return
    await executeLiarReveal('you', lastBid)
  }

  const copyRoomId = () => {
    if (!roomId) return
    void navigator.clipboard?.writeText(roomId)
    setCopiedRoom(true)
    setTimeout(() => setCopiedRoom(false), 1800)
    toast({ kind: 'success', title: `Copied Room #${roomId}` })
  }

  const isMatchingDie = (val: number): boolean => {
    if (!verification) return false
    return (
      val === verification.challengedFace ||
      (verification.onesWild && verification.challengedFace !== 1 && val === 1)
    )
  }

  const isWildDie = (val: number): boolean =>
    Boolean(
      verification &&
        verification.onesWild &&
        verification.challengedFace !== 1 &&
        val === 1,
    )

  return (
    <TableShell
      game="liars-dice"
      guide={LIARS_GUIDE}
      spacing="space-y-3"
      onBack={onBack}
      onOpenXRay={onOpenXRay}
      playMode={playMode}
      onPlayModeChange={switchPlayMode}
      badge={meta.fheSecret}
    >

      {/* Main Felt Stage */}
      <section ref={feltRef} className="felt relative overflow-hidden !px-4 !py-3">
        <div className="flex flex-col items-center text-center">
          <FeltArc
            width={520}
            lines={[
              { text: "LIAR'S DICE", size: 18, r: 300 },
              {
                text: '10 ENCRYPTED DICE · HOMOMORPHIC COUNT ON CALL',
                size: 10,
                r: 268,
                color: '#F5F0E699',
              },
            ]}
          />
        </div>

        {/* Status Bar */}
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#D4AF37]/20 bg-black/35 px-3.5 py-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-400/35 bg-violet-500/15 px-2.5 py-0.5 font-semibold text-violet-200">
              <Dices className="h-3.5 w-3.5" />
              {playMode === 'solo' ? 'Solo vs. Encrypted Bot' : `2P PvP Room${roomId ? ` #${roomId}` : ''}`}
            </span>
            <button
              type="button"
              disabled={phase !== 'setup'}
              onClick={() => setOnesWild((w) => !w)}
              className={`mono rounded-full border px-2.5 py-0.5 text-[11px] transition ${
                onesWild
                  ? 'border-amber-300/60 bg-amber-500/20 text-amber-200'
                  : 'border-white/15 bg-white/5 text-[var(--muted)]'
              } disabled:cursor-default`}
              title="Toggle 1s Wild rule before rolling (on-chain contract uses exact-face matching)"
            >
              1s Wild: {onesWild ? 'ON' : 'OFF (Exact Face)'}
            </button>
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
              <span className="mono text-sm font-bold text-[var(--gold-hi)]">{stake * 2} cUSDT</span>
            </div>
          </div>
        </div>

        {/* Opponent's Cup (Top) */}
        <div className="my-2.5 rounded-2xl border border-white/10 bg-black/30 p-2.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-[0.18em] text-[#cfe5d8cc]">
                {playMode === 'solo' ? 'Encrypted Bot’s Cup' : 'Opponent’s Cup'}
              </span>
              <span className="mono inline-flex items-center gap-1 rounded-full border border-rose-400/35 bg-rose-500/15 px-2.5 py-0.5 text-[11px] text-rose-200">
                <Lock className="h-3 w-3" />
                {oppRevealed ? 'KMS Revealed' : 'FHE.allowThis only'}
              </span>
            </div>
            {lastBid && lastBid.by === 'opponent' && (
              <span className="mono rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-3 py-0.5 text-xs font-bold text-[var(--gold-hi)]">
                Bid: {lastBid.qty} × [{lastBid.face}]
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-start justify-center gap-2.5 sm:gap-4">
            {oppDice.map((die, idx) => (
              <ObsidianDie
                key={idx}
                value={die}
                sealed={!oppRevealed}
                highlighted={oppRevealed && isMatchingDie(die)}
                wildHighlight={oppRevealed && isWildDie(die)}
                size={48}
              />
            ))}
          </div>
        </div>

        {/* Center Current Bid + Pot */}
        <div className="my-2.5 flex flex-wrap items-center justify-center gap-4">
          <ChipStack values={chipsFor(stake * 2, 5)} size={34} />

          <div className="min-w-[220px] rounded-2xl border border-[#D4AF37]/35 bg-[#0D1310]/90 px-4 py-2 text-center shadow-lg">
            <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-[var(--gold)]">
              Current Table Bid
            </p>
            {lastBid ? (
              <div className="mt-0.5 flex items-center justify-center gap-2">
                <span className="mono text-xl font-bold text-[var(--ivory)]">
                  {lastBid.qty} ×
                </span>
                <ObsidianDie value={lastBid.face} size={28} />
                <span className="text-xs text-[var(--muted)]">
                  by {lastBid.by === 'you' ? 'You' : playMode === 'solo' ? 'Bot' : 'Opponent'}
                </span>
              </div>
            ) : (
              <p className="mt-0.5 text-xs text-[var(--muted)]">
                {phase === 'active' ? 'No bid yet — you open the table' : 'Roll cups to begin'}
              </p>
            )}
          </div>

          {bids.length > 0 && (
            <div className="max-w-xs space-y-1">
              <p className="text-[10px] uppercase tracking-[0.18em] text-[#cfe5d888]">Bid Trail</p>
              <div className="flex flex-wrap gap-1.5">
                {bids.slice(-4).map((b, i) => (
                  <span
                    key={i}
                    className="mono rounded-full border border-white/10 bg-black/40 px-2.5 py-0.5 text-[11px] text-[#cfe5d8cc]"
                  >
                    {b.by === 'you' ? 'You' : 'Opp'}: {b.qty}×{b.face}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Your Cup (Bottom) */}
        <div className="my-2.5 rounded-2xl border border-[#D4AF37]/30 bg-black/35 p-2.5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--gold-hi)]">
                Your Private Cup (5 Dice)
              </span>
              <span className="mono inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] text-emerald-200">
                <Eye className="h-3 w-3" />
                {cupPeeked ? 'Decrypted Privately' : 'Sealed · ACL You Only'}
              </span>
            </div>

            {phase === 'active' && !cupPeeked && (
              <button
                type="button"
                onClick={() => void handleLiftCup()}
                disabled={!!busy}
                className="btn gold sm inline-flex items-center gap-1.5"
              >
                <Eye className="h-3.5 w-3.5" />
                Lift Cup (userDecrypt)
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-start justify-center gap-2.5 sm:gap-4">
            {yourDice.map((die, idx) => (
              <ObsidianDie
                key={idx}
                value={die}
                sealed={phase === 'setup' || !cupPeeked}
                highlighted={oppRevealed && isMatchingDie(die)}
                wildHighlight={oppRevealed && isWildDie(die)}
                size={50}
              />
            ))}
          </div>
        </div>

        {/* Bottom Action Console */}
        <div className="rounded-2xl border border-white/10 bg-[#0A0D0C]/80 p-3.5">
          {phase === 'setup' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <StakePicker
                  options={[10, 25, 50, 100, 250]}
                  value={stake}
                  onChange={setStake}
                  disabled={!!busy}
                  symbol="cUSDT"
                />
                {playMode === 'solo' ? (
                  <button
                    type="button"
                    onClick={() => void startMatch()}
                    disabled={!!busy}
                    className="btn gold lg inline-flex items-center gap-2"
                  >
                    <Dices className="h-4 w-4" />
                    {busy ?? `Roll Encrypted Cups · ${stake} cUSDT`}
                  </button>
                ) : (
                  <p className="max-w-md text-xs text-[var(--muted)]">
                    Each cup rolls 5 <code className="mono">euint8</code> dice (1–6). Opponent’s dice
                    stay <code className="mono">FHE.allowThis</code> only until someone calls{' '}
                    <strong className="text-[var(--ivory)]">LIAR!</strong>
                  </p>
                )}
              </div>

              {playMode === 'pvp' && (
                <div className="grid gap-3 border-t border-white/10 pt-3 md:grid-cols-2">
                  <div className="rounded-xl border border-[#D4AF37]/25 bg-white/[0.02] p-3">
                    <p className="text-xs font-semibold uppercase tracking-widest text-[var(--gold)]">
                      Seat 1 · Create PvP Match
                    </p>
                    <p className="mt-1 text-xs text-[var(--muted)]">
                      Roll your 5 private dice and share the Room ID with Seat 2.
                    </p>
                    <button
                      type="button"
                      onClick={() => void startMatch()}
                      disabled={!!busy}
                      className="btn gold mt-2.5 w-full"
                    >
                      {busy ?? `Create Room · ${stake} cUSDT`}
                    </button>
                  </div>

                  <div className="rounded-xl border border-white/15 bg-white/[0.02] p-3">
                    <p className="text-xs font-semibold uppercase tracking-widest text-emerald-300">
                      Seat 2 · Join PvP Match
                    </p>
                    <p className="mt-1 text-xs text-[var(--muted)]">
                      Enter a Room ID to match the stake and roll Seat 2’s 5 private dice.
                    </p>
                    <div className="mt-2.5 flex gap-2">
                      <input
                        type="text"
                        value={joinInput}
                        onChange={(e) => setJoinInput(e.target.value)}
                        placeholder="Room ID (e.g. 7319)"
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
                          void startMatch(clean)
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

          {phase === 'waiting-p2' && (
            <div className="flex flex-col items-center gap-4 text-center">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#D4AF37]/40 bg-[#D4AF37]/15 px-4 py-1.5 text-sm font-semibold text-[var(--gold-hi)]">
                Room #{roomId} Open · Waiting for Seat 2
              </div>
              <p className="max-w-md text-xs text-[var(--muted)]">
                Share Room ID <strong className="mono text-[var(--ivory)]">#{roomId}</strong>, or
                start bidding immediately against a simulated Seat 2.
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
                  onClick={() => setPhase('active')}
                  className="btn gold inline-flex items-center gap-2"
                >
                  <Sparkles className="h-4 w-4" />
                  Seat 2 Joined — Start Bidding
                </button>
              </div>
            </div>
          )}

          {phase === 'active' && (
            <div className="space-y-4">
              {busy ? (
                <div className="flex items-center justify-center gap-2.5 py-3 text-sm text-amber-200">
                  <Sparkles className="h-4 w-4 animate-pulse" />
                  {busy}
                </div>
              ) : (
                <>
                  <div className="grid gap-4 lg:grid-cols-[1fr_1fr_auto] lg:items-end">
                    {/* Quantity 1..10 */}
                    <div>
                      <span className="mb-1.5 block text-[11px] uppercase tracking-[0.18em] text-[#cfe5d8aa]">
                        Quantity (1 – 10 Dice)
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {Array.from({ length: 10 }, (_, i) => i + 1).map((q) => {
                          const disabled = Boolean(lastBid && q < lastBid.qty)
                          return (
                            <button
                              key={q}
                              type="button"
                              disabled={disabled}
                              onClick={() => {
                                setSelQty(q)
                                play('handle', 0.25)
                              }}
                              className={`mono h-9 w-9 rounded-lg border text-sm font-bold transition ${
                                selQty === q
                                  ? 'border-[var(--gold)] bg-[#D4AF37]/25 text-[var(--gold-hi)]'
                                  : 'border-white/15 bg-black/40 text-[var(--ivory)] hover:border-white/35'
                              } disabled:opacity-30`}
                            >
                              {q}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Face 1..6 */}
                    <div>
                      <span className="mb-1.5 block text-[11px] uppercase tracking-[0.18em] text-[#cfe5d8aa]">
                        Face (1 – 6){onesWild ? ' · 1s Count as Wild' : ' · Exact Face'}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {[1, 2, 3, 4, 5, 6].map((f) => {
                          const disabled = Boolean(
                            lastBid && selQty === lastBid.qty && f <= lastBid.face,
                          )
                          return (
                            <button
                              key={f}
                              type="button"
                              disabled={disabled}
                              onClick={() => {
                                setSelFace(f)
                                play('handle', 0.25)
                              }}
                              className={`mono flex h-9 w-11 items-center justify-center rounded-lg border text-sm font-bold transition ${
                                selFace === f
                                  ? 'border-[var(--gold)] bg-[#D4AF37]/25 text-[var(--gold-hi)]'
                                  : 'border-white/15 bg-black/40 text-[var(--ivory)] hover:border-white/35'
                              } disabled:opacity-30`}
                            >
                              {f}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Action Buttons */}
                    <div className="flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        disabled={!bidIsValidSelection || turn !== 'you'}
                        onClick={() => void handlePlaceBid()}
                        className="btn gold inline-flex items-center gap-2"
                      >
                        <Dices className="h-4 w-4" />
                        Place Bid ({selQty}×{selFace})
                      </button>

                      <button
                        type="button"
                        disabled={!lastBid || turn !== 'you'}
                        onClick={() => void handleCallLiar()}
                        className="btn inline-flex items-center gap-2 border-rose-400/60 bg-rose-600/85 text-white hover:bg-rose-500 disabled:opacity-40"
                      >
                        <AlertTriangle className="h-4 w-4" />
                        Call LIAR!
                      </button>
                    </div>
                  </div>

                  {!cupPeeked && (
                    <p className="text-xs text-amber-200/80">
                      Tip: Click <strong>Lift Cup (userDecrypt)</strong> above to privately inspect
                      your 5 dice before bidding, or bluff blind!
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {phase === 'revealing' && (
            <div className="flex items-center justify-center gap-3 py-3 text-sm text-[var(--gold-hi)]">
              <Lock className="h-4 w-4 animate-pulse" />
              {busy ?? 'Counting matching dice homomorphically & decrypting all 10 dice…'}
            </div>
          )}

          {phase === 'settled' && verification && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs uppercase tracking-[0.2em] text-[var(--gold)]">
                    Homomorphic Count &amp; 10-Dice KMS Reveal
                  </p>
                  <h3 className="text-xl text-[var(--ivory)]">
                    {verification.playerWon
                      ? `You won +${verification.payout} cUSDT!`
                      : 'Opponent took the pot'}
                  </h3>
                  <p className="text-xs text-[var(--muted)]">
                    Challenged bid: <strong>{verification.challengedQty}× [{verification.challengedFace}]</strong> ·
                    Actual count across 10 dice: <strong className="text-[var(--gold-hi)]">{verification.totalMatching}</strong>{' '}
                    ({verification.bidWasValid ? 'Bid was VALID' : 'Bid was a LIE'}).
                  </p>
                </div>

                <button
                  type="button"
                  onClick={resetTable}
                  className="btn gold inline-flex items-center gap-2"
                >
                  <RotateCcw className="h-4 w-4" />
                  Roll Next Match
                </button>
              </div>

              <Verified
                id={verification.id}
                ok={true}
                summary={`Bid ${verification.challengedQty}×${verification.challengedFace} · Found ${verification.totalMatching} · ${verification.playerWon ? `+${verification.payout} cUSDT` : '0 cUSDT'}`}
              >
                <dt>Your 5 Dice</dt>
                <dd>[{verification.p1Dice.join(', ')}]</dd>
                <dt>Opponent 5 Dice</dt>
                <dd>[{verification.p2Dice.join(', ')}]</dd>
                <dt>Homomorphic Count Handle (euint8)</dt>
                <dd>{verification.countHandle}</dd>
                <dt>KMS Proof</dt>
                <dd>{verification.proofPreview}</dd>
                {verification.txHash && (
                  <>
                    <dt>Settlement Tx</dt>
                    <dd>{verification.txHash}</dd>
                  </>
                )}
              </Verified>
            </div>
          )}
        </div>
      </section>

      {/* Recent Verified Matches */}
      {history.length > 1 && (
        <div className="space-y-2">
          <p className="text-xs uppercase tracking-[0.2em] text-[var(--muted)]">
            Recent Verified Matches
          </p>
          <div className="space-y-2">
            {history.slice(1).map((r) => (
              <Verified
                key={r.id}
                id={r.id}
                ok={true}
                summary={`${r.challengedQty}×${r.challengedFace} → ${r.totalMatching} found · ${r.playerWon ? `+${r.payout} cUSDT` : 'Lost'}`}
              >
                <dt>Count Handle</dt>
                <dd>{r.countHandle}</dd>
                <dt>Proof</dt>
                <dd>{r.proofPreview}</dd>
              </Verified>
            ))}
          </div>
        </div>
      )}
    </TableShell>
  )
}
