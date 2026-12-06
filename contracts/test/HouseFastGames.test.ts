import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { FhevmType } from "@fhevm/mock-utils";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type {
  ConfidentialChip,
  CasinoVault,
  SealedCrash,
  ConfidentialDice,
  ConfidentialRoulette,
} from "../typechain-types";

const RED_POCKETS = new Set([
  1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
]);

const CRASH_TIERS = new Set([100, 115, 135, 170, 225, 350, 600, 1200, 2000]);

function expectedDiceMultBps(target: number, rollOver: boolean): bigint {
  const winChance = rollOver ? 99 - target : target;
  if (winChance <= 10) return 980n;
  if (winChance <= 20) return 490n;
  if (winChance <= 35) return 280n;
  if (winChance <= 50) return 196n;
  if (winChance <= 65) return 150n;
  if (winChance <= 80) return 122n;
  return 108n;
}

function expectedRouletteMultiplier(betType: number, pick: number, pocket: number): bigint {
  switch (betType) {
    case 0: // Straight
      return pocket === pick ? 36n : 0n;
    case 1: // Red
      return RED_POCKETS.has(pocket) ? 2n : 0n;
    case 2: // Black
      return pocket !== 0 && !RED_POCKETS.has(pocket) ? 2n : 0n;
    case 3: // Even
      return pocket !== 0 && pocket % 2 === 0 ? 2n : 0n;
    case 4: // Odd
      return pocket % 2 === 1 ? 2n : 0n;
    case 5: // Dozen
      if (pick === 1 && pocket >= 1 && pocket <= 12) return 3n;
      if (pick === 2 && pocket >= 13 && pocket <= 24) return 3n;
      if (pick === 3 && pocket >= 25 && pocket <= 36) return 3n;
      return 0n;
    default:
      return 0n;
  }
}

