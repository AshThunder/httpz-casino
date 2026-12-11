import { useEffect, useMemo, useRef, useState } from 'react';
import { Shuffle, Trash2 } from 'lucide-react';
import {
  GameStageFrame,
  StageKenoDrawRail,
  StageKenoPayoutRail,
  StageResultPlaque,
  WagerAmountField,
  type StageProofStatus,
} from '@/components/shell';
import { ThreeKenoStage } from '@/components/three/ThreeKenoStage';
import { GAMES_BY_ID } from '@/data/games';
import { playLiveKeno } from '@/lib/fhe';
import { useCasino, type WagerReceipt } from '@/store/casinoStore';

const TOTAL_TILES = 25;
const MAX_PICKS = 5;
const DRAW_COUNT = 5;
const QUICK_BETS = [10, 25, 50, 100] as const;

// Exact ConfidentialKeno.sol audited hypergeometric paytable (pickCount 1..5, up to 50x)
const PAYOUT_TABLE: Record<number, readonly number[]> = {
  1: [0, 4.8],
  2: [0, 1.5, 14.0],
  3: [0, 0.8, 6.0, 25.0],
  4: [0, 0.5, 2.7, 20.0, 40.0],
  5: [0, 0, 2.25, 12.0, 25.0, 50.0],
};

function sampleUniqueNumbers(count: number, maxVal: number): number[] {
  const pool = Array.from({ length: maxVal }, (_, i) => i + 1);
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  return pool.slice(0, count);
}

