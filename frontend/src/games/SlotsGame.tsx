import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Zap } from 'lucide-react';
import {
  GameStageFrame,
  StageResultPlaque,
  WagerAmountField,
  type StageProofStatus,
} from '@/components/shell';
import { ThreeSlotsStage, type SlotSymbolId } from '@/components/three/ThreeSlotsStage';
import { playLiveSlots } from '@/lib/fhe';
import { useCasino, type WagerOutcome } from '@/store/casinoStore';

// On-chain ConfidentialSlots.sol: 0=Cherry, 1=Lemon, 2=Bell, 3=Diamond, 4=Spade, 5=Gold Bar, 6=Crown, 7=Cipher-7
// UI SYMBOLS order:               0=cipher7, 1=diamond, 2=crown, 3=bar, 4=bell, 5=spade, 6=lemon, 7=cherry
const CONTRACT_TO_UI_SYMBOL: readonly number[] = [7, 6, 4, 1, 5, 3, 2, 0];

interface SlotSymbolDef {
  id: SlotSymbolId;
  name: string;
  payout3: number;
  weight: number;
  accent: string;
}

const SYMBOLS: readonly SlotSymbolDef[] = [
  { id: 'cipher7', name: 'Cipher-7', payout3: 50, weight: 4, accent: '#E6B23C' },
  { id: 'diamond', name: 'Diamond', payout3: 10, weight: 6, accent: '#5FB596' },
  { id: 'crown', name: 'Crown', payout3: 20, weight: 8, accent: '#E6B23C' },
  { id: 'bar', name: 'Gold Bar', payout3: 20, weight: 10, accent: '#D8B467' },
  { id: 'bell', name: 'Bell', payout3: 10, weight: 12, accent: '#E5B24C' },
  { id: 'spade', name: 'Spade', payout3: 10, weight: 15, accent: '#C6CEDE' },
  { id: 'lemon', name: 'Lemon', payout3: 6, weight: 18, accent: '#E8C547' },
  { id: 'cherry', name: 'Cherry', payout3: 6, weight: 22, accent: '#F2485B' },
] as const;

const TOTAL_WEIGHT = SYMBOLS.reduce((acc, s) => acc + s.weight, 0);

function pickWeightedSymbolIndex(): number {
  let roll = Math.random() * TOTAL_WEIGHT;
  for (let i = 0; i < SYMBOLS.length; i += 1) {
    roll -= SYMBOLS[i].weight;
    if (roll <= 0) return i;
  }
  return SYMBOLS.length - 1;
}

function evaluateSpin(indices: [number, number, number]): {
  multiplier: number;
  label: string;
  matchedSymbol: SlotSymbolId | null;
  winningReels: [boolean, boolean, boolean];
} {
  const [a, b, c] = indices;
  if (a === b && b === c) {
    const sym = SYMBOLS[a];
    return {
      multiplier: sym.payout3,
      label: `Triple ${sym.name} (${sym.payout3}x)`,
      matchedSymbol: sym.id,
      winningReels: [true, true, true],
    };
  }

  const ids: [SlotSymbolId, SlotSymbolId, SlotSymbolId] = [
    SYMBOLS[a].id,
    SYMBOLS[b].id,
    SYMBOLS[c].id,
  ];
  const countOf = (id: SlotSymbolId) => ids.filter((x) => x === id).length;
  const maskOf = (id: SlotSymbolId): [boolean, boolean, boolean] => [
    ids[0] === id,
    ids[1] === id,
    ids[2] === id,
  ];

  if (countOf('cipher7') === 2) {
    return {
      multiplier: 4,
      label: 'Double Cipher-7 (4x)',
      matchedSymbol: 'cipher7',
      winningReels: maskOf('cipher7'),
    };
  }
  if (countOf('diamond') === 2) {
    return {
      multiplier: 2,
      label: 'Double Diamond (2x)',
      matchedSymbol: 'diamond',
      winningReels: maskOf('diamond'),
    };
  }
  if (countOf('crown') === 2) {
    return {
      multiplier: 2,
      label: 'Double Crown (2x)',
      matchedSymbol: 'crown',
      winningReels: maskOf('crown'),
    };
  }
  if (countOf('cherry') === 2) {
    return {
      multiplier: 1.5,
      label: 'Double Cherry (1.5x)',
      matchedSymbol: 'cherry',
      winningReels: maskOf('cherry'),
    };
  }
  return {
    multiplier: 0,
    label: 'No Line Match',
    matchedSymbol: null,
    winningReels: [false, false, false],
  };
}

