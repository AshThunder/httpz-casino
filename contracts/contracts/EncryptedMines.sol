// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, externalEuint64, ebool, euint8, euint32, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ICasinoVault, CasinoACL} from "./interfaces/ICasinoVault.sol";
import {BaseCasinoGame} from "./BaseCasinoGame.sol";

/// @title EncryptedMines — 5x5 house-banked Mines with O(1) FHE bitmask evaluation & 99% RTP.
contract EncryptedMines is BaseCasinoGame {
    uint8 public constant BOARD_SIZE = 25;
    uint32 private constant TOP_TILE_BIT = uint32(1) << 24;
    uint64 public constant BPS_DENOMINATOR = 10_000;
    uint64 public constant RTP_BPS = 9_900;
    /// @notice Per-round bet cap (3,000 cCHIP) ensuring bet * maxMultiplierBps(5,20)
    ///         = 3_000e6 * 525_987_000 = 1.578e18 << type(uint64).max (1.844e19).
    uint64 public constant MINES_MAX_BET = 3_000 * 10 ** 6;

    enum GameState {
        None,
        Active,
        Settled,
        Revealed
    }

    struct Game {
        address player;
        GameState state;
        uint8 mineCount;
        uint8 safeClicks;
        uint32 revealedMask;
        euint64 bet;
        euint64 payout;
        euint32 mineMask;
        ebool isAlive;
        mapping(uint8 tileIdx => ebool) tileResults;
    }

    struct MinesHandles {
        address player;
        GameState state;
        uint8 mineCount;
        uint8 safeClicks;
        uint32 revealedMask;
        bytes32 betHandle;
        bytes32 payoutHandle;
        bytes32 mineMaskHandle;
        bytes32 isAliveHandle;
    }

    uint256 public nextGameId = 1;
    mapping(uint256 gameId => Game) private _games;

    event GameStarted(uint256 indexed gameId, address indexed player, uint8 mineCount, euint64 actualBet);
    event TileRevealed(uint256 indexed gameId, address indexed player, uint8 tileIdx, uint8 safeClicks, ebool hitMine);
    event GameCashedOut(uint256 indexed gameId, address indexed player, uint8 safeClicks, uint64 multiplierBps, euint64 payout);
    event BoardRevealed(uint256 indexed gameId, uint32 mineMaskPlain, bool survived);

    error InvalidVaultAddress();
    error InvalidMineCount(uint8 mineCount);
    error InvalidSafeClicks(uint8 safeClicks);
    error GameNotFound(uint256 gameId);
    error NotGamePlayer(uint256 gameId, address caller);
    error GameNotActive(uint256 gameId);
    error GameNotSettled(uint256 gameId);
    error InvalidTileIndex(uint8 tileIdx);
    error TileAlreadyRevealed(uint8 tileIdx);
    error AllSafeTilesRevealed(uint256 gameId);

    constructor(ICasinoVault _vault) BaseCasinoGame(_vault) {}

    function _maxBet() internal pure override returns (uint64) {
        return MINES_MAX_BET;
    }

    function _revertInvalidVault() internal pure override {
        revert InvalidVaultAddress();
    }

    function startGame(
        uint8 mineCount,
        externalEuint64 encBet,
        bytes calldata inputProof
    ) external returns (uint256 gameId) {
        if (mineCount != 1 && mineCount != 3 && mineCount != 5) revert InvalidMineCount(mineCount);

        (address owner, address actor) = _resolveActor();
        euint64 actualBet = _debitBet(owner, encBet, inputProof);

        euint32 mineMask = FHE.asEuint32(0);
        euint32 one = FHE.asEuint32(1);
        for (uint8 i = 0; i < mineCount; i++) {
            euint32 bit = FHE.shl(one, FHE.rem(FHE.randEuint8(), BOARD_SIZE));
            for (uint8 p = 0; p < i; p++) {
                ebool collides = FHE.ne(FHE.and(mineMask, bit), 0);
                euint32 nextBit = FHE.select(FHE.eq(bit, TOP_TILE_BIT), one, FHE.shl(bit, uint8(1)));
                bit = FHE.select(collides, nextBit, bit);
            }
            mineMask = FHE.or(mineMask, bit);
        }

        ebool alive = FHE.asEbool(true);
        gameId = nextGameId++;
        Game storage g = _games[gameId];
        g.player = owner;
        g.state = GameState.Active;
        g.mineCount = mineCount;
        g.bet = actualBet;
        g.mineMask = mineMask;
        g.isAlive = alive;

        FHE.allowThis(mineMask);
        CasinoACL.allowThisAndActors(actualBet, owner, actor);
        CasinoACL.allowThisAndActors(alive, owner, actor);

        emit GameStarted(gameId, owner, mineCount, actualBet);
    }

    function revealTile(uint256 gameId, uint8 tileIdx) external {
        (address owner, address actor) = _resolveActor();
        Game storage g = _requireActivePlayerGame(gameId, owner);
        if (tileIdx >= BOARD_SIZE) revert InvalidTileIndex(tileIdx);

        uint32 tileBit = uint32(1) << tileIdx;
        if ((g.revealedMask & tileBit) != 0) revert TileAlreadyRevealed(tileIdx);
        if (g.safeClicks >= BOARD_SIZE - g.mineCount) revert AllSafeTilesRevealed(gameId);

        g.revealedMask |= tileBit;
        g.safeClicks += 1;

        ebool hitMine = FHE.ne(FHE.and(g.mineMask, tileBit), 0);
        ebool updatedAlive = FHE.and(g.isAlive, FHE.not(hitMine));

        g.tileResults[tileIdx] = hitMine;
        g.isAlive = updatedAlive;

        CasinoACL.allowThisAndActors(hitMine, owner, actor);
        CasinoACL.allowThisAndActors(updatedAlive, owner, actor);

        emit TileRevealed(gameId, owner, tileIdx, g.safeClicks, hitMine);
    }

    function cashout(uint256 gameId) external {
        (address owner, address actor) = _resolveActor();
        Game storage g = _requireActivePlayerGame(gameId, owner);

        g.state = GameState.Settled;

        uint64 multiplierBps = getMultiplierBps(g.mineCount, g.safeClicks);
        euint64 winPayout = FHE.div(FHE.mul(g.bet, multiplierBps), BPS_DENOMINATOR);
        euint64 credited = _creditWin(owner, FHE.select(g.isAlive, winPayout, FHE.asEuint64(0)));
        g.payout = credited;

        CasinoACL.allowThisAndActors(credited, owner, actor);
        FHE.makePubliclyDecryptable(g.mineMask);
        FHE.makePubliclyDecryptable(g.isAlive);

        emit GameCashedOut(gameId, owner, g.safeClicks, multiplierBps, credited);
    }

    function revealBoard(
        uint256 gameId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        Game storage g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);
        if (g.state != GameState.Settled) revert GameNotSettled(gameId);

        _verifyPublicReveal(_revealHandles(g), abiEncodedCleartexts, decryptionProof);

        (uint32 mineMaskPlain, bool survived) = abi.decode(abiEncodedCleartexts, (uint32, bool));
        g.state = GameState.Revealed;

        emit BoardRevealed(gameId, mineMaskPlain, survived);
    }

    function getMultiplierBps(uint8 mineCount, uint8 safeClicks) public pure returns (uint64) {
        if (mineCount != 1 && mineCount != 3 && mineCount != 5) revert InvalidMineCount(mineCount);
        if (safeClicks > BOARD_SIZE - mineCount) revert InvalidSafeClicks(safeClicks);
        if (safeClicks == 0) return BPS_DENOMINATOR;

        uint256 num = RTP_BPS;
        uint256 den = 1;
        for (uint256 j = 0; j < safeClicks; j++) {
            num *= (BOARD_SIZE - j);
            den *= (BOARD_SIZE - mineCount - j);
        }
        return uint64(num / den);
    }

    function getRevealHandles(uint256 gameId) external view returns (bytes32[] memory handles) {
        Game storage g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);
        return _revealHandles(g);
    }

    function getTileResultHandle(uint256 gameId, uint8 tileIdx) external view returns (bytes32) {
        Game storage g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);
        if (tileIdx >= BOARD_SIZE) revert InvalidTileIndex(tileIdx);
        return FHE.toBytes32(g.tileResults[tileIdx]);
    }

    function getGameHandles(uint256 gameId) external view returns (MinesHandles memory h) {
        Game storage g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);

        h.player = g.player;
        h.state = g.state;
        h.mineCount = g.mineCount;
        h.safeClicks = g.safeClicks;
        h.revealedMask = g.revealedMask;
        h.betHandle = FHE.toBytes32(g.bet);
        h.payoutHandle = FHE.toBytes32(g.payout);
        h.mineMaskHandle = FHE.toBytes32(g.mineMask);
        h.isAliveHandle = FHE.toBytes32(g.isAlive);
    }

    function _requireActivePlayerGame(uint256 gameId, address owner) private view returns (Game storage g) {
        g = _games[gameId];
        if (g.state == GameState.None) revert GameNotFound(gameId);
        if (g.player != owner) revert NotGamePlayer(gameId, owner);
        if (g.state != GameState.Active) revert GameNotActive(gameId);
    }

    function _revealHandles(Game storage g) private view returns (bytes32[] memory handles) {
        handles = new bytes32[](2);
        handles[0] = FHE.toBytes32(g.mineMask);
        handles[1] = FHE.toBytes32(g.isAlive);
    }
}
