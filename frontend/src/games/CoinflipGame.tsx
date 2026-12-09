import { useEffect, useRef, useState } from 'react';
import { Flame, Lock } from 'lucide-react';
import {
  GameStageFrame,
  StageCoinSideSelector,
  StageResultPlaque,
  WagerAmountField,
  type StageProofStatus,
} from '@/components/shell';
import { ThreeCoinStage } from '@/components/three/ThreeCoinStage';
import { GAMES_BY_ID } from '@/data/games';
import { playLiveCoinflip } from '@/lib/fhe';
import { useCasino, type WagerReceipt } from '@/store/casinoStore';

type CoinSide = 'heads' | 'tails';

interface FlipHistoryItem {
  id: string;
  side: CoinSide;
  won?: boolean;
}

const PAYOUT_MULT = 1.96;
const QUICK_BETS = [10, 25, 50, 100] as const;

const INITIAL_HISTORY: FlipHistoryItem[] = [
  { id: 'f-1', side: 'heads' },
  { id: 'f-2', side: 'tails' },
  { id: 'f-3', side: 'heads' },
  { id: 'f-4', side: 'heads' },
  { id: 'f-5', side: 'tails' },
  { id: 'f-6', side: 'heads' },
  { id: 'f-7', side: 'tails' },
  { id: 'f-8', side: 'tails' },
  { id: 'f-9', side: 'heads' },
];