function SlotSymbolVector({
  id,
  size = 44,
}: {
  id: SlotSymbolId;
  size?: number;
}) {
  const gradId = useId();
  switch (id) {
    case 'cipher7':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id={gradId} x1="8" y1="6" x2="40" y2="42" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFE18D" />
              <stop offset="55%" stopColor="#E6B23C" />
              <stop offset="100%" stopColor="#C48B22" />
            </linearGradient>
          </defs>
          <rect
            x="4"
            y="4"
            width="40"
            height="40"
            rx="10"
            fill="#141821"
            stroke="#E6B23C"
            strokeOpacity="0.55"
            strokeWidth="1.5"
          />
          <path
            d="M14 14H34L22.5 36H16.8L27.6 18.6H14V14Z"
            fill={`url(#${gradId})`}
          />
          <circle cx="34" cy="33" r="3" fill="#8E95A5" />
        </svg>
      );
    case 'diamond':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <polygon
            points="14,11 34,11 42,21 24,40 6,21"
            fill="#16352C"
            stroke="#5FB596"
            strokeWidth="2"
          />
          <polygon points="14,11 34,11 24,21" fill="#5FB596" fillOpacity="0.45" />
          <polygon points="24,21 42,21 24,40" fill="#5FB596" fillOpacity="0.22" />
          <polygon points="6,21 24,21 24,40" fill="#5FB596" fillOpacity="0.34" />
        </svg>
      );
    case 'crown':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <path
            d="M8 33L11 16L19 23L24 12L29 23L37 16L40 33H8Z"
            fill="#E6B23C"
            fillOpacity="0.9"
            stroke="#FFE599"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <rect x="9" y="34" width="30" height="4.5" rx="2" fill="#C48B22" />
          <circle cx="24" cy="11" r="2.2" fill="#FFF3CC" />
        </svg>
      );
    case 'bar':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <rect
            x="6"
            y="14"
            width="36"
            height="20"
            rx="4"
            fill="#2B2314"
            stroke="#E6B23C"
            strokeWidth="2"
          />
          <rect x="10" y="18" width="28" height="12" rx="2" fill="#E6B23C" fillOpacity="0.18" />
          <text
            x="24"
            y="28"
            textAnchor="middle"
            fill="#E6B23C"
            fontSize="11"
            fontWeight="700"
            fontFamily="IBM Plex Mono, monospace"
          >
            BAR
          </text>
        </svg>
      );
    case 'bell':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <path
            d="M24 10C17.2 10 13 15 13 22V28L9.5 33H38.5L35 28V22C35 15 30.8 10 24 10Z"
            fill="#E3AC3E"
            stroke="#FFE39C"
            strokeWidth="1.4"
          />
          <circle cx="24" cy="36.5" r="3.2" fill="#E6B23C" />
        </svg>
      );
    case 'spade':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <path
            d="M24 8C24 8 10 20 10 27.5C10 32 13.4 35 17.5 35C20 35 21.8 33.8 22.8 32.3C22.4 35.4 21.1 38 18.6 40H29.4C26.9 38 25.6 35.4 25.2 32.3C26.2 33.8 28 35 30.5 35C34.6 35 38 32 38 27.5C38 20 24 8 24 8Z"
            fill="#1D2230"
            stroke="#D6DCE8"
            strokeWidth="1.8"
          />
        </svg>
      );
    case 'lemon':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <path
            d="M27 14C31 10.5 35.5 10.5 38 13C35 16.5 31 17 27 14Z"
            fill="#4E7D58"
            stroke="#9BC2A2"
            strokeWidth="1.2"
          />
          <path
            d="M11 29C12.5 20.5 21 16 29 17.5C35.5 18.8 39 23.5 37 29.5C34.5 36.5 25.5 39.5 18.5 37.5C13 36 10 33 11 29Z"
            fill="#E8C547"
            stroke="#FFF2BA"
            strokeWidth="1.5"
          />
          <ellipse
            cx="21"
            cy="24"
            rx="4.2"
            ry="2"
            transform="rotate(-18 21 24)"
            fill="#FFFFFF"
            fillOpacity="0.45"
          />
        </svg>
      );
    case 'cherry':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <path
            d="M17 28C18 19 22 14 27 11C28 16 30 22 32 27"
            stroke="#6E9C72"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="16.5" cy="31" r="7.5" fill="#E12D48" stroke="#FF8599" strokeWidth="1.3" />
          <circle cx="31.5" cy="31.5" r="7.5" fill="#C41E3A" stroke="#FF8599" strokeWidth="1.3" />
          <circle cx="14.5" cy="28.5" r="2" fill="#FFFFFF" fillOpacity="0.55" />
          <circle cx="29.5" cy="29" r="2" fill="#FFFFFF" fillOpacity="0.55" />
        </svg>
      );
  }
}

