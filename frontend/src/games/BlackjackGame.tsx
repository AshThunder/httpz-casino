import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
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
  decodeCardAceLow,
  liveBlackjackDeal,
  liveBlackjackHit,
  liveBlackjackStandAndReveal,
} from '@/lib/fhe';
import { useCasino, type WagerOutcome } from '@/store/casinoStore';
import {
  createDeck,
  formatCardShort,
  shuffleDeck,
  type PlayingCard,
} from './StudioCard';

type BlackjackPhase = 'idle' | 'player' | 'dealer' | 'settled';

interface HandScore {
  total: number;
  soft: boolean;
  label: string;
  isBlackjack: boolean;
  isBust: boolean;
}

interface HistoryDot {
  id: string;
  tag: 'BJ' | 'W' | 'L' | 'P';
}

function cardPipValue(card: PlayingCard): number {
  if (card.rank === 'A') return 11;
  if (card.rank === 'K' || card.rank === 'Q' || card.rank === 'J') return 10;
  return Number.parseInt(card.rank, 10);
}

function evaluateBlackjackHand(cards: PlayingCard[]): HandScore {
  let sum = 0;
  let aces = 0;
  for (const c of cards) {
    if (c.rank === 'A') {
      aces += 1;
      sum += 11;
    } else {
      sum += cardPipValue(c);
    }
  }
  while (sum > 21 && aces > 0) {
    sum -= 10;
    aces -= 1;
  }
  const soft = aces > 0 && sum <= 21;
  const isBlackjack = cards.length === 2 && sum === 21;
  const isBust = sum > 21;
  const label = isBlackjack
    ? '21 · BLACKJACK'
    : isBust
      ? `BUST ${sum}`
      : soft && sum < 21
        ? `${sum - 10} / ${sum}`
        : `${sum}`;
  return { total: sum, soft, label, isBlackjack, isBust };
}

const CHIP_PRESETS = [10, 25, 50, 100, 250] as const;

