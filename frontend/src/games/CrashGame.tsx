import { useCallback, useEffect, useRef, useState } from 'react';
import { Lock, Rocket } from 'lucide-react';
import {
  GameStageFrame,
  StageResultPlaque,
  WagerAmountField,
  type StageProofStatus,
} from '@/components/shell';
import {
  ThreeCrashStage,
  type CrashStagePhase,
  type CrashTelemetrySnapshot,
} from '@/components/three/ThreeCrashStage';
import { GAMES_BY_ID } from '@/data/games';
import { playLiveCrash } from '@/lib/fhe';
import { useCasino, type WagerReceipt } from '@/store/casinoStore';

type CrashPhase = CrashStagePhase;

interface CrashHistoryItem {
  id: string;
  crashPoint: number;
  won?: boolean;
}

const INITIAL_HISTORY: CrashHistoryItem[] = [
  { id: 'h-1', crashPoint: 3.42 },
  { id: 'h-2', crashPoint: 1.18 },
  { id: 'h-3', crashPoint: 7.85 },
  { id: 'h-4', crashPoint: 1.94 },
  { id: 'h-5', crashPoint: 2.61 },
  { id: 'h-6', crashPoint: 1.06 },
  { id: 'h-7', crashPoint: 14.2 },
  { id: 'h-8', crashPoint: 2.12 },
];

const AUTO_PRESETS = [1.5, 2.0, 5.0, 10.0] as const;
const QUICK_BETS = [10, 25, 50, 100] as const;
const GROWTH_RATE = 0.148;

function sampleCrashPoint(): number {
  if (Math.random() < 0.01) return 1.0;
  const u = Math.max(0.0001, Math.min(0.9999, Math.random()));
  const raw = 0.99 / (1 - u);
  return Math.max(1.01, Math.min(100, Math.floor(raw * 100) / 100));
}

function multAtTime(sec: number): number {
  return Math.exp(GROWTH_RATE * sec);
}

