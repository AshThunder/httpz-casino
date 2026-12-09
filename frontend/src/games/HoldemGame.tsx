import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EyeOff } from 'lucide-react';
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
import type { Hex } from 'viem';
import {
  decodeCardAceHigh,
  liveHoldemCheckOrCall,
  liveHoldemCreate,
  liveHoldemDecryptBoardSlice,
  liveHoldemFold,
  liveHoldemRaise,
  liveHoldemSettleShowdown,
} from '@/lib/fhe';
import { useCasino, type WagerOutcome } from '@/store/casinoStore';
import {
  createDeck,
  formatCardShort,
  RANK_STRENGTH,
  shuffleDeck,
  type PlayingCard,
} from './StudioCard';

type Street = 'idle' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown' | 'folded';

interface EvalFiveResult {
  category: number; // 0 High Card .. 9 Royal Flush
  name: string;
  detail: string;
  tiebreakers: number[];
  cardIds: string[];
}

const RANK_LABEL: Record<number, string> = {
  14: 'Ace',
  13: 'King',
  12: 'Queen',
  11: 'Jack',
  10: '10',
  9: '9',
  8: '8',
  7: '7',
  6: '6',
  5: '5',
  4: '4',
  3: '3',
  2: '2',
};

function compareTuples(a: number[], b: number[]): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av > bv ? 1 : -1;
  }
  return 0;
}

function evaluateFiveCards(cards: PlayingCard[]): EvalFiveResult {
  const sorted = [...cards].sort((a, b) => RANK_STRENGTH[b.rank] - RANK_STRENGTH[a.rank]);
  const vals = sorted.map((c) => RANK_STRENGTH[c.rank]);
  const ids = sorted.map((c) => c.id);

  const isFlush = sorted.every((c) => c.suit === sorted[0].suit);

  const uniqueVals = Array.from(new Set(vals));
  let isStraight = false;
  let straightHigh = vals[0];
  if (uniqueVals.length === 5) {
    if (uniqueVals[0] - uniqueVals[4] === 4) {
      isStraight = true;
      straightHigh = uniqueVals[0];
    } else if (
      uniqueVals[0] === 14 &&
      uniqueVals[1] === 5 &&
      uniqueVals[2] === 4 &&
      uniqueVals[3] === 3 &&
      uniqueVals[4] === 2
    ) {
      isStraight = true;
      straightHigh = 5;
    }
  }

  const freq = new Map<number, number>();
  for (const v of vals) {
    freq.set(v, (freq.get(v) ?? 0) + 1);
  }
  const groups = Array.from(freq.entries()).sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return b[0] - a[0];
  });

  if (isFlush && isStraight) {
    if (straightHigh === 14) {
      return {
        category: 9,
        name: 'Royal Flush',
        detail: 'Royal Flush (A-K-Q-J-10)',
        tiebreakers: [9, 14],
        cardIds: ids,
      };
    }
    return {
      category: 8,
      name: 'Straight Flush',
      detail: `Straight Flush (${RANK_LABEL[straightHigh]} High)`,
      tiebreakers: [8, straightHigh],
      cardIds: ids,
    };
  }

  if (groups[0][1] === 4) {
    return {
      category: 7,
      name: 'Four of a Kind',
      detail: `Four of a Kind (${RANK_LABEL[groups[0][0]]}s)`,
      tiebreakers: [7, groups[0][0], groups[1][0]],
      cardIds: ids,
    };
  }

  if (groups[0][1] === 3 && groups[1][1] === 2) {
    return {
      category: 6,
      name: 'Full House',
      detail: `Full House (${RANK_LABEL[groups[0][0]]}s full of ${RANK_LABEL[groups[1][0]]}s)`,
      tiebreakers: [6, groups[0][0], groups[1][0]],
      cardIds: ids,
    };
  }

  if (isFlush) {
    return {
      category: 5,
      name: 'Flush',
      detail: `Flush (${RANK_LABEL[vals[0]]} High)`,
      tiebreakers: [5, ...vals],
      cardIds: ids,
    };
  }

  if (isStraight) {
    return {
      category: 4,
      name: 'Straight',
      detail: `Straight (${RANK_LABEL[straightHigh]} High)`,
      tiebreakers: [4, straightHigh],
      cardIds: ids,
    };
  }

  if (groups[0][1] === 3) {
    const kickers = groups.slice(1).map((g) => g[0]);
    return {
      category: 3,
      name: 'Three of a Kind',
      detail: `Three of a Kind (${RANK_LABEL[groups[0][0]]}s)`,
      tiebreakers: [3, groups[0][0], ...kickers],
      cardIds: ids,
    };
  }

  if (groups[0][1] === 2 && groups[1][1] === 2) {
    return {
      category: 2,
      name: 'Two Pair',
      detail: `Two Pair (${RANK_LABEL[groups[0][0]]}s & ${RANK_LABEL[groups[1][0]]}s)`,
      tiebreakers: [2, groups[0][0], groups[1][0], groups[2][0]],
      cardIds: ids,
    };
  }

  if (groups[0][1] === 2) {
    const kickers = groups.slice(1).map((g) => g[0]);
    return {
      category: 1,
      name: 'One Pair',
      detail: `Pair of ${RANK_LABEL[groups[0][0]]}s`,
      tiebreakers: [1, groups[0][0], ...kickers],
      cardIds: ids,
    };
  }

  return {
    category: 0,
    name: 'High Card',
    detail: `High Card (${RANK_LABEL[vals[0]]})`,
    tiebreakers: [0, ...vals],
    cardIds: ids,
  };
}

