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

/// @title ConfidentialPlinko — 8-Row Encrypted Peg Path Plinko with 3 Risk Tiers.
/// @notice Drops a ball through 8 independent 50/50 encrypted peg bounces (`pathBits`),
///         computing the binomial landing bucket `0..8` homomorphically via `popcount(pathBits)`.
/// @dev Exact mathematical EV over all 2^8 = 256 uniform peg paths.
///      Binomial bucket weights (buckets 0..8): [1, 8, 28, 56, 70, 56, 28, 8, 1] / 256.
///      By symmetry, dist = |bucket - 4| in {0..4} has weights [70, 112, 56, 16, 2] / 256.
///      Multipliers are stored in hundredths (100 = 1.00x, 2900 = 29.00x):
///      - Risk 0 (Low)   : [500, 200, 110, 100, 50, 100, 110, 200, 500]
///        EV = (70*50 + 112*100 + 56*110 + 16*200 + 2*500) / 25600
///           = 25060 / 25600 = 0.97890625 (2.109375% house edge, strictly <= 0.98).
///      - Risk 1 (Medium): [1300, 280, 130, 70, 40, 70, 130, 280, 1300]
///        EV = (70*40 + 112*70 + 56*130 + 16*280 + 2*1300) / 25600
///           = 25000 / 25600 = 0.97656250 (2.343750% house edge, strictly <= 0.98).
///      - Risk 2 (High)  : [2900, 380, 150, 30, 20, 30, 150, 380, 2900]
///        EV = (70*20 + 112*30 + 56*150 + 16*380 + 2*2900) / 25600
///           = 25040 / 25600 = 0.97812500 (2.187500% house edge, strictly <= 0.98).
///      Overflow check: DEFAULT_MAX_BET (10_000e6) * 2900 = 2.9e13 << type(uint64).max (1.844e19).
contract ConfidentialPlinko is BaseCasinoGame {
    uint8 public constant ROWS = 8;
    uint8 public constant BUCKET_COUNT = 9;
    uint8 public constant RISK_LOW = 0;
    uint8 public constant RISK_MEDIUM = 1;
    uint8 public constant RISK_HIGH = 2;
    uint64 public constant MULT_DENOMINATOR = 100;

    // Symmetric multipliers by distance from center bucket 4: dist = |bucket - 4| in {0..4}
    uint16 private constant LOW_D0 = 50;
    uint16 private constant LOW_D1 = 100;
    uint16 private constant LOW_D2 = 110;
    uint16 private constant LOW_D3 = 200;
    uint16 private constant LOW_D4 = 500;

    uint16 private constant MED_D0 = 40;
    uint16 private constant MED_D1 = 70;
    uint16 private constant MED_D2 = 130;
    uint16 private constant MED_D3 = 280;
    uint16 private constant MED_D4 = 1300;

    uint16 private constant HIGH_D0 = 20;
    uint16 private constant HIGH_D1 = 30;
    uint16 private constant HIGH_D2 = 150;
    uint16 private constant HIGH_D3 = 380;
    uint16 private constant HIGH_D4 = 2900;

    struct PlinkoRound {
        address player;
        euint64 bet;
        euint8 risk;
        euint8 pathBits;
        euint8 bucket;
        euint16 multBps;
        euint64 payout;
        uint8 revealedPathBits;
        uint8 revealedBucket;
        uint16 revealedMultBps;
        bool revealed;
        uint64 timestamp;
    }

    struct PlinkoHandles {
        address player;
        bytes32 betHandle;
        bytes32 riskHandle;
        bytes32 pathBitsHandle;
        bytes32 bucketHandle;
        bytes32 multBpsHandle;
        bytes32 payoutHandle;
    }

    uint256 public roundCount;
    mapping(uint256 roundId => PlinkoRound) private _rounds;
    mapping(address owner => uint256) public latestRoundOf;

    event PlinkoDropped(
        uint256 indexed roundId,
        address indexed player,
        bytes32 pathBitsHandle,
        bytes32 bucketHandle,
        bytes32 multBpsHandle
    );
    event PlinkoRevealed(uint256 indexed roundId, uint8 pathBits, uint8 bucket, uint16 multBps);

    error RoundNotFound(uint256 roundId);
    error RoundAlreadyRevealed(uint256 roundId);
    error InvalidRisk(uint8 risk);
    error InvalidBucket(uint8 bucket);

    constructor(ICasinoVault _vault) BaseCasinoGame(_vault) {}

    /// @notice Drop a Plinko ball with encrypted bet and encrypted risk tier (0=Low, 1=Medium, 2=High).
    /// @dev Risk values > 2 are clamped homomorphically to RISK_HIGH (2) via `FHE.min`.
    function drop(
        externalEuint64 encBet,
        externalEuint8 encRisk,
        bytes calldata inputProof
    ) external returns (uint256 roundId) {
        (address owner, address actor) = _resolveActor();

        euint64 actualBet = _debitBet(owner, encBet, inputProof);
        euint8 clampedRisk = FHE.min(FHE.fromExternal(encRisk, inputProof), FHE.asEuint8(RISK_HIGH));

        // 8 independent 50/50 peg bounces: bit i = 0 (Left), 1 (Right)
        euint8 pathBits = FHE.randEuint8();
        euint8 bucket = _popcount8(pathBits);
        euint16 multBps = _evaluateMultiplier(clampedRisk, bucket);

        euint64 payout = FHE.div(FHE.mul(actualBet, FHE.asEuint64(multBps)), MULT_DENOMINATOR);
        euint64 paid = _creditWin(owner, payout);

        CasinoACL.allowThisAndActors(actualBet, owner, actor);
        CasinoACL.allowThisAndActors(clampedRisk, owner, actor);
        CasinoACL.allowThisAndActors(pathBits, owner, actor);
        CasinoACL.allowThisAndActors(bucket, owner, actor);
        CasinoACL.allowThisAndActors(multBps, owner, actor);
        CasinoACL.allowThisAndActors(paid, owner, actor);

        FHE.makePubliclyDecryptable(pathBits);
        FHE.makePubliclyDecryptable(bucket);
        FHE.makePubliclyDecryptable(multBps);

        roundId = ++roundCount;
        PlinkoRound storage round = _rounds[roundId];
        round.player = owner;
        round.bet = actualBet;
        round.risk = clampedRisk;
        round.pathBits = pathBits;
        round.bucket = bucket;
        round.multBps = multBps;
        round.payout = paid;
        round.timestamp = uint64(block.timestamp);
        latestRoundOf[owner] = roundId;

        emit PlinkoDropped(
            roundId,
            owner,
            FHE.toBytes32(pathBits),
            FHE.toBytes32(bucket),
            FHE.toBytes32(multBps)
        );
    }

    /// @notice Verify KMS public decryption proof for (pathBits, bucket, multBps) and record reveal.
    function revealDrop(uint256 roundId, bytes calldata cleartexts, bytes calldata proof) external {
        PlinkoRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        if (round.revealed) revert RoundAlreadyRevealed(roundId);

        _verifyPublicReveal(_revealHandles(round), cleartexts, proof);

        (uint8 pathBitsPlain, uint8 bucketPlain, uint16 multBpsPlain) = abi.decode(
            cleartexts,
            (uint8, uint8, uint16)
        );

        round.revealedPathBits = pathBitsPlain;
        round.revealedBucket = bucketPlain;
        round.revealedMultBps = multBpsPlain;
        round.revealed = true;

        emit PlinkoRevealed(roundId, pathBitsPlain, bucketPlain, multBpsPlain);
    }

    /// @notice Plaintext reference paytable for UI and EV verification.
    function getMultiplierBps(uint8 risk, uint8 bucket) public pure returns (uint16) {
        if (risk > RISK_HIGH) revert InvalidRisk(risk);
        if (bucket >= BUCKET_COUNT) revert InvalidBucket(bucket);

        uint8 dist = bucket >= 4 ? bucket - 4 : 4 - bucket;
        if (risk == RISK_LOW) {
            if (dist == 0) return LOW_D0;
            if (dist == 1) return LOW_D1;
            if (dist == 2) return LOW_D2;
            if (dist == 3) return LOW_D3;
            return LOW_D4;
        }
        if (risk == RISK_MEDIUM) {
            if (dist == 0) return MED_D0;
            if (dist == 1) return MED_D1;
            if (dist == 2) return MED_D2;
            if (dist == 3) return MED_D3;
            return MED_D4;
        }
        if (dist == 0) return HIGH_D0;
        if (dist == 1) return HIGH_D1;
        if (dist == 2) return HIGH_D2;
        if (dist == 3) return HIGH_D3;
        return HIGH_D4;
    }

    function getRound(uint256 roundId) external view returns (PlinkoRound memory) {
        if (_rounds[roundId].player == address(0)) revert RoundNotFound(roundId);
        return _rounds[roundId];
    }

    function getRevealHandles(uint256 roundId) external view returns (bytes32[] memory handles) {
        PlinkoRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        return _revealHandles(round);
    }

    function getRoundHandles(uint256 roundId) external view returns (PlinkoHandles memory h) {
        PlinkoRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);

        h.player = round.player;
        h.betHandle = FHE.toBytes32(round.bet);
        h.riskHandle = FHE.toBytes32(round.risk);
        h.pathBitsHandle = FHE.toBytes32(round.pathBits);
        h.bucketHandle = FHE.toBytes32(round.bucket);
        h.multBpsHandle = FHE.toBytes32(round.multBps);
        h.payoutHandle = FHE.toBytes32(round.payout);
    }

    /// @dev Tree-reduced 8-bit popcount for minimal sequential HCU depth.
    function _popcount8(euint8 bits) private returns (euint8) {
        euint8 b0 = FHE.and(bits, uint8(1));
        euint8 b1 = FHE.and(FHE.shr(bits, uint8(1)), uint8(1));
        euint8 b2 = FHE.and(FHE.shr(bits, uint8(2)), uint8(1));
        euint8 b3 = FHE.and(FHE.shr(bits, uint8(3)), uint8(1));
        euint8 b4 = FHE.and(FHE.shr(bits, uint8(4)), uint8(1));
        euint8 b5 = FHE.and(FHE.shr(bits, uint8(5)), uint8(1));
        euint8 b6 = FHE.and(FHE.shr(bits, uint8(6)), uint8(1));
        euint8 b7 = FHE.and(FHE.shr(bits, uint8(7)), uint8(1));

        euint8 s01 = FHE.add(b0, b1);
        euint8 s23 = FHE.add(b2, b3);
        euint8 s45 = FHE.add(b4, b5);
        euint8 s67 = FHE.add(b6, b7);

        return FHE.add(FHE.add(s01, s23), FHE.add(s45, s67));
    }

    function _evaluateMultiplier(euint8 risk, euint8 bucket) private returns (euint16) {
        // Exploit symmetry: dist = |bucket - 4| in {0..4}
        ebool isRight = FHE.ge(bucket, uint8(4));
        euint8 dist = FHE.select(
            isRight,
            FHE.sub(bucket, uint8(4)),
            FHE.sub(FHE.asEuint8(4), bucket)
        );

        ebool isD1 = FHE.eq(dist, uint8(1));
        ebool isD2 = FHE.eq(dist, uint8(2));
        ebool isD3 = FHE.eq(dist, uint8(3));
        ebool isD4 = FHE.eq(dist, uint8(4));

        euint16 lowMult = _selectTier(isD1, isD2, isD3, isD4, LOW_D0, LOW_D1, LOW_D2, LOW_D3, LOW_D4);
        euint16 medMult = _selectTier(isD1, isD2, isD3, isD4, MED_D0, MED_D1, MED_D2, MED_D3, MED_D4);
        euint16 highMult = _selectTier(isD1, isD2, isD3, isD4, HIGH_D0, HIGH_D1, HIGH_D2, HIGH_D3, HIGH_D4);

        euint16 res = FHE.select(FHE.eq(risk, uint8(RISK_MEDIUM)), medMult, lowMult);
        return FHE.select(FHE.eq(risk, uint8(RISK_HIGH)), highMult, res);
    }

    function _selectTier(
        ebool isD1,
        ebool isD2,
        ebool isD3,
        ebool isD4,
        uint16 d0,
        uint16 d1,
        uint16 d2,
        uint16 d3,
        uint16 d4
    ) private returns (euint16 m) {
        m = FHE.asEuint16(d0);
        m = FHE.select(isD1, FHE.asEuint16(d1), m);
        m = FHE.select(isD2, FHE.asEuint16(d2), m);
        m = FHE.select(isD3, FHE.asEuint16(d3), m);
        m = FHE.select(isD4, FHE.asEuint16(d4), m);
    }

    function _revealHandles(PlinkoRound storage round) private view returns (bytes32[] memory handles) {
        handles = new bytes32[](3);
        handles[0] = FHE.toBytes32(round.pathBits);
        handles[1] = FHE.toBytes32(round.bucket);
        handles[2] = FHE.toBytes32(round.multBps);
    }
}
