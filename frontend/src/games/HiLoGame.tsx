import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  GameStageFrame,
  StageResultPlaque,
  WagerAmountField,
  type StageProofStatus,
} from '@/components/shell';
import {
  ThreeCardTableStage,
  type TableCardRank,
  type TableCardRow,
} from '@/components/three/ThreeCardTableStage';
import { GAMES_BY_ID } from '@/data/games';
import {
  decodeCardAceLow,
  liveHiLoCashoutAndReveal,
  liveHiLoGuess,
  liveHiLoStart,
} from '@/lib/fhe';
import { generateCipherHandle, useCasino, type WagerReceipt } from '@/store/casinoStore';

// Exact ConfidentialHiLo.sol EV-calibrated streak ladder (BPS / 10000)
const ONCHAIN_STREAK_MULT: readonly number[] = [1.0, 1.37, 1.93, 2.72, 3.83, 5.4, 7.6, 10.7, 15.08];

function cardFromAceLowCode(code: number, idPrefix: string): CardModel {
  const safe = ((Math.floor(code) % 52) + 52) % 52;
  const decoded = decodeCardAceLow(safe);
  return {
    id: `${idPrefix}-${safe}-${Math.random().toString(36).slice(2, 5)}`,
    rank: (safe % 13) + 1,
    suit: decoded.suit,
  };
}

type Suit = 'spades' | 'hearts' | 'diamonds' | 'clubs';
type GuessDir = 'higher' | 'lower';
type HiLoPhase = 'idle' | 'playing' | 'revealing' | 'cashed' | 'busted';

interface CardModel {
  id: string;
  rank: number; // 1 = A (low) .. 13 = K (high)
  suit: Suit;
}

interface TrailItem {
  card: CardModel;
  guess?: GuessDir;
  won?: boolean;
}

const SUITS: readonly Suit[] = ['spades', 'hearts', 'diamonds', 'clubs'];
const MAX_STREAK = 8;
const QUICK_BETS = [10, 25, 50, 100] as const;

function rankLabel(rank: number): TableCardRank {
  if (rank === 1) return 'A';
  if (rank === 11) return 'J';
  if (rank === 12) return 'Q';
  if (rank === 13) return 'K';
  return String(rank) as TableCardRank;
}

function suitGlyph(suit: Suit): string {
  switch (suit) {
    case 'spades':
      return '♠';
    case 'hearts':
      return '♥';
    case 'diamonds':
      return '♦';
    case 'clubs':
      return '♣';
  }
}

function suitChar(suit: Suit): string {
  switch (suit) {
    case 'spades':
      return 'S';
    case 'hearts':
      return 'H';
    case 'diamonds':
      return 'D';
    case 'clubs':
      return 'C';
  }
}

function isRedSuit(suit: Suit): boolean {
  return suit === 'hearts' || suit === 'diamonds';
}

function drawRandomCard(avoidId?: string): CardModel {
  let rank = Math.floor(Math.random() * 13) + 1;
  let suit = SUITS[Math.floor(Math.random() * 4)];
  const id = `${rank}-${suit}-${Math.random().toString(36).slice(2, 6)}`;
  if (avoidId && avoidId.startsWith(`${rank}-${suit}-`)) {
    rank = (rank % 13) + 1;
    suit = SUITS[(SUITS.indexOf(suit) + 1) % 4];
  }
  return { id, rank, suit };
}

function getChoiceOdds(currentRank: number): {
  highLabel: string;
  lowLabel: string;
  highChance: number;
  lowChance: number;
  highMult: number;
  lowMult: number;
  checkWin: (dir: GuessDir, nextRank: number) => boolean;
} {
  // Ace = 1 (lowest), King = 13 (highest)
  if (currentRank === 1) {
    const highCount = 12; // 2..K
    const lowCount = 1; // Same A
    return {
      highLabel: 'Higher (2 to K)',
      lowLabel: 'Same (Ace)',
      highChance: (highCount / 13) * 100,
      lowChance: (lowCount / 13) * 100,
      highMult: Math.max(1.01, Math.floor(((0.99 * 13) / highCount) * 100) / 100),
      lowMult: Math.max(1.01, Math.floor(((0.99 * 13) / lowCount) * 100) / 100),
      checkWin: (dir, nextRank) => (dir === 'higher' ? nextRank > 1 : nextRank === 1),
    };
  }
  if (currentRank === 13) {
    const highCount = 1; // Same K
    const lowCount = 12; // A..Q
    return {
      highLabel: 'Same (King)',
      lowLabel: 'Lower (A to Q)',
      highChance: (highCount / 13) * 100,
      lowChance: (lowCount / 13) * 100,
      highMult: Math.max(1.01, Math.floor(((0.99 * 13) / highCount) * 100) / 100),
      lowMult: Math.max(1.01, Math.floor(((0.99 * 13) / lowCount) * 100) / 100),
      checkWin: (dir, nextRank) => (dir === 'higher' ? nextRank === 13 : nextRank < 13),
    };
  }

  const highCount = 14 - currentRank; // currentRank..13
  const lowCount = currentRank; // 1..currentRank
  return {
    highLabel: 'Higher or Same',
    lowLabel: 'Lower or Same',
    highChance: (highCount / 13) * 100,
    lowChance: (lowCount / 13) * 100,
    highMult: Math.max(1.01, Math.floor(((0.99 * 13) / highCount) * 100) / 100),
    lowMult: Math.max(1.01, Math.floor(((0.99 * 13) / lowCount) * 100) / 100),
    checkWin: (dir, nextRank) =>
      dir === 'higher' ? nextRank >= currentRank : nextRank <= currentRank,
  };
}

