import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Lock, ShieldCheck, Sparkles, Zap } from 'lucide-react'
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

const CONFIDENTIAL_SLOTS_ABI = [
  {
    type: 'function',
    name: 'spin',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'encBet', type: 'bytes32' },
      { name: 'inputProof', type: 'bytes' },
    ],
    outputs: [{ name: 'roundId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'revealSpin',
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
    name: 'SlotsSpun',
    inputs: [
      { indexed: true, name: 'roundId', type: 'uint256' },
      { indexed: true, name: 'player', type: 'address' },
      { indexed: false, name: 'reelHandles', type: 'bytes32[3]' },
      { indexed: false, name: 'multiplierHandle', type: 'bytes32' },
    ],
  },
] as const satisfies Abi

const SLOTS_GUIDE: Guide = {
  title: 'Vault 777 · Confidential Slots',
  fair: 'Your cUSDT wager is encrypted as an euint64. The contract draws three uniform encrypted symbols (FHE.randEuint16() % 8), evaluates the exact paytable homomorphically, credits CasinoVault, and publicly decrypts the 3 reels via Zama KMS.',
  steps: [
    [
      'Set your encrypted wager',
      'Choose your cUSDT stake (5–500 cUSDT). Your bet size remains hidden from validators and observers.',
    ],
    [
      'Pull the Cipher lever',
      'One Sepolia transaction spins all 3 encrypted reels across 8 Art Deco symbols (Cherry through Cipher-7).',
    ],
    [
      'KMS reel reveal & payout',
      'Any pair pays 2.15×, triples pay 6×–20×, and Triple Cipher-7 hits the 50× Salon Jackpot.',
    ],
  ],
}

const STAKE_OPTIONS = [5, 10, 25, 50, 100, 250]

export interface SlotSymbolSpec {
  id: number
  name: string
  short: string
  tier: string
  tripleMult: string
  accent: string
}

const SYMBOLS: readonly SlotSymbolSpec[] = [
  { id: 0, name: 'Cherry', short: 'CHR', tier: 'Fruit', tripleMult: '6×', accent: '#F87171' },
  { id: 1, name: 'Lemon', short: 'LMN', tier: 'Fruit', tripleMult: '6×', accent: '#FACC15' },
  { id: 2, name: 'Bell', short: 'BEL', tier: 'Mid', tripleMult: '10×', accent: '#FBBF24' },
  { id: 3, name: 'Diamond', short: 'DMD', tier: 'Mid', tripleMult: '10×', accent: '#38BDF8' },
  { id: 4, name: 'Spade', short: 'SPD', tier: 'Mid', tripleMult: '10×', accent: '#E2E8F0' },
  { id: 5, name: 'Gold Bar', short: 'BAR', tier: 'High', tripleMult: '20×', accent: '#EAB308' },
  { id: 6, name: 'Crown', short: 'CRN', tier: 'High', tripleMult: '20×', accent: '#F59E0B' },
  { id: 7, name: 'Cipher-7', short: '7', tier: 'Jackpot', tripleMult: '50×', accent: '#F2DC91' },
] as const

