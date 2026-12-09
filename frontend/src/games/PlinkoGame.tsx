import { useCallback, useEffect, useRef, useState } from 'react';
import {
  GameStageFrame,
  StageResultPlaque,
  WagerAmountField,
  type StageProofStatus,
} from '@/components/shell';
import {
  ThreePlinkoStage,
  type PlinkoDropSpec,
} from '@/components/three/ThreePlinkoStage';
import { GAMES_BY_ID } from '@/data/games';
import { playLivePlinko } from '@/lib/fhe';
import { useCasino, type WagerReceipt } from '@/store/casinoStore';

type PlinkoRisk = 'low' | 'medium' | 'high';

const ROWS = 8;
const QUICK_BETS = [5, 10, 25, 50] as const;

const MULTIPLIERS: Record<PlinkoRisk, readonly number[]> = {
  low: [5.0, 2.0, 1.1, 1.0, 0.5, 1.0, 1.1, 2.0, 5.0],
  medium: [13, 2.8, 1.3, 0.7, 0.4, 0.7, 1.3, 2.8, 13],
  high: [29, 3.8, 1.5, 0.3, 0.2, 0.3, 1.5, 3.8, 29],
};

const RISK_INDEX: Record<PlinkoRisk, 0 | 1 | 2> = {
  low: 0,
  medium: 1,
  high: 2,
};

interface PendingBallMeta {
  id: string;
  receipt: WagerReceipt;
  risk: PlinkoRisk;
  pathBits: number;
  bucket: number;
  multiplier: number;
  revealTxHash?: string;
  proofSignature?: string;
  onChainRoundId?: string;
}

interface DropResult {
  id: string;
  multiplier: number;
  bucket: number;
  payout: number;
  wager: number;
}

const INITIAL_DROPS: DropResult[] = [
  { id: 'd-1', multiplier: 4.0, bucket: 1, payout: 40, wager: 10 },
  { id: 'd-2', multiplier: 1.5, bucket: 2, payout: 15, wager: 10 },
  { id: 'd-3', multiplier: 0.3, bucket: 3, payout: 3, wager: 10 },
  { id: 'd-4', multiplier: 29, bucket: 8, payout: 290, wager: 10 },
  { id: 'd-5', multiplier: 1.3, bucket: 6, payout: 13, wager: 10 },
  { id: 'd-6', multiplier: 3.0, bucket: 7, payout: 30, wager: 10 },
];

