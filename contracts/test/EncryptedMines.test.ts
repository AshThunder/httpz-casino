import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { FhevmType } from "@fhevm/mock-utils";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type {
  ConfidentialChip,
  CasinoVault,
  EncryptedMines,
} from "../typechain-types";

function popcount32(mask: number): number {
  let x = mask >>> 0;
  let count = 0;
  while (x !== 0) {
    count += x & 1;
    x >>>= 1;
  }
  return count;
}

describe("EncryptedMines", function () {
  const FAUCET_AMOUNT = 1_000n * 10n ** 6n;
  const HOUSE_LIQUIDITY = 1_000_000n * 10n ** 6n;

  let owner: HardhatEthersSigner;
  let player: HardhatEthersSigner;
  let sessionKey: HardhatEthersSigner;
  let attacker: HardhatEthersSigner;

  let cChip: ConfidentialChip;
  let vault: CasinoVault;
  let mines: EncryptedMines;

  let cChipAddr: string;
  let vaultAddr: string;
  let minesAddr: string;

  async function decryptBalance(holder: HardhatEthersSigner): Promise<bigint> {
    const handle = await cChip.confidentialBalanceOf(holder.address);
    if (handle === ethers.ZeroHash) return 0n;
    return fhevm.userDecryptEuint(FhevmType.euint64, handle, cChipAddr, holder);
  }

  async function encryptBet(amount: bigint, caller: HardhatEthersSigner) {
    return fhevm.createEncryptedInput(minesAddr, caller.address).add64(amount).encrypt();
  }

  beforeEach(async function () {
    [owner, player, sessionKey, attacker] = await ethers.getSigners();

    const ChipFactory = await ethers.getContractFactory("ConfidentialChip");
    cChip = (await ChipFactory.connect(owner).deploy()) as unknown as ConfidentialChip;
    await cChip.waitForDeployment();
    cChipAddr = await cChip.getAddress();

    const VaultFactory = await ethers.getContractFactory("CasinoVault");
    vault = (await VaultFactory.connect(owner).deploy(cChipAddr)) as unknown as CasinoVault;
    await vault.waitForDeployment();
    vaultAddr = await vault.getAddress();

    const MinesFactory = await ethers.getContractFactory("EncryptedMines");
    mines = (await MinesFactory.connect(owner).deploy(vaultAddr)) as unknown as EncryptedMines;
    await mines.waitForDeployment();
    minesAddr = await mines.getAddress();

    await vault.connect(owner).registerGame(minesAddr, true);
    await cChip.connect(owner).mintHouseLiquidity(vaultAddr, HOUSE_LIQUIDITY);
    await cChip.connect(player).claimFaucet();

    const expiry = (await time.latest()) + 86400;
    await cChip.connect(player).setOperator(vaultAddr, expiry);
    await vault.connect(player).registerSessionKey(sessionKey.address, expiry);
  });

  it("rejects invalid vault address and unsupported mineCounts, and computes exact 99% RTP multipliers", async function () {
    const MinesFactory = await ethers.getContractFactory("EncryptedMines");
    await expect(MinesFactory.connect(owner).deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(
      mines,
      "InvalidVaultAddress"
    );

    const enc = await encryptBet(10n * 10n ** 6n, player);
    for (const badK of [0, 2, 4, 6, 25]) {
      await expect(mines.connect(player).startGame.staticCall(badK, enc.handles[0], enc.inputProof))
        .to.be.revertedWithCustomError(mines, "InvalidMineCount")
        .withArgs(badK);
    }

    // Verify exact 99% RTP basis-point multipliers
    expect(await mines.getMultiplierBps(1, 0)).to.equal(10_000n);
    expect(await mines.getMultiplierBps(1, 1)).to.equal(10_312n); // floor(9900 * 25 / 24)
    expect(await mines.getMultiplierBps(3, 1)).to.equal(11_250n); // floor(9900 * 25 / 22)
    expect(await mines.getMultiplierBps(5, 1)).to.equal(12_375n); // floor(9900 * 25 / 20)
    expect(await mines.getMultiplierBps(5, 3)).to.equal(19_973n); // floor(9900 * 25*24*23 / (20*19*18))
  });

  it("enforces ACL isolation on mineMask until cashout and guards tile index & duplicate clicks", async function () {
    const bet = 100n * 10n ** 6n;
    const enc = await encryptBet(bet, player);
    await expect(mines.connect(player).startGame(3, enc.handles[0], enc.inputProof)).to.emit(
      mines,
      "GameStarted"
    );

    const handles = await mines.getGameHandles(1);
    expect(handles.player).to.equal(player.address);
    expect(handles.mineCount).to.equal(3n);
    expect(handles.state).to.equal(1n); // Active

    // mineMask MUST NOT be decryptable by player before cashout
    await expect(
      fhevm.userDecryptEuint(FhevmType.euint32, handles.mineMaskHandle, minesAddr, player)
    ).to.be.rejected;

    // Out-of-range tile index reverts
    await expect(mines.connect(player).revealTile.staticCall(1, 25))
      .to.be.revertedWithCustomError(mines, "InvalidTileIndex")
      .withArgs(25);

    // Unauthorized attacker cannot reveal or cashout
    await expect(mines.connect(attacker).revealTile.staticCall(1, 0))
      .to.be.revertedWithCustomError(mines, "NotGamePlayer")
      .withArgs(1, attacker.address);
    await expect(mines.connect(attacker).cashout.staticCall(1))
      .to.be.revertedWithCustomError(mines, "NotGamePlayer")
      .withArgs(1, attacker.address);

    // Valid reveal succeeds, duplicate click on same tile reverts
    await expect(mines.connect(player).revealTile(1, 7)).to.emit(mines, "TileRevealed");
    await expect(mines.connect(player).revealTile.staticCall(1, 7))
      .to.be.revertedWithCustomError(mines, "TileAlreadyRevealed")
      .withArgs(7);

    // Attacker cannot decrypt player's tile result
    const tile7Handle = await mines.getTileResultHandle(1, 7);
    await expect(fhevm.userDecryptEbool(tile7Handle, minesAddr, attacker)).to.be.rejected;
  });

  it("generates exact K distinct mines in bits 0..24 across K in {1, 3, 5}", async function () {
    const bet = 20n * 10n ** 6n;
    const configs = [1, 3, 5, 5, 5]; // Stress K=5 collision probing multiple times

    for (let i = 0; i < configs.length; i++) {
      const k = configs[i];
      const gameId = i + 1;
      const enc = await encryptBet(bet, player);
      await mines.connect(player).startGame(k, enc.handles[0], enc.inputProof);
      await mines.connect(player).cashout(gameId);

      const revealHandles = await mines.getRevealHandles(gameId);
      const decrypted = await fhevm.publicDecrypt(revealHandles);
      const mineMaskPlain = Number(decrypted.clearValues[revealHandles[0]]);
      const survived = Boolean(decrypted.clearValues[revealHandles[1]]);

      await expect(
        mines
          .connect(player)
          .revealBoard(gameId, decrypted.abiEncodedClearValues, decrypted.decryptionProof)
      )
        .to.emit(mines, "BoardRevealed")
        .withArgs(gameId, mineMaskPlain, survived);

      expect(mineMaskPlain).to.be.lt(1 << 25);
      expect(popcount32(mineMaskPlain)).to.equal(k);
      expect(survived).to.equal(true);
    }
  });

  it("plays end-to-end via session key, verifies tile decryption, cashout payout, and KMS board reveal", async function () {
    const bet = 100n * 10n ** 6n;
    const enc = await encryptBet(bet, sessionKey);
    await mines.connect(sessionKey).startGame(3, enc.handles[0], enc.inputProof);

    const clickedTiles = [0, 6, 12, 18];
    const perTileHit: boolean[] = [];

    for (const tileIdx of clickedTiles) {
      await mines.connect(sessionKey).revealTile(1, tileIdx);
      const tileHandle = await mines.getTileResultHandle(1, tileIdx);

      // Both owner and sessionKey can decrypt tile result
      const ownerHit = await fhevm.userDecryptEbool(tileHandle, minesAddr, player);
      const sessionHit = await fhevm.userDecryptEbool(tileHandle, minesAddr, sessionKey);
      expect(ownerHit).to.equal(sessionHit);
      perTileHit.push(ownerHit);
    }

    await expect(mines.connect(sessionKey).cashout(1)).to.emit(mines, "GameCashedOut");

    const revealHandles = await mines.getRevealHandles(1);
    const decrypted = await fhevm.publicDecrypt(revealHandles);
    const mineMaskPlain = Number(decrypted.clearValues[revealHandles[0]]);
    const survived = Boolean(decrypted.clearValues[revealHandles[1]]);

    await expect(
      mines
        .connect(sessionKey)
        .revealBoard(1, decrypted.abiEncodedClearValues, decrypted.decryptionProof)
    )
      .to.emit(mines, "BoardRevealed")
      .withArgs(1, mineMaskPlain, survived);

    // Double reveal reverts
    await expect(
      mines
        .connect(sessionKey)
        .revealBoard.staticCall(1, decrypted.abiEncodedClearValues, decrypted.decryptionProof)
    )
      .to.be.revertedWithCustomError(mines, "GameNotSettled")
      .withArgs(1);

    // Every revealed tile's decrypted boolean must match the verified board bitmask
    expect(popcount32(mineMaskPlain)).to.equal(3);
    let expectedSurvived = true;
    for (let i = 0; i < clickedTiles.length; i++) {
      const bitSet = ((mineMaskPlain >>> clickedTiles[i]) & 1) === 1;
      expect(perTileHit[i]).to.equal(bitSet);
      if (bitSet) expectedSurvived = false;
    }
    expect(survived).to.equal(expectedSurvived);

    // Verify exact payout and cCHIP balance delta
    const multBps = await mines.getMultiplierBps(3, clickedTiles.length);
    const expectedPay = expectedSurvived ? (bet * multBps) / 10_000n : 0n;

    const postHandles = await mines.getGameHandles(1);
    const ownerPayout = await fhevm.userDecryptEuint(
      FhevmType.euint64,
      postHandles.payoutHandle,
      minesAddr,
      player
    );
    const sessionPayout = await fhevm.userDecryptEuint(
      FhevmType.euint64,
      postHandles.payoutHandle,
      minesAddr,
      sessionKey
    );
    expect(ownerPayout).to.equal(expectedPay);
    expect(sessionPayout).to.equal(expectedPay);
    expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT - bet + expectedPay);
    expect(await decryptBalance(sessionKey)).to.equal(0n);
  });

  it("handles insufficient balance safely and rejects forged revealBoard proofs", async function () {
    const oversizedBet = 5_000n * 10n ** 6n;
    const enc = await encryptBet(oversizedBet, player);
    await mines.connect(player).startGame(1, enc.handles[0], enc.inputProof);
    await mines.connect(player).revealTile(1, 0);
    await mines.connect(player).cashout(1);

    const handles = await mines.getGameHandles(1);
    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, handles.betHandle, minesAddr, player)
    ).to.equal(0n);
    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, handles.payoutHandle, minesAddr, player)
    ).to.equal(0n);
    expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT);

    // Forged cleartexts fail KMS checkSignatures
    const revealHandles = await mines.getRevealHandles(1);
    const decrypted = await fhevm.publicDecrypt(revealHandles);
    const forgedCleartexts = ethers.AbiCoder.defaultAbiCoder().encode(
      ["uint32", "bool"],
      [0x1ffffff, true]
    );
    if (forgedCleartexts !== decrypted.abiEncodedClearValues) {
      await expect(
        mines.connect(player).revealBoard.staticCall(1, forgedCleartexts, decrypted.decryptionProof)
      ).to.be.reverted;
    }
  });
});
