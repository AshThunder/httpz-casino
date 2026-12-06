// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title ConfidentialChip (cCHIP)
 * @notice ERC-7984 confidential casino chip token for Maison Cipher on Zama FHEVM.
 * @dev Uses 6 decimals (inherited from ERC7984). Includes a 1-click public testnet faucet
 *      (`claimFaucet`) minting 1,000 cCHIP per call so judges and players can top up freely,
 *      plus an owner-only `mintHouseLiquidity` hook to seed the CasinoVault bankroll.
 */
contract ConfidentialChip is ERC7984, ZamaEthereumConfig, Ownable {
    /// @notice Amount minted per faucet claim: 1,000 cCHIP (6 decimals).
    uint64 public constant FAUCET_AMOUNT = 1_000 * 10 ** 6;

    event FaucetClaimed(address indexed recipient, euint64 transferred);
    event HouseLiquidityMinted(address indexed vault, uint64 amount);

    error InvalidMintRecipient();
    error InvalidMintAmount();

    constructor() ERC7984("Confidential Chip", "cCHIP", "") Ownable(msg.sender) {}

    /**
     * @notice Public testnet faucet: mints 1,000 cCHIP (encrypted `euint64`) to `msg.sender`.
     * @dev Unlimited on testnet so judges can test all 8 games without waiting on cooldowns.
     *      `ERC7984._mint` automatically grants `FHE.allowThis` and `FHE.allow(..., msg.sender)`
     *      on the updated balance and transferred handle.
     */
    function claimFaucet() external returns (euint64 transferred) {
        euint64 amount = FHE.asEuint64(FAUCET_AMOUNT);
        transferred = _mint(msg.sender, amount);
        emit FaucetClaimed(msg.sender, transferred);
    }

    /**
     * @notice Owner-only mint to seed house bankroll liquidity into the CasinoVault.
     * @param vault Recipient vault address.
     * @param amount Plaintext amount in base units (6 decimals) to mint as `euint64`.
     */
    function mintHouseLiquidity(address vault, uint64 amount) external onlyOwner returns (euint64 transferred) {
        if (vault == address(0)) revert InvalidMintRecipient();
        if (amount == 0) revert InvalidMintAmount();

        euint64 encryptedAmount = FHE.asEuint64(amount);
        transferred = _mint(vault, encryptedAmount);
        emit HouseLiquidityMinted(vault, amount);
    }
}
