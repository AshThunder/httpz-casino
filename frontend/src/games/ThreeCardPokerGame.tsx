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
import {
  decodeCardAceHigh,
  liveTcpDeal,
  liveTcpFold,
  liveTcpPlayAndReveal,
} from '@/lib/fhe';
import { useCasino, type WagerOutcome } from '@/store/casinoStore';
import {
  createDeck,
  formatCardShort,
  RANK_STRENGTH,
  shuffleDeck,
  type PlayingCard,
} from './StudioCard';

type ThreeCardPhase = 'idle' | 'decision' | 'revealing' | 'settled';

interface ThreeCardEval {
  category: 0 | 1 | 2 | 3 | 4 | 5;
  label: string;
  tiebreakers: number[];
  qualifies: boolean;
  anteBonusOdds: number;
  pairPlusOdds: number;
}

const RANK_NAME_BY_VAL: Record<number, string> = {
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

function evaluateThreeCardHand(cards: PlayingCard[]): ThreeCardEval {
  const vals = cards.map((c) => RANK_STRENGTH[c.rank]).sort((a, b) => b - a);
  const suits = cards.map((c) => c.suit);
  const isFlush = suits[0] === suits[1] && suits[1] === suits[2];

  const isRegularStraight = vals[0] - 1 === vals[1] && vals[1] - 1 === vals[2];
  const isWheel = vals[0] === 14 && vals[1] === 3 && vals[2] === 2;
  const isStraight = isRegularStraight || isWheel;
  const straightHigh = isWheel ? 3 : vals[0];

  const isTrips = vals[0] === vals[1] && vals[1] === vals[2];
  const isPair = !isTrips && (vals[0] === vals[1] || vals[1] === vals[2]);

  if (isStraight && isFlush) {
    return {
      category: 5,
      label: `Straight Flush · ${RANK_NAME_BY_VAL[straightHigh]} High`,
      tiebreakers: [straightHigh],
      qualifies: true,
      anteBonusOdds: 5,
      pairPlusOdds: 40,
    };
  }
  if (isTrips) {
    return {
      category: 4,
      label: `Three of a Kind · ${RANK_NAME_BY_VAL[vals[0]]}s`,
      tiebreakers: [vals[0]],
      qualifies: true,
      anteBonusOdds: 4,
      pairPlusOdds: 30,
    };
  }
  if (isStraight) {
    return {
      category: 3,
      label: `Straight · ${RANK_NAME_BY_VAL[straightHigh]} High`,
      tiebreakers: [straightHigh],
      qualifies: true,
      anteBonusOdds: 1,
      pairPlusOdds: 6,
    };
  }
  if (isFlush) {
    return {
      category: 2,
      label: `Flush · ${RANK_NAME_BY_VAL[vals[0]]} High`,
      tiebreakers: vals,
      qualifies: true,
      anteBonusOdds: 0,
      pairPlusOdds: 3,
    };
  }
  if (isPair) {
    const pairVal = vals[0] === vals[1] ? vals[0] : vals[1];
    const kicker = vals[0] === vals[1] ? vals[2] : vals[0];
    return {
      category: 1,
      label: `Pair of ${RANK_NAME_BY_VAL[pairVal]}s`,
      tiebreakers: [pairVal, kicker],
      qualifies: true,
      anteBonusOdds: 0,
      pairPlusOdds: 1,
    };
  }

  return {
    category: 0,
    label: `High Card · ${RANK_NAME_BY_VAL[vals[0]]}`,
    tiebreakers: vals,
    qualifies: vals[0] >= 12, // Queen-high qualifier
    anteBonusOdds: 0,
    pairPlusOdds: 0,
  };
}

function compareThreeCardHands(a: ThreeCardEval, b: ThreeCardEval): number {
  if (a.category !== b.category) return a.category > b.category ? 1 : -1;
  const len = Math.max(a.tiebreakers.length, b.tiebreakers.length);
  for (let i = 0; i < len; i += 1) {
    const av = a.tiebreakers[i] ?? 0;
    const bv = b.tiebreakers[i] ?? 0;
    if (av !== bv) return av > bv ? 1 : -1;
  }
  return 0;
}

const PAIR_PLUS_PRESETS = [0, 5, 10, 25] as const;

export function ThreeCardPokerGame() {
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

  const [ante, setAnte] = useState<number>(20);
  const [pairPlus, setPairPlus] = useState<number>(5);
  const [phase, setPhase] = useState<ThreeCardPhase>('idle');

  const [activeAnte, setActiveAnte] = useState<number>(0);
  const [activePairPlus, setActivePairPlus] = useState<number>(0);
  const [playerCards, setPlayerCards] = useState<PlayingCard[]>([]);
  const [dealerCards, setDealerCards] = useState<PlayingCard[]>([]);
  const [dealerRevealCount, setDealerRevealCount] = useState<number>(0);
  const [foldedSealed, setFoldedSealed] = useState<boolean>(false);

  const [banner, setBanner] = useState<{
    title: string;
    detail: string;
    tone: 'win' | 'loss' | 'gold' | 'sealed';
  } | null>(null);

  const [activeHandle, setActiveHandle] = useState<string | null>(null);
  const [proofStatus, setProofStatus] = useState<StageProofStatus>('idle');
  const [proofLabel, setProofLabel] = useState<string>(
    'Player hand private to signer; dealer Q-high revealed only on Play',
  );
  const [liveBusy, setLiveBusy] = useState<boolean>(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  const timersRef = useRef<number[]>([]);
  const liveGameIdRef = useRef<bigint | null>(null);
  const liveRoundIdRef = useRef<string | undefined>(undefined);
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

  const effectivePairPlus = isLiveSepolia ? 0 : pairPlus;
  const needsConnect = networkMode === 'sepolia' && !walletConnected;
  const sealedLiveBalance = isLiveSepolia && !balanceDecrypted;

  const playerEval = playerCards.length === 3 ? evaluateThreeCardHand(playerCards) : null;
  const dealerEval =
    dealerCards.length === 3 && dealerRevealCount >= 3
      ? evaluateThreeCardHand(dealerCards)
      : null;

  const initialDealCost = Math.round((ante + effectivePairPlus) * 100) / 100;
  const isBusy = phase === 'decision' || phase === 'revealing' || liveBusy;

  const handleDeal = async () => {
    if (isBusy) return;
    if (networkMode === 'sepolia' && !walletConnected) {
      openConnectModal('Create a gas-free wallet or connect MetaMask to play 3-Card Poker on Sepolia.');
      return;
    }
    const cleanAnte = Math.round(ante * 100) / 100;
    const cost = Math.round((cleanAnte + effectivePairPlus) * 100) / 100;
    if (cleanAnte < 5 || cleanAnte > 2000 || (!sealedLiveBalance && cost > balance)) return;
    setLiveError(null);
    clearTimers();

    if (isLiveSepolia) {
      setLiveBusy(true);
      setPhase('revealing');
      setBanner(null);
      setDealerRevealCount(0);
      setFoldedSealed(false);
      setProofStatus('encrypted');
      setProofLabel('Dealing sealed 3-card hands on Sepolia...');
      playSfx('deal');
      try {
        const res = await liveTcpDeal(casino, cleanAnte, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;
        const receipt = placeWager(
          'three-card-poker',
          cleanAnte,
          'euint8[6]',
          '3-Card Poker Sealed Deal (Ante)',
          { handle: res.handle, txHash: res.txHash, skipBalanceCheck: true },
        );
        if (!receipt) {
          setLiveBusy(false);
          setPhase('idle');
          return;
        }
        const tag = res.gameId.toString();
        const pCards: PlayingCard[] = res.playerCards.map((code, i) => ({
          id: `tcp-live-p-${tag}-${i}`,
          ...decodeCardAceHigh(code),
        }));
        const dPlaceholders: PlayingCard[] = [0, 1, 2].map((i) => ({
          id: `tcp-live-d-sealed-${tag}-${i}`,
          rank: 'Q',
          suit: 'spades',
        }));
        liveGameIdRef.current = res.gameId;
        liveRoundIdRef.current = receipt.roundId;
        setActiveHandle(res.handle);
        setActiveAnte(cleanAnte);
        setActivePairPlus(0);
        setPlayerCards(pCards);
        setDealerCards(dPlaceholders);
        setDealerRevealCount(0);
        setLiveBusy(false);
        setPhase('decision');
        setProofStatus('encrypted');
        setProofLabel(`Sepolia #${tag} · Your 3 cards decrypted via EIP-712 · Dealer sealed`);
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : '3-Card Poker deal failed on Sepolia.';
        setLiveBusy(false);
        setPhase('idle');
        setProofStatus('idle');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const receipt = placeWager(
      'three-card-poker',
      cost,
      'euint8[6]',
      '3-Card Poker Sealed Deal (Ante + Pair Plus)',
    );
    if (!receipt) return;

    liveGameIdRef.current = null;
    liveRoundIdRef.current = undefined;
    const deck = shuffleDeck(createDeck(1));
    const pCards = deck.slice(0, 3);
    const dCards = deck.slice(3, 6);

    setActiveHandle(receipt.handle);
    setActiveAnte(cleanAnte);
    setActivePairPlus(effectivePairPlus);
    setPlayerCards(pCards);
    setDealerCards(dCards);
    setDealerRevealCount(0);
    setFoldedSealed(false);
    setBanner(null);
    setPhase('decision');
    setProofStatus('encrypted');
    setProofLabel('Your 3 cards ACL-decrypted locally · Dealer 3 cards sealed (euint8)');
    playSfx('deal');
  };

  const handleFold = async () => {
    if (phase !== 'decision' || !activeHandle || liveBusy) return;
    setLiveError(null);
    clearTimers();

    const liveGameId = liveGameIdRef.current;
    if (liveGameId !== null) {
      setLiveBusy(true);
      setProofLabel('Folding on Sepolia (hands stay encrypted forever)...');
      try {
        const foldTxHash = await liveTcpFold(casino, liveGameId, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;
        const rId = liveRoundIdRef.current;
        liveGameIdRef.current = null;
        liveRoundIdRef.current = undefined;
        setLiveBusy(false);
        setFoldedSealed(true);
        setPhase('settled');
        setProofStatus('encrypted');
        setProofLabel(`Sepolia #${liveGameId.toString()} · Folded (Zero KMS reveal, sealed forever)`);
        setBanner({
          title: 'Folded · Cards Stay Encrypted Forever',
          detail: 'Dealer hand was never decrypted on-chain. Ante forfeited.',
          tone: 'sealed',
        });
        settleWager(
          'three-card-poker',
          activeAnte,
          0,
          'loss',
          {
            handle: activeHandle,
            roundId: rId,
            fheType: 'euint8[6]',
            secretLabel: 'Sealed Fold Settlement',
            decryptedValue: 'Folded (Zero reveal - dealer ciphertexts remain permanently private)',
            txHash: foldTxHash,
          },
          { txHash: foldTxHash },
        );
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Fold failed on Sepolia.';
        setLiveBusy(false);
        setLiveError(msg);
        setProofLabel(msg);
      }
      return;
    }

    const totalWagered = Math.round((activeAnte + activePairPlus) * 100) / 100;
    setFoldedSealed(true);
    setPhase('settled');
    setProofStatus('encrypted');
    setProofLabel('Folded · Dealer & Player hands remain encrypted forever (Zero KMS Reveal)');
    setBanner({
      title: 'Folded · Cards Stay Encrypted Forever',
      detail: 'Dealer hand was never decrypted on-chain. Ante forfeited.',
      tone: 'sealed',
    });

    settleWager('three-card-poker', totalWagered, 0, 'loss', {
      handle: activeHandle,
      fheType: 'euint8[6]',
      secretLabel: 'Sealed Fold Settlement',
      decryptedValue: 'Folded (Zero reveal - dealer ciphertexts remain permanently private)',
    });
  };

  const handlePlay = async () => {
    if (phase !== 'decision' || !activeHandle || !playerEval || liveBusy) return;
    if (!sealedLiveBalance && balance < activeAnte) return;
    setLiveError(null);

    const liveGameId = liveGameIdRef.current;
    if (liveGameId !== null) {
      setLiveBusy(true);
      setPhase('revealing');
      setProofStatus('decrypting');
      setProofLabel('Matching Play bet & polling Zama KMS showdown proof...');
      playSfx('cipher');
      try {
        const rev = await liveTcpPlayAndReveal(casino, liveGameId, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;
        const tag = liveGameId.toString();
        const rId = liveRoundIdRef.current;
        const realPlayer: PlayingCard[] = rev.playerCards.map((c, i) => ({
          id: `tcp-live-pr-${tag}-${i}`,
          ...decodeCardAceHigh(c),
        }));
        const realDealer: PlayingCard[] = rev.dealerCards.map((c, i) => ({
          id: `tcp-live-dr-${tag}-${i}`,
          ...decodeCardAceHigh(c),
        }));
        setPlayerCards(realPlayer);
        setDealerCards(realDealer);
        setDealerRevealCount(0);

        const schedule = (fn: () => void, ms: number) => {
          const id = window.setTimeout(() => {
            if (mountedRef.current) fn();
          }, ms);
          timersRef.current.push(id);
        };
        schedule(() => {
          setDealerRevealCount(1);
          playSfx('reveal');
        }, 200);
        schedule(() => {
          setDealerRevealCount(2);
          playSfx('reveal');
        }, 420);
        schedule(() => {
          setDealerRevealCount(3);
          playSfx('reveal');
        }, 640);
        schedule(() => {
          const pEv = evaluateThreeCardHand(realPlayer);
          const dEv = evaluateThreeCardHand(realDealer);
          const totalWagered = Math.round(activeAnte * 2 * 100) / 100;
          let totalPayout = 0;
          let title = 'Dealer Wins';
          let detail = `${dEv.label} beats ${pEv.label}`;
          let tone: 'win' | 'loss' | 'gold' | 'sealed' = 'loss';
          let outcome: WagerOutcome = 'loss';

          // Contract outcomes: 0=LOSS, 1=TIE, 2=WIN, 3=FOLD, 4=DEALER_NO_QUALIFY
          if (rev.outcome === 4 || !rev.dealerQualified) {
            totalPayout = Math.round(activeAnte * 3 * 100) / 100;
            title = 'Dealer Does Not Qualify';
            detail = `Under Q-High · Ante pays 1:1, Play refunded`;
            tone = 'gold';
            outcome = 'win';
          } else if (rev.outcome === 2) {
            totalPayout = Math.round(activeAnte * 4 * 100) / 100;
            title = 'Player Wins Showdown';
            detail = `${pEv.label} beats Dealer ${dEv.label}`;
            tone = 'win';
            outcome = 'win';
          } else if (rev.outcome === 1) {
            totalPayout = Math.round(activeAnte * 2 * 100) / 100;
            title = 'Showdown Tie';
            detail = `Split at ${pEv.label} · Ante and Play returned`;
            tone = 'gold';
            outcome = 'push';
          }
          if (totalPayout > 0) {
            detail = `${detail} · Returned +${formatCUSDT(totalPayout)} cUSDT`;
          }

          liveGameIdRef.current = null;
          liveRoundIdRef.current = undefined;
          setLiveBusy(false);
          setPhase('settled');
          setProofStatus('verified');
          setProofLabel(
            `Sepolia #${tag} · Dealer ${rev.dealerQualified ? 'Qualified (Q+)' : 'No Qualifier'} · ${dEv.label}`,
          );
          setBanner({ title, detail, tone });
          const pStr = realPlayer.map(formatCardShort).join(' ');
          const dStr = realDealer.map(formatCardShort).join(' ');
          settleWager(
            'three-card-poker',
            totalWagered,
            totalPayout,
            outcome,
            {
              handle: activeHandle,
              roundId: rId,
              fheType: 'euint8[6]',
              secretLabel: '3-Card Showdown Proof',
              decryptedValue: `You [${pStr}] (${pEv.label}) vs Dealer [${dStr}] (${dEv.label})`,
              txHash: rev.revealTxHash,
              proofSignature: rev.proofSignature,
            },
            { txHash: rev.revealTxHash },
          );
        }, 840);
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Showdown failed on Sepolia.';
        setLiveBusy(false);
        setPhase('decision');
        setProofStatus('encrypted');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const playReceipt = placeWager(
      'three-card-poker',
      activeAnte,
      'euint8[3]',
      '3-Card Poker Play Match Stake',
    );
    if (!playReceipt) return;

    const totalWagered = Math.round((activeAnte * 2 + activePairPlus) * 100) / 100;
    setPhase('revealing');
    setProofStatus('decrypting');
    setProofLabel('Decrypting dealer 3-card hand via Zama KMS threshold proof...');
    playSfx('cipher');

    const schedule = (fn: () => void, ms: number) => {
      const id = window.setTimeout(fn, ms);
      timersRef.current.push(id);
    };

    schedule(() => {
      setDealerRevealCount(1);
      playSfx('reveal');
    }, 260);
    schedule(() => {
      setDealerRevealCount(2);
      playSfx('reveal');
    }, 520);
    schedule(() => {
      setDealerRevealCount(3);
      playSfx('reveal');
    }, 780);

    schedule(() => {
      const dEval = evaluateThreeCardHand(dealerCards);
      const cmp = compareThreeCardHands(playerEval, dEval);

      const pairPlusPayout =
        activePairPlus > 0 && playerEval.pairPlusOdds > 0
          ? activePairPlus * (1 + playerEval.pairPlusOdds)
          : 0;
      const anteBonusPayout =
        playerEval.anteBonusOdds > 0 ? activeAnte * playerEval.anteBonusOdds : 0;

      let mainPayout = 0;
      let title = 'Dealer Wins';
      let detail = `${dEval.label} beats ${playerEval.label}`;
      let tone: 'win' | 'loss' | 'gold' | 'sealed' = 'loss';
      let outcome: WagerOutcome = 'loss';

      if (!dEval.qualifies) {
        mainPayout = activeAnte * 2 + activeAnte;
        title = 'Dealer Does Not Qualify';
        detail = `Under Q-High · Ante pays 1:1, Play refunded`;
        tone = 'gold';
        outcome = 'win';
      } else if (cmp > 0) {
        mainPayout = activeAnte * 4;
        title = 'Player Wins Showdown';
        detail = `${playerEval.label} beats Dealer ${dEval.label}`;
        tone = 'win';
        outcome = 'win';
      } else if (cmp === 0) {
        mainPayout = activeAnte * 2;
        title = 'Showdown Tie';
        detail = `Split at ${playerEval.label} · Ante and Play returned`;
        tone = 'gold';
        outcome = pairPlusPayout + anteBonusPayout > 0 ? 'win' : 'push';
      }

      const totalPayout =
        Math.round((mainPayout + anteBonusPayout + pairPlusPayout) * 100) / 100;

      if (totalPayout > totalWagered) {
        outcome = 'win';
        if (tone === 'loss') {
          tone = 'gold';
          title = 'Bonus Payout Hit';
        }
      } else if (totalPayout === totalWagered && outcome !== 'win') {
        outcome = 'push';
      }

      if (totalPayout > 0) {
        detail = `${detail} · Returned +${formatCUSDT(totalPayout)} cUSDT`;
      }

      setPhase('settled');
      setProofStatus('verified');
      setProofLabel(
        `Dealer ${dEval.qualifies ? 'Qualified (Q+)' : 'No Qualifier'} · ${dEval.label}`,
      );
      setBanner({ title, detail, tone });

      const pStr = playerCards.map(formatCardShort).join(' ');
      const dStr = dealerCards.map(formatCardShort).join(' ');
      settleWager('three-card-poker', totalWagered, totalPayout, outcome, {
        handle: activeHandle,
        fheType: 'euint8[6]',
        secretLabel: '3-Card Showdown Proof',
        decryptedValue: `You [${pStr}] (${playerEval.label}) vs Dealer [${dStr}] (${dEval.label})`,
      });
    }, 1020);
  };

  const canPlayMatch =
    phase === 'decision' && !liveBusy && (sealedLiveBalance || balance >= activeAnte);

  const activeTablePot =
    phase === 'revealing' || (phase === 'settled' && !foldedSealed)
      ? Math.round((activeAnte * 2 + activePairPlus) * 100) / 100
      : phase === 'decision' || (phase === 'settled' && foldedSealed)
        ? Math.round((activeAnte + activePairPlus) * 100) / 100
        : initialDealCost;

  const tableRows = useMemo<TableCardRow[]>(() => {
    const dealerWon = phase === 'settled' && !foldedSealed && banner?.tone === 'loss';
    const playerWon = phase === 'settled' && (banner?.tone === 'win' || banner?.tone === 'gold');

    const dCards: TableCardItem[] = [0, 1, 2].map((idx) => {
      const card = dealerCards[idx];
      if (!card) {
        return {
          id: `tcp-d-idle-${idx}`,
          rank: 'Q',
          suit: 'spades',
          hidden: true,
        };
      }
      return {
        id: card.id,
        rank: card.rank,
        suit: card.suit,
        hidden: dealerRevealCount <= idx,
        highlight: dealerWon ? 'loss' : undefined,
      };
    });

    const pCards: TableCardItem[] =
      playerCards.length === 3
        ? playerCards.map((card) => ({
            id: card.id,
            rank: card.rank,
            suit: card.suit,
            hidden: false,
            highlight: playerWon ? 'win' : undefined,
            dimmed: foldedSealed,
          }))
        : [0, 1, 2].map((idx) => ({
            id: `tcp-p-idle-${idx}`,
            rank: 'A',
            suit: 'hearts',
            hidden: true,
          }));

    return [
      {
        id: 'dealer',
        label: 'DEALER',
        badge: dealerEval
          ? dealerEval.label
          : foldedSealed
            ? 'SEALED FOREVER'
            : 'SEALED · euint8',
        subBadge: dealerEval
          ? dealerEval.qualifies
            ? 'QUALIFIES (Q+)'
            : 'NO QUALIFIER'
          : undefined,
        cards: dCards,
        winner: dealerWon,
        tone: dealerEval && !dealerEval.qualifies ? 'gold' : dealerWon ? 'loss' : 'neutral',
        slotCount: 3,
      },
      {
        id: 'player',
        label: 'YOUR HAND',
        badge: playerEval ? playerEval.label : 'PRIVATE · ACL',
        subBadge:
          activeAnte > 0 && phase !== 'idle'
            ? `ANTE ${formatCUSDT(activeAnte)}${activePairPlus > 0 ? ` + P+ ${formatCUSDT(activePairPlus)}` : ''}`
            : undefined,
        cards: pCards,
        winner: playerWon,
        tone: playerWon
          ? 'win'
          : playerEval && playerEval.category >= 3
            ? 'gold'
            : 'neutral',
        slotCount: 3,
      },
    ];
  }, [
    activeAnte,
    activePairPlus,
    banner?.tone,
    dealerCards,
    dealerEval,
    dealerRevealCount,
    foldedSealed,
    formatCUSDT,
    phase,
    playerCards,
    playerEval,
  ]);

  return (
    <GameStageFrame
      gameId="three-card-poker"
      activeHandle={activeHandle}
      proofStatus={proofStatus}
      proofLabel={proofLabel}
      stageHeaderRight={
        banner ? undefined : (
          <div className="hidden sm:flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#12151B] px-2.5 py-1 font-mono text-[11px] text-[#8E95A5]">
            <span>QUALIFIER</span>
            <span className="font-semibold text-[#F4F5F7]">DEALER Q-HIGH</span>
          </div>
        )
      }
      controls={
        <div className="flex h-full flex-col justify-between gap-3.5">
          <div className="space-y-3.5">
            <WagerAmountField
              value={ante}
              onChange={setAnte}
              min={5}
              max={2000}
              disabled={isBusy}
              label="Ante Wager"
            />
            <div className="grid grid-cols-5 gap-1.5">
              {[10, 25, 50, 100].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  disabled={isBusy || (!sealedLiveBalance && !needsConnect && balance < amt)}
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
                disabled={isBusy || balance < 5}
                onClick={() => {
                  setAnte(Math.min(2000, Math.floor(balance / 2)));
                  playSfx('click');
                }}
                className="h-8 sm:h-7 rounded-md bg-[#1D212B] hover:bg-[#252A37] border border-white/[0.08] font-mono text-[12px] font-semibold text-[#E6B23C] transition-colors cursor-pointer disabled:opacity-40"
              >
                Max
              </button>
            </div>

            {/* Optional Pair Plus Side Bet */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[13px]">
                <span className="font-semibold text-[#F4F5F7]">Pair Plus Bonus</span>
                <span className="font-mono-num text-[12px] font-semibold tabular-nums text-[#E6B23C]">
                  {isLiveSepolia ? 'Practice Only' : 'Up to 40:1'}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {PAIR_PLUS_PRESETS.map((val) => (
                  <button
                    key={val}
                    type="button"
                    disabled={isBusy || (isLiveSepolia && val > 0)}
                    title={
                      isLiveSepolia && val > 0
                        ? 'Sepolia contract takes Ante + Play only'
                        : undefined
                    }
                    onClick={() => {
                      setPairPlus(val);
                      playSfx('click');
                    }}
                    className={[
                      'h-9 sm:h-8 rounded-lg border font-mono-num text-[12px] font-semibold tabular-nums transition-colors cursor-pointer disabled:opacity-35',
                      effectivePairPlus === val
                        ? 'border-[#E6B23C]/70 bg-[#181C24] text-[#F4F5F7]'
                        : 'border-white/[0.08] bg-[#12151B] text-[#8E95A5] hover:border-white/[0.16] hover:text-[#F4F5F7]',
                    ].join(' ')}
                  >
                    {val === 0 ? 'Off' : `+${val}`}
                  </button>
                ))}
              </div>
            </div>

            {/* Action CTAs */}
            {phase === 'decision' ? (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={!canPlayMatch}
                  onClick={handlePlay}
                  className="flex h-12 w-full items-center justify-center rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 text-[15px] font-semibold text-[#0B0C0E] transition-colors active:scale-[0.985] cursor-pointer"
                >
                  Play (Match +{formatCUSDT(activeAnte)} cUSDT)
                </button>
                <button
                  type="button"
                  onClick={handleFold}
                  className="flex h-11 sm:h-10 min-h-[40px] w-full items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-[#181C24] hover:border-white/[0.2] text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
                >
                  <EyeOff className="h-3.5 w-3.5 text-[#8E95A5]" />
                  <span>Fold (Cards Stay Encrypted)</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={
                  phase === 'revealing' ||
                  liveBusy ||
                  ante < 5 ||
                  ante > 2000 ||
                  (!needsConnect && !sealedLiveBalance && initialDealCost > balance)
                }
                onClick={handleDeal}
                className="flex h-12 w-full items-center justify-center rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 text-[15px] font-semibold text-[#0B0C0E] transition-colors active:scale-[0.985] cursor-pointer"
              >
                {phase === 'revealing' || liveBusy
                  ? isLiveSepolia
                    ? 'Confirming on Sepolia...'
                    : 'Revealing Dealer...'
                  : needsConnect
                    ? 'Connect Wallet to Deal'
                    : `Deal 3 Cards (${formatCUSDT(initialDealCost)} cUSDT)`}
              </button>
            )}

            {liveError ? (
              <div className="rounded-lg bg-[#2A141A] border border-[#F2485B]/35 px-3 py-2 text-[12px] leading-snug text-[#FCA5A5] break-words [overflow-wrap:anywhere]">
                {liveError}
              </div>
            ) : null}
          </div>

          {/* Compact 3-Card Hand Rank & Bonus Paytable */}
          <div className="rounded-lg border border-white/[0.08] bg-[#12151B] p-3 space-y-1.5 text-[12px]">
            <div className="flex items-center justify-between font-mono text-[11px] uppercase text-[#8E95A5] pb-1 border-b border-white/[0.06]">
              <span>Hand Rank</span>
              <span>Ante / Pair+</span>
            </div>
            {[
              { name: 'Straight Flush', bonus: '5:1 / 40:1' },
              { name: 'Three of a Kind', bonus: '4:1 / 30:1' },
              { name: 'Straight', bonus: '1:1 / 6:1' },
              { name: 'Flush', bonus: '- / 3:1' },
              { name: 'Pair', bonus: '- / 1:1' },
            ].map((row) => (
              <div key={row.name} className="flex items-center justify-between">
                <span className="text-[#F4F5F7]/90">{row.name}</span>
                <span className="font-mono-num tabular-nums text-[#E6B23C]">{row.bonus}</span>
              </div>
            ))}
          </div>
        </div>
      }
      stage={
        <div className="flex h-full w-full flex-col justify-between gap-1.5 sm:gap-2 overflow-hidden px-2 py-2 sm:px-4 sm:pt-3 sm:pb-3">
          {/* Top Outcome / FHE Privacy Banner (full width when settled so long showdown plaque never collides) */}
          <div
            className={[
              'flex min-h-[38px] sm:h-[48px] w-full min-w-0 shrink-0 items-center justify-center px-1 sm:px-2',
              banner ? '' : 'sm:pr-[210px]',
            ].join(' ')}
          >
            {banner ? (
              <StageResultPlaque
                tone={
                  banner.tone === 'gold'
                    ? 'gold'
                    : banner.tone === 'win'
                      ? 'win'
                      : banner.tone === 'loss'
                        ? 'loss'
                        : 'neutral'
                }
                eyebrow={banner.title}
                headline={banner.detail}
              />
            ) : phase === 'decision' ? (
              <div className="inline-flex max-w-full items-center gap-2 rounded-lg border border-white/[0.08] bg-[#14171E] px-2.5 py-1 sm:px-4 sm:py-1.5 font-mono text-[11px] sm:text-[12.5px] text-[#8E95A5]">
                <span className="truncate">
                  Choose Play (+{formatCUSDT(activeAnte)} cUSDT) or Fold to keep cards sealed
                </span>
              </div>
            ) : (
              <div className="flex min-w-0 flex-col items-center text-center">
                <span className="truncate max-w-full font-display text-[11px] sm:text-[13px] font-semibold uppercase tracking-[0.12em] sm:tracking-[0.22em] text-[#9BA3B4]">
                  Sealed Three Card Salon
                </span>
                <span className="hidden min-[400px]:inline mt-0.5 truncate max-w-full font-mono text-[9.5px] sm:text-[11px] tracking-[0.08em] sm:tracking-[0.14em] text-[#6B7384]">
                  FOLD KEEPS BOTH HANDS ENCRYPTED ON-CHAIN FOREVER
                </span>
              </div>
            )}
          </div>

          {/* Center Real-Time 3D PBR Three-Card Poker Table */}
          <ThreeCardTableStage
            layout="rows"
            tableVariant="three-card-poker"
            rows={tableRows}
            potAmount={activeTablePot}
            potLabel={activeTablePot > 0 ? `STAKE ${formatCUSDT(activeTablePot)} cUSDT` : undefined}
            outcome={
              banner?.tone === 'win' || banner?.tone === 'gold'
                ? 'win'
                : banner?.tone === 'loss'
                  ? 'loss'
                  : null
            }
            className="min-h-0 flex-1 w-full"
          />
        </div>
      }
    />
  );
}

export default ThreeCardPokerGame;
