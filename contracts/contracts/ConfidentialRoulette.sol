// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {
    FHE,
    ebool,
    euint8,
    euint64,
    externalEuint8,
    externalEuint64
} from "@fhevm/solidity/lib/FHE.sol";
import {ICasinoVault, CasinoACL} from "./interfaces/ICasinoVault.sol";
import {BaseCasinoGame} from "./BaseCasinoGame.sol";

/// @title ConfidentialRoulette — Encrypted European Single-Zero Roulette (pockets 0..36).
contract ConfidentialRoulette is BaseCasinoGame {
    uint8 public constant BET_STRAIGHT = 0;
    uint8 public constant BET_RED = 1;
    uint8 public constant BET_BLACK = 2;
    uint8 public constant BET_EVEN = 3;
    uint8 public constant BET_ODD = 4;
    uint8 public constant BET_DOZEN = 5;

    /// @notice Bitmask of the 18 red pockets (1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36).
    uint64 public constant RED_MASK =
        (uint64(1) << 1) | (uint64(1) << 3) | (uint64(1) << 5) | (uint64(1) << 7) |
        (uint64(1) << 9) | (uint64(1) << 12) | (uint64(1) << 14) | (uint64(1) << 16) |
        (uint64(1) << 18) | (uint64(1) << 19) | (uint64(1) << 21) | (uint64(1) << 23) |
        (uint64(1) << 25) | (uint64(1) << 27) | (uint64(1) << 30) | (uint64(1) << 32) |
        (uint64(1) << 34) | (uint64(1) << 36);

    struct RouletteRound {
        address player;
        euint64 bet;
        euint8 betType;
        euint8 pick;
        euint8 pocket;
        ebool won;
        euint64 payout;
        uint8 revealedPocket;
        bool revealed;
        uint64 timestamp;
    }

    uint256 public roundCount;
    mapping(uint256 roundId => RouletteRound) private _rounds;
    mapping(address owner => uint256) public latestRoundOf;

    event RouletteSpun(uint256 indexed roundId, address indexed player, bytes32 pocketHandle);
    event RouletteRevealed(uint256 indexed roundId, uint8 pocket);

    error RoundNotFound(uint256 roundId);
    error RoundAlreadyRevealed(uint256 roundId);

    constructor(ICasinoVault _vault) BaseCasinoGame(_vault) {}

    function spin(
        externalEuint64 encBet,
        externalEuint8 encBetType,
        externalEuint8 encPick,
        bytes calldata inputProof
    ) external returns (uint256 roundId) {
        (address owner, address actor) = _resolveActor();

        euint64 actualBet = _debitBet(owner, encBet, inputProof);
        euint8 betType = FHE.fromExternal(encBetType, inputProof);
        euint8 pick = FHE.fromExternal(encPick, inputProof);

        euint8 pocket = FHE.asEuint8(FHE.rem(FHE.randEuint16(), 37));
        euint8 mult = _evaluateMultiplier(betType, pick, pocket);
        ebool won = FHE.gt(mult, 0);
        euint64 paid = _creditWin(owner, FHE.mul(actualBet, FHE.asEuint64(mult)));

        CasinoACL.allowThisAndActors(actualBet, owner, actor);
        CasinoACL.allowThisAndActors(betType, owner, actor);
        CasinoACL.allowThisAndActors(pick, owner, actor);
        CasinoACL.allowThisAndActors(won, owner, actor);
        CasinoACL.allowThisAndActors(paid, owner, actor);
        CasinoACL.allowThisAndActors(pocket, owner, actor);
        FHE.makePubliclyDecryptable(pocket);

        roundId = ++roundCount;
        _rounds[roundId] = RouletteRound({
            player: owner,
            bet: actualBet,
            betType: betType,
            pick: pick,
            pocket: pocket,
            won: won,
            payout: paid,
            revealedPocket: 0,
            revealed: false,
            timestamp: uint64(block.timestamp)
        });
        latestRoundOf[owner] = roundId;

        emit RouletteSpun(roundId, owner, FHE.toBytes32(pocket));
    }

    function revealSpin(uint256 roundId, bytes calldata cleartext, bytes calldata proof) external {
        RouletteRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        if (round.revealed) revert RoundAlreadyRevealed(roundId);

        _verifySingleReveal(FHE.toBytes32(round.pocket), cleartext, proof);

        uint8 pocketPlain = abi.decode(cleartext, (uint8));
        round.revealedPocket = pocketPlain;
        round.revealed = true;

        emit RouletteRevealed(roundId, pocketPlain);
    }

    function getRound(uint256 roundId) external view returns (RouletteRound memory) {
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
            bytes32 betTypeHandle,
            bytes32 pickHandle,
            bytes32 pocketHandle,
            bytes32 wonHandle,
            bytes32 payoutHandle
        )
    {
        RouletteRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        return (
            FHE.toBytes32(round.bet),
            FHE.toBytes32(round.betType),
            FHE.toBytes32(round.pick),
            FHE.toBytes32(round.pocket),
            FHE.toBytes32(round.won),
            FHE.toBytes32(round.payout)
        );
    }

    function _evaluateMultiplier(euint8 betType, euint8 pick, euint8 pocket) internal returns (euint8) {
        ebool isNonZero = FHE.ne(pocket, 0);
        ebool isRed = FHE.ne(FHE.and(RED_MASK, FHE.shl(FHE.asEuint64(1), pocket)), 0);
        ebool isOdd = FHE.eq(FHE.and(pocket, 1), 1);

        ebool winEvenMoney = FHE.or(
            FHE.or(
                FHE.and(FHE.eq(betType, BET_RED), isRed),
                FHE.and(FHE.eq(betType, BET_BLACK), FHE.and(isNonZero, FHE.not(isRed)))
            ),
            FHE.or(
                FHE.and(FHE.eq(betType, BET_EVEN), FHE.and(isNonZero, FHE.not(isOdd))),
                FHE.and(FHE.eq(betType, BET_ODD), isOdd)
            )
        );

        ebool winDozen = FHE.or(
            FHE.and(FHE.eq(pick, 1), FHE.and(FHE.ge(pocket, 1), FHE.le(pocket, 12))),
            FHE.or(
                FHE.and(FHE.eq(pick, 2), FHE.and(FHE.ge(pocket, 13), FHE.le(pocket, 24))),
                FHE.and(FHE.eq(pick, 3), FHE.ge(pocket, 25))
            )
        );

        euint8 mult = FHE.select(winEvenMoney, FHE.asEuint8(2), FHE.asEuint8(0));
        mult = FHE.select(FHE.and(FHE.eq(betType, BET_DOZEN), winDozen), FHE.asEuint8(3), mult);
        mult = FHE.select(FHE.and(FHE.eq(betType, BET_STRAIGHT), FHE.eq(pocket, pick)), FHE.asEuint8(36), mult);
        return mult;
    }
}
