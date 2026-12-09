import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, Trash2, Undo2 } from 'lucide-react';
import {
  GameStageFrame,
  StageResultPlaque,
  WagerAmountField,
  type StageProofStatus,
} from '@/components/shell';
import { EUROPEAN_WHEEL_ORDER, ThreeRouletteStage } from '@/components/three/ThreeRouletteStage';
import { playLiveRoulette } from '@/lib/fhe';
import { useCasino, type WagerOutcome } from '@/store/casinoStore';

function encodeSpotForContract(spot: BetSpotKey): { betType: 0 | 1 | 2 | 3 | 4 | 5; pick: number } | null {
  if (spot.startsWith('num:')) {
    const n = Number.parseInt(spot.slice(4), 10);
    if (n >= 0 && n <= 36) return { betType: 0, pick: n };
    return null;
  }
  switch (spot) {
    case 'red':
      return { betType: 1, pick: 0 };
    case 'black':
      return { betType: 2, pick: 0 };
    case 'even':
      return { betType: 3, pick: 0 };
    case 'odd':
      return { betType: 4, pick: 0 };
    case 'dozen:1':
      return { betType: 5, pick: 1 };
    case 'dozen:2':
      return { betType: 5, pick: 2 };
    case 'dozen:3':
      return { betType: 5, pick: 3 };
    default:
      return null;
  }
}

const WHEEL_ORDER = EUROPEAN_WHEEL_ORDER;

const RED_NUMBERS = new Set<number>([
  1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
]);

type BetSpotKey =
  | `num:${number}`
  | 'dozen:1'
  | 'dozen:2'
  | 'dozen:3'
  | 'low'
  | 'even'
  | 'red'
  | 'black'
  | 'odd'
  | 'high';

interface SpinHistoryItem {
  id: string;
  num: number;
}

function getPocketColor(num: number): 'green' | 'red' | 'black' {
  if (num === 0) return 'green';
  return RED_NUMBERS.has(num) ? 'red' : 'black';
}

function evaluateBetSpot(spot: BetSpotKey, winningNumber: number): number {
  if (spot.startsWith('num:')) {
    const n = Number.parseInt(spot.slice(4), 10);
    return n === winningNumber ? 36 : 0;
  }
  if (winningNumber === 0) return 0;
  switch (spot) {
    case 'dozen:1':
      return winningNumber >= 1 && winningNumber <= 12 ? 3 : 0;
    case 'dozen:2':
      return winningNumber >= 13 && winningNumber <= 24 ? 3 : 0;
    case 'dozen:3':
      return winningNumber >= 25 && winningNumber <= 36 ? 3 : 0;
    case 'low':
      return winningNumber >= 1 && winningNumber <= 18 ? 2 : 0;
    case 'high':
      return winningNumber >= 19 && winningNumber <= 36 ? 2 : 0;
    case 'even':
      return winningNumber % 2 === 0 ? 2 : 0;
    case 'odd':
      return winningNumber % 2 === 1 ? 2 : 0;
    case 'red':
      return RED_NUMBERS.has(winningNumber) ? 2 : 0;
    case 'black':
      return !RED_NUMBERS.has(winningNumber) ? 2 : 0;
    default:
      return 0;
  }
}

function formatSpotLabel(spot: BetSpotKey): string {
  if (spot.startsWith('num:')) return `#${spot.slice(4)}`;
  switch (spot) {
    case 'dozen:1':
      return '1st 12';
    case 'dozen:2':
      return '2nd 12';
    case 'dozen:3':
      return '3rd 12';
    case 'low':
      return '1-18';
    case 'high':
      return '19-36';
    case 'even':
      return 'EVEN';
    case 'odd':
      return 'ODD';
    case 'red':
      return 'RED';
    case 'black':
      return 'BLACK';
    default:
      return spot;
  }
}

const BOARD_ROWS: readonly (readonly number[])[] = [
  [3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36],
  [2, 5, 8, 11, 14, 17, 20, 23, 26, 29, 32, 35],
  [1, 4, 7, 10, 13, 16, 19, 22, 25, 28, 31, 34],
] as const;

