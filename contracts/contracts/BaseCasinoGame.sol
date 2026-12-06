// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ICasinoVault} from "./interfaces/ICasinoVault.sol";

/**
 * @title BaseCasinoGame
 * @notice Shared vault wiring, session-key resolution, encrypted debit/credit/escrow
 *         helpers, and KMS public-decryption verification for all Maison Cipher games.
 */
abstract contract BaseCasinoGame is ZamaEthereumConfig {
    /// @notice Default per-round homomorphic bet cap (10,000 cCHIP, 6 decimals)
    ///         preventing unchecked euint64 multiplication/addition wraparound.
    uint64 public constant DEFAULT_MAX_BET = 10_000 * 10 ** 6;

    ICasinoVault public immutable vault;

    error InvalidVault();

    constructor(ICasinoVault _vault) {
        if (address(_vault) == address(0)) _revertInvalidVault();
        vault = _vault;
    }

    function maxBet() external pure returns (uint64) {
        return _maxBet();
    }

    function _maxBet() internal pure virtual returns (uint64) {
        return DEFAULT_MAX_BET;
    }

    function _revertInvalidVault() internal pure virtual {
        revert InvalidVault();
    }

    function _resolveActor() internal view returns (address owner, address actor) {
        return vault.resolveActor(msg.sender);
    }

    function _debitBet(
        address owner,
        externalEuint64 encBet,
        bytes calldata inputProof
    ) internal returns (euint64) {
        return _debitAmount(owner, FHE.fromExternal(encBet, inputProof));
    }

    function _debitAmount(address owner, euint64 amount) internal returns (euint64) {
        euint64 capped = FHE.min(amount, FHE.asEuint64(_maxBet()));
        FHE.allowTransient(capped, address(vault));
        return vault.debitPlayer(owner, capped);
    }

    function _creditWin(address owner, euint64 payout) internal returns (euint64) {
        FHE.allowTransient(payout, address(vault));
        return vault.creditPlayer(owner, payout);
    }

    function _escrowStake(
        address owner,
        externalEuint64 encStake,
        bytes calldata inputProof
    ) internal returns (euint64) {
        return _escrowAmount(owner, FHE.fromExternal(encStake, inputProof));
    }

    function _escrowAmount(address owner, euint64 amount) internal returns (euint64) {
        euint64 capped = FHE.min(amount, FHE.asEuint64(_maxBet()));
        FHE.allowTransient(capped, address(vault));
        return vault.escrowFromPlayer(owner, capped);
    }

    function _payoutEscrow(address recipient, euint64 amount) internal returns (euint64) {
        FHE.allowTransient(amount, address(vault));
        return vault.payoutFromEscrow(recipient, amount);
    }

    function _verifyPublicReveal(
        bytes32[] memory handles,
        bytes calldata cleartexts,
        bytes calldata proof
    ) internal {
        FHE.checkSignatures(handles, cleartexts, proof);
    }

    function _verifySingleReveal(
        bytes32 handle,
        bytes calldata cleartext,
        bytes calldata proof
    ) internal {
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = handle;
        FHE.checkSignatures(handles, cleartext, proof);
    }
}