export function CrashGame() {
  const game = GAMES_BY_ID.crash;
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
  const [autoEject, setAutoEject] = useState<number>(2.0);
  const [phase, setPhase] = useState<CrashPhase>('idle');
  const [liveMult, setLiveMult] = useState<number>(1.0);
  const [ejectedAt, setEjectedAt] = useState<number | null>(null);
  const [revealedCrash, setRevealedCrash] = useState<number | null>(null);
  const [receipt, setReceipt] = useState<WagerReceipt | null>(null);
  const [proofStatus, setProofStatus] = useState<StageProofStatus>('idle');
  const [proofLabel, setProofLabel] = useState<string>(game.fheSummary);
  const [history, setHistory] = useState<CrashHistoryItem[]>(INITIAL_HISTORY);
  const [livePending, setLivePending] = useState<boolean>(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  const rafRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const flightCounterRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const liveProofRef = useRef<{ revealTxHash: string; proofSignature: string; roundId: string } | null>(null);

  // High-frequency telemetry ref shared directly with ThreeCrashStage for smooth 60fps extrusion
  const telemetryRef = useRef<CrashTelemetrySnapshot>({
    flightId: 0,
    phase: 'idle',
    elapsed: 0,
    mult: 1.0,
    rawMult: 1.0,
    autoEject: 2.0,
  });

  // Mutable round state ref driving deterministic flight settlement
  const animRef = useRef<{
    phase: CrashPhase;
    startTime: number;
    elapsed: number;
    mult: number;
    crashPoint: number;
    autoEject: number;
    ejectedAt: number | null;
    receipt: WagerReceipt | null;
    settled: boolean;
  }>({
    phase: 'idle',
    startTime: 0,
    elapsed: 0,
    mult: 1.0,
    crashPoint: 2.0,
    autoEject: 2.0,
    ejectedAt: null,
    receipt: null,
    settled: false,
  });

  useEffect(() => {
    animRef.current.autoEject = autoEject;
    telemetryRef.current.autoEject = autoEject;
  }, [autoEject]);

  const settleCrashRound = useCallback(
    (
      activeReceipt: WagerReceipt,
      didEject: boolean,
      ejectMultiplier: number | null,
      crashPoint: number,
    ) => {
      const payout =
        didEject && ejectMultiplier
          ? Math.round(activeReceipt.wager * ejectMultiplier * 100) / 100
          : 0;

      setRevealedCrash(crashPoint);
      setHistory((prev) =>
        [{ id: `c-${Date.now()}`, crashPoint, won: didEject }, ...prev].slice(0, 10),
      );
      setProofStatus('decrypting');
      setProofLabel('Verifying KMS threshold proof for crash multiplier...');

      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
      const liveProof = liveProofRef.current;
      liveProofRef.current = null;
      settleTimerRef.current = window.setTimeout(() => {
        if (!mountedRef.current) return;
        setProofStatus('verified');
        setProofLabel(
          didEject && ejectMultiplier
            ? `${liveProof ? `Sepolia #${liveProof.roundId} · ` : ''}KMS verified · Ejected ${ejectMultiplier.toFixed(2)}x (Crash ${crashPoint.toFixed(2)}x)`
            : `${liveProof ? `Sepolia #${liveProof.roundId} · ` : ''}KMS verified · Sealed crash point ${crashPoint.toFixed(2)}x`,
        );
        settleWager(
          'crash',
          activeReceipt.wager,
          payout,
          didEject ? 'win' : 'loss',
          {
            handle: activeReceipt.handle,
            roundId: activeReceipt.roundId,
            fheType: 'euint16',
            secretLabel: 'Sealed Crash Multiplier (bps)',
            decryptedValue:
              didEject && ejectMultiplier
                ? `Crash ${crashPoint.toFixed(2)}x | Ejected ${ejectMultiplier.toFixed(2)}x (+${payout.toFixed(2)} cUSDT)`
                : `Crashed at ${crashPoint.toFixed(2)}x (Auto-Eject ${animRef.current.autoEject.toFixed(2)}x)`,
            txHash: liveProof?.revealTxHash,
            proofSignature: liveProof?.proofSignature,
          },
          liveProof ? { txHash: liveProof.revealTxHash } : undefined,
        );
      }, 220);
    },
    [settleWager],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
    };
  }, []);

  const stopLoop = () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  const startFlightAnimation = (
    newReceipt: WagerReceipt,
    secretCrash: number,
    cleanTarget: number,
    isOnChain: boolean,
  ) => {
    stopLoop();
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
    }

    const now = performance.now();
    flightCounterRef.current += 1;

    animRef.current = {
      phase: 'flying',
      startTime: now,
      elapsed: 0,
      mult: 1.0,
      crashPoint: secretCrash,
      autoEject: cleanTarget,
      ejectedAt: null,
      receipt: newReceipt,
      settled: false,
    };

    telemetryRef.current = {
      flightId: flightCounterRef.current,
      phase: 'flying',
      elapsed: 0,
      mult: 1.0,
      rawMult: 1.0,
      autoEject: cleanTarget,
    };

    setReceipt(newReceipt);
    setPhase('flying');
    setLiveMult(1.0);
    setEjectedAt(null);
    setRevealedCrash(null);
    setProofStatus(isOnChain ? 'decrypting' : 'encrypted');
    setProofLabel(
      isOnChain
        ? `Replaying KMS-verified crash curve · Sealed Target ${cleanTarget.toFixed(2)}x`
        : `Crash multiplier sealed in euint16 · Auto-Eject ${cleanTarget.toFixed(2)}x`,
    );
    playSfx('cipher');

    const tick = (ts: number) => {
      const s = animRef.current;
      if (s.phase !== 'flying' || s.settled) return;

      const speedScale = isOnChain ? 1.85 : 1;
      const elapsed = Math.max(0, ((ts - s.startTime) / 1000) * speedScale);
      const rawMult = multAtTime(elapsed);

      if (rawMult >= s.crashPoint && s.crashPoint < s.autoEject) {
        s.elapsed = elapsed;
        s.mult = s.crashPoint;
        s.phase = 'crashed';
        s.settled = true;
        telemetryRef.current = {
          flightId: flightCounterRef.current,
          phase: 'crashed',
          elapsed,
          mult: s.crashPoint,
          rawMult: s.crashPoint,
          autoEject: s.autoEject,
        };
        setLiveMult(s.crashPoint);
        setPhase('crashed');
        if (s.receipt) {
          settleCrashRound(s.receipt, false, null, s.crashPoint);
        }
        return;
      }

      if (rawMult >= s.autoEject && s.autoEject <= s.crashPoint) {
        s.elapsed = elapsed;
        s.mult = s.autoEject;
        s.ejectedAt = s.autoEject;
        s.phase = 'ejected';
        s.settled = true;
        telemetryRef.current = {
          flightId: flightCounterRef.current,
          phase: 'ejected',
          elapsed,
          mult: s.autoEject,
          rawMult: s.autoEject,
          autoEject: s.autoEject,
        };
        setLiveMult(s.autoEject);
        setEjectedAt(s.autoEject);
        setPhase('ejected');
        playSfx('reveal');
        if (s.receipt) {
          settleCrashRound(s.receipt, true, s.autoEject, s.crashPoint);
        }
        return;
      }

      if (rawMult >= s.crashPoint) {
        s.elapsed = elapsed;
        s.mult = s.crashPoint;
        s.phase = 'crashed';
        s.settled = true;
        telemetryRef.current = {
          flightId: flightCounterRef.current,
          phase: 'crashed',
          elapsed,
          mult: s.crashPoint,
          rawMult: s.crashPoint,
          autoEject: s.autoEject,
        };
        setLiveMult(s.crashPoint);
        setPhase('crashed');
        if (s.receipt) {
          settleCrashRound(s.receipt, false, null, s.crashPoint);
        }
        return;
      }

      const floored = Math.floor(rawMult * 100) / 100;
      s.elapsed = elapsed;
      s.mult = floored;
      telemetryRef.current.elapsed = elapsed;
      telemetryRef.current.mult = floored;
      telemetryRef.current.rawMult = rawMult;
      setLiveMult(floored);
      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
  };

  const handleLaunch = async () => {
    if (phase === 'flying' || livePending) return;
    if (networkMode === 'sepolia' && !walletConnected) {
      openConnectModal('Create a gas-free wallet or connect MetaMask to launch on Sepolia.');
      return;
    }
    const cleanWager = Math.round(wager * 100) / 100;
    const cleanTarget = Math.max(1.05, Math.min(20, Math.round(autoEject * 100) / 100));
    const balanceOk = (isLiveSepolia && !balanceDecrypted) || cleanWager <= balance;
    if (cleanWager < game.minBet || cleanWager > game.maxBet || !balanceOk) return;
    setLiveError(null);

    if (isLiveSepolia) {
      stopLoop();
      setLivePending(true);
      setProofStatus('encrypted');
      setProofLabel(`Sealing ${cleanTarget.toFixed(2)}x auto-eject on Sepolia...`);
      playSfx('cipher');
      try {
        const res = await playLiveCrash(casino, cleanWager, cleanTarget, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
          if (msg.toLowerCase().includes('kms') || msg.toLowerCase().includes('verif')) {
            setProofStatus('decrypting');
          }
        });
        if (!mountedRef.current) return;
        const newReceipt = placeWager(
          'crash',
          cleanWager,
          'euint16',
          `Crash Point vs Sealed Auto-Eject (${cleanTarget.toFixed(2)}x)`,
          { handle: res.handle, txHash: res.txHash, skipBalanceCheck: true },
        );
        setLivePending(false);
        if (!newReceipt) return;
        liveProofRef.current = {
          revealTxHash: res.revealTxHash,
          proofSignature: res.proofSignature,
          roundId: res.roundId.toString(),
        };
        startFlightAnimation(newReceipt, res.crashPoint, cleanTarget, true);
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Live Sepolia crash launch failed.';
        setLivePending(false);
        setProofStatus('idle');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const newReceipt = placeWager(
      'crash',
      cleanWager,
      'euint16',
      `Crash Point vs Sealed Auto-Eject (${cleanTarget.toFixed(2)}x)`,
    );
    if (!newReceipt) return;
    liveProofRef.current = null;
    startFlightAnimation(newReceipt, sampleCrashPoint(), cleanTarget, false);
  };

  const handleManualEject = () => {
    if (isLiveSepolia && liveProofRef.current) return;
    const s = animRef.current;
    if (s.phase !== 'flying' || s.settled || !s.receipt) return;
    stopLoop();
    const cashMult = Math.max(1.01, Math.floor(s.mult * 100) / 100);
    s.ejectedAt = cashMult;
    s.phase = 'ejected';
    s.settled = true;
    telemetryRef.current = {
      flightId: flightCounterRef.current,
      phase: 'ejected',
      elapsed: s.elapsed,
      mult: cashMult,
      rawMult: cashMult,
      autoEject: s.autoEject,
    };
    setEjectedAt(cashMult);
    setPhase('ejected');
    playSfx('reveal');
    settleCrashRound(s.receipt, true, cashMult, s.crashPoint);
  };

  const needsConnect = networkMode === 'sepolia' && !walletConnected;
  const sealedLiveBalance = isLiveSepolia && !balanceDecrypted;
  const isBusy = phase === 'flying' || livePending;
  const canBet =
    !isBusy &&
    wager >= game.minBet &&
    wager <= game.maxBet &&
    (needsConnect || sealedLiveBalance || wager <= balance);
  const maxAllowed = Math.min(balance, game.maxBet);
  const activeWager = receipt?.wager ?? wager;
  const livePayout = Math.round(activeWager * liveMult * 100) / 100;
  const targetPayout = Math.round(wager * autoEject * 100) / 100;

  return (
    <GameStageFrame
      gameId="crash"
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
            disabled={isBusy}
          />

          {/* Quick Bets + Max */}
          <div className="grid grid-cols-5 gap-1.5">
            {QUICK_BETS.map((amt) => (
              <button
                key={amt}
                type="button"
                disabled={isBusy || (!sealedLiveBalance && !needsConnect && amt > balance)}
                onClick={() => {
                  setWager(amt);
                  playSfx('click');
                }}
                className="h-8 sm:h-7 rounded-md bg-[#161920] hover:bg-[#1D212B] border border-white/[0.07] font-mono-num text-[12px] font-semibold text-[#8E95A5] hover:text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-40"
              >
                {amt}
              </button>
            ))}
            <button
              type="button"
              disabled={phase === 'flying' || balance < game.minBet}
              onClick={() => {
                setWager(Math.floor(maxAllowed * 100) / 100);
                playSfx('click');
              }}
              className="h-8 sm:h-7 rounded-md bg-[#1D212B] hover:bg-[#252A37] border border-white/[0.07] font-mono text-[12px] font-semibold text-[#E6B23C] transition-colors cursor-pointer disabled:opacity-40"
            >
              Max
            </button>
          </div>

          {/* FHE Sealed Auto-Eject Control */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[13px]">
              <label htmlFor="crash-auto-eject" className="font-semibold text-[#F4F5F7]">
                Sealed Auto-Eject
              </label>
              <span className="font-mono-num text-[13px] font-semibold text-[#F4F5F7]">
                {autoEject.toFixed(2)}x
              </span>
            </div>

            <div className="relative">
              <input
                id="crash-auto-eject"
                name="crash-auto-eject"
                type="number"
                min={1.05}
                max={20}
                step={0.05}
                disabled={phase === 'flying'}
                value={autoEject}
                onChange={(e) => {
                  const v = Number.parseFloat(e.target.value);
                  if (Number.isFinite(v)) {
                    setAutoEject(Math.max(1.05, Math.min(20, Math.round(v * 100) / 100)));
                  }
                }}
                className="h-10 w-full rounded-lg bg-[#0B0C0E] border border-white/[0.1] focus:border-[#E6B23C]/70 px-3 pr-16 font-mono-num text-[15px] font-semibold text-[#F4F5F7] focus:outline-none disabled:opacity-50"
              />
              <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-[12px] text-[#8E95A5]">
                SEALED
              </span>
            </div>

            <input
              id="crash-auto-eject-slider"
              name="crash-auto-eject-slider"
              aria-label="Sealed auto-eject multiplier slider"
              type="range"
              min={1.05}
              max={20}
              step={0.05}
              disabled={phase === 'flying'}
              value={autoEject}
              onChange={(e) => setAutoEject(Number.parseFloat(e.target.value))}
              className="w-full touch-none accent-[#E6B23C] cursor-pointer disabled:opacity-45"
            />

            <div className="grid grid-cols-4 gap-1.5">
              {AUTO_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={phase === 'flying'}
                  onClick={() => {
                    setAutoEject(preset);
                    playSfx('toggle');
                  }}
                  className={[
                    'h-8 sm:h-7 rounded-md border font-mono-num text-[12px] font-semibold transition-colors cursor-pointer disabled:opacity-45',
                    Math.abs(autoEject - preset) < 0.01
                      ? 'bg-[#181C24] border-[#E6B23C]/70 text-[#F4F5F7]'
                      : 'bg-[#12151B] border-white/[0.08] text-[#8E95A5] hover:border-white/[0.16]',
                  ].join(' ')}
                >
                  {preset.toFixed(1)}x
                </button>
              ))}
            </div>
          </div>

          {/* Primary Champagne-Gold CTA */}
          {phase === 'flying' ? (
            <button
              type="button"
              disabled={isLiveSepolia && Boolean(liveProofRef.current)}
              onClick={handleManualEject}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#181C24] border border-white/[0.1] hover:border-white/[0.2] disabled:opacity-65 px-4 text-[15px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
            >
              <span>
                {isLiveSepolia && liveProofRef.current
                  ? `Target ${autoEject.toFixed(2)}x Sealed On-Chain`
                  : `Eject Now · ${livePayout.toFixed(2)} cUSDT`}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!canBet}
              onClick={handleLaunch}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 px-4 text-[15px] font-semibold text-[#0B0C0E] transition-colors cursor-pointer"
            >
              <Rocket strokeWidth={2} className="h-4 w-4" />
              <span>
                {livePending
                  ? 'Sealing on Sepolia...'
                  : needsConnect
                    ? 'Connect Wallet to Launch'
                    : phase === 'idle'
                      ? 'Launch Encrypted Flight'
                      : 'Launch Next Flight'}
              </span>
            </button>
          )}

          {liveError ? (
            <div className="rounded-lg bg-[#2A141A] border border-[#F2485B]/35 px-3 py-2 text-[12px] leading-snug text-[#FCA5A5] break-words [overflow-wrap:anywhere]">
              {liveError}
            </div>
          ) : null}

          {!needsConnect && !sealedLiveBalance && balance < game.minBet && !isBusy ? (
            <button
              type="button"
              onClick={() => openWalletDrawer('deposit')}
              className="w-full rounded-lg bg-[#181C24] border border-white/[0.1] hover:border-white/[0.2] px-3 py-2 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
            >
              Add cUSDT to play
            </button>
          ) : null}

          <div className="rounded-lg bg-[#12151B] border border-white/[0.06] p-3.5 space-y-2 text-[13px]">
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Target Payout</span>
              <span className="font-mono-num font-semibold text-[#E6B23C]">
                {targetPayout.toFixed(2)} cUSDT
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Est. Hit Probability</span>
              <span className="font-mono-num text-[#F4F5F7]">
                {Math.min(99, Math.round((99 / autoEject) * 10) / 10).toFixed(1)}%
              </span>
            </div>
          </div>
        </div>
      }
      stage={
        <div className="flex min-h-0 flex-1 flex-col gap-2 sm:gap-3 px-2 py-2 sm:px-6 sm:py-4 overflow-hidden">
          {/* Recent Crash Pills Strip */}
          <div className="flex min-w-0 shrink-0 items-center justify-between gap-2">
            <span className="font-mono text-[10px] sm:text-[11px] uppercase tracking-wider text-[#8E95A5] shrink-0">
              Recent Flights
            </span>
            <div className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <div className="flex w-max min-w-full items-center justify-end gap-1.5">
                {history.map((item) => {
                  const high = item.crashPoint >= 5;
                  const med = item.crashPoint >= 2 && item.crashPoint < 5;
                  return (
                    <span
                      key={item.id}
                      className={[
                        'inline-flex shrink-0 items-center rounded-md bg-[#161920] border border-white/[0.06] px-2 py-0.5 font-mono-num text-[11.5px] sm:text-[12px]',
                        high
                          ? 'text-[#E6B23C]'
                          : med
                            ? 'text-[#34D399]'
                            : 'text-[#8E95A5]',
                      ].join(' ')}
                    >
                      {item.crashPoint.toFixed(2)}x
                    </span>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Real-time 3D PBR Architectural Telemetry Chamber */}
          <div className="relative flex min-h-0 flex-1 w-full overflow-hidden rounded-xl bg-[#0B0E14] border border-white/[0.08]">
            <ThreeCrashStage
              phase={phase}
              autoEject={autoEject}
              liveMult={liveMult}
              telemetryRef={telemetryRef}
              growthRate={GROWTH_RATE}
              className="h-full w-full"
            />

            {/* Top-left telemetry indicator */}
            <div className="pointer-events-none absolute left-2.5 top-2.5 sm:left-4 sm:top-3.5 flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md bg-[#0E1118]/75 border border-white/[0.08] px-2 py-0.5 sm:px-2.5 sm:py-1 font-mono text-[10px] sm:text-[11.5px] tracking-wider text-[#8E95A5]">
                {phase === 'flying' ? (
                  <>
                    <Lock strokeWidth={2} className="h-3 w-3 text-[#E6B23C]" />
                    <span className="text-[#F4F5F7]">SEALED CURVE ACTIVE</span>
                  </>
                ) : (
                  <span>CONFIDENTIAL CRASH</span>
                )}
              </span>
            </div>

            {/* Center Massive Tabular-Nums Multiplier Readout */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-3 sm:px-4 text-center">
              <div
                className={[
                  'font-display text-[44px] sm:text-[64px] lg:text-[72px] font-bold tracking-tight tabular-nums leading-none transition-colors [text-shadow:0_4px_24px_rgba(8,10,16,0.92),0_1px_4px_rgba(0,0,0,0.95)]',
                  phase === 'crashed'
                    ? 'text-[#D13B4F]'
                    : phase === 'ejected'
                      ? 'text-[#34D399]'
                      : phase === 'flying'
                        ? 'text-[#E6B23C]'
                        : 'text-[#F4F5F7]',
                ].join(' ')}
              >
                {liveMult.toFixed(2)}x
              </div>

              {phase === 'ejected' && ejectedAt !== null ? (
                <div className="mt-2 sm:mt-3 flex max-w-full flex-col items-center gap-1.5">
                  <StageResultPlaque
                    tone="win"
                    eyebrow="Ejected"
                    headline={`Safe exit at ${ejectedAt.toFixed(2)}×`}
                    value={`+${(Math.round(activeWager * ejectedAt * 100) / 100).toFixed(2)} cUSDT`}
                  />
                  {revealedCrash !== null ? (
                    <span className="rounded bg-[#0B0E14]/80 px-2 py-0.5 sm:px-2.5 font-mono-num text-[10.5px] sm:text-[12px] text-[#A2A9B8]">
                      Sealed Crash Limit Verified at {revealedCrash.toFixed(2)}×
                    </span>
                  ) : null}
                </div>
              ) : phase === 'crashed' ? (
                <div className="mt-2 sm:mt-3 flex max-w-full flex-col items-center gap-1.5">
                  <StageResultPlaque
                    tone="loss"
                    eyebrow="Crashed"
                    headline="Flight terminated before eject"
                    value={`${liveMult.toFixed(2)}×`}
                  />
                  <span className="rounded bg-[#0B0E14]/80 px-2 py-0.5 sm:px-2.5 font-mono-num text-[10.5px] sm:text-[12px] text-[#A2A9B8]">
                    Sealed Auto-Eject was set at {autoEject.toFixed(2)}×
                  </span>
                </div>
              ) : phase === 'flying' ? (
                <span className="mt-2 sm:mt-2.5 inline-flex items-center rounded-md bg-[#14171E]/88 border border-white/[0.1] px-2.5 py-0.5 sm:px-3 sm:py-1 font-mono-num text-[11.5px] sm:text-[13px] font-semibold text-[#F4F5F7]">
                  Live Return {livePayout.toFixed(2)} cUSDT
                </span>
              ) : (
                <span className="mt-2 sm:mt-2.5 rounded bg-[#0B0E14]/75 px-2.5 py-0.5 sm:px-3 sm:py-1 font-mono text-[11px] sm:text-[13px] text-[#9AA3B5]">
                  {livePending ? proofLabel : 'Set sealed auto-eject and launch telemetry'}
                </span>
              )}
            </div>
          </div>
        </div>
      }
    />
  );
}

export default CrashGame;