export function CoinflipGame() {
  const game = GAMES_BY_ID.coinflip;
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

  const [wager, setWager] = useState<number>(25);
  const [selectedSide, setSelectedSide] = useState<CoinSide>('heads');
  const [displayFace, setDisplayFace] = useState<CoinSide>('heads');
  const [flipTrigger, setFlipTrigger] = useState<number>(0);
  const [flipping, setFlipping] = useState<boolean>(false);
  const [lastOutcome, setLastOutcome] = useState<{
    result: CoinSide;
    won: boolean;
    payout: number;
  } | null>(null);
  const [streak, setStreak] = useState<number>(0);
  const [bestStreak, setBestStreak] = useState<number>(0);
  const [history, setHistory] = useState<FlipHistoryItem[]>(INITIAL_HISTORY);
  const [receipt, setReceipt] = useState<WagerReceipt | null>(null);
  const [proofStatus, setProofStatus] = useState<StageProofStatus>('idle');
  const [proofLabel, setProofLabel] = useState<string>(game.fheSummary);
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

  const handleFlip = async () => {
    if (flipping) return;
    if (networkMode === 'sepolia' && !walletConnected) {
      openConnectModal('Create a gas-free wallet or connect MetaMask to flip on Sepolia.');
      return;
    }
    const cleanWager = Math.round(wager * 100) / 100;
    const balanceOk = (isLiveSepolia && !balanceDecrypted) || cleanWager <= balance;
    if (cleanWager < game.minBet || cleanWager > game.maxBet || !balanceOk) return;

    const callSide = selectedSide;
    setLiveError(null);

    if (isLiveSepolia) {
      clearTimers();
      setFlipping(true);
      setProofStatus('encrypted');
      setProofLabel('Preparing encrypted Sepolia flip...');
      playSfx('deal');

      try {
        const res = await playLiveCoinflip(casino, cleanWager, callSide === 'heads', (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
          if (msg.toLowerCase().includes('kms') || msg.toLowerCase().includes('verif')) {
            setProofStatus('decrypting');
          }
        });
        if (!mountedRef.current) return;

        const result: CoinSide = res.isHeads ? 'heads' : 'tails';
        const won = result === callSide;
        const payout = won ? Math.round(cleanWager * PAYOUT_MULT * 100) / 100 : 0;

        const newReceipt = placeWager(
          'coinflip',
          cleanWager,
          'ebool',
          `Sealed ebool Toss (Pick: ${callSide.toUpperCase()})`,
          { handle: res.handle, txHash: res.txHash, skipBalanceCheck: true },
        );
        if (newReceipt) setReceipt(newReceipt);

        setDisplayFace(result);
        setFlipTrigger((prev) => prev + 1);
        setProofStatus('decrypting');
        setProofLabel('Landing KMS-verified medallion...');
        playSfx('cipher');

        const tLand = window.setTimeout(() => {
          if (!mountedRef.current) return;
          setFlipping(false);
          setLastOutcome({ result, won, payout });
          setHistory((prev) =>
            [{ id: `flip-${res.roundId.toString()}-${Date.now()}`, side: result, won }, ...prev].slice(0, 12),
          );
          setStreak((prev) => {
            const next = won ? prev + 1 : 0;
            setBestStreak((best) => Math.max(best, next));
            return next;
          });
          setProofStatus('verified');
          setProofLabel(
            `Sepolia KMS verified · Round #${res.roundId.toString()} · ${result.toUpperCase()} (${won ? `${PAYOUT_MULT.toFixed(2)}x` : '0.00x'})`,
          );
          settleWager(
            'coinflip',
            cleanWager,
            payout,
            won ? 'win' : 'loss',
            {
              handle: res.handle,
              roundId: newReceipt?.roundId,
              fheType: 'ebool',
              secretLabel: `Encrypted ebool (${callSide.toUpperCase()} Pick)`,
              decryptedValue: `ebool=${res.isHeads ? 'true (HEADS)' : 'false (TAILS)'} | ${won ? `WIN +${payout.toFixed(2)} cUSDT` : 'LOSS 0.00x'}`,
              txHash: res.revealTxHash,
              proofSignature: res.proofSignature,
            },
            { txHash: res.revealTxHash },
          );
        }, 900);
        timersRef.current = [tLand];
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Live Sepolia flip failed.';
        setFlipping(false);
        setProofStatus('idle');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const newReceipt = placeWager(
      'coinflip',
      cleanWager,
      'ebool',
      `Sealed ebool Toss (Pick: ${callSide.toUpperCase()})`,
    );
    if (!newReceipt) return;

    clearTimers();
    const result: CoinSide = Math.random() < 0.5 ? 'heads' : 'tails';
    const won = result === callSide;
    const payout = won ? Math.round(cleanWager * PAYOUT_MULT * 100) / 100 : 0;

    setReceipt(newReceipt);
    setFlipping(true);
    setDisplayFace(result);
    setFlipTrigger((prev) => prev + 1);
    setProofStatus('encrypted');
    setProofLabel('Single ebool flip sealed inside FHEVM...');
    playSfx('deal');

    const tDecrypt = window.setTimeout(() => {
      setProofStatus('decrypting');
      setProofLabel('Verifying KMS threshold proof...');
      playSfx('cipher');
    }, 660);

    const tLand = window.setTimeout(() => {
      setFlipping(false);
      setLastOutcome({ result, won, payout });
      setHistory((prev) =>
        [{ id: `flip-${Date.now()}`, side: result, won }, ...prev].slice(0, 12),
      );
      setStreak((prev) => {
        const next = won ? prev + 1 : 0;
        setBestStreak((best) => Math.max(best, next));
        return next;
      });
      setProofStatus('verified');
      setProofLabel(
        `KMS verified · Landed ${result.toUpperCase()} (${won ? `${PAYOUT_MULT.toFixed(2)}x` : '0.00x'})`,
      );
      settleWager('coinflip', cleanWager, payout, won ? 'win' : 'loss', {
        handle: newReceipt.handle,
        fheType: 'ebool',
        secretLabel: `Encrypted ebool (${callSide.toUpperCase()} Pick)`,
        decryptedValue: `ebool=${result === 'heads' ? 'true (HEADS)' : 'false (TAILS)'} | ${won ? `WIN +${payout.toFixed(2)} cUSDT` : 'LOSS 0.00x'}`,
      });
    }, 970);

    timersRef.current = [tDecrypt, tLand];
  };

  const needsConnect = networkMode === 'sepolia' && !walletConnected;
  const sealedLiveBalance = isLiveSepolia && !balanceDecrypted;
  const canBet =
    !flipping &&
    wager >= game.minBet &&
    wager <= game.maxBet &&
    (needsConnect || sealedLiveBalance || wager <= balance);
  const maxAllowed = Math.min(balance, game.maxBet);
  const potentialPayout = Math.round(wager * PAYOUT_MULT * 100) / 100;

  return (
    <GameStageFrame
      gameId="coinflip"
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
            disabled={flipping}
          />

          {/* Quick Chips + Max */}
          <div className="grid grid-cols-5 gap-1.5">
            {QUICK_BETS.map((amt) => (
              <button
                key={amt}
                type="button"
                disabled={flipping || (!sealedLiveBalance && !needsConnect && amt > balance)}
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
              disabled={flipping || balance < game.minBet}
              onClick={() => {
                setWager(Math.floor(maxAllowed * 100) / 100);
                playSfx('click');
              }}
              className="h-8 sm:h-7 rounded-lg bg-[#181C24] border border-white/[0.1] hover:border-white/[0.2] font-mono text-[12px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-40"
            >
              Max
            </button>
          </div>

          {/* Heads vs Tails Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-semibold text-[#F4F5F7]">Call Side</span>
              <span className="font-mono-num text-[12px] text-[#E6B23C]">
                {PAYOUT_MULT.toFixed(2)}x Payout
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={flipping}
                onClick={() => {
                  setSelectedSide('heads');
                  setDisplayFace('heads');
                  playSfx('toggle');
                }}
                className={[
                  'flex h-11 items-center justify-center gap-2 rounded-lg border text-[14px] font-semibold transition-colors cursor-pointer disabled:opacity-45',
                  selectedSide === 'heads'
                    ? 'bg-[#181C24] border-[#E6B23C]/70 text-[#F4F5F7]'
                    : 'bg-[#12151B] border-white/[0.08] text-[#8E95A5] hover:border-white/[0.16] hover:text-[#F4F5F7]',
                ].join(' ')}
              >
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#E6B23C] font-display text-[12px] font-bold text-[#0B0C0E]">
                  Z
                </span>
                <span>Heads</span>
              </button>

              <button
                type="button"
                disabled={flipping}
                onClick={() => {
                  setSelectedSide('tails');
                  setDisplayFace('tails');
                  playSfx('toggle');
                }}
                className={[
                  'flex h-11 items-center justify-center gap-2 rounded-lg border text-[14px] font-semibold transition-colors cursor-pointer disabled:opacity-45',
                  selectedSide === 'tails'
                    ? 'bg-[#181C24] border-[#E6B23C]/70 text-[#F4F5F7]'
                    : 'bg-[#12151B] border-white/[0.08] text-[#8E95A5] hover:border-white/[0.16] hover:text-[#F4F5F7]',
                ].join(' ')}
              >
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#12151B] border border-white/[0.2] font-mono text-[11px] font-bold text-[#F4F5F7]">
                  T
                </span>
                <span>Tails</span>
              </button>
            </div>
          </div>

          {/* Primary CTA */}
          <button
            type="button"
            disabled={!canBet}
            onClick={handleFlip}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 px-4 text-[15px] font-semibold text-[#0B0C0E] transition-colors cursor-pointer active:scale-[0.985]"
          >
            <span>
              {flipping
                ? isLiveSepolia
                  ? 'Settling on Sepolia...'
                  : 'Flipping Sealed Medallion...'
                : needsConnect
                  ? 'Connect Wallet to Flip'
                  : `Flip for ${selectedSide === 'heads' ? 'Heads' : 'Tails'}`}
            </span>
          </button>

          {liveError ? (
            <div className="rounded-lg bg-[#2A141A] border border-[#F2485B]/35 px-3 py-2 text-[12px] leading-snug text-[#FCA5A5] break-words [overflow-wrap:anywhere]">
              {liveError}
            </div>
          ) : null}

          {!needsConnect && !sealedLiveBalance && balance < game.minBet && !flipping ? (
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
              <span className="text-[#8E95A5]">Payout Multiplier</span>
              <span className="font-mono-num font-semibold text-[#E6B23C]">
                {PAYOUT_MULT.toFixed(2)}x
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Win Return</span>
              <span className="font-mono-num font-semibold text-[#34D399]">
                {potentialPayout.toFixed(2)} cUSDT
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Win Streak / Best</span>
              <span className="font-mono-num text-[#F4F5F7]">
                {streak} / {bestStreak}
              </span>
            </div>
          </div>
        </div>
      }
      stage={
        <div className="relative flex min-h-0 flex-1 flex-col items-center justify-between gap-2 sm:gap-3 px-2 py-2 sm:px-6 sm:py-5 overflow-hidden">
          {/* Top Streak & History Strip */}
          <div className="flex w-full max-w-[600px] min-w-0 shrink-0 items-center justify-between gap-2 rounded-lg bg-[#12151B] border border-white/[0.08] px-2.5 py-1.5 sm:px-3.5 sm:py-2">
            <div className="flex items-center gap-2 shrink-0">
              <span
                className={[
                  'inline-flex items-center gap-1 rounded-md bg-[#161920] border border-white/[0.06] px-2 py-0.5 font-mono-num text-[11px] sm:text-[12px] font-semibold',
                  streak >= 2 ? 'text-[#E6B23C]' : 'text-[#8E95A5]',
                ].join(' ')}
              >
                <Flame strokeWidth={2} className="h-3 w-3" />
                <span>Streak {streak}</span>
              </span>
            </div>

            <div className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <div className="flex w-max min-w-full items-center justify-end gap-1.5">
                {history.map((item) => (
                  <span
                    key={item.id}
                    title={item.side === 'heads' ? 'Heads (Z)' : 'Tails'}
                    className={[
                      'flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#161920] border border-white/[0.06] font-display text-[11px] font-bold',
                      item.side === 'heads' ? 'text-[#E6B23C]' : 'text-[#F4F5F7]',
                    ].join(' ')}
                  >
                    {item.side === 'heads' ? 'Z' : 'T'}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Center Real-Time Three.js PBR Sovereign Z-Coin Stage */}
          <div className="flex min-h-0 flex-1 w-full flex-col items-center justify-center gap-2 sm:gap-4">
            <div className="relative flex min-h-[130px] sm:min-h-[190px] max-h-[300px] w-full max-w-[380px] flex-1 items-center justify-center">
              <ThreeCoinStage
                face={displayFace}
                flipTrigger={flipTrigger}
                flipping={flipping}
                outcome={lastOutcome ? (lastOutcome.won ? 'win' : 'loss') : null}
                onCoinClick={canBet ? handleFlip : undefined}
                className="relative z-10 h-full w-full"
              />
            </div>

            {/* Outcome Readout */}
            <div className="flex w-full max-w-full flex-col items-center gap-1.5 text-center">
              {flipping ? (
                <StageResultPlaque
                  tone="gold"
                  eyebrow="Sealed"
                  headline={isLiveSepolia ? proofLabel : 'Decrypting ebool ciphertext...'}
                  value={<Lock strokeWidth={2} className="h-3.5 w-3.5 text-[#E6B23C]" />}
                />
              ) : lastOutcome ? (
                <StageResultPlaque
                  tone={lastOutcome.won ? 'win' : 'loss'}
                  eyebrow={`${lastOutcome.result.toUpperCase()} · ${lastOutcome.won ? 'Win' : 'Loss'}`}
                  headline={
                    lastOutcome.won
                      ? `${lastOutcome.result === 'heads' ? 'Sovereign Z' : 'Cipher Seal'} landed`
                      : 'House takes the toss'
                  }
                  value={
                    lastOutcome.won
                      ? `+${lastOutcome.payout.toFixed(2)} cUSDT (${PAYOUT_MULT.toFixed(2)}×)`
                      : '0.00×'
                  }
                />
              ) : (
                <div className="font-mono text-[11px] sm:text-[13px] text-[#8E95A5]">
                  Pure 50/50 encrypted toss · {PAYOUT_MULT.toFixed(2)}× instant KMS payout
                </div>
              )}
            </div>
          </div>

          {/* Bottom Machined Medallion Side Selector */}
          <StageCoinSideSelector
            selected={selectedSide}
            disabled={flipping}
            multiplierLabel={`${PAYOUT_MULT.toFixed(2)}×`}
            onSelect={(side) => {
              setSelectedSide(side);
              setDisplayFace(side);
              playSfx('toggle');
            }}
          />
        </div>
      }
    />
  );
}

export default CoinflipGame;
