import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crown, Lock } from 'lucide-react';
import {
  GameStageFrame,
  StageResultPlaque,
  WagerAmountField,
  type StageProofStatus,
} from '@/components/shell';
import {
  ThreeCardTableStage,
  type TableCardItem,
  type TableCardRow,
} from '@/components/three/ThreeCardTableStage';
import { decodeCardAceLow, playLiveBaccarat } from '@/lib/fhe';
import { useCasino, type WagerOutcome, type WagerReceipt } from '@/store/casinoStore';
import {
  createDeck,
  formatCardShort,
  shuffleDeck,
  type PlayingCard,
} from './StudioCard';

type BaccaratSide = 'player' | 'banker' | 'tie';
type BaccaratWinner = 'player' | 'banker' | 'tie';
type BaccaratPhase = 'idle' | 'dealing' | 'settled';

interface BeadEntry {
  id: string;
  winner: BaccaratWinner;
  playerTotal: number;
  bankerTotal: number;
  natural: boolean;
}

const INITIAL_BEADS: BeadEntry[] = [
  { id: 'b-1', winner: 'banker', playerTotal: 4, bankerTotal: 8, natural: true },
  { id: 'b-2', winner: 'player', playerTotal: 9, bankerTotal: 6, natural: true },
  { id: 'b-3', winner: 'banker', playerTotal: 2, bankerTotal: 7, natural: false },
  { id: 'b-4', winner: 'banker', playerTotal: 5, bankerTotal: 6, natural: false },
  { id: 'b-5', winner: 'tie', playerTotal: 7, bankerTotal: 7, natural: false },
  { id: 'b-6', winner: 'player', playerTotal: 8, bankerTotal: 3, natural: true },
  { id: 'b-7', winner: 'player', playerTotal: 6, bankerTotal: 4, natural: false },
  { id: 'b-8', winner: 'banker', playerTotal: 1, bankerTotal: 5, natural: false },
  { id: 'b-9', winner: 'player', playerTotal: 7, bankerTotal: 5, natural: false },
  { id: 'b-10', winner: 'banker', playerTotal: 3, bankerTotal: 9, natural: true },
];

function baccaratCardValue(card: PlayingCard): number {
  if (card.rank === 'A') return 1;
  if (card.rank === '10' || card.rank === 'J' || card.rank === 'Q' || card.rank === 'K') {
    return 0;
  }
  return Number.parseInt(card.rank, 10);
}

function baccaratHandTotal(cards: PlayingCard[]): number {
  const sum = cards.reduce((acc, c) => acc + baccaratCardValue(c), 0);
  return sum % 10;
}

function shouldBankerDrawThird(bankerTotal: number, playerThirdVal: number | null): boolean {
  if (playerThirdVal === null) {
    return bankerTotal <= 5;
  }
  if (bankerTotal <= 2) return true;
  if (bankerTotal === 3) return playerThirdVal !== 8;
  if (bankerTotal === 4) return playerThirdVal >= 2 && playerThirdVal <= 7;
  if (bankerTotal === 5) return playerThirdVal >= 4 && playerThirdVal <= 7;
  if (bankerTotal === 6) return playerThirdVal === 6 || playerThirdVal === 7;
  return false;
}

const SIDE_OPTIONS: {
  id: BaccaratSide;
  label: string;
  payoutLabel: string;
  multiplier: number;
  accent: string;
}[] = [
  { id: 'player', label: 'Player', payoutLabel: '2.00x', multiplier: 2.0, accent: '#38BDF8' },
  { id: 'banker', label: 'Banker', payoutLabel: '1.95x', multiplier: 1.95, accent: '#E6B23C' },
  { id: 'tie', label: 'Tie', payoutLabel: '9.00x', multiplier: 9.0, accent: '#34D399' },
];

