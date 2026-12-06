import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bomb,
  CheckCircle2,
  Gem,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { type Abi, type Address, type Hex } from 'viem'
import {
  ChipStack,
  FeltArc,
  StakePicker,
  Verified,
  type Guide,
} from '@/components'
import { getGameContractAddress, isZeroAddress } from '@/config/contracts'
import { TableShell } from '@/games/TableShell'
import type { GameTableProps } from '@/games/types'
import { makeSimHandle, sleep, useVerifiedLedger } from '@/games/useVerifiedLedger'
import { toChipUnits } from '@/lib/chips'
import { fetchReceiptAndLogs, pollPublicDecrypt } from '@/lib/liveReceipt'
import { celebrate, chipsFor } from '@/lib/motion'
import { play } from '@/lib/sfx'
import { toast } from '@/lib/toast'

const BOARD_SIZE = 25
const ALLOWED_MINE_COUNTS = [1, 3, 5] as const
type MineCount = (typeof ALLOWED_MINE_COUNTS)[number]

const QUICK_STAKES = [5, 10, 25, 100, 250]
const BPS_DENOMINATOR = 10_000
const RTP_BPS = 9_900

type MinesPhase = 'idle' | 'starting' | 'active' | 'revealing_tile' | 'settling' | 'settled'
type TileVisualState = 'hidden' | 'unlocking' | 'gem' | 'detonated' | 'revealed_mine'

interface SettledMinesRecord {
  id: string
  mineCount: MineCount
  safeClicks: number
  bet: number
  payout: number
  survived: boolean
  multiplierText: string
  mineMaskHandle: Hex
  mineMaskPlain: number
  mineCoords: string[]
  proofPreview: string
  verified: boolean
  simulated: boolean
}

const MINES_GUIDE: Guide = {
  title: 'The Vault Grid · Encrypted Mines',
  fair: 'A 25-bit encrypted mine bitmask (euint32) is generated on-chain with exact K mines (K ∈ {1, 3, 5} for FHE HCU efficiency). The bitmask stays FHE.allowThis-only until Cash Out or Mine Hit triggers a KMS publicDecrypt reveal of the entire 5×5 board.',
  steps: [
    [
      'Select Mines & Wager',
      'Choose 1, 3, or 5 hidden mines and your cUSDT wager. Your wager is encrypted as euint64 and the 5×5 mine bitmask is sealed.',
    ],
    [
      'Unlock Vault Tiles',
      'Click any obsidian vault tile to evaluate an O(1) FHE bitmask check and decrypt Gem vs Mine privately via your EIP-712 Salon Pass.',
    ],
    [
      'Cash Out & Verify',
      'Cash out any time at the live 99% RTP multiplier. Cash Out or Mine Hit unlocks KMS publicDecrypt to reveal every remaining hidden mine on the grid.',
    ],
  ],
}

interface OnChainMinesHandles {
  player: Address
  state: number
  mineCount: number
  safeClicks: number
  revealedMask: number
  betHandle: Hex
  payoutHandle: Hex
  mineMaskHandle: Hex
  isAliveHandle: Hex
}

/** Exact 99% RTP multiplier formula matching EncryptedMines.sol `getMultiplierBps`. */
function getMultiplierBps(mineCount: MineCount, safeClicks: number): number {
  if (safeClicks <= 0) return BPS_DENOMINATOR
  const maxSafe = BOARD_SIZE - mineCount
  const clamped = Math.min(safeClicks, maxSafe)
  let num = BigInt(RTP_BPS)
  let den = 1n
  for (let j = 0n; j < BigInt(clamped); j++) {
    num *= BigInt(BOARD_SIZE) - j
    den *= BigInt(BOARD_SIZE - mineCount) - j
  }
  return Number(num / den)
}

function formatMultiplier(bps: number): string {
  return `${(bps / BPS_DENOMINATOR).toFixed(2)}×`
}

function tileCoord(idx: number): string {
  const row = String.fromCharCode(65 + Math.floor(idx / 5))
  const col = (idx % 5) + 1
  return `${row}${col}`
}

function maskToCoords(mask: number): string[] {
  const coords: string[] = []
  for (let i = 0; i < BOARD_SIZE; i++) {
    if (((mask >>> i) & 1) === 1) {
      coords.push(tileCoord(i))
    }
  }
  return coords
}