export function PlinkoGame() {
  const game = GAMES_BY_ID.plinko;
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
  const [risk, setRisk] = useState<PlinkoRisk>('high');
  const [activeDrops, setActiveDrops] = useState<PlinkoDropSpec[]>([]);
  const [activeCount, setActiveCount] = useState<number>(0);
  const [activeHandle, setActiveHandle] = useState<string | null>(null);
  const [proofStatus, setProofStatus] = useState<StageProofStatus>('idle');
  const [proofLabel, setProofLabel] = useState<string>(game.fheSummary);
  const [recentDrops, setRecentDrops] = useState<DropResult[]>(INITIAL_DROPS);
  const [lastHitText, setLastHitText] = useState<string>(
    'Drop a sphere through 8 peg rows.',
  );
  const [lastHitState, setLastHitState] = useState<{
    tone: 'neutral' | 'win' | 'gold' | 'loss';
    eyebrow: string;
    value: string;
  }>({
    tone: 'neutral',
    eyebrow: 'Plinko',
    value: '8-Bit FHE',
  });

  const [liveDropping, setLiveDropping] = useState<boolean>(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  const pendingMetaRef = useRef<Map<string, PendingBallMeta>>(new Map());
  const lastSoundTimeRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const settleBall = useCallback(
    (ball: PendingBallMeta) => {
      const payout = Math.round(ball.receipt.wager * ball.multiplier * 100) / 100;
      const bitsStr = `0b${ball.pathBits.toString(2).padStart(ROWS, '0')}`;
      const outcome = payout >= ball.receipt.wager ? 'win' : 'loss';

      setActiveHandle(ball.receipt.handle);
      setProofStatus('verified');
      setProofLabel(
        `${ball.onChainRoundId ? `Sepolia #${ball.onChainRoundId} · ` : ''}KMS verified · ${bitsStr} → Bucket ${ball.bucket + 1}/9 (${ball.multiplier}×)`,
      );
      setLastHitText(
        `Slot #${ball.bucket + 1} (${ball.multiplier}×) · Returned ${payout.toFixed(2)} cUSDT`,
      );
      setLastHitState(
        ball.multiplier >= 10
          ? { tone: 'gold', eyebrow: 'Jackpot', value: `${ball.multiplier}×` }
          : payout >= ball.receipt.wager
            ? { tone: 'win', eyebrow: 'Win', value: `${ball.multiplier}×` }
            : { tone: 'loss', eyebrow: 'Partial', value: `${ball.multiplier}×` },
      );
      setRecentDrops((prev) =>
        [
          {
            id: ball.id,
            multiplier: ball.multiplier,
            bucket: ball.bucket,
            payout,
            wager: ball.receipt.wager,
          },
          ...prev,
        ].slice(0, 9),
      );

      settleWager(
        'plinko',
        ball.receipt.wager,
        payout,
        outcome,
        {
          handle: ball.receipt.handle,
          roundId: ball.receipt.roundId,
          fheType: 'euint8',
          secretLabel: `8-Bit Pin Deflection (${ball.risk.toUpperCase()})`,
          decryptedValue: `path=${bitsStr} | Bucket ${ball.bucket + 1}/9 (${ball.multiplier}x)`,
          txHash: ball.revealTxHash,
          proofSignature: ball.proofSignature,
        },
        ball.revealTxHash ? { txHash: ball.revealTxHash } : undefined,
      );
    },
    [settleWager],
  );

  const handlePegHit = useCallback(
    (_ballId: string, _row: number, _col: number, segment: number) => {
      const nowMs = performance.now();
      if (nowMs - lastSoundTimeRef.current > 45) {
        lastSoundTimeRef.current = nowMs;
        playSfx('click');
      }

      if (segment === ROWS) {
        setProofStatus('decrypting');
        setProofLabel('Verifying KMS threshold proof for landing bucket...');
      }
    },
    [playSfx],
  );

  const handleBallLanded = useCallback(
    (ballId: string) => {
      const meta = pendingMetaRef.current.get(ballId);
      if (!meta) return;
      pendingMetaRef.current.delete(ballId);
      setActiveDrops((prev) => prev.filter((item) => item.id !== ballId));
      setActiveCount(pendingMetaRef.current.size);
      settleBall(meta);
    },
    [settleBall],
  );

  const handleDrop = async () => {
    if (liveDropping) return;
    if (networkMode === 'sepolia' && !walletConnected) {
      openConnectModal('Create a gas-free wallet or connect MetaMask to drop on Sepolia.');
      return;
    }
    const cleanWager = Math.round(wager * 100) / 100;
    const balanceOk = (isLiveSepolia && !balanceDecrypted) || cleanWager <= balance;
    if (cleanWager < game.minBet || cleanWager > game.maxBet || !balanceOk) return;
    setLiveError(null);

    if (isLiveSepolia) {
      const selectedRisk = risk;
      setLiveDropping(true);
      setProofStatus('encrypted');
      setProofLabel(`Sealing ${selectedRisk.toUpperCase()} Plinko drop on Sepolia...`);
      playSfx('cipher');
      try {
        const res = await playLivePlinko(casino, cleanWager, RISK_INDEX[selectedRisk], (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
          if (msg.toLowerCase().includes('kms') || msg.toLowerCase().includes('verif')) {
            setProofStatus('decrypting');
          }
        });
        if (!mountedRef.current) return;
        const newReceipt = placeWager(
          'plinko',
          cleanWager,
          'euint8',
          `8-Row Pin Deflection (${selectedRisk.toUpperCase()})`,
          { handle: res.handle, txHash: res.txHash, skipBalanceCheck: true },
        );
        setLiveDropping(false);
        if (!newReceipt) return;

        const steps: number[] = [];
        for (let r = 0; r < ROWS; r += 1) {
          steps.push((res.pathBits >> r) & 1);
        }
        const id = `ball-${res.roundId.toString()}-${Date.now()}`;
        pendingMetaRef.current.set(id, {
          id,
          receipt: newReceipt,
          risk: selectedRisk,
          pathBits: res.pathBits,
          bucket: res.bucket,
          multiplier: res.multiplier,
          revealTxHash: res.revealTxHash,
          proofSignature: res.proofSignature,
          onChainRoundId: res.roundId.toString(),
        });
        const nextCount = pendingMetaRef.current.size;
        setActiveDrops((prev) => [
          ...prev,
          { id, steps, bucket: res.bucket, multiplier: res.multiplier },
        ]);
        setActiveCount(nextCount);
        setActiveHandle(res.handle);
        setProofStatus('decrypting');
        setProofLabel(`Replaying KMS path #${res.roundId.toString()} → Bucket ${res.bucket + 1}/9`);
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Live Sepolia Plinko drop failed.';
        setLiveDropping(false);
        setProofStatus('idle');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const newReceipt = placeWager(
      'plinko',
      cleanWager,
      'euint8',
      `8-Row Pin Deflection (${risk.toUpperCase()})`,
    );
    if (!newReceipt) return;

    let pathBits = 0;
    let bucket = 0;
    const steps: number[] = [];
    for (let r = 0; r < ROWS; r += 1) {
      const bit = Math.random() < 0.5 ? 0 : 1;
      steps.push(bit);
      if (bit === 1) {
        pathBits |= 1 << r;
        bucket += 1;
      }
    }

    const multiplier = MULTIPLIERS[risk][bucket];
    const id = `ball-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    pendingMetaRef.current.set(id, {
      id,
      receipt: newReceipt,
      risk,
      pathBits,
      bucket,
      multiplier,
    });

    const nextCount = pendingMetaRef.current.size;
    setActiveDrops((prev) => [...prev, { id, steps, bucket, multiplier }]);
    setActiveCount(nextCount);
    setActiveHandle(newReceipt.handle);
    setProofStatus('encrypted');
    setProofLabel(`8-bit deflection path sealed in euint8 (${nextCount} in flight)`);
    playSfx('cipher');
  };

  const needsConnect = networkMode === 'sepolia' && !walletConnected;
  const sealedLiveBalance = isLiveSepolia && !balanceDecrypted;
  const canBet =
    !liveDropping &&
    wager >= game.minBet &&
    wager <= game.maxBet &&
    (needsConnect || sealedLiveBalance || wager <= balance);
  const maxAllowed = Math.min(balance, game.maxBet);
  const topMultiplier = MULTIPLIERS[risk][0];

  return (
    <GameStageFrame
      gameId="plinko"
      activeHandle={activeHandle}
      proofStatus={proofStatus}
      proofLabel={proofLabel}
      controls={
        <div className="flex flex-col gap-4">
          <WagerAmountField
            value={wager}
            onChange={setWager}
            min={game.minBet}
            max={game.maxBet}
          />

          {/* Quick Chips + Max */}
          <div className="grid grid-cols-5 gap-1.5">
            {QUICK_BETS.map((amt) => (
              <button
                key={amt}
                type="button"
                disabled={liveDropping || (!sealedLiveBalance && !needsConnect && amt > balance)}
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
              disabled={balance < game.minBet}
              onClick={() => {
                setWager(Math.floor(maxAllowed * 100) / 100);
                playSfx('click');
              }}
              className="h-8 sm:h-7 rounded-lg bg-[#181C24] border border-white/[0.1] hover:border-white/[0.2] font-mono text-[12px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-40"
            >
              Max
            </button>
          </div>

          {/* Risk Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-semibold text-[#F4F5F7]">Risk Volatility</span>
              <span className="font-mono-num text-[12px] text-[#E6B23C]">
                Max {topMultiplier}x
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(['low', 'medium', 'high'] as const).map((level) => {
                const selected = risk === level;
                return (
                  <button
                    key={level}
                    type="button"
                    disabled={activeCount > 0 || liveDropping}
                    onClick={() => {
                      setRisk(level);
                      playSfx('toggle');
                    }}
                    className={[
                      'h-10 rounded-lg border text-[13px] font-semibold capitalize transition-colors cursor-pointer disabled:opacity-45',
                      selected
                        ? 'bg-[#181C24] border-[#E6B23C]/70 text-[#F4F5F7]'
                        : 'bg-[#12151B] border-white/[0.08] text-[#8E95A5] hover:border-white/[0.16] hover:text-[#F4F5F7]',
                    ].join(' ')}
                  >
                    {level === 'medium' ? 'Med' : level}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Primary CTA */}
          <button
            type="button"
            disabled={!canBet}
            onClick={handleDrop}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 px-4 text-[15px] font-semibold text-[#0B0C0E] transition-colors cursor-pointer active:scale-[0.985]"
          >
            <span>
              {liveDropping
                ? 'Dropping on Sepolia...'
                : needsConnect
                  ? 'Connect Wallet to Drop'
                  : 'Drop Encrypted Sphere'}
            </span>
          </button>

          {liveError ? (
            <div className="rounded-lg bg-[#2A141A] border border-[#F2485B]/35 px-3 py-2 text-[12px] leading-snug text-[#FCA5A5] break-words [overflow-wrap:anywhere]">
              {liveError}
            </div>
          ) : null}

          {!needsConnect && !sealedLiveBalance && balance < game.minBet ? (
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
              <span className="text-[#8E95A5]">Pyramid Rows</span>
              <span className="font-mono-num text-[#F4F5F7]">8 Rows (9 Slots)</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Outer Jackpot</span>
              <span className="font-mono-num font-semibold text-[#E6B23C]">
                {topMultiplier}x ({(wager * topMultiplier).toFixed(2)})
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Active Spheres</span>
              <span className="font-mono-num text-[#F4F5F7]">{activeCount}</span>
            </div>
          </div>
        </div>
      }
      stage={
        <div className="flex min-h-0 flex-1 flex-col gap-2 sm:gap-3 px-2 py-2 sm:px-6 sm:py-4 overflow-hidden">
          {/* Top Recent Drops Strip */}
          <div className="flex min-w-0 shrink-0 items-center justify-between gap-2">
            <span className="font-mono text-[10px] sm:text-[11px] uppercase tracking-wider text-[#8E95A5] shrink-0">
              Recent Drops
            </span>
            <div className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <div className="flex w-max min-w-full items-center justify-end gap-1.5">
                {recentDrops.map((item) => (
                  <span
                    key={item.id}
                    className={[
                      'inline-flex h-6 shrink-0 items-center rounded-md bg-[#161920] border border-white/[0.06] px-2 py-0.5 font-mono-num text-[11.5px] sm:text-[12px] font-semibold',
                      item.multiplier >= 10
                        ? 'text-[#E6B23C]'
                        : item.multiplier >= 1
                          ? 'text-[#34D399]'
                          : 'text-[#8E95A5]',
                    ].join(' ')}
                  >
                    {item.multiplier >= 10 ? `${item.multiplier}x` : `${item.multiplier.toFixed(1)}x`}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Real-time 3D PBR Luxury Brass-Peg Plinko Cabinet */}
          <div className="relative flex min-h-0 flex-1 w-full overflow-hidden rounded-xl bg-[#0F1219] border border-white/[0.08]">
            <ThreePlinkoStage
              rows={ROWS}
              multipliers={MULTIPLIERS[risk]}
              activeDrops={activeDrops}
              onPegHit={handlePegHit}
              onBallLanded={handleBallLanded}
              className="h-full w-full"
            />
          </div>

          {/* Sculpted Outcome Footer */}
          <StageResultPlaque
            fullWidth
            className="shrink-0"
            tone={lastHitState.tone}
            eyebrow={lastHitState.eyebrow}
            headline={lastHitText}
            value={lastHitState.value}
          />
        </div>
      }
    />
  );
}

export default PlinkoGame;