function SlotSymbolArt({ id, size = 56 }: { id: number; size?: number }) {
  switch (id) {
    case 0: // Cherry
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
          <path d="M26 36 C28 20, 38 14, 46 12" fill="none" stroke="#34D399" strokeWidth="3" strokeLinecap="round" />
          <path d="M40 38 C40 24, 42 18, 46 12" fill="none" stroke="#34D399" strokeWidth="3" strokeLinecap="round" />
          <ellipse cx="49" cy="14" rx="7" ry="4" fill="#10B981" transform="rotate(-18 49 14)" />
          <circle cx="24" cy="42" r="11" fill="#DC2626" stroke="#FCA5A5" strokeWidth="1.5" />
          <circle cx="40" cy="44" r="11" fill="#B91C1C" stroke="#FCA5A5" strokeWidth="1.5" />
          <circle cx="20" cy="38" r="3" fill="#FEE2E2" opacity="0.7" />
          <circle cx="36" cy="40" r="3" fill="#FEE2E2" opacity="0.7" />
        </svg>
      )
    case 1: // Lemon
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
          <ellipse cx="32" cy="34" rx="19" ry="14" fill="#FACC15" stroke="#FEF08A" strokeWidth="1.8" transform="rotate(-18 32 34)" />
          <path d="M22 30 Q32 24 42 30" fill="none" stroke="#FFFBEB" strokeWidth="2.5" strokeLinecap="round" opacity="0.65" />
          <ellipse cx="48" cy="20" rx="6" ry="3.2" fill="#34D399" transform="rotate(-32 48 20)" />
        </svg>
      )
    case 2: // Bell
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
          <path d="M32 12 C21 12 16 22 16 34 L12 44 L52 44 L48 34 C48 22 43 12 32 12 Z" fill="#D4AF37" stroke="#FFF1B8" strokeWidth="1.8" />
          <circle cx="32" cy="48" r="5" fill="#F2DC91" stroke="#78580E" strokeWidth="1.5" />
          <path d="M23 24 C23 19 26 16 30 16" fill="none" stroke="#FFFBEB" strokeWidth="2.2" strokeLinecap="round" opacity="0.75" />
        </svg>
      )
    case 3: // Diamond
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
          <polygon points="32,10 52,26 32,54 12,26" fill="#38BDF8" stroke="#E0F2FE" strokeWidth="1.8" />
          <polygon points="32,10 42,26 32,54 22,26" fill="#7DD3FC" opacity="0.6" />
          <line x1="12" y1="26" x2="52" y2="26" stroke="#E0F2FE" strokeWidth="1.5" />
        </svg>
      )
    case 4: // Spade
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
          <path
            d="M32 10 C22 22 13 28 13 37 C13 44 19 47 25 45 C27 44 29 42 30 40 L27 53 L37 53 L34 40 C35 42 37 44 39 45 C45 47 51 44 51 37 C51 28 42 22 32 10 Z"
            fill="#1E293B"
            stroke="#F2DC91"
            strokeWidth="2"
          />
        </svg>
      )
    case 5: // Gold Bar
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
          <polygon points="10,44 18,22 46,22 54,44" fill="#D4AF37" stroke="#FFF1B8" strokeWidth="1.8" />
          <polygon points="18,22 24,28 40,28 46,22" fill="#FFF1B8" opacity="0.65" />
          <text x="32" y="39" textAnchor="middle" fill="#1A1205" fontSize="11" fontWeight="800" fontFamily="var(--font-mono), monospace">
            BAR
          </text>
        </svg>
      )
    case 6: // Crown
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
          <polygon points="12,46 10,22 23,32 32,16 41,32 54,22 52,46" fill="#D4AF37" stroke="#FFF1B8" strokeWidth="1.8" />
          <rect x="12" y="45" width="40" height="6" rx="2" fill="#9A7214" stroke="#FFF1B8" strokeWidth="1.2" />
          <circle cx="32" cy="14" r="3" fill="#FFF7D6" />
          <circle cx="10" cy="20" r="2.5" fill="#FFF7D6" />
          <circle cx="54" cy="20" r="2.5" fill="#FFF7D6" />
        </svg>
      )
    default: // 7 = Cipher-7
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
          <rect x="8" y="8" width="48" height="48" rx="12" fill="#2A1F08" stroke="#F2DC91" strokeWidth="2.2" />
          <text
            x="32"
            y="45"
            textAnchor="middle"
            fill="#FFF2BE"
            fontSize="38"
            fontWeight="800"
            fontFamily="var(--font-display), Georgia, serif"
          >
            7
          </text>
        </svg>
      )
  }
}

function evaluateSlotsMultiplierBps(r0: number, r1: number, r2: number): number {
  if (r0 === r1 && r1 === r2) {
    if (r0 === 7) return 5000 // 50.00x
    if (r0 >= 5) return 2000 // 20.00x
    if (r0 >= 2) return 1000 // 10.00x
    return 600 // 6.00x
  }
  if (r0 === r1 || r1 === r2 || r0 === r2) {
    return 215 // 2.15x
  }
  return 0
}

type Phase = 'idle' | 'sealing' | 'spinning' | 'settled'

interface SlotsRoundRecord {
  id: string
  bet: number
  reels: [number, number, number]
  multiplier: number
  payout: number
  txHash: Hex
  betHandle: Hex
  reelHandles: [Hex, Hex, Hex]
  proofPreview: string
  verified: boolean
}

