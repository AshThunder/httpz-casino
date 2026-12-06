// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {
    FHE,
    ebool,
    euint16,
    euint64,
    externalEuint16,
    externalEuint64
} from "@fhevm/solidity/lib/FHE.sol";
import {ICasinoVault, CasinoACL} from "./interfaces/ICasinoVault.sol";
import {BaseCasinoGame} from "./BaseCasinoGame.sol";

/// @title SealedCrash — Encrypted Auto-Cashout Crash with piecewise heavy-tail curve.
contract SealedCrash is BaseCasinoGame {
    uint16 public constant MIN_TARGET_BPS = 105; // 1.05x
    uint16 public constant MAX_TARGET_BPS = 2000; // 20.00x
    uint64 public constant BPS_DENOMINATOR = 100;

    struct CrashRound {
        address player;
        euint64 bet;
        euint16 targetBps;
        euint16 crashBps;
        ebool won;
        euint64 payout;
        uint16 revealedCrashBps;
        bool revealed;
        uint64 timestamp;
    }

    uint256 public roundCount;
    mapping(uint256 roundId => CrashRound) private _rounds;
    mapping(address owner => uint256) public latestRoundOf;

    event CrashLaunched(uint256 indexed roundId, address indexed player, bytes32 crashBpsHandle);
    event CrashRevealed(uint256 indexed roundId, uint16 crashBps);

    error RoundNotFound(uint256 roundId);
    error RoundAlreadyRevealed(uint256 roundId);

    constructor(ICasinoVault _vault) BaseCasinoGame(_vault) {}

    function launch(
        externalEuint64 encBet,
        externalEuint16 encTargetBps,
        bytes calldata inputProof
    ) external returns (uint256 roundId) {
        (address owner, address actor) = _resolveActor();

        euint64 actualBet = _debitBet(owner, encBet, inputProof);
        euint16 targetBps = FHE.min(
            FHE.max(FHE.fromExternal(encTargetBps, inputProof), MIN_TARGET_BPS),
            MAX_TARGET_BPS
        );

        euint16 crashBps = _sampleCrashBps();
        ebool won = FHE.ge(crashBps, targetBps);
        euint64 grossPayout = FHE.div(
            FHE.mul(actualBet, FHE.asEuint64(targetBps)),
            BPS_DENOMINATOR
        );
        euint64 paid = _creditWin(owner, FHE.select(won, grossPayout, FHE.asEuint64(0)));

        CasinoACL.allowThisAndActors(actualBet, owner, actor);
        CasinoACL.allowThisAndActors(targetBps, owner, actor);
        CasinoACL.allowThisAndActors(won, owner, actor);
        CasinoACL.allowThisAndActors(paid, owner, actor);
        CasinoACL.allowThisAndActors(crashBps, owner, actor);
        FHE.makePubliclyDecryptable(crashBps);

        roundId = ++roundCount;
        _rounds[roundId] = CrashRound({
            player: owner,
            bet: actualBet,
            targetBps: targetBps,
            crashBps: crashBps,
            won: won,
            payout: paid,
            revealedCrashBps: 0,
            revealed: false,
            timestamp: uint64(block.timestamp)
        });
        latestRoundOf[owner] = roundId;

        emit CrashLaunched(roundId, owner, FHE.toBytes32(crashBps));
    }

    function revealCrash(uint256 roundId, bytes calldata cleartext, bytes calldata proof) external {
        CrashRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        if (round.revealed) revert RoundAlreadyRevealed(roundId);

        _verifySingleReveal(FHE.toBytes32(round.crashBps), cleartext, proof);

        uint16 crashBpsPlain = abi.decode(cleartext, (uint16));
        round.revealedCrashBps = crashBpsPlain;
        round.revealed = true;

        emit CrashRevealed(roundId, crashBpsPlain);
    }

    function getRound(uint256 roundId) external view returns (CrashRound memory) {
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
            bytes32 targetBpsHandle,
            bytes32 crashBpsHandle,
            bytes32 wonHandle,
            bytes32 payoutHandle
        )
    {
        CrashRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        return (
            FHE.toBytes32(round.bet),
            FHE.toBytes32(round.targetBps),
            FHE.toBytes32(round.crashBps),
            FHE.toBytes32(round.won),
            FHE.toBytes32(round.payout)
        );
    }

    function _sampleCrashBps() internal returns (euint16) {
        // Recalibrated 9-tier heavy-tail distribution on r = randEuint16() % 1000:
        // For every tier M_k in {115, 135, 170, 225, 350, 600, 1200, 2000},
        // cutoff c_k = 1000 - floor(97_000 / M_k) ensures EV(t) <= 0.97 < 0.99
        // for ALL targetBps t in [105, 2000] (both ideal and exact uint16 % 1000).
        euint16 r = FHE.rem(FHE.randEuint16(), 1000);
        euint16 crash = FHE.asEuint16(2000);
        crash = FHE.select(FHE.lt(r, 952), FHE.asEuint16(1200), crash);
        crash = FHE.select(FHE.lt(r, 920), FHE.asEuint16(600), crash);
        crash = FHE.select(FHE.lt(r, 839), FHE.asEuint16(350), crash);
        crash = FHE.select(FHE.lt(r, 723), FHE.asEuint16(225), crash);
        crash = FHE.select(FHE.lt(r, 569), FHE.asEuint16(170), crash);
        crash = FHE.select(FHE.lt(r, 430), FHE.asEuint16(135), crash);
        crash = FHE.select(FHE.lt(r, 282), FHE.asEuint16(115), crash);
        crash = FHE.select(FHE.lt(r, 157), FHE.asEuint16(100), crash);
        return crash;
    }
}
