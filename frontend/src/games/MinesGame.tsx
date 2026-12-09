import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bomb, Lock } from 'lucide-react';
import {
  GameStageFrame,
  StageResultPlaque,
  WagerAmountField,
  type StageProofStatus,
} from '@/components/shell';
import { ThreeMinesStage } from '@/components/three/ThreeMinesStage';
import { GAMES_BY_ID } from '@/data/games';
import {
  liveMinesFinishAndReveal,
  liveMinesRevealTile,
  liveMinesStart,
} from '@/lib/fhe';
import { useCasino, type WagerReceipt } from '@/store/casinoStore';

type RoundPhase = 'idle' | 'playing' | 'cashed' | 'busted';
type MineCount = 1 | 3 | 5;

const TOTAL_TILES = 25;
const MINE_OPTIONS: readonly MineCount[] = [1, 3, 5];
const QUICK_BETS = [10, 25, 50, 100] as const;

function calcMultiplier(mines: number, safeCleared: number): number {
  if (safeCleared <= 0) return 1;
  // Exact EncryptedMines.sol integer BPS math (RTP_BPS = 9900, BPS_DENOMINATOR = 10000)
  let num = 9900n;
  let den = 1n;
  for (let i = 0; i < safeCleared; i += 1) {
    num *= BigInt(TOTAL_TILES - i);
    den *= BigInt(TOTAL_TILES - mines - i);
  }
  if (den <= 0n) return 1;
  const bps = Number(num / den);
  return Math.max(1.01, bps / 10_000);
}

function generateMineSet(count: number): Set<number> {
  const pool = Array.from({ length: TOTAL_TILES }, (_, i) => i);
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return new Set(pool.slice(0, count));
}

