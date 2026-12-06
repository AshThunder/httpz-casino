// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint8, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ICasinoVault, CasinoACL} from "./interfaces/ICasinoVault.sol";
import {BaseCasinoGame} from "./BaseCasinoGame.sol";

/// @title ConfidentialThreeCardPoker — House-banked 3-Card Poker with private player peek & sealed fold.
/// @notice Optimal Ante/Play strategy (play Q-6-4 or better) yields 3.37% house edge (EV = 0.9663 <= 0.98).
/// @dev Card encoding: 0..51 where rank = card % 13 (0=2, 1=3, ..., 10=Q, 11=K, 12=A) and suit = card / 13 (0..3).
contract ConfidentialThreeCardPoker is BaseCasinoGame {
    uint8 public constant OUTCOME_LOSS = 0;
    uint8 public constant OUTCOME_TIE = 1;
    uint8 public constant OUTCOME_WIN = 2;
    uint8 public constant OUTCOME_FOLD = 3;
    uint8 public constant OUTCOME_DEALER_NO_QUALIFY = 4;

    uint8 public constant HAND_HIGH_CARD = 0;
    uint8 public constant HAND_PAIR = 1;
    uint8 public constant HAND_FLUSH = 2;
    uint8 public constant HAND_STRAIGHT = 3;
    uint8 public constant HAND_THREE_OF_A_KIND = 4;
    uint8 public constant HAND_STRAIGHT_FLUSH = 5;

    /// @notice Minimum score for Dealer Queen-high qualifier (High Card with top rank Q=10).
    uint32 public constant DEALER_QUALIFY_MIN_SCORE = uint32(10) << 8;

    enum GameState {
        None,
        Active,
        Playing,
        Folded,
        Revealed
    }

    struct Game {
        address player;
        GameState state;
        euint64 ante;
        euint64 playBet;
        euint64 payout;
        euint8[3] playerCards;
        euint8[3] dealerCards;
        uint8[3] revealedPlayerCards;
        uint8[3] revealedDealerCards;
        uint32 playerScore;
        uint32 dealerScore;
        bool dealerQualified;
        uint8 outcome;
        uint64 timestamp;
    }

    struct ThreeCardPokerHandles {
        address player;
        GameState state;
        bytes32 anteHandle;
        bytes32 playBetHandle;
        bytes32 payoutHandle;
        bytes32[3] playerCardHandles;
        bytes32[3] dealerCardHandles;
    }

    uint256 public nextGameId = 1;
    mapping(uint256 gameId => Game) private _games;
    mapping(address owner => uint256) public latestGameOf;

    event ThreeCardPokerDealt(
        uint256 indexed gameId,
        address indexed player,
        bytes32 anteHandle,
        bytes32[3] playerCardHandles,
        bytes32[3] dealerCardHandles
    );
    event ThreeCardPokerFolded(uint256 indexed gameId, address indexed player);
    event ThreeCardPokerShowdownReady(
        uint256 indexed gameId,
        address indexed player,
        bytes32[6] cardHandles
    );
    event ThreeCardPokerRevealed(
        uint256 indexed gameId,
        address indexed player,
        uint8[3] playerCards,
        uint8[3] dealerCards,
        uint32 playerScore,
        uint32 dealerScore,
        bool dealerQualified,
        uint8 outcome
    );

    error GameNotFound(uint256 gameId);
    error NotGamePlayer(uint256 gameId, address caller);
    error GameNotActive(uint256 gameId);
    error GameNotPlaying(uint256 gameId);

    constructor(ICasinoVault _vault) BaseCasinoGame(_vault) {}

    /// @notice Debits encrypted ante, deals 3 private player cards (user-decryptable) + 3 sealed dealer cards.
    function deal(externalEuint64 encAnte, bytes calldata inputProof) external returns (uint256 gameId) {
        (address owner, address actor) = _resolveActor();
        euint64 actualAnte = _debitBet(owner, encAnte, inputProof);

        gameId = nextGameId++;
        Game storage g = _games[gameId];
        g.player = owner;
        g.state = GameState.Active;
        g.ante = actualAnte;
        g.timestamp = uint64(block.timestamp);
        latestGameOf[owner] = gameId;

        CasinoACL.allowThisAndActors(actualAnte, owner, actor);

        bytes32[3] memory pHandles;
        bytes32[3] memory dHandles;
        for (uint8 i = 0; i < 3; i++) {
            euint8 pCard = _drawCard();
            euint8 dCard = _drawCard();
            g.playerCards[i] = pCard;
            g.dealerCards[i] = dCard;

            // Player (and session key) can peek at their own 3 cards via userDecrypt.
            CasinoACL.allowThisAndActors(pCard, owner, actor);
            // Dealer cards remain strictly sealed to the contract until play().
            FHE.allowThis(dCard);

            pHandles[i] = FHE.toBytes32(pCard);
            dHandles[i] = FHE.toBytes32(dCard);
        }

        emit ThreeCardPokerDealt(gameId, owner, FHE.toBytes32(actualAnte), pHandles, dHandles);
    }

    /// @notice Folds immediately with 0 payout — neither player's nor dealer's cards are ever decrypted.
    function fold(uint256 gameId) external {
        (address owner, address actor) = _resolveActor();
        Game storage g = _requireActivePlayerGame(gameId, owner);

        g.state = GameState.Folded;
        g.outcome = OUTCOME_FOLD;
        euint64 zero = FHE.asEuint64(0);
        g.payout = zero;
        CasinoACL.allowThisAndActors(zero, owner, actor);

        emit ThreeCardPokerFolded(gameId, owner);
    }

    /// @notice Places matching Play bet equal to ante and marks all 6 cards publicly decryptable for showdown.
    function play(uint256 gameId) external {
        (address owner, address actor) = _resolveActor();
        Game storage g = _requireActivePlayerGame(gameId, owner);

        euint64 actualPlay = _debitAmount(owner, g.ante);
        g.playBet = actualPlay;
        g.state = GameState.Playing;
        CasinoACL.allowThisAndActors(actualPlay, owner, actor);

        bytes32[6] memory cardHandles;
        for (uint8 i = 0; i < 3; i++) {
            FHE.makePubliclyDecryptable(g.playerCards[i]);
            FHE.makePubliclyDecryptable(g.dealerCards[i]);
            cardHandles[i] = FHE.toBytes32(g.playerCards[i]);
            cardHandles[3 + i] = FHE.toBytes32(g.dealerCards[i]);
        }

        emit ThreeCardPokerShowdownReady(gameId, owner, cardHandles);
    }

    /// @notice Verifies KMS decryption proof for all 6 cards, evaluates exact 3-Card Poker ranks + Q-high qualifier, and pays out.
    function revealHand(uint256 gameId, bytes calldata cleartexts, bytes calldata proof) external {
        Game storage g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);
        if (g.state != GameState.Playing) revert GameNotPlaying(gameId);

        _verifyPublicReveal(_showdownHandles(g), cleartexts, proof);

        (uint8 rp0, uint8 rp1, uint8 rp2, uint8 rd0, uint8 rd1, uint8 rd2) = abi.decode(
            cleartexts,
            (uint8, uint8, uint8, uint8, uint8, uint8)
        );

        uint8[6] memory distinct = _resolveDistinctCards([rp0, rp1, rp2, rd0, rd1, rd2]);
        uint8[3] memory pCards = [distinct[0], distinct[1], distinct[2]];
        uint8[3] memory dCards = [distinct[3], distinct[4], distinct[5]];

        uint32 pScore = evaluateThreeCardHand(pCards);
        uint32 dScore = evaluateThreeCardHand(dCards);
        bool dealerQualified = dScore >= DEALER_QUALIFY_MIN_SCORE;

        uint8 outcome;
        euint64 payout;
        if (!dealerQualified) {
            // Dealer fails to qualify: Ante pays 1:1 (2x ante), Play pushes (1x playBet).
            outcome = OUTCOME_DEALER_NO_QUALIFY;
            payout = FHE.add(FHE.add(g.ante, g.ante), g.playBet);
        } else if (pScore > dScore) {
            // Dealer qualifies and player wins: both Ante and Play pay 1:1.
            outcome = OUTCOME_WIN;
            euint64 totalStake = FHE.add(g.ante, g.playBet);
            payout = FHE.add(totalStake, totalStake);
        } else if (pScore == dScore) {
            // Tie: both Ante and Play push.
            outcome = OUTCOME_TIE;
            payout = FHE.add(g.ante, g.playBet);
        } else {
            // Dealer qualifies and beats player.
            outcome = OUTCOME_LOSS;
            payout = FHE.asEuint64(0);
        }

        euint64 credited = _creditWin(g.player, payout);
        FHE.allowThis(credited);
        FHE.allow(credited, g.player);

        g.revealedPlayerCards = pCards;
        g.revealedDealerCards = dCards;
        g.playerScore = pScore;
        g.dealerScore = dScore;
        g.dealerQualified = dealerQualified;
        g.outcome = outcome;
        g.payout = credited;
        g.state = GameState.Revealed;

        emit ThreeCardPokerRevealed(
            gameId,
            g.player,
            pCards,
            dCards,
            pScore,
            dScore,
            dealerQualified,
            outcome
        );
    }

    function getGame(uint256 gameId) external view returns (Game memory) {
        if (_games[gameId].state == GameState.None) revert GameNotFound(gameId);
        return _games[gameId];
    }

    function getShowdownHandles(uint256 gameId) external view returns (bytes32[] memory handles) {
        Game storage g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);
        return _showdownHandles(g);
    }

    function getGameHandles(uint256 gameId) external view returns (ThreeCardPokerHandles memory h) {
        Game storage g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);

        h.player = g.player;
        h.state = g.state;
        h.anteHandle = FHE.toBytes32(g.ante);
        h.playBetHandle = FHE.toBytes32(g.playBet);
        h.payoutHandle = FHE.toBytes32(g.payout);
        for (uint8 i = 0; i < 3; i++) {
            h.playerCardHandles[i] = FHE.toBytes32(g.playerCards[i]);
            h.dealerCardHandles[i] = FHE.toBytes32(g.dealerCards[i]);
        }
    }

    /// @notice Pure 3-Card Poker hand evaluator:
    ///         Straight Flush (5) > Three of a Kind (4) > Straight (3) > Flush (2) > Pair (1) > High Card (0).
    function evaluateThreeCardHand(uint8[3] memory cards) public pure returns (uint32) {
        uint8 r0 = cards[0] % 13;
        uint8 r1 = cards[1] % 13;
        uint8 r2 = cards[2] % 13;

        // Sort ranks descending: r0 >= r1 >= r2
        if (r0 < r1) (r0, r1) = (r1, r0);
        if (r1 < r2) (r1, r2) = (r2, r1);
        if (r0 < r1) (r0, r1) = (r1, r0);

        uint8 s0 = cards[0] / 13;
        uint8 s1 = cards[1] / 13;
        uint8 s2 = cards[2] / 13;
        bool isFlush = (s0 == s1 && s1 == s2);

        bool isRegularStraight = (r0 == r1 + 1 && r1 == r2 + 1);
        // Wheel straight: A-3-2 (ranks 12, 1, 0) -> 3-high (rank 1)
        bool isWheel = (r0 == 12 && r1 == 1 && r2 == 0);
        bool isStraight = isRegularStraight || isWheel;
        uint8 straightHigh = isWheel ? 1 : r0;

        if (isStraight && isFlush) {
            return _packScore(HAND_STRAIGHT_FLUSH, straightHigh, 0, 0);
        }
        if (r0 == r1 && r1 == r2) {
            return _packScore(HAND_THREE_OF_A_KIND, r0, 0, 0);
        }
        if (isStraight) {
            return _packScore(HAND_STRAIGHT, straightHigh, 0, 0);
        }
        if (isFlush) {
            return _packScore(HAND_FLUSH, r0, r1, r2);
        }
        if (r0 == r1) {
            return _packScore(HAND_PAIR, r0, r2, 0);
        }
        if (r1 == r2) {
            return _packScore(HAND_PAIR, r1, r0, 0);
        }
        return _packScore(HAND_HIGH_CARD, r0, r1, r2);
    }

    function _packScore(uint8 category, uint8 k0, uint8 k1, uint8 k2) private pure returns (uint32) {
        return (uint32(category) << 16) | (uint32(k0) << 8) | (uint32(k1) << 4) | uint32(k2);
    }

    function _resolveDistinctCards(uint8[6] memory raw) private pure returns (uint8[6] memory distinct) {
        uint64 usedMask = 0;
        for (uint256 i = 0; i < 6; i++) {
            uint8 c = raw[i] % 52;
            while ((usedMask & (uint64(1) << c)) != 0) c = (c + 1) % 52;
            usedMask |= (uint64(1) << c);
            distinct[i] = c;
        }
    }

    function _requireActivePlayerGame(uint256 gameId, address owner) private view returns (Game storage g) {
        g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);
        if (g.player != owner) revert NotGamePlayer(gameId, owner);
        if (g.state != GameState.Active) revert GameNotActive(gameId);
    }

    function _showdownHandles(Game storage g) private view returns (bytes32[] memory handles) {
        handles = new bytes32[](6);
        handles[0] = FHE.toBytes32(g.playerCards[0]);
        handles[1] = FHE.toBytes32(g.playerCards[1]);
        handles[2] = FHE.toBytes32(g.playerCards[2]);
        handles[3] = FHE.toBytes32(g.dealerCards[0]);
        handles[4] = FHE.toBytes32(g.dealerCards[1]);
        handles[5] = FHE.toBytes32(g.dealerCards[2]);
    }

    function _drawCard() private returns (euint8) {
        return FHE.asEuint8(FHE.rem(FHE.randEuint16(), 52));
    }
}