function SuitEmblem({ suit, className }: { suit: Suit; className?: string }) {
  const fill = isRedSuit(suit) ? '#D93248' : '#141720';
  switch (suit) {
    case 'spades':
      return (
        <svg viewBox="0 0 24 24" fill={fill} className={className} aria-hidden="true">
          <path d="M12 2.2C9.2 6.2 4 9.7 4 14.1c0 2.6 2 4.5 4.4 4.5 1.3 0 2.3-.5 3-1.4-.2 1.8-.9 3.3-2.2 4.6h5.6c-1.3-1.3-2-2.8-2.2-4.6.7.9 1.7 1.4 3 1.4 2.4 0 4.4-1.9 4.4-4.5C20 9.7 14.8 6.2 12 2.2z" />
        </svg>
      );
    case 'hearts':
      return (
        <svg viewBox="0 0 24 24" fill={fill} className={className} aria-hidden="true">
          <path d="M12 21.2C11.5 20.8 3.5 14.9 3.5 9.2 3.5 5.9 6.1 3.5 9 3.5c1.6 0 2.6.8 3 1.9.4-1.1 1.4-1.9 3-1.9 2.9 0 5.5 2.4 5.5 5.7 0 5.7-8 11.6-8.5 12z" />
        </svg>
      );
    case 'diamonds':
      return (
        <svg viewBox="0 0 24 24" fill={fill} className={className} aria-hidden="true">
          <polygon points="12,2.2 20.6,12 12,21.8 3.4,12" />
        </svg>
      );
    case 'clubs':
      return (
        <svg viewBox="0 0 24 24" fill={fill} className={className} aria-hidden="true">
          <circle cx="12" cy="7.2" r="4.1" />
          <circle cx="7.4" cy="13.4" r="4.1" />
          <circle cx="16.6" cy="13.4" r="4.1" />
          <path d="M10.7 14.5h2.6l1.7 7.2H9l1.7-7.2z" />
        </svg>
      );
  }
}

