// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {
    FHE,
    ebool,
    euint8,
    euint64,
    externalEuint64
} from "@fhevm/solidity/lib/FHE.sol";
import {ICasinoVault, CasinoACL} from "./interfaces/ICasinoVault.sol";
import {BaseCasinoGame} from "./BaseCasinoGame.sol";

/// @title ConfidentialHiLo — Progressive Hidden-Card Streak Hi-Lo.
/// @notice Deals an encrypted card (0..51, rank = card % 13: 0=Ace low .. 12=King high) visible
///         only to the player via `userDecrypt`. Each `guess(gameId, guessHigher)` draws a fresh
///         encrypted card and compares strictly (`>` for Higher, `<` for Lower; ties lose).
/// @dev Exact mathematical EV calibration under optimal Hi/Lo choice:
///      For any uniform rank r in {0..12}, the optimal side win probability is max(12 - r, r) / 13:
///        r in {0,12}: 12/13, {1,11}: 11/13, {2,10}: 10/13, {3,9}: 9/13,
///        {4,8}: 8/13, {5,7}: 7/13, {6}: 6/13.
///      Mean optimal single-step win probability:
///        p_opt = (2*(12 + 11 + 10 + 9 + 8 + 7) + 6) / 169 = 120 / 169 ~= 0.7100591716.
///      For every fixed streak k in {1..8}, `EV(k) = p_opt^k * (getMultiplierBps(k) / 10000)`:
///        k=1: 1.3700x -> EV = 0.97278 <= 0.98
///        k=2: 1.9300x -> EV = 0.97308 <= 0.98
///        k=3: 2.7200x -> EV = 0.97378 <= 0.98
///        k=4: 3.8300x -> EV = 0.97361 <= 0.98
///        k=5: 5.4000x -> EV = 0.97471 <= 0.98
///        k=6: 7.6000x -> EV = 0.97406 <= 0.98
///        k=7: 10.7000x -> EV = 0.97376 <= 0.98
///        k=8: 15.0800x -> EV = 0.97446 <= 0.98
///      Cashout requires streak >= 1 so players cannot inspect card 0 and refund unfavorable ranks.
///      Overflow check: HILO_MAX_BET (3_000e6) * 150_800 = 4.524e14 << type(uint64).max (1.844e19).
contract ConfidentialHiLo is BaseCasinoGame {
    uint8 public constant DECK_SIZE = 52;
    uint8 public constant RANKS = 13;
    uint8 public constant MAX_STREAK = 8;
    uint64 public constant BPS_DENOMINATOR = 10_000;
    uint64 public constant HILO_MAX_BET = 3_000 * 10 ** 6;

    enum GameState {
        None,
        Active,
        Settled,
        Revealed
    }

    struct HiLoGame {
        address player;
        GameState state;
        uint8 streak;
        euint64 bet;
        euint64 payout;
        euint8 currentCard;
        ebool isAlive;
        bool revealedAlive;
        uint8 revealedCard;
        uint64 timestamp;
    }

    struct HiLoHandles {
        address player;
        GameState state;
        uint8 streak;
        bytes32 betHandle;
        bytes32 payoutHandle;
        bytes32 currentCardHandle;
        bytes32 isAliveHandle;
    }

    uint256 public nextGameId = 1;
    mapping(uint256 gameId => HiLoGame) private _games;
    mapping(address owner => uint256) public latestGameOf;

    event HiLoStarted(
        uint256 indexed gameId,
        address indexed player,
        bytes32 betHandle,
        bytes32 currentCardHandle
    );
    event HiLoGuessed(
        uint256 indexed gameId,
        address indexed player,
        uint8 streak,
        bool guessHigher,
        bytes32 nextCardHandle,
        bytes32 isAliveHandle
    );
    event HiLoCashedOut(
        uint256 indexed gameId,
        address indexed player,
        uint8 streak,
        uint64 multiplierBps,
        bytes32 payoutHandle
    );
    event HiLoRevealed(uint256 indexed gameId, bool survived, uint8 finalCard);

    error GameNotFound(uint256 gameId);
    error NotGamePlayer(uint256 gameId, address caller);
    error GameNotActive(uint256 gameId);
    error GameNotSettled(uint256 gameId);
    error MaxStreakReached(uint256 gameId);
    error NoGuessesMade(uint256 gameId);
    error InvalidStreak(uint8 streak);

    constructor(ICasinoVault _vault) BaseCasinoGame(_vault) {}

    function _maxBet() internal pure override returns (uint64) {
        return HILO_MAX_BET;
    }

    /// @notice Start a new Hi-Lo session with an encrypted bet and deal the initial hidden card.
    function startGame(
        externalEuint64 encBet,
        bytes calldata inputProof
    ) external returns (uint256 gameId) {
        (address owner, address actor) = _resolveActor();

        euint64 actualBet = _debitBet(owner, encBet, inputProof);
        euint8 currentCard = FHE.asEuint8(FHE.rem(FHE.randEuint16(), DECK_SIZE));
        ebool alive = FHE.asEbool(true);

        gameId = nextGameId++;
        HiLoGame storage g = _games[gameId];
        g.player = owner;
        g.state = GameState.Active;
        g.streak = 0;
        g.bet = actualBet;
        g.currentCard = currentCard;
        g.isAlive = alive;
        g.timestamp = uint64(block.timestamp);
        latestGameOf[owner] = gameId;

        CasinoACL.allowThisAndActors(actualBet, owner, actor);
        CasinoACL.allowThisAndActors(currentCard, owner, actor);
        CasinoACL.allowThisAndActors(alive, owner, actor);

        emit HiLoStarted(gameId, owner, FHE.toBytes32(actualBet), FHE.toBytes32(currentCard));
    }

    /// @notice Guess whether the next card rank will be strictly higher (`true`) or lower (`false`).
    function guess(uint256 gameId, bool guessHigher) external {
        (address owner, address actor) = _resolveActor();
        HiLoGame storage g = _requireActivePlayerGame(gameId, owner);
        if (g.streak >= MAX_STREAK) revert MaxStreakReached(gameId);

        euint8 nextCard = FHE.asEuint8(FHE.rem(FHE.randEuint16(), DECK_SIZE));
        euint8 curRank = FHE.rem(g.currentCard, RANKS);
        euint8 nextRank = FHE.rem(nextCard, RANKS);

        // Strict comparison: ties lose
        ebool win = guessHigher ? FHE.gt(nextRank, curRank) : FHE.lt(nextRank, curRank);
        ebool updatedAlive = FHE.and(g.isAlive, win);

        g.isAlive = updatedAlive;
        g.currentCard = nextCard;
        g.streak += 1;

        CasinoACL.allowThisAndActors(nextCard, owner, actor);
        CasinoACL.allowThisAndActors(updatedAlive, owner, actor);

        emit HiLoGuessed(
            gameId,
            owner,
            g.streak,
            guessHigher,
            FHE.toBytes32(nextCard),
            FHE.toBytes32(updatedAlive)
        );
    }

    /// @notice Settle the game, credit homomorphic payout if still alive, and mark reveal handles public.
    function cashout(uint256 gameId) external {
        (address owner, address actor) = _resolveActor();
        HiLoGame storage g = _requireActivePlayerGame(gameId, owner);
        if (g.streak == 0) revert NoGuessesMade(gameId);

        g.state = GameState.Settled;

        uint64 multiplierBps = getMultiplierBps(g.streak);
        euint64 winPayout = FHE.div(FHE.mul(g.bet, multiplierBps), BPS_DENOMINATOR);
        euint64 credited = _creditWin(owner, FHE.select(g.isAlive, winPayout, FHE.asEuint64(0)));
        g.payout = credited;

        CasinoACL.allowThisAndActors(credited, owner, actor);
        FHE.makePubliclyDecryptable(g.isAlive);
        FHE.makePubliclyDecryptable(g.currentCard);

        emit HiLoCashedOut(gameId, owner, g.streak, multiplierBps, FHE.toBytes32(credited));
    }

    /// @notice Verify KMS public decryption proof for (isAlive, currentCard) and record reveal.
    function revealGame(uint256 gameId, bytes calldata cleartexts, bytes calldata proof) external {
        HiLoGame storage g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);
        if (g.state != GameState.Settled) revert GameNotSettled(gameId);

        _verifyPublicReveal(_revealHandles(g), cleartexts, proof);

        (bool survived, uint8 finalCard) = abi.decode(cleartexts, (bool, uint8));
        g.revealedAlive = survived;
        g.revealedCard = finalCard;
        g.state = GameState.Revealed;

        emit HiLoRevealed(gameId, survived, finalCard);
    }

    /// @notice Progressive multiplier table in basis points (10_000 = 1.00x).
    function getMultiplierBps(uint8 streak) public pure returns (uint64) {
        if (streak > MAX_STREAK) revert InvalidStreak(streak);
        if (streak == 0) return 10_000;
        if (streak == 1) return 13_700;
        if (streak == 2) return 19_300;
        if (streak == 3) return 27_200;
        if (streak == 4) return 38_300;
        if (streak == 5) return 54_000;
        if (streak == 6) return 76_000;
        if (streak == 7) return 107_000;
        return 150_800;
    }

    function getGame(uint256 gameId) external view returns (HiLoGame memory) {
        if (_games[gameId].state == GameState.None) revert GameNotFound(gameId);
        return _games[gameId];
    }

    function getRevealHandles(uint256 gameId) external view returns (bytes32[] memory handles) {
        HiLoGame storage g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);
        return _revealHandles(g);
    }

    function getGameHandles(uint256 gameId) external view returns (HiLoHandles memory h) {
        HiLoGame storage g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);

        h.player = g.player;
        h.state = g.state;
        h.streak = g.streak;
        h.betHandle = FHE.toBytes32(g.bet);
        h.payoutHandle = FHE.toBytes32(g.payout);
        h.currentCardHandle = FHE.toBytes32(g.currentCard);
        h.isAliveHandle = FHE.toBytes32(g.isAlive);
    }

    function _requireActivePlayerGame(uint256 gameId, address owner) private view returns (HiLoGame storage g) {
        g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);
        if (g.player != owner) revert NotGamePlayer(gameId, owner);
        if (g.state != GameState.Active) revert GameNotActive(gameId);
    }

    function _revealHandles(HiLoGame storage g) private view returns (bytes32[] memory handles) {
        handles = new bytes32[](2);
        handles[0] = FHE.toBytes32(g.isAlive);
        handles[1] = FHE.toBytes32(g.currentCard);
    }
}
