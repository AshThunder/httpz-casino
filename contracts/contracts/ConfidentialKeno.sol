// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {
    FHE,
    ebool,
    euint8,
    euint16,
    euint32,
    euint64,
    externalEuint32,
    externalEuint64
} from "@fhevm/solidity/lib/FHE.sol";
import {ICasinoVault, CasinoACL} from "./interfaces/ICasinoVault.sol";
import {BaseCasinoGame} from "./BaseCasinoGame.sol";

/// @title ConfidentialKeno — 25-Tile 5-Draw Encrypted Bitmask Keno.
/// @notice Player submits an encrypted 25-bit `pickMask` with `pickCount` in [1..5].
///         The house draws 5 distinct winning tiles in `drawMask` using HCU-safe cyclic
///         linear-probing bitmask placement (10 probe steps). Popcount of `pickMask` is
///         verified homomorphically (forged bitmasks receive zero payout).
/// @dev Exact hypergeometric EV over all C(25, 5) = 53,130 uniform 5-tile draws.
///      Multipliers are stored in hundredths (100 = 1.00x, 5000 = 50.00x):
///      - pickCount = 1: hits [0, 1] -> [0, 480]
///        EV = (10626 * 480) / 5313000 = 5100480 / 5313000 = 0.960000 (<= 0.97)
///      - pickCount = 2: hits [0, 1, 2] -> [0, 150, 1400]
///        EV = (17710 * 150 + 1771 * 1400) / 5313000 = 5135900 / 5313000 = 0.966667 (<= 0.97)
///      - pickCount = 3: hits [0, 1, 2, 3] -> [0, 80, 600, 2500]
///        EV = (21945 * 80 + 4620 * 600 + 231 * 2500) / 5313000 = 5105100 / 5313000 = 0.960870 (<= 0.97)
///      - pickCount = 4: hits [0, 1, 2, 3, 4] -> [0, 50, 270, 2000, 4000]
///        EV = (23940 * 50 + 7980 * 270 + 840 * 2000 + 21 * 4000) / 5313000 = 5115600 / 5313000 = 0.962846 (<= 0.97)
///      - pickCount = 5: hits [0, 1, 2, 3, 4, 5] -> [0, 0, 225, 1200, 2500, 5000]
///        EV = (11400 * 225 + 1900 * 1200 + 100 * 2500 + 1 * 5000) / 5313000 = 5100000 / 5313000 = 0.959910 (<= 0.97)
///      Overflow check: KENO_MAX_BET (3_000e6) * 5000 = 1.5e13 << type(uint64).max (1.844e19).
contract ConfidentialKeno is BaseCasinoGame {
    uint8 public constant BOARD_SIZE = 25;
    uint8 public constant DRAW_COUNT = 5;
    uint8 public constant MIN_PICKS = 1;
    uint8 public constant MAX_PICKS = 5;
    uint32 private constant BOARD_MASK = (uint32(1) << 25) - 1;
    uint32 private constant TOP_TILE_BIT = uint32(1) << 24;
    uint64 public constant MULT_DENOMINATOR = 100;
    uint64 public constant KENO_MAX_BET = 3_000 * 10 ** 6;

    struct KenoRound {
        address player;
        uint8 pickCount;
        euint64 bet;
        euint32 pickMask;
        euint32 drawMask;
        euint8 hits;
        ebool validPick;
        euint16 multBps;
        euint64 payout;
        uint32 revealedDrawMask;
        uint8 revealedHits;
        bool revealed;
        uint64 timestamp;
    }

    struct KenoHandles {
        address player;
        uint8 pickCount;
        bytes32 betHandle;
        bytes32 pickMaskHandle;
        bytes32 drawMaskHandle;
        bytes32 hitsHandle;
        bytes32 validPickHandle;
        bytes32 multBpsHandle;
        bytes32 payoutHandle;
    }

    uint256 public roundCount;
    mapping(uint256 roundId => KenoRound) private _rounds;
    mapping(address owner => uint256) public latestRoundOf;

    event KenoPlayed(
        uint256 indexed roundId,
        address indexed player,
        uint8 pickCount,
        bytes32 drawMaskHandle,
        bytes32 hitsHandle
    );
    event KenoRevealed(uint256 indexed roundId, uint32 drawMask, uint8 hits);

    error InvalidPickCount(uint8 pickCount);
    error InvalidHits(uint8 pickCount, uint8 hits);
    error RoundNotFound(uint256 roundId);
    error RoundAlreadyRevealed(uint256 roundId);

    constructor(ICasinoVault _vault) BaseCasinoGame(_vault) {}

    function _maxBet() internal pure override returns (uint64) {
        return KENO_MAX_BET;
    }

    /// @notice Play a 25-tile, 5-draw encrypted Keno round.
    function play(
        uint8 pickCount,
        externalEuint64 encBet,
        externalEuint32 encPickMask,
        bytes calldata inputProof
    ) external returns (uint256 roundId) {
        if (pickCount < MIN_PICKS || pickCount > MAX_PICKS) revert InvalidPickCount(pickCount);

        (address owner, address actor) = _resolveActor();

        euint64 actualBet = _debitBet(owner, encBet, inputProof);
        // Pre-divide in parallel with draw generation to keep FHE.div off the critical HCU depth path
        euint64 betUnit = FHE.div(actualBet, MULT_DENOMINATOR);
        euint32 pickMask = FHE.and(FHE.fromExternal(encPickMask, inputProof), BOARD_MASK);

        // Homomorphic validation: player must have set exact `pickCount` bits within 0..24
        ebool validPick = FHE.eq(_popcount25(pickMask), FHE.asEuint8(pickCount));

        // Draw 5 distinct winning tiles via HCU-safe cyclic linear probing (10 probe steps)
        // and accumulate `hits` directly per distinct drawn tile (avoids a second SWAR popcount on critical path)
        (euint32 drawMask, euint8 hits) = _drawFiveAndCountHits(pickMask);

        euint16 rawMult = _evaluateMultiplier(pickCount, hits);
        euint16 multBps = FHE.select(validPick, rawMult, FHE.asEuint16(0));

        euint64 payout = FHE.mul(betUnit, FHE.asEuint64(multBps));
        euint64 paid = _creditWin(owner, payout);

        CasinoACL.allowThisAndActors(actualBet, owner, actor);
        CasinoACL.allowThisAndActors(pickMask, owner, actor);
        CasinoACL.allowThisAndActors(drawMask, owner, actor);
        CasinoACL.allowThisAndActors(hits, owner, actor);
        CasinoACL.allowThisAndActors(validPick, owner, actor);
        CasinoACL.allowThisAndActors(multBps, owner, actor);
        CasinoACL.allowThisAndActors(paid, owner, actor);

        FHE.makePubliclyDecryptable(drawMask);
        FHE.makePubliclyDecryptable(hits);

        roundId = ++roundCount;
        KenoRound storage round = _rounds[roundId];
        round.player = owner;
        round.pickCount = pickCount;
        round.bet = actualBet;
        round.pickMask = pickMask;
        round.drawMask = drawMask;
        round.hits = hits;
        round.validPick = validPick;
        round.multBps = multBps;
        round.payout = paid;
        round.timestamp = uint64(block.timestamp);
        latestRoundOf[owner] = roundId;

        emit KenoPlayed(roundId, owner, pickCount, FHE.toBytes32(drawMask), FHE.toBytes32(hits));
    }

    /// @notice Verify KMS public decryption proof for (drawMask, hits) and record reveal.
    function revealKeno(uint256 roundId, bytes calldata cleartexts, bytes calldata proof) external {
        KenoRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        if (round.revealed) revert RoundAlreadyRevealed(roundId);

        _verifyPublicReveal(_revealHandles(round), cleartexts, proof);

        (uint32 drawMaskPlain, uint8 hitsPlain) = abi.decode(cleartexts, (uint32, uint8));

        round.revealedDrawMask = drawMaskPlain;
        round.revealedHits = hitsPlain;
        round.revealed = true;

        emit KenoRevealed(roundId, drawMaskPlain, hitsPlain);
    }

    /// @notice Plaintext reference paytable for UI and EV verification.
    function getMultiplierBps(uint8 pickCount, uint8 hits) public pure returns (uint16) {
        if (pickCount < MIN_PICKS || pickCount > MAX_PICKS) revert InvalidPickCount(pickCount);
        if (hits > pickCount) revert InvalidHits(pickCount, hits);

        if (pickCount == 1) {
            return hits == 1 ? 480 : 0;
        }
        if (pickCount == 2) {
            if (hits == 1) return 150;
            if (hits == 2) return 1400;
            return 0;
        }
        if (pickCount == 3) {
            if (hits == 1) return 80;
            if (hits == 2) return 600;
            if (hits == 3) return 2500;
            return 0;
        }
        if (pickCount == 4) {
            if (hits == 1) return 50;
            if (hits == 2) return 270;
            if (hits == 3) return 2000;
            if (hits == 4) return 4000;
            return 0;
        }
        // pickCount == 5
        if (hits == 2) return 225;
        if (hits == 3) return 1200;
        if (hits == 4) return 2500;
        if (hits == 5) return 5000;
        return 0;
    }

    function getRound(uint256 roundId) external view returns (KenoRound memory) {
        if (_rounds[roundId].player == address(0)) revert RoundNotFound(roundId);
        return _rounds[roundId];
    }

    function getRevealHandles(uint256 roundId) external view returns (bytes32[] memory handles) {
        KenoRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        return _revealHandles(round);
    }

    function getRoundHandles(uint256 roundId) external view returns (KenoHandles memory h) {
        KenoRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);

        h.player = round.player;
        h.pickCount = round.pickCount;
        h.betHandle = FHE.toBytes32(round.bet);
        h.pickMaskHandle = FHE.toBytes32(round.pickMask);
        h.drawMaskHandle = FHE.toBytes32(round.drawMask);
        h.hitsHandle = FHE.toBytes32(round.hits);
        h.validPickHandle = FHE.toBytes32(round.validPick);
        h.multBpsHandle = FHE.toBytes32(round.multBps);
        h.payoutHandle = FHE.toBytes32(round.payout);
    }

    function _drawFiveAndCountHits(euint32 pickMask) private returns (euint32 drawMask, euint8 hits) {
        drawMask = FHE.asEuint32(0);
        hits = FHE.asEuint8(0);
        euint32 one = FHE.asEuint32(1);
        for (uint8 i = 0; i < DRAW_COUNT; i++) {
            euint32 bit = FHE.shl(one, FHE.rem(FHE.randEuint8(), BOARD_SIZE));
            for (uint8 p = 0; p < i; p++) {
                ebool collides = FHE.ne(FHE.and(drawMask, bit), 0);
                euint32 nextBit = FHE.select(FHE.eq(bit, TOP_TILE_BIT), one, FHE.shl(bit, uint8(1)));
                bit = FHE.select(collides, nextBit, bit);
            }
            drawMask = FHE.or(drawMask, bit);
            ebool isHit = FHE.ne(FHE.and(pickMask, bit), 0);
            hits = FHE.add(hits, FHE.asEuint8(isHit));
        }
    }

    /// @dev 32-bit SWAR Hamming weight (popcount) in 14 FHE ops (valid for 25-bit masks).
    function _popcount25(euint32 x) private returns (euint8) {
        euint32 v = FHE.sub(x, FHE.and(FHE.shr(x, uint8(1)), uint32(0x55555555)));
        v = FHE.add(
            FHE.and(v, uint32(0x33333333)),
            FHE.and(FHE.shr(v, uint8(2)), uint32(0x33333333))
        );
        v = FHE.and(FHE.add(v, FHE.shr(v, uint8(4))), uint32(0x0F0F0F0F));
        v = FHE.add(v, FHE.shr(v, uint8(8)));
        v = FHE.add(v, FHE.shr(v, uint8(16)));
        return FHE.asEuint8(FHE.and(v, uint32(0x3F)));
    }

    function _evaluateMultiplier(uint8 pickCount, euint8 hits) private returns (euint16 m) {
        m = FHE.asEuint16(0);
        for (uint8 h = 1; h <= pickCount; h++) {
            uint16 mult = getMultiplierBps(pickCount, h);
            if (mult != 0) {
                m = FHE.select(FHE.eq(hits, h), FHE.asEuint16(mult), m);
            }
        }
    }

    function _revealHandles(KenoRound storage round) private view returns (bytes32[] memory handles) {
        handles = new bytes32[](2);
        handles[0] = FHE.toBytes32(round.drawMask);
        handles[1] = FHE.toBytes32(round.hits);
    }
}