export function HiLoGame() {
  const game = GAMES_BY_ID.hilo;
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

  const [wager, setWager] = useState<number>(15);
  const [phase, setPhase] = useState<HiLoPhase>('idle');
  const [currentCard, setCurrentCard] = useState<CardModel>(() => drawRandomCard());
  const [pendingReveal, setPendingReveal] = useState<CardModel | null>(null);
  const [cardFlipped, setCardFlipped] = useState<boolean>(false);
  const [nextSlotSeq, setNextSlotSeq] = useState<number>(0);
  const [revealTone, setRevealTone] = useState<'neutral' | 'win' | 'loss'>('neutral');
  const [streak, setStreak] = useState<number>(0);
  const [totalMult, setTotalMult] = useState<number>(1.0);
  const [trail, setTrail] = useState<TrailItem[]>([]);
  const [receipt, setReceipt] = useState<WagerReceipt | null>(null);
  const [activeHandle, setActiveHandle] = useState<string | null>(null);
  const [proofStatus, setProofStatus] = useState<StageProofStatus>('idle');
  const [proofLabel, setProofLabel] = useState<string>(game.fheSummary);
  const [banner, setBanner] = useState<{ tone: 'neutral' | 'win' | 'loss'; text: string }>({
    tone: 'neutral',
    text: 'Start a hand, predict Higher or Lower, and cash out anytime.',
  });

  const [liveBusy, setLiveBusy] = useState<boolean>(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  const timersRef = useRef<number[]>([]);
  const liveGameIdRef = useRef<bigint | null>(null);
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

  const odds = useMemo(() => {
    if (!isLiveSepolia) return getChoiceOdds(currentCard.rank);
    // ConfidentialHiLo.sol uses strict comparison (> / <; ties lose) with fixed streak ladder
    const r = currentCard.rank - 1; // 0..12
    const highCount = 12 - r;
    const lowCount = r;
    const nextStepMult = ONCHAIN_STREAK_MULT[Math.min(MAX_STREAK, streak + 1)];
    return {
      highLabel: highCount > 0 ? `Strict > ${rankLabel(currentCard.rank)}` : '0% (King)',
      lowLabel: lowCount > 0 ? `Strict < ${rankLabel(currentCard.rank)}` : '0% (Ace)',
      highChance: (highCount / 13) * 100,
      lowChance: (lowCount / 13) * 100,
      highMult: nextStepMult,
      lowMult: nextStepMult,
      checkWin: (dir: GuessDir, nextRank: number) =>
        dir === 'higher' ? nextRank > currentCard.rank : nextRank < currentCard.rank,
    };
  }, [currentCard.rank, isLiveSepolia, streak]);
  const activeWager = receipt?.wager ?? wager;
  const currentPayout = Math.round(activeWager * totalMult * 100) / 100;

  const finishCashOut = useCallback(
    (
      activeReceipt: WagerReceipt,
      finalMult: number,
      finalStreak: number,
      card: CardModel,
      meta?: { txHash?: string; proofSignature?: string; roundTag?: string },
    ) => {
      const payout = Math.round(activeReceipt.wager * finalMult * 100) / 100;
      setPhase('cashed');
      setProofStatus('verified');
      setProofLabel(
        `${meta?.roundTag ? `${meta.roundTag} · ` : ''}KMS verified · ${finalStreak}-card streak cashed at ${finalMult.toFixed(2)}x`,
      );
      setBanner({
        tone: 'win',
        text: `Cashed Out ${finalMult.toFixed(2)}x (+${payout.toFixed(2)} cUSDT) on ${finalStreak}-card streak`,
      });
      settleWager(
        'hilo',
        activeReceipt.wager,
        payout,
        'win',
        {
          handle: activeReceipt.handle,
          roundId: activeReceipt.roundId,
          fheType: 'euint8',
          secretLabel: `Hi-Lo ${finalStreak}-Card Streak`,
          decryptedValue: `Final Card ${rankLabel(card.rank)}${suitChar(card.suit)} | Streak ${finalStreak}/8 (${finalMult.toFixed(2)}x)`,
          txHash: meta?.txHash,
          proofSignature: meta?.proofSignature,
        },
        meta?.txHash ? { txHash: meta.txHash } : undefined,
      );
    },
    [settleWager],
  );

  const runLiveCashOut = useCallback(
    async (gameId: bigint, activeReceipt: WagerReceipt, finalStreak: number, card: CardModel) => {
      setLiveBusy(true);
      setProofStatus('decrypting');
      setProofLabel('Cashing out Hi-Lo streak on Sepolia...');
      try {
        const res = await liveHiLoCashoutAndReveal(casino, gameId, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;
        liveGameIdRef.current = null;
        setLiveBusy(false);
        finishCashOut(activeReceipt, res.multiplier, finalStreak, card, {
          txHash: res.txHash,
          proofSignature: res.proofSignature,
          roundTag: `Sepolia #${gameId.toString()}`,
        });
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Hi-Lo cashout failed on Sepolia.';
        setLiveBusy(false);
        setLiveError(msg);
        setProofLabel(msg);
      }
    },
    [casino, finishCashOut],
  );

  const handleStartHand = async () => {
    if (phase === 'playing' || phase === 'revealing' || liveBusy) return;
    if (networkMode === 'sepolia' && !walletConnected) {
      openConnectModal('Create a gas-free wallet or connect MetaMask to deal Hi-Lo on Sepolia.');
      return;
    }
    const cleanWager = Math.round(wager * 100) / 100;
    const balanceOk = (isLiveSepolia && !balanceDecrypted) || cleanWager <= balance;
    if (cleanWager < game.minBet || cleanWager > game.maxBet || !balanceOk) return;
    setLiveError(null);

    if (isLiveSepolia) {
      clearTimers();
      setLiveBusy(true);
      setProofStatus('encrypted');
      setProofLabel('Dealing sealed opening card on Sepolia...');
      setBanner({
        tone: 'neutral',
        text: 'Encrypting stake & decrypting your opening card via EIP-712...',
      });
      playSfx('deal');
      try {
        const res = await liveHiLoStart(casino, cleanWager, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;
        const startCard = cardFromAceLowCode(res.cardCode, `hilo-s-${res.gameId.toString()}`);
        const newReceipt = placeWager(
          'hilo',
          cleanWager,
          'euint8',
          `Sealed Next Card vs ${rankLabel(startCard.rank)}${suitChar(startCard.suit)}`,
          { handle: res.cardHandle, txHash: res.txHash, skipBalanceCheck: true },
        );
        setLiveBusy(false);
        if (!newReceipt) return;
        liveGameIdRef.current = res.gameId;
        setCurrentCard(startCard);
        setPendingReveal(null);
        setCardFlipped(false);
        setNextSlotSeq((s) => s + 1);
        setRevealTone('neutral');
        setStreak(0);
        setTotalMult(1.0);
        setTrail([{ card: startCard }]);
        setReceipt(newReceipt);
        setActiveHandle(res.cardHandle);
        setPhase('playing');
        setProofStatus('encrypted');
        setProofLabel(`Sepolia #${res.gameId.toString()} · Strict Higher/Lower (ties lose)`);
        setBanner({
          tone: 'neutral',
          text: `Opening card ${rankLabel(startCard.rank)} · Call Higher or Lower (ties lose)`,
        });
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Failed to start Hi-Lo on Sepolia.';
        setLiveBusy(false);
        setProofStatus('idle');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const startCard = phase === 'idle' ? currentCard : drawRandomCard(currentCard.id);
    const newReceipt = placeWager(
      'hilo',
      cleanWager,
      'euint8',
      `Sealed Next Card vs ${rankLabel(startCard.rank)}${suitChar(startCard.suit)}`,
    );
    if (!newReceipt) return;

    liveGameIdRef.current = null;
    clearTimers();
    setCurrentCard(startCard);
    setPendingReveal(null);
    setCardFlipped(false);
    setNextSlotSeq((s) => s + 1);
    setRevealTone('neutral');
    setStreak(0);
    setTotalMult(1.0);
    setTrail([{ card: startCard }]);
    setReceipt(newReceipt);
    setActiveHandle(newReceipt.handle);
    setPhase('playing');
    setProofStatus('encrypted');
    setProofLabel('Next deck card sealed in euint8 · Make your Higher or Lower call');
    setBanner({
      tone: 'neutral',
      text: `Current card ${rankLabel(startCard.rank)} · Call Higher or Lower`,
    });
    playSfx('deal');
  };

  const handleGuess = async (dir: GuessDir) => {
    if (phase !== 'playing' || !receipt || liveBusy) return;
    setLiveError(null);
    clearTimers();

    const liveGameId = liveGameIdRef.current;
    if (liveGameId !== null) {
      setLiveBusy(true);
      setPhase('revealing');
      setProofStatus('decrypting');
      setProofLabel(`Submitting ${dir.toUpperCase()} call on Sepolia...`);
      playSfx('deal');
      try {
        const res = await liveHiLoGuess(casino, liveGameId, dir === 'higher', (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;

        const nextCard = cardFromAceLowCode(
          res.nextCardCode,
          `hilo-g-${liveGameId.toString()}-${streak + 1}`,
        );
        const won = res.isAlive;
        const nextStreak = streak + 1;
        const nextTotalMult = ONCHAIN_STREAK_MULT[Math.min(MAX_STREAK, nextStreak)];

        setPendingReveal(nextCard);
        setRevealTone(won ? 'win' : 'loss');
        setActiveHandle(res.nextCardHandle);

        const tFlip = window.setTimeout(() => {
          if (mountedRef.current) setCardFlipped(true);
        }, 35);

        const tResolve = window.setTimeout(() => {
          if (!mountedRef.current) return;
          setLiveBusy(false);
          if (won) {
            playSfx('reveal');
            setTrail((prev) => [...prev, { card: nextCard, guess: dir, won: true }].slice(-9));
            setStreak(nextStreak);
            setTotalMult(nextTotalMult);
            if (nextStreak >= MAX_STREAK) {
              setCurrentCard(nextCard);
              void runLiveCashOut(liveGameId, receipt, nextStreak, nextCard);
            } else {
              const tAdvance = window.setTimeout(() => {
                if (!mountedRef.current) return;
                setCurrentCard(nextCard);
                setPendingReveal(null);
                setCardFlipped(false);
                setNextSlotSeq((s) => s + 1);
                setRevealTone('neutral');
                setPhase('playing');
                setProofStatus('encrypted');
                setProofLabel(
                  `Sepolia #${liveGameId.toString()} · Step ${nextStreak}/${MAX_STREAK} cleared`,
                );
                setBanner({
                  tone: 'win',
                  text: `Correct (${rankLabel(nextCard.rank)}) · Multiplier ${nextTotalMult.toFixed(2)}x | Cash out or continue`,
                });
              }, 420);
              timersRef.current.push(tAdvance);
            }
          } else {
            liveGameIdRef.current = null;
            setTrail((prev) => [...prev, { card: nextCard, guess: dir, won: false }].slice(-9));
            setPhase('busted');
            setProofStatus('verified');
            setProofLabel(
              `Sepolia #${liveGameId.toString()} · Revealed ${rankLabel(nextCard.rank)} (Missed ${dir.toUpperCase()})`,
            );
            setBanner({
              tone: 'loss',
              text: `Missed! Revealed ${rankLabel(nextCard.rank)} against ${rankLabel(currentCard.rank)} · Round settled 0.00x`,
            });
            settleWager(
              'hilo',
              receipt.wager,
              0,
              'loss',
              {
                handle: res.nextCardHandle,
                roundId: receipt.roundId,
                fheType: 'euint8',
                secretLabel: `Hi-Lo Call (${dir.toUpperCase()} vs ${rankLabel(currentCard.rank)})`,
                decryptedValue: `Revealed ${rankLabel(nextCard.rank)}${suitChar(nextCard.suit)} | Streak ended at ${streak}`,
                txHash: res.txHash,
              },
              { txHash: res.txHash },
            );
          }
        }, 480);

        timersRef.current = [tFlip, tResolve];
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Hi-Lo guess failed on Sepolia.';
        setLiveBusy(false);
        setPhase('playing');
        setProofStatus('encrypted');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const nextCard = drawRandomCard(currentCard.id);
    const won = odds.checkWin(dir, nextCard.rank);
    const stepMult = dir === 'higher' ? odds.highMult : odds.lowMult;
    const nextTotalMult = Math.round(totalMult * stepMult * 100) / 100;
    const nextStreak = streak + 1;

    setPhase('revealing');
    setPendingReveal(nextCard);
    setRevealTone(won ? 'win' : 'loss');
    setProofStatus('decrypting');
    setProofLabel('Decrypting sealed euint8 card via Zama KMS...');
    playSfx('deal');

    const tFlip = window.setTimeout(() => {
      setCardFlipped(true);
    }, 35);

    const tResolve = window.setTimeout(() => {
      if (won) {
        playSfx('reveal');
        setTrail((prev) => [...prev, { card: nextCard, guess: dir, won: true }].slice(-9));
        setStreak(nextStreak);
        setTotalMult(nextTotalMult);

        if (nextStreak >= MAX_STREAK) {
          setCurrentCard(nextCard);
          finishCashOut(receipt, nextTotalMult, nextStreak, nextCard);
        } else {
          const tAdvance = window.setTimeout(() => {
            const nextHandle = generateCipherHandle(32);
            setCurrentCard(nextCard);
            setPendingReveal(null);
            setCardFlipped(false);
            setNextSlotSeq((s) => s + 1);
            setRevealTone('neutral');
            setActiveHandle(nextHandle);
            setPhase('playing');
            setProofStatus('encrypted');
            setProofLabel(`Step ${nextStreak}/${MAX_STREAK} cleared · Fresh next card sealed`);
            setBanner({
              tone: 'win',
              text: `Correct (${rankLabel(nextCard.rank)}) · Multiplier ${nextTotalMult.toFixed(2)}x | Cash out or continue`,
            });
          }, 420);
          timersRef.current.push(tAdvance);
        }
      } else {
        setTrail((prev) => [...prev, { card: nextCard, guess: dir, won: false }].slice(-9));
        setPhase('busted');
        setProofStatus('verified');
        setProofLabel(
          `KMS verified · Revealed ${rankLabel(nextCard.rank)} (Missed ${dir.toUpperCase()} call)`,
        );
        setBanner({
          tone: 'loss',
          text: `Missed! Revealed ${rankLabel(nextCard.rank)} against ${rankLabel(currentCard.rank)} · Round settled 0.00x`,
        });
        settleWager('hilo', receipt.wager, 0, 'loss', {
          handle: receipt.handle,
          fheType: 'euint8',
          secretLabel: `Hi-Lo Call (${dir.toUpperCase()} vs ${rankLabel(currentCard.rank)})`,
          decryptedValue: `Revealed ${rankLabel(nextCard.rank)}${suitChar(nextCard.suit)} | Streak ended at ${streak}`,
        });
      }
    }, 480);

    timersRef.current = [tFlip, tResolve];
  };

  const handleCashOut = async () => {
    if (phase !== 'playing' || !receipt || streak === 0 || liveBusy) return;
    const liveGameId = liveGameIdRef.current;
    if (liveGameId !== null) {
      await runLiveCashOut(liveGameId, receipt, streak, currentCard);
      return;
    }
    finishCashOut(receipt, totalMult, streak, currentCard);
  };

  const handleShuffleIdle = () => {
    if (phase === 'playing' || phase === 'revealing' || isLiveSepolia) return;
    setCurrentCard((prev) => drawRandomCard(prev.id));
    setPendingReveal(null);
    setCardFlipped(false);
    playSfx('deal');
  };

  const needsConnect = networkMode === 'sepolia' && !walletConnected;
  const sealedLiveBalance = isLiveSepolia && !balanceDecrypted;
  const isLocked = phase === 'playing' || phase === 'revealing' || liveBusy;
  const canBet =
    !isLocked &&
    wager >= game.minBet &&
    wager <= game.maxBet &&
    (needsConnect || sealedLiveBalance || wager <= balance);
  const maxAllowed = Math.min(balance, game.maxBet);

  const tableRows = useMemo<TableCardRow[]>(() => {
    const rows: TableCardRow[] = [
      {
        id: 'current',
        label: 'CURRENT',
        badge: `${rankLabel(currentCard.rank)}${suitGlyph(currentCard.suit)}`,
        cards: [
          {
            id: currentCard.id,
            rank: rankLabel(currentCard.rank),
            suit: currentCard.suit,
            hidden: false,
            highlight: phase === 'cashed' ? 'win' : undefined,
          },
        ],
        winner: phase === 'cashed',
        tone: phase === 'cashed' ? 'win' : 'gold',
      },
      {
        id: 'next',
        label: cardFlipped && pendingReveal ? 'REVEALED' : 'SEALED NEXT',
        badge:
          cardFlipped && pendingReveal
            ? `${rankLabel(pendingReveal.rank)}${suitGlyph(pendingReveal.suit)}`
            : 'euint8',
        cards: [
          {
            id: `hilo-next-slot-${nextSlotSeq}`,
            rank: pendingReveal ? rankLabel(pendingReveal.rank) : 'A',
            suit: pendingReveal ? pendingReveal.suit : 'spades',
            hidden: !cardFlipped || !pendingReveal,
            highlight:
              cardFlipped && pendingReveal
                ? revealTone === 'win'
                  ? 'win'
                  : revealTone === 'loss'
                    ? 'loss'
                    : undefined
                : undefined,
          },
        ],
        winner: cardFlipped && revealTone === 'win',
        tone:
          cardFlipped && pendingReveal
            ? revealTone === 'win'
              ? 'win'
              : revealTone === 'loss'
                ? 'loss'
                : 'neutral'
            : 'neutral',
      },
    ];

    // Show prior cards in the streak physically fanned along the upper emerald baize
    const priorTrail = trail.slice(0, -1).slice(-6);
    if (priorTrail.length > 0) {
      rows.push({
        id: 'trail',
        label: 'STREAK TRAIL',
        badge: `${streak} / ${MAX_STREAK}`,
        cards: priorTrail.map((item, idx) => ({
          id: `hilo-trail-${item.card.id}-${idx}`,
          rank: rankLabel(item.card.rank),
          suit: item.card.suit,
          hidden: false,
          highlight: item.won === true ? 'win' : item.won === false ? 'loss' : undefined,
          dimmed: item.won === false,
        })),
        tone: streak > 0 ? 'win' : 'neutral',
      });
    }

    return rows;
  }, [cardFlipped, currentCard, nextSlotSeq, pendingReveal, phase, revealTone, streak, trail]);

  return (
    <GameStageFrame
      gameId="hilo"
      activeHandle={activeHandle}
      proofStatus={proofStatus}
      proofLabel={proofLabel}
      controls={
        <div className="flex flex-col gap-3.5">
          <WagerAmountField
            value={wager}
            onChange={setWager}
            min={game.minBet}
            max={game.maxBet}
            disabled={isLocked}
          />

          {/* Quick Chips + Max */}
          <div className="grid grid-cols-5 gap-1.5">
            {QUICK_BETS.map((amt) => (
              <button
                key={amt}
                type="button"
                disabled={isLocked || (!sealedLiveBalance && !needsConnect && amt > balance)}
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
              disabled={isLocked || balance < game.minBet}
              onClick={() => {
                setWager(Math.floor(maxAllowed * 100) / 100);
                playSfx('click');
              }}
              className="h-8 sm:h-7 rounded-md bg-[#161920] hover:bg-[#1D212B] border border-white/[0.07] font-mono text-[12px] font-semibold text-[#E6B23C] transition-colors cursor-pointer disabled:opacity-40"
            >
              Max
            </button>
          </div>

          {/* Higher / Lower Direct Controls */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={phase !== 'playing'}
              onClick={() => handleGuess('higher')}
              className="flex flex-col items-center justify-center rounded-lg bg-[#181C24] disabled:opacity-40 border border-white/[0.1] hover:border-white/[0.2] py-2.5 px-2 transition-colors cursor-pointer active:scale-[0.98]"
            >
              <div className="flex items-center gap-1 font-display text-[14px] font-bold text-[#F4F5F7]">
                <ArrowUp strokeWidth={2.4} className="h-4 w-4" />
                <span>Higher</span>
              </div>
              <span className="mt-0.5 font-mono-num text-[12px] text-[#F4F5F7]">
                {odds.highMult.toFixed(2)}x · {odds.highChance.toFixed(0)}%
              </span>
            </button>

            <button
              type="button"
              disabled={phase !== 'playing'}
              onClick={() => handleGuess('lower')}
              className="flex flex-col items-center justify-center rounded-lg bg-[#181C24] disabled:opacity-40 border border-white/[0.1] hover:border-white/[0.2] py-2.5 px-2 transition-colors cursor-pointer active:scale-[0.98]"
            >
              <div className="flex items-center gap-1 font-display text-[14px] font-bold text-[#F4F5F7]">
                <ArrowDown strokeWidth={2.4} className="h-4 w-4" />
                <span>Lower</span>
              </div>
              <span className="mt-0.5 font-mono-num text-[12px] text-[#F4F5F7]">
                {odds.lowMult.toFixed(2)}x · {odds.lowChance.toFixed(0)}%
              </span>
            </button>
          </div>

          {/* Primary CTA */}
          {isLocked ? (
            <button
              type="button"
              disabled={phase !== 'playing' || streak === 0 || liveBusy}
              onClick={handleCashOut}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:bg-[#181C24] disabled:text-[#8E95A5] px-4 text-[15px] font-semibold text-[#0B0C0E] transition-colors cursor-pointer active:scale-[0.985]"
            >
              <span>
                {liveBusy
                  ? 'Confirming on Sepolia...'
                  : streak === 0
                    ? 'Call Higher or Lower'
                    : `Cash Out ${currentPayout.toFixed(2)} cUSDT`}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!canBet}
              onClick={handleStartHand}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 px-4 text-[15px] font-semibold text-[#0B0C0E] transition-colors cursor-pointer active:scale-[0.985]"
            >
              <span>
                {needsConnect
                  ? 'Connect Wallet to Deal'
                  : phase === 'idle'
                    ? 'Deal Encrypted Hand'
                    : 'Deal New Hand'}
              </span>
            </button>
          )}

          {liveError ? (
            <div className="rounded-lg bg-[#2A141A] border border-[#F2485B]/35 px-3 py-2 text-[12px] leading-snug text-[#FCA5A5] break-words [overflow-wrap:anywhere]">
              {liveError}
            </div>
          ) : null}

          {!isLocked && !isLiveSepolia ? (
            <button
              type="button"
              onClick={handleShuffleIdle}
              className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-[#161920] hover:bg-[#1D212B] border border-white/[0.08] text-[13px] font-semibold text-[#8E95A5] hover:text-[#F4F5F7] transition-colors cursor-pointer"
            >
              <RefreshCw strokeWidth={1.8} className="h-3.5 w-3.5" />
              <span>Skip Start Card ({rankLabel(currentCard.rank)})</span>
            </button>
          ) : null}

          {!needsConnect && !sealedLiveBalance && balance < game.minBet && !isLocked ? (
            <button
              type="button"
              onClick={() => openWalletDrawer('deposit')}
              className="w-full rounded-lg border border-white/[0.1] bg-[#181C24] px-3 py-2 text-[13px] font-semibold text-[#F4F5F7] hover:border-white/[0.2] transition-colors cursor-pointer"
            >
              Add cUSDT to play
            </button>
          ) : null}

          <div className="rounded-lg bg-[#12151B] border border-white/[0.06] p-3.5 space-y-2 text-[13px]">
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Active Multiplier</span>
              <span className="font-mono-num font-semibold text-[#E6B23C]">
                {totalMult.toFixed(2)}x
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Streak Progress</span>
              <span className="font-mono-num text-[#F4F5F7]">
                {streak} / {MAX_STREAK} Steps
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Card Scale</span>
              <span className="font-mono text-[12px] text-[#F4F5F7]">A (Low) to K (High)</span>
            </div>
          </div>
        </div>
      }
      stage={
        <div className="flex h-full w-full flex-col items-center justify-between gap-1.5 sm:gap-2 overflow-hidden px-2 py-2 sm:px-4 sm:py-3">
          {/* Top 8-Step Streak Ladder */}
          <div className="flex w-full max-w-[700px] shrink-0 items-center justify-between gap-1.5 sm:gap-2 rounded-lg bg-[#12151B] border border-white/[0.06] px-2 py-1 sm:px-3.5 sm:py-1.5">
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <span className="font-mono-num text-[12px] sm:text-[13px] font-bold text-[#E6B23C]">
                {totalMult.toFixed(2)}x
              </span>
            </div>

            <div className="grid flex-1 max-w-[440px] grid-cols-8 gap-0.5 sm:gap-1">
              {Array.from({ length: MAX_STREAK }, (_, i) => {
                const stepNum = i + 1;
                const cleared = stepNum <= streak;
                const active = stepNum === streak + 1 && isLocked;
                return (
                  <div
                    key={stepNum}
                    className={[
                      'flex h-5 sm:h-5.5 items-center justify-center rounded-md font-mono-num text-[10px] sm:text-[11px] font-bold border transition-all',
                      cleared
                        ? 'bg-[#181C24] border-white/[0.1] text-[#34D399]'
                        : active
                          ? 'bg-[#181C24] border-[#E6B23C]/70 text-[#F4F5F7]'
                          : 'bg-[#161920] border-white/[0.06] text-[#5C6372]',
                    ].join(' ')}
                  >
                    {stepNum}
                  </div>
                );
              })}
            </div>

            <span className="hidden sm:inline font-mono text-[11px] uppercase tracking-wider text-[#8E95A5] shrink-0">
              8-Step Ladder
            </span>
          </div>

          {/* Center Real-Time 3D PBR Hi-Lo Showcase Table */}
          <ThreeCardTableStage
            layout="showcase"
            tableVariant="hilo"
            rows={tableRows}
            potAmount={isLocked || phase === 'cashed' ? currentPayout : wager}
            potLabel={`${(isLocked || phase === 'cashed' ? currentPayout : wager).toFixed(2)} cUSDT`}
            outcome={phase === 'cashed' ? 'win' : phase === 'busted' ? 'loss' : null}
            className="min-h-0 flex-1 w-full"
            centerOverlay={
              <div className="pointer-events-auto mt-6 sm:mt-10 flex flex-col items-center gap-1.5 sm:gap-2">
                <button
                  type="button"
                  disabled={phase !== 'playing'}
                  onClick={() => handleGuess('higher')}
                  className="flex min-w-[100px] w-[100px] sm:min-w-[128px] sm:w-[132px] flex-col items-center rounded-lg bg-[#12161F]/92 disabled:opacity-45 border border-white/[0.14] hover:border-[#E6B23C]/75 px-1.5 py-1.5 sm:px-2.5 sm:py-2 backdrop-blur-xs transition-colors cursor-pointer active:scale-[0.97]"
                >
                  <div className="flex items-center gap-1 font-display text-[11.5px] sm:text-[13.5px] font-bold text-[#F4F5F7]">
                    <ArrowUp strokeWidth={2.5} className="h-3 w-3 sm:h-3.5 sm:w-3.5 text-[#E6B23C]" />
                    <span>HIGHER</span>
                  </div>
                  <span className="hidden sm:inline mt-0.5 font-mono text-[10.5px] text-[#8E95A5]">
                    {odds.highLabel}
                  </span>
                  <span className="mt-0.5 sm:mt-1 rounded bg-[#0B0C0E]/75 px-1 sm:px-1.5 py-0.5 font-mono-num text-[10px] sm:text-[11.5px] font-bold text-[#F4F5F7] whitespace-nowrap">
                    {odds.highMult.toFixed(2)}x · {odds.highChance.toFixed(0)}%
                  </span>
                </button>

                <button
                  type="button"
                  disabled={phase !== 'playing'}
                  onClick={() => handleGuess('lower')}
                  className="flex min-w-[100px] w-[100px] sm:min-w-[128px] sm:w-[132px] flex-col items-center rounded-lg bg-[#12161F]/92 disabled:opacity-45 border border-white/[0.14] hover:border-[#E6B23C]/75 px-1.5 py-1.5 sm:px-2.5 sm:py-2 backdrop-blur-xs transition-colors cursor-pointer active:scale-[0.97]"
                >
                  <div className="flex items-center gap-1 font-display text-[11.5px] sm:text-[13.5px] font-bold text-[#F4F5F7]">
                    <ArrowDown strokeWidth={2.5} className="h-3 w-3 sm:h-3.5 sm:w-3.5 text-[#E6B23C]" />
                    <span>LOWER</span>
                  </div>
                  <span className="hidden sm:inline mt-0.5 font-mono text-[10.5px] text-[#8E95A5]">
                    {odds.lowLabel}
                  </span>
                  <span className="mt-0.5 sm:mt-1 rounded bg-[#0B0C0E]/75 px-1 sm:px-1.5 py-0.5 font-mono-num text-[10px] sm:text-[11.5px] font-bold text-[#F4F5F7] whitespace-nowrap">
                    {odds.lowMult.toFixed(2)}x · {odds.lowChance.toFixed(0)}%
                  </span>
                </button>
              </div>
            }
          />

          {/* Compact Sculpted Outcome Plaque + Card Trail Footer */}
          <div className="flex w-full max-w-[700px] shrink-0 flex-col gap-1.5">
            <StageResultPlaque
              fullWidth
              tone={
                banner.tone === 'win'
                  ? 'win'
                  : banner.tone === 'loss'
                    ? 'loss'
                    : 'neutral'
              }
              eyebrow={
                banner.tone === 'win'
                  ? phase === 'cashed'
                    ? 'Cashed Out'
                    : 'Streak Hit'
                  : banner.tone === 'loss'
                    ? 'Missed'
                    : 'Hi-Lo Shoe'
              }
              headline={banner.text}
            />

            <div className="flex w-full min-w-0 items-center gap-1.5 sm:gap-2 rounded-lg bg-[#12151B] border border-white/[0.06] px-2.5 sm:px-3 py-1.5 overflow-hidden">
              <span className="font-mono text-[10px] sm:text-[11px] uppercase tracking-wider text-[#8E95A5] shrink-0">
                Card Trail
              </span>
              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {trail.length === 0 ? (
                  <span className="truncate font-mono text-[11px] sm:text-[12px] text-[#8E95A5]">
                    Deal hand to begin streak history
                  </span>
                ) : (
                  trail.map((item, idx) => {
                    const red = isRedSuit(item.card.suit);
                    return (
                      <div
                        key={`${item.card.id}-${idx}`}
                        className={[
                          'flex h-6 shrink-0 items-center gap-1 rounded-md px-2 border font-mono-num text-[11.5px] font-bold',
                          item.won === false
                            ? 'bg-[#F2EFE6] border-white/[0.06] text-[#F2485B] opacity-70'
                            : 'bg-[#F2EFE6] border-white/[0.06] text-[#141720]',
                        ].join(' ')}
                      >
                        <span
                          className={
                            item.won === false
                              ? 'text-[#F2485B]'
                              : red
                                ? 'text-[#B91C1C]'
                                : 'text-[#12151C]'
                          }
                        >
                          {rankLabel(item.card.rank)}
                        </span>
                        <SuitEmblem suit={item.card.suit} className="h-3 w-3" />
                        {item.won === true ? (
                          <Check strokeWidth={2.5} className="h-3 w-3 text-[#12A16A]" />
                        ) : item.won === false ? (
                          <X strokeWidth={2.5} className="h-3 w-3 text-[#F2485B]" />
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      }
    />
  );
}

export default HiLoGame;