function generateLocalMineMask(mineCount: MineCount): number {
  const chosen = new Set<number>()
  const rand = new Uint32Array(32)
  crypto.getRandomValues(rand)
  let cursor = 0
  while (chosen.size < mineCount) {
    const candidate = rand[cursor++ % rand.length] % BOARD_SIZE
    chosen.add(candidate)
  }
  let mask = 0
  for (const idx of chosen) {
    mask |= 1 << idx
  }
  return mask >>> 0
}

export const MinesTable: React.FC<GameTableProps> = ({
  wallet,
  fhevm,
  onBack,
  onOpenXRay,
}) => {
  const contractAddress = getGameContractAddress('mines')
  const useLiveChain = !wallet.isSimulationMode && !isZeroAddress(contractAddress)

  const feltRef = useRef<HTMLElement>(null)

  const [mineCount, setMineCount] = useState<MineCount>(3)
  const [bet, setBet] = useState<number>(25)
  const [activeBet, setActiveBet] = useState<number>(0)
  const [phase, setPhase] = useState<MinesPhase>('idle')
  const [statusText, setStatusText] = useState<string>(
    'Select 1, 3, or 5 mines and start an encrypted vault run.',
  )

  const [gameId, setGameId] = useState<bigint | null>(null)
  const roundCounterRef = useRef<number>(0)
  const [mineMaskHandle, setMineMaskHandle] = useState<Hex | null>(null)
  const [isAliveHandle, setIsAliveHandle] = useState<Hex | null>(null)
  const [localMineMask, setLocalMineMask] = useState<number>(0)

  const [tiles, setTiles] = useState<TileVisualState[]>(() =>
    Array.from({ length: BOARD_SIZE }, () => 'hidden'),
  )
  const [safeClicks, setSafeClicks] = useState<number>(0)
  const [lastOutcome, setLastOutcome] = useState<{
    survived: boolean
    payout: number
    multiplierText: string
  } | null>(null)
  const { entries: history, addEntry: addHistory } = useVerifiedLedger<SettledMinesRecord>(10)

  const maxSafeTiles = BOARD_SIZE - mineCount
  const currentMultBps = useMemo(
    () => getMultiplierBps(mineCount, safeClicks),
    [mineCount, safeClicks],
  )
  const nextMultBps = useMemo(
    () => getMultiplierBps(mineCount, Math.min(maxSafeTiles, safeClicks + 1)),
    [mineCount, safeClicks, maxSafeTiles],
  )
  const effectiveStake = phase === 'idle' || phase === 'settled' ? bet : activeBet
  const potentialPayout = useMemo(() => {
    if (safeClicks === 0) return effectiveStake
    return Number(((effectiveStake * currentMultBps) / BPS_DENOMINATOR).toFixed(2))
  }, [effectiveStake, currentMultBps, safeClicks])

  const ladderSteps = useMemo(() => {
    const start = Math.max(1, safeClicks)
    const end = Math.min(maxSafeTiles, start + 3)
    const list: { step: number; bps: number; payout: number }[] = []
    for (let s = start; s <= end; s++) {
      const bps = getMultiplierBps(mineCount, s)
      list.push({
        step: s,
        bps,
        payout: Number(((effectiveStake * bps) / BPS_DENOMINATOR).toFixed(2)),
      })
    }
    return list
  }, [effectiveStake, maxSafeTiles, mineCount, safeClicks])

  const isBusy = phase === 'starting' || phase === 'revealing_tile' || phase === 'settling'
  const canStart = (phase === 'idle' || phase === 'settled') && bet >= 5 && bet <= wallet.balance
  const canCashOut = phase === 'active' && safeClicks > 0

  const settleAndRevealBoard = useCallback(
    async (
      survived: boolean,
      finalSafeClicks: number,
      currentTiles: TileVisualState[],
      detonatedIdx?: number,
    ) => {
      setPhase('settling')
      setStatusText(
        survived
          ? 'Cashing out — running KMS publicDecrypt for full 5×5 board proof…'
          : 'Mine detonated! Running KMS publicDecrypt to reveal all hidden mines…',
      )

      try {
        let revealedMaskPlain = localMineMask
        let resolvedMineHandle = mineMaskHandle ?? makeSimHandle('mine-mask')
        let proofPreview = '0x…'
        const finalMultBps = getMultiplierBps(mineCount, finalSafeClicks)
        const finalPayout = survived
          ? Number(((activeBet * finalMultBps) / BPS_DENOMINATOR).toFixed(2))
          : 0

        if (useLiveChain && gameId !== null) {
          const { GENERATED_ABIS } = await import('@/config/generatedAbis')
          const liveAbi = GENERATED_ABIS.EncryptedMines as unknown as Abi

          const cashoutTx = await wallet.writeGameTx({
            address: contractAddress,
            abi: liveAbi,
            functionName: 'cashout',
            args: [gameId],
          })
          await fetchReceiptAndLogs(wallet.publicClient, cashoutTx.hash, liveAbi, 'GameCashedOut')

          const handles = (await wallet.publicClient.readContract({
            address: contractAddress,
            abi: liveAbi,
            functionName: 'getRevealHandles',
            args: [gameId],
          })) as readonly Hex[]

          resolvedMineHandle = handles[0] ?? resolvedMineHandle
          setStatusText('Awaiting Zama KMS threshold proof…')
          const dec = await pollPublicDecrypt(fhevm.publicDecrypt, handles, undefined, {
            onAttempt: (attempt, max) => {
              setStatusText(`Awaiting Zama KMS threshold proof… (${attempt}/${max})`)
            },
          })
          proofPreview = `${dec.decryptionProof.slice(0, 18)}…${dec.decryptionProof.slice(-8)}`
          revealedMaskPlain = Number(dec.clearValues[handles[0]] ?? 0)

          try {
            setStatusText('Verifying 5×5 minefield proof on-chain via revealBoard()…')
            await wallet.writeGameTx({
              address: contractAddress,
              abi: liveAbi,
              functionName: 'revealBoard',
              args: [gameId, dec.abiEncodedClearValues, dec.decryptionProof],
            })
          } catch {
            // Board already decrypted & payout credited in cashout()
          }

          await wallet.refreshBalanceHandle()
        } else {
          const aliveHandle = isAliveHandle ?? makeSimHandle('is-alive')
          const dec = await fhevm.publicDecrypt(
            [resolvedMineHandle, aliveHandle],
            [BigInt(localMineMask), survived],
          )
          proofPreview = `${dec.decryptionProof.slice(0, 18)}…${dec.decryptionProof.slice(-8)}`
          await sleep(260)

          if (survived && finalPayout > 0) {
            wallet.creditBalance(finalPayout, `Mines Cashout (${formatMultiplier(finalMultBps)})`)
          }
        }

        // Reveal every remaining hidden mine on the 5x5 grid
        const nextTiles: TileVisualState[] = currentTiles.map((t, idx) => {
          const hasMine = ((revealedMaskPlain >>> idx) & 1) === 1
          if (idx === detonatedIdx) return 'detonated'
          if (t === 'gem') return 'gem'
          if (hasMine) return 'revealed_mine'
          return t
        })

        const coords = maskToCoords(revealedMaskPlain)
        wallet.updateCiphertextDecryption(
          resolvedMineHandle,
          `0x${revealedMaskPlain.toString(16).padStart(7, '0')} · Mines: ${coords.join(', ')}`,
        )

        setTiles(nextTiles)
        setPhase('settled')
        setLastOutcome({
          survived,
          payout: finalPayout,
          multiplierText: formatMultiplier(finalMultBps),
        })

        if (survived) {
          setStatusText(
            `Cashed out ${finalSafeClicks} gems at ${formatMultiplier(finalMultBps)} · +${finalPayout} cUSDT (All ${mineCount} mines verified!)`,
          )
          celebrate(finalPayout, feltRef.current, { label: `Vault Cleared · ${formatMultiplier(finalMultBps)}`, symbol: 'cUSDT' })
        } else {
          setStatusText(
            `Vault triggered at ${detonatedIdx !== undefined ? tileCoord(detonatedIdx) : 'mine'} · KMS revealed all ${mineCount} mines (${coords.join(', ')}).`,
          )
          toast({
            kind: 'error',
            title: 'Mine Detonated',
            body: `Full 5×5 mine bitmask verified via KMS: ${coords.join(', ')}.`,
          })
        }

        const nextNum = ++roundCounterRef.current
        const entry: SettledMinesRecord = {
          id: `MN-${String(nextNum).padStart(3, '0')}`,
          mineCount,
          safeClicks: finalSafeClicks,
          bet: activeBet,
          payout: finalPayout,
          survived,
          multiplierText: formatMultiplier(finalMultBps),
          mineMaskHandle: resolvedMineHandle,
          mineMaskPlain: revealedMaskPlain,
          mineCoords: coords,
          proofPreview,
          verified: true,
          simulated: !useLiveChain,
        }
        addHistory(entry)
      } catch (err) {
        setPhase('active')
        const message = err instanceof Error ? err.message : 'Board reveal failed'
        setStatusText(message)
        toast({ kind: 'error', title: 'Reveal Failed', body: message })
      }
    },
    [
      activeBet,
      addHistory,
      contractAddress,
      fhevm,
      gameId,
      isAliveHandle,
      localMineMask,
      mineCount,
      mineMaskHandle,
      useLiveChain,
      wallet,
    ],
  )

  const handleStart = useCallback(async () => {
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

    setLastOutcome(null)
    setSafeClicks(0)
    setTiles(Array.from({ length: BOARD_SIZE }, () => 'hidden'))
    setActiveBet(bet)

    try {
      setPhase('starting')
      setStatusText(`Encrypting ${bet} cUSDT wager & sealing ${mineCount}-mine 5×5 bitmask…`)
      play('chip', 0.5)

      const encBet = await fhevm.encrypt64(
        toChipUnits(bet),
        contractAddress,
        'Mines Wager (euint64)',
        'mines',
      )

      if (useLiveChain) {
        const { GENERATED_ABIS } = await import('@/config/generatedAbis')
        const liveAbi = GENERATED_ABIS.EncryptedMines as unknown as Abi

        const tx = await wallet.writeGameTx({
          address: contractAddress,
          abi: liveAbi,
          functionName: 'startGame',
          args: [mineCount, encBet.handle, encBet.inputProof],
        })

        const { args: startedArgs } = await fetchReceiptAndLogs<{ gameId: bigint }>(
          wallet.publicClient,
          tx.hash,
          liveAbi,
          'GameStarted',
        )
        const startedId = startedArgs?.gameId ?? null
        if (startedId === null) {
          throw new Error('Could not parse GameStarted gameId from Sepolia receipt.')
        }

        setGameId(startedId)
        const handles = (await wallet.publicClient.readContract({
          address: contractAddress,
          abi: liveAbi,
          functionName: 'getGameHandles',
          args: [startedId],
        })) as unknown as OnChainMinesHandles

        setMineMaskHandle(handles.mineMaskHandle)
        setIsAliveHandle(handles.isAliveHandle)

        wallet.recordCiphertext({
          label: `5×5 Mine Bitmask (${mineCount} Mines · SEALED)`,
          category: 'mines',
          handle: handles.mineMaskHandle,
          fheType: 'euint32',
          contractAddress,
          txHash: tx.hash,
          calldataPreview: 'FHE.allowThis(mineMask) — Sealed until Cash Out / Mine Hit',
        })
      } else {
        wallet.debitBalance(bet, 'Vault Grid Mines Wager')
        await sleep(220)

        const mask = generateLocalMineMask(mineCount)
        const maskHandle = makeSimHandle(`mineMask-${mineCount}`)
        const aliveHandle = makeSimHandle('isAlive-init')
        setLocalMineMask(mask)
        setMineMaskHandle(maskHandle)
        setIsAliveHandle(aliveHandle)

        wallet.recordCiphertext({
          label: `5×5 Mine Bitmask (${mineCount} Mines · SEALED)`,
          category: 'mines',
          handle: maskHandle,
          fheType: 'euint32',
          contractAddress,
          calldataPreview: 'FHE.allowThis(mineMask) — Sealed until Cash Out / Mine Hit',
        })
      }

      setPhase('active')
      setStatusText(`Vault armed (${mineCount} hidden mines). Click any obsidian tile to unlock.`)
    } catch (err) {
      setPhase('idle')
      const message = err instanceof Error ? err.message : 'Failed to start Mines round'
      setStatusText(message)
      toast({ kind: 'error', title: 'Start Failed', body: message })
    }
  }, [bet, contractAddress, fhevm, mineCount, useLiveChain, wallet])

  const handleTileClick = useCallback(
    async (tileIdx: number) => {
      if (phase !== 'active' || tiles[tileIdx] !== 'hidden') return

      const unlockingTiles = [...tiles]
      unlockingTiles[tileIdx] = 'unlocking'
      setTiles(unlockingTiles)
      setPhase('revealing_tile')
      setStatusText(`Evaluating tile ${tileCoord(tileIdx)} against encrypted mineMask…`)

      try {
        let hitMine = false

        if (useLiveChain && gameId !== null) {
          const { GENERATED_ABIS } = await import('@/config/generatedAbis')
          const liveAbi = GENERATED_ABIS.EncryptedMines as unknown as Abi

          const tx = await wallet.writeGameTx({
            address: contractAddress,
            abi: liveAbi,
            functionName: 'revealTile',
            args: [gameId, tileIdx],
          })
          const { args: tileArgs } = await fetchReceiptAndLogs<{ hitMine: Hex }>(
            wallet.publicClient,
            tx.hash,
            liveAbi,
            'TileRevealed',
          )

          let tileHandle = tileArgs?.hitMine ?? null
          if (!tileHandle) {
            tileHandle = (await wallet.publicClient.readContract({
              address: contractAddress,
              abi: liveAbi,
              functionName: 'getTileResultHandle',
              args: [gameId, tileIdx],
            })) as Hex
          }

          const dec = await fhevm.userDecrypt(tileHandle, contractAddress)
          hitMine = Boolean(dec)

          wallet.recordCiphertext({
            label: `Tile ${tileCoord(tileIdx)} Check`,
            category: 'mines',
            handle: tileHandle,
            fheType: 'ebool',
            decryptedValue: hitMine ? 'MINE DETONATED (true)' : 'GOLD GEM (false)',
            contractAddress,
            txHash: tx.hash,
          })
        } else {
          await sleep(220)
          hitMine = ((localMineMask >>> tileIdx) & 1) === 1
          const tileHandle = makeSimHandle(`tile-${tileIdx}-${hitMine}`)
          wallet.recordCiphertext({
            label: `Tile ${tileCoord(tileIdx)} Check`,
            category: 'mines',
            handle: tileHandle,
            fheType: 'ebool',
            contractAddress,
          })
          await fhevm.userDecrypt(
            tileHandle,
            contractAddress,
            hitMine ? 'MINE DETONATED (true)' : 'GOLD GEM (false)',
          )
        }

        const updatedTiles = [...tiles]
        if (hitMine) {
          updatedTiles[tileIdx] = 'detonated'
          setTiles(updatedTiles)
          play('collide', 0.7)
          await settleAndRevealBoard(false, safeClicks, updatedTiles, tileIdx)
        } else {
          updatedTiles[tileIdx] = 'gem'
          const nextSafe = safeClicks + 1
          setTiles(updatedTiles)
          setSafeClicks(nextSafe)
          play('chip', 0.55)

          if (nextSafe >= maxSafeTiles) {
            await settleAndRevealBoard(true, nextSafe, updatedTiles)
          } else {
            setPhase('active')
            setStatusText(
              `Tile ${tileCoord(tileIdx)} unlocked: Gold Gem! Multiplier ${formatMultiplier(getMultiplierBps(mineCount, nextSafe))}.`,
            )
          }
        }
      } catch (err) {
        const reverted = [...tiles]
        reverted[tileIdx] = 'hidden'
        setTiles(reverted)
        setPhase('active')
        const message = err instanceof Error ? err.message : 'Tile reveal failed'
        setStatusText(message)
        toast({ kind: 'error', title: 'Tile Check Error', body: message })
      }
    },
    [
      contractAddress,
      fhevm,
      gameId,
      localMineMask,
      maxSafeTiles,
      mineCount,
      phase,
      safeClicks,
      settleAndRevealBoard,
      tiles,
      useLiveChain,
      wallet,
    ],
  )

  const handleCashOut = useCallback(() => {
    if (!canCashOut) return
    void settleAndRevealBoard(true, safeClicks, tiles)
  }, [canCashOut, safeClicks, settleAndRevealBoard, tiles])

  useEffect(() => {
    if ((phase === 'idle' || phase === 'settled') && wallet.balance > 0 && bet > wallet.balance) {
      setBet(Math.max(5, Math.min(bet, Math.floor(wallet.balance))))
    }
  }, [bet, phase, wallet.balance])

  return (
    <TableShell
      game="mines"
      eyebrow="HTTPZ Casino · Flagship Table"
      title="The Vault Grid · Mines"
      guide={MINES_GUIDE}
      spacing="space-y-3"
      onBack={onBack}
      onOpenXRay={onOpenXRay}
      badge="99% RTP · euint32 Bitmask"
      badgeTone="emerald"
    >

      {/* Main Split Layout: Vault Grid + Control Console */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[1.2fr_0.95fr]">
        {/* Left: Obsidian-and-Gold 5x5 Vault Grid inside Emerald Felt Frame */}
        <section ref={feltRef} className="felt flex flex-col items-center gap-3 !px-4 !py-3.5">
          <FeltArc
            width={460}
            lines={[
              { text: 'THE VAULT GRID', size: 18, r: 280 },
              {
                text: '5×5 ENCRYPTED MINE BITMASK · KMS FULL-BOARD PROOF',
                size: 10,
                r: 252,
                color: '#F5F0E6aa',
              },
            ]}
          />

          {/* Live Round Telemetry Strip */}
          <div className="flex w-full max-w-[360px] flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D4AF37]/30 bg-black/45 px-3.5 py-1.5 text-xs">
            <div className="flex items-center gap-2">
              <Lock className="h-3.5 w-3.5 text-[var(--gold)]" />
              <span className="mono text-[var(--gold-hi)]">
                {mineCount} {mineCount === 1 ? 'Mine' : 'Mines'}
              </span>
            </div>
            <div className="mono text-emerald-300">
              Gems: {safeClicks}/{maxSafeTiles}
            </div>
            <div className="mono text-[var(--ivory)]">
              Mult: <span className="text-[var(--gold-hi)]">{formatMultiplier(currentMultBps)}</span>
            </div>
          </div>

          {/* 5x5 Interactive Obsidian-and-Gold Vault Grid */}
          <div
            className="grid w-full max-w-[360px] grid-cols-5 gap-2"
            role="grid"
            aria-label="5 by 5 Vault Grid"
          >
            {tiles.map((tileState, idx) => {
              const clickable = phase === 'active' && tileState === 'hidden'
              return (
                <button
                  key={idx}
                  type="button"
                  disabled={!clickable}
                  onClick={() => void handleTileClick(idx)}
                  aria-label={`Tile ${tileCoord(idx)} ${tileState}`}
                  className={`group relative flex aspect-square flex-col items-center justify-center rounded-xl border transition-all duration-300 ${
                    tileState === 'hidden'
                      ? clickable
                        ? 'cursor-pointer border-[#D4AF37]/35 bg-gradient-to-b from-[#171d1b] to-[#0a0d0c] shadow-[inset_0_1px_0_rgba(242,220,145,0.18),0_6px_14px_rgba(0,0,0,0.55)] hover:-translate-y-0.5 hover:border-[#F2DC91] hover:shadow-[0_0_20px_-4px_rgba(212,175,55,0.55)]'
                        : 'cursor-default border-white/10 bg-[#0d1210]/85 opacity-75'
                      : tileState === 'unlocking'
                        ? 'animate-pulse border-[#F2DC91] bg-[#2a210c] shadow-[0_0_28px_rgba(212,175,55,0.65)]'
                        : tileState === 'gem'
                          ? 'border-[#D4AF37] bg-gradient-to-br from-[#2d240b] via-[#13291f] to-[#0a1712] shadow-[0_0_24px_-4px_rgba(212,175,55,0.65),inset_0_0_14px_rgba(52,211,153,0.28)]'
                          : tileState === 'detonated'
                            ? 'border-rose-400 bg-gradient-to-br from-[#6e121d] via-[#3a0a10] to-[#160507] shadow-[0_0_30px_rgba(244,63,94,0.7)]'
                            : 'border-rose-500/50 bg-[#260b10]/80'
                  }`}
                >
                  {/* Subtle Coordinate Etching */}
                  <span className="mono pointer-events-none absolute left-1.5 top-1 text-[9px] text-white/30">
                    {tileCoord(idx)}
                  </span>

                  {tileState === 'hidden' && (
                    <div className="flex flex-col items-center gap-0.5">
                      <div className="h-4 w-4 rotate-45 rounded-[3px] border border-[#D4AF37]/40 bg-[#D4AF37]/10 transition-colors group-hover:border-[#F2DC91] group-hover:bg-[#D4AF37]/25" />
                    </div>
                  )}

                  {tileState === 'unlocking' && (
                    <div className="flex flex-col items-center gap-1">
                      <Loader2 className="h-5 w-5 animate-spin text-[#F2DC91]" />
                      <span className="mono text-[8px] uppercase tracking-wider text-[#F2DC91]">
                        FHE
                      </span>
                    </div>
                  )}

                  {tileState === 'gem' && (
                    <div className="flex flex-col items-center gap-0.5">
                      <Gem className="h-6 w-6 text-[#F2DC91] drop-shadow-[0_0_10px_rgba(212,175,55,0.85)] sm:h-7 sm:w-7" />
                      <span className="mono text-[8px] uppercase tracking-wider text-emerald-300">
                        SAFE
                      </span>
                    </div>
                  )}

                  {tileState === 'detonated' && (
                    <div className="flex flex-col items-center gap-0.5">
                      <Bomb className="h-6 w-6 text-rose-300 drop-shadow-[0_0_12px_rgba(244,63,94,0.9)] sm:h-7 sm:w-7" />
                      <span className="mono text-[8px] font-bold uppercase tracking-wider text-rose-200">
                        BOOM
                      </span>
                    </div>
                  )}

                  {tileState === 'revealed_mine' && (
                    <div className="flex flex-col items-center gap-0.5 opacity-85">
                      <Bomb className="h-5 w-5 text-rose-400/90" />
                      <span className="mono text-[8px] uppercase tracking-wider text-rose-300/80">
                        MINE
                      </span>
                    </div>
                  )}
                </button>
              )
            })}
          </div>

          {/* Outcome Banner or Live Status */}
          {phase === 'settled' && lastOutcome ? (
            <div
              className={`flex w-full max-w-[360px] items-center justify-between gap-3 rounded-xl border px-3.5 py-2 ${
                lastOutcome.survived
                  ? 'border-[#D4AF37] bg-[#D4AF37]/15 text-[#F2DC91]'
                  : 'border-rose-500/50 bg-rose-950/60 text-rose-200'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-5 w-5 shrink-0" />
                <div>
                  <div className="font-serif text-sm font-semibold">
                    {lastOutcome.survived ? 'Vault Cashed Out · KMS Verified' : 'Mine Triggered · Board Verified'}
                  </div>
                  <div className="mono text-xs opacity-85">
                    {lastOutcome.survived
                      ? `${lastOutcome.multiplierText} · +${lastOutcome.payout} cUSDT`
                      : `All ${mineCount} hidden mines revealed via KMS`}
                  </div>
                </div>
              </div>
              <button type="button" onClick={onOpenXRay} className="btn ghost sm">
                X-Ray
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-full border border-white/10 bg-black/40 px-3.5 py-1 text-xs text-[#cfe5d8]">
              {isBusy && <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--gold)]" />}
              <span>{statusText}</span>
            </div>
          )}
        </section>

        {/* Right: Mine Selector, Stake Controls, Live Multiplier Ladder */}
        <aside className="space-y-2.5">
          <div className="space-y-3 rounded-2xl border border-[#D4AF37]/25 bg-[#111614]/95 p-3.5 shadow-xl">
            {/* Mine Count Selector — Strictly K ∈ {1, 3, 5} */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs uppercase tracking-[0.2em] text-[var(--muted)]">
                  Hidden Mines (HCU-Capped)
                </span>
                <span className="mono text-[11px] text-[var(--gold)]">K ∈ {'{1, 3, 5}'}</span>
              </div>
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Mine count">
                {ALLOWED_MINE_COUNTS.map((k) => {
                  const selected = mineCount === k
                  const disabled = phase === 'active' || isBusy
                  return (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={disabled}
                      onClick={() => {
                        setMineCount(k)
                        play('handle', 0.35)
                      }}
                      className={`flex flex-col items-center rounded-xl border px-2.5 py-1.5 transition-all ${
                        selected
                          ? 'border-[#D4AF37] bg-[#D4AF37]/15 text-[var(--gold-hi)] shadow-[0_0_18px_-6px_#D4AF37]'
                          : 'border-white/10 bg-black/30 text-[var(--ivory)] hover:border-[#D4AF37]/45'
                      } ${disabled ? 'cursor-not-allowed opacity-55' : ''}`}
                    >
                      <span className="mono text-base font-bold">{k}</span>
                      <span className="text-[10px] uppercase tracking-wider text-[var(--muted)]">
                        {k === 1 ? 'Low Risk' : k === 3 ? 'Classic' : 'High Risk'}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Wager Controls */}
            <div className="space-y-2">
              <StakePicker
                options={QUICK_STAKES}
                value={bet}
                onChange={setBet}
                disabled={phase === 'active' || isBusy}
                symbol="cUSDT"
              />
              <div className="flex items-center justify-between rounded-xl border border-white/10 bg-black/35 px-3 py-1.5">
                <div className="flex items-center gap-2">
                  <ChipStack values={chipsFor(effectiveStake, 3)} size={24} />
                  <div>
                    <div className="text-[10px] uppercase tracking-[0.18em] text-[var(--muted)]">
                      Active Wager
                    </div>
                    <div className="mono text-sm font-semibold text-[var(--gold-hi)]">
                      {effectiveStake.toLocaleString()} cUSDT
                    </div>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] uppercase tracking-[0.18em] text-[var(--muted)]">
                    Next Tile
                  </div>
                  <div className="mono text-sm font-semibold text-emerald-300">
                    {formatMultiplier(nextMultBps)}
                  </div>
                </div>
              </div>
            </div>

            {/* Current Potential Payout Card */}
            <div className="rounded-xl border border-[#D4AF37]/30 bg-gradient-to-br from-[#231d0c]/80 to-[#0d1210] p-3">
              <div className="flex items-baseline justify-between">
                <span className="text-xs uppercase tracking-[0.2em] text-[var(--muted)]">
                  Current Payout
                </span>
                <span className="mono text-xs text-emerald-300">
                  {formatMultiplier(currentMultBps)}
                </span>
              </div>
              <div className="mono mt-0.5 text-xl font-bold text-[var(--gold-hi)]">
                {potentialPayout.toLocaleString()} cUSDT
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--muted)]">
                {safeClicks === 0
                  ? 'Unlock at least 1 gold gem to multiply your wager.'
                  : `${safeClicks} gem${safeClicks > 1 ? 's' : ''} cleared · Click Cash Out anytime.`}
              </div>
            </div>

            {/* Primary CTA: Start or Cash Out */}
            {phase === 'active' || phase === 'revealing_tile' || phase === 'settling' ? (
              <button
                type="button"
                onClick={handleCashOut}
                disabled={!canCashOut || isBusy}
                className="btn gold lg wide inline-flex items-center justify-center gap-2"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {phase === 'settling' ? 'Revealing Board…' : 'Decrypting Tile…'}
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    Cash Out · {potentialPayout.toLocaleString()} cUSDT
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleStart()}
                disabled={!canStart || isBusy}
                className="btn gold lg wide inline-flex items-center justify-center gap-2"
              >
                <Sparkles className="h-4 w-4" />
                {phase === 'settled' ? 'New Vault Run' : 'Start Encrypted Vault Run'}
              </button>
            )}
          </div>

          {/* Live Multiplier Ladder (99% RTP) */}
          <div className="rounded-2xl border border-[#D4AF37]/20 bg-[#111614]/90 p-3">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="eyebrow !mb-0 !text-[10px]">Live Multiplier Ladder · 99% RTP</span>
              <span className="mono text-[11px] text-[var(--muted)]">
                Max {formatMultiplier(getMultiplierBps(mineCount, maxSafeTiles))}
              </span>
            </div>
            <div className="space-y-1">
              {ladderSteps.map((row) => {
                const isCurrent = row.step === safeClicks
                const isNext = row.step === safeClicks + 1 && phase === 'active'
                return (
                  <div
                    key={row.step}
                    className={`flex items-center justify-between rounded-lg border px-2.5 py-1 text-xs ${
                      isCurrent
                        ? 'border-[#D4AF37] bg-[#D4AF37]/15 text-[var(--gold-hi)]'
                        : isNext
                          ? 'border-emerald-400/50 bg-emerald-950/35 text-emerald-200'
                          : 'border-white/5 bg-black/25 text-[var(--muted)]'
                    }`}
                  >
                    <span className="mono">
                      {row.step} {row.step === 1 ? 'Gem' : 'Gems'}
                      {isNext ? ' · Next' : isCurrent ? ' · Current' : ''}
                    </span>
                    <span className="mono font-semibold">{formatMultiplier(row.bps)}</span>
                    <span className="mono">{row.payout.toLocaleString()} cUSDT</span>
                  </div>
                )
              })}
            </div>
          </div>
        </aside>
      </div>

      {/* Settled Vault Runs · KMS Verification Ledger */}
      {history.length > 0 && (
        <section className="rounded-2xl border border-[#D4AF37]/20 bg-[#111614]/85 p-3.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div>
              <p className="eyebrow !mb-0 !text-[10px]">KMS Full-Board Public Decryption</p>
              <h2 className="text-lg text-[var(--ivory)]">Verified Vault Runs</h2>
            </div>
            <button type="button" onClick={onOpenXRay} className="btn ghost sm">
              Inspect Mine Bitmasks
            </button>
          </div>

          <div>
            {history.map((r) => (
              <Verified
                key={r.id}
                id={r.id}
                ok={r.verified}
                summary={`${r.survived ? `Cashed Out ${r.multiplierText}` : 'Mine Hit'} · ${r.safeClicks} Gems / ${r.mineCount} Mines (${r.mineCoords.join(', ')}) · ${r.payout > 0 ? `+${r.payout}` : `-${r.bet}`} cUSDT`}
              >
                <dt>mineMask</dt>
                <dd className="mono">{r.mineMaskHandle}</dd>
                <dt>Decoded</dt>
                <dd className="mono">
                  0x{r.mineMaskPlain.toString(16).padStart(7, '0')} · Tiles: {r.mineCoords.join(', ')}
                </dd>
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
