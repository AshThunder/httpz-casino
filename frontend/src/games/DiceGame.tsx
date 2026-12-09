import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Lock } from 'lucide-react';
import {
  GameStageFrame,
  StageResultPlaque,
  WagerAmountField,
  type StageProofStatus,
} from '@/components/shell';
import { ThreeDiceStage } from '@/components/three/ThreeDiceStage';
import { GAMES_BY_ID } from '@/data/games';
import { playLiveDice } from '@/lib/fhe';
import { useCasino, type WagerReceipt } from '@/store/casinoStore';

function onChainDiceMultiplier(winChance: number): number {
  if (winChance <= 10) return 9.8;
  if (winChance <= 20) return 4.9;
  if (winChance <= 35) return 2.8;
  if (winChance <= 50) return 1.96;
  if (winChance <= 65) return 1.5;
  if (winChance <= 80) return 1.22;
  return 1.03;
}

type RollMode = 'under' | 'over';

interface RollHistoryItem {
  id: string;
  value: number;
  won: boolean;
}

const INITIAL_ROLLS: RollHistoryItem[] = [
  { id: 'r-1', value: 34.18, won: true },
  { id: 'r-2', value: 78.92, won: false },
  { id: 'r-3', value: 12.45, won: true },
  { id: 'r-4', value: 49.02, won: true },
  { id: 'r-5', value: 88.61, won: false },
  { id: 'r-6', value: 27.3, won: true },
  { id: 'r-7', value: 64.11, won: false },
  { id: 'r-8', value: 19.74, won: true },
];

const QUICK_BETS = [10, 25, 50, 100] as const;
const RAIL_TICKS = [0, 25, 50, 75, 99] as const;