export function MinesGame() {
  const game = GAMES_BY_ID.mines;
  const casino = useCasino();
  const {
    balance,
    balanceDecrypted,
    networkMode,
    walletConnected,
    isLiveSepolia,
    placeWager,
    settleWager,
    playSfx,
    openWalletDrawer,
    openConnectModal,
  } = casino;

  const [wager, setWager] = useState<number>(10);
  const [mineCount, setMineCount] = useState<MineCount>(3);
  const [phase, setPhase] = useState<RoundPhase>('idle');
  const [mines, setMines] = useState<Set<number>>(() => new Set());
  const [revealed, setRevealed] = useState<Set<number>>(() => new Set());
  const [detonatedIndex, setDetonatedIndex] = useState<number | null>(null);
  const [receipt, setReceipt] = useState<WagerReceipt | null>(null);
  const [proofStatus, setProofStatus] = useState<StageProofStatus>('idle');
  const [proofLabel, setProofLabel] = useState<string>(game.fheSummary);
  const [statusBanner, setStatusBanner] = useState<{
    tone: 'neutral' | 'win' | 'loss';
    text: string;
  }>({
    tone: 'neutral',
    text: 'Configure mines and lock an encrypted bitmask to begin.',
  });

  const [liveBusy, setLiveBusy] = useState<boolean>(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  const settleTimerRef = useRef<number | null>(null);
  const liveGameIdRef = useRef<bigint | null>(null);
  const liveCashedOutRef = useRef<{ gameId: bigint; multiplierBps?: number } | null>(null);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
    };
  }, []);

  const clearedCount = revealed.size;
  const maxSafe = TOTAL_TILES - mineCount;
  const currentMult = useMemo(() => calcMultiplier(mineCount, clearedCount), [mineCount, clearedCount]);
  const nextMult = useMemo(
    () => (clearedCount < maxSafe ? calcMultiplier(mineCount, clearedCount + 1) : currentMult),
    [mineCount, clearedCount, maxSafe, currentMult],
  );
  const activeWager = receipt?.wager ?? wager;
  const currentPayout = Math.round(activeWager * currentMult * 100) / 100;
  const nextPayout = Math.round(activeWager * nextMult * 100) / 100;

  const upcomingSteps = useMemo(() => {
    const startStep = Math.max(1, Math.min(clearedCount + 1, maxSafe - 3));
    const steps: Array<{ step: number; mult: number; active: boolean; done: boolean }> = [];
    const endStep = Math.min(maxSafe, startStep + 3);
    for (let s = startStep; s <= endStep; s += 1) {
      steps.push({
        step: s,
        mult: calcMultiplier(mineCount, s),
        active: s === clearedCount + 1 && phase === 'playing',
        done: s <= clearedCount,
      });
    }
    return steps;
  }, [clearedCount, maxSafe, mineCount, phase]);

  const finishCashout = useCallback(
    (
      activeReceipt: WagerReceipt,
      safeCleared: number,
      mineSet: Set<number>,
      count: MineCount,
    ) => {
      const mult = calcMultiplier(count, safeCleared);
      const payout = Math.round(activeReceipt.wager * mult * 100) / 100;
      const sortedMines = Array.from(mineSet).sort((a, b) => a - b);

      setPhase('cashed');
      setProofStatus('decrypting');
      setProofLabel('Verifying KMS threshold proof for sealed minefield...');
      setStatusBanner({
        tone: 'win',
        text: `Cashed out ${mult.toFixed(2)}× (+${(payout - activeReceipt.wager).toFixed(2)} net · ${payout.toFixed(2)} paid)`,
      });

      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
      settleTimerRef.current = window.setTimeout(() => {
        setProofStatus('verified');
        setProofLabel(`KMS verified · Mines at [${sortedMines.join(', ')}]`);
        settleWager('mines', activeReceipt.wager, payout, 'win', {
          handle: activeReceipt.handle,
          fheType: 'euint32',
          secretLabel: `Minefield Bitmask (${count} ${count === 1 ? 'Mine' : 'Mines'})`,
          decryptedValue: `Mines at [${sortedMines.join(', ')}] | ${safeCleared} Safe Cleared (${mult.toFixed(2)}x)`,
        });
      }, 220);
    },
    [settleWager],
  );

  const finishLiveMines = useCallback(
    async (
      gameId: bigint,
      activeReceipt: WagerReceipt,
      safeCleared: number,
      count: MineCount,
      detonatedIdx: number | null,
    ) => {
      setLiveBusy(true);
      setProofStatus('decrypting');
      setProofLabel('Settling minefield & polling Zama KMS proof...');
      try {
        const alreadyCashed = liveCashedOutRef.current?.gameId === gameId;
        // EncryptedMines.sol requires cashout() before revealBoard() to mark mineMask publicly decryptable (pays 0 if busted)
        const rev = await liveMinesFinishAndReveal(
          casino,
          gameId,
          !alreadyCashed,
          (msg) => {
            if (!mountedRef.current) return;
            setProofLabel(msg);
          },
          (info) => {
            liveCashedOutRef.current = { gameId, multiplierBps: info.multiplierBps };
          },
        );
        if (!mountedRef.current) return;
        const realMines = new Set(rev.mineIndices);
        const sortedMines = [...rev.mineIndices].sort((a, b) => a - b);
        const survived = detonatedIdx === null && rev.survived;
        const confirmedBps = rev.multiplierBps ?? liveCashedOutRef.current?.multiplierBps;
        setMines(realMines);
        liveGameIdRef.current = null;
        liveCashedOutRef.current = null;
        setLiveBusy(false);

        if (survived) {
          const mult = confirmedBps ? confirmedBps / 10_000 : calcMultiplier(count, safeCleared);
          const payout = Math.round(activeReceipt.wager * mult * 100) / 100;
          setPhase('cashed');
          setProofStatus('verified');
          setProofLabel(`Sepolia #${gameId.toString()} · KMS verified · Mines [${sortedMines.join(', ')}]`);
          setStatusBanner({
            tone: 'win',
            text: `Cashed out ${mult.toFixed(2)}× (+${(payout - activeReceipt.wager).toFixed(2)} net · ${payout.toFixed(2)} paid)`,
          });
          settleWager(
            'mines',
            activeReceipt.wager,
            payout,
            'win',
            {
              handle: activeReceipt.handle,
              roundId: activeReceipt.roundId,
              fheType: 'euint32',
              secretLabel: `Minefield Bitmask (${count} ${count === 1 ? 'Mine' : 'Mines'})`,
              decryptedValue: `Mines at [${sortedMines.join(', ')}] | ${safeCleared} Safe Cleared (${mult.toFixed(2)}x)`,
              txHash: rev.revealTxHash,
              proofSignature: rev.proofSignature,
            },
            { txHash: rev.revealTxHash },
          );
        } else {
          setPhase('busted');
          setProofStatus('verified');
          setProofLabel(
            `Sepolia #${gameId.toString()} · KMS verified · Mines [${sortedMines.join(', ')}]`,
          );
          setStatusBanner({
            tone: 'loss',
            text:
              detonatedIdx !== null
                ? `Mine detonated on tile #${detonatedIdx + 1} · All ${count} sealed mines revealed`
                : `Mine hit verified on-chain · All ${count} sealed mines revealed`,
          });
          settleWager(
            'mines',
            activeReceipt.wager,
            0,
            'loss',
            {
              handle: activeReceipt.handle,
              roundId: activeReceipt.roundId,
              fheType: 'euint32',
              secretLabel: `Minefield Bitmask (${count} ${count === 1 ? 'Mine' : 'Mines'})`,
              decryptedValue: `Mines at [${sortedMines.join(', ')}]${detonatedIdx !== null ? ` | Hit tile #${detonatedIdx + 1}` : ''}`,
              txHash: rev.revealTxHash,
              proofSignature: rev.proofSignature,
            },
            { txHash: rev.revealTxHash },
          );
        }
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Failed to settle EncryptedMines on Sepolia.';
        setLiveBusy(false);
        setLiveError(msg);
        setProofLabel(msg);
      }
    },
    [casino, settleWager],
  );

  const handleStartRound = async () => {
    if (phase === 'playing' || liveBusy) return;
    if (networkMode === 'sepolia' && !walletConnected) {
      openConnectModal('Create a gas-free wallet or connect MetaMask to play Mines on Sepolia.');
      return;
    }
    const cleanWager = Math.round(wager * 100) / 100;
    const balanceOk = (isLiveSepolia && !balanceDecrypted) || cleanWager <= balance;
    if (cleanWager < game.minBet || cleanWager > game.maxBet || !balanceOk) return;
    setLiveError(null);

    if (isLiveSepolia) {
      setLiveBusy(true);
      setProofStatus('encrypted');
      setProofLabel(`Sealing 5×5 encrypted minefield (${mineCount} mines) on Sepolia...`);
      setStatusBanner({
        tone: 'neutral',
        text: 'Encrypting stake & sealing minefield bitmask on Sepolia...',
      });
      playSfx('cipher');
      try {
        const res = await liveMinesStart(casino, cleanWager, mineCount, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;
        const newReceipt = placeWager(
          'mines',
          cleanWager,
          'euint32',
          `Minefield Bitmask (${mineCount} ${mineCount === 1 ? 'Mine' : 'Mines'})`,
          { handle: res.betHandle, txHash: res.txHash, skipBalanceCheck: true },
        );
        setLiveBusy(false);
        if (!newReceipt) return;
        liveGameIdRef.current = res.gameId;
        liveCashedOutRef.current = null;
        setMines(new Set());
        setRevealed(new Set());
        setDetonatedIndex(null);
        setReceipt(newReceipt);
        setPhase('playing');
        setProofStatus('encrypted');
        setProofLabel(`Sepolia #${res.gameId.toString()} · 25-tile bitmask sealed (${mineCount} hidden)`);
        setStatusBanner({
          tone: 'neutral',
          text: 'On-chain ciphertext armed. Select any titanium tile to sweep via EIP-712 decrypt.',
        });
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Failed to start Mines on Sepolia.';
        setLiveBusy(false);
        setProofStatus('idle');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const newReceipt = placeWager(
      'mines',
      cleanWager,
      'euint32',
      `Minefield Bitmask (${mineCount} ${mineCount === 1 ? 'Mine' : 'Mines'})`,
    );
    if (!newReceipt) return;

    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
    }

    liveGameIdRef.current = null;
    liveCashedOutRef.current = null;
    const freshMines = generateMineSet(mineCount);
    setMines(freshMines);
    setRevealed(new Set());
    setDetonatedIndex(null);
    setReceipt(newReceipt);
    setPhase('playing');
    setProofStatus('encrypted');
    setProofLabel(`25-tile bitmask sealed in euint32 (${mineCount} hidden)`);
    setStatusBanner({
      tone: 'neutral',
      text: 'Ciphertext armed. Select any titanium vault tile to sweep for emerald gems.',
    });
    playSfx('cipher');
  };

  const handleTileClick = async (index: number) => {
    if (phase !== 'playing' || !receipt || revealed.has(index) || liveBusy) return;
    setLiveError(null);

    const liveGameId = liveGameIdRef.current;
    if (liveGameId !== null) {
      setLiveBusy(true);
      setProofStatus('decrypting');
      setProofLabel(`Sweeping tile #${index + 1} on Sepolia...`);
      setStatusBanner({
        tone: 'neutral',
        text: `Sweeping tile #${index + 1} on-chain & decrypting result privately...`,
      });
      try {
        const res = await liveMinesRevealTile(casino, liveGameId, index, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;

        if (res.hitMine) {
          setDetonatedIndex(index);
          setMines(new Set([index]));
          setStatusBanner({
            tone: 'loss',
            text: `Mine detonated on tile #${index + 1} · Requesting KMS full-board reveal...`,
          });
          await finishLiveMines(liveGameId, receipt, revealed.size, mineCount, index);
          return;
        }

        const nextRevealed = new Set(revealed);
        nextRevealed.add(index);
        setRevealed(nextRevealed);
        setLiveBusy(false);
        playSfx('reveal');

        if (nextRevealed.size >= maxSafe) {
          await finishLiveMines(liveGameId, receipt, nextRevealed.size, mineCount, null);
        } else {
          const m = calcMultiplier(mineCount, nextRevealed.size);
          setProofStatus('encrypted');
          setProofLabel(`Sepolia #${liveGameId.toString()} · Tile #${index + 1} verified safe`);
          setStatusBanner({
            tone: 'win',
            text: `Safe gem #${nextRevealed.size} cleared · Current ${m.toFixed(2)}x (${(receipt.wager * m).toFixed(2)} cUSDT)`,
          });
        }
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Tile reveal failed on Sepolia.';
        setLiveBusy(false);
        setProofStatus('encrypted');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    if (mines.has(index)) {
      const sortedMines = Array.from(mines).sort((a, b) => a - b);
      setDetonatedIndex(index);
      setPhase('busted');
      setProofStatus('decrypting');
      setProofLabel('Decrypting minefield bitmask via Zama KMS...');
      setStatusBanner({
        tone: 'loss',
        text: `Mine detonated on tile #${index + 1} · All ${mineCount} sealed mines revealed`,
      });

      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
      settleTimerRef.current = window.setTimeout(() => {
        setProofStatus('verified');
        setProofLabel(`KMS verified · Detonated #${index + 1} | Mines [${sortedMines.join(', ')}]`);
        settleWager('mines', receipt.wager, 0, 'loss', {
          handle: receipt.handle,
          fheType: 'euint32',
          secretLabel: `Minefield Bitmask (${mineCount} ${mineCount === 1 ? 'Mine' : 'Mines'})`,
          decryptedValue: `Mines at [${sortedMines.join(', ')}] | Hit tile #${index + 1}`,
        });
      }, 180);
      return;
    }

    const nextRevealed = new Set(revealed);
    nextRevealed.add(index);
    setRevealed(nextRevealed);
    playSfx('reveal');

    if (nextRevealed.size >= maxSafe) {
      finishCashout(receipt, nextRevealed.size, mines, mineCount);
    } else {
      const m = calcMultiplier(mineCount, nextRevealed.size);
      setStatusBanner({
        tone: 'win',
        text: `Safe gem #${nextRevealed.size} cleared · Current ${m.toFixed(2)}x (${(receipt.wager * m).toFixed(2)} cUSDT)`,
      });
    }
  };

  const handleRandomPick = () => {
    if (phase !== 'playing' || liveBusy) return;
    const candidates: number[] = [];
    for (let i = 0; i < TOTAL_TILES; i += 1) {
      if (!revealed.has(i)) candidates.push(i);
    }
    if (candidates.length === 0) return;
    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    void handleTileClick(picked);
  };

  const handleCashOut = async () => {
    if (phase !== 'playing' || !receipt || clearedCount === 0 || liveBusy) return;
    const liveGameId = liveGameIdRef.current;
    if (liveGameId !== null) {
      await finishLiveMines(liveGameId, receipt, clearedCount, mineCount, null);
      return;
    }
    finishCashout(receipt, clearedCount, mines, mineCount);
  };

  const needsConnect = networkMode === 'sepolia' && !walletConnected;
  const sealedLiveBalance = isLiveSepolia && !balanceDecrypted;
  const canBet =
    !liveBusy &&
    wager >= game.minBet &&
    wager <= game.maxBet &&
    (needsConnect || sealedLiveBalance || wager <= balance);
  const maxAllowed = Math.min(balance, game.maxBet);

  return (
    <GameStageFrame
      gameId="mines"
      activeHandle={receipt?.handle ?? null}
      proofStatus={proofStatus}
      proofLabel={proofLabel}
      controls={
        <div className="flex flex-col gap-4">
          <WagerAmountField
            value={wager}
            onChange={setWager}
            min={game.minBet}
            max={game.maxBet}
            disabled={phase === 'playing' || liveBusy}
          />

          {/* Quick Chips + Max */}
          <div className="grid grid-cols-5 gap-1.5">
            {QUICK_BETS.map((amt) => (
              <button
                key={amt}
                type="button"
                disabled={phase === 'playing' || liveBusy || (!sealedLiveBalance && !needsConnect && amt > balance)}
                onClick={() => {
                  setWager(amt);
                  playSfx('click');
                }}
                className="h-8 sm:h-7 rounded-md bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] font-mono-num text-[12px] font-semibold text-[#8E95A5] hover:text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-40"
              >
                {amt}
              </button>
            ))}
            <button
              type="button"
              disabled={phase === 'playing' || balance < game.minBet}
              onClick={() => {
                setWager(Math.floor(maxAllowed * 100) / 100);
                playSfx('click');
              }}
              className="h-8 sm:h-7 rounded-md bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.08] font-mono text-[12px] font-semibold text-[#E6B23C] transition-colors cursor-pointer disabled:opacity-40"
            >
              Max
            </button>
          </div>

          {/* Mine Count Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-semibold text-[#F4F5F7]">Hidden Mines (K)</span>
              <span className="font-mono-num text-[12px] text-[#8E95A5]">
                {maxSafe} Gems / {mineCount} {mineCount === 1 ? 'Mine' : 'Mines'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {MINE_OPTIONS.map((k) => {
                const selected = mineCount === k;
                return (
                  <button
                    key={k}
                    type="button"
                    disabled={phase === 'playing'}
                    onClick={() => {
                      setMineCount(k);
                      playSfx('toggle');
                    }}
                    className={[
                      'flex h-10 items-center justify-center gap-1.5 rounded-lg border font-mono-num text-[14px] font-semibold transition-colors cursor-pointer disabled:opacity-45',
                      selected
                        ? 'bg-[#1F2533] border-[#E6B23C]/70 text-[#F4F5F7]'
                        : 'bg-[#171C26] border-white/[0.08] text-[#8E95A5] hover:text-[#F4F5F7] hover:border-white/[0.16]',
                    ].join(' ')}
                  >
                    <Bomb strokeWidth={1.8} className="h-3.5 w-3.5" />
                    <span>{k}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Primary Matte-Gold CTA */}
          {phase === 'playing' ? (
            <button
              type="button"
              disabled={clearedCount === 0 || liveBusy}
              onClick={handleCashOut}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:bg-[#1F2533] disabled:text-[#8E95A5] px-4 text-[15px] font-semibold text-[#0E1117] transition-all cursor-pointer active:scale-[0.985]"
            >
              <span>
                {liveBusy
                  ? 'Confirming on Sepolia...'
                  : clearedCount === 0
                    ? 'Reveal a Tile to Cash Out'
                    : `Cash Out ${currentPayout.toFixed(2)} cUSDT`}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!canBet}
              onClick={handleStartRound}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 px-4 text-[15px] font-semibold text-[#0E1117] transition-all cursor-pointer active:scale-[0.985]"
            >
              <span>
                {liveBusy
                  ? 'Sealing on Sepolia...'
                  : needsConnect
                    ? 'Connect Wallet to Play'
                    : phase === 'idle'
                      ? 'Start Sealed Round'
                      : 'Play Again'}
              </span>
            </button>
          )}

          {/* Secondary Utility: Pick Random Tile during active play */}
          {phase === 'playing' ? (
            <button
              type="button"
              disabled={liveBusy}
              onClick={handleRandomPick}
              className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.1] hover:border-white/[0.18] disabled:opacity-45 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
            >
              <span>Sweep Random Tile</span>
            </button>
          ) : null}

          {liveError ? (
            <div className="rounded-lg bg-[#2A141A] border border-[#F2485B]/35 px-3 py-2 text-[12px] leading-snug text-[#FCA5A5] break-words [overflow-wrap:anywhere]">
              {liveError}
            </div>
          ) : null}

          {!needsConnect && !sealedLiveBalance && balance < game.minBet && phase !== 'playing' ? (
            <button
              type="button"
              onClick={() => openWalletDrawer('deposit')}
              className="w-full rounded-lg border border-white/[0.1] bg-[#1F2533] hover:border-white/[0.2] px-3 py-2 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
            >
              Add cUSDT to play
            </button>
          ) : null}

          {/* Telemetry Readout Card */}
          <div className="rounded-lg bg-[#171C26] border border-white/[0.08] p-3.5 space-y-2 text-[13px]">
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Current Multiplier</span>
              <span className="font-mono-num font-semibold text-[#34D399]">
                {currentMult.toFixed(2)}x
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Next Gem Payout</span>
              <span className="font-mono-num font-semibold text-[#E6B23C]">
                {nextMult.toFixed(2)}x ({nextPayout.toFixed(2)})
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Tiles Remaining</span>
              <span className="font-mono-num text-[#F4F5F7]">
                {TOTAL_TILES - clearedCount} / {TOTAL_TILES}
              </span>
            </div>
          </div>
        </div>
      }
      stage={
        <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-between gap-1.5 sm:gap-2 px-2 py-2 sm:px-6 sm:py-3 overflow-hidden">
          {/* Top Progressive Next-Tile Multiplier Strip */}
          <div className="flex w-full max-w-[560px] min-w-0 shrink-0 items-center justify-between gap-1.5 sm:gap-2 rounded-lg bg-[#171C26]/90 border border-white/[0.08] px-2 py-1.5 sm:px-3 sm:py-2 backdrop-blur-sm">
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <span
                className={[
                  'inline-flex h-6 items-center gap-1 sm:gap-1.5 whitespace-nowrap rounded-md bg-[#1F2533] border border-white/[0.08] px-1.5 sm:px-2 font-mono text-[10px] sm:text-[11px] font-semibold',
                  phase === 'playing'
                    ? 'text-[#F4F5F7]'
                    : phase === 'busted'
                      ? 'text-[#F2485B]'
                      : 'text-[#8E95A5]',
                ].join(' ')}
              >
                {phase === 'playing' ? (
                  <Lock strokeWidth={1.8} className="h-2.5 w-2.5 sm:h-3 sm:w-3 text-[#8E95A5]" />
                ) : null}
                <span>{clearedCount}/{maxSafe} GEMS</span>
              </span>
            </div>

            <div className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <div className="flex w-max min-w-full items-center justify-end gap-1 sm:gap-1.5">
                {upcomingSteps.map((item) => (
                  <div
                    key={item.step}
                    className={[
                      'flex shrink-0 items-center gap-0.5 sm:gap-1 rounded-md bg-[#1F2533] px-1.5 py-0.5 sm:px-2 sm:py-1 font-mono-num text-[11px] sm:text-[12px] font-semibold border transition-colors',
                      item.active
                        ? 'border-[#E6B23C]/65 text-[#E6B23C]'
                        : item.done
                          ? 'border-white/[0.1] text-[#34D399]'
                          : 'border-white/[0.08] text-[#8E95A5]',
                    ].join(' ')}
                  >
                    <span className="text-[9.5px] sm:text-[10.5px] opacity-70">#{item.step}</span>
                    <span>{item.mult.toFixed(2)}x</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Center Real-Time Interactive PBR 3D 5x5 Vault Board */}
          <div className="relative flex min-h-0 flex-1 w-full max-w-[780px] items-center justify-center">
            <ThreeMinesStage
              phase={phase}
              mines={mines}
              revealed={revealed}
              detonatedIndex={detonatedIndex}
              onTileClick={handleTileClick}
              className="h-full w-full"
            />
          </div>

          {/* Bottom Sculpted Outcome / Telemetry Plaque */}
          <StageResultPlaque
            fullWidth
            className="max-w-[560px] shrink-0"
            tone={
              statusBanner.tone === 'win'
                ? 'win'
                : statusBanner.tone === 'loss'
                  ? 'loss'
                  : 'neutral'
            }
            eyebrow={
              statusBanner.tone === 'win'
                ? phase === 'cashed'
                  ? 'Cashed'
                  : 'Cleared'
                : statusBanner.tone === 'loss'
                  ? 'Detonated'
                  : 'Vault Grid'
            }
            headline={statusBanner.text}
          />
        </div>
      }
    />
  );
}

export default MinesGame;
