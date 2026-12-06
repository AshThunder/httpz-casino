// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {
    FHE,
    ebool,
    euint64,
    externalEbool,
    externalEuint64
} from "@fhevm/solidity/lib/FHE.sol";
import {ICasinoVault, CasinoACL} from "./interfaces/ICasinoVault.sol";
import {BaseCasinoGame} from "./BaseCasinoGame.sol";

/// @title ConfidentialCoinflip — Encrypted 50/50 Coin Flip with 1.96x payout (2% house edge, EV = 0.98).
contract ConfidentialCoinflip is BaseCasinoGame {
    uint64 public constant PAYOUT_NUMERATOR = 196;
    uint64 public constant PAYOUT_DENOMINATOR = 100;

    struct CoinflipRound {
        address player;
        euint64 bet;
        ebool pickHeads;
        ebool isHeads;
        ebool won;
        euint64 payout;
        bool revealedIsHeads;
        bool revealed;
        uint64 timestamp;
    }

    uint256 public roundCount;
    mapping(uint256 roundId => CoinflipRound) private _rounds;
    mapping(address owner => uint256) public latestRoundOf;

    event CoinflipRolled(uint256 indexed roundId, address indexed player, bytes32 isHeadsHandle);
    event CoinflipRevealed(uint256 indexed roundId, bool isHeads);

    error RoundNotFound(uint256 roundId);
    error RoundAlreadyRevealed(uint256 roundId);

    constructor(ICasinoVault _vault) BaseCasinoGame(_vault) {}

    /// @notice Places an encrypted bet on Heads (`true`) or Tails (`false`) and settles homomorphically.
    /// @dev Mathematical EV = 0.5 * (196 / 100) = 0.98 (strictly <= 0.98, 2.00% house edge).
    function flip(
        externalEuint64 encBet,
        externalEbool encPickHeads,
        bytes calldata inputProof
    ) external returns (uint256 roundId) {
        (address owner, address actor) = _resolveActor();

        euint64 actualBet = _debitBet(owner, encBet, inputProof);
        ebool pickHeads = FHE.fromExternal(encPickHeads, inputProof);

        ebool isHeads = FHE.randEbool();
        ebool won = FHE.eq(isHeads, pickHeads);

        euint64 grossPayout = FHE.div(FHE.mul(actualBet, PAYOUT_NUMERATOR), PAYOUT_DENOMINATOR);
        euint64 paid = _creditWin(owner, FHE.select(won, grossPayout, FHE.asEuint64(0)));

        CasinoACL.allowThisAndActors(actualBet, owner, actor);
        CasinoACL.allowThisAndActors(pickHeads, owner, actor);
        CasinoACL.allowThisAndActors(isHeads, owner, actor);
        CasinoACL.allowThisAndActors(won, owner, actor);
        CasinoACL.allowThisAndActors(paid, owner, actor);
        FHE.makePubliclyDecryptable(isHeads);

        roundId = ++roundCount;
        _rounds[roundId] = CoinflipRound({
            player: owner,
            bet: actualBet,
            pickHeads: pickHeads,
            isHeads: isHeads,
            won: won,
            payout: paid,
            revealedIsHeads: false,
            revealed: false,
            timestamp: uint64(block.timestamp)
        });
        latestRoundOf[owner] = roundId;

        emit CoinflipRolled(roundId, owner, FHE.toBytes32(isHeads));
    }

    function revealFlip(uint256 roundId, bytes calldata cleartext, bytes calldata proof) external {
        CoinflipRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        if (round.revealed) revert RoundAlreadyRevealed(roundId);

        _verifySingleReveal(FHE.toBytes32(round.isHeads), cleartext, proof);

        bool isHeadsPlain = abi.decode(cleartext, (bool));
        round.revealedIsHeads = isHeadsPlain;
        round.revealed = true;

        emit CoinflipRevealed(roundId, isHeadsPlain);
    }

    function getRound(uint256 roundId) external view returns (CoinflipRound memory) {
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
            bytes32 pickHeadsHandle,
            bytes32 isHeadsHandle,
            bytes32 wonHandle,
            bytes32 payoutHandle
        )
    {
        CoinflipRound storage round = _rounds[roundId];
        if (round.player == address(0)) revert RoundNotFound(roundId);
        return (
            FHE.toBytes32(round.bet),
            FHE.toBytes32(round.pickHeads),
            FHE.toBytes32(round.isHeads),
            FHE.toBytes32(round.won),
            FHE.toBytes32(round.payout)
        );
    }
}