function evaluateBestHand(cards: PlayingCard[]): EvalFiveResult | null {
  if (cards.length < 5) return null;
  let best: EvalFiveResult | null = null;
  const n = cards.length;
  for (let a = 0; a < n - 4; a += 1) {
    for (let b = a + 1; b < n - 3; b += 1) {
      for (let c = b + 1; c < n - 2; c += 1) {
        for (let d = c + 1; d < n - 1; d += 1) {
          for (let e = d + 1; e < n; e += 1) {
            const candidate = evaluateFiveCards([
              cards[a],
              cards[b],
              cards[c],
              cards[d],
              cards[e],
            ]);
            if (!best || compareTuples(candidate.tiebreakers, best.tiebreakers) > 0) {
              best = candidate;
            }
          }
        }
      }
    }
  }
  return best;
}

function describePreflop(hole: PlayingCard[]): string {
  if (hole.length !== 2) return '';
  const v0 = RANK_STRENGTH[hole[0].rank];
  const v1 = RANK_STRENGTH[hole[1].rank];
  const hi = Math.max(v0, v1);
  const lo = Math.min(v0, v1);
  if (hi === lo) return `Pocket ${RANK_LABEL[hi]}s`;
  const suited = hole[0].suit === hole[1].suit ? 'Suited ' : '';
  return `${suited}${RANK_LABEL[hi]}-${RANK_LABEL[lo]} High`;
}

function scoreRivalStrength(hole: PlayingCard[], visibleBoard: PlayingCard[]): number {
  if (visibleBoard.length >= 3) {
    const evalRes = evaluateBestHand([...hole, ...visibleBoard]);
    if (!evalRes) return 0.35;
    const baseByCat = [0.22, 0.52, 0.72, 0.82, 0.88, 0.92, 0.96, 0.99, 1.0, 1.0];
    return baseByCat[evalRes.category] ?? 0.4;
  }
  const v0 = RANK_STRENGTH[hole[0].rank];
  const v1 = RANK_STRENGTH[hole[1].rank];
  const suited = hole[0].suit === hole[1].suit ? 0.08 : 0;
  if (v0 === v1) return Math.min(0.95, 0.55 + (v0 / 14) * 0.38);
  return Math.min(0.85, ((v0 + v1) / 28) * 0.68 + suited);
}

const STREETS_ORDER: readonly Street[] = ['preflop', 'flop', 'turn', 'river'] as const;