function evaluateOnChainSpin(
  targets: [number, number, number],
  multiplier: number,
): {
  multiplier: number;
  label: string;
  matchedSymbol: SlotSymbolId | null;
  winningReels: [boolean, boolean, boolean];
} {
  const [a, b, c] = targets;
  if (a === b && b === c) {
    const sym = SYMBOLS[a];
    return {
      multiplier,
      label: `Triple ${sym.name} (${multiplier.toFixed(2)}x)`,
      matchedSymbol: sym.id,
      winningReels: [true, true, true],
    };
  }
  if (multiplier > 0) {
    if (a === b) {
      return {
        multiplier,
        label: `Pair of ${SYMBOLS[a].name} (${multiplier.toFixed(2)}x)`,
        matchedSymbol: SYMBOLS[a].id,
        winningReels: [true, true, false],
      };
    }
    if (b === c) {
      return {
        multiplier,
        label: `Pair of ${SYMBOLS[b].name} (${multiplier.toFixed(2)}x)`,
        matchedSymbol: SYMBOLS[b].id,
        winningReels: [false, true, true],
      };
    }
    if (a === c) {
      return {
        multiplier,
        label: `Pair of ${SYMBOLS[a].name} (${multiplier.toFixed(2)}x)`,
        matchedSymbol: SYMBOLS[a].id,
        winningReels: [true, false, true],
      };
    }
  }
  return {
    multiplier: 0,
    label: 'No Line Match',
    matchedSymbol: null,
    winningReels: [false, false, false],
  };
}

