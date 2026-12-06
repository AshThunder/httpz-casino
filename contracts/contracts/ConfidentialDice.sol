// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {
    FHE,
    ebool,
    euint8,
    euint16,
    euint64,
    externalEbool,
    externalEuint8,
    externalEuint64
} from "@fhevm/solidity/lib/FHE.sol";
import {ICasinoVault, CasinoACL} from "./interfaces/ICasinoVault.sol";
import {BaseCasinoGame} from "./BaseCasinoGame.sol";

/// @title ConfidentialDice — Encrypted Over/Under Dice with 7-tier homomorphic payout.
contract ConfidentialDice is BaseCasinoGame {
    uint8 public constant MIN_TARGET = 5;
    uint8 public constant MAX_TARGET = 95;
    uint64 public constant BPS_DENOMINATOR = 100;

    struct DiceRound {
        address player;
        euint64 bet;
        euint8 target;
        ebool rollOver;
        euint8 result;
        ebool won;
        euint64 payout;
        uint8 revealedResult;
        bool revealed;
        uint64 timestamp;
    }

    uint256 public roundCount;
    mapping(uint256 roundId => DiceRound) private _rounds;
    mapping(address owner => uint256) public latestRoundOf;

    event DiceRolled(uint256 indexed roundId, address indexed player, bytes32 resultHandle);
    event DiceRevealed(uint256 indexed roundId, uint8 result);

    error RoundNotFound(uint256 roundId);
    error RoundAlreadyRevealed(uint256 roundId);

    constructor(ICasinoVault _vault) BaseCasinoGame(_vault) {}

    function roll(
        externalEuint64 encBet,
        externalEuint8 encTarget,
        externalEbool encRollOver,
        bytes calldata inputProof
    ) external returns (uint256 roundId) {
        (address owner, address actor) = _resolveActor();

        euint64 actualBet = _debitBet(owner, encBet, inputProof);
        euint8 target = FHE.min(FHE.max(FHE.fromExternal(encTarget, inputProof), MIN_TARGET), MAX_TARGET);
        ebool rollOver = FHE.fromExternal(encRollOver, inputProof);

        euint8 result = FHE.asEuint8(FHE.rem(FHE.randEuint16(), 100));
        ebool won = FHE.select(rollOver, FHE.gt(result, target), FHE.lt(result, target));

        euint8 winChance = FHE.select(rollOver, FHE.sub(uint8(99), target), target);
        euint64 grossPayout = FHE.div(
            FHE.mul(actualBet, FHE.asEuint64(_multiplierForChance(winChance))),
            BPS_DENOMINATOR
        );
        euint64 paid = _creditWin(owner, FHE.select(won, grossPayout, FHE.asEuint64(0)));

        CasinoACL.allowThisAndActors(actualBet, owner, actor);
        CasinoACL.allowThisAndActors(target, owner, actor);
        CasinoACL.allowThisAndActors(rollOver, owner, actor);
        CasinoACL.allowThisAndActors(won, owner, actor);
        CasinoACL.allowThisAndActors(paid, owner, actor);
        CasinoACL.allowThisAndActors(result, owner, actor);
        FHE.makePubliclyDecryptable(result);

        roundId = ++roundCount;
        _rounds[roundId] = DiceRound({
            player: owner,
            bet: actualBet,
            target: target,
            rollOver: rollOver,
            result: result,
            won: won,
            payout: paid,
            revealedResult: 0,
            revealed: false,
            timestamp: uint64(block.timestamp)
        });
        latestRoundOf[owner] = roundId;

        emit DiceRolled(roundId, owner, FHE.toBytes32(result));
    }

    function revealRoll(uint256 roundId, bytes calldata cleartext, bytes calldata proof) external {
        DiceRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        if (round.revealed) revert RoundAlreadyRevealed(roundId);

        _verifySingleReveal(FHE.toBytes32(round.result), cleartext, proof);

        uint8 resultPlain = abi.decode(cleartext, (uint8));
        round.revealedResult = resultPlain;
        round.revealed = true;

        emit DiceRevealed(roundId, resultPlain);
    }

    function getRound(uint256 roundId) external view returns (DiceRound memory) {
        if (_rounds[roundId].player == address(0)) revert RoundNotFound(roundId);
        return _rounds[roundId];
    }

    function getRoundHandles(
        uint256 roundId
    )
        external
        view
        returns (
            bytes32 betHandle,
            bytes32 targetHandle,
            bytes32 rollOverHandle,
            bytes32 resultHandle,
            bytes32 wonHandle,
            bytes32 payoutHandle
        )
    {
        DiceRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        return (
            FHE.toBytes32(round.bet),
            FHE.toBytes32(round.target),
            FHE.toBytes32(round.rollOver),
            FHE.toBytes32(round.result),
            FHE.toBytes32(round.won),
            FHE.toBytes32(round.payout)
        );
    }

    function _multiplierForChance(euint8 winChance) internal returns (euint16) {
        // Recalibrated 7-tier schedule: max EV across all winChance in [4, 95]
        // (both rollOver=true and rollOver=false) is <= 0.981 < 0.99.
        euint16 mult = FHE.asEuint16(103);
        mult = FHE.select(FHE.le(winChance, 80), FHE.asEuint16(122), mult);
        mult = FHE.select(FHE.le(winChance, 65), FHE.asEuint16(150), mult);
        mult = FHE.select(FHE.le(winChance, 50), FHE.asEuint16(196), mult);
        mult = FHE.select(FHE.le(winChance, 35), FHE.asEuint16(280), mult);
        mult = FHE.select(FHE.le(winChance, 20), FHE.asEuint16(490), mult);
        mult = FHE.select(FHE.le(winChance, 10), FHE.asEuint16(980), mult);
        return mult;
    }
}