export function DiceGame() {
  const game = GAMES_BY_ID.dice;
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

  const [wager, setWager] = useState<number>(20);
  const [target, setTarget] = useState<number>(50);
  const [mode, setMode] = useState<RollMode>('under');
  const [rolling, setRolling] = useState<boolean>(false);
  const [rollTrigger, setRollTrigger] = useState<number>(0);
  const [targetRollValue, setTargetRollValue] = useState<number | null>(null);
  const [needlePos, setNeedlePos] = useState<number | null>(null);
  const [lastRoll, setLastRoll] = useState<{
    value: number;
    won: boolean;
    payout: number;
    mult: number;
  } | null>(null);
  const [history, setHistory] = useState<RollHistoryItem[]>(INITIAL_ROLLS);
  const [receipt, setReceipt] = useState<WagerReceipt | null>(null);
  const [proofStatus, setProofStatus] = useState<StageProofStatus>('idle');
  const [proofLabel, setProofLabel] = useState<string>(game.fheSummary);
  const [liveError, setLiveError] = useState<string | null>(null);

  const railRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<boolean>(false);
  const rafRef = useRef<number | null>(null);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const winChance = isLiveSepolia
    ? mode === 'under'
      ? target
      : 99 - target
    : mode === 'under'
      ? target
      : 100 - target;
  const multiplier = isLiveSepolia
    ? onChainDiceMultiplier(winChance)
    : Math.max(1.01, Math.floor((99 / winChance) * 100) / 100);
  const potentialPayout = Math.round(wager * multiplier * 100) / 100;
  const potentialProfit = Math.round((potentialPayout - wager) * 100) / 100;

  const updateTargetFromClientX = useCallback((clientX: number) => {
    const rail = railRef.current;
    if (!rail) return;
    const rect = rail.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (clientX - rect.left) / rect.width;
    const raw = Math.round(ratio * 99);
    const clamped = Math.max(5, Math.min(95, raw));
    setTarget(clamped);
  }, []);

  const handleRailPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (rolling) return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateTargetFromClientX(e.clientX);
    playSfx('click');
  };

  const handleRailPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || rolling) return;
    updateTargetFromClientX(e.clientX);
  };

  const handleRailPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const toggleMode = () => {
    if (rolling) return;
    setMode((prev) => (prev === 'under' ? 'over' : 'under'));
    playSfx('toggle');
  };

  const animateNeedleTo = (
    finalValue: number,
    newReceipt: WagerReceipt,
    currentMode: RollMode,
    currentTarget: number,
    currentMult: number,
    won: boolean,
    payout: number,
    meta?: {
      rawLabel: string;
      fheType: string;
      revealTxHash?: string;
      proofSignature?: string;
      roundTag?: string;
    },
  ) => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
    }
    const startPos = needlePos ?? 50;
    const startTime = performance.now();
    const duration = 560;
    let decryptedFlag = false;
    const opStr = currentMode === 'under' ? '<' : meta?.roundTag ? '>' : '>=';

    const step = (ts: number) => {
      if (!mountedRef.current) return;
      const t = Math.min(1, (ts - startTime) / duration);
      if (t >= 0.55 && !decryptedFlag) {
        decryptedFlag = true;
        setProofStatus('decrypting');
        setProofLabel('Verifying KMS threshold proof...');
        playSfx('cipher');
      }

      const ease = 1 - Math.pow(1 - t, 3);
      const jitter = t < 0.72 ? Math.sin(t * 28) * (1 - t) * 4.5 : 0;
      const pos = Math.max(0, Math.min(99.99, startPos + (finalValue - startPos) * ease + jitter));
      setNeedlePos(pos);

      if (t < 1) {
        rafRef.current = window.requestAnimationFrame(step);
      } else {
        setNeedlePos(finalValue);
        setRolling(false);
        setLastRoll({ value: finalValue, won, payout, mult: currentMult });
        setHistory((prev) =>
          [{ id: `roll-${Date.now()}`, value: finalValue, won }, ...prev].slice(0, 10),
        );
        setProofStatus('verified');
        setProofLabel(
          `${meta?.roundTag ? `${meta.roundTag} · ` : ''}KMS verified · Roll ${meta?.roundTag ? Math.round(finalValue) : finalValue.toFixed(2)} ${won ? 'matched' : 'missed'} ${opStr} ${currentTarget}`,
        );
        settleWager(
          'dice',
          newReceipt.wager,
          payout,
          won ? 'win' : 'loss',
          {
            handle: newReceipt.handle,
            roundId: newReceipt.roundId,
            fheType: meta?.fheType ?? 'euint16',
            secretLabel: `Encrypted Roll ${currentMode.toUpperCase()} ${currentTarget}`,
            decryptedValue: `${meta?.rawLabel ?? `Roll=${finalValue.toFixed(2)}`} | ${won ? `WIN ${currentMult.toFixed(2)}x` : 'MISS 0.00x'}`,
            txHash: meta?.revealTxHash,
            proofSignature: meta?.proofSignature,
          },
          meta?.revealTxHash ? { txHash: meta.revealTxHash } : undefined,
        );
      }
    };

    rafRef.current = window.requestAnimationFrame(step);
  };

  const handleRoll = async () => {
    if (rolling) return;
    if (networkMode === 'sepolia' && !walletConnected) {
      openConnectModal('Create a gas-free wallet or connect MetaMask to roll on Sepolia.');
      return;
    }
    const cleanWager = Math.round(wager * 100) / 100;
    const balanceOk = (isLiveSepolia && !balanceDecrypted) || cleanWager <= balance;
    if (cleanWager < game.minBet || cleanWager > game.maxBet || !balanceOk) return;
    setLiveError(null);

    const currentTarget = target;
    const currentMode = mode;

    if (isLiveSepolia) {
      const currentWinChance = currentMode === 'under' ? currentTarget : 99 - currentTarget;
      const currentMult = onChainDiceMultiplier(currentWinChance);
      setRolling(true);
      setProofStatus('encrypted');
      setProofLabel('Sealing threshold & wager on Sepolia...');
      playSfx('dice');
      try {
        const res = await playLiveDice(
          casino,
          cleanWager,
          currentTarget,
          currentMode === 'over',
          (msg) => {
            if (!mountedRef.current) return;
            setProofLabel(msg);
            if (msg.toLowerCase().includes('kms') || msg.toLowerCase().includes('verif')) {
              setProofStatus('decrypting');
            }
          },
        );
        if (!mountedRef.current) return;
        const won = currentMode === 'under' ? res.result < currentTarget : res.result > currentTarget;
        const payout = won ? Math.round(cleanWager * currentMult * 100) / 100 : 0;
        const newReceipt = placeWager(
          'dice',
          cleanWager,
          'euint8',
          `Sealed Roll vs ${currentMode === 'under' ? '<' : '>'} ${currentTarget}`,
          { handle: res.handle, txHash: res.txHash, skipBalanceCheck: true },
        );
        if (!newReceipt) {
          setRolling(false);
          return;
        }
        setReceipt(newReceipt);
        setTargetRollValue(res.result);
        setRollTrigger((prev) => prev + 1);
        animateNeedleTo(res.result, newReceipt, currentMode, currentTarget, currentMult, won, payout, {
          rawLabel: `Roll=${res.result}/99`,
          fheType: 'euint8',
          revealTxHash: res.revealTxHash,
          proofSignature: res.proofSignature,
          roundTag: `Sepolia #${res.roundId.toString()}`,
        });
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Live Sepolia dice roll failed.';
        setRolling(false);
        setProofStatus('idle');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const currentWinChance = currentMode === 'under' ? currentTarget : 100 - currentTarget;
    const currentMult = Math.max(1.01, Math.floor((99 / currentWinChance) * 100) / 100);

    const newReceipt = placeWager(
      'dice',
      cleanWager,
      'euint16',
      `Sealed Roll vs ${currentMode === 'under' ? '<' : '>='} ${currentTarget}`,
    );
    if (!newReceipt) return;

    const rawRoll = Math.floor(Math.random() * 10000);
    const finalValue = Math.round((rawRoll / 100) * 100) / 100;
    const won = currentMode === 'under' ? finalValue < currentTarget : finalValue >= currentTarget;
    const payout = won ? Math.round(cleanWager * currentMult * 100) / 100 : 0;

    setReceipt(newReceipt);
    setRolling(true);
    setTargetRollValue(finalValue);
    setRollTrigger((prev) => prev + 1);
    setProofStatus('encrypted');
    setProofLabel('Comparing euint16 roll against threshold homomorphically...');
    playSfx('dice');
    animateNeedleTo(finalValue, newReceipt, currentMode, currentTarget, currentMult, won, payout, {
      rawLabel: `Roll=${finalValue.toFixed(2)} (${rawRoll}/9999)`,
      fheType: 'euint16',
    });
  };

  const needsConnect = networkMode === 'sepolia' && !walletConnected;
  const sealedLiveBalance = isLiveSepolia && !balanceDecrypted;
  const canBet =
    !rolling &&
    wager >= game.minBet &&
    wager <= game.maxBet &&
    (needsConnect || sealedLiveBalance || wager <= balance);
  const maxAllowed = Math.min(balance, game.maxBet);
  const thumbPct = (target / 99) * 100;
  const needlePct = needlePos !== null ? (Math.min(99, needlePos) / 99) * 100 : null;

  return (
    <GameStageFrame
      gameId="dice"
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
            disabled={rolling}
          />

          {/* Quick Chips + Max */}
          <div className="grid grid-cols-5 gap-1.5">
            {QUICK_BETS.map((amt) => (
              <button
                key={amt}
                type="button"
                disabled={rolling || (!sealedLiveBalance && !needsConnect && amt > balance)}
                onClick={() => {
                  setWager(amt);
                  playSfx('click');
                }}
                className="h-8 sm:h-7 rounded-lg bg-[#161920] hover:bg-[#181C24] border border-white/[0.08] font-mono-num text-[12px] font-semibold text-[#8E95A5] hover:text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-40"
              >
                {amt}
              </button>
            ))}
            <button
              type="button"
              disabled={rolling || balance < game.minBet}
              onClick={() => {
                setWager(Math.floor(maxAllowed * 100) / 100);
                playSfx('click');
              }}
              className="h-8 sm:h-7 rounded-lg bg-[#181C24] border border-white/[0.1] hover:border-white/[0.2] font-mono text-[12px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-40"
            >
              Max
            </button>
          </div>

          {/* Roll Under / Roll Over Toggle */}
          <div className="space-y-2">
            <span className="text-[13px] font-semibold text-[#F4F5F7]">Condition</span>
            <div className="grid grid-cols-2 gap-2">
              {(['under', 'over'] as const).map((option) => {
                const active = mode === option;
                return (
                  <button
                    key={option}
                    type="button"
                    disabled={rolling}
                    onClick={() => {
                      setMode(option);
                      playSfx('toggle');
                    }}
                    className={[
                      'h-10 rounded-lg border text-[13px] font-semibold transition-colors cursor-pointer disabled:opacity-45',
                      active
                        ? 'bg-[#181C24] border-[#E6B23C]/70 text-[#F4F5F7]'
                        : 'bg-[#12151B] border-white/[0.08] text-[#8E95A5] hover:border-white/[0.16] hover:text-[#F4F5F7]',
                    ].join(' ')}
                  >
                    {option === 'under' ? 'Roll Under' : 'Roll Over'}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Target Numeric Stepper */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-semibold text-[#F4F5F7]">Target Threshold</span>
              <span className="font-mono-num text-[13px] font-semibold text-[#E6B23C]">
                {mode === 'under' ? `< ${target}` : isLiveSepolia ? `> ${target}` : `>= ${target}`}
              </span>
            </div>
            <input
              type="range"
              min={5}
              max={95}
              step={1}
              disabled={rolling}
              value={target}
              onChange={(e) => setTarget(Number.parseInt(e.target.value, 10))}
              style={{ touchAction: 'none' }}
              className="w-full touch-none accent-[#E6B23C] cursor-pointer disabled:opacity-45"
            />
          </div>

          {/* Primary CTA */}
          <button
            type="button"
            disabled={!canBet}
            onClick={handleRoll}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 px-4 text-[15px] font-semibold text-[#0B0C0E] transition-colors cursor-pointer active:scale-[0.985]"
          >
            <span>
              {rolling
                ? isLiveSepolia
                  ? 'Settling on Sepolia...'
                  : 'Decrypting Roll...'
                : needsConnect
                  ? 'Connect Wallet to Roll'
                  : 'Roll Encrypted Dice'}
            </span>
          </button>

          {liveError ? (
            <div className="rounded-lg bg-[#2A141A] border border-[#F2485B]/35 px-3 py-2 text-[12px] leading-snug text-[#FCA5A5] break-words [overflow-wrap:anywhere]">
              {liveError}
            </div>
          ) : null}

          {!needsConnect && !sealedLiveBalance && balance < game.minBet && !rolling ? (
            <button
              type="button"
              onClick={() => openWalletDrawer('deposit')}
              className="w-full rounded-lg bg-[#181C24] border border-white/[0.1] hover:border-white/[0.2] px-3 py-2 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
            >
              Add cUSDT to play
            </button>
          ) : null}

          <div className="rounded-lg bg-[#12151B] border border-white/[0.08] p-3.5 space-y-2 text-[13px]">
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Profit on Win</span>
              <span className="font-mono-num font-semibold text-[#34D399]">
                +{potentialProfit.toFixed(2)} cUSDT
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Total Payout</span>
              <span className="font-mono-num font-semibold text-[#E6B23C]">
                {potentialPayout.toFixed(2)} cUSDT
              </span>
            </div>
          </div>
        </div>
      }
      stage={
        <div className="relative flex min-h-0 flex-1 flex-col justify-between gap-2 sm:gap-3 px-2 py-2 sm:px-8 sm:py-4 overflow-y-auto overflow-x-hidden lg:overflow-hidden">
          {/* Top Recent Roll Chips Strip */}
          <div className="flex min-w-0 shrink-0 items-center justify-between gap-2">
            <span className="font-mono text-[10px] sm:text-[11px] uppercase tracking-wider text-[#8E95A5] shrink-0">
              Recent Rolls
            </span>
            <div className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <div className="flex w-max min-w-full items-center justify-end gap-1.5">
                {history.map((item) => (
                  <span
                    key={item.id}
                    className={[
                      'inline-flex h-6 shrink-0 items-center rounded-md bg-[#161920] border border-white/[0.06] px-2 py-0.5 font-mono-num text-[11.5px] sm:text-[12px] font-semibold',
                      item.won ? 'text-[#34D399]' : 'text-[#F2485B]',
                    ].join(' ')}
                  >
                    {item.value.toFixed(2)}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Center Real-Time Three.js PBR Dice Stage, Hero Roll Display & Interactive Precision Rail */}
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 sm:gap-4 w-full max-w-[660px] mx-auto">
            {/* Real-Time PBR Ruby-Amber & Obsidian 3D Casino Dice */}
            <div className="relative flex min-h-[84px] sm:min-h-[125px] max-h-[205px] w-full max-w-[440px] flex-1 items-center justify-center">
              <ThreeDiceStage
                rollTrigger={rollTrigger}
                rolling={rolling}
                rollValue={targetRollValue}
                outcome={lastRoll ? (lastRoll.won ? 'win' : 'loss') : null}
                onDiceClick={canBet ? handleRoll : undefined}
                className="relative z-10 h-full w-full"
              />
            </div>

            {/* Hero Numeric Result */}
            <div className="flex w-full min-w-0 shrink-0 flex-col items-center text-center">
              <div className="inline-flex items-center gap-1.5 font-mono text-[10px] sm:text-[12px] uppercase tracking-wider text-[#8E95A5] mb-1 sm:mb-1.5">
                {rolling ? (
                  <>
                    <Lock strokeWidth={2} className="h-3 w-3 text-[#E6B23C]" />
                    <span className="text-[#E6B23C]">HOMOMORPHIC COMPARISON</span>
                  </>
                ) : (
                  <span>
                    {isLiveSepolia ? '0 TO 99 FHEVM 7-TIER RAIL' : '0.00 TO 99.99 PRECISION RAIL'}
                  </span>
                )}
              </div>

              <div
                className={[
                  'font-display text-[40px] sm:text-6xl font-bold tracking-tight tabular-nums leading-none transition-colors',
                  rolling
                    ? 'text-[#E6B23C]'
                    : lastRoll
                      ? lastRoll.won
                        ? 'text-[#34D399]'
                        : 'text-[#F2485B]'
                      : 'text-[#F4F5F7]',
                ].join(' ')}
              >
                {needlePos !== null ? needlePos.toFixed(2) : '50.00'}
              </div>

              <div className="mt-1.5 sm:mt-2 min-h-[30px] sm:min-h-[38px] w-full max-w-full flex items-center justify-center">
                {lastRoll && !rolling ? (
                  <StageResultPlaque
                    tone={lastRoll.won ? 'win' : 'loss'}
                    eyebrow={lastRoll.won ? 'Win' : 'Loss'}
                    headline={lastRoll.won ? 'Target hit verified' : 'Missed target threshold'}
                    value={
                      lastRoll.won
                        ? `${lastRoll.mult.toFixed(2)}× (+${lastRoll.payout.toFixed(2)} cUSDT)`
                        : '0.00×'
                    }
                  />
                ) : (
                  <span className="font-mono text-[11px] sm:text-[13px] text-[#8E95A5]">
                    Drag the amber dial to tune target threshold
                  </span>
                )}
              </div>
            </div>

            {/* Tactile Horizontal Precision Rail (0..99) */}
            <div className="w-full shrink-0 rounded-lg bg-[#12151B] border border-white/[0.08] px-4 pt-8 pb-3 sm:px-7 sm:pt-10 sm:pb-4">
              <div className="relative">
                {/* Animated Floating Needle Indicator */}
                {needlePct !== null ? (
                  <div
                    style={{ left: `${needlePct}%` }}
                    className="pointer-events-none absolute -top-8 sm:-top-10 -translate-x-1/2 flex flex-col items-center z-20"
                  >
                    <div
                      className={[
                        'rounded-md bg-[#14171E] px-1.5 sm:px-2 py-0.5 font-mono-num text-[11px] sm:text-[12px] font-bold border',
                        rolling
                          ? 'border-[#E6B23C]/70 text-[#E6B23C]'
                          : lastRoll?.won
                            ? 'border-white/[0.12] text-[#34D399]'
                            : 'border-white/[0.12] text-[#F2485B]',
                      ].join(' ')}
                    >
                      {needlePos?.toFixed(2)}
                    </div>
                    <div
                      className={[
                        'h-2 sm:h-2.5 w-0.5',
                        rolling
                          ? 'bg-[#E6B23C]'
                          : lastRoll?.won
                            ? 'bg-[#34D399]'
                            : 'bg-[#F2485B]',
                      ].join(' ')}
                    />
                  </div>
                ) : null}

                {/* Interactive Draggable Rail Track */}
                <div
                  ref={railRef}
                  role="slider"
                  tabIndex={0}
                  aria-label="Target roll threshold"
                  aria-valuemin={5}
                  aria-valuemax={95}
                  aria-valuenow={target}
                  onPointerDown={handleRailPointerDown}
                  onPointerMove={handleRailPointerMove}
                  onPointerUp={handleRailPointerUp}
                  onKeyDown={(e) => {
                    if (rolling) return;
                    if (e.key === 'ArrowLeft') setTarget((v) => Math.max(5, v - 1));
                    if (e.key === 'ArrowRight') setTarget((v) => Math.min(95, v + 1));
                  }}
                  style={{ touchAction: 'none' }}
                  className="relative h-8 sm:h-7 w-full flex items-center select-none touch-none cursor-ew-resize"
                >
                  {/* Recessed Track Housing */}
                  <div className="relative h-3 w-full overflow-hidden rounded-md bg-[#0B0C0E] border border-white/[0.08]">
                    {/* Left Segment */}
                    <div
                      style={{ width: `${thumbPct}%` }}
                      className={[
                        'absolute inset-y-0 left-0 transition-colors',
                        mode === 'under' ? 'bg-[#34D399]/75' : 'bg-[#F2485B]/55',
                      ].join(' ')}
                    />
                    {/* Right Segment */}
                    <div
                      style={{ left: `${thumbPct}%`, right: 0 }}
                      className={[
                        'absolute inset-y-0 transition-colors',
                        mode === 'over' ? 'bg-[#34D399]/75' : 'bg-[#F2485B]/55',
                      ].join(' ')}
                    />
                  </div>

                  {/* Draggable Precision Target Thumb */}
                  <div
                    style={{ left: `${thumbPct}%` }}
                    className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 flex h-9 w-9 sm:h-8 sm:w-8 items-center justify-center rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] border border-[#0B0C0E]/20 text-[#0B0C0E] font-mono-num text-[12px] font-bold shadow-[0_2px_8px_rgba(0,0,0,0.45)]"
                  >
                    {target}
                  </div>
                </div>

                {/* Rail Precision Scale Ticks */}
                <div className="mt-2 sm:mt-2.5 flex items-center justify-between font-mono-num text-[10.5px] sm:text-[12px] text-[#8E95A5]">
                  {RAIL_TICKS.map((tick) => (
                    <span key={tick}>{tick}</span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Live Win Chance & Multiplier Telemetry Strip */}
          <div className="grid w-full max-w-[660px] mx-auto shrink-0 grid-cols-3 gap-1.5 sm:gap-2.5">
            <div className="min-w-0 rounded-lg bg-[#12151B] border border-white/[0.08] px-2 py-1.5 sm:px-3.5 sm:py-2.5">
              <div className="truncate text-[9.5px] sm:text-[11px] font-mono uppercase tracking-[0.04em] sm:tracking-wider text-[#8E95A5]">
                Multiplier
              </div>
              <div className="mt-0.5 font-mono-num text-[14.5px] sm:text-[18px] font-bold text-[#E6B23C]">
                {multiplier.toFixed(2)}x
              </div>
            </div>

            <button
              type="button"
              disabled={rolling}
              onClick={toggleMode}
              className="group min-w-0 rounded-lg bg-[#12151B] hover:bg-[#181C24] border border-white/[0.08] hover:border-white/[0.16] px-2 py-1.5 sm:px-3.5 sm:py-2.5 text-left transition-colors cursor-pointer disabled:opacity-50"
            >
              <div className="flex items-center justify-between gap-1 text-[9.5px] sm:text-[11px] font-mono uppercase tracking-[0.04em] sm:tracking-wider text-[#8E95A5]">
                <span className="truncate">{mode === 'under' ? 'Roll Under' : 'Roll Over'}</span>
                <ArrowLeftRight strokeWidth={2} className="h-2.5 w-2.5 sm:h-3 sm:w-3 shrink-0 text-[#8E95A5] group-hover:text-[#E6B23C] transition-colors" />
              </div>
              <div className="mt-0.5 font-mono-num text-[14.5px] sm:text-[18px] font-bold text-[#F4F5F7]">
                {target}
              </div>
            </button>

            <div className="min-w-0 rounded-lg bg-[#12151B] border border-white/[0.08] px-2 py-1.5 sm:px-3.5 sm:py-2.5">
              <div className="truncate text-[9.5px] sm:text-[11px] font-mono uppercase tracking-[0.04em] sm:tracking-wider text-[#8E95A5]">
                Win Chance
              </div>
              <div className="mt-0.5 font-mono-num text-[14.5px] sm:text-[18px] font-bold text-[#F4F5F7]">
                {winChance.toFixed(2)}%
              </div>
            </div>
          </div>
        </div>
      }
    />
  );
}

export default DiceGame;