const CHIP_STEPS = [5, 10, 25, 50, 100] as const;

export function RouletteGame() {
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
    formatCUSDT,
    openConnectModal,
  } = casino;

  const [chipValue, setChipValue] = useState<number>(10);
  const [bets, setBets] = useState<Partial<Record<BetSpotKey, number>>>({ red: 10 });
  const [betStack, setBetStack] = useState<{ spot: BetSpotKey; amount: number }[]>([
    { spot: 'red', amount: 10 },
  ]);
  const [lastRoundBets, setLastRoundBets] = useState<Partial<Record<BetSpotKey, number>>>({
    red: 10,
  });

  const [spinning, setSpinning] = useState<boolean>(false);
  const [targetIndex, setTargetIndex] = useState<number>(() => WHEEL_ORDER.indexOf(17));
  const [spinTrigger, setSpinTrigger] = useState<number>(0);
  const [winningNumber, setWinningNumber] = useState<number | null>(null);
  const [lastResultBanner, setLastResultBanner] = useState<{
    text: string;
    detail: string;
    tone: 'win' | 'push' | 'loss';
  } | null>(null);
  const [history, setHistory] = useState<SpinHistoryItem[]>([
    { id: 'r-1', num: 17 },
    { id: 'r-2', num: 32 },
    { id: 'r-3', num: 0 },
    { id: 'r-4', num: 19 },
    { id: 'r-5', num: 8 },
    { id: 'r-6', num: 23 },
  ]);

  const [activeHandle, setActiveHandle] = useState<string | null>(null);
  const [proofStatus, setProofStatus] = useState<StageProofStatus>('idle');
  const [proofLabel, setProofLabel] = useState<string>(
    'Single-zero pocket 0 to 36 computed inside sealed euint8',
  );
  const [liveError, setLiveError] = useState<string | null>(null);

  const pendingSettleRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const needsConnect = networkMode === 'sepolia' && !walletConnected;
  const sealedLiveBalance = isLiveSepolia && !balanceDecrypted;

  const totalWager = useMemo(() => {
    let sum = 0;
    for (const val of Object.values(bets)) {
      if (typeof val === 'number') sum += val;
    }
    return Math.round(sum * 100) / 100;
  }, [bets]);

  const handleBallDrop = useCallback(() => {
    setProofStatus('decrypting');
    setProofLabel('Verifying KMS threshold proof as ball seats in pocket...');
    playSfx('chip');
  }, [playSfx]);

  const handleSpinComplete = useCallback(() => {
    const fn = pendingSettleRef.current;
    pendingSettleRef.current = null;
    if (fn) fn();
  }, []);

  const addBetChip = useCallback(
    (spot: BetSpotKey) => {
      if (spinning) return;
      const amount = Math.max(1, Math.round(chipValue * 100) / 100);
      if (isLiveSepolia) {
        if (!encodeSpotForContract(spot)) {
          setLiveError('1-18 and 19-36 are Practice-only. Pick Straight, Dozen, Red/Black, or Even/Odd on Sepolia.');
          return;
        }
        setLiveError(null);
        const existingOnSpot = bets[spot] ?? 0;
        const nextAmt = Math.round((existingOnSpot + amount) * 100) / 100;
        if (!sealedLiveBalance && nextAmt > balance) return;
        // Single encrypted spot per ConfidentialRoulette.sol spin tx
        const keys = Object.keys(bets) as BetSpotKey[];
        if (keys.length > 0 && !(keys.length === 1 && keys[0] === spot)) {
          if (!sealedLiveBalance && amount > balance) return;
          setBets({ [spot]: amount });
          setBetStack([{ spot, amount }]);
        } else {
          setBets({ [spot]: nextAmt });
          setBetStack((prev) => [...prev, { spot, amount }]);
        }
        playSfx('chip');
        return;
      }
      if (!needsConnect && totalWager + amount > balance) return;
      setBets((prev) => ({
        ...prev,
        [spot]: Math.round(((prev[spot] ?? 0) + amount) * 100) / 100,
      }));
      setBetStack((prev) => [...prev, { spot, amount }]);
      playSfx('chip');
    },
    [balance, bets, chipValue, isLiveSepolia, needsConnect, playSfx, sealedLiveBalance, spinning, totalWager],
  );

  const handleUndo = () => {
    if (spinning || betStack.length === 0) return;
    const last = betStack[betStack.length - 1];
    setBetStack((prev) => prev.slice(0, -1));
    setBets((prev) => {
      const next = { ...prev };
      const updated = Math.round(((next[last.spot] ?? 0) - last.amount) * 100) / 100;
      if (updated <= 0) {
        delete next[last.spot];
      } else {
        next[last.spot] = updated;
      }
      return next;
    });
    playSfx('click');
  };

  const handleClear = () => {
    if (spinning) return;
    setBets({});
    setBetStack([]);
    playSfx('click');
  };

  const handleRebet = () => {
    if (spinning) return;
    const entries = Object.entries(lastRoundBets) as [BetSpotKey, number][];
    const sum = entries.reduce((acc, [, v]) => acc + v, 0);
    if (sum <= 0 || sum > balance) return;
    setBets({ ...lastRoundBets });
    setBetStack(entries.map(([spot, amount]) => ({ spot, amount })));
    playSfx('chip');
  };

  const handleSpin = async () => {
    if (spinning || totalWager <= 0) return;
    if (networkMode === 'sepolia' && !walletConnected) {
      openConnectModal('Create a gas-free wallet or connect MetaMask to spin on Sepolia.');
      return;
    }
    if (!sealedLiveBalance && totalWager > balance) return;
    setLiveError(null);

    const betSnapshot: Partial<Record<BetSpotKey, number>> = { ...bets };
    const entries = (Object.entries(betSnapshot) as [BetSpotKey, number][]).filter(([, v]) => v > 0);
    setLastRoundBets(betSnapshot);

    const finalizeSpin = (
      outcomeNum: number,
      receipt: { wager: number; handle: string; roundId: string },
      meta?: { revealTxHash?: string; proofSignature?: string; roundTag?: string },
    ) => {
      let totalPayout = 0;
      for (const [spotKey, stake] of entries) {
        const mult = evaluateBetSpot(spotKey, outcomeNum);
        if (mult > 0) {
          totalPayout += stake * mult;
        }
      }
      totalPayout = Math.round(totalPayout * 100) / 100;
      const netProfit = Math.round((totalPayout - receipt.wager) * 100) / 100;
      const outcome: WagerOutcome =
        netProfit > 0 ? 'win' : netProfit === 0 && totalPayout > 0 ? 'push' : 'loss';
      const color = getPocketColor(outcomeNum).toUpperCase();

      setWinningNumber(outcomeNum);
      setSpinning(false);
      setProofStatus('verified');
      setProofLabel(
        `${meta?.roundTag ? `${meta.roundTag} · ` : ''}KMS verified pocket ${outcomeNum} ${color}`,
      );
      setHistory((prev) => [{ id: `sp-${Date.now()}`, num: outcomeNum }, ...prev].slice(0, 12));
      setLastResultBanner({
        text: `${outcomeNum} ${color}`,
        detail:
          outcome === 'win'
            ? `+${formatCUSDT(netProfit)} net (${formatCUSDT(totalPayout)} paid)`
            : outcome === 'push'
              ? `Push · ${formatCUSDT(totalPayout)} returned`
              : totalPayout > 0
                ? `Partial ${formatCUSDT(totalPayout)} (${formatCUSDT(netProfit)} net)`
                : `No match on ${entries.length} spot(s)`,
        tone: outcome === 'win' ? 'win' : outcome === 'push' ? 'push' : 'loss',
      });

      settleWager(
        'roulette',
        receipt.wager,
        totalPayout,
        outcome,
        {
          handle: receipt.handle,
          roundId: receipt.roundId,
          fheType: 'euint8',
          secretLabel: 'European Wheel Pocket',
          decryptedValue: `Pocket ${outcomeNum} (${color}) · Payout ${totalPayout.toFixed(2)} cUSDT`,
          txHash: meta?.revealTxHash,
          proofSignature: meta?.proofSignature,
        },
        meta?.revealTxHash ? { txHash: meta.revealTxHash } : undefined,
      );
    };

    if (isLiveSepolia) {
      if (entries.length !== 1) {
        setLiveError('Sepolia contract accepts 1 encrypted spot per spin. Clear or tap a single spot.');
        return;
      }
      const [spotKey, stake] = entries[0];
      const encoded = encodeSpotForContract(spotKey);
      if (!encoded) {
        setLiveError('1-18 and 19-36 are Practice-only. Pick Straight, Dozen, Red/Black, or Even/Odd.');
        return;
      }

      setSpinning(true);
      setLastResultBanner(null);
      setProofStatus('encrypted');
      setProofLabel(`Sealing ${formatSpotLabel(spotKey)} chip on Sepolia...`);
      playSfx('cipher');

      try {
        const res = await playLiveRoulette(casino, stake, encoded.betType, encoded.pick, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
          if (msg.toLowerCase().includes('kms') || msg.toLowerCase().includes('verif')) {
            setProofStatus('decrypting');
          }
        });
        if (!mountedRef.current) return;

        const receipt = placeWager(
          'roulette',
          stake,
          'euint8',
          `European Pocket Spin (${formatSpotLabel(spotKey)})`,
          { handle: res.handle, txHash: res.txHash, skipBalanceCheck: true },
        );
        if (!receipt) {
          setSpinning(false);
          return;
        }
        const wheelIdx = Math.max(0, WHEEL_ORDER.indexOf(res.pocket));
        setActiveHandle(res.handle);
        setTargetIndex(wheelIdx);
        setSpinTrigger((prev) => prev + 1);
        setProofStatus('decrypting');
        setProofLabel(`Seating ball into KMS-verified pocket (#${res.roundId.toString()})...`);
        pendingSettleRef.current = () => {
          if (!mountedRef.current) return;
          finalizeSpin(res.pocket, receipt, {
            revealTxHash: res.revealTxHash,
            proofSignature: res.proofSignature,
            roundTag: `Sepolia #${res.roundId.toString()}`,
          });
        };
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Live Sepolia roulette spin failed.';
        setSpinning(false);
        setProofStatus('idle');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const receipt = placeWager(
      'roulette',
      totalWager,
      'euint8',
      `European Pocket Spin (${entries.length} spots)`,
    );
    if (!receipt) return;

    const outcomeIdx = Math.floor(Math.random() * 37);
    const outcomeNum = WHEEL_ORDER[outcomeIdx];

    setTargetIndex(outcomeIdx);
    setSpinTrigger((prev) => prev + 1);
    setSpinning(true);
    setActiveHandle(receipt.handle);
    setLastResultBanner(null);
    setProofStatus('encrypted');
    setProofLabel('Spinning sealed European pocket euint8 (0 to 36)...');
    playSfx('cipher');

    pendingSettleRef.current = () => {
      if (!mountedRef.current) return;
      finalizeSpin(outcomeNum, receipt);
    };
  };

  const activeEntries = (Object.entries(bets) as [BetSpotKey, number][]).filter(([, v]) => v > 0);

  return (
    <GameStageFrame
      gameId="roulette"
      activeHandle={activeHandle}
      proofStatus={proofStatus}
      proofLabel={proofLabel}
      stageClassName="!h-auto !max-h-none min-h-[420px] lg:!h-auto lg:!min-h-0 lg:!flex-1"
      stageHeaderRight={
        <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#12151B] px-1.5 py-0.5 sm:px-2.5 sm:py-1">
          <span className="hidden min-[380px]:inline mr-0.5 sm:mr-1 font-mono text-[10px] sm:text-[11px] uppercase tracking-wider text-[#8E95A5]">
            Recent
          </span>
          {history.slice(0, 8).map((item, idx) => {
            const c = getPocketColor(item.num);
            return (
              <span
                key={item.id}
                className={[
                  idx >= 5 ? 'hidden sm:flex' : 'flex',
                  'h-5 min-w-[20px] items-center justify-center rounded-md border border-white/[0.06] bg-[#161920] px-1 font-mono-num text-[11px] sm:text-[11.5px] font-semibold tabular-nums',
                  c === 'green'
                    ? 'text-[#34D399]'
                    : c === 'red'
                      ? 'text-[#F2485B]'
                      : 'text-[#F4F5F7]',
                ].join(' ')}
              >
                {item.num}
              </span>
            );
          })}
        </div>
      }
      controls={
        <div className="flex h-full flex-col justify-between gap-3.5">
          <div className="space-y-3.5">
            <WagerAmountField
              value={chipValue}
              onChange={setChipValue}
              min={1}
              max={500}
              disabled={spinning}
              label="Chip Denomination"
            />

            {/* Quick chip pills */}
            <div className="grid grid-cols-5 gap-1.5">
              {CHIP_STEPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={spinning}
                  onClick={() => {
                    setChipValue(chip);
                    playSfx('click');
                  }}
                  className={[
                    'h-9 sm:h-8 rounded-lg border font-mono-num text-[12px] font-semibold tabular-nums transition-colors cursor-pointer',
                    chipValue === chip
                      ? 'border-[#E6B23C]/70 bg-[#181C24] text-[#F4F5F7]'
                      : 'border-white/[0.08] bg-[#12151B] text-[#8E95A5] hover:border-white/[0.16] hover:text-[#F4F5F7]',
                  ].join(' ')}
                >
                  {chip}
                </button>
              ))}
            </div>

            {/* Total Table Bet Summary + Utility Controls */}
            <div className="rounded-lg border border-white/[0.08] bg-[#12151B] p-3">
              <div className="flex items-center justify-between text-[13px]">
                <span className="text-[#8E95A5]">Total Table Bet</span>
                <span className="font-mono-num font-bold tabular-nums text-[#E6B23C]">
                  {formatCUSDT(totalWager)} cUSDT
                </span>
              </div>
              <div className="mt-2.5 grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  disabled={spinning}
                  onClick={handleRebet}
                  className="flex h-9 sm:h-8 items-center justify-center gap-1 rounded-lg border border-white/[0.1] bg-[#181C24] hover:border-white/[0.2] text-[12px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-40"
                >
                  <RotateCcw className="h-3 w-3" /> Rebet
                </button>
                <button
                  type="button"
                  disabled={spinning || betStack.length === 0}
                  onClick={handleUndo}
                  className="flex h-9 sm:h-8 items-center justify-center gap-1 rounded-lg border border-white/[0.1] bg-[#181C24] hover:border-white/[0.2] text-[12px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-40"
                >
                  <Undo2 className="h-3 w-3" /> Undo
                </button>
                <button
                  type="button"
                  disabled={spinning || totalWager === 0}
                  onClick={handleClear}
                  className="flex h-9 sm:h-8 items-center justify-center gap-1 rounded-lg border border-white/[0.1] bg-[#181C24] hover:border-white/[0.2] text-[12px] font-semibold text-[#8E95A5] hover:text-[#F2485B] transition-colors cursor-pointer disabled:opacity-40"
                >
                  <Trash2 className="h-3 w-3" /> Clear
                </button>
              </div>
            </div>

            <button
              type="button"
              disabled={
                spinning ||
                totalWager <= 0 ||
                (!needsConnect && !sealedLiveBalance && totalWager > balance)
              }
              onClick={handleSpin}
              className="flex h-12 w-full items-center justify-center rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 text-[15px] font-semibold text-[#0B0C0E] transition-colors active:scale-[0.985] cursor-pointer"
            >
              {spinning
                ? isLiveSepolia
                  ? 'Settling on Sepolia...'
                  : 'Ball In Motion...'
                : needsConnect
                  ? 'Connect Wallet to Spin'
                  : `Spin Wheel (${formatCUSDT(totalWager)} cUSDT)`}
            </button>

            {isLiveSepolia ? (
              <div className="font-mono text-[10.5px] text-[#8E95A5]">
                Sepolia mode · 1 encrypted spot per spin (tapping a new spot switches)
              </div>
            ) : null}

            {liveError ? (
              <div className="rounded-lg bg-[#2A141A] border border-[#F2485B]/35 px-3 py-2 text-[12px] leading-snug text-[#FCA5A5] break-words [overflow-wrap:anywhere]">
                {liveError}
              </div>
            ) : null}
          </div>

          {/* Active Chips Breakdown */}
          <div className="rounded-lg border border-white/[0.08] bg-[#12151B] p-3 space-y-2 text-[12px]">
            <div className="space-y-0.5 text-[#8E95A5]">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#D6DBE5]">
                  Active Spots ({activeEntries.length})
                </span>
                <span className="font-mono text-[11px] text-[#8E95A5] whitespace-nowrap">
                  36× · 3× · 2×
                </span>
              </div>
              <div className="font-mono text-[10.5px] text-[#7D8596] whitespace-nowrap">
                Straight 36× · Dozen 3× · Even 2×
              </div>
            </div>
            {activeEntries.length === 0 ? (
              <div className="py-1 text-[#8E95A5]/80">
                Click numbers or outside boxes on the felt to place chips.
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5 max-h-[72px] overflow-y-auto">
                {activeEntries.map(([spot, amt]) => (
                  <span
                    key={spot}
                    className="inline-flex items-center gap-1 rounded-md border border-white/[0.06] bg-[#161920] px-2 py-0.5 font-mono-num text-[11px] font-semibold tabular-nums text-[#F4F5F7]"
                  >
                    <span className="text-[#E6B23C]">{formatSpotLabel(spot)}</span>
                    <span>{amt}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      }
      stage={
        <div className="flex h-full w-full flex-col items-center justify-between gap-2 sm:gap-2.5 overflow-x-hidden lg:overflow-hidden px-2 pt-9 pb-3 sm:px-4 sm:pt-11 sm:pb-3">
          {/* Upper Area: Real-Time PBR 3D European Single-Zero Roulette Wheel */}
          <div className="relative flex h-[196px] sm:h-[240px] lg:h-auto lg:min-h-0 lg:flex-1 w-full max-w-[780px] items-center justify-center">
            <ThreeRouletteStage
              targetIndex={targetIndex}
              spinTrigger={spinTrigger}
              spinning={spinning}
              outcome={
                lastResultBanner?.tone === 'win'
                  ? 'win'
                  : lastResultBanner?.tone === 'loss'
                    ? 'loss'
                    : null
              }
              onBallDrop={handleBallDrop}
              onSpinComplete={handleSpinComplete}
              className="h-full w-full"
            />

            {/* Last landed pocket readout (hidden when result plaque already shows same spin) */}
            {winningNumber !== null && !spinning && !lastResultBanner && (
              <div className="pointer-events-none absolute bottom-1 left-1/2 -translate-x-1/2 flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#14171E]/95 px-3 py-1">
                <span
                  className={[
                    'h-2 w-2 rounded-full',
                    getPocketColor(winningNumber) === 'green'
                      ? 'bg-[#166844]'
                      : getPocketColor(winningNumber) === 'red'
                        ? 'bg-[#A31E2D]'
                        : 'bg-[#8E95A5]',
                  ].join(' ')}
                />
                <span className="font-mono-num text-[13px] font-semibold tabular-nums text-[#F4F5F7]">
                  {winningNumber} {getPocketColor(winningNumber).toUpperCase()}
                </span>
              </div>
            )}
          </div>

          {/* Lower Area: Compact Interactive European Felt Board */}
          <div className="flex w-full max-w-[720px] shrink-0 flex-col gap-1.5">
            {/* Outcome Banner */}
            <div className="flex min-h-[26px] sm:min-h-[30px] flex-wrap items-center justify-between gap-1.5 sm:gap-2 px-1">
              <span className="hidden sm:inline font-mono text-[11px] uppercase tracking-[0.14em] text-[#8E95A5]">
                Click felt spots to stack {chipValue} cUSDT chips
              </span>
              <span className="sm:hidden font-mono text-[10px] uppercase tracking-[0.1em] text-[#8E95A5]">
                Tap felt ({chipValue} cUSDT) · Swipe grid →
              </span>
              {lastResultBanner ? (
                <StageResultPlaque
                  tone={
                    lastResultBanner.tone === 'win'
                      ? 'win'
                      : lastResultBanner.tone === 'push'
                        ? 'neutral'
                        : 'loss'
                  }
                  eyebrow={
                    lastResultBanner.tone === 'win'
                      ? 'Win'
                      : lastResultBanner.tone === 'push'
                        ? 'Push'
                        : 'House'
                  }
                  headline={lastResultBanner.text}
                  value={lastResultBanner.detail}
                  className="py-0"
                />
              ) : null}
            </div>

            {/* Zero + 3x12 Straight Grid (horizontally scrollable on narrow mobile screens) */}
            <div className="no-scrollbar rounded-lg border border-white/[0.08] bg-[#12151B] p-1.5 sm:p-2 overflow-x-auto">
              <div className="min-w-[520px] sm:min-w-0">
              <div className="grid grid-cols-[40px_1fr] gap-1">
                {/* Single Zero 0 */}
                {(() => {
                  const spot: BetSpotKey = 'num:0';
                  const amt = bets[spot] ?? 0;
                  const hit = !spinning && winningNumber === 0;
                  return (
                    <button
                      type="button"
                      disabled={spinning}
                      onClick={() => addBetChip(spot)}
                      className={[
                        'relative flex items-center justify-center rounded-lg border font-mono-num text-[15px] font-bold transition-colors cursor-pointer',
                        hit
                          ? 'border-[#E6B23C] ring-1 ring-[#E6B23C] bg-[#166844] text-[#F4F5F7] z-10'
                          : amt > 0
                            ? 'border-[#E6B23C] bg-[#145E3D] text-[#F4F5F7]'
                            : 'border-white/[0.1] bg-[#125537] hover:bg-[#166844] text-[#F4F5F7]',
                      ].join(' ')}
                    >
                      <span>0</span>
                      {amt > 0 && (
                        <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E6B23C] px-1 font-mono-num text-[8.5px] font-bold text-[#0B0C0E]">
                          {amt}
                        </span>
                      )}
                    </button>
                  );
                })()}

                {/* 1 to 36 Grid */}
                <div className="grid grid-cols-12 gap-1">
                  {BOARD_ROWS.flatMap((row) =>
                    row.map((num) => {
                      const spot: BetSpotKey = `num:${num}`;
                      const amt = bets[spot] ?? 0;
                      const isRed = RED_NUMBERS.has(num);
                      const hit = !spinning && winningNumber === num;
                      return (
                        <button
                          key={num}
                          type="button"
                          disabled={spinning}
                          onClick={() => addBetChip(spot)}
                          className={[
                            'relative flex h-[32px] items-center justify-center rounded-md border font-mono-num text-[13px] font-semibold transition-colors cursor-pointer',
                            hit
                              ? 'border-[#E6B23C] ring-1 ring-[#E6B23C] text-[#F4F5F7] z-10'
                              : amt > 0
                                ? 'border-[#E6B23C]/80'
                                : 'border-white/[0.08]',
                            isRed
                              ? 'bg-[#A31E2D] hover:bg-[#B82536] text-[#F4F5F7]'
                              : 'bg-[#151820] hover:bg-[#212633] text-[#F4F5F7]',
                          ].join(' ')}
                        >
                          <span>{num}</span>
                          {amt > 0 && (
                            <span className="absolute -right-1 -top-1 z-20 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-[#E6B23C] px-0.5 font-mono-num text-[8px] font-bold text-[#0B0C0E]">
                              {amt}
                            </span>
                          )}
                        </button>
                      );
                    }),
                  )}
                </div>
              </div>

              {/* Dozens Row */}
              <div className="mt-1.5 grid grid-cols-3 gap-1 pl-[44px]">
                {(
                  [
                    { key: 'dozen:1', label: '1st 12 (3x)' },
                    { key: 'dozen:2', label: '2nd 12 (3x)' },
                    { key: 'dozen:3', label: '3rd 12 (3x)' },
                  ] as const
                ).map(({ key, label }) => {
                  const amt = bets[key] ?? 0;
                  const hit = !spinning && winningNumber !== null && evaluateBetSpot(key, winningNumber) > 0;
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={spinning}
                      onClick={() => addBetChip(key)}
                      className={[
                        'relative flex h-7.5 items-center justify-center rounded-md border font-mono text-[12px] font-semibold transition-colors cursor-pointer',
                        hit
                          ? 'border-[#E6B23C] ring-1 ring-[#E6B23C]/60 bg-[#181C24] text-[#E6B23C]'
                          : amt > 0
                            ? 'border-[#E6B23C]/70 bg-[#181C24] text-[#F4F5F7]'
                            : 'border-white/[0.08] bg-[#161920] hover:border-white/[0.16] text-[#8E95A5] hover:text-[#F4F5F7]',
                      ].join(' ')}
                    >
                      <span>{label}</span>
                      {amt > 0 && (
                        <span className="ml-1.5 rounded-md bg-[#E6B23C] px-1.5 py-0.5 font-mono-num text-[10.5px] font-bold tabular-nums text-[#0B0C0E]">
                          {amt}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Outside Even-Money Row */}
              <div className="mt-1 grid grid-cols-6 gap-1 pl-[44px]">
                {(
                  [
                    { key: 'low', label: '1-18', bg: 'bg-[#161920] hover:bg-[#181C24]' },
                    { key: 'even', label: 'EVEN', bg: 'bg-[#161920] hover:bg-[#181C24]' },
                    { key: 'red', label: 'RED', bg: 'bg-[#A31E2D] hover:bg-[#B82536]' },
                    { key: 'black', label: 'BLACK', bg: 'bg-[#151820] hover:bg-[#1E222D]' },
                    { key: 'odd', label: 'ODD', bg: 'bg-[#161920] hover:bg-[#181C24]' },
                    { key: 'high', label: '19-36', bg: 'bg-[#161920] hover:bg-[#181C24]' },
                  ] as const
                ).map(({ key, label, bg }) => {
                  const amt = bets[key] ?? 0;
                  const hit = !spinning && winningNumber !== null && evaluateBetSpot(key, winningNumber) > 0;
                  const unsupportedOnSepolia = isLiveSepolia && (key === 'low' || key === 'high');
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={spinning || unsupportedOnSepolia}
                      title={
                        unsupportedOnSepolia
                          ? '1-18 and 19-36 are Practice-only on current Sepolia contract'
                          : undefined
                      }
                      onClick={() => addBetChip(key)}
                      className={[
                        'relative flex h-8 items-center justify-center rounded-md border font-display text-[12px] font-bold tracking-wide text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed',
                        bg,
                        hit
                          ? 'border-[#E6B23C] ring-1 ring-[#E6B23C]/70'
                          : amt > 0
                            ? 'border-[#E6B23C]/70'
                            : 'border-white/[0.08]',
                      ].join(' ')}
                    >
                      <span>{label}</span>
                      {amt > 0 && (
                        <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E6B23C] px-1 font-mono-num text-[8.5px] font-bold text-[#0B0C0E]">
                          {amt}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              </div>
            </div>
          </div>
        </div>
      }
    />
  );
}

export default RouletteGame;
