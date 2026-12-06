// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ICasinoVault, CasinoACL} from "./interfaces/ICasinoVault.sol";
import {BaseCasinoGame} from "./BaseCasinoGame.sol";

/// @title LiarsDice — Confidential 5-dice-per-cup Liar's Dice (2P PvP & Solo-Bot).
contract LiarsDice is BaseCasinoGame {
    uint8 public constant DICE_PER_CUP = 5;
    uint8 public constant TOTAL_DICE = 10;
    uint64 public constant ACTION_TIMEOUT = 1 hours;

    enum MatchState {
        None,
        WaitingForPlayer2,
        Active,
        ReadyToSettle,
        Settled,
        Cancelled
    }

    struct Match {
        address player1;
        bool soloMode;
        MatchState state;
        address player2;
        euint64 stake;
        euint64 pot;
        euint8[5] p1Dice;
        euint8[5] p2Dice;
        address currentTurn;
        address lastBidder;
        address challenger;
        uint8 lastBidQty;
        uint8 lastBidFace;
        uint8 bidCount;
        euint8 totalMatching;
        ebool bidWasValid;
        uint8[5] revealedP1Dice;
        uint8[5] revealedP2Dice;
        uint8 revealedMatching;
        bool revealedBidValid;
        address winner;
        uint64 lastActionAt;
    }

    uint256 public nextMatchId = 1;
    mapping(uint256 matchId => Match) private _matches;

    event MatchCreated(uint256 indexed matchId, address indexed player1, bool soloMode, euint64 stake);
    event MatchJoined(uint256 indexed matchId, address indexed player2, euint64 stakeMatched);
    event MatchCancelled(uint256 indexed matchId, address indexed player1);
    event BidPlaced(uint256 indexed matchId, address indexed bidder, uint8 quantity, uint8 face);
    event LiarCalled(
        uint256 indexed matchId,
        address indexed challenger,
        uint8 challengedQty,
        uint8 challengedFace,
        euint8 totalMatchingHandle,
        ebool bidWasValidHandle
    );
    event LiarsDiceSettled(
        uint256 indexed matchId,
        uint8[5] p1Dice,
        uint8[5] p2Dice,
        uint8 totalMatching,
        bool bidWasValid,
        address indexed winner
    );
    event TimeoutClaimed(uint256 indexed matchId, address indexed winner);

    error ZeroVaultAddress();
    error MatchNotFound(uint256 matchId);
    error InvalidMatchState(uint256 matchId, MatchState current, MatchState expected);
    error CannotJoinOwnMatch(uint256 matchId);
    error NotYourTurn(uint256 matchId, address caller, address expected);
    error NotAuthorizedPlayer(uint256 matchId, address caller);
    error InvalidBid(uint8 quantity, uint8 face);
    error BidNotHigher(uint8 quantity, uint8 face, uint8 prevQty, uint8 prevFace);
    error NoBidToChallenge(uint256 matchId);
    error TimeoutNotReached(uint256 matchId, uint64 availableAt);

    constructor(ICasinoVault _vault) BaseCasinoGame(_vault) {}

    function _revertInvalidVault() internal pure override {
        revert ZeroVaultAddress();
    }

    function createMatch(
        externalEuint64 encStake,
        bytes calldata inputProof,
        bool soloMode
    ) external returns (uint256 matchId) {
        (address owner, address actor) = _resolveActor();

        matchId = nextMatchId++;
        Match storage m = _matches[matchId];
        m.player1 = owner;
        m.soloMode = soloMode;

        _rollCup(m.p1Dice, owner, actor, true);

        euint64 transferred;
        if (soloMode) {
            transferred = _debitBet(owner, encStake, inputProof);
            euint64 payout = FHE.add(transferred, transferred);
            CasinoACL.allowThisAndActors(transferred, owner, actor);
            CasinoACL.allowThisAndActors(payout, owner, actor);

            _rollCup(m.p2Dice, address(0), address(0), false);

            m.stake = transferred;
            m.pot = payout;
            m.currentTurn = owner;
            m.state = MatchState.Active;
        } else {
            transferred = _escrowStake(owner, encStake, inputProof);
            CasinoACL.allowThisAndActors(transferred, owner, actor);

            m.stake = transferred;
            m.pot = transferred;
            m.state = MatchState.WaitingForPlayer2;
        }
        m.lastActionAt = uint64(block.timestamp);

        emit MatchCreated(matchId, owner, soloMode, transferred);
    }

    function cancelMatch(uint256 matchId) external {
        Match storage m = _getMatchOrRevert(matchId);
        if (m.state != MatchState.WaitingForPlayer2) {
            revert InvalidMatchState(matchId, m.state, MatchState.WaitingForPlayer2);
        }

        (address owner, ) = _resolveActor();
        if (owner != m.player1) revert NotAuthorizedPlayer(matchId, owner);

        m.state = MatchState.Cancelled;
        _payoutEscrow(m.player1, m.stake);

        emit MatchCancelled(matchId, m.player1);
    }

    function joinMatch(uint256 matchId) external {
        Match storage m = _getMatchOrRevert(matchId);
        if (m.state != MatchState.WaitingForPlayer2) {
            revert InvalidMatchState(matchId, m.state, MatchState.WaitingForPlayer2);
        }

        (address owner, address actor) = _resolveActor();
        if (owner == m.player1) revert CannotJoinOwnMatch(matchId);

        euint64 p2Transferred = _escrowAmount(owner, m.stake);
        euint64 effectiveStake = FHE.min(m.stake, p2Transferred);
        euint64 p1Refund = FHE.sub(m.stake, effectiveStake);
        _payoutEscrow(m.player1, p1Refund);

        euint64 totalPot = FHE.add(effectiveStake, effectiveStake);
        CasinoACL.allowThisAndActors(effectiveStake, owner, actor);
        FHE.allow(effectiveStake, m.player1);
        CasinoACL.allowThisAndActors(totalPot, owner, actor);
        FHE.allow(totalPot, m.player1);
        address p1Session = vault.activeSessionKey(m.player1);
        if (p1Session != address(0)) {
            FHE.allow(effectiveStake, p1Session);
            FHE.allow(totalPot, p1Session);
        }

        _rollCup(m.p2Dice, owner, actor, true);

        m.player2 = owner;
        m.stake = effectiveStake;
        m.pot = totalPot;
        m.currentTurn = m.player1;
        m.state = MatchState.Active;
        m.lastActionAt = uint64(block.timestamp);

        emit MatchJoined(matchId, owner, effectiveStake);
    }

    function placeBid(uint256 matchId, uint8 quantity, uint8 face) external {
        Match storage m = _getMatchOrRevert(matchId);
        if (m.state != MatchState.Active) revert InvalidMatchState(matchId, m.state, MatchState.Active);

        (address owner, ) = _resolveActor();
        if (owner != m.currentTurn) revert NotYourTurn(matchId, owner, m.currentTurn);

        if (quantity < 1 || quantity > TOTAL_DICE || face < 1 || face > 6) revert InvalidBid(quantity, face);
        if (m.lastBidQty > 0) {
            if (quantity < m.lastBidQty || (quantity == m.lastBidQty && face <= m.lastBidFace)) {
                revert BidNotHigher(quantity, face, m.lastBidQty, m.lastBidFace);
            }
        }

        m.lastBidQty = quantity;
        m.lastBidFace = face;
        m.lastBidder = owner;
        m.bidCount += 1;
        m.lastActionAt = uint64(block.timestamp);

        emit BidPlaced(matchId, owner, quantity, face);

        if (m.soloMode) {
            _botRespond(matchId, m);
        } else {
            m.currentTurn = (owner == m.player1) ? m.player2 : m.player1;
        }
    }

    function callLiar(uint256 matchId) external {
        Match storage m = _getMatchOrRevert(matchId);
        if (m.state != MatchState.Active) revert InvalidMatchState(matchId, m.state, MatchState.Active);

        (address owner, ) = _resolveActor();
        if (owner != m.currentTurn) revert NotYourTurn(matchId, owner, m.currentTurn);
        if (m.lastBidQty == 0) revert NoBidToChallenge(matchId);

        _executeLiarCheck(matchId, m, owner);
    }

    function claimTimeout(uint256 matchId) external {
        Match storage m = _getMatchOrRevert(matchId);
        if (m.soloMode || m.state != MatchState.Active) {
            revert InvalidMatchState(matchId, m.state, MatchState.Active);
        }

        (address owner, ) = _resolveActor();
        address nonStalling = (m.currentTurn == m.player1) ? m.player2 : m.player1;
        if (owner != nonStalling) revert NotAuthorizedPlayer(matchId, owner);

        uint64 deadline = m.lastActionAt + ACTION_TIMEOUT;
        if (block.timestamp <= deadline) revert TimeoutNotReached(matchId, deadline);

        m.state = MatchState.Settled;
        m.winner = nonStalling;
        _payoutEscrow(nonStalling, m.pot);

        emit TimeoutClaimed(matchId, nonStalling);
    }

    function settleMatch(uint256 matchId, bytes calldata cleartext, bytes calldata proof) external {
        Match storage m = _getMatchOrRevert(matchId);
        if (m.state != MatchState.ReadyToSettle) {
            revert InvalidMatchState(matchId, m.state, MatchState.ReadyToSettle);
        }

        _verifyPublicReveal(_buildDecryptHandles(m), cleartext, proof);

        (
            uint8 p1d0,
            uint8 p1d1,
            uint8 p1d2,
            uint8 p1d3,
            uint8 p1d4,
            uint8 p2d0,
            uint8 p2d1,
            uint8 p2d2,
            uint8 p2d3,
            uint8 p2d4,
            uint8 totalMatching,
            bool bidWasValid
        ) = abi.decode(
                cleartext,
                (uint8, uint8, uint8, uint8, uint8, uint8, uint8, uint8, uint8, uint8, uint8, bool)
            );

        m.revealedP1Dice = [p1d0, p1d1, p1d2, p1d3, p1d4];
        m.revealedP2Dice = [p2d0, p2d1, p2d2, p2d3, p2d4];
        m.revealedMatching = totalMatching;
        m.revealedBidValid = bidWasValid;
        m.state = MatchState.Settled;

        address winner = bidWasValid ? m.lastBidder : m.challenger;
        m.winner = winner;

        if (m.soloMode) {
            if (winner == m.player1) _creditWin(m.player1, m.pot);
        } else {
            _payoutEscrow(winner, m.pot);
        }

        emit LiarsDiceSettled(matchId, m.revealedP1Dice, m.revealedP2Dice, totalMatching, bidWasValid, winner);
    }

    function getMatch(
        uint256 matchId
    )
        external
        view
        returns (
            address player1,
            address player2,
            bool soloMode,
            MatchState state,
            address currentTurn,
            address lastBidder,
            address challenger,
            uint8 lastBidQty,
            uint8 lastBidFace,
            address winner
        )
    {
        Match storage m = _matches[matchId];
        return (
            m.player1,
            m.player2,
            m.soloMode,
            m.state,
            m.currentTurn,
            m.lastBidder,
            m.challenger,
            m.lastBidQty,
            m.lastBidFace,
            m.winner
        );
    }

    function getRevealedResult(
        uint256 matchId
    )
        external
        view
        returns (uint8[5] memory p1Dice, uint8[5] memory p2Dice, uint8 totalMatching, bool bidWasValid)
    {
        Match storage m = _matches[matchId];
        return (m.revealedP1Dice, m.revealedP2Dice, m.revealedMatching, m.revealedBidValid);
    }

    function getMatchHandles(
        uint256 matchId
    )
        external
        view
        returns (
            bytes32 stakeHandle,
            bytes32 potHandle,
            bytes32[5] memory p1DiceHandles,
            bytes32[5] memory p2DiceHandles,
            bytes32 totalMatchingHandle,
            bytes32 bidWasValidHandle
        )
    {
        Match storage m = _matches[matchId];
        stakeHandle = FHE.toBytes32(m.stake);
        potHandle = FHE.toBytes32(m.pot);
        for (uint256 i = 0; i < DICE_PER_CUP; i++) {
            p1DiceHandles[i] = FHE.toBytes32(m.p1Dice[i]);
            p2DiceHandles[i] = FHE.toBytes32(m.p2Dice[i]);
        }
        totalMatchingHandle = FHE.toBytes32(m.totalMatching);
        bidWasValidHandle = FHE.toBytes32(m.bidWasValid);
    }

    function getPublicDecryptHandles(uint256 matchId) external view returns (bytes32[] memory handles) {
        return _buildDecryptHandles(_getMatchOrRevert(matchId));
    }

    function getLastActionAt(uint256 matchId) external view returns (uint64) {
        return _matches[matchId].lastActionAt;
    }

    function _rollCup(euint8[5] storage cup, address owner, address actor, bool allowPlayer) internal {
        for (uint256 i = 0; i < DICE_PER_CUP; i++) {
            euint8 die = FHE.add(FHE.asEuint8(FHE.rem(FHE.randEuint16(), 6)), uint8(1));
            cup[i] = die;
            if (allowPlayer) CasinoACL.allowThisAndActors(die, owner, actor);
            else FHE.allowThis(die);
        }
    }

    function _botRespond(uint256 matchId, Match storage m) internal {
        if (m.lastBidQty >= 4 || (m.lastBidQty == 3 && m.lastBidFace == 6)) {
            _executeLiarCheck(matchId, m, address(0));
            return;
        }

        uint256 rng = uint256(keccak256(abi.encodePacked(block.prevrandao, matchId, m.bidCount)));
        uint8 botQty;
        uint8 botFace;
        if (m.lastBidQty == 3) {
            if ((rng & 1) == 0) {
                _executeLiarCheck(matchId, m, address(0));
                return;
            }
            botQty = 3;
            botFace = m.lastBidFace + 1;
        } else if (m.lastBidFace < 6 && (rng & 1) == 0) {
            botQty = m.lastBidQty;
            botFace = m.lastBidFace + 1;
        } else {
            botQty = m.lastBidQty + 1;
            botFace = uint8((rng % 6) + 1);
        }

        m.lastBidQty = botQty;
        m.lastBidFace = botFace;
        m.lastBidder = address(0);
        m.bidCount += 1;
        m.currentTurn = m.player1;
        m.lastActionAt = uint64(block.timestamp);

        emit BidPlaced(matchId, address(0), botQty, botFace);
    }

    function _executeLiarCheck(uint256 matchId, Match storage m, address challenger) internal {
        uint8 targetFace = m.lastBidFace;
        euint8 count = FHE.asEuint8(0);

        for (uint256 i = 0; i < DICE_PER_CUP; i++) {
            count = FHE.add(count, FHE.asEuint8(FHE.eq(m.p1Dice[i], targetFace)));
            count = FHE.add(count, FHE.asEuint8(FHE.eq(m.p2Dice[i], targetFace)));
            FHE.makePubliclyDecryptable(m.p1Dice[i]);
            FHE.makePubliclyDecryptable(m.p2Dice[i]);
        }

        ebool valid = FHE.ge(count, m.lastBidQty);
        FHE.allowThis(count);
        FHE.allowThis(valid);
        FHE.makePubliclyDecryptable(count);
        FHE.makePubliclyDecryptable(valid);

        m.totalMatching = count;
        m.bidWasValid = valid;
        m.challenger = challenger;
        m.state = MatchState.ReadyToSettle;
        m.lastActionAt = uint64(block.timestamp);

        emit LiarCalled(matchId, challenger, m.lastBidQty, targetFace, count, valid);
    }

    function _buildDecryptHandles(Match storage m) internal view returns (bytes32[] memory handles) {
        handles = new bytes32[](12);
        for (uint256 i = 0; i < DICE_PER_CUP; i++) {
            handles[i] = FHE.toBytes32(m.p1Dice[i]);
            handles[DICE_PER_CUP + i] = FHE.toBytes32(m.p2Dice[i]);
        }
        handles[10] = FHE.toBytes32(m.totalMatching);
        handles[11] = FHE.toBytes32(m.bidWasValid);
    }

    function _getMatchOrRevert(uint256 matchId) internal view returns (Match storage m) {
        m = _matches[matchId];
        if (m.state == MatchState.None) revert MatchNotFound(matchId);
    }
}
