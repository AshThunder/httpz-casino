// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint8, euint16, euint32, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

/**
 * @title CasinoACL
 * @notice Zero-overhead internal ACL helpers for Maison Cipher game contracts.
 * @dev Because players may interact via an ephemeral session key (`actor`) on behalf of
 *      their primary wallet (`owner`), every private player ciphertext MUST be allowed to
 *      both `owner` and `actor` so that:
 *        - the active browser session key can decrypt cards/hands seamlessly with zero popups, AND
 *        - the primary wallet can always decrypt its own state after a page reload or session expiry.
 *
 *      Recommended pattern for game contracts after computing or storing any private handle `h`:
 *          (address owner, address actor) = vault.resolveActor(msg.sender);
 *          CasinoACL.allowThisAndActors(h, owner, actor);
 *      or, if `FHE.allowThis(h)` was already called:
 *          CasinoACL.allowActorAndOwner(h, owner, actor);
 */
library CasinoACL {
    function allowActorAndOwner(euint64 handle, address owner, address actor) internal {
        FHE.allow(handle, owner);
        if (actor != owner) {
            FHE.allow(handle, actor);
        }
    }

    function allowActorAndOwner(euint32 handle, address owner, address actor) internal {
        FHE.allow(handle, owner);
        if (actor != owner) {
            FHE.allow(handle, actor);
        }
    }

    function allowActorAndOwner(euint16 handle, address owner, address actor) internal {
        FHE.allow(handle, owner);
        if (actor != owner) {
            FHE.allow(handle, actor);
        }
    }

    function allowActorAndOwner(euint8 handle, address owner, address actor) internal {
        FHE.allow(handle, owner);
        if (actor != owner) {
            FHE.allow(handle, actor);
        }
    }

    function allowActorAndOwner(ebool handle, address owner, address actor) internal {
        FHE.allow(handle, owner);
        if (actor != owner) {
            FHE.allow(handle, actor);
        }
    }

    function allowThisAndActors(euint64 handle, address owner, address actor) internal {
        FHE.allowThis(handle);
        allowActorAndOwner(handle, owner, actor);
    }

    function allowThisAndActors(euint32 handle, address owner, address actor) internal {
        FHE.allowThis(handle);
        allowActorAndOwner(handle, owner, actor);
    }

    function allowThisAndActors(euint16 handle, address owner, address actor) internal {
        FHE.allowThis(handle);
        allowActorAndOwner(handle, owner, actor);
    }

    function allowThisAndActors(euint8 handle, address owner, address actor) internal {
        FHE.allowThis(handle);
        allowActorAndOwner(handle, owner, actor);
    }

    function allowThisAndActors(ebool handle, address owner, address actor) internal {
        FHE.allowThis(handle);
        allowActorAndOwner(handle, owner, actor);
    }
}

/**
 * @title ICasinoVault
 * @notice Shared confidential bankroll, single ERC-7984 operator, and ephemeral session-key
 *         registry for all Maison Cipher house and PvP games.
 *
 * @dev Game integration checklist:
 *      1. Resolve caller via `(address owner, address actor) = vault.resolveActor(msg.sender);`.
 *      2. Track all player balances/ownership under `owner`, never `msg.sender` directly.
 *      3. Grant `FHE.allowTransient(amount, address(vault))` before calling `debitPlayer`,
 *         `creditPlayer`, `escrowFromPlayer`, or `payoutFromEscrow`.
 *      4. Always use the returned `transferred` handle (encrypted 0 if insufficient balance)
 *         when accounting for wagers or escrow deposits.
 *      5. Grant ACL to both `owner` and `actor` on every private player handle using
 *         `CasinoACL.allowActorAndOwner` / `CasinoACL.allowThisAndActors`.
 */
interface ICasinoVault {
    event SessionKeyRegistered(address indexed owner, address indexed sessionKey, uint48 expiry);
    event SessionKeyRevoked(address indexed owner, address indexed sessionKey);
    event GameRegistered(address indexed game, bool active);
    event PlayerDebited(address indexed game, address indexed owner, euint64 transferred);
    event PlayerCredited(address indexed game, address indexed owner, euint64 transferred);
    event EscrowDeposited(address indexed game, address indexed owner, euint64 transferred);
    event EscrowPaidOut(address indexed game, address indexed recipient, euint64 transferred);
    event HouseLiquidityWithdrawn(address indexed to, uint64 amount);

    /// @notice Returns the ERC-7984 confidential chip token (`cCHIP`).
    function cChip() external view returns (IERC7984);

    /// @notice Returns true if `game` is authorized to call vault debit/credit/escrow hooks.
    function isAuthorizedGame(address game) external view returns (bool);

    /// @notice Registers an ephemeral `sessionKey` to act on behalf of `msg.sender` until `expiry`.
    function registerSessionKey(address sessionKey, uint48 expiry) external;

    /// @notice Revokes an existing `sessionKey` previously registered by `msg.sender`.
    function revokeSessionKey(address sessionKey) external;

    /**
     * @notice Resolves `caller` to `(owner, actor)`.
     * @dev If `caller` is an active (non-expired) session key for `owner`, returns `(owner, caller)`.
     *      Otherwise returns `(caller, caller)`.
     */
    function resolveActor(address caller) external view returns (address owner, address actor);

    /// @notice Returns the registered `(owner, expiry)` for `sessionKey`.
    function getSession(address sessionKey) external view returns (address owner, uint48 expiry);

    /// @notice Returns true if `sessionKey` is currently active for `owner`.
    function isActiveSessionKey(address owner, address sessionKey) external view returns (bool);

    /// @notice Returns the most recently registered active session key for `owner` (or address(0)).
    function activeSessionKey(address owner) external view returns (address);

    /// @notice Authorizes or revokes a game contract (onlyOwner).
    function registerGame(address game, bool active) external;

    /**
     * @notice Debits an encrypted wager `amount` from `owner` into the house vault bankroll.
     * @dev Callable only by authorized game contracts. The caller must have granted
     *      `FHE.allowTransient(amount, address(vault))` beforehand, and `owner` must have
     *      approved the vault as ERC-7984 operator (`cChip.setOperator(vault, until)`).
     *      Returns `transferred` (with transient ACL granted to `msg.sender`).
     */
    function debitPlayer(address owner, euint64 amount) external returns (euint64 transferred);

    /**
     * @notice Credits an encrypted payout `amount` from the house vault bankroll to `owner`.
     * @dev Callable only by authorized game contracts. The caller must have granted
     *      `FHE.allowTransient(amount, address(vault))` beforehand.
     *      Returns `transferred` (with transient ACL granted to `msg.sender`).
     */
    function creditPlayer(address owner, euint64 amount) external returns (euint64 transferred);

    /**
     * @notice Escrows an encrypted stake `amount` from `owner` into the vault for a PvP game.
     * @dev Callable only by authorized game contracts. The caller must have granted
     *      `FHE.allowTransient(amount, address(vault))` beforehand.
     *      Returns `transferred` (with transient ACL granted to `msg.sender`).
     */
    function escrowFromPlayer(address owner, euint64 amount) external returns (euint64 transferred);

    /**
     * @notice Pays out an encrypted pot/refund `amount` from the vault escrow to `recipient`.
     * @dev Callable only by authorized game contracts. The caller must have granted
     *      `FHE.allowTransient(amount, address(vault))` beforehand.
     *      Returns `transferred` (with transient ACL granted to `msg.sender`).
     */
    function payoutFromEscrow(address recipient, euint64 amount) external returns (euint64 transferred);
}
