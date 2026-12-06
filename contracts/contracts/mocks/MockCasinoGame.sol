// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, externalEuint64, euint64, euint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ICasinoVault, CasinoACL} from "../interfaces/ICasinoVault.sol";

/**
 * @title MockCasinoGame
 * @notice Minimal test harness simulating an authorized game contract interacting with
 *         CasinoVault (resolveActor, debitPlayer, creditPlayer, escrowFromPlayer,
 *         payoutFromEscrow, and CasinoACL.allowThisAndActors).
 */
contract MockCasinoGame is ZamaEthereumConfig {
    ICasinoVault public immutable vault;

    mapping(address owner => euint64) public lastTransferred;
    mapping(address owner => euint8) public secretCard;

    constructor(address vaultAddress) {
        vault = ICasinoVault(vaultAddress);
    }

    function placeEncryptedWager(externalEuint64 encryptedAmount, bytes calldata inputProof) external {
        (address owner, address actor) = vault.resolveActor(msg.sender);
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);
        FHE.allowTransient(amount, address(vault));
        euint64 transferred = vault.debitPlayer(owner, amount);
        CasinoACL.allowThisAndActors(transferred, owner, actor);
        lastTransferred[owner] = transferred;
    }

    function creditPlainPayout(address owner, uint64 plainAmount) external {
        euint64 amount = FHE.asEuint64(plainAmount);
        FHE.allowTransient(amount, address(vault));
        euint64 transferred = vault.creditPlayer(owner, amount);
        FHE.allowThis(transferred);
        FHE.allow(transferred, owner);
        lastTransferred[owner] = transferred;
    }

    function escrowPlainStake(uint64 plainAmount) external {
        (address owner, address actor) = vault.resolveActor(msg.sender);
        euint64 amount = FHE.asEuint64(plainAmount);
        FHE.allowTransient(amount, address(vault));
        euint64 transferred = vault.escrowFromPlayer(owner, amount);
        CasinoACL.allowThisAndActors(transferred, owner, actor);
        lastTransferred[owner] = transferred;
    }

    function releaseEscrowPlain(address recipient, uint64 plainAmount) external {
        euint64 amount = FHE.asEuint64(plainAmount);
        FHE.allowTransient(amount, address(vault));
        euint64 transferred = vault.payoutFromEscrow(recipient, amount);
        FHE.allowThis(transferred);
        FHE.allow(transferred, recipient);
        lastTransferred[recipient] = transferred;
    }

    function dealSecretCard(uint8 cardValue) external {
        (address owner, address actor) = vault.resolveActor(msg.sender);
        euint8 card = FHE.asEuint8(cardValue);
        CasinoACL.allowThisAndActors(card, owner, actor);
        secretCard[owner] = card;
    }
}