describe("HouseFastGames (SealedCrash, ConfidentialDice, ConfidentialRoulette)", function () {
  const FAUCET_AMOUNT = 1_000n * 10n ** 6n; // 1,000 cCHIP
  const HOUSE_LIQUIDITY = 1_000_000n * 10n ** 6n; // 1,000,000 cCHIP

  let owner: HardhatEthersSigner;
  let player: HardhatEthersSigner;
  let sessionKey: HardhatEthersSigner;
  let other: HardhatEthersSigner;

  let cChip: ConfidentialChip;
  let vault: CasinoVault;
  let crash: SealedCrash;
  let dice: ConfidentialDice;
  let roulette: ConfidentialRoulette;

  let cChipAddr: string;
  let vaultAddr: string;
  let crashAddr: string;
  let diceAddr: string;
  let rouletteAddr: string;

  async function decryptBalance(holder: HardhatEthersSigner): Promise<bigint> {
    const handle = await cChip.confidentialBalanceOf(holder.address);
    if (handle === ethers.ZeroHash) return 0n;
    return fhevm.userDecryptEuint(FhevmType.euint64, handle, cChipAddr, holder);
  }

  beforeEach(async function () {
    [owner, player, sessionKey, other] = await ethers.getSigners();

    const ChipFactory = await ethers.getContractFactory("ConfidentialChip");
    cChip = (await ChipFactory.connect(owner).deploy()) as unknown as ConfidentialChip;
    await cChip.waitForDeployment();
    cChipAddr = await cChip.getAddress();

    const VaultFactory = await ethers.getContractFactory("CasinoVault");
    vault = (await VaultFactory.connect(owner).deploy(cChipAddr)) as unknown as CasinoVault;
    await vault.waitForDeployment();
    vaultAddr = await vault.getAddress();

    const CrashFactory = await ethers.getContractFactory("SealedCrash");
    crash = (await CrashFactory.connect(owner).deploy(vaultAddr)) as unknown as SealedCrash;
    await crash.waitForDeployment();
    crashAddr = await crash.getAddress();

    const DiceFactory = await ethers.getContractFactory("ConfidentialDice");
    dice = (await DiceFactory.connect(owner).deploy(vaultAddr)) as unknown as ConfidentialDice;
    await dice.waitForDeployment();
    diceAddr = await dice.getAddress();

    const RouletteFactory = await ethers.getContractFactory("ConfidentialRoulette");
    roulette = (await RouletteFactory.connect(owner).deploy(vaultAddr)) as unknown as ConfidentialRoulette;
    await roulette.waitForDeployment();
    rouletteAddr = await roulette.getAddress();

    // Register all 3 games in CasinoVault
    await vault.connect(owner).registerGame(crashAddr, true);
    await vault.connect(owner).registerGame(diceAddr, true);
    await vault.connect(owner).registerGame(rouletteAddr, true);

    // Seed house bankroll & player chips
    await cChip.connect(owner).mintHouseLiquidity(vaultAddr, HOUSE_LIQUIDITY);
    await cChip.connect(player).claimFaucet();

    // Player approves CasinoVault as single ERC-7984 operator & registers sessionKey
    const expiry = (await time.latest()) + 86400;
    await cChip.connect(player).setOperator(vaultAddr, expiry);
    await vault.connect(player).registerSessionKey(sessionKey.address, expiry);
  });

  describe("Constructor guards", function () {
    it("reverts when deployed with zero vault address", async function () {
      const CrashFactory = await ethers.getContractFactory("SealedCrash");
      await expect(CrashFactory.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(
        crash,
        "InvalidVault"
      );

      const DiceFactory = await ethers.getContractFactory("ConfidentialDice");
      await expect(DiceFactory.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(
        dice,
        "InvalidVault"
      );

      const RouletteFactory = await ethers.getContractFactory("ConfidentialRoulette");
      await expect(RouletteFactory.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(
        roulette,
        "InvalidVault"
      );
    });
  });

  describe("SealedCrash", function () {
    it("plays a direct-wallet round, computes encrypted payout, and verifies public reveal", async function () {
      const bet = 100n * 10n ** 6n; // 100 cCHIP
      const targetBps = 150; // 1.50x
      const balBefore = await decryptBalance(player);

      const enc = await fhevm
        .createEncryptedInput(crashAddr, player.address)
        .add64(bet)
        .add16(targetBps)
        .encrypt();

      await expect(crash.connect(player).launch(enc.handles[0], enc.handles[1], enc.inputProof))
        .to.emit(crash, "CrashLaunched");

      const roundId = await crash.latestRoundOf(player.address);
      expect(roundId).to.equal(1n);
      expect(await crash.roundCount()).to.equal(1n);

      const handles = await crash.getRoundHandles(roundId);
      expect(handles.betHandle).to.not.equal(ethers.ZeroHash);
      expect(handles.targetBpsHandle).to.not.equal(ethers.ZeroHash);
      expect(handles.crashBpsHandle).to.not.equal(ethers.ZeroHash);
      expect(handles.wonHandle).to.not.equal(ethers.ZeroHash);
      expect(handles.payoutHandle).to.not.equal(ethers.ZeroHash);

      // Private decryption by player
      const decBet = await fhevm.userDecryptEuint(FhevmType.euint64, handles.betHandle, crashAddr, player);
      const decTarget = await fhevm.userDecryptEuint(FhevmType.euint16, handles.targetBpsHandle, crashAddr, player);
      const decWon = await fhevm.userDecryptEbool(handles.wonHandle, crashAddr, player);
      const decPayout = await fhevm.userDecryptEuint(FhevmType.euint64, handles.payoutHandle, crashAddr, player);

      // Public decryption + on-chain KMS signature verification
      const pubRes = await fhevm.publicDecrypt([handles.crashBpsHandle]);
      const crashBpsPlain = Number(pubRes.clearValues[handles.crashBpsHandle as `0x${string}`]);

      expect(CRASH_TIERS.has(crashBpsPlain)).to.equal(true);
      expect(decBet).to.equal(bet);
      expect(decTarget).to.equal(BigInt(targetBps));

      const expectedWon = crashBpsPlain >= targetBps;
      const expectedPayout = expectedWon ? (bet * BigInt(targetBps)) / 100n : 0n;
      expect(decWon).to.equal(expectedWon);
      expect(decPayout).to.equal(expectedPayout);

      const balAfter = await decryptBalance(player);
      expect(balAfter).to.equal(balBefore - bet + expectedPayout);

      // Verify revealCrash via FHE.checkSignatures
      await expect(
        crash.connect(other).revealCrash(roundId, pubRes.abiEncodedClearValues, pubRes.decryptionProof)
      )
        .to.emit(crash, "CrashRevealed")
        .withArgs(roundId, crashBpsPlain);

      const round = await crash.getRound(roundId);
      expect(round.revealed).to.equal(true);
      expect(round.revealedCrashBps).to.equal(crashBpsPlain);

      // Double reveal reverts
      await expect(
        crash.revealCrash.staticCall(roundId, pubRes.abiEncodedClearValues, pubRes.decryptionProof)
      )
        .to.be.revertedWithCustomError(crash, "RoundAlreadyRevealed")
        .withArgs(roundId);

      // Unknown round reverts
      await expect(crash.getRound(999))
        .to.be.revertedWithCustomError(crash, "RoundNotFound")
        .withArgs(999n);
    });

    it("rejects forged cleartext in revealCrash", async function () {
      const enc = await fhevm
        .createEncryptedInput(crashAddr, player.address)
        .add64(50n * 10n ** 6n)
        .add16(150)
        .encrypt();

      await crash.connect(player).launch(enc.handles[0], enc.handles[1], enc.inputProof);
      const handles = await crash.getRoundHandles(1n);
      const pubRes = await fhevm.publicDecrypt([handles.crashBpsHandle]);

      const forgedCleartext = ethers.AbiCoder.defaultAbiCoder().encode(["uint16"], [1999]);
      await expect(
        crash.revealCrash.staticCall(1n, forgedCleartext, pubRes.decryptionProof)
      ).to.be.reverted;
    });

    it("clamps targetBps homomorphically into [105, 2000]", async function () {
      const bet = 20n * 10n ** 6n;

      // Below minimum (50 -> clamped to 105)
      const encLow = await fhevm
        .createEncryptedInput(crashAddr, player.address)
        .add64(bet)
        .add16(50)
        .encrypt();
      await crash.connect(player).launch(encLow.handles[0], encLow.handles[1], encLow.inputProof);
      const h1 = await crash.getRoundHandles(1n);
      expect(
        await fhevm.userDecryptEuint(FhevmType.euint16, h1.targetBpsHandle, crashAddr, player)
      ).to.equal(105n);

      // Above maximum (9999 -> clamped to 2000)
      const encHigh = await fhevm
        .createEncryptedInput(crashAddr, player.address)
        .add64(bet)
        .add16(9999)
        .encrypt();
      await crash.connect(player).launch(encHigh.handles[0], encHigh.handles[1], encHigh.inputProof);
      const h2 = await crash.getRoundHandles(2n);
      expect(
        await fhevm.userDecryptEuint(FhevmType.euint16, h2.targetBpsHandle, crashAddr, player)
      ).to.equal(2000n);
    });

    it("supports session-key play with dual ACL decryption and handles insufficient balance safely", async function () {
      const bet = 50n * 10n ** 6n;
      const targetBps = 200;
      const balBefore = await decryptBalance(player);

      const enc = await fhevm
        .createEncryptedInput(crashAddr, sessionKey.address)
        .add64(bet)
        .add16(targetBps)
        .encrypt();

      await crash.connect(sessionKey).launch(enc.handles[0], enc.handles[1], enc.inputProof);
      const roundId = await crash.latestRoundOf(player.address);
      const round = await crash.getRound(roundId);
      expect(round.player).to.equal(player.address);

      const handles = await crash.getRoundHandles(roundId);
      // Both owner and sessionKey can decrypt private handles
      const ownerTarget = await fhevm.userDecryptEuint(FhevmType.euint16, handles.targetBpsHandle, crashAddr, player);
      const sessionTarget = await fhevm.userDecryptEuint(FhevmType.euint16, handles.targetBpsHandle, crashAddr, sessionKey);
      const ownerPayout = await fhevm.userDecryptEuint(FhevmType.euint64, handles.payoutHandle, crashAddr, player);
      const sessionPayout = await fhevm.userDecryptEuint(FhevmType.euint64, handles.payoutHandle, crashAddr, sessionKey);

      expect(ownerTarget).to.equal(200n);
      expect(sessionTarget).to.equal(200n);
      expect(ownerPayout).to.equal(sessionPayout);
      expect(await decryptBalance(player)).to.equal(balBefore - bet + ownerPayout);

      // Insufficient balance wager (> player balance) -> encrypted 0 bet & 0 payout
      const balNow = await decryptBalance(player);
      const oversized = balNow + 10_000n * 10n ** 6n;
      const encOver = await fhevm
        .createEncryptedInput(crashAddr, player.address)
        .add64(oversized)
        .add16(150)
        .encrypt();

      await crash.connect(player).launch(encOver.handles[0], encOver.handles[1], encOver.inputProof);
      const hOver = await crash.getRoundHandles(2n);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, hOver.betHandle, crashAddr, player)).to.equal(0n);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, hOver.payoutHandle, crashAddr, player)).to.equal(0n);
      expect(await decryptBalance(player)).to.equal(balNow);
    });
  });

  describe("ConfidentialDice", function () {
    it("plays direct-wallet rollOver and rollUnder rounds with accurate payouts and verified reveals", async function () {
      const cases = [
        { bet: 100n * 10n ** 6n, target: 50, rollOver: true },
        { bet: 80n * 10n ** 6n, target: 50, rollOver: false },
        { bet: 40n * 10n ** 6n, target: 15, rollOver: false },
        { bet: 40n * 10n ** 6n, target: 85, rollOver: true },
      ];

      for (let i = 0; i < cases.length; i++) {
        const { bet, target, rollOver } = cases[i];
        const balBefore = await decryptBalance(player);

        const enc = await fhevm
          .createEncryptedInput(diceAddr, player.address)
          .add64(bet)
          .add8(target)
          .addBool(rollOver)
          .encrypt();

        await expect(dice.connect(player).roll(enc.handles[0], enc.handles[1], enc.handles[2], enc.inputProof))
          .to.emit(dice, "DiceRolled");

        const roundId = BigInt(i + 1);
        const handles = await dice.getRoundHandles(roundId);
        const pubRes = await fhevm.publicDecrypt([handles.resultHandle]);
        const resultPlain = Number(pubRes.clearValues[handles.resultHandle as `0x${string}`]);

        expect(resultPlain).to.be.gte(0);
        expect(resultPlain).to.be.lte(99);

        const decTarget = await fhevm.userDecryptEuint(FhevmType.euint8, handles.targetHandle, diceAddr, player);
        const decRollOver = await fhevm.userDecryptEbool(handles.rollOverHandle, diceAddr, player);
        const decWon = await fhevm.userDecryptEbool(handles.wonHandle, diceAddr, player);
        const decPayout = await fhevm.userDecryptEuint(FhevmType.euint64, handles.payoutHandle, diceAddr, player);

        expect(decTarget).to.equal(BigInt(target));
        expect(decRollOver).to.equal(rollOver);

        const expectedWon = rollOver ? resultPlain > target : resultPlain < target;
        const multBps = expectedDiceMultBps(target, rollOver);
        const expectedPayout = expectedWon ? (bet * multBps) / 100n : 0n;

        expect(decWon).to.equal(expectedWon);
        expect(decPayout).to.equal(expectedPayout);
        expect(await decryptBalance(player)).to.equal(balBefore - bet + expectedPayout);

        await expect(
          dice.connect(other).revealRoll(roundId, pubRes.abiEncodedClearValues, pubRes.decryptionProof)
        )
          .to.emit(dice, "DiceRevealed")
          .withArgs(roundId, resultPlain);

        const round = await dice.getRound(roundId);
        expect(round.revealed).to.equal(true);
        expect(round.revealedResult).to.equal(resultPlain);
      }

      // Double reveal reverts
      const h1 = await dice.getRoundHandles(1n);
      const p1 = await fhevm.publicDecrypt([h1.resultHandle]);
      await expect(dice.revealRoll.staticCall(1n, p1.abiEncodedClearValues, p1.decryptionProof))
        .to.be.revertedWithCustomError(dice, "RoundAlreadyRevealed")
        .withArgs(1n);
    });

    it("clamps target to [5, 95], supports session-key play, and rejects forged proofs", async function () {
      const bet = 50n * 10n ** 6n;

      // Session-key play with out-of-range low target (1 -> 5)
      const encLow = await fhevm
        .createEncryptedInput(diceAddr, sessionKey.address)
        .add64(bet)
        .add8(1)
        .addBool(true)
        .encrypt();

      await dice.connect(sessionKey).roll(encLow.handles[0], encLow.handles[1], encLow.handles[2], encLow.inputProof);
      const h1 = await dice.getRoundHandles(1n);

      expect(await fhevm.userDecryptEuint(FhevmType.euint8, h1.targetHandle, diceAddr, player)).to.equal(5n);
      expect(await fhevm.userDecryptEuint(FhevmType.euint8, h1.targetHandle, diceAddr, sessionKey)).to.equal(5n);

      // Forged cleartext in revealRoll reverts
      const pubRes = await fhevm.publicDecrypt([h1.resultHandle]);
      const realVal = Number(pubRes.clearValues[h1.resultHandle as `0x${string}`]);
      const forgedVal = (realVal + 1) % 100;
      const forgedCleartext = ethers.AbiCoder.defaultAbiCoder().encode(["uint8"], [forgedVal]);
      await expect(dice.revealRoll.staticCall(1n, forgedCleartext, pubRes.decryptionProof)).to.be.reverted;

      // High target (99 -> 95)
      const encHigh = await fhevm
        .createEncryptedInput(diceAddr, player.address)
        .add64(bet)
        .add8(99)
        .addBool(false)
        .encrypt();
      await dice.connect(player).roll(encHigh.handles[0], encHigh.handles[1], encHigh.handles[2], encHigh.inputProof);
      const h2 = await dice.getRoundHandles(2n);
      expect(await fhevm.userDecryptEuint(FhevmType.euint8, h2.targetHandle, diceAddr, player)).to.equal(95n);
    });

    it("handles insufficient balance safely by debiting and paying encrypted 0", async function () {
      const balBefore = await decryptBalance(player);
      const enc = await fhevm
        .createEncryptedInput(diceAddr, player.address)
        .add64(balBefore + 5_000n * 10n ** 6n)
        .add8(50)
        .addBool(true)
        .encrypt();

      await dice.connect(player).roll(enc.handles[0], enc.handles[1], enc.handles[2], enc.inputProof);
      const h = await dice.getRoundHandles(1n);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, h.betHandle, diceAddr, player)).to.equal(0n);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, h.payoutHandle, diceAddr, player)).to.equal(0n);
      expect(await decryptBalance(player)).to.equal(balBefore);
    });
  });

  describe("ConfidentialRoulette", function () {
    it("evaluates all 6 bet types (Straight, Red, Black, Even, Odd, Dozen) and verifies reveals", async function () {
      const bet = 25n * 10n ** 6n; // 25 cCHIP
      const testBets = [
        { betType: 0, pick: 17 }, // Straight 17 (36x)
        { betType: 1, pick: 0 },  // Red (2x)
        { betType: 2, pick: 0 },  // Black (2x)
        { betType: 3, pick: 0 },  // Even (2x)
        { betType: 4, pick: 0 },  // Odd (2x)
        { betType: 5, pick: 1 },  // Dozen 1 (3x)
        { betType: 5, pick: 2 },  // Dozen 2 (3x)
        { betType: 5, pick: 3 },  // Dozen 3 (3x)
        { betType: 99, pick: 0 }, // Invalid bet type (0x)
      ];

      for (let i = 0; i < testBets.length; i++) {
        const { betType, pick } = testBets[i];
        const balBefore = await decryptBalance(player);

        const enc = await fhevm
          .createEncryptedInput(rouletteAddr, player.address)
          .add64(bet)
          .add8(betType)
          .add8(pick)
          .encrypt();

        await expect(
          roulette.connect(player).spin(enc.handles[0], enc.handles[1], enc.handles[2], enc.inputProof)
        ).to.emit(roulette, "RouletteSpun");

        const roundId = BigInt(i + 1);
        const handles = await roulette.getRoundHandles(roundId);
        const pubRes = await fhevm.publicDecrypt([handles.pocketHandle]);
        const pocketPlain = Number(pubRes.clearValues[handles.pocketHandle as `0x${string}`]);

        expect(pocketPlain).to.be.gte(0);
        expect(pocketPlain).to.be.lte(36);

        const decBetType = await fhevm.userDecryptEuint(FhevmType.euint8, handles.betTypeHandle, rouletteAddr, player);
        const decPick = await fhevm.userDecryptEuint(FhevmType.euint8, handles.pickHandle, rouletteAddr, player);
        const decWon = await fhevm.userDecryptEbool(handles.wonHandle, rouletteAddr, player);
        const decPayout = await fhevm.userDecryptEuint(FhevmType.euint64, handles.payoutHandle, rouletteAddr, player);

        expect(decBetType).to.equal(BigInt(betType));
        expect(decPick).to.equal(BigInt(pick));

        const expectedMult = expectedRouletteMultiplier(betType, pick, pocketPlain);
        const expectedWon = expectedMult > 0n;
        const expectedPayout = bet * expectedMult;

        expect(decWon).to.equal(expectedWon);
        expect(decPayout).to.equal(expectedPayout);
        expect(await decryptBalance(player)).to.equal(balBefore - bet + expectedPayout);

        await expect(
          roulette.connect(other).revealSpin(roundId, pubRes.abiEncodedClearValues, pubRes.decryptionProof)
        )
          .to.emit(roulette, "RouletteRevealed")
          .withArgs(roundId, pocketPlain);

        const round = await roulette.getRound(roundId);
        expect(round.revealed).to.equal(true);
        expect(round.revealedPocket).to.equal(pocketPlain);
      }

      // Double reveal reverts
      const h1 = await roulette.getRoundHandles(1n);
      const p1 = await fhevm.publicDecrypt([h1.pocketHandle]);
      await expect(roulette.revealSpin.staticCall(1n, p1.abiEncodedClearValues, p1.decryptionProof))
        .to.be.revertedWithCustomError(roulette, "RoundAlreadyRevealed")
        .withArgs(1n);
    });

    it("supports session-key spin with dual ACL decryption, rejects forged reveal, and handles insufficient balance", async function () {
      const bet = 40n * 10n ** 6n;
      const balBefore = await decryptBalance(player);

      const enc = await fhevm
        .createEncryptedInput(rouletteAddr, sessionKey.address)
        .add64(bet)
        .add8(1) // Red
        .add8(0)
        .encrypt();

      await roulette.connect(sessionKey).spin(enc.handles[0], enc.handles[1], enc.handles[2], enc.inputProof);
      const roundId = await roulette.latestRoundOf(player.address);
      const round = await roulette.getRound(roundId);
      expect(round.player).to.equal(player.address);

      const handles = await roulette.getRoundHandles(roundId);
      const ownerPayout = await fhevm.userDecryptEuint(FhevmType.euint64, handles.payoutHandle, rouletteAddr, player);
      const sessionPayout = await fhevm.userDecryptEuint(FhevmType.euint64, handles.payoutHandle, rouletteAddr, sessionKey);
      expect(ownerPayout).to.equal(sessionPayout);
      expect(await decryptBalance(player)).to.equal(balBefore - bet + ownerPayout);

      // Forged cleartext in revealSpin reverts
      const pubRes = await fhevm.publicDecrypt([handles.pocketHandle]);
      const realPocket = Number(pubRes.clearValues[handles.pocketHandle as `0x${string}`]);
      const forgedCleartext = ethers.AbiCoder.defaultAbiCoder().encode(["uint8"], [(realPocket + 1) % 37]);
      await expect(roulette.revealSpin.staticCall(roundId, forgedCleartext, pubRes.decryptionProof)).to.be.reverted;

      // Insufficient balance -> encrypted 0 wager and 0 payout
      const balNow = await decryptBalance(player);
      const encOver = await fhevm
        .createEncryptedInput(rouletteAddr, player.address)
        .add64(balNow + 5_000n * 10n ** 6n)
        .add8(1)
        .add8(0)
        .encrypt();
      await roulette.connect(player).spin(encOver.handles[0], encOver.handles[1], encOver.handles[2], encOver.inputProof);
      const hOver = await roulette.getRoundHandles(2n);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, hOver.betHandle, rouletteAddr, player)).to.equal(0n);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, hOver.payoutHandle, rouletteAddr, player)).to.equal(0n);
      expect(await decryptBalance(player)).to.equal(balNow);
    });
  });
});
