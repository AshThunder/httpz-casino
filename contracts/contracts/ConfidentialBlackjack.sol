// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, externalEuint64, ebool, euint8, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ICasinoVault, CasinoACL} from "./interfaces/ICasinoVault.sol";
import {BaseCasinoGame} from "./BaseCasinoGame.sol";

/// @title ConfidentialBlackjack — House-banked FHEVM Blackjack with encrypted dealer hole card.
contract ConfidentialBlackjack is BaseCasinoGame {
    uint8 public constant MAX_CARDS = 5;
    uint8 public constant NO_CARD = 255;

    uint8 public constant OUTCOME_LOSS = 0;
    uint8 public constant OUTCOME_PUSH = 1;
    uint8 public constant OUTCOME_WIN = 2;
    uint8 public constant OUTCOME_BLACKJACK = 3;

    enum GameState {
        None,
        Active,
        Settled,
        Revealed
    }

    struct Game {
        address player;
        GameState state;
        uint8 playerCardCount;
        euint64 bet;
        euint64 payout;
        euint8[5] playerCards;
        euint8[5] dealerCards;
        euint8 playerTotal;
        euint8 playerSoftAces;
        ebool playerBust;
        euint8 dealerInitialTotal;
        euint8 dealerTotal;
        euint8 dealerSoftAces;
        euint8 outcome;
    }

    struct BlackjackHandles {
        address player;
        GameState state;
        uint8 playerCardCount;
        bytes32 betHandle;
        bytes32 payoutHandle;
        bytes32[5] playerCardHandles;
        bytes32[5] dealerCardHandles;
        bytes32 playerTotalHandle;
        bytes32 dealerTotalHandle;
        bytes32 playerBustHandle;
        bytes32 outcomeHandle;
    }

    uint256 public nextGameId = 1;
    mapping(uint256 gameId => Game) private _games;

    event GameDealt(
        uint256 indexed gameId,
        address indexed player,
        euint64 actualBet,
        euint8 playerCard0,
        euint8 playerCard1,
        euint8 dealerUpCard,
        euint8 dealerHoleCard
    );
    event PlayerHit(uint256 indexed gameId, address indexed player, uint8 cardCount, euint8 newCard, euint8 updatedTotal);
    event GameSettled(uint256 indexed gameId, address indexed player, euint8 outcome, euint64 payout);
    event ShowdownRevealed(
        uint256 indexed gameId,
        address indexed player,
        uint8 dealerHoleCard,
        uint8[3] dealerExtraCards,
        uint8 dealerTotal,
        uint8 playerTotal,
        uint8 outcome
    );

    error InvalidVaultAddress();
    error GameNotFound(uint256 gameId);
    error NotGamePlayer(uint256 gameId, address caller);
    error GameNotActive(uint256 gameId);
    error GameNotSettled(uint256 gameId);
    error MaxPlayerCardsReached(uint256 gameId);

    constructor(ICasinoVault _vault) BaseCasinoGame(_vault) {}

    function _revertInvalidVault() internal pure override {
        revert InvalidVaultAddress();
    }

    function deal(externalEuint64 encBet, bytes calldata inputProof) external returns (uint256 gameId) {
        (address owner, address actor) = _resolveActor();
        euint64 actualBet = _debitBet(owner, encBet, inputProof);

        gameId = nextGameId++;
        Game storage g = _games[gameId];
        g.player = owner;
        g.state = GameState.Active;
        g.playerCardCount = 2;
        g.bet = actualBet;

        euint8 pCard0 = _drawCard();
        euint8 pCard1 = _drawCard();
        euint8 dUpCard = _drawCard();
        euint8 dHoleCard = _drawCard();

        g.playerCards[0] = pCard0;
        g.playerCards[1] = pCard1;
        g.dealerCards[0] = dUpCard;
        g.dealerCards[1] = dHoleCard;

        (euint8 pTotal, euint8 pSoft) = _initCard(pCard0);
        (pTotal, pSoft) = _addCard(pTotal, pSoft, pCard1);
        g.playerTotal = pTotal;
        g.playerSoftAces = pSoft;
        g.playerBust = FHE.gt(pTotal, 21);

        (euint8 dTotal, euint8 dSoft) = _initCard(dUpCard);
        (dTotal, dSoft) = _addCard(dTotal, dSoft, dHoleCard);
        g.dealerInitialTotal = dTotal;
        g.dealerTotal = dTotal;
        g.dealerSoftAces = dSoft;

        CasinoACL.allowThisAndActors(actualBet, owner, actor);
        CasinoACL.allowThisAndActors(pCard0, owner, actor);
        CasinoACL.allowThisAndActors(pCard1, owner, actor);
        CasinoACL.allowThisAndActors(dUpCard, owner, actor);
        CasinoACL.allowThisAndActors(pTotal, owner, actor);
        CasinoACL.allowThisAndActors(pSoft, owner, actor);
        CasinoACL.allowThisAndActors(g.playerBust, owner, actor);

        FHE.allowThis(dHoleCard);
        FHE.allowThis(dTotal);
        FHE.allowThis(dSoft);

        emit GameDealt(gameId, owner, actualBet, pCard0, pCard1, dUpCard, dHoleCard);
    }

    function hit(uint256 gameId) external {
        (address owner, address actor) = _resolveActor();
        Game storage g = _requireActivePlayerGame(gameId, owner);
        if (g.playerCardCount >= MAX_CARDS) revert MaxPlayerCardsReached(gameId);

        euint8 newCard = _drawCard();
        (euint8 candidateTotal, euint8 candidateSoft) = _addCard(g.playerTotal, g.playerSoftAces, newCard);

        euint8 updatedTotal = FHE.select(g.playerBust, g.playerTotal, candidateTotal);
        euint8 updatedSoft = FHE.select(g.playerBust, g.playerSoftAces, candidateSoft);
        ebool updatedBust = FHE.gt(updatedTotal, 21);

        uint8 slot = g.playerCardCount;
        g.playerCards[slot] = newCard;
        g.playerCardCount = slot + 1;
        g.playerTotal = updatedTotal;
        g.playerSoftAces = updatedSoft;
        g.playerBust = updatedBust;

        CasinoACL.allowThisAndActors(newCard, owner, actor);
        CasinoACL.allowThisAndActors(updatedTotal, owner, actor);
        CasinoACL.allowThisAndActors(updatedSoft, owner, actor);
        CasinoACL.allowThisAndActors(updatedBust, owner, actor);

        emit PlayerHit(gameId, owner, g.playerCardCount, newCard, updatedTotal);
    }

    function stand(uint256 gameId) external {
        (address owner, address actor) = _resolveActor();
        Game storage g = _requireActivePlayerGame(gameId, owner);

        g.state = GameState.Settled;

        euint8 dTotal = _playDealerHand(g);
        euint8 outcome = _evaluateOutcome(g, dTotal);
        g.outcome = outcome;

        euint64 credited = _creditWin(owner, _computePayout(g.bet, outcome));
        g.payout = credited;

        CasinoACL.allowThisAndActors(credited, owner, actor);
        FHE.allowThis(outcome);

        FHE.makePubliclyDecryptable(g.dealerCards[1]);
        FHE.makePubliclyDecryptable(dTotal);
        FHE.makePubliclyDecryptable(g.playerTotal);
        FHE.makePubliclyDecryptable(outcome);

        emit GameSettled(gameId, owner, outcome, credited);
    }

    function revealShowdown(
        uint256 gameId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        Game storage g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);
        if (g.state != GameState.Settled) revert GameNotSettled(gameId);

        _verifyPublicReveal(_showdownHandles(g), abiEncodedCleartexts, decryptionProof);

        (
            uint8 holeCard,
            uint8 extra0,
            uint8 extra1,
            uint8 extra2,
            uint8 dealerTotalPlain,
            uint8 playerTotalPlain,
            uint8 outcomePlain
        ) = abi.decode(abiEncodedCleartexts, (uint8, uint8, uint8, uint8, uint8, uint8, uint8));

        g.state = GameState.Revealed;

        emit ShowdownRevealed(
            gameId,
            g.player,
            holeCard,
            [extra0, extra1, extra2],
            dealerTotalPlain,
            playerTotalPlain,
            outcomePlain
        );
    }

    function getShowdownHandles(uint256 gameId) external view returns (bytes32[] memory handles) {
        Game storage g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);
        return _showdownHandles(g);
    }

    function getGameHandles(uint256 gameId) external view returns (BlackjackHandles memory h) {
        Game storage g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);

        h.player = g.player;
        h.state = g.state;
        h.playerCardCount = g.playerCardCount;
        h.betHandle = FHE.toBytes32(g.bet);
        h.payoutHandle = FHE.toBytes32(g.payout);
        for (uint8 i = 0; i < MAX_CARDS; i++) {
            h.playerCardHandles[i] = FHE.toBytes32(g.playerCards[i]);
            h.dealerCardHandles[i] = FHE.toBytes32(g.dealerCards[i]);
        }
        h.playerTotalHandle = FHE.toBytes32(g.playerTotal);
        h.dealerTotalHandle = FHE.toBytes32(g.dealerTotal);
        h.playerBustHandle = FHE.toBytes32(g.playerBust);
        h.outcomeHandle = FHE.toBytes32(g.outcome);
    }

    function _requireActivePlayerGame(uint256 gameId, address owner) private view returns (Game storage g) {
        g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);
        if (g.player != owner) revert NotGamePlayer(gameId, owner);
        if (g.state != GameState.Active) revert GameNotActive(gameId);
    }

    function _playDealerHand(Game storage g) private returns (euint8 dTotal) {
        dTotal = g.dealerTotal;
        euint8 dSoft = g.dealerSoftAces;
        euint8 noCard = FHE.asEuint8(NO_CARD);

        for (uint8 i = 0; i < 3; i++) {
            ebool mustDraw = FHE.lt(dTotal, 17);
            euint8 drawn = _drawCard();
            (euint8 nextTotal, euint8 nextSoft) = _addCard(dTotal, dSoft, drawn);

            dTotal = FHE.select(mustDraw, nextTotal, dTotal);
            dSoft = FHE.select(mustDraw, nextSoft, dSoft);

            euint8 recordedCard = FHE.select(mustDraw, drawn, noCard);
            g.dealerCards[2 + i] = recordedCard;
            FHE.allowThis(recordedCard);
            FHE.makePubliclyDecryptable(recordedCard);
        }

        g.dealerTotal = dTotal;
        g.dealerSoftAces = dSoft;
        FHE.allowThis(dTotal);
        FHE.allowThis(dSoft);
    }

    function _evaluateOutcome(Game storage g, euint8 dTotal) private returns (euint8 outcome) {
        euint8 pTotal = g.playerTotal;
        ebool notPBust = FHE.not(g.playerBust);
        ebool dBust = FHE.gt(dTotal, 21);

        ebool pNaturalBJ = g.playerCardCount == 2 ? FHE.eq(pTotal, 21) : FHE.asEbool(false);
        ebool dNaturalBJ = FHE.eq(g.dealerInitialTotal, 21);

        ebool bothNaturalBJ = FHE.and(pNaturalBJ, dNaturalBJ);
        ebool onlyPNaturalBJ = FHE.and(pNaturalBJ, FHE.not(dNaturalBJ));
        ebool onlyDNaturalBJ = FHE.and(dNaturalBJ, FHE.not(pNaturalBJ));

        ebool pBeatsD = FHE.and(notPBust, FHE.or(dBust, FHE.gt(pTotal, dTotal)));
        ebool normalPush = FHE.and(
            notPBust,
            FHE.and(FHE.not(dBust), FHE.and(FHE.eq(pTotal, dTotal), FHE.not(onlyDNaturalBJ)))
        );

        outcome = FHE.asEuint8(OUTCOME_LOSS);
        outcome = FHE.select(normalPush, FHE.asEuint8(OUTCOME_PUSH), outcome);
        outcome = FHE.select(pBeatsD, FHE.asEuint8(OUTCOME_WIN), outcome);
        outcome = FHE.select(onlyPNaturalBJ, FHE.asEuint8(OUTCOME_BLACKJACK), outcome);
        outcome = FHE.select(bothNaturalBJ, FHE.asEuint8(OUTCOME_PUSH), outcome);
    }

    function _computePayout(euint64 bet, euint8 outcome) private returns (euint64 payout) {
        payout = FHE.asEuint64(0);
        payout = FHE.select(FHE.eq(outcome, OUTCOME_PUSH), bet, payout);
        payout = FHE.select(FHE.eq(outcome, OUTCOME_WIN), FHE.add(bet, bet), payout);
        payout = FHE.select(FHE.eq(outcome, OUTCOME_BLACKJACK), FHE.div(FHE.mul(bet, 5), 2), payout);
    }

    function _showdownHandles(Game storage g) private view returns (bytes32[] memory handles) {
        handles = new bytes32[](7);
        handles[0] = FHE.toBytes32(g.dealerCards[1]);
        handles[1] = FHE.toBytes32(g.dealerCards[2]);
        handles[2] = FHE.toBytes32(g.dealerCards[3]);
        handles[3] = FHE.toBytes32(g.dealerCards[4]);
        handles[4] = FHE.toBytes32(g.dealerTotal);
        handles[5] = FHE.toBytes32(g.playerTotal);
        handles[6] = FHE.toBytes32(g.outcome);
    }

    function _drawCard() private returns (euint8) {
        return FHE.asEuint8(FHE.rem(FHE.randEuint16(), 52));
    }

    function _initCard(euint8 card) private returns (euint8 total, euint8 softAces) {
        euint8 rank = FHE.rem(card, 13);
        ebool isAce = FHE.eq(rank, 0);
        euint8 nonAceVal = FHE.select(FHE.ge(rank, 9), FHE.asEuint8(10), FHE.add(rank, 1));
        total = FHE.select(isAce, FHE.asEuint8(11), nonAceVal);
        softAces = FHE.asEuint8(isAce);
    }

    function _addCard(euint8 total, euint8 softAces, euint8 card) private returns (euint8 newTotal, euint8 newSoftAces) {
        euint8 rank = FHE.rem(card, 13);
        ebool isAce = FHE.eq(rank, 0);
        euint8 nonAceVal = FHE.select(FHE.ge(rank, 9), FHE.asEuint8(10), FHE.add(rank, 1));
        ebool addAsEleven = FHE.and(isAce, FHE.le(total, 10));
        euint8 cardVal = FHE.select(isAce, FHE.select(addAsEleven, FHE.asEuint8(11), FHE.asEuint8(1)), nonAceVal);

        euint8 sum = FHE.add(total, cardVal);
        euint8 nextSoft = FHE.add(softAces, FHE.asEuint8(addAsEleven));

        ebool downgrade = FHE.and(FHE.gt(sum, 21), FHE.gt(nextSoft, 0));
        newTotal = FHE.select(downgrade, FHE.sub(sum, 10), sum);
        newSoftAces = FHE.select(downgrade, FHE.sub(nextSoft, 1), nextSoft);
    }
}