export function BaccaratGame() {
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

  const [wager, setWager] = useState<number>(25);
  const [selectedSide, setSelectedSide] = useState<BaccaratSide>('banker');
  const [phase, setPhase] = useState<BaccaratPhase>('idle');

  const [playerCards, setPlayerCards] = useState<PlayingCard[]>([]);
  const [bankerCards, setBankerCards] = useState<PlayingCard[]>([]);
  const [revealedCount, setRevealedCount] = useState<number>(0);
  const [playerNote, setPlayerNote] = useState<string>('');
  const [bankerNote, setBankerNote] = useState<string>('');
  const [winner, setWinner] = useState<BaccaratWinner | null>(null);
  const [resultText, setResultText] = useState<{
    headline: string;
    detail: string;
    tone: 'win' | 'loss' | 'push';
  } | null>(null);

  const [beads, setBeads] = useState<BeadEntry[]>(INITIAL_BEADS);
  const [activeHandle, setActiveHandle] = useState<string | null>(null);
  const [proofStatus, setProofStatus] = useState<StageProofStatus>('idle');
  const [proofLabel, setProofLabel] = useState<string>(
    'Punto Banco 6-card tableau evaluated inside sealed euint8[6]',
  );
  const [liveError, setLiveError] = useState<string | null>(null);

  const shoeRef = useRef<PlayingCard[]>(shuffleDeck(createDeck(8)));
  const timersRef = useRef<number[]>([]);
  const mountedRef = useRef<boolean>(true);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimers();
    };
  }, [clearTimers]);

  const drawCard = useCallback((): PlayingCard => {
    if (shoeRef.current.length < 24) {
      shoeRef.current = shuffleDeck(createDeck(8));
    }
    return shoeRef.current.pop() as PlayingCard;
  }, []);

  const animateBaccaratHand = (
    receipt: WagerReceipt,
    side: BaccaratSide,
    pHand: PlayingCard[],
    bHand: PlayingCard[],
    meta?: {
      pFinal?: number;
      bFinal?: number;
      winner?: BaccaratWinner;
      revealTxHash?: string;
      proofSignature?: string;
      roundTag?: string;
    },
  ) => {
    const [p1, p2] = pHand;
    const [b1, b2] = bHand;
    const pThird = pHand[2] ?? null;
    const bThird = bHand[2] ?? null;
    const pInit = baccaratHandTotal([p1, p2]);
    const bInit = baccaratHandTotal([b1, b2]);
    const isNatural = (pInit >= 8 || bInit >= 8) && !pThird && !bThird;

    const pRuleNote = isNatural
      ? pInit >= 8
        ? `Natural ${pInit}`
        : 'Natural Stand'
      : pThird
        ? `3rd Card (${formatCardShort(pThird)})`
        : `Stands on ${pInit}`;
    const bRuleNote = isNatural
      ? bInit >= 8
        ? `Natural ${bInit}`
        : 'Natural Stand'
      : bThird
        ? `3rd Card (${formatCardShort(bThird)})`
        : `Stands on ${bInit}`;

    const pFinal = meta?.pFinal ?? baccaratHandTotal(pHand);
    const bFinal = meta?.bFinal ?? baccaratHandTotal(bHand);
    const roundWinner: BaccaratWinner =
      meta?.winner ?? (pFinal > bFinal ? 'player' : bFinal > pFinal ? 'banker' : 'tie');

    setActiveHandle(receipt.handle);
    setPhase('dealing');
    setPlayerCards([p1, p2]);
    setBankerCards([b1, b2]);
    setRevealedCount(0);
    setPlayerNote('');
    setBankerNote('');
    setWinner(null);
    setResultText(null);
    setProofStatus(meta?.roundTag ? 'decrypting' : 'encrypted');
    setProofLabel(
      meta?.roundTag
        ? `Revealing KMS-verified tableau (${meta.roundTag})...`
        : 'Encrypted side & shoe cards committed on-chain',
    );
    playSfx('deal');

    const schedule = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        if (mountedRef.current) fn();
      }, ms);
      timersRef.current.push(id);
    };

    schedule(() => {
      setRevealedCount(1);
      playSfx('reveal');
    }, 240);
    schedule(() => {
      setRevealedCount(2);
      playSfx('reveal');
    }, 460);
    schedule(() => {
      setRevealedCount(3);
      playSfx('reveal');
    }, 680);
    schedule(() => {
      setRevealedCount(4);
      setProofStatus('decrypting');
      setProofLabel('Evaluating Punto Banco third-card rule under FHE...');
      playSfx('reveal');
    }, 900);

    let nextDelay = 1220;
    if (pThird) {
      schedule(() => {
        setPlayerCards([p1, p2, pThird]);
        setRevealedCount(5);
        setPlayerNote(pRuleNote);
        playSfx('deal');
      }, nextDelay);
      nextDelay += 360;
    } else {
      schedule(() => setPlayerNote(pRuleNote), nextDelay - 140);
    }

    if (bThird) {
      schedule(() => {
        setBankerCards([b1, b2, bThird]);
        setRevealedCount(6);
        setBankerNote(bRuleNote);
        playSfx('deal');
      }, nextDelay);
      nextDelay += 360;
    } else {
      schedule(() => setBankerNote(bRuleNote), nextDelay - 100);
    }

    schedule(() => {
      setWinner(roundWinner);
      setPhase('settled');
      setProofStatus('verified');
      setProofLabel(
        `${meta?.roundTag ? `${meta.roundTag} · ` : ''}KMS verified: Player ${pFinal} vs Banker ${bFinal}`,
      );

      let outcome: WagerOutcome = 'loss';
      let payout = 0;
      if (side === roundWinner) {
        outcome = 'win';
        const mult = side === 'player' ? 2.0 : side === 'banker' ? 1.95 : 9.0;
        payout = Math.round(receipt.wager * mult * 100) / 100;
      } else if (roundWinner === 'tie' && side !== 'tie') {
        outcome = 'push';
        payout = receipt.wager;
      }

      const winnerLabel =
        roundWinner === 'player'
          ? 'Player Wins'
          : roundWinner === 'banker'
            ? 'Banker Wins'
            : 'Tie Game';

      setResultText({
        headline: isNatural ? `Natural · ${winnerLabel}` : winnerLabel,
        detail:
          outcome === 'win'
            ? `+${formatCUSDT(payout)} cUSDT (${side.toUpperCase()} paid)`
            : outcome === 'push'
              ? `Tie Push · ${formatCUSDT(payout)} cUSDT refunded`
              : `Player ${pFinal} vs Banker ${bFinal}`,
        tone: outcome,
      });

      setBeads((prev) => [
        ...prev.slice(-17),
        {
          id: `bead-${Date.now()}`,
          winner: roundWinner,
          playerTotal: pFinal,
          bankerTotal: bFinal,
          natural: isNatural,
        },
      ]);

      const pStr = pHand.map(formatCardShort).join(', ');
      const bStr = bHand.map(formatCardShort).join(', ');
      settleWager(
        'baccarat',
        receipt.wager,
        payout,
        outcome,
        {
          handle: receipt.handle,
          roundId: receipt.roundId,
          fheType: 'euint8[6]',
          secretLabel: 'Punto Banco Tableau',
          decryptedValue: `Player [${pStr}] = ${pFinal} vs Banker [${bStr}] = ${bFinal}`,
          txHash: meta?.revealTxHash,
          proofSignature: meta?.proofSignature,
        },
        meta?.revealTxHash ? { txHash: meta.revealTxHash } : undefined,
      );
    }, nextDelay + 140);
  };

  const handleDeal = async () => {
    if (phase === 'dealing') return;
    if (networkMode === 'sepolia' && !walletConnected) {
      openConnectModal('Create a gas-free wallet or connect MetaMask to deal on Sepolia.');
      return;
    }
    const cleanWager = Math.round(wager * 100) / 100;
    const balanceOk = (isLiveSepolia && !balanceDecrypted) || cleanWager <= balance;
    if (cleanWager < 5 || cleanWager > 5000 || !balanceOk) return;
    setLiveError(null);

    const lockedSide = selectedSide;
    clearTimers();

    if (isLiveSepolia) {
      const sideIdx: 0 | 1 | 2 = lockedSide === 'player' ? 0 : lockedSide === 'banker' ? 1 : 2;
      setPhase('dealing');
      setWinner(null);
      setResultText(null);
      setRevealedCount(0);
      setPlayerNote('');
      setBankerNote('');
      setProofStatus('encrypted');
      setProofLabel(`Sealing ${lockedSide.toUpperCase()} bet on Sepolia...`);
      playSfx('deal');
      try {
        const res = await playLiveBaccarat(casino, cleanWager, sideIdx, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
          if (msg.toLowerCase().includes('kms') || msg.toLowerCase().includes('verif')) {
            setProofStatus('decrypting');
          }
        });
        if (!mountedRef.current) return;
        const receipt = placeWager(
          'baccarat',
          cleanWager,
          'euint8[6]',
          `Punto Banco Encrypted Side (${lockedSide.toUpperCase()})`,
          { handle: res.handle, txHash: res.txHash, skipBalanceCheck: true },
        );
        if (!receipt) {
          setPhase('idle');
          return;
        }
        const tag = res.roundId.toString();
        const pHand: PlayingCard[] = res.playerCards.map((code, i) => ({
          id: `bac-live-p-${tag}-${i}`,
          ...decodeCardAceLow(code),
        }));
        const bHand: PlayingCard[] = res.bankerCards.map((code, i) => ({
          id: `bac-live-b-${tag}-${i}`,
          ...decodeCardAceLow(code),
        }));
        const roundWinner: BaccaratWinner =
          res.outcome === 0 ? 'player' : res.outcome === 1 ? 'banker' : 'tie';
        animateBaccaratHand(receipt, lockedSide, pHand, bHand, {
          pFinal: res.playerTotal,
          bFinal: res.bankerTotal,
          winner: roundWinner,
          revealTxHash: res.revealTxHash,
          proofSignature: res.proofSignature,
          roundTag: `Sepolia #${tag}`,
        });
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Live Sepolia Baccarat deal failed.';
        setPhase('idle');
        setProofStatus('idle');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const receipt = placeWager(
      'baccarat',
      cleanWager,
      'euint8[6]',
      `Punto Banco Encrypted Side (${lockedSide.toUpperCase()})`,
    );
    if (!receipt) return;

    const p1 = drawCard();
    const b1 = drawCard();
    const p2 = drawCard();
    const b2 = drawCard();
    const pHand: PlayingCard[] = [p1, p2];
    const bHand: PlayingCard[] = [b1, b2];

    const pInit = baccaratHandTotal(pHand);
    const bInit = baccaratHandTotal(bHand);
    if (pInit < 8 && bInit < 8) {
      let pThird: PlayingCard | null = null;
      if (pInit <= 5) {
        pThird = drawCard();
        pHand.push(pThird);
      }
      if (shouldBankerDrawThird(bInit, pThird ? baccaratCardValue(pThird) : null)) {
        bHand.push(drawCard());
      }
    }
    animateBaccaratHand(receipt, lockedSide, pHand, bHand);
  };

  const needsConnect = networkMode === 'sepolia' && !walletConnected;
  const sealedLiveBalance = isLiveSepolia && !balanceDecrypted;

  // Visible totals during animation
  const visiblePlayerCards = playerCards.filter((_, idx) => {
    if (idx === 0) return revealedCount >= 1;
    if (idx === 1) return revealedCount >= 3;
    return revealedCount >= 5;
  });
  const visibleBankerCards = bankerCards.filter((_, idx) => {
    if (idx === 0) return revealedCount >= 2;
    if (idx === 1) return revealedCount >= 4;
    return revealedCount >= 6;
  });

  const shownPlayerTotal =
    visiblePlayerCards.length > 0 ? baccaratHandTotal(visiblePlayerCards) : null;
  const shownBankerTotal =
    visibleBankerCards.length > 0 ? baccaratHandTotal(visibleBankerCards) : null;

  const pCount = beads.filter((b) => b.winner === 'player').length;
  const bCount = beads.filter((b) => b.winner === 'banker').length;
  const tCount = beads.filter((b) => b.winner === 'tie').length;

  const tableRows = useMemo<TableCardRow[]>(() => {
    const pCards: TableCardItem[] =
      playerCards.length === 0
        ? [
            { id: 'bac-idle-p1', rank: 'A', suit: 'spades', hidden: true },
            { id: 'bac-idle-p2', rank: 'K', suit: 'hearts', hidden: true },
            { id: 'bac-slot-p3', rank: 'A', suit: 'spades', placeholder: true, placeholderLabel: '3RD' },
          ]
        : [
            {
              id: playerCards[0].id,
              rank: playerCards[0].rank,
              suit: playerCards[0].suit,
              hidden: revealedCount < 1,
              highlight: winner === 'player' ? 'gold' : undefined,
            },
            {
              id: playerCards[1].id,
              rank: playerCards[1].rank,
              suit: playerCards[1].suit,
              hidden: revealedCount < 3,
              highlight: winner === 'player' ? 'gold' : undefined,
            },
            playerCards[2]
              ? {
                  id: playerCards[2].id,
                  rank: playerCards[2].rank,
                  suit: playerCards[2].suit,
                  hidden: revealedCount < 5,
                  highlight: winner === 'player' ? 'gold' : undefined,
                }
              : {
                  id: 'bac-slot-p3',
                  rank: 'A',
                  suit: 'spades',
                  placeholder: true,
                  placeholderLabel: '3RD',
                },
          ];

    const bCards: TableCardItem[] =
      bankerCards.length === 0
        ? [
            { id: 'bac-idle-b1', rank: 'Q', suit: 'diamonds', hidden: true },
            { id: 'bac-idle-b2', rank: '9', suit: 'clubs', hidden: true },
            { id: 'bac-slot-b3', rank: 'A', suit: 'spades', placeholder: true, placeholderLabel: '3RD' },
          ]
        : [
            {
              id: bankerCards[0].id,
              rank: bankerCards[0].rank,
              suit: bankerCards[0].suit,
              hidden: revealedCount < 2,
              highlight: winner === 'banker' ? 'gold' : undefined,
            },
            {
              id: bankerCards[1].id,
              rank: bankerCards[1].rank,
              suit: bankerCards[1].suit,
              hidden: revealedCount < 4,
              highlight: winner === 'banker' ? 'gold' : undefined,
            },
            bankerCards[2]
              ? {
                  id: bankerCards[2].id,
                  rank: bankerCards[2].rank,
                  suit: bankerCards[2].suit,
                  hidden: revealedCount < 6,
                  highlight: winner === 'banker' ? 'gold' : undefined,
                }
              : {
                  id: 'bac-slot-b3',
                  rank: 'A',
                  suit: 'spades',
                  placeholder: true,
                  placeholderLabel: '3RD',
                },
          ];

    return [
      {
        id: 'player',
        label: 'PLAYER',
        badge: shownPlayerTotal !== null ? String(shownPlayerTotal) : '-',
        subBadge: playerNote || (selectedSide === 'player' ? 'YOUR BET' : undefined),
        cards: pCards,
        winner: winner === 'player',
        tone: winner === 'player' ? 'win' : 'blue',
        slotCount: 3,
      },
      {
        id: 'banker',
        label: 'BANKER',
        badge: shownBankerTotal !== null ? String(shownBankerTotal) : '-',
        subBadge: bankerNote || (selectedSide === 'banker' ? 'YOUR BET' : undefined),
        cards: bCards,
        winner: winner === 'banker',
        tone: 'gold',
        slotCount: 3,
      },
    ];
  }, [
    bankerCards,
    bankerNote,
    playerCards,
    playerNote,
    revealedCount,
    selectedSide,
    shownBankerTotal,
    shownPlayerTotal,
    winner,
  ]);

  return (
    <GameStageFrame
      gameId="baccarat"
      activeHandle={activeHandle}
      proofStatus={proofStatus}
      proofLabel={proofLabel}
      stageHeaderRight={
        <div className="hidden sm:flex items-center gap-2 rounded-md border border-white/[0.06] bg-[#161920] px-2.5 py-1 font-mono text-[11px]">
          <span className="text-[#38BDF8]">P {pCount}</span>
          <span className="text-white/20">/</span>
          <span className="text-[#E6B23C]">B {bCount}</span>
          <span className="text-white/20">/</span>
          <span className="text-[#34D399]">T {tCount}</span>
        </div>
      }
      controls={
        <div className="flex h-full flex-col justify-between gap-4">
          <div className="space-y-4">
            <WagerAmountField
              value={wager}
              onChange={setWager}
              min={5}
              max={5000}
              disabled={phase === 'dealing'}
              label="Table Stake"
            />
            <div className="grid grid-cols-5 gap-1.5">
              {[10, 25, 50, 100].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  disabled={phase === 'dealing' || (!sealedLiveBalance && !needsConnect && balance < amt)}
                  onClick={() => {
                    setWager(amt);
                    playSfx('click');
                  }}
                  className="h-8 sm:h-7 rounded-md bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] font-mono-num text-[12px] font-semibold text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-40"
                >
                  {amt}
                </button>
              ))}
              <button
                type="button"
                disabled={phase === 'dealing' || balance < 5}
                onClick={() => {
                  setWager(Math.min(5000, Math.floor(balance)));
                  playSfx('click');
                }}
                className="h-8 sm:h-7 rounded-md bg-[#1D212B] hover:bg-[#252A37] border border-white/[0.08] font-mono text-[12px] font-semibold text-[#E6B23C] transition-colors cursor-pointer disabled:opacity-40"
              >
                Max
              </button>
            </div>

            {/* Encrypted Side Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[13px]">
                <span className="font-semibold text-[#F4F5F7]">Encrypted Side</span>
                <span className="inline-flex items-center gap-1 font-mono text-[12px] text-[#8E95A5]">
                  <Lock className="h-2.5 w-2.5" /> euint8
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {SIDE_OPTIONS.map((opt) => {
                  const active = selectedSide === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={phase === 'dealing'}
                      onClick={() => {
                        setSelectedSide(opt.id);
                        playSfx('click');
                      }}
                      className={[
                        'flex flex-col items-center justify-center rounded-lg border py-2.5 px-2 transition-colors cursor-pointer disabled:opacity-50',
                        active
                          ? 'border-[#E6B23C]/70 bg-[#181C24]'
                          : 'border-white/[0.08] bg-[#12151B] hover:border-white/[0.16]',
                      ].join(' ')}
                    >
                      <span
                        className="font-display text-[14px] font-bold"
                        style={{ color: active ? opt.accent : '#F4F5F7' }}
                      >
                        {opt.label}
                      </span>
                      <span className="mt-0.5 font-mono-num text-[12px] font-semibold text-[#8E95A5]">
                        {opt.payoutLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              disabled={
                phase === 'dealing' ||
                wager < 5 ||
                wager > 5000 ||
                (!needsConnect && !sealedLiveBalance && wager > balance)
              }
              onClick={handleDeal}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 text-[15px] font-semibold text-[#0B0C0E] transition-colors active:scale-[0.985] cursor-pointer"
            >
              <span>
                {phase === 'dealing'
                  ? isLiveSepolia && revealedCount === 0
                    ? 'Settling on Sepolia...'
                    : 'Dealing Punto Banco...'
                  : needsConnect
                    ? 'Connect Wallet to Deal'
                    : `Deal on ${selectedSide.charAt(0).toUpperCase() + selectedSide.slice(1)}`}
              </span>
            </button>

            {liveError ? (
              <div className="rounded-lg bg-[#2A141A] border border-[#F2485B]/35 px-3 py-2 text-[12px] leading-snug text-[#FCA5A5] break-words [overflow-wrap:anywhere]">
                {liveError}
              </div>
            ) : null}
          </div>

          {/* Payout & Tableau Info */}
          <div className="rounded-lg border border-white/[0.07] bg-[#12151B] p-3.5 space-y-2 text-[13px]">
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Player Pays</span>
              <span className="font-mono-num font-semibold text-[#38BDF8]">2.00x (1:1)</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Banker Pays</span>
              <span className="font-mono-num font-semibold text-[#E6B23C]">1.95x (5% comm.)</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Tie Pays</span>
              <span className="font-mono-num font-semibold text-[#34D399]">9.00x (8:1)</span>
            </div>
            <div className="pt-1 border-t border-white/[0.06] text-[12px] text-[#8E95A5]">
              Natural 8 or 9 stands immediately. Tie refunds Player and Banker bets.
            </div>
          </div>
        </div>
      }
      stage={
        <div className="flex h-full w-full flex-col justify-between gap-1.5 sm:gap-2 overflow-hidden px-2 py-2 sm:px-4 sm:pt-3 sm:pb-3">
          {/* Top Outcome Banner Slot */}
          <div className="flex min-h-[38px] sm:h-[44px] w-full min-w-0 shrink-0 items-center justify-center sm:px-[124px] lg:px-0">
            {resultText ? (
              <StageResultPlaque
                tone={
                  resultText.tone === 'win'
                    ? 'win'
                    : resultText.tone === 'push'
                      ? 'neutral'
                      : 'loss'
                }
                eyebrow={resultText.headline}
                headline={resultText.detail}
              />
            ) : (
              <div className="inline-flex max-w-full items-center gap-1.5 sm:gap-2 rounded-lg border border-white/[0.06] bg-[#12151B] px-3 py-1 sm:px-4 sm:py-1.5">
                <Crown className="h-3.5 w-3.5 shrink-0 text-[#E6B23C]" />
                <span className="truncate font-display text-[11px] sm:text-[13px] font-semibold uppercase tracking-[0.12em] sm:tracking-[0.18em] text-[#8E95A5]">
                  Salon Prive Punto Banco
                </span>
              </div>
            )}
          </div>

          {/* Center Real-Time 3D PBR Monte Carlo Baccarat Table */}
          <ThreeCardTableStage
            layout="split"
            tableVariant="baccarat"
            rows={tableRows}
            potAmount={wager}
            potLabel={`${selectedSide.toUpperCase()} · ${formatCUSDT(wager)} cUSDT`}
            outcome={resultText?.tone ?? null}
            className="min-h-0 flex-1 w-full"
          />

          {/* Compact Bead Road Strip */}
          <div className="mx-auto w-full max-w-[820px] min-w-0 shrink-0 rounded-lg border border-white/[0.07] bg-[#12151B] px-2.5 py-1.5 sm:px-3.5 sm:py-2">
            <div className="flex min-w-0 items-center justify-between gap-2 sm:gap-3">
              <span className="shrink-0 font-mono text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.12em] sm:tracking-[0.14em] text-[#8E95A5]">
                Bead Road
              </span>

              <div className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <div className="flex w-max min-w-full items-center justify-end gap-1.5">
                  {beads.map((bead) => (
                    <div
                      key={bead.id}
                      title={`${bead.winner.toUpperCase()} · P ${bead.playerTotal} vs B ${bead.bankerTotal}`}
                      className={[
                        'relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/[0.06] bg-[#161920] font-mono-num text-[11.5px] font-bold',
                        bead.winner === 'player'
                          ? 'text-[#38BDF8]'
                          : bead.winner === 'banker'
                            ? 'text-[#E6B23C]'
                            : 'text-[#34D399]',
                      ].join(' ')}
                    >
                      {bead.winner === 'player' ? 'P' : bead.winner === 'banker' ? 'B' : 'T'}
                      {bead.natural && (
                        <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-[#E6B23C]" />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      }
    />
  );
}

export default BaccaratGame;
