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
  EncryptedMines,
  LiarsDice,
  HeadsUpHoldem,
} from "../typechain-types";

describe("SecurityFixes — Critical & High Invariant Regression Suite", function () {
  const FAUCET_AMOUNT = 1_000n * 10n ** 6n; // 1,000 cCHIP
  const HOUSE_LIQUIDITY = 1_000_000n * 10n ** 6n; // 1,000,000 cCHIP
  const STAKE = 100n * 10n ** 6n; // 100 cCHIP
  const ACTION_TIMEOUT = 3600n; // 1 hour

  let owner: HardhatEthersSigner;
  let player1: HardhatEthersSigner;
  let player2: HardhatEthersSigner;
  let poorP2: HardhatEthersSigner;

  let cChip: ConfidentialChip;
  let vault: CasinoVault;
  let crash: SealedCrash;
  let dice: ConfidentialDice;
  let mines: EncryptedMines;
  let liarsDice: LiarsDice;
  let holdem: HeadsUpHoldem;

  let cChipAddr: string;
  let vaultAddr: string;
  let crashAddr: string;
  let diceAddr: string;
  let minesAddr: string;
  let liarsDiceAddr: string;
  let holdemAddr: string;

  async function decryptBalance(holder: HardhatEthersSigner): Promise<bigint> {
    const handle = await cChip.confidentialBalanceOf(holder.address);
    if (handle === ethers.ZeroHash) return 0n;
    return fhevm.userDecryptEuint(FhevmType.euint64, handle, cChipAddr, holder);
  }

  async function encryptU64(contractAddr: string, signer: HardhatEthersSigner, value: bigint) {
    return fhevm.createEncryptedInput(contractAddr, signer.address).add64(value).encrypt();
  }

  beforeEach(async function () {
    [owner, player1, player2, poorP2] = await ethers.getSigners();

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

    const MinesFactory = await ethers.getContractFactory("EncryptedMines");
    mines = (await MinesFactory.connect(owner).deploy(vaultAddr)) as unknown as EncryptedMines;
    await mines.waitForDeployment();
    minesAddr = await mines.getAddress();

    const LiarsFactory = await ethers.getContractFactory("LiarsDice");
    liarsDice = (await LiarsFactory.connect(owner).deploy(vaultAddr)) as unknown as LiarsDice;
    await liarsDice.waitForDeployment();
    liarsDiceAddr = await liarsDice.getAddress();

    const HoldemFactory = await ethers.getContractFactory("HeadsUpHoldem");
    holdem = (await HoldemFactory.connect(owner).deploy(vaultAddr)) as unknown as HeadsUpHoldem;
    await holdem.waitForDeployment();
    holdemAddr = await holdem.getAddress();

    for (const addr of [crashAddr, diceAddr, minesAddr, liarsDiceAddr, holdemAddr]) {
      await vault.connect(owner).registerGame(addr, true);
    }

    await cChip.connect(owner).mintHouseLiquidity(vaultAddr, HOUSE_LIQUIDITY);
    await cChip.connect(player1).claimFaucet();
    await cChip.connect(player2).claimFaucet();
    // poorP2 intentionally has 0 cCHIP

    const expiry = (await time.latest()) + 86400;
    await cChip.connect(player1).setOperator(vaultAddr, expiry);
    await cChip.connect(player2).setOperator(vaultAddr, expiry);
    await cChip.connect(poorP2).setOperator(vaultAddr, expiry);
  });

  // =========================================================================
  // 1. SealedCrash EV <= 0.99 across all breakpoints (INV-4.5)
  // =========================================================================
  describe("INV-4.5: SealedCrash EV <= 0.99 across all targetBps ∈ [105, 2000]", function () {
    // Matches SealedCrash._sampleCrashBps() cutoffs on r = randEuint16() % 1000
    function sampleCrashBps(r: number): number {
      let c = 2000;
      if (r < 952) c = 1200;
      if (r < 920) c = 600;
      if (r < 839) c = 350;
      if (r < 723) c = 225;
      if (r < 569) c = 170;
      if (r < 430) c = 135;
      if (r < 282) c = 115;
      if (r < 157) c = 100;
      return c;
    }

    it("proves EV <= 0.99 for every integer targetBps in [105, 2000] (ideal & exact uint16 % 1000)", function () {
      // Precompute exact uint16 % 1000 frequency table (0..65535)
      const exactCounts = new Array<number>(1000).fill(0);
      for (let u = 0; u < 65536; u++) {
        exactCounts[u % 1000]++;
      }

      let maxIdealEv = 0;
      let maxExactEv = 0;

      for (let targetBps = 105; targetBps <= 2000; targetBps++) {
        let idealWins = 0;
        let exactWins = 0;
        for (let r = 0; r < 1000; r++) {
          if (sampleCrashBps(r) >= targetBps) {
            idealWins += 1;
            exactWins += exactCounts[r];
          }
        }
        const evIdeal = (idealWins / 1000) * (targetBps / 100);
        const evExact = (exactWins / 65536) * (targetBps / 100);

        if (evIdeal > maxIdealEv) maxIdealEv = evIdeal;
        if (evExact > maxExactEv) maxExactEv = evExact;

        expect(evIdeal, `Ideal EV > 0.99 at targetBps=${targetBps}`).to.be.lte(0.99);
        expect(evExact, `Exact EV > 0.99 at targetBps=${targetBps}`).to.be.lte(0.99);
      }

      expect(maxIdealEv).to.be.lte(0.99);
      expect(maxExactEv).to.be.lte(0.99);
    });

    it("executes on-chain launch at old +EV targetBps=600 and clamps bets above maxBet()", async function () {
      const maxBet = await crash.maxBet();
      expect(maxBet).to.equal(10_000n * 10n ** 6n);

      // Give player1 25,000 cCHIP and submit a 20,000 cCHIP bet (> maxBet)
      await cChip.connect(owner).mintHouseLiquidity(player1.address, 25_000n * 10n ** 6n);
      const hugeBet = 20_000n * 10n ** 6n;

      const enc = await fhevm
        .createEncryptedInput(crashAddr, player1.address)
        .add64(hugeBet)
        .add16(600)
        .encrypt();

      await crash.connect(player1).launch(enc.handles[0], enc.handles[1], enc.inputProof);
      const [betHandle, , crashHandle] = await crash.getRoundHandles(1n);

      const actualBet = await fhevm.userDecryptEuint(FhevmType.euint64, betHandle, crashAddr, player1);
      expect(actualBet).to.equal(maxBet);

      const pub = await fhevm.publicDecrypt([crashHandle]);
      const crashBps = Number(pub.clearValues[crashHandle as `0x${string}`]);
      expect([100, 115, 135, 170, 225, 350, 600, 1200, 2000]).to.include(crashBps);
    });
  });

  // =========================================================================
  // 2. ConfidentialDice EV <= 0.99 across all target ∈ [5, 95] (INV-4.6)
  // =========================================================================
  describe("INV-4.6: ConfidentialDice EV <= 0.99 across all target ∈ [5, 95]", function () {
    function diceMultBps(winChance: number): number {
      if (winChance <= 10) return 980;
      if (winChance <= 20) return 490;
      if (winChance <= 35) return 280;
      if (winChance <= 50) return 196;
      if (winChance <= 65) return 150;
      if (winChance <= 80) return 122;
      return 103;
    }

    it("proves EV <= 0.99 for every target ∈ [5, 95] and both rollOver modes (ideal & exact uint16 % 100)", function () {
      const exactCounts = new Array<number>(100).fill(0);
      for (let u = 0; u < 65536; u++) {
        exactCounts[u % 100]++;
      }

      for (let target = 5; target <= 95; target++) {
        for (const rollOver of [false, true]) {
          const winChance = rollOver ? 99 - target : target;
          const mult = diceMultBps(winChance);

          const evIdeal = (winChance / 100) * (mult / 100);
          let exactWins = 0;
          for (let res = 0; res < 100; res++) {
            const won = rollOver ? res > target : res < target;
            if (won) exactWins += exactCounts[res];
          }
          const evExact = (exactWins / 65536) * (mult / 100);

          expect(evIdeal, `Ideal EV > 0.99 at target=${target}, rollOver=${rollOver}`).to.be.lte(0.99);
          expect(evExact, `Exact EV > 0.99 at target=${target}, rollOver=${rollOver}`).to.be.lte(0.99);
        }
      }
    });

    it("on-chain: target=95, rollOver=false pays 1.03x (not old +EV 1.08x)", async function () {
      let observedWin = false;
      for (let attempt = 1; attempt <= 10; attempt++) {
        const enc = await fhevm
          .createEncryptedInput(diceAddr, player1.address)
          .add64(STAKE)
          .add8(95)
          .addBool(false)
          .encrypt();

        await dice.connect(player1).roll(enc.handles[0], enc.handles[1], enc.handles[2], enc.inputProof);
        const [, , , resultHandle, wonHandle, payoutHandle] = await dice.getRoundHandles(BigInt(attempt));

        const won = await fhevm.userDecryptEbool(wonHandle, diceAddr, player1);
        const payout = await fhevm.userDecryptEuint(FhevmType.euint64, payoutHandle, diceAddr, player1);
        const pub = await fhevm.publicDecrypt([resultHandle]);
        const resultPlain = Number(pub.clearValues[resultHandle as `0x${string}`]);

        if (resultPlain < 95) {
          expect(won).to.equal(true);
          expect(payout).to.equal((STAKE * 103n) / 100n); // 103 cCHIP, NOT 108 cCHIP
          observedWin = true;
          break;
        } else {
          expect(won).to.equal(false);
          expect(payout).to.equal(0n);
        }
      }
      expect(observedWin, "Expected at least one win at 95% winChance within 10 rolls").to.equal(true);
    });
  });

  // =========================================================================
  // 3. EncryptedMines MAX_BET clamp prevents euint64 wraparound (INV-1.1)
  // =========================================================================
  describe("INV-1.1: EncryptedMines MAX_BET clamp prevents euint64 wraparound", function () {
    it("clamps huge counterexample bet (35,070.722421 cCHIP) to MINES_MAX_BET (3,000 cCHIP) with zero overflow risk", async function () {
      const minesMaxBet = await mines.maxBet();
      expect(minesMaxBet).to.equal(3_000n * 10n ** 6n);

      // Verify algebraic non-overflow at worst-case K=5, safeClicks=20
      const worstMultBps = await mines.getMultiplierBps(5, 20);
      expect(worstMultBps).to.equal(525_987_000n);
      const UINT64_MAX = (1n << 64n) - 1n;
      expect(minesMaxBet * worstMultBps).to.be.lt(UINT64_MAX);

      // Fund player1 with 40,000 cCHIP and attempt the exact INV-1.1 wraparound bet
      await cChip.connect(owner).mintHouseLiquidity(player1.address, 40_000n * 10n ** 6n);
      const balBefore = await decryptBalance(player1);
      const counterexampleBet = 35_070_722_421n; // 35,070.722421 cCHIP

      const enc = await encryptU64(minesAddr, player1, counterexampleBet);
      await mines.connect(player1).startGame(5, enc.handles[0], enc.inputProof);

      // Only MINES_MAX_BET (3,000 cCHIP) was debited, NOT 35,070.722421 cCHIP
      const balAfterStart = await decryptBalance(player1);
      expect(balBefore - balAfterStart).to.equal(minesMaxBet);

      const handles = await mines.getGameHandles(1n);
      const storedBet = await fhevm.userDecryptEuint(FhevmType.euint64, handles.betHandle, minesAddr, player1);
      expect(storedBet).to.equal(minesMaxBet);

      // Cashout immediately (safeClicks=0 -> 1.00x) and confirm exact full refund, no wraparound
      await mines.connect(player1).cashout(1n);
      const balAfterCashout = await decryptBalance(player1);
      expect(balAfterCashout).to.equal(balBefore);
    });
  });

  // =========================================================================
  // 4. PvP Silent-Zero Free-Roll Eliminated (INV-3.2)
  // =========================================================================
  describe("INV-3.2: PvP Silent-Zero Free-Roll eliminated across PvP games", function () {
    it("LiarsDice: underfunded P2 (0 cCHIP) joining P1's 100 cCHIP match refunds P1 100 cCHIP and P2 wins 0", async function () {
      const p1Start = await decryptBalance(player1);
      expect(await decryptBalance(poorP2)).to.equal(0n);

      const encStake = await encryptU64(liarsDiceAddr, player1, STAKE);
      await liarsDice.connect(player1).createMatch(encStake.handles[0], encStake.inputProof, false);
      expect(await decryptBalance(player1)).to.equal(p1Start - STAKE);

      // Underfunded P2 joins -> P1 immediately refunded 100 cCHIP
      await liarsDice.connect(poorP2).joinMatch(1n);
      expect(await decryptBalance(player1)).to.equal(p1Start);
      expect(await decryptBalance(poorP2)).to.equal(0n);

      // Play to settlement: P1 bids impossible 10 sixes, P2 calls Liar and wins the match, but pot == 0
      await liarsDice.connect(player1).placeBid(1n, 10, 6);
      await liarsDice.connect(poorP2).callLiar(1n);

      const handles = await liarsDice.getPublicDecryptHandles(1n);
      const pub = await fhevm.publicDecrypt([...handles]);
      await liarsDice.connect(poorP2).settleMatch(1n, pub.abiEncodedClearValues, pub.decryptionProof);

      expect(await decryptBalance(player1)).to.equal(p1Start);
      expect(await decryptBalance(poorP2)).to.equal(0n);
    });

    it("HeadsUpHoldem: underfunded P2 (0 cCHIP) joining & calling P1's raise refunds P1 and P2 wins 0", async function () {
      const p1Start = await decryptBalance(player1);
      expect(await decryptBalance(poorP2)).to.equal(0n);

      const encAnte = await encryptU64(holdemAddr, player1, STAKE);
      await holdem.connect(player1).createTable(encAnte.handles[0], encAnte.inputProof, false);
      expect(await decryptBalance(player1)).to.equal(p1Start - STAKE);

      // Underfunded P2 joins -> P1 immediately refunded 100 cCHIP ante
      await holdem.connect(poorP2).joinTable(1n);
      expect(await decryptBalance(player1)).to.equal(p1Start);
      expect(await decryptBalance(poorP2)).to.equal(0n);

      // P1 raises 50 cCHIP; underfunded P2 calls with 0 cCHIP -> P1 refunded the unmatched 50 cCHIP raise!
      const raiseAmt = 50n * 10n ** 6n;
      const encRaise = await encryptU64(holdemAddr, player1, raiseAmt);
      await holdem.connect(player1).raise(1n, encRaise.handles[0], encRaise.inputProof);
      expect(await decryptBalance(player1)).to.equal(p1Start - raiseAmt);

      await holdem.connect(poorP2).checkOrCall(1n);
      expect(await decryptBalance(player1)).to.equal(p1Start);
      expect(await decryptBalance(poorP2)).to.equal(0n);

      // Even if P1 folds so P2 "wins" the pot, P2 receives 0 cCHIP
      await holdem.connect(player1).fold(1n);
      expect(await decryptBalance(player1)).to.equal(p1Start);
      expect(await decryptBalance(poorP2)).to.equal(0n);
    });
  });

  // =========================================================================
  // 5. LiarsDice Solo Bot 99.76% Exploit Eliminated (INV-4.7)
  // =========================================================================
  describe("INV-4.7: LiarsDice Solo Bot calls Liar on high bids instead of blindly raising", function () {
    it("placeBid(5, 6) causes Solo Bot to immediately call Liar (never raising to 6x)", async function () {
      const encStake = await encryptU64(liarsDiceAddr, player1, STAKE);
      await liarsDice.connect(player1).createMatch(encStake.handles[0], encStake.inputProof, true);

      await expect(liarsDice.connect(player1).placeBid(1n, 5, 6)).to.emit(liarsDice, "LiarCalled");

      const m = await liarsDice.getMatch(1n);
      expect(m.state).to.equal(3n); // MatchState.ReadyToSettle
      expect(m.lastBidQty).to.equal(5n); // Bot did NOT raise to 6!
      expect(m.lastBidFace).to.equal(6n);
      expect(m.lastBidder).to.equal(player1.address);
      expect(m.challenger).to.equal(ethers.ZeroAddress); // Bot called Liar
    });

    it("placeBid(3, 6) and placeBid(4, 1) also trigger immediate Bot Liar call", async function () {
      // Test (3, 6)
      const enc1 = await encryptU64(liarsDiceAddr, player1, STAKE);
      await liarsDice.connect(player1).createMatch(enc1.handles[0], enc1.inputProof, true);
      await expect(liarsDice.connect(player1).placeBid(1n, 3, 6)).to.emit(liarsDice, "LiarCalled");
      const m1 = await liarsDice.getMatch(1n);
      expect(m1.state).to.equal(3n); // MatchState.ReadyToSettle
      expect(m1.lastBidQty).to.equal(3n);

      // Test (4, 1)
      const enc2 = await encryptU64(liarsDiceAddr, player1, STAKE);
      await liarsDice.connect(player1).createMatch(enc2.handles[0], enc2.inputProof, true);
      await expect(liarsDice.connect(player1).placeBid(2n, 4, 1)).to.emit(liarsDice, "LiarCalled");
      const m2 = await liarsDice.getMatch(2n);
      expect(m2.state).to.equal(3n); // MatchState.ReadyToSettle
      expect(m2.lastBidQty).to.equal(4n);
    });
  });

  // =========================================================================
  // 6. PvP claimTimeout after ACTION_TIMEOUT unlocks escrowed funds (INV-3.3)
  // =========================================================================
  describe("INV-3.3: PvP claimTimeout cleanly unlocks escrowed funds after ACTION_TIMEOUT", function () {
    it("LiarsDice: rejects early timeout, unlocks 200 cCHIP pot to non-stalling player after ACTION_TIMEOUT", async function () {
      const encStake = await encryptU64(liarsDiceAddr, player1, STAKE);
      await liarsDice.connect(player1).createMatch(encStake.handles[0], encStake.inputProof, false);
      await liarsDice.connect(player2).joinMatch(1n);
      await liarsDice.connect(player1).placeBid(1n, 1, 1); // Now currentTurn == player2

      await expect(liarsDice.connect(player1).claimTimeout(1n)).to.be.revertedWithCustomError(
        liarsDice,
        "TimeoutNotReached"
      );

      await time.increase(ACTION_TIMEOUT + 1n);
      await expect(liarsDice.connect(player2).claimTimeout(1n)).to.be.revertedWithCustomError(
        liarsDice,
        "NotAuthorizedPlayer"
      );

      await expect(liarsDice.connect(player1).claimTimeout(1n))
        .to.emit(liarsDice, "TimeoutClaimed")
        .withArgs(1n, player1.address);

      const m = await liarsDice.getMatch(1n);
      expect(m.state).to.equal(4n); // MatchState.Settled
      expect(m.winner).to.equal(player1.address);
      expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT + STAKE);
      expect(await decryptBalance(player2)).to.equal(FAUCET_AMOUNT - STAKE);
    });

    it("HeadsUpHoldem: rejects early timeout, unlocks 200 cCHIP pot to non-stalling P2 after ACTION_TIMEOUT while preserving hole-card privacy", async function () {
      const encAnte = await encryptU64(holdemAddr, player1, STAKE);
      await holdem.connect(player1).createTable(encAnte.handles[0], encAnte.inputProof, false);
      await holdem.connect(player2).joinTable(1n); // currentTurn == player1

      await expect(holdem.connect(player2).claimTimeout(1n)).to.be.revertedWithCustomError(
        holdem,
        "TimeoutNotReached"
      );

      await time.increase(ACTION_TIMEOUT + 1n);
      await expect(holdem.connect(player1).claimTimeout(1n)).to.be.revertedWithCustomError(
        holdem,
        "NotAuthorizedPlayer"
      );

      await expect(holdem.connect(player2).claimTimeout(1n))
        .to.emit(holdem, "TimeoutClaimed")
        .withArgs(1n, player2.address);

      const t = await holdem.getTable(1n);
      expect(t.street).to.equal(7n); // Street.Settled
      expect(t.winner).to.equal(player2.address);
      expect(await decryptBalance(player2)).to.equal(FAUCET_AMOUNT + STAKE);
      expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT - STAKE);

      // Privacy preserved: hole cards are NOT publicly decryptable after timeout forfeit
      const showdownHandles = await holdem.getPublicDecryptHandles(1n);
      let pubFailed = false;
      try {
        await fhevm.publicDecrypt([...showdownHandles]);
      } catch {
        pubFailed = true;
      }
      expect(pubFailed, "Hole cards must stay private after timeout settlement").to.equal(true);
    });
  });
});
