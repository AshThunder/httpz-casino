// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint8, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ICasinoVault, CasinoACL} from "./interfaces/ICasinoVault.sol";
import {BaseCasinoGame} from "./BaseCasinoGame.sol";

/// @title HeadsUpHoldem — Confidential Heads-Up Texas Hold'em (2P PvP & Solo-Bot).
contract HeadsUpHoldem is BaseCasinoGame {
    uint8 private constant NONE = 255;
    uint64 public constant ACTION_TIMEOUT = 1 hours;

    enum Street {
        None,
        WaitingForPlayer2,
        PreFlop,
        Flop,
        Turn,
        River,
        Showdown,
        Settled,
        Cancelled
    }

    struct Table {
        address player1;
        bool soloMode;
        Street street;
        address player2;
        euint64 ante;
        euint64 pot;
        euint64 pendingCallAmount;
        bool hasPendingCall;
        uint8 actionsThisStreet;
        address currentTurn;
        euint8[2] p1Hole;
        euint8[2] p2Hole;
        euint8[5] board;
        uint8[5] revealedBoard;
        uint8[2] revealedP1Hole;
        uint8[2] revealedP2Hole;
        address foldedBy;
        uint32 p1Score;
        uint32 p2Score;
        address winner;
        bool isTie;
        uint64 lastActionAt;
    }

    uint256 public nextTableId = 1;
    mapping(uint256 tableId => Table) private _tables;

    event TableCreated(uint256 indexed tableId, address indexed player1, bool soloMode, euint64 ante);
    event TableJoined(uint256 indexed tableId, address indexed player2, euint64 anteMatched);
    event TableCancelled(uint256 indexed tableId, address indexed player1);
    event ActionTaken(uint256 indexed tableId, address indexed player, Street street, string action);
    event StreetAdvanced(uint256 indexed tableId, Street newStreet);
    event ShowdownReady(uint256 indexed tableId, bytes32[9] cardHandles);
    event HoldemFolded(uint256 indexed tableId, address indexed foldedBy, address indexed winner);
    event HoldemSettled(uint256 indexed tableId, address indexed winner, bool isTie, uint32 p1Score, uint32 p2Score);
    event TimeoutClaimed(uint256 indexed tableId, address indexed winner);

    error ZeroVaultAddress();
    error TableNotFound(uint256 tableId);
    error InvalidStreet(uint256 tableId, Street current);
    error CannotJoinOwnTable(uint256 tableId);
    error NotYourTurn(uint256 tableId, address caller, address expected);
    error NotAuthorizedPlayer(uint256 tableId, address caller);
    error RaiseAlreadyPending(uint256 tableId);
    error TimeoutNotReached(uint256 tableId, uint64 availableAt);

    constructor(ICasinoVault _vault) BaseCasinoGame(_vault) {}

    function _revertInvalidVault() internal pure override {
        revert ZeroVaultAddress();
    }

    function createTable(
        externalEuint64 encAnte,
        bytes calldata inputProof,
        bool soloMode
    ) external returns (uint256 tableId) {
        (address owner, address actor) = _resolveActor();

        tableId = nextTableId++;
        Table storage t = _tables[tableId];
        t.player1 = owner;
        t.soloMode = soloMode;

        _dealCards(t.p1Hole, owner, actor, true);

        euint64 transferred;
        if (soloMode) {
            transferred = _debitBet(owner, encAnte, inputProof);
            euint64 initialPot = FHE.add(transferred, transferred);
            CasinoACL.allowThisAndActors(transferred, owner, actor);
            CasinoACL.allowThisAndActors(initialPot, owner, actor);

            _dealCards(t.p2Hole, address(0), address(0), false);
            _dealBoard(t.board);

            t.ante = transferred;
            t.pot = initialPot;
            t.currentTurn = owner;
            t.street = Street.PreFlop;
        } else {
            transferred = _escrowStake(owner, encAnte, inputProof);
            CasinoACL.allowThisAndActors(transferred, owner, actor);

            t.ante = transferred;
            t.pot = transferred;
            t.street = Street.WaitingForPlayer2;
        }
        t.lastActionAt = uint64(block.timestamp);

        emit TableCreated(tableId, owner, soloMode, transferred);
    }

    function cancelTable(uint256 tableId) external {
        Table storage t = _getTableOrRevert(tableId);
        if (t.street != Street.WaitingForPlayer2) revert InvalidStreet(tableId, t.street);

        (address owner, ) = _resolveActor();
        if (owner != t.player1) revert NotAuthorizedPlayer(tableId, owner);

        t.street = Street.Cancelled;
        _payoutEscrow(t.player1, t.ante);

        emit TableCancelled(tableId, t.player1);
    }

    function joinTable(uint256 tableId) external {
        Table storage t = _getTableOrRevert(tableId);
        if (t.street != Street.WaitingForPlayer2) revert InvalidStreet(tableId, t.street);

        (address owner, address actor) = _resolveActor();
        if (owner == t.player1) revert CannotJoinOwnTable(tableId);

        euint64 p2Transferred = _escrowAmount(owner, t.ante);
        euint64 effectiveAnte = FHE.min(t.ante, p2Transferred);
        euint64 p1Refund = FHE.sub(t.ante, effectiveAnte);
        _payoutEscrow(t.player1, p1Refund);

        euint64 totalPot = FHE.add(effectiveAnte, effectiveAnte);
        CasinoACL.allowThisAndActors(effectiveAnte, owner, actor);
        FHE.allow(effectiveAnte, t.player1);
        CasinoACL.allowThisAndActors(totalPot, owner, actor);
        FHE.allow(totalPot, t.player1);
        address p1Session = vault.activeSessionKey(t.player1);
        if (p1Session != address(0)) {
            FHE.allow(effectiveAnte, p1Session);
            FHE.allow(totalPot, p1Session);
        }

        _dealCards(t.p2Hole, owner, actor, true);
        _dealBoard(t.board);

        t.player2 = owner;
        t.ante = effectiveAnte;
        t.pot = totalPot;
        t.currentTurn = t.player1;
        t.street = Street.PreFlop;
        t.lastActionAt = uint64(block.timestamp);

        emit TableJoined(tableId, owner, effectiveAnte);
    }

    function checkOrCall(uint256 tableId) external {
        Table storage t = _getTableOrRevert(tableId);
        _requireActiveBettingStreet(tableId, t.street);

        (address owner, address actor) = _resolveActor();
        if (owner != t.currentTurn) revert NotYourTurn(tableId, owner, t.currentTurn);

        Street currentStreet = t.street;
        if (t.hasPendingCall) {
            if (t.soloMode) {
                euint64 paid = _debitAmount(owner, t.pendingCallAmount);
                euint64 newPot = FHE.add(t.pot, paid);
                CasinoACL.allowThisAndActors(newPot, owner, actor);
                t.pot = newPot;
            } else {
                address raiser = (owner == t.player1) ? t.player2 : t.player1;
                euint64 callPaid = _escrowAmount(owner, t.pendingCallAmount);
                euint64 effectiveRaise = FHE.min(t.pendingCallAmount, callPaid);
                euint64 raiserRefund = FHE.sub(t.pendingCallAmount, effectiveRaise);
                _payoutEscrow(raiser, raiserRefund);

                euint64 newPot = FHE.add(FHE.sub(t.pot, raiserRefund), effectiveRaise);
                CasinoACL.allowThisAndActors(newPot, owner, actor);
                FHE.allow(newPot, raiser);
                address raiserSession = vault.activeSessionKey(raiser);
                if (raiserSession != address(0)) {
                    FHE.allow(newPot, raiserSession);
                }

                t.pot = newPot;
            }

            t.hasPendingCall = false;
            t.lastActionAt = uint64(block.timestamp);

            emit ActionTaken(tableId, owner, currentStreet, "CALL");
            _advanceStreet(tableId, t);
            return;
        }

        t.lastActionAt = uint64(block.timestamp);
        emit ActionTaken(tableId, owner, currentStreet, "CHECK");

        if (t.soloMode || t.actionsThisStreet != 0) {
            _advanceStreet(tableId, t);
        } else {
            t.actionsThisStreet = 1;
            t.currentTurn = (owner == t.player1) ? t.player2 : t.player1;
        }
    }

    function raise(uint256 tableId, externalEuint64 encRaise, bytes calldata inputProof) external {
        Table storage t = _getTableOrRevert(tableId);
        _requireActiveBettingStreet(tableId, t.street);

        (address owner, address actor) = _resolveActor();
        if (owner != t.currentTurn) revert NotYourTurn(tableId, owner, t.currentTurn);
        if (t.hasPendingCall) revert RaiseAlreadyPending(tableId);

        Street currentStreet = t.street;
        if (t.soloMode) {
            euint64 paid = _debitBet(owner, encRaise, inputProof);
            euint64 newPot = FHE.add(t.pot, FHE.add(paid, paid));
            CasinoACL.allowThisAndActors(newPot, owner, actor);
            t.pot = newPot;
            t.lastActionAt = uint64(block.timestamp);

            emit ActionTaken(tableId, owner, currentStreet, "RAISE");
            _advanceStreet(tableId, t);
        } else {
            euint64 paid = _escrowStake(owner, encRaise, inputProof);
            euint64 newPot = FHE.add(t.pot, paid);

            FHE.allowThis(paid);
            CasinoACL.allowThisAndActors(newPot, owner, actor);
            address opponent = (owner == t.player1) ? t.player2 : t.player1;
            FHE.allow(newPot, opponent);
            address oppSession = vault.activeSessionKey(opponent);
            if (oppSession != address(0)) {
                FHE.allow(newPot, oppSession);
            }

            t.pot = newPot;
            t.pendingCallAmount = paid;
            t.hasPendingCall = true;
            t.actionsThisStreet = 1;
            t.currentTurn = opponent;
            t.lastActionAt = uint64(block.timestamp);

            emit ActionTaken(tableId, owner, currentStreet, "RAISE");
        }
    }

    function fold(uint256 tableId) external {
        Table storage t = _getTableOrRevert(tableId);
        _requireActiveBettingStreet(tableId, t.street);

        (address owner, ) = _resolveActor();
        if (owner != t.currentTurn) revert NotYourTurn(tableId, owner, t.currentTurn);

        t.street = Street.Settled;
        t.foldedBy = owner;

        address winner;
        if (!t.soloMode) {
            winner = (owner == t.player1) ? t.player2 : t.player1;
            _payoutEscrow(winner, t.pot);
        }

        t.winner = winner;
        emit HoldemFolded(tableId, owner, winner);
        emit HoldemSettled(tableId, winner, false, 0, 0);
    }

    function claimTimeout(uint256 tableId) external {
        Table storage t = _getTableOrRevert(tableId);
        if (t.soloMode) revert InvalidStreet(tableId, t.street);
        _requireActiveBettingStreet(tableId, t.street);

        (address owner, ) = _resolveActor();
        address nonStalling = (t.currentTurn == t.player1) ? t.player2 : t.player1;
        if (owner != nonStalling) revert NotAuthorizedPlayer(tableId, owner);

        uint64 deadline = t.lastActionAt + ACTION_TIMEOUT;
        if (block.timestamp <= deadline) revert TimeoutNotReached(tableId, deadline);

        t.street = Street.Settled;
        t.hasPendingCall = false;
        t.winner = nonStalling;
        _payoutEscrow(nonStalling, t.pot);

        emit TimeoutClaimed(tableId, nonStalling);
    }

    function settleShowdown(uint256 tableId, bytes calldata cleartext, bytes calldata proof) external {
        Table storage t = _getTableOrRevert(tableId);
        if (t.street != Street.Showdown) revert InvalidStreet(tableId, t.street);

        _verifyPublicReveal(_buildShowdownHandles(t), cleartext, proof);

        (
            uint8 b0,
            uint8 b1,
            uint8 b2,
            uint8 b3,
            uint8 b4,
            uint8 p1c0,
            uint8 p1c1,
            uint8 p2c0,
            uint8 p2c1
        ) = abi.decode(cleartext, (uint8, uint8, uint8, uint8, uint8, uint8, uint8, uint8, uint8));

        uint8[9] memory r = _resolveDistinctCards([b0, b1, b2, b3, b4, p1c0, p1c1, p2c0, p2c1]);

        t.revealedBoard = [r[0], r[1], r[2], r[3], r[4]];
        t.revealedP1Hole = [r[5], r[6]];
        t.revealedP2Hole = [r[7], r[8]];

        uint32 p1Score = evaluate7Cards([r[0], r[1], r[2], r[3], r[4], r[5], r[6]]);
        uint32 p2Score = evaluate7Cards([r[0], r[1], r[2], r[3], r[4], r[7], r[8]]);

        t.p1Score = p1Score;
        t.p2Score = p2Score;
        t.street = Street.Settled;

        if (p1Score > p2Score) {
            t.winner = t.player1;
            if (t.soloMode) _creditWin(t.player1, t.pot);
            else _payoutEscrow(t.player1, t.pot);
        } else if (p2Score > p1Score) {
            if (!t.soloMode) {
                t.winner = t.player2;
                _payoutEscrow(t.player2, t.pot);
            }
        } else {
            t.isTie = true;
            euint64 halfPot = FHE.div(t.pot, 2);
            if (t.soloMode) {
                _creditWin(t.player1, halfPot);
            } else {
                _payoutEscrow(t.player1, halfPot);
                _payoutEscrow(t.player2, FHE.sub(t.pot, halfPot));
            }
        }

        emit HoldemSettled(tableId, t.winner, t.isTie, p1Score, p2Score);
    }

    function evaluate7Cards(uint8[7] memory cards) public pure returns (uint32) {
        uint16[4] memory suitMask;
        uint8[4] memory suitCount;
        uint8[13] memory rankCount;
        uint16 rankMask;

        for (uint256 i = 0; i < 7; i++) {
            uint8 c = cards[i] % 52;
            uint8 r = c % 13;
            uint8 s = c / 13;
            uint16 bit = uint16(1) << r;
            if ((suitMask[s] & bit) == 0) {
                suitMask[s] |= bit;
                suitCount[s] += 1;
            }
            rankMask |= bit;
            rankCount[r] += 1;
        }

        uint8 flushSuit = NONE;
        for (uint8 s = 0; s < 4; s++) {
            if (suitCount[s] >= 5) {
                flushSuit = s;
                uint8 sfTop = _highestStraight(suitMask[s]);
                if (sfTop != 0) return _packScore(8, sfTop, 0, 0, 0, 0);
            }
        }

        uint8 quad = NONE;
        uint8 trip1 = NONE;
        uint8 trip2 = NONE;
        uint8 pair1 = NONE;
        uint8 pair2 = NONE;

        for (uint256 idx = 13; idx > 0; idx--) {
            uint8 r = uint8(idx - 1);
            uint8 cnt = rankCount[r];
            if (cnt == 4) quad = r;
            else if (cnt == 3) {
                if (trip1 == NONE) trip1 = r;
                else if (trip2 == NONE) trip2 = r;
            } else if (cnt == 2) {
                if (pair1 == NONE) pair1 = r;
                else if (pair2 == NONE) pair2 = r;
            }
        }

        if (quad != NONE) {
            uint8[5] memory k = _top5FromMask(rankMask & ~(uint16(1) << quad));
            return _packScore(7, quad, k[0], 0, 0, 0);
        }
        if (trip1 != NONE && (trip2 != NONE || pair1 != NONE)) {
            uint8 fhPair = (trip2 != NONE && (pair1 == NONE || trip2 > pair1)) ? trip2 : pair1;
            return _packScore(6, trip1, fhPair, 0, 0, 0);
        }
        if (flushSuit != NONE) {
            uint8[5] memory fk = _top5FromMask(suitMask[flushSuit]);
            return _packScore(5, fk[0], fk[1], fk[2], fk[3], fk[4]);
        }

        uint8 stTop = _highestStraight(rankMask);
        if (stTop != 0) return _packScore(4, stTop, 0, 0, 0, 0);

        if (trip1 != NONE) {
            uint8[5] memory tk = _top5FromMask(rankMask & ~(uint16(1) << trip1));
            return _packScore(3, trip1, tk[0], tk[1], 0, 0);
        }
        if (pair1 != NONE && pair2 != NONE) {
            uint8[5] memory k = _top5FromMask(rankMask & ~(uint16(1) << pair1) & ~(uint16(1) << pair2));
            return _packScore(2, pair1, pair2, k[0], 0, 0);
        }
        if (pair1 != NONE) {
            uint8[5] memory pk = _top5FromMask(rankMask & ~(uint16(1) << pair1));
            return _packScore(1, pair1, pk[0], pk[1], pk[2], 0);
        }

        uint8[5] memory hc = _top5FromMask(rankMask);
        return _packScore(0, hc[0], hc[1], hc[2], hc[3], hc[4]);
    }

    function getTable(
        uint256 tableId
    )
        external
        view
        returns (
            address player1,
            address player2,
            bool soloMode,
            Street street,
            address currentTurn,
            bool hasPendingCall,
            address foldedBy,
            address winner,
            bool isTie,
            uint32 p1Score,
            uint32 p2Score
        )
    {
        Table storage t = _tables[tableId];
        return (
            t.player1,
            t.player2,
            t.soloMode,
            t.street,
            t.currentTurn,
            t.hasPendingCall,
            t.foldedBy,
            t.winner,
            t.isTie,
            t.p1Score,
            t.p2Score
        );
    }

    function getRevealedCards(
        uint256 tableId
    ) external view returns (uint8[5] memory board, uint8[2] memory p1Hole, uint8[2] memory p2Hole) {
        Table storage t = _tables[tableId];
        return (t.revealedBoard, t.revealedP1Hole, t.revealedP2Hole);
    }

    function getTableHandles(
        uint256 tableId
    )
        external
        view
        returns (
            bytes32 anteHandle,
            bytes32 potHandle,
            bytes32[2] memory p1HoleHandles,
            bytes32[2] memory p2HoleHandles,
            bytes32[5] memory boardHandles
        )
    {
        Table storage t = _tables[tableId];
        anteHandle = FHE.toBytes32(t.ante);
        potHandle = FHE.toBytes32(t.pot);
        p1HoleHandles = [FHE.toBytes32(t.p1Hole[0]), FHE.toBytes32(t.p1Hole[1])];
        p2HoleHandles = [FHE.toBytes32(t.p2Hole[0]), FHE.toBytes32(t.p2Hole[1])];
        for (uint256 i = 0; i < 5; i++) {
            boardHandles[i] = FHE.toBytes32(t.board[i]);
        }
    }

    function getPublicDecryptHandles(uint256 tableId) external view returns (bytes32[] memory handles) {
        return _buildShowdownHandles(_getTableOrRevert(tableId));
    }

    function getLastActionAt(uint256 tableId) external view returns (uint64) {
        return _tables[tableId].lastActionAt;
    }

    function _dealCards(euint8[2] storage hole, address owner, address actor, bool allowPlayer) internal {
        for (uint256 i = 0; i < 2; i++) {
            euint8 card = FHE.asEuint8(FHE.rem(FHE.randEuint16(), 52));
            hole[i] = card;
            if (allowPlayer) CasinoACL.allowThisAndActors(card, owner, actor);
            else FHE.allowThis(card);
        }
    }

    function _dealBoard(euint8[5] storage board) internal {
        for (uint256 i = 0; i < 5; i++) {
            euint8 card = FHE.asEuint8(FHE.rem(FHE.randEuint16(), 52));
            board[i] = card;
            FHE.allowThis(card);
        }
    }

    function _advanceStreet(uint256 tableId, Table storage t) internal {
        t.actionsThisStreet = 0;
        t.hasPendingCall = false;
        t.currentTurn = t.player1;
        t.lastActionAt = uint64(block.timestamp);

        if (t.street == Street.PreFlop) {
            t.street = Street.Flop;
            FHE.makePubliclyDecryptable(t.board[0]);
            FHE.makePubliclyDecryptable(t.board[1]);
            FHE.makePubliclyDecryptable(t.board[2]);
            emit StreetAdvanced(tableId, Street.Flop);
        } else if (t.street == Street.Flop) {
            t.street = Street.Turn;
            FHE.makePubliclyDecryptable(t.board[3]);
            emit StreetAdvanced(tableId, Street.Turn);
        } else if (t.street == Street.Turn) {
            t.street = Street.River;
            FHE.makePubliclyDecryptable(t.board[4]);
            emit StreetAdvanced(tableId, Street.River);
        } else if (t.street == Street.River) {
            t.street = Street.Showdown;
            FHE.makePubliclyDecryptable(t.p1Hole[0]);
            FHE.makePubliclyDecryptable(t.p1Hole[1]);
            FHE.makePubliclyDecryptable(t.p2Hole[0]);
            FHE.makePubliclyDecryptable(t.p2Hole[1]);

            bytes32[9] memory cardHandles = [
                FHE.toBytes32(t.board[0]),
                FHE.toBytes32(t.board[1]),
                FHE.toBytes32(t.board[2]),
                FHE.toBytes32(t.board[3]),
                FHE.toBytes32(t.board[4]),
                FHE.toBytes32(t.p1Hole[0]),
                FHE.toBytes32(t.p1Hole[1]),
                FHE.toBytes32(t.p2Hole[0]),
                FHE.toBytes32(t.p2Hole[1])
            ];
            emit StreetAdvanced(tableId, Street.Showdown);
            emit ShowdownReady(tableId, cardHandles);
        }
    }

    function _buildShowdownHandles(Table storage t) internal view returns (bytes32[] memory handles) {
        handles = new bytes32[](9);
        for (uint256 i = 0; i < 5; i++) {
            handles[i] = FHE.toBytes32(t.board[i]);
        }
        handles[5] = FHE.toBytes32(t.p1Hole[0]);
        handles[6] = FHE.toBytes32(t.p1Hole[1]);
        handles[7] = FHE.toBytes32(t.p2Hole[0]);
        handles[8] = FHE.toBytes32(t.p2Hole[1]);
    }

    function _resolveDistinctCards(uint8[9] memory raw) internal pure returns (uint8[9] memory distinct) {
        uint64 usedMask = 0;
        for (uint256 i = 0; i < 9; i++) {
            uint8 c = raw[i] % 52;
            while ((usedMask & (uint64(1) << c)) != 0) c = (c + 1) % 52;
            usedMask |= (uint64(1) << c);
            distinct[i] = c;
        }
    }

    function _highestStraight(uint16 mask) internal pure returns (uint8) {
        for (uint8 top = 12; top >= 4; top--) {
            uint16 window = uint16(0x1F) << (top - 4);
            if ((mask & window) == window) return top;
        }
        uint16 wheel = (uint16(1) << 12) | uint16(0x0F);
        return (mask & wheel) == wheel ? 3 : 0;
    }

    function _top5FromMask(uint16 mask) internal pure returns (uint8[5] memory out) {
        uint256 found = 0;
        for (uint256 idx = 13; idx > 0 && found < 5; idx--) {
            uint8 r = uint8(idx - 1);
            if ((mask & (uint16(1) << r)) != 0) out[found++] = r;
        }
    }

    function _packScore(
        uint8 category,
        uint8 k0,
        uint8 k1,
        uint8 k2,
        uint8 k3,
        uint8 k4
    ) internal pure returns (uint32) {
        return
            (uint32(category) << 20) |
            (uint32(k0) << 16) |
            (uint32(k1) << 12) |
            (uint32(k2) << 8) |
            (uint32(k3) << 4) |
            uint32(k4);
    }

    function _requireActiveBettingStreet(uint256 tableId, Street s) internal pure {
        if (s != Street.PreFlop && s != Street.Flop && s != Street.Turn && s != Street.River) {
            revert InvalidStreet(tableId, s);
        }
    }

    function _getTableOrRevert(uint256 tableId) internal view returns (Table storage t) {
        t = _tables[tableId];
        if (t.street == Street.None) revert TableNotFound(tableId);
    }
}
