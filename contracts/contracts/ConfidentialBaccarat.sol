// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {
    FHE,
    ebool,
    euint8,
    euint16,
    euint64,
    externalEuint8,
    externalEuint64
} from "@fhevm/solidity/lib/FHE.sol";
import {ICasinoVault, CasinoACL} from "./interfaces/ICasinoVault.sol";
import {BaseCasinoGame} from "./BaseCasinoGame.sol";

/// @title ConfidentialBaccarat — Monte Carlo Punto Banco with homomorphic third-card tableau.
contract ConfidentialBaccarat is BaseCasinoGame {
    uint8 public constant SIDE_PLAYER = 0;
    uint8 public constant SIDE_BANKER = 1;
    uint8 public constant SIDE_TIE = 2;

    uint8 public constant OUTCOME_PLAYER = 0;
    uint8 public constant OUTCOME_BANKER = 1;
    uint8 public constant OUTCOME_TIE = 2;

    uint8 public constant NO_CARD = 255;

    uint16 public constant MULT_PLAYER = 200; // 2.00x (push 1.00x on Tie)
    uint16 public constant MULT_BANKER = 195; // 1.95x (push 1.00x on Tie)
    uint16 public constant MULT_TIE = 900; // 9.00x
    uint16 public constant MULT_PUSH = 100; // 1.00x refund on Tie for Player/Banker bets
    uint64 public constant MULT_DENOMINATOR = 100;

    struct BaccaratRound {
        address player;
        euint64 bet;
        euint8 side;
        euint8[3] playerCards;
        euint8[3] bankerCards;
        euint8 playerTotal;
        euint8 bankerTotal;
        euint8 outcome;
        euint64 payout;
        uint8[3] revealedPlayerCards;
        uint8[3] revealedBankerCards;
        uint8 revealedPlayerTotal;
        uint8 revealedBankerTotal;
        uint8 revealedOutcome;
        bool revealed;
        uint64 timestamp;
    }

    struct BaccaratHandles {
        address player;
        bytes32 betHandle;
        bytes32 sideHandle;
        bytes32[3] playerCardHandles;
        bytes32[3] bankerCardHandles;
        bytes32 playerTotalHandle;
        bytes32 bankerTotalHandle;
        bytes32 outcomeHandle;
        bytes32 payoutHandle;
    }

    uint256 public roundCount;
    mapping(uint256 roundId => BaccaratRound) private _rounds;
    mapping(address owner => uint256) public latestRoundOf;

    event BaccaratPlayed(
        uint256 indexed roundId,
        address indexed player,
        bytes32 playerTotalHandle,
        bytes32 bankerTotalHandle,
        bytes32 outcomeHandle
    );
    event BaccaratRevealed(
        uint256 indexed roundId,
        uint8[3] playerCards,
        uint8[3] bankerCards,
        uint8 playerTotal,
        uint8 bankerTotal,
        uint8 outcome
    );

    error RoundNotFound(uint256 roundId);
    error RoundAlreadyRevealed(uint256 roundId);

    constructor(ICasinoVault _vault) BaseCasinoGame(_vault) {}

    /// @notice Plays a full Punto Banco hand homomorphically on an encrypted side (0=Player, 1=Banker, 2=Tie).
    /// @dev Standard infinite-deck Punto Banco EV:
    ///      Player = 2.00 * 0.446247 + 1.00 * 0.095156 = 0.98765 (1.24% house edge)
    ///      Banker = 1.95 * 0.458597 + 1.00 * 0.095156 = 0.98942 (1.06% house edge)
    ///      Tie    = 9.00 * 0.095156 = 0.85640 (14.36% house edge)
    ///      Invalid side (> 2) yields 0x multiplier without branching.
    function playHand(
        externalEuint64 encBet,
        externalEuint8 encSide,
        bytes calldata inputProof
    ) external returns (uint256 roundId) {
        (address owner, address actor) = _resolveActor();

        euint64 actualBet = _debitBet(owner, encBet, inputProof);
        euint8 side = FHE.fromExternal(encSide, inputProof);

        roundId = ++roundCount;
        BaccaratRound storage round = _rounds[roundId];
        round.player = owner;
        round.bet = actualBet;
        round.side = side;
        round.timestamp = uint64(block.timestamp);
        latestRoundOf[owner] = roundId;

        (euint8 pFinal, euint8 bFinal) = _dealAndResolveTableau(round);
        euint8 outcome = _evaluateOutcome(pFinal, bFinal);
        euint16 mult = _computeMultiplier(side, outcome);
        euint64 paid = _creditWin(owner, FHE.div(FHE.mul(actualBet, FHE.asEuint64(mult)), MULT_DENOMINATOR));

        round.playerTotal = pFinal;
        round.bankerTotal = bFinal;
        round.outcome = outcome;
        round.payout = paid;

        _grantPermissions(round, owner, actor);

        emit BaccaratPlayed(
            roundId,
            owner,
            FHE.toBytes32(pFinal),
            FHE.toBytes32(bFinal),
            FHE.toBytes32(outcome)
        );
    }

    function revealHand(uint256 roundId, bytes calldata cleartexts, bytes calldata proof) external {
        BaccaratRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        if (round.revealed) revert RoundAlreadyRevealed(roundId);

        _verifyPublicReveal(_revealHandles(round), cleartexts, proof);

        (
            uint8 p0,
            uint8 p1,
            uint8 p2,
            uint8 b0,
            uint8 b1,
            uint8 b2,
            uint8 pTotalPlain,
            uint8 bTotalPlain,
            uint8 outcomePlain
        ) = abi.decode(cleartexts, (uint8, uint8, uint8, uint8, uint8, uint8, uint8, uint8, uint8));

        round.revealedPlayerCards = [p0, p1, p2];
        round.revealedBankerCards = [b0, b1, b2];
        round.revealedPlayerTotal = pTotalPlain;
        round.revealedBankerTotal = bTotalPlain;
        round.revealedOutcome = outcomePlain;
        round.revealed = true;

        emit BaccaratRevealed(
            roundId,
            [p0, p1, p2],
            [b0, b1, b2],
            pTotalPlain,
            bTotalPlain,
            outcomePlain
        );
    }

    function getRound(uint256 roundId) external view returns (BaccaratRound memory) {
        if (_rounds[roundId].player == address(0)) revert RoundNotFound(roundId);
        return _rounds[roundId];
    }

    function getRevealHandles(uint256 roundId) external view returns (bytes32[] memory handles) {
        BaccaratRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        return _revealHandles(round);
    }

    function getRoundHandles(uint256 roundId) external view returns (BaccaratHandles memory h) {
        BaccaratRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);

        h.player = round.player;
        h.betHandle = FHE.toBytes32(round.bet);
        h.sideHandle = FHE.toBytes32(round.side);
        for (uint8 i = 0; i < 3; i++) {
            h.playerCardHandles[i] = FHE.toBytes32(round.playerCards[i]);
            h.bankerCardHandles[i] = FHE.toBytes32(round.bankerCards[i]);
        }
        h.playerTotalHandle = FHE.toBytes32(round.playerTotal);
        h.bankerTotalHandle = FHE.toBytes32(round.bankerTotal);
        h.outcomeHandle = FHE.toBytes32(round.outcome);
        h.payoutHandle = FHE.toBytes32(round.payout);
    }

    function _dealAndResolveTableau(BaccaratRound storage round) private returns (euint8 pFinal, euint8 bFinal) {
        euint8 p0 = _drawCard();
        euint8 p1 = _drawCard();
        euint8 pRaw2 = _drawCard();
        euint8 b0 = _drawCard();
        euint8 b1 = _drawCard();
        euint8 bRaw2 = _drawCard();

        euint8 pVal0 = _cardPoint(p0);
        euint8 pVal1 = _cardPoint(p1);
        euint8 pVal2 = _cardPoint(pRaw2);
        euint8 bVal0 = _cardPoint(b0);
        euint8 bVal1 = _cardPoint(b1);
        euint8 bVal2 = _cardPoint(bRaw2);

        euint8 pInit = _addMod10(pVal0, pVal1);
        euint8 bInit = _addMod10(bVal0, bVal1);

        ebool notNatural = FHE.not(FHE.or(FHE.ge(pInit, 8), FHE.ge(bInit, 8)));
        ebool pDraws = FHE.and(notNatural, FHE.le(pInit, 5));
        pFinal = FHE.select(pDraws, _addMod10(pInit, pVal2), pInit);

        ebool bDrawIfPStands = FHE.le(bInit, 5);
        ebool bDrawIfPDraws = _bankerDrawsAfterPlayerThird(bInit, pVal2);
        ebool bDraws = FHE.and(notNatural, FHE.select(pDraws, bDrawIfPDraws, bDrawIfPStands));
        bFinal = FHE.select(bDraws, _addMod10(bInit, bVal2), bInit);

        euint8 noCard = FHE.asEuint8(NO_CARD);
        round.playerCards[0] = p0;
        round.playerCards[1] = p1;
        round.playerCards[2] = FHE.select(pDraws, pRaw2, noCard);
        round.bankerCards[0] = b0;
        round.bankerCards[1] = b1;
        round.bankerCards[2] = FHE.select(bDraws, bRaw2, noCard);
    }

    function _bankerDrawsAfterPlayerThird(euint8 bInit, euint8 pVal2) private returns (ebool) {
        ebool pLe7 = FHE.le(pVal2, 7);
        ebool cLe2 = FHE.le(bInit, 2);
        ebool c3 = FHE.and(FHE.eq(bInit, 3), FHE.ne(pVal2, 8));
        ebool c4 = FHE.and(FHE.eq(bInit, 4), FHE.and(FHE.ge(pVal2, 2), pLe7));
        ebool c5 = FHE.and(FHE.eq(bInit, 5), FHE.and(FHE.ge(pVal2, 4), pLe7));
        ebool c6 = FHE.and(FHE.eq(bInit, 6), FHE.and(FHE.ge(pVal2, 6), pLe7));
        return FHE.or(FHE.or(cLe2, c3), FHE.or(FHE.or(c4, c5), c6));
    }

    function _evaluateOutcome(euint8 pFinal, euint8 bFinal) private returns (euint8 outcome) {
        outcome = FHE.asEuint8(OUTCOME_TIE);
        outcome = FHE.select(FHE.gt(pFinal, bFinal), FHE.asEuint8(OUTCOME_PLAYER), outcome);
        outcome = FHE.select(FHE.gt(bFinal, pFinal), FHE.asEuint8(OUTCOME_BANKER), outcome);
    }

    function _computeMultiplier(euint8 side, euint8 outcome) private returns (euint16 mult) {
        ebool betIsPlayer = FHE.eq(side, SIDE_PLAYER);
        ebool betIsBanker = FHE.eq(side, SIDE_BANKER);
        ebool betIsTie = FHE.eq(side, SIDE_TIE);

        ebool isPlayerWin = FHE.eq(outcome, OUTCOME_PLAYER);
        ebool isBankerWin = FHE.eq(outcome, OUTCOME_BANKER);
        ebool isTie = FHE.eq(outcome, OUTCOME_TIE);

        mult = FHE.asEuint16(0);
        mult = FHE.select(FHE.and(betIsPlayer, isPlayerWin), FHE.asEuint16(MULT_PLAYER), mult);
        mult = FHE.select(FHE.and(betIsBanker, isBankerWin), FHE.asEuint16(MULT_BANKER), mult);
        mult = FHE.select(FHE.and(betIsTie, isTie), FHE.asEuint16(MULT_TIE), mult);
        mult = FHE.select(FHE.and(FHE.or(betIsPlayer, betIsBanker), isTie), FHE.asEuint16(MULT_PUSH), mult);
    }

    function _grantPermissions(BaccaratRound storage round, address owner, address actor) private {
        CasinoACL.allowThisAndActors(round.bet, owner, actor);
        CasinoACL.allowThisAndActors(round.side, owner, actor);
        CasinoACL.allowThisAndActors(round.payout, owner, actor);
        CasinoACL.allowThisAndActors(round.playerTotal, owner, actor);
        CasinoACL.allowThisAndActors(round.bankerTotal, owner, actor);
        CasinoACL.allowThisAndActors(round.outcome, owner, actor);

        for (uint8 i = 0; i < 3; i++) {
            CasinoACL.allowThisAndActors(round.playerCards[i], owner, actor);
            CasinoACL.allowThisAndActors(round.bankerCards[i], owner, actor);
            FHE.makePubliclyDecryptable(round.playerCards[i]);
            FHE.makePubliclyDecryptable(round.bankerCards[i]);
        }

        FHE.makePubliclyDecryptable(round.playerTotal);
        FHE.makePubliclyDecryptable(round.bankerTotal);
        FHE.makePubliclyDecryptable(round.outcome);
    }

    function _revealHandles(BaccaratRound storage round) private view returns (bytes32[] memory handles) {
        handles = new bytes32[](9);
        handles[0] = FHE.toBytes32(round.playerCards[0]);
        handles[1] = FHE.toBytes32(round.playerCards[1]);
        handles[2] = FHE.toBytes32(round.playerCards[2]);
        handles[3] = FHE.toBytes32(round.bankerCards[0]);
        handles[4] = FHE.toBytes32(round.bankerCards[1]);
        handles[5] = FHE.toBytes32(round.bankerCards[2]);
        handles[6] = FHE.toBytes32(round.playerTotal);
        handles[7] = FHE.toBytes32(round.bankerTotal);
        handles[8] = FHE.toBytes32(round.outcome);
    }

    function _drawCard() private returns (euint8) {
        return FHE.asEuint8(FHE.rem(FHE.randEuint16(), 52));
    }

    function _cardPoint(euint8 card) private returns (euint8) {
        euint8 rank = FHE.rem(card, 13);
        return FHE.select(FHE.ge(rank, 9), FHE.asEuint8(0), FHE.add(rank, 1));
    }

    function _addMod10(euint8 a, euint8 b) private returns (euint8) {
        euint8 sum = FHE.add(a, b);
        return FHE.select(FHE.ge(sum, 10), FHE.sub(sum, 10), sum);
    }
}
