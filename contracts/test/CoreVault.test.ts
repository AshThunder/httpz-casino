import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { FhevmType } from "@fhevm/mock-utils";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type { ConfidentialChip, CasinoVault, MockCasinoGame } from "../typechain-types";

describe("CoreVault (ConfidentialChip + CasinoVault)", function () {
  const FAUCET_AMOUNT = 1_000n * 10n ** 6n; // 1,000 cCHIP (6 decimals)
  const HOUSE_LIQUIDITY = 1_000_000n * 10n ** 6n; // 1,000,000 cCHIP

  let owner: HardhatEthersSigner;
  let player: HardhatEthersSigner;
  let player2: HardhatEthersSigner;
  let sessionKey: HardhatEthersSigner;
  let attacker: HardhatEthersSigner;

  let cChip: ConfidentialChip;
  let vault: CasinoVault;
  let mockGame: MockCasinoGame;

  let cChipAddr: string;
  let vaultAddr: string;
  let mockGameAddr: string;

  async function decryptBalance(holder: HardhatEthersSigner): Promise<bigint> {
    const handle = await cChip.confidentialBalanceOf(holder.address);
    if (handle === ethers.ZeroHash) return 0n;
    return fhevm.userDecryptEuint(FhevmType.euint64, handle, cChipAddr, holder);
  }

  beforeEach(async function () {
    [owner, player, player2, sessionKey, attacker] = await ethers.getSigners();

    const ChipFactory = await ethers.getContractFactory("ConfidentialChip");
    cChip = (await ChipFactory.connect(owner).deploy()) as unknown as ConfidentialChip;
    await cChip.waitForDeployment();
    cChipAddr = await cChip.getAddress();

    const VaultFactory = await ethers.getContractFactory("CasinoVault");
    vault = (await VaultFactory.connect(owner).deploy(cChipAddr)) as unknown as CasinoVault;
    await vault.waitForDeployment();
    vaultAddr = await vault.getAddress();

    const MockGameFactory = await ethers.getContractFactory("MockCasinoGame");
    mockGame = (await MockGameFactory.connect(owner).deploy(vaultAddr)) as unknown as MockCasinoGame;
    await mockGame.waitForDeployment();
    mockGameAddr = await mockGame.getAddress();
  });

  describe("ConfidentialChip (cCHIP)", function () {
    it("exposes ERC-7984 metadata with 6 decimals", async function () {
      expect(await cChip.name()).to.equal("Confidential Chip");
      expect(await cChip.symbol()).to.equal("cCHIP");
      expect(await cChip.decimals()).to.equal(6);
      expect(await cChip.FAUCET_AMOUNT()).to.equal(FAUCET_AMOUNT);
    });

    it("mints 1,000 cCHIP via claimFaucet and accumulates across claims", async function () {
      await expect(cChip.connect(player).claimFaucet()).to.emit(cChip, "FaucetClaimed");
      expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT);

      await cChip.connect(player).claimFaucet();
      expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT * 2n);
    });

    it("allows owner to mint house liquidity and blocks non-owners or invalid inputs", async function () {
      await expect(cChip.connect(attacker).mintHouseLiquidity(vaultAddr, HOUSE_LIQUIDITY))
        .to.be.revertedWithCustomError(cChip, "OwnableUnauthorizedAccount")
        .withArgs(attacker.address);

      await expect(cChip.connect(owner).mintHouseLiquidity(ethers.ZeroAddress, HOUSE_LIQUIDITY))
        .to.be.revertedWithCustomError(cChip, "InvalidMintRecipient");

      await expect(cChip.connect(owner).mintHouseLiquidity(vaultAddr, 0))
        .to.be.revertedWithCustomError(cChip, "InvalidMintAmount");

      await expect(cChip.connect(owner).mintHouseLiquidity(vaultAddr, HOUSE_LIQUIDITY))
        .to.emit(cChip, "HouseLiquidityMinted")
        .withArgs(vaultAddr, HOUSE_LIQUIDITY);

      const vaultBalanceHandle = await cChip.confidentialBalanceOf(vaultAddr);
      expect(vaultBalanceHandle).to.not.equal(ethers.ZeroHash);
    });
  });

  describe("ERC-7984 Operator Approval", function () {
    it("sets and expires CasinoVault as player's single operator", async function () {
      expect(await cChip.isOperator(player.address, vaultAddr)).to.equal(false);

      const now = await time.latest();
      const expiry = now + 3600;
      await expect(cChip.connect(player).setOperator(vaultAddr, expiry))
        .to.emit(cChip, "OperatorSet")
        .withArgs(player.address, vaultAddr, expiry);

      expect(await cChip.isOperator(player.address, vaultAddr)).to.equal(true);

      await time.increaseTo(expiry + 1);
      expect(await cChip.isOperator(player.address, vaultAddr)).to.equal(false);
    });
  });

  describe("Session Key Registry", function () {
    it("registers, resolves, revokes, and expires session keys", async function () {
      const now = await time.latest();
      const expiry = now + 3600;

      // Before registration, resolveActor returns (caller, caller)
      expect(await vault.resolveActor(sessionKey.address)).to.deep.equal([
        sessionKey.address,
        sessionKey.address,
      ]);

      // Register session key
      await expect(vault.connect(player).registerSessionKey(sessionKey.address, expiry))
        .to.emit(vault, "SessionKeyRegistered")
        .withArgs(player.address, sessionKey.address, expiry);

      expect(await vault.resolveActor(sessionKey.address)).to.deep.equal([
        player.address,
        sessionKey.address,
      ]);
      expect(await vault.resolveActor(player.address)).to.deep.equal([
        player.address,
        player.address,
      ]);
      expect(await vault.isActiveSessionKey(player.address, sessionKey.address)).to.equal(true);
      expect(await vault.activeSessionKey(player.address)).to.equal(sessionKey.address);
      expect(await vault.getSession(sessionKey.address)).to.deep.equal([player.address, expiry]);

      // Attacker cannot hijack an active session key
      await expect(vault.connect(attacker).registerSessionKey(sessionKey.address, expiry + 100))
        .to.be.revertedWithCustomError(vault, "SessionKeyAlreadyAssigned")
        .withArgs(sessionKey.address);

      // Attacker cannot revoke someone else's session key
      await expect(vault.connect(attacker).revokeSessionKey(sessionKey.address))
        .to.be.revertedWithCustomError(vault, "UnauthorizedSessionRevoke")
        .withArgs(attacker.address, sessionKey.address);

      // Owner revokes session key
      await expect(vault.connect(player).revokeSessionKey(sessionKey.address))
        .to.emit(vault, "SessionKeyRevoked")
        .withArgs(player.address, sessionKey.address);

      expect(await vault.resolveActor(sessionKey.address)).to.deep.equal([
        sessionKey.address,
        sessionKey.address,
      ]);
      expect(await vault.isActiveSessionKey(player.address, sessionKey.address)).to.equal(false);
      expect(await vault.activeSessionKey(player.address)).to.equal(ethers.ZeroAddress);

      // Re-register and test expiry
      const newExpiry = (await time.latest()) + 600;
      await vault.connect(player).registerSessionKey(sessionKey.address, newExpiry);
      expect(await vault.isActiveSessionKey(player.address, sessionKey.address)).to.equal(true);

      await time.increaseTo(newExpiry + 1);
      expect(await vault.isActiveSessionKey(player.address, sessionKey.address)).to.equal(false);
      expect(await vault.activeSessionKey(player.address)).to.equal(ethers.ZeroAddress);
      expect(await vault.resolveActor(sessionKey.address)).to.deep.equal([
        sessionKey.address,
        sessionKey.address,
      ]);
    });

    it("rejects zero address, self-registration, and past expiry", async function () {
      const now = await time.latest();
      await expect(vault.connect(player).registerSessionKey(ethers.ZeroAddress, now + 600))
        .to.be.revertedWithCustomError(vault, "InvalidSessionKey");

      await expect(vault.connect(player).registerSessionKey(player.address, now + 600))
        .to.be.revertedWithCustomError(vault, "InvalidSessionKey");

      await expect(vault.connect(player).registerSessionKey(sessionKey.address, now))
        .to.be.revertedWithCustomError(vault, "InvalidSessionExpiry");
    });
  });

  describe("Authorized Game Hooks & Session Key Gameplay", function () {
    beforeEach(async function () {
      // Seed house bankroll
      await cChip.connect(owner).mintHouseLiquidity(vaultAddr, HOUSE_LIQUIDITY);
      // Mint faucet chips to player and player2
      await cChip.connect(player).claimFaucet();
      await cChip.connect(player2).claimFaucet();

      // Both players approve CasinoVault as ERC-7984 operator
      const expiry = (await time.latest()) + 86400;
      await cChip.connect(player).setOperator(vaultAddr, expiry);
      await cChip.connect(player2).setOperator(vaultAddr, expiry);

      // Player registers sessionKey
      await vault.connect(player).registerSessionKey(sessionKey.address, expiry);
    });

    it("reverts when unauthorized callers invoke debit, credit, escrow, or payout", async function () {
      const encrypted = await fhevm
        .createEncryptedInput(mockGameAddr, player.address)
        .add64(100_000_000n)
        .encrypt();

      // mockGame is NOT yet registered (use staticCall when FHE ops precede a nested revert in mock FHEVM)
      await expect(
        mockGame.connect(player).placeEncryptedWager.staticCall(encrypted.handles[0], encrypted.inputProof)
      )
        .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
        .withArgs(mockGameAddr);

      await expect(mockGame.connect(owner).creditPlainPayout.staticCall(player.address, 50_000_000n))
        .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
        .withArgs(mockGameAddr);

      await expect(mockGame.connect(player).escrowPlainStake.staticCall(50_000_000n))
        .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
        .withArgs(mockGameAddr);

      await expect(mockGame.connect(owner).releaseEscrowPlain.staticCall(player.address, 50_000_000n))
        .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
        .withArgs(mockGameAddr);

      // Direct EOA calls to all 4 hooks also revert
      await expect(vault.connect(attacker).debitPlayer.staticCall(player.address, ethers.ZeroHash))
        .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
        .withArgs(attacker.address);
      await expect(vault.connect(attacker).creditPlayer.staticCall(player.address, ethers.ZeroHash))
        .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
        .withArgs(attacker.address);
      await expect(vault.connect(attacker).escrowFromPlayer.staticCall(player.address, ethers.ZeroHash))
        .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
        .withArgs(attacker.address);
      await expect(vault.connect(attacker).payoutFromEscrow.staticCall(player.address, ethers.ZeroHash))
        .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
        .withArgs(attacker.address);

      // Non-owner cannot register a game
      await expect(vault.connect(attacker).registerGame(mockGameAddr, true))
        .to.be.revertedWithCustomError(vault, "OwnableUnauthorizedAccount")
        .withArgs(attacker.address);
    });

    it("debits and credits player via authorized game (direct wallet & session key)", async function () {
      await expect(vault.connect(owner).registerGame(mockGameAddr, true))
        .to.emit(vault, "GameRegistered")
        .withArgs(mockGameAddr, true);
      expect(await vault.isAuthorizedGame(mockGameAddr)).to.equal(true);

      const wager1 = 150n * 10n ** 6n; // 150 cCHIP
      const enc1 = await fhevm
        .createEncryptedInput(mockGameAddr, player.address)
        .add64(wager1)
        .encrypt();

      // Direct wallet wager
      await expect(mockGame.connect(player).placeEncryptedWager(enc1.handles[0], enc1.inputProof))
        .to.emit(vault, "PlayerDebited");
      expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT - wager1);

      // Session key wager on behalf of player
      const wager2 = 250n * 10n ** 6n; // 250 cCHIP
      const enc2 = await fhevm
        .createEncryptedInput(mockGameAddr, sessionKey.address)
        .add64(wager2)
        .encrypt();

      await expect(mockGame.connect(sessionKey).placeEncryptedWager(enc2.handles[0], enc2.inputProof))
        .to.emit(vault, "PlayerDebited");
      expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT - wager1 - wager2);

      // Both owner and session key can decrypt lastTransferred
      const lastTransferredHandle = await mockGame.lastTransferred(player.address);
      expect(
        await fhevm.userDecryptEuint(FhevmType.euint64, lastTransferredHandle, mockGameAddr, player)
      ).to.equal(wager2);
      expect(
        await fhevm.userDecryptEuint(FhevmType.euint64, lastTransferredHandle, mockGameAddr, sessionKey)
      ).to.equal(wager2);

      // House credits payout back to player
      const payout = 500n * 10n ** 6n; // 500 cCHIP
      await expect(mockGame.connect(owner).creditPlainPayout(player.address, payout))
        .to.emit(vault, "PlayerCredited");
      expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT - wager1 - wager2 + payout);

      // Revoking game blocks subsequent debits/credits
      await vault.connect(owner).registerGame(mockGameAddr, false);
      expect(await vault.isAuthorizedGame(mockGameAddr)).to.equal(false);
      await expect(mockGame.connect(owner).creditPlainPayout.staticCall(player.address, 10n * 10n ** 6n))
        .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
        .withArgs(mockGameAddr);
    });

    it("handles insufficient player balance safely by transferring encrypted 0", async function () {
      await vault.connect(owner).registerGame(mockGameAddr, true);

      const oversizedWager = 5_000n * 10n ** 6n; // Player only has 1,000 cCHIP
      const enc = await fhevm
        .createEncryptedInput(mockGameAddr, player.address)
        .add64(oversizedWager)
        .encrypt();

      await mockGame.connect(player).placeEncryptedWager(enc.handles[0], enc.inputProof);

      // Balance unchanged, transferred == 0
      expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT);
      const lastTransferredHandle = await mockGame.lastTransferred(player.address);
      expect(
        await fhevm.userDecryptEuint(FhevmType.euint64, lastTransferredHandle, mockGameAddr, player)
      ).to.equal(0n);
    });

    it("supports PvP escrowFromPlayer and payoutFromEscrow across two players", async function () {
      await vault.connect(owner).registerGame(mockGameAddr, true);

      const stake = 200n * 10n ** 6n;
      // Player 1 escrows via sessionKey
      await expect(mockGame.connect(sessionKey).escrowPlainStake(stake))
        .to.emit(vault, "EscrowDeposited");
      // Player 2 escrows directly
      await expect(mockGame.connect(player2).escrowPlainStake(stake))
        .to.emit(vault, "EscrowDeposited");

      expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT - stake);
      expect(await decryptBalance(player2)).to.equal(FAUCET_AMOUNT - stake);

      // Player 2 wins the pot (400 cCHIP)
      await expect(mockGame.connect(owner).releaseEscrowPlain(player2.address, stake * 2n))
        .to.emit(vault, "EscrowPaidOut");

      expect(await decryptBalance(player2)).to.equal(FAUCET_AMOUNT + stake);
    });

    it("allows both owner and active session key to decrypt private handles via CasinoACL", async function () {
      await mockGame.connect(sessionKey).dealSecretCard(42);
      const cardHandle = await mockGame.secretCard(player.address);

      const ownerDecrypted = await fhevm.userDecryptEuint(
        FhevmType.euint8,
        cardHandle,
        mockGameAddr,
        player
      );
      const sessionDecrypted = await fhevm.userDecryptEuint(
        FhevmType.euint8,
        cardHandle,
        mockGameAddr,
        sessionKey
      );

      expect(ownerDecrypted).to.equal(42n);
      expect(sessionDecrypted).to.equal(42n);
    });

    it("allows owner to withdraw house liquidity", async function () {
      const withdrawAmt = 10_000n * 10n ** 6n;
      await expect(vault.connect(attacker).withdrawHouseLiquidity(attacker.address, withdrawAmt))
        .to.be.revertedWithCustomError(vault, "OwnableUnauthorizedAccount")
        .withArgs(attacker.address);

      await expect(vault.connect(owner).withdrawHouseLiquidity(owner.address, withdrawAmt))
        .to.emit(vault, "HouseLiquidityWithdrawn")
        .withArgs(owner.address, withdrawAmt);

      expect(await decryptBalance(owner)).to.equal(withdrawAmt);
    });
  });
});
