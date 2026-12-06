// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ICasinoVault} from "./interfaces/ICasinoVault.sol";

/**
 * @title CasinoVault
 * @notice Shared house cCHIP bankroll, single ERC-7984 operator for all 8 games,
 *         and ephemeral session-key registry for popup-free gameplay.
 * @dev Players approve `CasinoVault` once via `cChip.setOperator(address(vault), until)`
 *      and optionally register a burner `sessionKey` via `registerSessionKey`.
 *      Authorized game contracts debit/credit players or escrow/payout PvP pots through
 *      the vault without each game needing its own ERC-7984 operator approval.
 */
contract CasinoVault is ICasinoVault, ZamaEthereumConfig, Ownable {
    struct SessionInfo {
        address owner;
        uint48 expiry;
    }

    IERC7984 public immutable override cChip;

    mapping(address game => bool) private _authorizedGames;
    mapping(address sessionKey => SessionInfo) private _sessions;
    mapping(address owner => address) private _activeSessionKey;

    error InvalidTokenAddress();
    error InvalidGameAddress();
    error InvalidPlayer(address player);
    error InvalidSessionKey(address sessionKey);
    error InvalidSessionExpiry(uint48 expiry);
    error SessionKeyAlreadyAssigned(address sessionKey);
    error UnauthorizedSessionRevoke(address caller, address sessionKey);
    error UnauthorizedGame(address caller);
    error InvalidWithdrawRecipient();
    error InvalidWithdrawAmount();

    modifier onlyGame() {
        if (!_authorizedGames[msg.sender]) revert UnauthorizedGame(msg.sender);
        _;
    }

    constructor(address cChipAddress) Ownable(msg.sender) {
        if (cChipAddress == address(0)) revert InvalidTokenAddress();
        cChip = IERC7984(cChipAddress);
    }

    // -------------------------------------------------------------------------
    // Session Key Registry
    // -------------------------------------------------------------------------

    /// @inheritdoc ICasinoVault
    function registerSessionKey(address sessionKey, uint48 expiry) external override {
        if (sessionKey == address(0) || sessionKey == msg.sender) {
            revert InvalidSessionKey(sessionKey);
        }
        if (expiry <= block.timestamp) {
            revert InvalidSessionExpiry(expiry);
        }

        SessionInfo memory existing = _sessions[sessionKey];
        if (existing.owner != address(0) && existing.owner != msg.sender && block.timestamp <= existing.expiry) {
            revert SessionKeyAlreadyAssigned(sessionKey);
        }

        _sessions[sessionKey] = SessionInfo({owner: msg.sender, expiry: expiry});
        _activeSessionKey[msg.sender] = sessionKey;

        emit SessionKeyRegistered(msg.sender, sessionKey, expiry);
    }

    /// @inheritdoc ICasinoVault
    function revokeSessionKey(address sessionKey) external override {
        SessionInfo memory existing = _sessions[sessionKey];
        if (existing.owner != msg.sender) {
            revert UnauthorizedSessionRevoke(msg.sender, sessionKey);
        }

        delete _sessions[sessionKey];
        if (_activeSessionKey[msg.sender] == sessionKey) {
            delete _activeSessionKey[msg.sender];
        }

        emit SessionKeyRevoked(msg.sender, sessionKey);
    }

    /// @inheritdoc ICasinoVault
    function resolveActor(address caller) external view override returns (address owner, address actor) {
        SessionInfo memory info = _sessions[caller];
        if (info.owner != address(0) && block.timestamp <= info.expiry) {
            return (info.owner, caller);
        }
        return (caller, caller);
    }

    /// @inheritdoc ICasinoVault
    function getSession(address sessionKey) external view override returns (address owner, uint48 expiry) {
        SessionInfo memory info = _sessions[sessionKey];
        return (info.owner, info.expiry);
    }

    /// @inheritdoc ICasinoVault
    function isActiveSessionKey(address owner, address sessionKey) external view override returns (bool) {
        SessionInfo memory info = _sessions[sessionKey];
        return owner != address(0) && info.owner == owner && block.timestamp <= info.expiry;
    }

    /// @inheritdoc ICasinoVault
    function activeSessionKey(address owner) external view override returns (address) {
        address key = _activeSessionKey[owner];
        if (key == address(0)) return address(0);
        SessionInfo memory info = _sessions[key];
        if (info.owner == owner && block.timestamp <= info.expiry) {
            return key;
        }
        return address(0);
    }

    // -------------------------------------------------------------------------
    // Game Authorization
    // -------------------------------------------------------------------------

    /// @inheritdoc ICasinoVault
    function isAuthorizedGame(address game) external view override returns (bool) {
        return _authorizedGames[game];
    }

    /// @inheritdoc ICasinoVault
    function registerGame(address game, bool active) external override onlyOwner {
        if (game == address(0)) revert InvalidGameAddress();
        _authorizedGames[game] = active;
        emit GameRegistered(game, active);
    }

    // -------------------------------------------------------------------------
    // Authorized Game Settlement Hooks (House & PvP Escrow)
    // -------------------------------------------------------------------------

    /// @inheritdoc ICasinoVault
    function debitPlayer(address owner, euint64 amount) external override onlyGame returns (euint64 transferred) {
        if (owner == address(0)) revert InvalidPlayer(owner);
        FHE.allowTransient(amount, address(cChip));
        transferred = cChip.confidentialTransferFrom(owner, address(this), amount);
        FHE.allowTransient(transferred, msg.sender);
        emit PlayerDebited(msg.sender, owner, transferred);
    }

    /// @inheritdoc ICasinoVault
    function creditPlayer(address owner, euint64 amount) external override onlyGame returns (euint64 transferred) {
        if (owner == address(0)) revert InvalidPlayer(owner);
        FHE.allowTransient(amount, address(cChip));
        transferred = cChip.confidentialTransfer(owner, amount);
        FHE.allowTransient(transferred, msg.sender);
        emit PlayerCredited(msg.sender, owner, transferred);
    }

    /// @inheritdoc ICasinoVault
    function escrowFromPlayer(address owner, euint64 amount) external override onlyGame returns (euint64 transferred) {
        if (owner == address(0)) revert InvalidPlayer(owner);
        FHE.allowTransient(amount, address(cChip));
        transferred = cChip.confidentialTransferFrom(owner, address(this), amount);
        FHE.allowTransient(transferred, msg.sender);
        emit EscrowDeposited(msg.sender, owner, transferred);
    }

    /// @inheritdoc ICasinoVault
    function payoutFromEscrow(address recipient, euint64 amount) external override onlyGame returns (euint64 transferred) {
        if (recipient == address(0)) revert InvalidPlayer(recipient);
        FHE.allowTransient(amount, address(cChip));
        transferred = cChip.confidentialTransfer(recipient, amount);
        FHE.allowTransient(transferred, msg.sender);
        emit EscrowPaidOut(msg.sender, recipient, transferred);
    }

    // -------------------------------------------------------------------------
    // Admin Bankroll Management
    // -------------------------------------------------------------------------

    /**
     * @notice Allows the vault owner to withdraw house liquidity back to a treasury address.
     * @param to Recipient address.
     * @param amount Plaintext amount in base units (6 decimals).
     */
    function withdrawHouseLiquidity(address to, uint64 amount) external onlyOwner returns (euint64 transferred) {
        if (to == address(0)) revert InvalidWithdrawRecipient();
        if (amount == 0) revert InvalidWithdrawAmount();

        euint64 encryptedAmount = FHE.asEuint64(amount);
        FHE.allowTransient(encryptedAmount, address(cChip));
        transferred = cChip.confidentialTransfer(to, encryptedAmount);
        emit HouseLiquidityWithdrawn(to, amount);
    }
}
