import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  Lock,
  Minus,
  Plus,
} from 'lucide-react';
import {
  GameStageFrame,
  StageResultPlaque,
  WagerAmountField,
  type StageProofStatus,
} from '@/components/shell';
import { ThreeLiarsDiceStage } from '@/components/three/ThreeLiarsDiceStage';
import {
  liveLiarsBid,
  liveLiarsCallAndSettle,
  liveLiarsCreate,
} from '@/lib/fhe';
import { useCasino, type WagerOutcome } from '@/store/casinoStore';

type LiarsPhase = 'idle' | 'player-turn' | 'opponent-turn' | 'revealed';

interface DiceBid {
  quantity: number;
  face: number; // 1..6
  by: 'player' | 'opponent';
}

const PIP_LAYOUTS: Record<number, readonly [number, number][]> = {
  1: [[50, 50]],
  2: [
    [28, 28],
    [72, 72],
  ],
  3: [
    [28, 28],
    [50, 50],
    [72, 72],
  ],
  4: [
    [28, 28],
    [72, 28],
    [28, 72],
    [72, 72],
  ],
  5: [
    [28, 28],
    [72, 28],
    [50, 50],
    [28, 72],
    [72, 72],
  ],
  6: [
    [28, 24],
    [72, 24],
    [28, 50],
    [72, 50],
    [28, 76],
    [72, 76],
  ],
};

function MiniDieFaceIcon({ face, active }: { face: number; active: boolean }) {
  const pips = PIP_LAYOUTS[face] ?? PIP_LAYOUTS[1];
  return (
    <svg viewBox="0 0 100 100" className="h-5 w-5 shrink-0" aria-hidden="true">
      <rect
        x="6"
        y="6"
        width="88"
        height="88"
        rx="18"
        fill={active ? '#E6B23C' : '#161920'}
        stroke={active ? '#FFE099' : 'rgba(255,255,255,0.16)'}
        strokeWidth="5"
      />
      {pips.map(([cx, cy], idx) => (
        <circle
          key={idx}
          cx={cx}
          cy={cy}
          r={face === 1 ? 13 : 9.5}
          fill={active ? '#0B0C0E' : '#F4F5F7'}
        />
      ))}
    </svg>
  );
}

function DiegeticRollPips({
  dice,
  challengedFace,
  revealed,
}: {
  dice: readonly number[];
  challengedFace: number | null;
  revealed: boolean;
}) {
  return (
    <div className="flex items-center gap-0.5 sm:gap-1">
      {dice.map((val, idx) => {
        const matched = revealed && challengedFace === val;
        const dimmed = revealed && challengedFace !== null && challengedFace !== val;
        return (
          <span
            key={idx}
            className={[
              'inline-flex h-4.5 w-4.5 sm:h-5 sm:w-5 items-center justify-center rounded border font-mono-num text-[10.5px] sm:text-[11.5px] font-bold tabular-nums transition-colors',
              matched
                ? 'border-[#E6B23C] bg-[#E6B23C]/18 text-[#E6B23C]'
                : dimmed
                  ? 'border-white/[0.06] bg-[#161920] text-[#8E95A5]/50'
                  : 'border-white/[0.1] bg-[#181C24] text-[#F4F5F7]',
            ].join(' ')}
          >
            {val}
          </span>
        );
      })}
    </div>
  );
}

function rollCup(): number[] {
  return Array.from({ length: 5 }, () => Math.floor(Math.random() * 6) + 1);
}

function isBidHigher(nextQty: number, nextFace: number, prev: DiceBid | null): boolean {
  if (!prev) return nextQty >= 1 && nextQty <= 10 && nextFace >= 1 && nextFace <= 6;
  if (nextQty > 10 || nextFace < 1 || nextFace > 6) return false;
  if (nextQty > prev.quantity) return true;
  if (nextQty === prev.quantity && nextFace > prev.face) return true;
  return false;
}

function nextMinimumBid(prev: DiceBid | null): { quantity: number; face: number } {
  if (!prev) return { quantity: 2, face: 3 };
  if (prev.face < 6) {
    return { quantity: prev.quantity, face: prev.face + 1 };
  }
  return { quantity: Math.min(10, prev.quantity + 1), face: 1 };
}

