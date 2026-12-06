// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {
    FHE,
    ebool,
    euint8,
    euint16,
    euint64,
    externalEuint64
} from "@fhevm/solidity/lib/FHE.sol";
import {ICasinoVault, CasinoACL} from "./interfaces/ICasinoVault.sol";
import {BaseCasinoGame} from "./BaseCasinoGame.sol";

/// @title ConfidentialSlots — 3-Reel Luxury Salon Slots with 8 symbols and homomorphic paytable.
/// @notice Symbols: 0=Cherry, 1=Lemon, 2=Bell, 3=Diamond, 4=Spade, 5=Gold Bar, 6=Crown, 7=Cipher-7.
/// @dev Exact mathematical EV over all 8^3 = 512 uniform reel outcomes:
///      - Triple Cipher-7 (7,7,7)       :   1 / 512 * 50.00x =  50.00 / 512
///      - Triple High (Gold Bar, Crown) :   2 / 512 * 20.00x =  40.00 / 512
///      - Triple Mid (Bell,Diam,Spade)  :   3 / 512 * 10.00x =  30.00 / 512
///      - Triple Fruit (Cherry, Lemon)  :   2 / 512 *  6.00x =  12.00 / 512
///      - Any Pair (exactly 2 matching) : 168 / 512 *  2.15x = 361.20 / 512
///      - No match (all distinct)       : 336 / 512 *  0.00x =   0.00 / 512
///      Total EV = 493.20 / 512 = 0.96328125 (3.671875% house edge, strictly <= 0.97).
contract ConfidentialSlots is BaseCasinoGame {
    uint8 public constant SYMBOL_COUNT = 8;

    uint16 public constant MULT_TRIPLE_SEVEN = 5000; // 50.00x
    uint16 public constant MULT_TRIPLE_HIGH = 2000; // 20.00x (Gold Bar=5, Crown=6)
    uint16 public constant MULT_TRIPLE_MID = 1000; // 10.00x (Bell=2, Diamond=3, Spade=4)
    uint16 public constant MULT_TRIPLE_LOW = 600; // 6.00x  (Cherry=0, Lemon=1)
    uint16 public constant MULT_PAIR = 215; // 2.15x  (Any exact pair)
    uint64 public constant MULT_DENOMINATOR = 100;

    struct SlotsRound {
        address player;
        euint64 bet;
        euint8[3] reels;
        euint16 multiplier;
        euint64 payout;
        uint8[3] revealedReels;
        uint16 revealedMultiplier;
        bool revealed;
        uint64 timestamp;
    }

    struct SlotsHandles {
        address player;
        bytes32 betHandle;
        bytes32[3] reelHandles;
        bytes32 multiplierHandle;
        bytes32 payoutHandle;
    }

    uint256 public roundCount;
    mapping(uint256 roundId => SlotsRound) private _rounds;
    mapping(address owner => uint256) public latestRoundOf;

    event SlotsSpun(
        uint256 indexed roundId,
        address indexed player,
        bytes32[3] reelHandles,
        bytes32 multiplierHandle
    );
    event SlotsRevealed(uint256 indexed roundId, uint8[3] reels, uint16 multiplier);

    error RoundNotFound(uint256 roundId);
    error RoundAlreadyRevealed(uint256 roundId);

    constructor(ICasinoVault _vault) BaseCasinoGame(_vault) {}

    function spin(externalEuint64 encBet, bytes calldata inputProof) external returns (uint256 roundId) {
        (address owner, address actor) = _resolveActor();

        euint64 actualBet = _debitBet(owner, encBet, inputProof);

        euint8 r0 = FHE.asEuint8(FHE.rem(FHE.randEuint16(), SYMBOL_COUNT));
        euint8 r1 = FHE.asEuint8(FHE.rem(FHE.randEuint16(), SYMBOL_COUNT));
        euint8 r2 = FHE.asEuint8(FHE.rem(FHE.randEuint16(), SYMBOL_COUNT));

        euint16 mult = _evaluateMultiplier(r0, r1, r2);
        euint64 paid = _creditWin(owner, FHE.div(FHE.mul(actualBet, FHE.asEuint64(mult)), MULT_DENOMINATOR));

        CasinoACL.allowThisAndActors(actualBet, owner, actor);
        CasinoACL.allowThisAndActors(r0, owner, actor);
        CasinoACL.allowThisAndActors(r1, owner, actor);
        CasinoACL.allowThisAndActors(r2, owner, actor);
        CasinoACL.allowThisAndActors(mult, owner, actor);
        CasinoACL.allowThisAndActors(paid, owner, actor);

        FHE.makePubliclyDecryptable(r0);
        FHE.makePubliclyDecryptable(r1);
        FHE.makePubliclyDecryptable(r2);
        FHE.makePubliclyDecryptable(mult);

        roundId = ++roundCount;
        SlotsRound storage round = _rounds[roundId];
        round.player = owner;
        round.bet = actualBet;
        round.reels = [r0, r1, r2];
        round.multiplier = mult;
        round.payout = paid;
        round.timestamp = uint64(block.timestamp);
        latestRoundOf[owner] = roundId;

        emit SlotsSpun(
            roundId,
            owner,
            [FHE.toBytes32(r0), FHE.toBytes32(r1), FHE.toBytes32(r2)],
            FHE.toBytes32(mult)
        );
    }

    function revealSpin(uint256 roundId, bytes calldata cleartexts, bytes calldata proof) external {
        SlotsRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        if (round.revealed) revert RoundAlreadyRevealed(roundId);

        _verifyPublicReveal(_revealHandles(round), cleartexts, proof);

        (uint8 r0, uint8 r1, uint8 r2, uint16 multPlain) = abi.decode(
            cleartexts,
            (uint8, uint8, uint8, uint16)
        );

        round.revealedReels = [r0, r1, r2];
        round.revealedMultiplier = multPlain;
        round.revealed = true;

        emit SlotsRevealed(roundId, [r0, r1, r2], multPlain);
    }

    function getRound(uint256 roundId) external view returns (SlotsRound memory) {
        if (_rounds[roundId].player == address(0)) revert RoundNotFound(roundId);
        return _rounds[roundId];
    }

    function getRevealHandles(uint256 roundId) external view returns (bytes32[] memory handles) {
        SlotsRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        return _revealHandles(round);
    }

    function getRoundHandles(uint256 roundId) external view returns (SlotsHandles memory h) {
        SlotsRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);

        h.player = round.player;
        h.betHandle = FHE.toBytes32(round.bet);
        h.reelHandles = [
            FHE.toBytes32(round.reels[0]),
            FHE.toBytes32(round.reels[1]),
            FHE.toBytes32(round.reels[2])
        ];
        h.multiplierHandle = FHE.toBytes32(round.multiplier);
        h.payoutHandle = FHE.toBytes32(round.payout);
    }

    function _evaluateMultiplier(euint8 r0, euint8 r1, euint8 r2) private returns (euint16 mult) {
        ebool eq01 = FHE.eq(r0, r1);
        ebool eq12 = FHE.eq(r1, r2);
        ebool eq02 = FHE.eq(r0, r2);

        ebool isTriple = FHE.and(eq01, eq12);
        ebool hasPair = FHE.or(FHE.or(eq01, eq12), eq02);

        euint16 tripleMult = FHE.asEuint16(MULT_TRIPLE_LOW);
        tripleMult = FHE.select(FHE.ge(r0, 2), FHE.asEuint16(MULT_TRIPLE_MID), tripleMult);
        tripleMult = FHE.select(FHE.ge(r0, 5), FHE.asEuint16(MULT_TRIPLE_HIGH), tripleMult);
        tripleMult = FHE.select(FHE.eq(r0, 7), FHE.asEuint16(MULT_TRIPLE_SEVEN), tripleMult);

        mult = FHE.select(hasPair, FHE.asEuint16(MULT_PAIR), FHE.asEuint16(0));
        mult = FHE.select(isTriple, tripleMult, mult);
    }

    function _revealHandles(SlotsRound storage round) private view returns (bytes32[] memory handles) {
        handles = new bytes32[](4);
        handles[0] = FHE.toBytes32(round.reels[0]);
        handles[1] = FHE.toBytes32(round.reels[1]);
        handles[2] = FHE.toBytes32(round.reels[2]);
        handles[3] = FHE.toBytes32(round.multiplier);
    }
}