export function BlackjackGame() {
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
  const [activeStake, setActiveStake] = useState<number>(0);
  const [doubled, setDoubled] = useState<boolean>(false);
  const [phase, setPhase] = useState<BlackjackPhase>('idle');
  const [playerHand, setPlayerHand] = useState<PlayingCard[]>([]);
  const [dealerHand, setDealerHand] = useState<PlayingCard[]>([]);
  const [dealerRevealed, setDealerRevealed] = useState<boolean>(false);

  const [activeHandle, setActiveHandle] = useState<string | null>(null);
  const [proofStatus, setProofStatus] = useState<StageProofStatus>('idle');
  const [proofLabel, setProofLabel] = useState<string>(
    'Dealer hole card remains sealed inside euint8 until Stand or Bust',
  );
  const [banner, setBanner] = useState<{
    title: string;
    subtitle: string;
    tone: 'neutral' | 'win' | 'loss' | 'gold';
  } | null>(null);
  const [history, setHistory] = useState<HistoryDot[]>([
    { id: 'h-1', tag: 'BJ' },
    { id: 'h-2', tag: 'W' },
    { id: 'h-3', tag: 'L' },
    { id: 'h-4', tag: 'W' },
  ]);

  const [liveBusy, setLiveBusy] = useState<boolean>(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  const shoeRef = useRef<PlayingCard[]>(shuffleDeck(createDeck(6)));
  const timersRef = useRef<number[]>([]);
  const liveGameIdRef = useRef<bigint | null>(null);
  const liveStoodGameIdRef = useRef<bigint | null>(null);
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

  const schedule = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  }, []);

  const drawCard = useCallback((): PlayingCard => {
    if (shoeRef.current.length < 24) {
      shoeRef.current = shuffleDeck(createDeck(6));
    }
    return shoeRef.current.pop() as PlayingCard;
  }, []);

  const finishRound = useCallback(
    (
      pCards: PlayingCard[],
      dCards: PlayingCard[],
      totalStake: number,
      handle: string,
      naturalPlayerBj = false,
    ) => {
      const pEval = evaluateBlackjackHand(pCards);
      const dEval = evaluateBlackjackHand(dCards);
      const holeText = dCards[1] ? formatCardShort(dCards[1]) : '?';

      let outcome: WagerOutcome = 'loss';
      let payout = 0;
      let tag: HistoryDot['tag'] = 'L';
      let title = 'Dealer Wins';
      let subtitle = `Dealer ${dEval.total} beats Player ${pEval.total}`;
      let tone: 'neutral' | 'win' | 'loss' | 'gold' = 'loss';

      if (pEval.isBust) {
        outcome = 'loss';
        payout = 0;
        tag = 'L';
        title = 'Player Bust';
        subtitle = `Hand exceeded 21 (${pEval.total})`;
        tone = 'loss';
      } else if (naturalPlayerBj && !dEval.isBlackjack) {
        outcome = 'win';
        payout = Math.round(totalStake * 2.5 * 100) / 100;
        tag = 'BJ';
        title = 'Blackjack! 3:2 Payout';
        subtitle = `+${formatCUSDT(payout)} cUSDT credited`;
        tone = 'gold';
      } else if (dEval.isBlackjack && !naturalPlayerBj) {
        outcome = 'loss';
        payout = 0;
        tag = 'L';
        title = 'Dealer Blackjack';
        subtitle = `Dealer revealed ${holeText} for natural 21`;
        tone = 'loss';
      } else if (dEval.isBust) {
        outcome = 'win';
        payout = Math.round(totalStake * 2 * 100) / 100;
        tag = 'W';
        title = 'Dealer Busts';
        subtitle = `You win +${formatCUSDT(payout)} cUSDT`;
        tone = 'win';
      } else if (pEval.total > dEval.total) {
        outcome = 'win';
        payout = Math.round(totalStake * 2 * 100) / 100;
        tag = 'W';
        title = 'You Win';
        subtitle = `${pEval.total} vs Dealer ${dEval.total} (+${formatCUSDT(payout)} cUSDT)`;
        tone = 'win';
      } else if (pEval.total === dEval.total) {
        outcome = 'push';
        payout = totalStake;
        tag = 'P';
        title = 'Push';
        subtitle = `Tied at ${pEval.total} · Stake refunded`;
        tone = 'neutral';
      }

      setPhase('settled');
      setProofStatus('verified');
      setProofLabel(`Hole card ${holeText} decrypted via KMS threshold proof`);
      setBanner({ title, subtitle, tone });
      setHistory((prev) => [{ id: `bj-${Date.now()}`, tag }, ...prev].slice(0, 12));

      settleWager('blackjack', totalStake, payout, outcome, {
        handle,
        fheType: 'euint8',
        secretLabel: 'Dealer Hole Card',
        decryptedValue: `Hole ${holeText} (Dealer ${dEval.total} vs Player ${pEval.total})`,
      });
    },
    [formatCUSDT, settleWager],
  );

  const runDealerSequence = useCallback(
    (pCards: PlayingCard[], initialDealer: PlayingCard[], totalStake: number, handle: string) => {
      setPhase('dealer');
      setProofStatus('decrypting');
      setProofLabel('Decrypting FHE dealer hole card via Zama KMS...');

      schedule(() => {
        setDealerRevealed(true);
        playSfx('reveal');

        const workingDealer = [...initialDealer];
        const stepDraw = () => {
          const evalD = evaluateBlackjackHand(workingDealer);
          if (evalD.total < 17) {
            schedule(() => {
              const nextCard = drawCard();
              workingDealer.push(nextCard);
              setDealerHand([...workingDealer]);
              playSfx('deal');
              stepDraw();
            }, 390);
          } else {
            schedule(() => {
              finishRound(pCards, workingDealer, totalStake, handle, false);
            }, 260);
          }
        };

        stepDraw();
      }, 340);
    },
    [drawCard, finishRound, playSfx, schedule],
  );

  const runLiveStandAndReveal = useCallback(
    async (
      gameId: bigint,
      pCards: PlayingCard[],
      upCard: PlayingCard,
      totalStake: number,
      handle: string,
    ) => {
      setLiveBusy(true);
      setPhase('dealer');
      setProofStatus('decrypting');
      setProofLabel('Standing & resolving dealer hole card via Zama KMS...');
      try {
        const skipStand = liveStoodGameIdRef.current === gameId;
        const rev = await liveBlackjackStandAndReveal(
          casino,
          gameId,
          (msg) => {
            if (!mountedRef.current) return;
            setProofLabel(msg);
          },
          {
            skipStand,
            onStandConfirmed: () => {
              liveStoodGameIdRef.current = gameId;
            },
          },
        );
        if (!mountedRef.current) return;

        const holeCard: PlayingCard = {
          id: `bj-live-hole-${gameId.toString()}`,
          ...decodeCardAceLow(rev.dealerHoleCard),
        };
        const extraCards: PlayingCard[] = rev.dealerExtraCards.map((c, idx) => ({
          id: `bj-live-dx-${gameId.toString()}-${idx}`,
          ...decodeCardAceLow(c),
        }));
        const finalDealer = [upCard, holeCard, ...extraCards];
        setDealerHand(finalDealer);
        setDealerRevealed(true);
        playSfx('reveal');

        const holeText = formatCardShort(holeCard);
        let outcome: WagerOutcome = 'loss';
        let payout = 0;
        let tag: HistoryDot['tag'] = 'L';
        let title = 'Dealer Wins';
        let subtitle = `Dealer ${rev.dealerTotal} beats Player ${rev.playerTotal}`;
        let tone: 'neutral' | 'win' | 'loss' | 'gold' = 'loss';

        if (rev.outcome === 3) {
          outcome = 'win';
          payout = Math.round(totalStake * 2.5 * 100) / 100;
          tag = 'BJ';
          title = 'Blackjack! 3:2 Payout';
          subtitle = `+${formatCUSDT(payout)} cUSDT credited`;
          tone = 'gold';
        } else if (rev.outcome === 2) {
          outcome = 'win';
          payout = Math.round(totalStake * 2 * 100) / 100;
          tag = 'W';
          title = rev.dealerTotal > 21 ? 'Dealer Busts' : 'You Win';
          subtitle = `${rev.playerTotal} vs Dealer ${rev.dealerTotal} (+${formatCUSDT(payout)} cUSDT)`;
          tone = 'win';
        } else if (rev.outcome === 1) {
          outcome = 'push';
          payout = totalStake;
          tag = 'P';
          title = 'Push';
          subtitle = `Tied at ${rev.playerTotal} · Stake refunded`;
          tone = 'neutral';
        } else if (rev.playerTotal > 21) {
          title = 'Player Bust';
          subtitle = `Hand exceeded 21 (${rev.playerTotal})`;
        }

        const rId = liveRoundIdRef.current;
        liveGameIdRef.current = null;
        liveStoodGameIdRef.current = null;
        liveRoundIdRef.current = undefined;
        setLiveBusy(false);
        setPhase('settled');
        setProofStatus('verified');
        setProofLabel(`Sepolia #${gameId.toString()} · Hole card ${holeText} KMS verified`);
        setBanner({ title, subtitle, tone });
        setHistory((prev) => [{ id: `bj-${Date.now()}`, tag }, ...prev].slice(0, 12));

        settleWager(
          'blackjack',
          totalStake,
          payout,
          outcome,
          {
            handle,
            roundId: rId,
            fheType: 'euint8',
            secretLabel: 'Dealer Hole Card',
            decryptedValue: `Hole ${holeText} (Dealer ${rev.dealerTotal} vs Player ${rev.playerTotal})`,
            txHash: rev.revealTxHash,
            proofSignature: rev.proofSignature,
          },
          { txHash: rev.revealTxHash },
        );
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Blackjack showdown failed on Sepolia.';
        setLiveBusy(false);
        setPhase('player');
        setProofStatus('encrypted');
        setProofLabel(msg);
        setLiveError(msg);
      }
      void pCards;
    },
    [casino, formatCUSDT, playSfx, settleWager],
  );

  const handleDeal = async () => {
    if (phase === 'player' || phase === 'dealer' || liveBusy) return;
    if (networkMode === 'sepolia' && !walletConnected) {
      openConnectModal('Create a gas-free wallet or connect MetaMask to deal Blackjack on Sepolia.');
      return;
    }
    const cleanWager = Math.round(wager * 100) / 100;
    const balanceOk = (isLiveSepolia && !balanceDecrypted) || cleanWager <= balance;
    if (cleanWager < 5 || cleanWager > 2500 || !balanceOk) return;
    setLiveError(null);
    clearTimers();

    if (isLiveSepolia) {
      setLiveBusy(true);
      setPhase('dealer');
      setBanner(null);
      setDealerRevealed(false);
      setDoubled(false);
      setProofStatus('encrypted');
      setProofLabel('Dealing sealed ConfidentialBlackjack hand on Sepolia...');
      playSfx('deal');
      try {
        const res = await liveBlackjackDeal(casino, cleanWager, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;

        const receipt = placeWager('blackjack', cleanWager, 'euint8', 'Dealer Hole Card (euint8)', {
          handle: res.holeHandle,
          txHash: res.txHash,
          skipBalanceCheck: true,
        });
        if (!receipt) {
          setLiveBusy(false);
          setPhase('idle');
          return;
        }
        const tag = res.gameId.toString();
        const pCards: PlayingCard[] = [
          { id: `bj-live-p0-${tag}`, ...decodeCardAceLow(res.playerCards[0]) },
          { id: `bj-live-p1-${tag}`, ...decodeCardAceLow(res.playerCards[1]) },
        ];
        const upCard: PlayingCard = {
          id: `bj-live-d0-${tag}`,
          ...decodeCardAceLow(res.dealerUpCard),
        };
        const sealedPlaceholder: PlayingCard = {
          id: `bj-live-hole-sealed-${tag}`,
          rank: 'A',
          suit: 'spades',
        };
        liveGameIdRef.current = res.gameId;
        liveStoodGameIdRef.current = null;
        liveRoundIdRef.current = receipt.roundId;
        setActiveHandle(res.holeHandle);
        setActiveStake(receipt.wager);
        setPlayerHand(pCards);
        setDealerHand([upCard, sealedPlaceholder]);
        setDealerRevealed(false);
        setLiveBusy(false);

        const pEval = evaluateBlackjackHand(pCards);
        if (pEval.isBlackjack) {
          await runLiveStandAndReveal(res.gameId, pCards, upCard, receipt.wager, res.holeHandle);
          return;
        }

        setPhase('player');
        setProofStatus('encrypted');
        setProofLabel(`Sepolia #${tag} · Dealer hole card sealed on-chain (euint8)`);
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Blackjack deal failed on Sepolia.';
        setLiveBusy(false);
        setPhase('idle');
        setProofStatus('idle');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const receipt = placeWager('blackjack', cleanWager, 'euint8', 'Dealer Hole Card (euint8)');
    if (!receipt) return;

    liveGameIdRef.current = null;
    liveRoundIdRef.current = undefined;
    const p1 = drawCard();
    const d1 = drawCard();
    const p2 = drawCard();
    const d2 = drawCard();
    const pCards = [p1, p2];
    const dCards = [d1, d2];

    setActiveHandle(receipt.handle);
    setActiveStake(receipt.wager);
    setDoubled(false);
    setPlayerHand(pCards);
    setDealerHand(dCards);
    setDealerRevealed(false);
    setBanner(null);
    setProofStatus('encrypted');
    setProofLabel('Dealer hole card sealed on-chain (euint8)');
    playSfx('deal');

    const pEval = evaluateBlackjackHand(pCards);
    const dEval = evaluateBlackjackHand(dCards);

    if (pEval.isBlackjack || dEval.isBlackjack) {
      setPhase('dealer');
      setProofStatus('decrypting');
      setProofLabel('Natural 21 check: decrypting sealed hole card...');
      schedule(() => {
        setDealerRevealed(true);
        playSfx('reveal');
        schedule(() => {
          finishRound(pCards, dCards, receipt.wager, receipt.handle, pEval.isBlackjack);
        }, 320);
      }, 420);
      return;
    }

    setPhase('player');
  };

  const handleHit = async () => {
    if (phase !== 'player' || !activeHandle || liveBusy) return;
    setLiveError(null);
    const liveGameId = liveGameIdRef.current;
    if (liveGameId !== null) {
      setLiveBusy(true);
      setProofStatus('decrypting');
      setProofLabel('Drawing encrypted Hit card on Sepolia...');
      try {
        const res = await liveBlackjackHit(casino, liveGameId, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;
        const drawn: PlayingCard = {
          id: `bj-live-p${playerHand.length}-${liveGameId.toString()}`,
          ...decodeCardAceLow(res.newCard),
        };
        const nextHand = [...playerHand, drawn];
        setPlayerHand(nextHand);
        setLiveBusy(false);
        playSfx('deal');

        const pEval = evaluateBlackjackHand(nextHand);
        if (pEval.isBust || pEval.total === 21 || res.updatedTotal >= 21) {
          await runLiveStandAndReveal(
            liveGameId,
            nextHand,
            dealerHand[0],
            activeStake,
            activeHandle,
          );
        } else {
          setProofStatus('encrypted');
          setProofLabel(`Sepolia #${liveGameId.toString()} · Hit verified (${pEval.label})`);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Blackjack hit failed on Sepolia.';
        setLiveBusy(false);
        setProofStatus('encrypted');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const nextCard = drawCard();
    const nextHand = [...playerHand, nextCard];
    setPlayerHand(nextHand);
    playSfx('deal');

    const pEval = evaluateBlackjackHand(nextHand);
    if (pEval.isBust) {
      setPhase('dealer');
      setProofStatus('decrypting');
      setProofLabel('Player bust: verifying sealed dealer hole card...');
      schedule(() => {
        setDealerRevealed(true);
        playSfx('reveal');
        schedule(() => {
          finishRound(nextHand, dealerHand, activeStake, activeHandle, false);
        }, 280);
      }, 320);
    } else if (pEval.total === 21) {
      runDealerSequence(nextHand, dealerHand, activeStake, activeHandle);
    }
  };

  const handleStand = async () => {
    if (phase !== 'player' || !activeHandle || liveBusy) return;
    setLiveError(null);
    playSfx('click');
    const liveGameId = liveGameIdRef.current;
    if (liveGameId !== null) {
      await runLiveStandAndReveal(liveGameId, playerHand, dealerHand[0], activeStake, activeHandle);
      return;
    }
    runDealerSequence(playerHand, dealerHand, activeStake, activeHandle);
  };

  const handleDouble = () => {
    if (isLiveSepolia || liveGameIdRef.current !== null) return;
    if (phase !== 'player' || playerHand.length !== 2 || !activeHandle) return;
    if (balance < activeStake) return;

    const extra = placeWager('blackjack', activeStake, 'euint8', 'Blackjack Double Down');
    if (!extra) return;

    const totalStake = Math.round(activeStake * 2 * 100) / 100;
    setActiveStake(totalStake);
    setDoubled(true);

    const nextCard = drawCard();
    const nextHand = [...playerHand, nextCard];
    setPlayerHand(nextHand);
    playSfx('deal');

    const pEval = evaluateBlackjackHand(nextHand);
    if (pEval.isBust) {
      setPhase('dealer');
      schedule(() => {
        setDealerRevealed(true);
        playSfx('reveal');
        schedule(() => {
          finishRound(nextHand, dealerHand, totalStake, activeHandle, false);
        }, 280);
      }, 360);
    } else {
      runDealerSequence(nextHand, dealerHand, totalStake, activeHandle);
    }
  };

  const needsConnect = networkMode === 'sepolia' && !walletConnected;
  const sealedLiveBalance = isLiveSepolia && !balanceDecrypted;
  const playerEval = playerHand.length > 0 ? evaluateBlackjackHand(playerHand) : null;
  const dealerEval = dealerHand.length > 0 ? evaluateBlackjackHand(dealerHand) : null;
  const dealerVisibleVal = dealerHand[0] ? cardPipValue(dealerHand[0]) : 0;
  const canDouble =
    !isLiveSepolia &&
    liveGameIdRef.current === null &&
    phase === 'player' &&
    playerHand.length === 2 &&
    balance >= activeStake;
  const isPlaying = phase === 'player' || phase === 'dealer' || liveBusy;

  const playerCardHighlight: TableCardItem['highlight'] =
    phase === 'settled' && banner
      ? banner.tone === 'gold'
        ? 'gold'
        : banner.tone === 'win'
          ? 'win'
          : banner.tone === 'loss'
            ? 'loss'
            : undefined
      : undefined;

  const tableStake = activeStake > 0 ? activeStake : wager;

  const tableRows = useMemo<TableCardRow[]>(() => {
    const dealerWon =
      phase === 'settled' && Boolean(dealerEval && !dealerEval.isBust && banner?.tone === 'loss');
    const playerWon = phase === 'settled' && (banner?.tone === 'win' || banner?.tone === 'gold');

    const dCards: TableCardItem[] =
      dealerHand.length === 0
        ? [
            { id: 'bj-d-idle-0', rank: 'K', suit: 'spades', hidden: true },
            { id: 'bj-d-idle-1', rank: 'A', suit: 'hearts', hidden: true },
          ]
        : dealerHand.map((card, idx) => ({
            id: card.id,
            rank: card.rank,
            suit: card.suit,
            hidden: idx === 1 && !dealerRevealed,
            highlight: dealerWon ? 'gold' : undefined,
          }));

    const pCards: TableCardItem[] =
      playerHand.length === 0
        ? [
            { id: 'bj-p-idle-0', rank: 'A', suit: 'diamonds', hidden: true },
            { id: 'bj-p-idle-1', rank: 'Q', suit: 'clubs', hidden: true },
          ]
        : playerHand.map((card) => ({
            id: card.id,
            rank: card.rank,
            suit: card.suit,
            hidden: false,
            highlight: playerCardHighlight,
          }));

    return [
      {
        id: 'dealer',
        label: 'DEALER',
        badge:
          dealerHand.length > 0
            ? dealerRevealed && dealerEval
              ? phase === 'settled'
                ? String(dealerEval.total)
                : dealerEval.label
              : `${dealerVisibleVal} + ?`
            : 'STANDS 17',
        subBadge: dealerHand.length > 0 && !dealerRevealed ? 'HOLE SEALED' : undefined,
        cards: dCards,
        winner: dealerWon,
        tone:
          dealerRevealed && dealerEval?.isBust
            ? 'loss'
            : dealerWon
              ? 'gold'
              : 'neutral',
      },
      {
        id: 'player',
        label: 'PLAYER',
        badge: playerEval ? playerEval.label : 'READY',
        subBadge:
          activeStake > 0
            ? `${formatCUSDT(activeStake)} cUSDT${doubled ? ' (2x)' : ''}`
            : undefined,
        cards: pCards,
        winner: playerWon,
        tone: playerEval?.isBlackjack
          ? 'gold'
          : playerEval?.isBust
            ? 'loss'
            : playerWon
              ? 'win'
              : 'neutral',
      },
    ];
  }, [
    activeStake,
    banner?.tone,
    dealerEval,
    dealerHand,
    dealerRevealed,
    dealerVisibleVal,
    doubled,
    formatCUSDT,
    phase,
    playerCardHighlight,
    playerEval,
    playerHand,
  ]);

  return (
    <GameStageFrame
      gameId="blackjack"
      activeHandle={activeHandle}
      proofStatus={proofStatus}
      proofLabel={proofLabel}
      stageHeaderRight={
        <div className="hidden sm:flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#12151B] px-2.5 py-1">
          <span className="font-mono text-[11px] uppercase tracking-wider text-[#8E95A5]">
            Shoe
          </span>
          <div className="flex items-center gap-1">
            {history.slice(0, 7).map((dot) => (
              <span
                key={dot.id}
                className={[
                  'flex h-5 min-w-[20px] items-center justify-center rounded-md border border-white/[0.06] bg-[#161920] px-1.5 font-mono-num text-[11px] font-semibold tabular-nums',
                  dot.tag === 'BJ'
                    ? 'text-[#E6B23C]'
                    : dot.tag === 'W'
                      ? 'text-[#34D399]'
                      : dot.tag === 'P'
                        ? 'text-[#8E95A5]'
                        : 'text-[#F2485B]',
                ].join(' ')}
              >
                {dot.tag}
              </span>
            ))}
          </div>
        </div>
      }
      controls={
        <div className="flex h-full flex-col justify-between gap-4">
          <div className="space-y-4">
            <WagerAmountField
              value={wager}
              onChange={setWager}
              min={5}
              max={2500}
              disabled={isPlaying}
              label="Hand Wager"
            />

            {/* Quick chip denominations */}
            <div className="grid grid-cols-5 gap-1.5">
              {CHIP_PRESETS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={isPlaying || (!sealedLiveBalance && !needsConnect && chip > balance)}
                  onClick={() => {
                    setWager(chip);
                    playSfx('click');
                  }}
                  className={[
                    'h-9 sm:h-8 rounded-lg border font-mono-num text-[12px] font-semibold tabular-nums transition-colors cursor-pointer disabled:opacity-35',
                    wager === chip
                      ? 'border-[#E6B23C]/70 bg-[#181C24] text-[#F4F5F7]'
                      : 'border-white/[0.08] bg-[#12151B] text-[#8E95A5] hover:border-white/[0.16] hover:text-[#F4F5F7]',
                  ].join(' ')}
                >
                  {chip}
                </button>
              ))}
            </div>

            {/* Action Controls */}
            {phase === 'player' ? (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={liveBusy}
                  onClick={handleHit}
                  className="flex h-12 w-full items-center justify-center rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 text-[15px] font-semibold text-[#0B0C0E] transition-colors active:scale-[0.985] cursor-pointer"
                >
                  {liveBusy ? 'Confirming on Sepolia...' : 'Hit Card'}
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={liveBusy}
                    onClick={handleStand}
                    className="flex h-11 items-center justify-center rounded-lg border border-white/[0.1] bg-[#181C24] hover:border-white/[0.2] disabled:opacity-45 text-[14px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
                  >
                    Stand
                  </button>
                  <button
                    type="button"
                    disabled={!canDouble || liveBusy}
                    title={isLiveSepolia ? 'Double Down is Practice-only on Sepolia contract' : undefined}
                    onClick={handleDouble}
                    className="flex h-11 items-center justify-center rounded-lg border border-white/[0.1] bg-[#181C24] hover:border-white/[0.2] disabled:opacity-35 text-[14px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
                  >
                    Double 2x
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={
                  phase === 'dealer' ||
                  liveBusy ||
                  wager < 5 ||
                  wager > 2500 ||
                  (!needsConnect && !sealedLiveBalance && wager > balance)
                }
                onClick={handleDeal}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 text-[15px] font-semibold text-[#0B0C0E] transition-colors active:scale-[0.985] cursor-pointer"
              >
                <span>
                  {phase === 'dealer' || liveBusy
                    ? isLiveSepolia
                      ? 'Confirming on Sepolia...'
                      : 'Dealer Resolving...'
                    : needsConnect
                      ? 'Connect Wallet to Deal'
                      : 'Deal Hand'}
                </span>
              </button>
            )}

            {liveError ? (
              <div className="rounded-lg bg-[#2A141A] border border-[#F2485B]/35 px-3 py-2 text-[12px] leading-snug text-[#FCA5A5] break-words [overflow-wrap:anywhere]">
                {liveError}
              </div>
            ) : null}
          </div>

          {/* High-Limit Table Rules Card */}
          <div className="rounded-lg border border-white/[0.08] bg-[#12151B] p-3.5 space-y-2 text-[13px]">
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Natural Blackjack</span>
              <span className="font-mono-num font-semibold tabular-nums text-[#E6B23C]">3:2 (2.50x)</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Standard Win</span>
              <span className="font-mono-num font-semibold tabular-nums text-[#F4F5F7]">1:1 (2.00x)</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#8E95A5]">Dealer Rule</span>
              <span className="font-mono text-[12px] text-[#F4F5F7]">Stands on all 17s</span>
            </div>
            <div className="flex items-center justify-between pt-1 border-t border-white/[0.06]">
              <span className="text-[#8E95A5]">Hole Card Cipher</span>
              <span className="inline-flex items-center gap-1 font-mono text-[12px] text-[#8E95A5]">
                <Lock className="h-3 w-3" /> euint8
              </span>
            </div>
          </div>
        </div>
      }
      stage={
        <div className="flex h-full w-full flex-col justify-between gap-1.5 sm:gap-2 overflow-hidden px-2 py-2 sm:px-4 sm:pt-3 sm:pb-3">
          {/* Top Outcome / Salon Table Ribbon */}
          <div className="flex min-h-[38px] sm:h-[46px] w-full min-w-0 shrink-0 items-center justify-center sm:pr-[210px] xl:pr-0">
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
                headline={banner.subtitle}
              />
            ) : (
              <div className="flex min-w-0 flex-col items-center text-center">
                <span className="truncate max-w-full font-display text-[11.5px] sm:text-[13px] font-semibold uppercase tracking-[0.16em] sm:tracking-[0.24em] text-[#9BA3B4]">
                  Confidential 21 Salon
                </span>
                <span className="hidden min-[400px]:inline mt-0.5 truncate max-w-full font-mono text-[9.5px] sm:text-[11px] tracking-[0.08em] sm:tracking-[0.14em] text-[#6B7384]">
                  ZAMA FHE SEALED HOLE CARD · KMS SHOWDOWN PROOF
                </span>
              </div>
            )}
          </div>

          {/* Center Real-Time 3D PBR Monte Carlo Blackjack Table */}
          <ThreeCardTableStage
            layout="rows"
            tableVariant="blackjack"
            rows={tableRows}
            potAmount={tableStake}
            potLabel={`STAKE ${formatCUSDT(tableStake)} cUSDT${doubled ? ' · 2X' : ''}`}
            outcome={
              banner?.tone === 'win' || banner?.tone === 'gold'
                ? 'win'
                : banner?.tone === 'loss'
                  ? 'loss'
                  : banner?.tone === 'neutral'
                    ? 'push'
                    : null
            }
            className="min-h-0 flex-1 w-full"
          />
        </div>
      }
    />
  );
}

export default BlackjackGame;