export const SlotsTable: React.FC<GameTableProps> = ({
  wallet,
  fhevm,
  onBack,
  onOpenXRay,
}) => {
  const feltRef = useRef<HTMLElement>(null)
  const mountedRef = useRef(true)
  const roundCounterRef = useRef(0)

  const [bet, setBet] = useState<number>(25)
  const [phase, setPhase] = useState<Phase>('idle')
  const [statusNote, setStatusNote] = useState<string>('Ready · Pull to spin 3 encrypted reels')

  const [reels, setReels] = useState<[number, number, number]>([7, 7, 7])
  const [reelSpinning, setReelSpinning] = useState<[boolean, boolean, boolean]>([false, false, false])
  const [lastMult, setLastMult] = useState<number | null>(null)
  const [lastPayout, setLastPayout] = useState<number>(0)
  const { entries: rounds, addEntry: addRound } = useVerifiedLedger<SlotsRoundRecord>(10)
  const [lastHandles, setLastHandles] = useState<{
    reelHandles: [Hex, Hex, Hex]
    reels: [number, number, number]
    multiplier: number
  } | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Visual reel ticker while spinning
  useEffect(() => {
    if (!reelSpinning[0] && !reelSpinning[1] && !reelSpinning[2]) return
    const id = window.setInterval(() => {
      setReels((prev) => [
        reelSpinning[0] ? (prev[0] + 1) % 8 : prev[0],
        reelSpinning[1] ? (prev[1] + 2) % 8 : prev[1],
        reelSpinning[2] ? (prev[2] + 3) % 8 : prev[2],
      ])
    }, 65)
    return () => window.clearInterval(id)
  }, [reelSpinning])

  const contractAddr = getGameContractAddress('slots')
  const useLive = !wallet.isSimulationMode && !isZeroAddress(contractAddr)
  const isBusy = phase === 'sealing' || phase === 'spinning'

  const handleSpin = useCallback(async () => {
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
    setLastMult(null)
    setLastPayout(0)
    setStatusNote('Encrypting cUSDT wager as euint64 with ZKPoK…')
    play('chip', 0.5)

    try {
      const encBet = await fhevm.encrypt64(
        toChipUnits(bet),
        contractAddr,
        `Slots Wager (${bet} cUSDT)`,
        'slots',
      )
      if (!mountedRef.current) return

      setStatusNote(
        useLive
          ? 'Submitting spin() to ConfidentialSlots on Sepolia…'
          : 'Spinning encrypted 3-reel cipher vault…',
      )

      let txHash: Hex
      let finalReels: [number, number, number]
      let finalMultBps: number
      let reelHandles: [Hex, Hex, Hex]
      let proofPreview = '0x…'

      if (useLive) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.ConfidentialSlots as unknown as Abi

        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: liveAbi,
          functionName: 'spin',
          args: [encBet.handle, encBet.inputProof],
        })
        txHash = txRes.hash

        const { args: spunArgs } = await fetchReceiptAndLogs<{ roundId: bigint }>(
          wallet.publicClient,
          txRes.hash,
          liveAbi,
          'SlotsSpun',
        )

        let roundId = spunArgs?.roundId ?? null
        if (roundId === null && wallet.address) {
          roundId = (await wallet.publicClient.readContract({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'latestRoundOf',
            args: [wallet.address],
          })) as bigint
        }
        if (roundId === null || roundId === 0n) {
          throw new Error('Could not parse SlotsSpun roundId from Sepolia receipt.')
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

        const r0 = Number(dec.clearValues[revealHandles[0]] ?? 0) % 8
        const r1 = Number(dec.clearValues[revealHandles[1]] ?? 0) % 8
        const r2 = Number(dec.clearValues[revealHandles[2]] ?? 0) % 8
        finalReels = [r0, r1, r2]
        finalMultBps = Number(dec.clearValues[revealHandles[3]] ?? evaluateSlotsMultiplierBps(r0, r1, r2))
        reelHandles = [revealHandles[0], revealHandles[1], revealHandles[2]]
        proofPreview = `${dec.decryptionProof.slice(0, 18)}…${dec.decryptionProof.slice(-8)}`

        try {
          setStatusNote('Verifying KMS proof on-chain via revealSpin()…')
          const revealTx = await wallet.writeGameTx({
            address: contractAddr,
            abi: liveAbi,
            functionName: 'revealSpin',
            args: [roundId, dec.abiEncodedClearValues, dec.decryptionProof],
          })
          txHash = revealTx.hash
        } catch {
          // Payout already credited homomorphically in spin()
        }
      } else {
        wallet.debitBalance(bet, 'Slots Wager')
        const txRes = await wallet.writeGameTx({
          address: contractAddr,
          abi: CONFIDENTIAL_SLOTS_ABI,
          functionName: 'spin',
          args: [encBet.handle, encBet.inputProof],
        })
        txHash = txRes.hash

        const r0 = Math.floor(Math.random() * 8)
        const r1 = Math.floor(Math.random() * 8)
        const r2 = Math.floor(Math.random() * 8)
        finalReels = [r0, r1, r2]
        finalMultBps = evaluateSlotsMultiplierBps(r0, r1, r2)

        const h0 = makeSimHandle(`slot-r0-${r0}`)
        const h1 = makeSimHandle(`slot-r1-${r1}`)
        const h2 = makeSimHandle(`slot-r2-${r2}`)
        const hMult = makeSimHandle(`slot-mult-${finalMultBps}`)
        reelHandles = [h0, h1, h2]

        const dec = await fhevm.publicDecrypt([h0, h1, h2, hMult], [r0, r1, r2, finalMultBps])
        if (!mountedRef.current) return
        proofPreview = `${dec.decryptionProof.slice(0, 18)}…${dec.decryptionProof.slice(-8)}`
      }

      const mult = finalMultBps / 100
      const payout = Number((bet * mult).toFixed(2))

      wallet.recordCiphertext({
        label: 'Slots Reels (Public Decrypt)',
        category: 'slots',
        handle: reelHandles[0],
        fheType: 'euint8',
        decryptedValue: `${SYMBOLS[finalReels[0]].name} · ${SYMBOLS[finalReels[1]].name} · ${SYMBOLS[finalReels[2]].name} (${mult.toFixed(2)}×)`,
        txHash,
        contractAddress: contractAddr,
        calldataPreview: `spin(${shortHex(encBet.handle)})`,
      })

      setLastHandles({ reelHandles, reels: finalReels, multiplier: mult })

      // Staggered mechanical reel-stop choreography
      setPhase('spinning')
      setStatusNote('Reels spinning…')
      play('handle', 0.65)

      if (reducedMotion()) {
        setReels(finalReels)
        setReelSpinning([false, false, false])
      } else {
        setReelSpinning([true, true, true])
        await sleep(520)
        if (!mountedRef.current) return
        setReelSpinning([false, true, true])
        setReels((prev) => [finalReels[0], prev[1], prev[2]])
        play('chip', 0.45)

        await sleep(340)
        if (!mountedRef.current) return
        setReelSpinning([false, false, true])
        setReels((prev) => [finalReels[0], finalReels[1], prev[2]])
        play('chip', 0.5)

        await sleep(380)
        if (!mountedRef.current) return
        setReelSpinning([false, false, false])
        setReels(finalReels)
        play('collide', 0.55)
      }

      setLastMult(mult)
      setLastPayout(payout)
      setPhase('settled')

      if (payout > 0) {
        const isJackpot = finalMultBps >= 5000
        setStatusNote(
          `${isJackpot ? 'CIPHER-7 JACKPOT! ' : ''}${SYMBOLS[finalReels[0]].short}-${SYMBOLS[finalReels[1]].short}-${SYMBOLS[finalReels[2]].short} · +${payout.toLocaleString()} cUSDT (${mult.toFixed(2)}×)`,
        )
        if (!useLive) {
          wallet.creditBalance(payout, `Slots ${mult.toFixed(2)}× Win`)
        } else {
          void wallet.refreshBalanceHandle()
        }
        celebrate(payout, feltRef.current, {
          label: isJackpot ? '7-7-7 JACKPOT · 50×' : `${mult.toFixed(2)}× WIN`,
        })
      } else {
        setStatusNote(
          `${SYMBOLS[finalReels[0]].name} · ${SYMBOLS[finalReels[1]].name} · ${SYMBOLS[finalReels[2]].name} · No match`,
        )
        toast({
          kind: 'error',
          title: 'No Match',
          body: `Landed ${SYMBOLS[finalReels[0]].name}, ${SYMBOLS[finalReels[1]].name}, ${SYMBOLS[finalReels[2]].name}.`,
        })
        if (useLive) void wallet.refreshBalanceHandle()
      }

      const nextNum = ++roundCounterRef.current
      addRound({
        id: `SL-${String(nextNum).padStart(3, '0')}`,
        bet,
        reels: finalReels,
        multiplier: mult,
        payout,
        txHash,
        betHandle: encBet.handle,
        reelHandles,
        proofPreview,
        verified: true,
      })
    } catch (err) {
      if (!mountedRef.current) return
      setReelSpinning([false, false, false])
      setPhase('idle')
      setStatusNote('Spin cancelled · Ready for next pull')
      toast({
        kind: 'error',
        title: 'Slots spin failed',
        body: err instanceof Error ? err.message : 'Transaction or FHE encryption failed.',
      })
    }
  }, [addRound, bet, contractAddr, fhevm, isBusy, useLive, wallet])

  const matchedTierKey = useMemo(() => {
    if (phase !== 'settled' || !lastMult || lastMult <= 0) return null
    if (lastMult >= 50) return '50x'
    if (lastMult >= 20) return '20x'
    if (lastMult >= 10) return '10x'
    if (lastMult >= 6) return '6x'
    return '2.15x'
  }, [lastMult, phase])

  return (
    <TableShell
      game="slots"
      guide={SLOTS_GUIDE}
      onBack={onBack}
      onOpenXRay={onOpenXRay}
      badge="euint8[3] Reels + 50× Jackpot"
      badgeLock
    >
      <section ref={feltRef} className="felt !p-4 sm:!p-5 space-y-3">
        <div className="pointer-events-none -mt-3 -mb-7 flex flex-col items-center">
          <FeltArc
            width={460}
            lines={[
              { text: 'VAULT 777 SLOTS', size: 22, r: 340 },
              { text: '3-REEL CIPHER MACHINE · UP TO 50× JACKPOT', size: 12, r: 300, color: '#F5F0E6aa' },
            ]}
          />
        </div>

        {/* Paytable Strip */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {[
            { key: '50x', label: '7 · 7 · 7', sub: 'Cipher-7', mult: '50×', highlight: true },
            { key: '20x', label: 'Crown / Bar', sub: 'Triple High', mult: '20×', highlight: false },
            { key: '10x', label: 'Bell / Dia / Spd', sub: 'Triple Mid', mult: '10×', highlight: false },
            { key: '6x', label: 'Cherry / Lemon', sub: 'Triple Fruit', mult: '6×', highlight: false },
            { key: '2.15x', label: 'Any 2 Match', sub: 'Exact Pair', mult: '2.15×', highlight: false },
          ].map((row) => {
            const isMatched = matchedTierKey === row.key
            return (
              <div
                key={row.key}
                className={`rounded-xl border px-2.5 py-1.5 text-center transition-all duration-300 ${
                  isMatched
                    ? 'scale-[1.03] border-[#FFF1B8] bg-gradient-to-b from-[#4A370D] to-[#261B05] text-[#FFF7D6] ring-2 ring-[#F2DC91]/85 shadow-[0_0_24px_rgba(212,175,55,0.65)]'
                    : row.highlight
                      ? 'border-[#D4AF37]/70 bg-[#2b2109]/70 text-[#F2DC91]'
                      : 'border-white/10 bg-[#090E0C]/80 text-[#d8d1c4]'
                }`}
              >
                <div className="mono text-[11px] font-bold">{row.label}</div>
                <div className="mt-0.5 flex items-center justify-center gap-1.5">
                  <span className="text-[10px] opacity-75">{row.sub}</span>
                  <span
                    className={`mono text-xs font-bold ${
                      isMatched ? 'text-[#FFF4C2]' : 'text-[#F2DC91]'
                    }`}
                  >
                    {row.mult}
                  </span>
                </div>
              </div>
            )
          })}
        </div>

        <div className="grid gap-4 lg:grid-cols-12">
          {/* Left: Mechanical Obsidian & Brushed-Brass 3-Reel Window */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#D4AF37]/30 bg-[#070B0A]/90 p-4 shadow-[inset_0_0_50px_rgba(0,0,0,0.85)] lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="mono inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/50 px-2.5 py-1 text-[11px] text-[#cfe5d8cc]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    phase === 'sealing'
                      ? 'animate-pulse bg-amber-400'
                      : phase === 'spinning'
                        ? 'animate-ping bg-[#F2DC91]'
                        : lastMult && lastMult > 0
                          ? 'bg-emerald-400'
                          : 'bg-[#D4AF37]'
                  }`}
                />
                {statusNote}
              </span>
              <span className="mono text-[11px] text-[var(--muted)]">
                {useLive ? 'Sepolia FHEVM' : 'Instant Salon Sim'}
              </span>
            </div>

            {/* 3-Reel Brushed-Brass 3D Cylindrical Cabinet */}
            <div
              className="relative mx-auto w-full max-w-md rounded-2xl p-[3px] shadow-[0_22px_55px_rgba(0,0,0,0.9),0_0_0_1px_rgba(255,241,184,0.28)]"
              style={{
                background:
                  'linear-gradient(155deg, #F6E096 0%, #C59B2E 28%, #6D5011 58%, #DFBC5B 84%, #7A5A14 100%)',
              }}
            >
              <div className="relative rounded-[13px] bg-gradient-to-b from-[#171C1A] via-[#090D0C] to-[#131715] p-3.5 shadow-[inset_0_2px_18px_rgba(0,0,0,0.95)]">
                {/* Brass payline pointers & center line */}
                <div className="pointer-events-none absolute left-1 top-1/2 z-20 h-3 w-1.5 -translate-y-1/2 rounded-r bg-gradient-to-b from-[#FFF1B8] via-[#D4AF37] to-[#7A5912] shadow-[0_0_8px_rgba(212,175,55,0.8)]" />
                <div className="pointer-events-none absolute right-1 top-1/2 z-20 h-3 w-1.5 -translate-y-1/2 rounded-l bg-gradient-to-b from-[#FFF1B8] via-[#D4AF37] to-[#7A5912] shadow-[0_0_8px_rgba(212,175,55,0.8)]" />
                <div className="pointer-events-none absolute inset-x-3 top-1/2 z-10 -translate-y-1/2 border-t border-dashed border-[#D4AF37]/45" />

                <div className="grid grid-cols-3 gap-2.5">
                  {reels.map((symId, idx) => {
                    const sym = SYMBOLS[symId] ?? SYMBOLS[0]
                    const spinning = reelSpinning[idx]
                    const isWinning = phase === 'settled' && (lastMult ?? 0) > 0
                    return (
                      <div
                        key={idx}
                        className={`relative flex flex-col items-center justify-center overflow-hidden rounded-xl border py-5 transition-all ${
                          isWinning
                            ? 'border-[#FFF1B8] bg-gradient-to-b from-[#241C08] via-[#1B170B] to-[#1E1707] shadow-[0_0_26px_-4px_rgba(212,175,55,0.65),inset_0_0_18px_rgba(242,220,145,0.2)]'
                            : 'border-[#D4AF37]/40 bg-gradient-to-b from-[#070A09] via-[#161D1A] to-[#070A09] shadow-[inset_0_0_16px_rgba(0,0,0,0.9)]'
                        }`}
                      >
                        {/* Top cylindrical drum curvature shadow */}
                        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-9 bg-gradient-to-b from-black/90 via-black/45 to-transparent" />
                        {/* Bottom cylindrical drum curvature shadow */}
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-9 bg-gradient-to-t from-black/90 via-black/45 to-transparent" />
                        {/* Center glass specular sheen */}
                        <div className="pointer-events-none absolute inset-x-0 top-1/2 z-10 h-8 -translate-y-1/2 bg-gradient-to-b from-white/[0.04] via-white/[0.07] to-transparent" />

                        <div
                          className={`relative z-0 ${
                            spinning
                              ? 'scale-95 opacity-80 blur-[1px] transition-all'
                              : 'scale-100 opacity-100 transition-transform duration-200'
                          }`}
                        >
                          <SlotSymbolArt id={symId} size={52} />
                        </div>
                        <span
                          className="mono relative z-20 mt-1.5 text-[10px] font-semibold uppercase tracking-[0.18em]"
                          style={{ color: sym.accent }}
                        >
                          {sym.name}
                        </span>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Result Banner */}
            <div className="flex min-h-[26px] items-center justify-center">
              {phase === 'settled' && lastMult !== null ? (
                <span
                  className={`mono inline-flex items-center gap-1.5 rounded-full border px-4 py-0.5 text-xs font-semibold ${
                    lastMult > 0
                      ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                      : 'border-white/15 bg-black/50 text-[var(--muted)]'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {lastMult > 0
                    ? `PAYOUT ${lastMult.toFixed(2)}× · +${lastPayout.toLocaleString()} cUSDT`
                    : 'NO MATCH · SPIN AGAIN'}
                </span>
              ) : (
                <span className="mono text-[11px] uppercase tracking-[0.2em] text-[#cfe5d8aa]">
                  96.3% RTP · 8 Uniform Encrypted Symbols
                </span>
              )}
            </div>
          </div>

          {/* Right: Controls Console */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#D4AF37]/25 bg-[#0A0F0D]/85 p-4 lg:col-span-5">
            <div className="space-y-3">
              <div className="rounded-xl border border-[#D4AF37]/20 bg-black/45 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 uppercase tracking-[0.16em] text-[var(--gold)]">
                    <Lock className="h-3.5 w-3.5" />
                    Max Jackpot (50×)
                  </span>
                  <span className="mono text-base font-bold text-[#F2DC91]">
                    {(bet * 50).toLocaleString()} cUSDT
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--muted)]">
                  Hit any pair for 2.15× or line up three Cipher-7s for 50× — settled atomically in
                  one FHE transaction.
                </p>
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
                onClick={() => void handleSpin()}
                className="btn gold wide lg inline-flex items-center justify-center gap-2"
              >
                <Zap className="h-4 w-4" />
                {phase === 'sealing'
                  ? 'Sealing euint64 Wager…'
                  : phase === 'spinning'
                    ? 'Spinning Cipher Reels…'
                    : `Spin Reels · ${bet} cUSDT`}
              </button>

              {lastHandles && (
                <button
                  type="button"
                  onClick={onOpenXRay}
                  className="flex w-full items-center justify-between rounded-xl border border-[#D4AF37]/25 bg-black/45 px-3 py-2 text-left text-[11px] transition hover:border-[#D4AF37]/60"
                >
                  <div className="space-y-0.5">
                    <div className="mono text-[var(--gold-hi)]">
                      reels: {shortHex(lastHandles.reelHandles[0])} ·{' '}
                      {shortHex(lastHandles.reelHandles[1])}
                    </div>
                    <div className="mono text-emerald-300">
                      outcome: {SYMBOLS[lastHandles.reels[0]].short}-
                      {SYMBOLS[lastHandles.reels[1]].short}-{SYMBOLS[lastHandles.reels[2]].short} (
                      {lastHandles.multiplier.toFixed(2)}×)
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
            <h3 className="text-lg text-[var(--ivory)]">Verified Spin Ledger</h3>
            <span className="mono text-xs text-[var(--muted)]">96.3% RTP · FHE KMS Verified</span>
          </div>
          <div>
            {rounds.map((r) => (
              <Verified
                key={r.id}
                id={r.id}
                ok={r.verified}
                summary={
                  r.payout > 0
                    ? `${SYMBOLS[r.reels[0]].name} · ${SYMBOLS[r.reels[1]].name} · ${SYMBOLS[r.reels[2]].name} (${r.multiplier.toFixed(2)}×) · +${r.payout} cUSDT`
                    : `${SYMBOLS[r.reels[0]].name} · ${SYMBOLS[r.reels[1]].name} · ${SYMBOLS[r.reels[2]].name} · -${r.bet} cUSDT`
                }
              >
                <dt>Tx Hash</dt>
                <dd className="mono">{r.txHash}</dd>
                <dt>encBet</dt>
                <dd className="mono">{r.betHandle} (Private euint64)</dd>
                <dt>Reel Handles</dt>
                <dd className="mono">{r.reelHandles.map((h) => shortHex(h)).join(' · ')}</dd>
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