export function SlotsGame() {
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

  const [wager, setWager] = useState<number>(10);
  const [turbo, setTurbo] = useState<boolean>(false);
  const [spinning, setSpinning] = useState<boolean>(false);
  const [reelTargets, setReelTargets] = useState<[number, number, number]>([0, 2, 0]);
  const [spinTrigger, setSpinTrigger] = useState<number>(0);
  const [winningReels, setWinningReels] = useState<[boolean, boolean, boolean]>([
    false,
    false,
    false,
  ]);
  const [matchedSymbol, setMatchedSymbol] = useState<SlotSymbolId | null>(null);
  const [lastOutcome, setLastOutcome] = useState<{
    label: string;
    payout: number;
    multiplier: number;
    won: boolean;
  } | null>(null);
  const [spinsCount, setSpinsCount] = useState<number>(0);

  const [activeHandle, setActiveHandle] = useState<string | null>(null);
  const [proofStatus, setProofStatus] = useState<StageProofStatus>('idle');
  const [proofLabel, setProofLabel] = useState<string>(
    'Three weighted reel stops sealed inside euint8[3]',
  );
  const [liveError, setLiveError] = useState<string | null>(null);

  const mountedRef = useRef<boolean>(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const pendingSpinRef = useRef<{
    targets: [number, number, number];
    wager: number;
    handle: string;
    roundId?: string;
    multiplierOverride?: number;
    revealTxHash?: string;
    proofSignature?: string;
    onChainRoundId?: string;
  } | null>(null);

  const handleReelLock = useCallback(
    (reelIndex: 0 | 1 | 2) => {
      playSfx('slotStop');
      if (reelIndex === 1) {
        setProofStatus('decrypting');
        setProofLabel('Verifying KMS threshold proof for 3-reel draw...');
      }
    },
    [playSfx],
  );

  const handleSpinComplete = useCallback(() => {
    const pending = pendingSpinRef.current;
    pendingSpinRef.current = null;
    if (!pending) {
      setSpinning(false);
      return;
    }

    const {
      targets,
      wager: lockedWager,
      handle,
      roundId,
      multiplierOverride,
      revealTxHash,
      proofSignature,
      onChainRoundId,
    } = pending;
    const evalRes =
      multiplierOverride !== undefined
        ? evaluateOnChainSpin(targets, multiplierOverride)
        : evaluateSpin(targets);
    const payout = Math.round(lockedWager * evalRes.multiplier * 100) / 100;
    const outcome: WagerOutcome = payout > 0 ? 'win' : 'loss';

    setSpinning(false);
    setMatchedSymbol(evalRes.matchedSymbol);
    setWinningReels(evalRes.winningReels);
    setSpinsCount((c) => c + 1);
    setLastOutcome({
      label: evalRes.label,
      payout,
      multiplier: evalRes.multiplier,
      won: payout > 0,
    });
    setProofStatus('verified');
    setProofLabel(
      `${onChainRoundId ? `Sepolia #${onChainRoundId} · ` : ''}Reels [${SYMBOLS[targets[0]].name} · ${SYMBOLS[targets[1]].name} · ${SYMBOLS[targets[2]].name}] verified`,
    );

    settleWager(
      'slots',
      lockedWager,
      payout,
      outcome,
      {
        handle,
        roundId,
        fheType: 'euint8[3]',
        secretLabel: 'Slot Reel Stops',
        decryptedValue: `[${SYMBOLS[targets[0]].name}, ${SYMBOLS[targets[1]].name}, ${SYMBOLS[targets[2]].name}] (${evalRes.multiplier}x)`,
        txHash: revealTxHash,
        proofSignature,
      },
      revealTxHash ? { txHash: revealTxHash } : undefined,
    );
  }, [settleWager]);

  const handleSpin = useCallback(async () => {
    if (spinning) return;
    if (networkMode === 'sepolia' && !walletConnected) {
      openConnectModal('Create a gas-free wallet or connect MetaMask to spin on Sepolia.');
      return;
    }
    const cleanWager = Math.round(wager * 100) / 100;
    const balanceOk = (isLiveSepolia && !balanceDecrypted) || cleanWager <= balance;
    if (cleanWager < 1 || cleanWager > 500 || !balanceOk) return;
    setLiveError(null);

    if (isLiveSepolia) {
      setSpinning(true);
      setMatchedSymbol(null);
      setWinningReels([false, false, false]);
      setLastOutcome(null);
      setProofStatus('encrypted');
      setProofLabel('Sealing 3-reel FHEVM spin on Sepolia...');
      playSfx('cipher');
      try {
        const res = await playLiveSlots(casino, cleanWager, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
          if (msg.toLowerCase().includes('kms') || msg.toLowerCase().includes('verif')) {
            setProofStatus('decrypting');
          }
        });
        if (!mountedRef.current) return;
        const targets: [number, number, number] = [
          CONTRACT_TO_UI_SYMBOL[res.reels[0]] ?? 7,
          CONTRACT_TO_UI_SYMBOL[res.reels[1]] ?? 7,
          CONTRACT_TO_UI_SYMBOL[res.reels[2]] ?? 7,
        ];
        const receipt = placeWager('slots', cleanWager, 'euint8[3]', 'Triple-Reel Weighted Stops', {
          handle: res.handle,
          txHash: res.txHash,
          skipBalanceCheck: true,
        });
        if (!receipt) {
          setSpinning(false);
          return;
        }
        pendingSpinRef.current = {
          targets,
          wager: receipt.wager,
          handle: res.handle,
          roundId: receipt.roundId,
          multiplierOverride: res.multiplier,
          revealTxHash: res.revealTxHash,
          proofSignature: res.proofSignature,
          onChainRoundId: res.roundId.toString(),
        };
        setActiveHandle(res.handle);
        setReelTargets(targets);
        setSpinTrigger((prev) => prev + 1);
        setProofStatus('decrypting');
        setProofLabel(`Locking KMS-verified reels (#${res.roundId.toString()})...`);
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Live Sepolia slots spin failed.';
        setSpinning(false);
        setProofStatus('idle');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const receipt = placeWager('slots', cleanWager, 'euint8[3]', 'Triple-Reel Weighted Stops');
    if (!receipt) return;

    const targets: [number, number, number] = [
      pickWeightedSymbolIndex(),
      pickWeightedSymbolIndex(),
      pickWeightedSymbolIndex(),
    ];

    pendingSpinRef.current = {
      targets,
      wager: receipt.wager,
      handle: receipt.handle,
      roundId: receipt.roundId,
    };

    setReelTargets(targets);
    setSpinTrigger((prev) => prev + 1);
    setSpinning(true);
    setMatchedSymbol(null);
    setWinningReels([false, false, false]);
    setLastOutcome(null);
    setActiveHandle(receipt.handle);
    setProofStatus('encrypted');
    setProofLabel('Drums spinning · FHEVM weighted stops sealed');
    playSfx('cipher');
  }, [
    balance,
    balanceDecrypted,
    casino,
    isLiveSepolia,
    networkMode,
    openConnectModal,
    placeWager,
    playSfx,
    spinning,
    wager,
    walletConnected,
  ]);

  const needsConnect = networkMode === 'sepolia' && !walletConnected;
  const sealedLiveBalance = isLiveSepolia && !balanceDecrypted;

  return (
    <GameStageFrame
      gameId="slots"
      activeHandle={activeHandle}
      proofStatus={proofStatus}
      proofLabel={proofLabel}
      stageHeaderRight={
        <div className="hidden sm:flex items-center gap-2 rounded-md border border-white/[0.06] bg-[#161920] px-2.5 py-1 font-mono text-[12px] text-[#8E95A5]">
          <span>SPINS</span>
          <span className="font-mono-num font-bold text-[#F4F5F7]">{spinsCount}</span>
        </div>
      }
      controls={
        <div className="flex h-full flex-col justify-between gap-4">
          <div className="space-y-4">
            <WagerAmountField
              value={wager}
              onChange={setWager}
              min={1}
              max={500}
              disabled={spinning}
              label="Spin Wager"
            />

            <div className="grid grid-cols-4 gap-1.5">
              {[5, 10, 25, 50].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  disabled={spinning || (!sealedLiveBalance && !needsConnect && amt > balance)}
                  onClick={() => {
                    setWager(amt);
                    playSfx('click');
                  }}
                  className={[
                    'h-9 sm:h-8 rounded-lg border font-mono-num text-[12px] font-semibold transition-colors cursor-pointer disabled:opacity-35',
                    wager === amt
                      ? 'border-[#E6B23C]/70 bg-[#181C24] text-[#F4F5F7]'
                      : 'border-white/[0.08] bg-[#12151B] text-[#8E95A5] hover:border-white/[0.16]',
                  ].join(' ')}
                >
                  {amt}
                </button>
              ))}
            </div>

            {/* Turbo Mechanical Speed Toggle */}
            <button
              type="button"
              disabled={spinning}
              onClick={() => {
                setTurbo((prev) => !prev);
                playSfx('toggle');
              }}
              className={[
                'flex h-10 w-full items-center justify-between rounded-lg border px-3.5 text-[13px] font-semibold transition-colors cursor-pointer',
                turbo
                  ? 'border-[#E6B23C]/70 bg-[#181C24] text-[#F4F5F7]'
                  : 'border-white/[0.08] bg-[#12151B] text-[#8E95A5] hover:border-white/[0.16]',
              ].join(' ')}
            >
              <span className="inline-flex items-center gap-2">
                <Zap className="h-3.5 w-3.5" />
                Turbo Drum Speed
              </span>
              <span className="font-mono text-[11px] uppercase">{turbo ? 'ON' : 'STD'}</span>
            </button>

            <button
              type="button"
              disabled={
                spinning ||
                wager < 1 ||
                wager > 500 ||
                (!needsConnect && !sealedLiveBalance && wager > balance)
              }
              onClick={handleSpin}
              className="flex h-12 w-full items-center justify-center rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 text-[15px] font-semibold text-[#0B0C0E] transition-colors active:scale-[0.985] cursor-pointer"
            >
              {spinning
                ? isLiveSepolia
                  ? 'Settling on Sepolia...'
                  : 'Reels Spinning...'
                : needsConnect
                  ? 'Connect Wallet to Spin'
                  : 'Spin Vault Drums'}
            </button>

            {liveError ? (
              <div className="rounded-lg bg-[#2A141A] border border-[#F2485B]/35 px-3 py-2 text-[12px] leading-snug text-[#FCA5A5] break-words [overflow-wrap:anywhere]">
                {liveError}
              </div>
            ) : null}
          </div>

          {/* Secondary 2-of-a-Kind Paytable Note */}
          <div className="rounded-lg border border-white/[0.06] bg-[#12151B] p-3.5 space-y-2 text-[13px]">
            <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#5C6372]">
              {isLiveSepolia ? 'Sepolia Contract Pairs' : 'Pair Bonus Hits'}
            </div>
            {isLiveSepolia ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[#8E95A5]">Any Exact Pair (2 matching)</span>
                  <span className="font-mono-num font-semibold text-[#E6B23C]">2.15x</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#8E95A5]">Uniform 8-Symbol Draw</span>
                  <span className="font-mono-num font-semibold text-[#F4F5F7]">96.33% RTP</span>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[#8E95A5]">Any 2x Cipher-7</span>
                  <span className="font-mono-num font-semibold text-[#E6B23C]">4.0x</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#8E95A5]">Any 2x Diamond / Crown</span>
                  <span className="font-mono-num font-semibold text-[#F4F5F7]">2.0x</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#8E95A5]">Any 2x Cherry</span>
                  <span className="font-mono-num font-semibold text-[#F4F5F7]">1.5x</span>
                </div>
              </>
            )}
          </div>
        </div>
      }
      stage={
        <div className="flex h-full w-full flex-col items-center justify-between gap-1.5 sm:gap-2.5 overflow-hidden px-2 py-2 sm:px-5 sm:pt-3.5 sm:pb-3.5">
          {/* Top Outcome Ribbon */}
          <div className="flex min-h-[34px] sm:h-[42px] w-full min-w-0 shrink-0 items-center justify-center px-1 sm:px-24 lg:px-0">
            {lastOutcome ? (
              <StageResultPlaque
                tone={lastOutcome.won ? 'gold' : 'loss'}
                eyebrow={lastOutcome.won ? 'Payline' : 'No Match'}
                headline={lastOutcome.label}
                value={
                  lastOutcome.won
                    ? `+${formatCUSDT(lastOutcome.payout)} cUSDT`
                    : '0.00×'
                }
              />
            ) : (
              <span className="max-w-full truncate text-center font-display text-[10.5px] sm:text-[13px] font-semibold uppercase tracking-[0.12em] sm:tracking-[0.22em] text-[#5C6372]">
                Cipher Vault III · Mechanical Brass Drum
              </span>
            )}
          </div>

          {/* Center Real-Time PBR 3D Brushed-Brass & Titanium 3-Reel Mechanical Drum */}
          <div className="relative flex min-h-0 flex-1 w-full max-w-[780px] items-center justify-center">
            <ThreeSlotsStage
              targets={reelTargets}
              spinTrigger={spinTrigger}
              turbo={turbo}
              spinning={spinning}
              winningReels={winningReels}
              onReelLock={handleReelLock}
              onSpinComplete={handleSpinComplete}
              className="h-full w-full"
            />
          </div>

          {/* Bottom paytable (8 symbols up to 50x) */}
          <div className="w-full max-w-[740px] shrink-0">
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-1 sm:gap-1.5">
              {SYMBOLS.map((sym) => {
                const glowing = matchedSymbol === sym.id && Boolean(lastOutcome?.won);
                return (
                  <div
                    key={sym.id}
                    className={[
                      'flex min-w-0 flex-col items-center justify-center rounded-lg border px-1 py-1 sm:px-1.5 sm:py-2 transition-colors',
                      glowing
                        ? 'border-[#E6B23C]/70 bg-[#181C24]'
                        : 'border-white/[0.06] bg-[#12151B]',
                    ].join(' ')}
                  >
                    <SlotSymbolVector id={sym.id} size={24} />
                    <span className="hidden min-[380px]:block mt-0.5 sm:mt-1 max-w-full truncate font-sans text-[10px] sm:text-[11px] font-semibold text-[#8E95A5]">
                      {sym.name}
                    </span>
                    <span
                      className={[
                        'mt-0.5 min-[380px]:mt-0 font-mono-num text-[11px] sm:text-[12px] font-bold',
                        glowing
                          ? 'text-[#E6B23C]'
                          : 'text-[#F4F5F7]',
                      ].join(' ')}
                    >
                      {sym.payout3}x
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      }
    />
  );
}

export default SlotsGame;