export function LiarsDiceGame() {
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

  const [wager, setWager] = useState<number>(25);
  const [activeStake, setActiveStake] = useState<number>(0);

  const [phase, setPhase] = useState<LiarsPhase>('idle');
  const [playerDice, setPlayerDice] = useState<number[]>([2, 4, 4, 5, 6]);
  const [opponentDice, setOpponentDice] = useState<number[]>([1, 3, 4, 5, 5]);
  const [cupPeeking, setCupPeeking] = useState<boolean>(true);
  const [rollTrigger, setRollTrigger] = useState<number>(0);
  const [opponentRattleTrigger, setOpponentRattleTrigger] = useState<number>(0);

  const [currentBid, setCurrentBid] = useState<DiceBid | null>(null);
  const [bidHistory, setBidHistory] = useState<DiceBid[]>([]);
  const [draftQty, setDraftQty] = useState<number>(2);
  const [draftFace, setDraftFace] = useState<number>(4);

  const [showdown, setShowdown] = useState<{
    caller: 'player' | 'opponent';
    challengedBid: DiceBid;
    actualCount: number;
    playerWon: boolean;
    payout: number;
  } | null>(null);

  const [activeHandle, setActiveHandle] = useState<string | null>(null);
  const [proofStatus, setProofStatus] = useState<StageProofStatus>('idle');
  const [proofLabel, setProofLabel] = useState<string>(
    'Both 5-dice cups stay ACL-encrypted in euint8[5] until a challenge',
  );
  const [liveBusy, setLiveBusy] = useState<boolean>(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  const timerRef = useRef<number | null>(null);
  const liveMatchIdRef = useRef<bigint | null>(null);
  const liveRoundIdRef = useRef<string | undefined>(undefined);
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

  const resolveChallenge = useCallback(
    (
      caller: 'player' | 'opponent',
      challengedBid: DiceBid,
      pDice: number[],
      oDice: number[],
      stake: number,
      handle: string,
    ) => {
      const allTen = [...pDice, ...oDice];
      const actualCount = allTen.filter((d) => d === challengedBid.face).length;
      const bidWasTrue = actualCount >= challengedBid.quantity;
      const bidderWon = bidWasTrue;
      const playerWon =
        (challengedBid.by === 'player' && bidderWon) ||
        (challengedBid.by === 'opponent' && !bidderWon);

      const payout = playerWon ? Math.round(stake * 2 * 100) / 100 : 0;
      const outcome: WagerOutcome = playerWon ? 'win' : 'loss';

      setCupPeeking(true);
      setPhase('revealed');
      setShowdown({
        caller,
        challengedBid,
        actualCount,
        playerWon,
        payout,
      });
      setProofStatus('verified');
      setProofLabel(
        `KMS revealed 10 dice: found ${actualCount}x [${challengedBid.face}] vs bid ${challengedBid.quantity}x [${challengedBid.face}]`,
      );
      playSfx('reveal');

      settleWager('liars-dice', stake, payout, outcome, {
        handle,
        fheType: 'euint8[5]',
        secretLabel: '10-Dice Bluff Challenge Reveal',
        decryptedValue: `Actual ${actualCount}x [${challengedBid.face}] vs Bid ${challengedBid.quantity}x [${challengedBid.face}] (${playerWon ? 'Player Won' : 'House Won'})`,
      });
    },
    [playSfx, settleWager],
  );

  const settleLiveChallenge = useCallback(
    async (
      matchId: bigint,
      caller: 'player' | 'opponent',
      challengedBid: DiceBid,
      alreadyCalled: boolean,
      stake: number,
      handle: string,
    ) => {
      setLiveBusy(true);
      setPhase('opponent-turn');
      setProofStatus('decrypting');
      setProofLabel(
        caller === 'opponent'
          ? 'House called LIAR! Polling Zama KMS 10-dice showdown...'
          : 'Calling LIAR! Lifting both sealed cups on Sepolia...',
      );
      try {
        const rev = await liveLiarsCallAndSettle(casino, matchId, alreadyCalled, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;

        const playerWon = walletAddress
          ? rev.winner.toLowerCase() === walletAddress.toLowerCase()
          : (challengedBid.by === 'player' && rev.bidWasValid) ||
            (challengedBid.by === 'opponent' && !rev.bidWasValid);
        const payout = playerWon ? Math.round(stake * 2 * 100) / 100 : 0;
        const outcome: WagerOutcome = playerWon ? 'win' : 'loss';
        const rId = liveRoundIdRef.current;
        liveMatchIdRef.current = null;
        liveRoundIdRef.current = undefined;

        setPlayerDice(rev.p1Dice);
        setOpponentDice(rev.p2Dice);
        setCupPeeking(true);
        setLiveBusy(false);
        setPhase('revealed');
        setShowdown({
          caller,
          challengedBid,
          actualCount: rev.totalMatching,
          playerWon,
          payout,
        });
        setProofStatus('verified');
        setProofLabel(
          `Sepolia #${matchId.toString()} · KMS revealed ${rev.totalMatching}x [${challengedBid.face}] vs bid ${challengedBid.quantity}x [${challengedBid.face}]`,
        );
        playSfx('reveal');

        settleWager(
          'liars-dice',
          stake,
          payout,
          outcome,
          {
            handle,
            roundId: rId,
            fheType: 'euint8[5]',
            secretLabel: '10-Dice Bluff Challenge Reveal',
            decryptedValue: `Actual ${rev.totalMatching}x [${challengedBid.face}] vs Bid ${challengedBid.quantity}x [${challengedBid.face}] (${playerWon ? 'Player Won' : 'House Won'})`,
            txHash: rev.revealTxHash,
            proofSignature: rev.proofSignature,
          },
          { txHash: rev.revealTxHash },
        );
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : "Liar's Dice settlement failed on Sepolia.";
        setLiveBusy(false);
        setPhase('player-turn');
        setProofStatus('encrypted');
        setProofLabel(msg);
        setLiveError(msg);
      }
    },
    [casino, playSfx, settleWager, walletAddress],
  );

  const handleStartRound = async () => {
    if (phase === 'player-turn' || phase === 'opponent-turn' || liveBusy) return;
    if (networkMode === 'sepolia' && !walletConnected) {
      openConnectModal("Create a gas-free wallet or connect MetaMask to play Liar's Dice on Sepolia.");
      return;
    }
    const cleanWager = Math.round(wager * 100) / 100;
    const sealedLiveBalance = isLiveSepolia && !balanceDecrypted;
    if (cleanWager < 5 || cleanWager > 1000 || (!sealedLiveBalance && cleanWager > balance)) return;
    setLiveError(null);
    clearTimer();

    const pickBestDraft = (dice: number[]) => {
      const counts = [0, 0, 0, 0, 0, 0, 0];
      for (const d of dice) counts[d] += 1;
      let bestFace = 4;
      let bestCount = 0;
      for (let f = 1; f <= 6; f += 1) {
        if (counts[f] >= bestCount) {
          bestCount = counts[f];
          bestFace = f;
        }
      }
      return { qty: Math.max(2, bestCount), face: bestFace };
    };

    if (isLiveSepolia) {
      setLiveBusy(true);
      setProofStatus('encrypted');
      setProofLabel('Rolling sealed soloMode cups vs. House on Sepolia...');
      playSfx('deal');
      try {
        const res = await liveLiarsCreate(casino, cleanWager, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;
        const receipt = placeWager(
          'liars-dice',
          cleanWager,
          'euint8[5]',
          "Liar's Dice Private Cup Roll",
          { handle: res.stakeHandle, txHash: res.txHash, skipBalanceCheck: true },
        );
        setLiveBusy(false);
        if (!receipt) return;
        const best = pickBestDraft(res.playerDice);
        liveMatchIdRef.current = res.matchId;
        liveRoundIdRef.current = receipt.roundId;
        setActiveHandle(res.stakeHandle);
        setActiveStake(receipt.wager);
        setPlayerDice(res.playerDice);
        setOpponentDice([1, 1, 1, 1, 1]);
        setCupPeeking(true);
        setRollTrigger((prev) => prev + 1);
        setCurrentBid(null);
        setBidHistory([]);
        setShowdown(null);
        setDraftQty(best.qty);
        setDraftFace(best.face);
        setPhase('player-turn');
        setProofStatus('encrypted');
        setProofLabel(
          `Sepolia #${res.matchId.toString()} · Your cup decrypted via EIP-712 · House sealed`,
        );
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : "Failed to create Liar's Dice match on Sepolia.";
        setLiveBusy(false);
        setProofStatus('idle');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    const receipt = placeWager(
      'liars-dice',
      cleanWager,
      'euint8[5]',
      "Liar's Dice Private Cup Roll",
    );
    if (!receipt) return;

    liveMatchIdRef.current = null;
    liveRoundIdRef.current = undefined;
    const pRoll = rollCup();
    const oRoll = rollCup();
    const best = pickBestDraft(pRoll);

    setActiveHandle(receipt.handle);
    setActiveStake(receipt.wager);
    setPlayerDice(pRoll);
    setOpponentDice(oRoll);
    setCupPeeking(true);
    setRollTrigger((prev) => prev + 1);
    setCurrentBid(null);
    setBidHistory([]);
    setShowdown(null);
    setDraftQty(best.qty);
    setDraftFace(best.face);
    setPhase('player-turn');
    setProofStatus('encrypted');
    setProofLabel('Your cup decrypted locally · House cup sealed in euint8[5]');
    playSfx('deal');
  };

  const triggerOpponentTurn = useCallback(
    (
      latestBid: DiceBid,
      pDice: number[],
      oDice: number[],
      stake: number,
      handle: string,
    ) => {
      setPhase('opponent-turn');
      setProofLabel('House evaluating sealed cup odds...');

      timerRef.current = window.setTimeout(() => {
        // Count rival's own matches for the player's claimed face
        const ownMatching = oDice.filter((d) => d === latestBid.face).length;
        const unknownNeeded = latestBid.quantity - ownMatching;
        // Expected matches among player's 5 dice is ~0.83 (max 5)
        const shouldCallLiar =
          latestBid.quantity >= 10 ||
          unknownNeeded >= 4 ||
          (unknownNeeded === 3 && Math.random() < 0.72) ||
          (unknownNeeded === 2 && latestBid.quantity >= 4 && Math.random() < 0.34);

        if (shouldCallLiar) {
          setProofStatus('decrypting');
          setProofLabel('House called LIAR! Decrypting both cups via KMS...');
          resolveChallenge('opponent', latestBid, pDice, oDice, stake, handle);
          return;
        }

        // Compute smart legal raise for rival
        const oppCounts = [0, 0, 0, 0, 0, 0, 0];
        for (const d of oDice) oppCounts[d] += 1;

        let chosenQty = latestBid.quantity;
        let chosenFace = latestBid.face;

        // Try raising face at same quantity if rival holds >= 1 of a higher face
        let foundSameQty = false;
        for (let f = latestBid.face + 1; f <= 6; f += 1) {
          if (oppCounts[f] >= 2 || (oppCounts[f] >= 1 && latestBid.quantity <= 3)) {
            chosenQty = latestBid.quantity;
            chosenFace = f;
            foundSameQty = true;
            break;
          }
        }

        if (!foundSameQty) {
          // Raise quantity by 1 on rival's strongest face
          let bestF = 6;
          let maxC = -1;
          for (let f = 1; f <= 6; f += 1) {
            if (oppCounts[f] >= maxC) {
              maxC = oppCounts[f];
              bestF = f;
            }
          }
          if (latestBid.quantity < 10) {
            chosenQty = latestBid.quantity + 1;
            chosenFace = bestF;
          } else {
            const minNext = nextMinimumBid(latestBid);
            chosenQty = minNext.quantity;
            chosenFace = minNext.face;
          }
        }

        const rivalBid: DiceBid = {
          quantity: chosenQty,
          face: chosenFace,
          by: 'opponent',
        };
        setCurrentBid(rivalBid);
        setBidHistory((prev) => [rivalBid, ...prev].slice(0, 6));
        setOpponentRattleTrigger((prev) => prev + 1);
        const minNext = nextMinimumBid(rivalBid);
        setDraftQty(minNext.quantity);
        setDraftFace(minNext.face);
        setPhase('player-turn');
        setProofLabel(`House bid ${rivalBid.quantity}x [${rivalBid.face}] · Your turn to Raise or Call LIAR`);
        playSfx('chip');
      }, 720);
    },
    [playSfx, resolveChallenge],
  );

  const handlePlaceBid = async () => {
    if (phase !== 'player-turn' || !activeHandle || liveBusy) return;
    if (!isBidHigher(draftQty, draftFace, currentBid)) return;
    setLiveError(null);

    const myBid: DiceBid = { quantity: draftQty, face: draftFace, by: 'player' };
    const liveMatchId = liveMatchIdRef.current;

    if (liveMatchId !== null) {
      setLiveBusy(true);
      setPhase('opponent-turn');
      setProofLabel(`Submitting bid ${myBid.quantity}x [${myBid.face}] on Sepolia...`);
      playSfx('click');
      try {
        const res = await liveLiarsBid(casino, liveMatchId, myBid.quantity, myBid.face, (msg) => {
          if (!mountedRef.current) return;
          setProofLabel(msg);
        });
        if (!mountedRef.current) return;

        // MatchState.ReadyToSettle === 3 means on-chain solo bot called LIAR on our bid
        if (res.state === 3) {
          setCurrentBid(myBid);
          setBidHistory((prev) => [myBid, ...prev].slice(0, 6));
          await settleLiveChallenge(liveMatchId, 'opponent', myBid, true, activeStake, activeHandle);
          return;
        }

        const rivalBid: DiceBid = {
          quantity: res.lastBidQty,
          face: res.lastBidFace,
          by: 'opponent',
        };
        setCurrentBid(rivalBid);
        setBidHistory((prev) => [rivalBid, myBid, ...prev].slice(0, 6));
        setOpponentRattleTrigger((prev) => prev + 1);
        const minNext = nextMinimumBid(rivalBid);
        setDraftQty(minNext.quantity);
        setDraftFace(minNext.face);
        setLiveBusy(false);
        setPhase('player-turn');
        setProofStatus('encrypted');
        setProofLabel(
          `Sepolia #${liveMatchId.toString()} · House bid ${rivalBid.quantity}x [${rivalBid.face}] · Raise or Call LIAR`,
        );
        playSfx('chip');
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Bid submission failed on Sepolia.';
        setLiveBusy(false);
        setPhase('player-turn');
        setProofLabel(msg);
        setLiveError(msg);
      }
      return;
    }

    setCurrentBid(myBid);
    setBidHistory((prev) => [myBid, ...prev].slice(0, 6));
    playSfx('click');

    triggerOpponentTurn(myBid, playerDice, opponentDice, activeStake, activeHandle);
  };

  const handleCallLiar = async () => {
    if (phase !== 'player-turn' || !currentBid || !activeHandle || liveBusy) return;
    setLiveError(null);
    const liveMatchId = liveMatchIdRef.current;
    if (liveMatchId !== null) {
      await settleLiveChallenge(liveMatchId, 'player', currentBid, false, activeStake, activeHandle);
      return;
    }
    setProofStatus('decrypting');
    setProofLabel('You called LIAR! Decrypting all 10 dice via Zama KMS...');
    resolveChallenge('player', currentBid, playerDice, opponentDice, activeStake, activeHandle);
  };

  const handleTogglePeek = useCallback(() => {
    if (phase === 'idle' || phase === 'revealed') return;
    setCupPeeking((p) => !p);
    playSfx('toggle');
  }, [phase, playSfx]);

  const needsConnect = networkMode === 'sepolia' && !walletConnected;
  const sealedLiveBalance = isLiveSepolia && !balanceDecrypted;
  const isActiveRound = phase === 'player-turn' || phase === 'opponent-turn';
  const validDraft = isBidHigher(draftQty, draftFace, currentBid);
  const challengedFace = showdown?.challengedBid.face ?? null;
  const playerDiceVisible = phase !== 'idle' && (cupPeeking || phase === 'revealed');

  return (
    <GameStageFrame
      gameId="liars-dice"
      activeHandle={activeHandle}
      proofStatus={proofStatus}
      proofLabel={proofLabel}
      stageHeaderRight={
        <div className="hidden sm:flex items-center gap-2 rounded-md border border-white/[0.08] bg-[#12151C]/90 backdrop-blur-sm px-2.5 py-1 font-mono text-[11px]">
          <span className="text-[#F4F5F7]">10 DICE TOTAL</span>
          <span className="text-white/20">·</span>
          <span className="text-[#8E95A5]">EXACT FACE COUNT</span>
        </div>
      }
      controls={
        <div className="flex h-full flex-col justify-between gap-3.5">
          <div className="space-y-3.5">
            <WagerAmountField
              value={wager}
              onChange={setWager}
              min={5}
              max={1000}
              disabled={isActiveRound}
              label="Table Stake (2x Payout)"
            />
            <div className="grid grid-cols-5 gap-1.5">
              {[10, 25, 50, 100].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  disabled={isActiveRound || liveBusy || (!sealedLiveBalance && !needsConnect && balance < amt)}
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
                disabled={isActiveRound || balance < 5}
                onClick={() => {
                  setWager(Math.min(1000, Math.floor(balance)));
                  playSfx('click');
                }}
                className="h-8 sm:h-7 rounded-md bg-[#1D212B] hover:bg-[#252A37] border border-white/[0.08] font-mono text-[12px] font-semibold text-[#E6B23C] transition-colors cursor-pointer disabled:opacity-40"
              >
                Max
              </button>
            </div>

            {/* Active Bidding Stepper when in Round */}
            {isActiveRound ? (
              <div className="space-y-3 rounded-lg border border-white/[0.08] bg-[#12151B] p-3">
                {/* Quantity Stepper */}
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-[#F4F5F7]">Quantity</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Decrease bid quantity"
                      disabled={phase !== 'player-turn' || draftQty <= 1}
                      onClick={() => {
                        setDraftQty((q) => Math.max(1, q - 1));
                        playSfx('click');
                      }}
                      className="flex h-9 w-9 sm:h-8 sm:w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#181C24] hover:bg-[#202531] text-[#F4F5F7] cursor-pointer disabled:opacity-35"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="w-8 text-center font-mono-num text-[16px] font-bold text-[#E6B23C]">
                      {draftQty}
                    </span>
                    <button
                      type="button"
                      aria-label="Increase bid quantity"
                      disabled={phase !== 'player-turn' || draftQty >= 10}
                      onClick={() => {
                        setDraftQty((q) => Math.min(10, q + 1));
                        playSfx('click');
                      }}
                      className="flex h-9 w-9 sm:h-8 sm:w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#181C24] hover:bg-[#202531] text-[#F4F5F7] cursor-pointer disabled:opacity-35"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Face Selector 1..6 */}
                <div className="space-y-1.5">
                  <span className="text-[12px] font-semibold text-[#8E95A5]">Die Face</span>
                  <div className="grid grid-cols-6 gap-1">
                    {[1, 2, 3, 4, 5, 6].map((f) => {
                      const active = draftFace === f;
                      return (
                        <button
                          key={f}
                          type="button"
                          aria-label={`Select die face ${f}`}
                          aria-pressed={active}
                          disabled={phase !== 'player-turn'}
                          onClick={() => {
                            setDraftFace(f);
                            playSfx('click');
                          }}
                          className={[
                            'flex h-9 items-center justify-center rounded-lg border transition-colors cursor-pointer',
                            active
                              ? 'border-[#E6B23C]/75 bg-[#181C24]'
                              : 'border-white/[0.08] bg-[#12151B] hover:bg-[#181C24]',
                          ].join(' ')}
                        >
                          <MiniDieFaceIcon face={f} active={active} />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={phase !== 'player-turn' || !validDraft}
                  onClick={handlePlaceBid}
                  className="flex h-11 w-full items-center justify-center rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-40 text-[14px] font-semibold text-[#0B0C0E] transition-all active:scale-[0.985] cursor-pointer"
                >
                  {phase === 'opponent-turn'
                    ? 'House Thinking...'
                    : validDraft
                      ? `Place Bid: ${draftQty}x [${draftFace}]`
                      : 'Raise Quantity or Face'}
                </button>

                <button
                  type="button"
                  disabled={phase !== 'player-turn' || !currentBid}
                  onClick={handleCallLiar}
                  className="flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-[#F2485B]/45 bg-[#181C24] hover:border-[#F2485B]/75 disabled:opacity-35 text-[13px] font-bold uppercase tracking-wider text-[#F2485B] transition-colors cursor-pointer"
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>Call LIAR!</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={
                  liveBusy ||
                  wager < 5 ||
                  wager > 1000 ||
                  (!needsConnect && !sealedLiveBalance && wager > balance)
                }
                onClick={handleStartRound}
                className="flex h-12 w-full items-center justify-center rounded-lg bg-[#E6B23C] hover:bg-[#F0C04F] disabled:opacity-45 text-[15px] font-semibold text-[#0B0C0E] transition-all active:scale-[0.985] cursor-pointer"
              >
                {liveBusy
                  ? 'Rolling on Sepolia...'
                  : needsConnect
                    ? 'Connect Wallet to Roll'
                    : phase === 'revealed'
                      ? `Roll New Match (${formatCUSDT(wager)} cUSDT)`
                      : `Roll Encrypted Cups (${formatCUSDT(wager)} cUSDT)`}
              </button>
            )}

            {liveError ? (
              <div className="rounded-lg bg-[#2A141A] border border-[#F2485B]/35 px-3 py-2 text-[12px] leading-snug text-[#FCA5A5] break-words [overflow-wrap:anywhere]">
                {liveError}
              </div>
            ) : null}
          </div>

          {/* House 2x Payout Summary */}
          <div className="rounded-lg border border-white/[0.08] bg-[#12151B] p-3 text-[12px] space-y-1 text-[#8E95A5]">
            <div className="flex items-center justify-between">
              <span>Table Pot</span>
              <span className="font-mono-num font-semibold text-[#34D399]">
                {formatCUSDT((isActiveRound ? activeStake : wager) * 2)} cUSDT (2.00x)
              </span>
            </div>
            <div>Bid exact total count of a face across all 10 dice, or call LIAR to reveal the house cup.</div>
          </div>
        </div>
      }
      stage={
        <div className="relative flex h-full w-full flex-col overflow-hidden">
          {/* Full-Bleed Real-Time Three.js PBR Octagonal Dice Tray & Sculpted Leather Cups */}
          <ThreeLiarsDiceStage
            phase={phase}
            playerDice={playerDice}
            opponentDice={opponentDice}
            cupPeeking={cupPeeking}
            rollTrigger={rollTrigger}
            opponentRattleTrigger={opponentRattleTrigger}
            challengedFace={challengedFace}
            outcome={showdown ? (showdown.playerWon ? 'win' : 'loss') : null}
            onTogglePeek={handleTogglePeek}
            className="h-full w-full flex-1 min-h-0"
          />

          {/* Top-Left Minimal Diegetic Label: Opponent Dice (Sealed vs Revealed) */}
          <div className="pointer-events-none absolute left-2 top-2 sm:left-4 sm:top-3 z-10 flex max-w-[calc(100%-16px)] sm:max-w-none items-center gap-1.5 sm:gap-3 rounded-lg border border-white/[0.09] bg-[#12151C]/90 backdrop-blur-sm px-2 py-1 sm:px-3 sm:py-1.5">
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <span className="h-1.5 w-1.5 rounded-full bg-[#F2485B]" />
              <span className="font-display text-[11px] sm:text-[12.5px] font-bold uppercase tracking-wider text-[#F4F5F7]">
                House Dice
              </span>
            </div>

            <span className="h-3 sm:h-3.5 w-px bg-white/[0.1] shrink-0" aria-hidden="true" />

            {phase === 'revealed' ? (
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span className="hidden sm:inline font-mono text-[11px] uppercase tracking-wider text-[#E6B23C]">
                  Revealed
                </span>
                <DiegeticRollPips
                  dice={opponentDice}
                  challengedFace={challengedFace}
                  revealed
                />
              </div>
            ) : (
              <span className="inline-flex items-center gap-1 sm:gap-1.5 font-mono text-[10px] sm:text-[11px] text-[#8E95A5] truncate">
                <Lock className="h-2.5 w-2.5 sm:h-3 sm:w-3 shrink-0 text-[#E6B23C]/80" />
                {phase === 'opponent-turn' ? (
                  <>
                    <span className="sm:hidden">Thinking...</span>
                    <span className="hidden sm:inline">House Weighing Bid...</span>
                  </>
                ) : (
                  <>
                    <span className="sm:hidden">Sealed</span>
                    <span className="hidden sm:inline">Sealed · euint8[5]</span>
                  </>
                )}
              </span>
            )}
          </div>

          {/* Bottom Minimal Diegetic HUD Rail: Your Dice + Active Bid / Showdown Verdict */}
          <div className="pointer-events-none absolute inset-x-2 bottom-2 sm:inset-x-4 sm:bottom-3 z-10 flex flex-wrap items-end justify-between gap-1.5 sm:gap-2.5">
            {/* Bottom-Left: Your Dice (Seat 1) + Lift-to-Peek / Shield Cup Control */}
            <div className="pointer-events-auto flex items-center gap-2 sm:gap-3 rounded-lg border border-white/[0.09] bg-[#12151C]/92 backdrop-blur-sm px-2 py-1.5 sm:px-3 sm:py-2">
              <div className="flex flex-col gap-0.5 sm:gap-1">
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#E6B23C]" />
                  <span className="font-display text-[11px] sm:text-[12.5px] font-bold uppercase tracking-wider text-[#F4F5F7]">
                    Your Dice
                  </span>
                  {activeStake > 0 && phase !== 'idle' && (
                    <span className="rounded border border-[#E6B23C]/25 bg-[#181C24] px-1 sm:px-1.5 py-0.5 font-mono-num text-[9.5px] sm:text-[10.5px] font-semibold text-[#E6B23C]">
                      Pot {formatCUSDT(activeStake * 2)}
                    </span>
                  )}
                </div>

                {playerDiceVisible ? (
                  <DiegeticRollPips
                    dice={playerDice}
                    challengedFace={challengedFace}
                    revealed={phase === 'revealed'}
                  />
                ) : (
                  <span className="font-mono text-[10px] sm:text-[11px] text-[#8E95A5]">
                    {phase === 'idle' ? 'Ready to Roll' : 'Cup Shielded'}
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={phase === 'idle' || phase === 'revealed'}
                onClick={handleTogglePeek}
                className="inline-flex h-7 sm:h-8 shrink-0 items-center gap-1 sm:gap-1.5 rounded-md border border-white/[0.1] bg-[#181C24] hover:bg-[#202531] px-2 sm:px-2.5 font-mono text-[10.5px] sm:text-[11px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-40"
              >
                {cupPeeking ? (
                  <>
                    <EyeOff className="h-3 w-3 text-[#8E95A5]" />
                    <span className="sm:hidden">Shield</span>
                    <span className="hidden sm:inline">Shield Cup</span>
                  </>
                ) : (
                  <>
                    <Eye className="h-3 w-3 text-[#E6B23C]" />
                    <span className="sm:hidden">Peek</span>
                    <span className="hidden sm:inline">Lift to Peek</span>
                  </>
                )}
              </button>
            </div>

            {/* Bottom-Right: Current Active Bid or Showdown Verification Card */}
            <div className="pointer-events-auto max-w-full min-w-0">
              {showdown ? (
                <StageResultPlaque
                  tone={showdown.playerWon ? 'win' : 'loss'}
                  eyebrow={
                    showdown.playerWon
                      ? `Won +${formatCUSDT(showdown.payout)}`
                      : 'House Pot'
                  }
                  headline={`${showdown.caller === 'player' ? 'You' : 'House'} called LIAR on ${showdown.challengedBid.quantity}× [${showdown.challengedBid.face}]`}
                  value={`${showdown.actualCount} / ${showdown.challengedBid.quantity} Found`}
                  className="backdrop-blur-sm"
                />
              ) : currentBid ? (
                <div className="flex items-center gap-2 sm:gap-3.5 rounded-lg border border-white/[0.1] bg-[#12151C]/92 backdrop-blur-sm px-2 py-1.5 sm:px-3.5 sm:py-2">
                  <div className="flex items-center gap-1.5 sm:gap-2.5">
                    <div>
                      <div className="font-mono text-[9.5px] sm:text-[10.5px] uppercase tracking-wider text-[#8E95A5]">
                        <span className="hidden sm:inline">Active </span>Bid ({currentBid.by === 'player' ? 'You' : 'House'})
                      </div>
                      <div className="mt-0.5 flex items-center gap-1 sm:gap-1.5">
                        <span className="font-display text-[15px] sm:text-[18px] font-bold leading-none text-[#E6B23C]">
                          {currentBid.quantity}x
                        </span>
                        <MiniDieFaceIcon face={currentBid.face} active />
                        <span className="hidden sm:inline font-mono text-[12px] text-[#F4F5F7]">
                          ({currentBid.face}s)
                        </span>
                      </div>
                    </div>
                  </div>

                  {bidHistory.length > 1 && (
                    <div className="hidden xl:flex items-center gap-1 border-l border-white/[0.08] pl-3">
                      {bidHistory.slice(1, 4).map((b, i) => (
                        <span
                          key={`${b.quantity}-${b.face}-${i}`}
                          className="rounded border border-white/[0.07] bg-[#181C24] px-1.5 py-0.5 font-mono-num text-[10.5px] text-[#8E95A5]"
                        >
                          {b.by === 'player' ? 'You' : 'House'} {b.quantity}x[{b.face}]
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-lg border border-white/[0.08] bg-[#12151C]/88 backdrop-blur-sm px-2 py-1 sm:px-3.5 sm:py-2 text-right">
                  <div className="font-display text-[11px] sm:text-[13px] font-bold text-[#F4F5F7]">
                    {phase === 'player-turn'
                      ? 'Make the Opening Bid'
                      : 'Encrypted Bluff vs. House'}
                  </div>
                  <div className="hidden sm:block font-mono text-[11px] text-[#8E95A5]">
                    {phase === 'player-turn'
                      ? 'Select Quantity and Die Face in the deck to place your claim'
                      : 'Roll both leather cups and out-bluff the house'}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      }
    />
  );
}

export default LiarsDiceGame;