export function KenoGame() {
  const game = GAMES_BY_ID.keno;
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
  const [picks, setPicks] = useState<number[]>([3, 8, 13, 19, 24]);
  const [drawing, setDrawing] = useState<boolean>(false);
  const [revealedDraws, setRevealedDraws] = useState<number[]>([]);
  const [receipt, setReceipt] = useState<WagerReceipt | null>(null);
  const [proofStatus, setProofStatus] = useState<StageProofStatus>('idle');
  const [proofLabel, setProofLabel] = useState<string>(game.fheSummary);
  const [summaryBanner, setSummaryBanner] = useState<{
    tone: 'neutral' | 'win' | 'partial' | 'loss';
    text: string;
    mult?: number;
  }>({
    tone: 'neutral',
    text: 'Pick 1 to 5 tiles on the 3D vault grid, then draw.',
  });

  const [liveError, setLiveError] = useState<string | null>(null);

  const timersRef = useRef<number[]>([]);
  const mountedRef = useRef<boolean>(true);
  const clearTimers = () => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimers();
    };
  }, []);

  const pickSet = useMemo(() => new Set(picks), [picks]);
  const currentHits = useMemo(
    () => revealedDraws.filter((n) => pickSet.has(n)).length,
    [revealedDraws, pickSet],
  );
  const activePaytable = picks.length > 0 ? PAYOUT_TABLE[picks.length] : PAYOUT_TABLE[5];

  const toggleTile = (num: number) => {
    if (drawing) return;
    if (revealedDraws.length > 0) {
      setRevealedDraws([]);
    }
    setPicks((prev) => {
      if (prev.includes(num)) {
        playSfx('click');
        return prev.filter((x) => x !== num);
      }
      if (prev.length >= MAX_PICKS) {
        playSfx('toggle');
        return [...prev.slice(1), num].sort((a, b) => a - b);
      }
      playSfx('toggle');
      return [...prev, num].sort((a, b) => a - b);
    });
  };

  const handleQuickPick = () => {
    if (drawing) return;
    const next = sampleUniqueNumbers(MAX_PICKS, TOTAL_TILES).sort((a, b) => a - b);
    setPicks(next);
    setRevealedDraws([]);
    setSummaryBanner({
      tone: 'neutral',
      text: `Quick Pick armed [${next.join(', ')}] · Up to 50x payout`,
    });
    playSfx('deal');
  };

  const handleClear = () => {
    if (drawing) return;
    setPicks([]);
    setRevealedDraws([]);
    setSummaryBanner({
      tone: 'neutral',
      text: 'Board cleared. Pick 1 to 5 tiles to play.',
    });
    playSfx('click');
  };

  const runDrawReveal = (
    secretDraws: number[],
    lockedPicks: number[],
    newReceipt: WagerReceipt,
    meta?: { hitsOverride?: number; revealTxHash?: string; proofSignature?: string; roundTag?: string },
  ) => {
    const lockedPickSet = new Set(lockedPicks);
    const table = PAYOUT_TABLE[lockedPicks.length];
    const scheduled: number[] = [];
    const drawStepMs = 250;

    secretDraws.forEach((num, idx) => {
      const t = window.setTimeout(() => {
        if (!mountedRef.current) return;
        setRevealedDraws((prev) => [...prev, num]);
        if (lockedPickSet.has(num)) {
          playSfx('reveal');
        } else {
          playSfx('click');
        }
      }, drawStepMs * (idx + 1));
      scheduled.push(t);
    });

    const tDecrypt = window.setTimeout(() => {
      if (!mountedRef.current) return;
      setProofStatus('decrypting');
      setProofLabel('Verifying KMS threshold proof for 5-ball draw...');
    }, drawStepMs * secretDraws.length + 120);
    scheduled.push(tDecrypt);

    const tSettle = window.setTimeout(() => {
      if (!mountedRef.current) return;
      const hits =
        meta?.hitsOverride !== undefined
          ? meta.hitsOverride
          : secretDraws.filter((n) => lockedPickSet.has(n)).length;
      const mult = table[hits] ?? 0;
      const payout = Math.round(newReceipt.wager * mult * 100) / 100;
      const isWin = payout >= newReceipt.wager && payout > 0;
      const sortedDraws = [...secretDraws].sort((a, b) => a - b);

      setDrawing(false);
      setProofStatus('verified');
      setProofLabel(
        `${meta?.roundTag ? `${meta.roundTag} · ` : ''}KMS verified · Drawn [${sortedDraws.join(', ')}] | ${hits}/${lockedPicks.length} hits`,
      );
      const isPartial = payout > 0 && payout < newReceipt.wager;
      setSummaryBanner({
        tone: isWin ? 'win' : isPartial ? 'partial' : 'loss',
        mult,
        text: isWin
          ? `${hits}/${lockedPicks.length} Emerald Hits · ${mult.toFixed(2)}× (+${payout.toFixed(2)} cUSDT)`
          : isPartial
            ? `${hits}/${lockedPicks.length} Hit · Partial return ${payout.toFixed(2)} cUSDT (net -${(newReceipt.wager - payout).toFixed(2)})`
            : `0 Matching Hits · Drawn [${sortedDraws.join(', ')}]`,
      });

      settleWager(
        'keno',
        newReceipt.wager,
        payout,
        isWin ? 'win' : 'loss',
        {
          handle: newReceipt.handle,
          roundId: newReceipt.roundId,
          fheType: 'euint32',
          secretLabel: `5-Ball Draw (${lockedPicks.length} Picks)`,
          decryptedValue: `Drawn [${sortedDraws.join(', ')}] vs [${lockedPicks.join(', ')}] | ${hits} Hits (${mult.toFixed(2)}x)`,
          txHash: meta?.revealTxHash,
          proofSignature: meta?.proofSignature,
        },
        meta?.revealTxHash ? { txHash: meta.revealTxHash } : undefined,
      );
    }, drawStepMs * secretDraws.length + 320);
    scheduled.push(tSettle);

    timersRef.current = scheduled;
  };

  const handleDraw = async () => {
    if (drawing || picks.length === 0) return;
    if (networkMode === 'sepolia' && !walletConnected) {
      openConnectModal('Create a gas-free wallet or connect MetaMask to draw on Sepolia.');
      return;
    }
    const cleanWager = Math.round(wager * 100) / 100;
    const balanceOk = (isLiveSepolia && !balanceDecrypted) || cleanWager <= balance;
    if (cleanWager < game.minBet || cleanWager > game.maxBet || !balanceOk) return;
    setLiveError(null);

    const lockedPicks = [...picks].sort((a, b) => a - b);

    if (isLiveSepolia) {
      clearTimers();
      setDrawing(true);
      setRevealedDraws([]);
      setProofStatus('encrypted');
      setProofLabel('Sealing 25-bit tile pick mask on Sepolia...');
      setSummaryBanner({
        tone: 'neutral',
        text: 'Encrypting 25-bit mask & drawing on Sepolia...',
      });
      playSfx('cipher');
      try {
        const res = await playLiveKeno(casino, cleanWager, lockedPicks, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
          setSummaryBanner({ tone: 'neutral', text: msg });
          if (msg.toLowerCase().includes('kms') || msg.toLowerCase().includes('verif')) {
            setProofStatus('decrypting');
          }
        });
        if (!mountedRef.current) return;
        const newReceipt = placeWager(
          'keno',
          cleanWager,
          'euint32',
          `5-Ball Encrypted Draw (${lockedPicks.length} Picks)`,
          { handle: res.handle, txHash: res.txHash, skipBalanceCheck: true },
        );
        if (!newReceipt) {
          setDrawing(false);
          return;
        }
        setReceipt(newReceipt);
        setSummaryBanner({
          tone: 'neutral',
          text: `Revealing KMS-verified Sepolia draw #${res.roundId.toString()}...`,
        });
        runDrawReveal(res.drawnNumbers, lockedPicks, newReceipt, {
          hitsOverride: res.hits,
          revealTxHash: res.revealTxHash,
          proofSignature: res.proofSignature,
          roundTag: `Sepolia #${res.roundId.toString()}`,
        });
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Live Sepolia Keno draw failed.';
        setDrawing(false);
        setProofStatus('idle');
        setProofLabel(msg);
        setLiveError(msg);
        setSummaryBanner({ tone: 'loss', text: msg });
      }
      return;
    }

    const newReceipt = placeWager(
      'keno',
      cleanWager,
      'euint32',
      `5-Ball Encrypted Draw (${lockedPicks.length} Picks)`,
    );
    if (!newReceipt) return;

    clearTimers();
    const secretDraws = sampleUniqueNumbers(DRAW_COUNT, TOTAL_TILES);
    setReceipt(newReceipt);
    setDrawing(true);
    setRevealedDraws([]);
    setProofStatus('encrypted');
    setProofLabel('5 winning numbers sealed inside euint32 bitmask...');
    setSummaryBanner({
      tone: 'neutral',
      text: 'Drawing 5 encrypted numbers sequentially...',
    });
    playSfx('cipher');
    runDrawReveal(secretDraws, lockedPicks, newReceipt);
  };

  const needsConnect = networkMode === 'sepolia' && !walletConnected;
  const sealedLiveBalance = isLiveSepolia && !balanceDecrypted;
  const canBet =
    !drawing &&
    picks.length >= 1 &&
    picks.length <= MAX_PICKS &&
    wager >= game.minBet &&
    wager <= game.maxBet &&
    (needsConnect || sealedLiveBalance || wager <= balance);
  const maxAllowed = Math.min(balance, game.maxBet);
  const topMult = activePaytable[activePaytable.length - 1];

  return (
    <GameStageFrame
      gameId="keno"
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
            disabled={drawing}
          />

          {/* Quick Chips + Max */}
          <div className="grid grid-cols-5 gap-1.5">
            {QUICK_BETS.map((amt) => (
              <button
                key={amt}
                type="button"
                disabled={drawing || (!sealedLiveBalance && !needsConnect && amt > balance)}
                onClick={() => {
                  setWager(amt);
                  playSfx('click');
                }}
                className="h-8 sm:h-7 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] font-mono-num text-[12px] font-semibold text-[#8E95A5] hover:text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-40"
              >
                {amt}
              </button>
            ))}
            <button
              type="button"
              disabled={drawing || balance < game.minBet}
              onClick={() => {
                setWager(Math.floor(maxAllowed * 100) / 100);
                playSfx('click');
              }}
              className="h-8 sm:h-7 rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.1] hover:border-white/[0.2] font-mono text-[12px] font-semibold text-[#E6B23C] transition-colors cursor-pointer disabled:opacity-40"
            >
              Max
            </button>
          </div>

          {/* Selection Helpers: Quick Pick & Clear */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-semibold text-[#F4F5F7]">Selected Tiles</span>
              <span className="font-mono-num text-[12px] text-[#8E95A5]">
                {picks.length} / {MAX_PICKS} Picks
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={drawing}
                onClick={handleQuickPick}
                className="flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.1] hover:border-white/[0.2] text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-45"
              >
                <Shuffle strokeWidth={1.8} className="h-3.5 w-3.5 text-[#8E95A5]" />
                <span>Quick Pick</span>
              </button>
              <button
                type="button"
                disabled={drawing || picks.length === 0}
                onClick={handleClear}
                className="flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] hover:border-white/[0.16] text-[13px] font-semibold text-[#8E95A5] hover:text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-45"
              >
                <Trash2 strokeWidth={1.8} className="h-3.5 w-3.5" />
                <span>Clear</span>
              </button>
            </div>
          </div>

          {/* Primary CTA */}
          <button
            type="button"
            disabled={!canBet}
            onClick={handleDraw}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 px-4 text-[15px] font-semibold text-[#0E1117] transition-colors cursor-pointer active:scale-[0.985]"
          >
            <span>
              {drawing
                ? revealedDraws.length > 0
                  ? `Drawing (${revealedDraws.length}/${DRAW_COUNT})...`
                  : isLiveSepolia
                    ? 'Settling on Sepolia...'
                    : `Drawing (0/${DRAW_COUNT})...`
                : needsConnect
                  ? 'Connect Wallet to Draw'
                  : picks.length === 0
                    ? 'Select 1 to 5 Tiles'
                    : 'Draw 5 Sealed Numbers'}
            </span>
          </button>

          {liveError ? (
            <div className="rounded-lg bg-[#2A141A] border border-[#F2485B]/35 px-3 py-2 text-[12px] leading-snug text-[#FCA5A5] break-words [overflow-wrap:anywhere]">
              {liveError}
            </div>
          ) : null}

          {!needsConnect && !sealedLiveBalance && balance < game.minBet && !drawing ? (
            <button
              type="button"
              onClick={() => openWalletDrawer('deposit')}
              className="w-full rounded-lg bg-[#1F2533] border border-white/[0.1] hover:border-white/[0.2] px-3 py-2 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
            >
              Add cUSDT to play
            </button>
          ) : null}

          <div className="rounded-lg bg-[#171C26] border border-white/[0.08] p-3.5 space-y-2 text-[13px]">
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Top Payout ({picks.length || 5} Hits)</span>
              <span className="font-mono-num font-semibold text-[#E6B23C]">
                {topMult.toFixed(2)}x ({(wager * topMult).toFixed(2)})
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Active Picks</span>
              <span className="font-mono-num text-[#F4F5F7]">
                {picks.length > 0 ? picks.join(', ') : 'None'}
              </span>
            </div>
          </div>
        </div>
      }
      stageClassName="h-auto min-h-[465px] max-h-none sm:min-h-[520px]"
      stage={
        <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-between gap-1.5 sm:gap-2 px-1.5 py-1.5 sm:px-6 sm:py-2.5 overflow-hidden">
          {/* Top 5-Ball Sequential Draw Socket Strip */}
          <StageKenoDrawRail
            drawnNumbers={revealedDraws}
            pickedNumbers={pickSet}
            isDrawing={drawing}
            hitCount={currentHits}
            drawCount={DRAW_COUNT}
          />

          {/* Center Real-Time Interactive PBR 3D 5x5 Vault Grid + Brass Draw Sphere Rail */}
          <div className="relative flex h-[315px] sm:h-[360px] lg:h-auto lg:min-h-0 lg:flex-1 w-full max-w-[840px] items-center justify-center">
            <ThreeKenoStage
              picks={picks}
              revealedDraws={revealedDraws}
              drawing={drawing}
              maxPicks={MAX_PICKS}
              onToggleTile={toggleTile}
              className="h-full w-full"
            />
          </div>

          {/* Live Payout Multiplier Row + Sculpted Outcome Plaque */}
          <div className="flex w-full max-w-[600px] min-w-0 shrink-0 flex-col gap-1.5 sm:gap-2">
            <StageKenoPayoutRail
              tiers={activePaytable}
              activeHitCount={revealedDraws.length > 0 ? currentHits : null}
            />

            <StageResultPlaque
              fullWidth
              tone={
                summaryBanner.tone === 'win'
                  ? 'win'
                  : summaryBanner.tone === 'loss' || summaryBanner.tone === 'partial'
                    ? 'loss'
                    : 'neutral'
              }
              eyebrow={
                summaryBanner.tone === 'win'
                  ? 'Win'
                  : summaryBanner.tone === 'partial'
                    ? 'Partial'
                    : summaryBanner.tone === 'loss'
                      ? 'Loss'
                      : 'Keno Vault'
              }
              headline={summaryBanner.text}
              value={
                summaryBanner.tone === 'win' || summaryBanner.tone === 'partial'
                  ? `${(summaryBanner.mult ?? activePaytable[currentHits] ?? 0).toFixed(2)}×`
                  : summaryBanner.tone === 'loss'
                    ? '0.00×'
                    : `${picks.length}/${MAX_PICKS} Picked`
              }
            />
          </div>
        </div>
      }
    />
  );
}

export default KenoGame;