export function HoldemGame() {
  const casino = useCasino();
  const {
    balance,
    balanceDecrypted,
    networkMode,
    walletConnected,
    walletAddress,
    isLiveSepolia,
    placeWager,
    settleWager,
    playSfx,
    formatCUSDT,
    openConnectModal,
  } = casino;

  const [ante, setAnte] = useState<number>(25);
  const [raisePreset, setRaisePreset] = useState<'1x' | '2x' | 'pot'>('1x');

  const [street, setStreet] = useState<Street>('idle');
  const [pot, setPot] = useState<number>(0);
  const [playerCommitted, setPlayerCommitted] = useState<number>(0);
  const [toCall, setToCall] = useState<number>(0);
  const [waitingRival, setWaitingRival] = useState<boolean>(false);
  const [rivalActionNote, setRivalActionNote] = useState<string>('');

  const [playerHole, setPlayerHole] = useState<PlayingCard[]>([]);
  const [rivalHole, setRivalHole] = useState<PlayingCard[]>([]);
  const [board, setBoard] = useState<PlayingCard[]>([]);
  const [revealedBoardCount, setRevealedBoardCount] = useState<number>(0);

  const [showdownResult, setShowdownResult] = useState<{
    winner: 'player' | 'rival' | 'split';
    playerRank: string;
    rivalRank: string;
    payout: number;
    winningCardIds: Set<string>;
  } | null>(null);
  const [foldBanner, setFoldBanner] = useState<{
    whoFolded: 'player' | 'rival';
    payout: number;
  } | null>(null);

  const [activeHandle, setActiveHandle] = useState<string | null>(null);
  const [proofStatus, setProofStatus] = useState<StageProofStatus>('idle');
  const [proofLabel, setProofLabel] = useState<string>(
    'Private hole cards ACL-scoped strictly to each seat until showdown',
  );
  const [liveError, setLiveError] = useState<string | null>(null);

  const timerRef = useRef<number | null>(null);
  const liveTableIdRef = useRef<bigint | null>(null);
  const liveRoundIdRef = useRef<string | undefined>(undefined);
  const liveBoardHandlesRef = useRef<Hex[]>([]);
  const mountedRef = useRef<boolean>(true);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
    };
  }, [clearTimer]);

  const needsConnect = networkMode === 'sepolia' && !walletConnected;
  const sealedLiveBalance = isLiveSepolia && !balanceDecrypted;

  const visibleBoard = useMemo(
    () => board.slice(0, revealedBoardCount),
    [board, revealedBoardCount],
  );

  const playerLiveEval = useMemo(() => {
    if (playerHole.length !== 2) return null;
    if (visibleBoard.length >= 3) {
      return evaluateBestHand([...playerHole, ...visibleBoard]);
    }
    return null;
  }, [playerHole, visibleBoard]);

  const raiseAmount = useMemo(() => {
    const base = Math.max(10, ante);
    const desired =
      raisePreset === '1x'
        ? base
        : raisePreset === '2x'
          ? base * 2
          : Math.max(base, Math.round(pot / 2));
    const rounded = Math.round(desired * 100) / 100;
    return sealedLiveBalance ? rounded : Math.min(balance, rounded);
  }, [ante, balance, pot, raisePreset, sealedLiveBalance]);

  const runShowdown = useCallback(
    (
      pHole: PlayingCard[],
      rHole: PlayingCard[],
      fullBoard: PlayingCard[],
      finalPot: number,
      committed: number,
      handle: string,
    ) => {
      setRevealedBoardCount(5);
      setStreet('showdown');
      setWaitingRival(false);
      setToCall(0);
      setProofStatus('decrypting');
      setProofLabel('Showdown! Decrypting house hole cards via Zama KMS...');

      timerRef.current = window.setTimeout(() => {
        const pBest = evaluateBestHand([...pHole, ...fullBoard]);
        const rBest = evaluateBestHand([...rHole, ...fullBoard]);
        if (!pBest || !rBest) return;

        const cmp = compareTuples(pBest.tiebreakers, rBest.tiebreakers);
        const winner: 'player' | 'rival' | 'split' =
          cmp > 0 ? 'player' : cmp < 0 ? 'rival' : 'split';
        const payout =
          winner === 'player'
            ? Math.round(finalPot * 100) / 100
            : winner === 'split'
              ? Math.round((finalPot / 2) * 100) / 100
              : 0;
        const outcome: WagerOutcome =
          winner === 'player' ? 'win' : winner === 'split' ? 'push' : 'loss';

        const winningIds = new Set<string>(
          winner === 'player'
            ? pBest.cardIds
            : winner === 'rival'
              ? rBest.cardIds
              : [...pBest.cardIds, ...rBest.cardIds],
        );

        setShowdownResult({
          winner,
          playerRank: pBest.detail,
          rivalRank: rBest.detail,
          payout,
          winningCardIds: winningIds,
        });
        setProofStatus('verified');
        setProofLabel(`Showdown verified: You (${pBest.name}) vs House (${rBest.name})`);
        playSfx('reveal');

        settleWager('holdem', committed, payout, outcome, {
          handle,
          fheType: 'euint8[2]',
          secretLabel: "Hold'em 7-Card Showdown",
          decryptedValue: `You [${pHole.map(formatCardShort).join(' ')}] ${pBest.name} vs House [${rHole.map(formatCardShort).join(' ')}] ${rBest.name}`,
        });
      }, 360);
    },
    [playSfx, settleWager],
  );

  const advanceStreet = useCallback(
    (
      currentStreet: Street,
      pHole: PlayingCard[],
      rHole: PlayingCard[],
      fullBoard: PlayingCard[],
      nextPot: number,
      committed: number,
      handle: string,
    ) => {
      if (currentStreet === 'preflop') {
        setStreet('flop');
        setRevealedBoardCount(3);
        setToCall(0);
        setRivalActionNote('Flop dealt');
        playSfx('deal');
      } else if (currentStreet === 'flop') {
        setStreet('turn');
        setRevealedBoardCount(4);
        setToCall(0);
        setRivalActionNote('Turn dealt');
        playSfx('deal');
      } else if (currentStreet === 'turn') {
        setStreet('river');
        setRevealedBoardCount(5);
        setToCall(0);
        setRivalActionNote('River dealt');
        playSfx('deal');
      } else {
        runShowdown(pHole, rHole, fullBoard, nextPot, committed, handle);
      }
    },
    [playSfx, runShowdown],
  );

  const syncLiveStreet = useCallback(
    async (
      tableId: bigint,
      onChainStreet: number,
      hasPendingCall: boolean,
      currentBoard: PlayingCard[],
      currentRevealedCount: number,
      finalPot: number,
      committed: number,
      handle: string,
    ) => {
      const handles = liveBoardHandlesRef.current;
      const tag = tableId.toString();

      // Street enum: 2=PreFlop, 3=Flop, 4=Turn, 5=River, 6=Showdown, 7=Settled
      if (onChainStreet >= 6) {
        setProofStatus('decrypting');
        setProofLabel('Showdown! Polling Zama KMS for 9-card reveal...');
        const rev = await liveHoldemSettleShowdown(casino, tableId, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;

        const fullBoard: PlayingCard[] = rev.board.map((c, idx) => ({
          id: `he-live-b-${tag}-${idx}`,
          ...decodeCardAceHigh(c),
        }));
        const realP1: PlayingCard[] = [
          { id: `he-live-p-${tag}-0`, ...decodeCardAceHigh(rev.p1Hole[0]) },
          { id: `he-live-p-${tag}-1`, ...decodeCardAceHigh(rev.p1Hole[1]) },
        ];
        const realP2: PlayingCard[] = [
          { id: `he-live-r-${tag}-0`, ...decodeCardAceHigh(rev.p2Hole[0]) },
          { id: `he-live-r-${tag}-1`, ...decodeCardAceHigh(rev.p2Hole[1]) },
        ];
        const pBest = evaluateBestHand([...realP1, ...fullBoard]);
        const rBest = evaluateBestHand([...realP2, ...fullBoard]);

        const winner: 'player' | 'rival' | 'split' = rev.isTie
          ? 'split'
          : walletAddress && rev.winner.toLowerCase() === walletAddress.toLowerCase()
            ? 'player'
            : pBest && rBest && !walletAddress
              ? compareTuples(pBest.tiebreakers, rBest.tiebreakers) > 0
                ? 'player'
                : compareTuples(pBest.tiebreakers, rBest.tiebreakers) < 0
                  ? 'rival'
                  : 'split'
              : 'rival';

        const payout =
          winner === 'player'
            ? Math.round(finalPot * 100) / 100
            : winner === 'split'
              ? Math.round((finalPot / 2) * 100) / 100
              : 0;
        const outcome: WagerOutcome =
          winner === 'player' ? 'win' : winner === 'split' ? 'push' : 'loss';
        const winningIds = new Set<string>(
          winner === 'player'
            ? (pBest?.cardIds ?? [])
            : winner === 'rival'
              ? (rBest?.cardIds ?? [])
              : [...(pBest?.cardIds ?? []), ...(rBest?.cardIds ?? [])],
        );

        const rId = liveRoundIdRef.current;
        liveTableIdRef.current = null;
        liveRoundIdRef.current = undefined;
        liveBoardHandlesRef.current = [];

        setBoard(fullBoard);
        setPlayerHole(realP1);
        setRivalHole(realP2);
        setRevealedBoardCount(5);
        setStreet('showdown');
        setWaitingRival(false);
        setToCall(0);
        setShowdownResult({
          winner,
          playerRank: pBest?.detail ?? 'Evaluated on-chain',
          rivalRank: rBest?.detail ?? 'Evaluated on-chain',
          payout,
          winningCardIds: winningIds,
        });
        setProofStatus('verified');
        setProofLabel(
          `Sepolia #${tag} · Showdown verified: You (${pBest?.name ?? 'Hand'}) vs House (${rBest?.name ?? 'Hand'})`,
        );
        playSfx('reveal');

        settleWager(
          'holdem',
          committed,
          payout,
          outcome,
          {
            handle,
            roundId: rId,
            fheType: 'euint8[2]',
            secretLabel: "Hold'em 7-Card Showdown",
            decryptedValue: `You [${realP1.map(formatCardShort).join(' ')}] ${pBest?.name ?? ''} vs House [${realP2.map(formatCardShort).join(' ')}] ${rBest?.name ?? ''}`,
            txHash: rev.revealTxHash,
            proofSignature: rev.proofSignature,
          },
          { txHash: rev.revealTxHash },
        );
        return;
      }

      const targetCount =
        onChainStreet === 3 ? 3 : onChainStreet === 4 ? 4 : onChainStreet === 5 ? 5 : 0;
      const nextBoard = [...currentBoard];
      if (targetCount > currentRevealedCount && handles.length >= targetCount) {
        const sliceHandles = handles.slice(currentRevealedCount, targetCount);
        const label =
          onChainStreet === 3 ? 'Flop' : onChainStreet === 4 ? 'Turn' : 'River';
        setProofStatus('decrypting');
        const codes = await liveHoldemDecryptBoardSlice(casino, sliceHandles, label, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;
        codes.forEach((code, offset) => {
          const idx = currentRevealedCount + offset;
          nextBoard[idx] = {
            id: `he-live-b-${tag}-${idx}`,
            ...decodeCardAceHigh(code),
          };
        });
        setBoard(nextBoard);
        setRevealedBoardCount(targetCount);
        playSfx('deal');
      }

      const uiStreet: Street =
        onChainStreet === 3
          ? 'flop'
          : onChainStreet === 4
            ? 'turn'
            : onChainStreet === 5
              ? 'river'
              : 'preflop';
      setStreet(uiStreet);
      setToCall(hasPendingCall ? ante : 0);
      setWaitingRival(false);
      setRivalActionNote(
        uiStreet === 'flop'
          ? 'Flop dealt (KMS)'
          : uiStreet === 'turn'
            ? 'Turn dealt (KMS)'
            : uiStreet === 'river'
              ? 'River dealt (KMS)'
              : 'Action matched',
      );
      setProofStatus('encrypted');
      setProofLabel(
        `Sepolia #${tag} · ${uiStreet.toUpperCase()} · House hole cards remain ACL-sealed`,
      );
    },
    [ante, casino, playSfx, settleWager, walletAddress],
  );

  const handleDeal = async () => {
    if (waitingRival || (street !== 'idle' && street !== 'showdown' && street !== 'folded')) {
      return;
    }
    if (networkMode === 'sepolia' && !walletConnected) {
      openConnectModal("Create a gas-free wallet or connect MetaMask to play Hold'em on Sepolia.");
      return;
    }
    const cleanAnte = Math.round(ante * 100) / 100;
    if (cleanAnte < 10 || cleanAnte > 2500 || (!sealedLiveBalance && cleanAnte > balance)) return;
    setLiveError(null);
    clearTimer();

    if (isLiveSepolia) {
      setWaitingRival(true);
      setShowdownResult(null);
      setFoldBanner(null);
      setRevealedBoardCount(0);
      setProofStatus('encrypted');
      setProofLabel("Dealing ACL-private HeadsUpHoldem table on Sepolia...");
      playSfx('deal');
      try {
        const res = await liveHoldemCreate(casino, cleanAnte, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;
        const receipt = placeWager(
          'holdem',
          cleanAnte,
          'euint8[2]',
          "Hold'em Private Hole Cards (euint8[2])",
          { handle: res.anteHandle, txHash: res.txHash, skipBalanceCheck: true },
        );
        if (!receipt) {
          setWaitingRival(false);
          return;
        }
        const tag = res.tableId.toString();
        const pHole: PlayingCard[] = [
          { id: `he-live-p-${tag}-0`, ...decodeCardAceHigh(res.playerHole[0]) },
          { id: `he-live-p-${tag}-1`, ...decodeCardAceHigh(res.playerHole[1]) },
        ];
        const rPlaceholders: PlayingCard[] = [
          { id: `he-live-r-sealed-${tag}-0`, rank: 'K', suit: 'spades' },
          { id: `he-live-r-sealed-${tag}-1`, rank: 'A', suit: 'spades' },
        ];
        liveTableIdRef.current = res.tableId;
        liveRoundIdRef.current = receipt.roundId;
        liveBoardHandlesRef.current = res.boardHandles;
        setActiveHandle(res.anteHandle);
        setPlayerHole(pHole);
        setRivalHole(rPlaceholders);
        setBoard([]);
        setRevealedBoardCount(0);
        setPot(Math.round(cleanAnte * 2 * 100) / 100);
        setPlayerCommitted(cleanAnte);
        setToCall(0);
        setWaitingRival(false);
        setRivalActionNote('Matched blind (soloMode)');
        setStreet('preflop');
        setProofStatus('encrypted');
        setProofLabel(`Sepolia #${tag} · Your 2 hole cards decrypted via EIP-712 · House sealed`);
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : "Failed to deal Hold'em on Sepolia.";
        setWaitingRival(false);
        setProofStatus('idle');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const receipt = placeWager(
      'holdem',
      cleanAnte,
      'euint8[2]',
      "Hold'em Private Hole Cards (euint8[2])",
    );
    if (!receipt) return;

    liveTableIdRef.current = null;
    liveRoundIdRef.current = undefined;
    liveBoardHandlesRef.current = [];
    const deck = shuffleDeck(createDeck(1));
    const pHole = deck.slice(0, 2);
    const rHole = deck.slice(2, 4);
    const fullBoard = deck.slice(4, 9);

    setActiveHandle(receipt.handle);
    setPlayerHole(pHole);
    setRivalHole(rHole);
    setBoard(fullBoard);
    setRevealedBoardCount(0);
    setPot(Math.round(receipt.wager * 2 * 100) / 100);
    setPlayerCommitted(receipt.wager);
    setToCall(0);
    setWaitingRival(false);
    setRivalActionNote('Matched blind');
    setShowdownResult(null);
    setFoldBanner(null);
    setStreet('preflop');
    setProofStatus('encrypted');
    setProofLabel('Your 2 hole cards ACL-decrypted · House hole cards sealed in euint8[2]');
    playSfx('deal');
  };

  const handleCheck = async () => {
    if (waitingRival || toCall > 0 || !activeHandle) return;
    if (street !== 'preflop' && street !== 'flop' && street !== 'turn' && street !== 'river') {
      return;
    }
    setLiveError(null);

    const liveTableId = liveTableIdRef.current;
    if (liveTableId !== null) {
      setWaitingRival(true);
      setRivalActionNote('Confirming on Sepolia...');
      playSfx('click');
      try {
        const res = await liveHoldemCheckOrCall(casino, liveTableId, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;
        await syncLiveStreet(
          liveTableId,
          res.street,
          res.hasPendingCall,
          board,
          revealedBoardCount,
          pot,
          playerCommitted,
          activeHandle,
        );
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Check failed on Sepolia.';
        setWaitingRival(false);
        setProofStatus('encrypted');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    setWaitingRival(true);
    setRivalActionNote('Thinking...');
    playSfx('click');

    const boardCount = street === 'preflop' ? 0 : street === 'flop' ? 3 : street === 'turn' ? 4 : 5;
    const strength = scoreRivalStrength(rivalHole, board.slice(0, boardCount));
    const wantsBet = (strength > 0.62 || Math.random() < 0.18) && balance >= ante;

    timerRef.current = window.setTimeout(() => {
      setWaitingRival(false);
      if (wantsBet) {
        const betSize = Math.min(balance, Math.max(10, ante));
        const nextPot = Math.round((pot + betSize) * 100) / 100;
        setPot(nextPot);
        setToCall(betSize);
        setRivalActionNote(`Bet +${formatCUSDT(betSize)} cUSDT`);
        playSfx('chip');
      } else {
        setRivalActionNote('Checked');
        advanceStreet(street, playerHole, rivalHole, board, pot, playerCommitted, activeHandle);
      }
    }, 620);
  };

  const handleCall = async () => {
    if (waitingRival || toCall <= 0 || !activeHandle) return;
    if (!sealedLiveBalance && balance < toCall) return;
    setLiveError(null);

    const liveTableId = liveTableIdRef.current;
    if (liveTableId !== null) {
      setWaitingRival(true);
      setRivalActionNote('Calling on Sepolia...');
      playSfx('chip');
      try {
        const res = await liveHoldemCheckOrCall(casino, liveTableId, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;
        const nextPot = Math.round((pot + toCall) * 100) / 100;
        const nextCommitted = Math.round((playerCommitted + toCall) * 100) / 100;
        setPot(nextPot);
        setPlayerCommitted(nextCommitted);
        await syncLiveStreet(
          liveTableId,
          res.street,
          res.hasPendingCall,
          board,
          revealedBoardCount,
          nextPot,
          nextCommitted,
          activeHandle,
        );
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Call failed on Sepolia.';
        setWaitingRival(false);
        setProofStatus('encrypted');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const callReceipt = placeWager(
      'holdem',
      toCall,
      'euint8[2]',
      `Hold'em ${street.toUpperCase()} Call`,
    );
    if (!callReceipt) return;

    const nextPot = Math.round((pot + toCall) * 100) / 100;
    const nextCommitted = Math.round((playerCommitted + toCall) * 100) / 100;
    setPot(nextPot);
    setPlayerCommitted(nextCommitted);
    setToCall(0);
    setRivalActionNote('Call matched');
    advanceStreet(street, playerHole, rivalHole, board, nextPot, nextCommitted, activeHandle);
  };

  const handleRaise = async () => {
    if (waitingRival || !activeHandle) return;
    if (street !== 'preflop' && street !== 'flop' && street !== 'turn' && street !== 'river') {
      return;
    }
    const totalPutIn = Math.round((toCall + raiseAmount) * 100) / 100;
    if (totalPutIn <= 0 || (!sealedLiveBalance && totalPutIn > balance)) return;
    setLiveError(null);

    const liveTableId = liveTableIdRef.current;
    if (liveTableId !== null) {
      setWaitingRival(true);
      setRivalActionNote('Encrypting Raise on Sepolia...');
      playSfx('chip');
      try {
        const res = await liveHoldemRaise(casino, liveTableId, raiseAmount, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;
        // In soloMode=true the house matches player raise into pot on-chain
        const nextCommitted = Math.round((playerCommitted + totalPutIn) * 100) / 100;
        const nextPot = Math.round((pot + totalPutIn + raiseAmount) * 100) / 100;
        setPlayerCommitted(nextCommitted);
        setPot(nextPot);
        setToCall(0);
        await syncLiveStreet(
          liveTableId,
          res.street,
          res.hasPendingCall,
          board,
          revealedBoardCount,
          nextPot,
          nextCommitted,
          activeHandle,
        );
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Raise failed on Sepolia.';
        setWaitingRival(false);
        setProofStatus('encrypted');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const raiseReceipt = placeWager(
      'holdem',
      totalPutIn,
      'euint8[2]',
      `Hold'em ${street.toUpperCase()} Raise`,
    );
    if (!raiseReceipt) return;

    const nextPot = Math.round((pot + totalPutIn) * 100) / 100;
    const nextCommitted = Math.round((playerCommitted + totalPutIn) * 100) / 100;
    setPot(nextPot);
    setPlayerCommitted(nextCommitted);
    setToCall(0);
    setWaitingRival(true);
    setRivalActionNote('Considering raise...');

    const boardCount = street === 'preflop' ? 0 : street === 'flop' ? 3 : street === 'turn' ? 4 : 5;
    const strength = scoreRivalStrength(rivalHole, board.slice(0, boardCount));

    timerRef.current = window.setTimeout(() => {
      setWaitingRival(false);
      if (strength < 0.34 && Math.random() < 0.65) {
        setStreet('folded');
        setFoldBanner({ whoFolded: 'rival', payout: nextPot });
        setRivalActionNote('Folded (Cards Sealed)');
        setProofStatus('encrypted');
        setProofLabel('House folded · House hole cards stay encrypted forever (Zero KMS Reveal)');
        settleWager('holdem', nextCommitted, nextPot, 'win', {
          handle: activeHandle,
          fheType: 'euint8[2]',
          secretLabel: 'House Fold Pot Settlement',
          decryptedValue: `House folded on ${street.toUpperCase()} - House hole cards remained sealed (+${nextPot.toFixed(2)} cUSDT)`,
        });
        return;
      }

      const afterCallPot = Math.round((nextPot + raiseAmount) * 100) / 100;
      setPot(afterCallPot);
      setRivalActionNote(`Called +${formatCUSDT(raiseAmount)}`);
      playSfx('chip');
      advanceStreet(
        street,
        playerHole,
        rivalHole,
        board,
        afterCallPot,
        nextCommitted,
        activeHandle,
      );
    }, 680);
  };

  const handleFold = async () => {
    if (waitingRival || !activeHandle) return;
    if (street !== 'preflop' && street !== 'flop' && street !== 'turn' && street !== 'river') {
      return;
    }
    setLiveError(null);
    clearTimer();

    const liveTableId = liveTableIdRef.current;
    if (liveTableId !== null) {
      setWaitingRival(true);
      setRivalActionNote('Folding on Sepolia...');
      try {
        const foldTxHash = await liveHoldemFold(casino, liveTableId, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;
        const rId = liveRoundIdRef.current;
        liveTableIdRef.current = null;
        liveRoundIdRef.current = undefined;
        liveBoardHandlesRef.current = [];
        setWaitingRival(false);
        setStreet('folded');
        setToCall(0);
        setFoldBanner({ whoFolded: 'player', payout: 0 });
        setRivalActionNote('Scooped pot (Sealed)');
        setProofStatus('encrypted');
        setProofLabel(
          `Sepolia #${liveTableId.toString()} · Folded (Zero KMS reveal, sealed forever)`,
        );
        settleWager(
          'holdem',
          playerCommitted,
          0,
          'loss',
          {
            handle: activeHandle,
            roundId: rId,
            fheType: 'euint8[2]',
            secretLabel: 'Sealed Fold Settlement',
            decryptedValue: `Folded on ${street.toUpperCase()} - Unrevealed hole cards stay permanently sealed`,
            txHash: foldTxHash,
          },
          { txHash: foldTxHash },
        );
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Fold failed on Sepolia.';
        setWaitingRival(false);
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    setStreet('folded');
    setToCall(0);
    setFoldBanner({ whoFolded: 'player', payout: 0 });
    setRivalActionNote('Scooped pot (Sealed)');
    setProofStatus('encrypted');
    setProofLabel('You folded · Both hole hands stay encrypted forever (Zero KMS Reveal)');

    settleWager('holdem', playerCommitted, 0, 'loss', {
      handle: activeHandle,
      fheType: 'euint8[2]',
      secretLabel: 'Sealed Fold Settlement',
      decryptedValue: `Folded on ${street.toUpperCase()} - Unrevealed hole cards stay permanently sealed`,
    });
  };

  const isLiveHand =
    street === 'preflop' || street === 'flop' || street === 'turn' || street === 'river';
  const rivalRevealed = street === 'showdown';
  const sealedForever = street === 'folded';

  const tableRows = useMemo<TableCardRow[]>(() => {
    const rivalCards: TableCardItem[] = [0, 1].map((idx) => {
      const c = rivalHole[idx];
      if (!c) {
        return {
          id: `he-r-idle-${idx}`,
          rank: 'K',
          suit: 'spades',
          hidden: true,
        };
      }
      const isWinCard =
        Boolean(showdownResult?.winningCardIds.has(c.id)) &&
        showdownResult?.winner !== 'player';
      return {
        id: c.id,
        rank: c.rank,
        suit: c.suit,
        hidden: !rivalRevealed,
        highlight: isWinCard ? 'gold' : undefined,
        dimmed: foldBanner?.whoFolded === 'rival',
      };
    });

    const boardCards: TableCardItem[] = [0, 1, 2, 3, 4].map((idx) => {
      const c = idx < revealedBoardCount ? board[idx] : null;
      const slotLabel = idx < 3 ? 'FLOP' : idx === 3 ? 'TURN' : 'RIVER';
      if (!c) {
        return {
          id: `he-board-slot-${idx}`,
          rank: 'A',
          suit: 'spades',
          placeholder: true,
          placeholderLabel: slotLabel,
        };
      }
      const inWinningFive = Boolean(showdownResult?.winningCardIds.has(c.id));
      return {
        id: c.id,
        rank: c.rank,
        suit: c.suit,
        hidden: false,
        highlight: inWinningFive
          ? showdownResult?.winner === 'player'
            ? 'win'
            : 'gold'
          : undefined,
      };
    });

    const playerCards: TableCardItem[] =
      playerHole.length === 2
        ? playerHole.map((card) => {
            const isWin =
              Boolean(showdownResult?.winningCardIds.has(card.id)) &&
              showdownResult?.winner === 'player';
            return {
              id: card.id,
              rank: card.rank,
              suit: card.suit,
              hidden: false,
              highlight: isWin ? 'win' : undefined,
              dimmed: foldBanner?.whoFolded === 'player',
            };
          })
        : [0, 1].map((idx) => ({
            id: `he-p-idle-${idx}`,
            rank: 'A',
            suit: 'hearts',
            hidden: true,
          }));

    return [
      {
        id: 'rival',
        label: 'HOUSE DEALER',
        badge: showdownResult
          ? showdownResult.rivalRank
          : rivalActionNote || (sealedForever ? 'SEALED FOREVER' : 'ACL SEALED'),
        subBadge:
          !rivalRevealed && rivalHole.length === 2
            ? sealedForever
              ? 'ZERO REVEAL'
              : 'euint8[2]'
            : undefined,
        cards: rivalCards,
        winner: showdownResult?.winner === 'rival',
        tone: showdownResult?.winner === 'rival' ? 'gold' : 'neutral',
        slotCount: 2,
      },
      {
        id: 'board',
        label: 'COMMUNITY BOARD',
        badge: street === 'idle' ? '5 CARDS' : street.toUpperCase(),
        cards: boardCards,
        tone: 'neutral',
        slotCount: 5,
      },
      {
        id: 'player',
        label: 'YOUR HAND',
        badge: showdownResult
          ? showdownResult.playerRank
          : playerHole.length === 2
            ? playerLiveEval
              ? playerLiveEval.detail
              : describePreflop(playerHole)
            : 'PRIVATE · ACL',
        cards: playerCards,
        winner: showdownResult?.winner === 'player' || foldBanner?.whoFolded === 'rival',
        tone:
          showdownResult?.winner === 'player' || foldBanner?.whoFolded === 'rival'
            ? 'win'
            : showdownResult?.winner === 'rival'
              ? 'loss'
              : 'neutral',
        slotCount: 2,
      },
    ];
  }, [
    board,
    foldBanner?.whoFolded,
    playerHole,
    playerLiveEval,
    revealedBoardCount,
    rivalActionNote,
    rivalHole,
    rivalRevealed,
    sealedForever,
    showdownResult,
    street,
  ]);

  return (
    <GameStageFrame
      gameId="holdem"
      activeHandle={activeHandle}
      proofStatus={proofStatus}
      proofLabel={proofLabel}
      stageHeaderRight={
        <div className="hidden sm:flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#12151B] px-2 py-1">
          {STREETS_ORDER.map((s) => {
            const active = street === s;
            return (
              <span
                key={s}
                className={[
                  'rounded-md px-2 py-0.5 font-mono text-[10.5px] font-semibold uppercase',
                  active
                    ? 'border border-[#E6B23C]/60 bg-[#181C24] text-[#E6B23C]'
                    : 'text-[#5C6372]',
                ].join(' ')}
              >
                {s === 'preflop' ? 'Pre' : s}
              </span>
            );
          })}
        </div>
      }
      controls={
        <div className="flex h-full flex-col justify-between gap-3">
          <div className="space-y-3">
            <WagerAmountField
              value={ante}
              onChange={setAnte}
              min={10}
              max={2500}
              disabled={isLiveHand}
              label="Blind Ante"
            />
            <div className="grid grid-cols-5 gap-1.5">
              {[10, 25, 50, 100].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  disabled={isLiveHand || waitingRival || (!sealedLiveBalance && !needsConnect && balance < amt)}
                  onClick={() => {
                    setAnte(amt);
                    playSfx('click');
                  }}
                  className="h-8 sm:h-7 rounded-md bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] font-mono-num text-[12px] font-semibold text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-40"
                >
                  {amt}
                </button>
              ))}
              <button
                type="button"
                disabled={isLiveHand || balance < 10}
                onClick={() => {
                  setAnte(Math.min(2500, Math.floor(balance)));
                  playSfx('click');
                }}
                className="h-8 sm:h-7 rounded-md bg-[#1D212B] hover:bg-[#252A37] border border-white/[0.08] font-mono text-[12px] font-semibold text-[#E6B23C] transition-colors cursor-pointer disabled:opacity-40"
              >
                Max
              </button>
            </div>

            {isLiveHand ? (
              <div className="space-y-2.5 rounded-lg border border-white/[0.08] bg-[#12151B] p-3">
                {/* Raise Sizing Presets */}
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-[#8E95A5]">Raise Sizing</span>
                  <div className="flex items-center gap-1">
                    {(['1x', '2x', 'pot'] as const).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={waitingRival}
                        onClick={() => {
                          setRaisePreset(preset);
                          playSfx('click');
                        }}
                        className={[
                          'h-8 sm:h-6 rounded-md border px-2.5 sm:px-2 font-mono text-[11px] font-semibold uppercase transition-colors cursor-pointer',
                          raisePreset === preset
                            ? 'border-[#E6B23C]/70 bg-[#181C24] text-[#F4F5F7]'
                            : 'border-white/[0.08] bg-[#12151B] text-[#8E95A5] hover:border-white/[0.16] hover:text-[#F4F5F7]',
                        ].join(' ')}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Primary CTA: Call or Check */}
                {toCall > 0 ? (
                  <button
                    type="button"
                    disabled={waitingRival || (!sealedLiveBalance && balance < toCall)}
                    onClick={handleCall}
                    className="flex h-11 w-full items-center justify-center rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-40 text-[14px] font-semibold text-[#0B0C0E] transition-colors active:scale-[0.985] cursor-pointer"
                  >
                    Call (+{formatCUSDT(toCall)} cUSDT)
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={waitingRival}
                    onClick={handleCheck}
                    className="flex h-11 w-full items-center justify-center rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-40 text-[14px] font-semibold text-[#0B0C0E] transition-colors active:scale-[0.985] cursor-pointer"
                  >
                    {waitingRival
                      ? isLiveSepolia
                        ? 'Confirming on Sepolia...'
                        : 'Rival Acting...'
                      : 'Check'}
                  </button>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={
                      waitingRival ||
                      raiseAmount <= 0 ||
                      (!sealedLiveBalance && toCall + raiseAmount > balance)
                    }
                    onClick={handleRaise}
                    className="flex h-11 sm:h-10 min-h-[40px] items-center justify-center rounded-lg border border-white/[0.1] bg-[#181C24] hover:border-white/[0.2] disabled:opacity-35 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
                  >
                    Raise +{formatCUSDT(raiseAmount)}
                  </button>
                  <button
                    type="button"
                    disabled={waitingRival}
                    onClick={handleFold}
                    className="flex h-11 sm:h-10 min-h-[40px] items-center justify-center gap-1 rounded-lg border border-white/[0.1] bg-[#181C24] hover:border-white/[0.2] disabled:opacity-35 text-[13px] font-semibold text-[#8E95A5] hover:text-[#F4F5F7] transition-colors cursor-pointer"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                    <span>Fold</span>
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={
                  waitingRival ||
                  ante < 10 ||
                  ante > 2500 ||
                  (!needsConnect && !sealedLiveBalance && ante > balance)
                }
                onClick={handleDeal}
                className="flex h-12 w-full items-center justify-center rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 text-[15px] font-semibold text-[#0B0C0E] transition-colors active:scale-[0.985] cursor-pointer"
              >
                {waitingRival
                  ? 'Dealing on Sepolia...'
                  : needsConnect
                    ? 'Connect Wallet to Deal'
                    : `Deal Heads-Up (${formatCUSDT(ante)} cUSDT)`}
              </button>
            )}

            {liveError ? (
              <div className="rounded-lg bg-[#2A141A] border border-[#F2485B]/35 px-3 py-2 text-[12px] leading-snug text-[#FCA5A5] break-words [overflow-wrap:anywhere]">
                {liveError}
              </div>
            ) : null}
          </div>

          {/* Pot & FHE Privacy Telemetry */}
          <div className="rounded-lg border border-white/[0.08] bg-[#12151B] p-3 text-[12px] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Active Pot</span>
              <span className="font-mono-num font-bold tabular-nums text-[#E6B23C]">
                {formatCUSDT(pot)} cUSDT
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Your Committed</span>
              <span className="font-mono-num tabular-nums text-[#F4F5F7]">
                {formatCUSDT(playerCommitted)} cUSDT
              </span>
            </div>
            <div className="pt-1 border-t border-white/[0.06] text-[#8E95A5]">
              0% house rake. Folded hole cards are never decrypted by the KMS.
            </div>
          </div>
        </div>
      }
      stage={
        <div className="flex h-full w-full flex-col justify-between gap-1.5 sm:gap-2 overflow-hidden px-2 py-2 sm:px-4 sm:pt-3 sm:pb-3">
          {/* Top Outcome / Action Status Bar */}
          <div className="flex min-h-[38px] sm:h-[48px] w-full min-w-0 shrink-0 items-center justify-center sm:pr-[210px] xl:pr-0">
            {showdownResult ? (
              <StageResultPlaque
                tone={
                  showdownResult.winner === 'player'
                    ? 'win'
                    : showdownResult.winner === 'split'
                      ? 'neutral'
                      : 'loss'
                }
                eyebrow={
                  showdownResult.winner === 'player'
                    ? 'Pot Won'
                    : showdownResult.winner === 'split'
                      ? 'Split Pot'
                      : 'Showdown Loss'
                }
                headline={`You: ${showdownResult.playerRank} · House: ${showdownResult.rivalRank}`}
                value={
                  showdownResult.winner === 'player'
                    ? `+${formatCUSDT(showdownResult.payout)} cUSDT`
                    : showdownResult.winner === 'split'
                      ? `${formatCUSDT(showdownResult.payout)} cUSDT`
                      : 'House Pot'
                }
              />
            ) : foldBanner ? (
              <StageResultPlaque
                tone={foldBanner.whoFolded === 'rival' ? 'win' : 'neutral'}
                eyebrow={foldBanner.whoFolded === 'rival' ? 'House Folded' : 'Folded'}
                headline={
                  foldBanner.whoFolded === 'rival'
                    ? 'Unshown hole cards stay encrypted'
                    : 'Zero KMS reveal · cards remain sealed forever'
                }
                value={
                  foldBanner.whoFolded === 'rival'
                    ? `+${formatCUSDT(foldBanner.payout)} cUSDT`
                    : 'Sealed'
                }
              />
            ) : (
              <div className="inline-flex max-w-full items-center gap-2 sm:gap-2.5 rounded-lg border border-white/[0.08] bg-[#14171E] px-2.5 py-1 sm:px-3.5 sm:py-1.5 font-mono text-[10.5px] sm:text-[12px] text-[#8E95A5]">
                <span className="truncate">
                  {isLiveHand
                    ? toCall > 0
                      ? `Rival bet ${formatCUSDT(toCall)} cUSDT. Call, Raise, or Fold.`
                      : `Action on you (${street.toUpperCase()}). Check, Raise, or Fold.`
                    : "No-Limit Heads-Up Hold'em with ACL-private hole cards"}
                </span>
              </div>
            )}
          </div>

          {/* Center Real-Time 3D PBR Heads-Up Hold'em Table */}
          <ThreeCardTableStage
            layout="rows"
            tableVariant="holdem"
            rows={tableRows}
            potAmount={pot}
            potLabel={pot > 0 ? `POT ${formatCUSDT(pot)} cUSDT` : undefined}
            outcome={
              showdownResult
                ? showdownResult.winner === 'player'
                  ? 'win'
                  : showdownResult.winner === 'split'
                    ? 'push'
                    : 'loss'
                : foldBanner
                  ? foldBanner.whoFolded === 'rival'
                    ? 'win'
                    : 'loss'
                  : null
            }
            className="min-h-0 flex-1 w-full"
          />
        </div>
      }
    />
  );
}

export default HoldemGame;
