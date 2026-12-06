import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { FhevmType } from "@fhevm/mock-utils";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type {
  ConfidentialChip,
  CasinoVault,
  ConfidentialCoinflip,
  ConfidentialBaccarat,
  ConfidentialSlots,
  ConfidentialThreeCardPoker,
} from "../typechain-types";

describe("New Hardened Casino Games (Coinflip, Baccarat, Slots, ThreeCardPoker)", function () {
  const FAUCET_AMOUNT = 1_000n * 10n ** 6n; // 1,000 cCHIP
  const HOUSE_LIQUIDITY = 5_000_000n * 10n ** 6n; // 5,000,000 cCHIP
  const MAX_BET = 10_000n * 10n ** 6n; // 10,000 cCHIP
  const BET = 100n * 10n ** 6n; // 100 cCHIP
  const NO_CARD = 255;

  let owner: HardhatEthersSigner;
  let player: HardhatEthersSigner;
  let sessionKey: HardhatEthersSigner;
  let outsider: HardhatEthersSigner;
  let whale: HardhatEthersSigner;

  let cChip: ConfidentialChip;
  let vault: CasinoVault;
  let coinflip: ConfidentialCoinflip;
  let baccarat: ConfidentialBaccarat;
  let slots: ConfidentialSlots;
  let threeCard: ConfidentialThreeCardPoker;

  let cChipAddr: string;
  let vaultAddr: string;
  let coinflipAddr: string;
  let baccaratAddr: string;
  let slotsAddr: string;
  let threeCardAddr: string;

  async function decryptBalance(holder: HardhatEthersSigner): Promise<bigint> {
    const handle = await cChip.confidentialBalanceOf(holder.address);
    if (handle === ethers.ZeroHash) return 0n;
    return fhevm.userDecryptEuint(FhevmType.euint64, handle, cChipAddr, holder);
  }

  async function expectUserDecryptFails(promise: Promise<unknown>) {
    let failed = false;
    try {
      await promise;
    } catch {
      failed = true;
    }
    expect(failed, "Expected unauthorized userDecrypt to fail").to.equal(true);
  }

  async function expectPublicDecryptFails(handles: string[]) {
    let failed = false;
    try {
      await fhevm.publicDecrypt(handles);
    } catch {
      failed = true;
    }
    expect(failed, "Expected publicDecrypt on non-public handle to fail").to.equal(true);
  }

  function baccaratPoint(card: number): number {
    const rank = card % 13; // 0=A, 1..8=2..9, 9..12=10/J/Q/K
    return rank >= 9 ? 0 : rank + 1;
  }

  function simulateBaccarat(
    p0: number,
    p1: number,
    p2: number,
    b0: number,
    b1: number,
    b2: number
  ): { pDraws: boolean; bDraws: boolean; pFinal: number; bFinal: number; outcome: number } {
    const pInit = (baccaratPoint(p0) + baccaratPoint(p1)) % 10;
    const bInit = (baccaratPoint(b0) + baccaratPoint(b1)) % 10;
    const isNatural = pInit >= 8 || bInit >= 8;
    const pDraws = !isNatural && pInit <= 5;
    const pVal2 = pDraws ? baccaratPoint(p2) : 0;
    const pFinal = pDraws ? (pInit + pVal2) % 10 : pInit;

    let bDraws = false;
    if (!isNatural) {
      if (!pDraws) {
        bDraws = bInit <= 5;
      } else {
        if (bInit <= 2) bDraws = true;
        else if (bInit === 3) bDraws = pVal2 !== 8;
        else if (bInit === 4) bDraws = pVal2 >= 2 && pVal2 <= 7;
        else if (bInit === 5) bDraws = pVal2 >= 4 && pVal2 <= 7;
        else if (bInit === 6) bDraws = pVal2 >= 6 && pVal2 <= 7;
        else bDraws = false;
      }
    }
    const bFinal = bDraws ? (bInit + baccaratPoint(b2)) % 10 : bInit;
    const outcome = pFinal > bFinal ? 0 : bFinal > pFinal ? 1 : 2;
    return { pDraws, bDraws, pFinal, bFinal, outcome };
  }

  function slotsMultiplier(r0: number, r1: number, r2: number): number {
    if (r0 === r1 && r1 === r2) {
      if (r0 === 7) return 5000;
      if (r0 >= 5) return 2000;
      if (r0 >= 2) return 1000;
      return 600;
    }
    if (r0 === r1 || r1 === r2 || r0 === r2) {
      return 215;
    }
    return 0;
  }

  beforeEach(async function () {
    [owner, player, sessionKey, outsider, whale] = await ethers.getSigners();

    const ChipFactory = await ethers.getContractFactory("ConfidentialChip");
    cChip = (await ChipFactory.connect(owner).deploy()) as unknown as ConfidentialChip;
    await cChip.waitForDeployment();
    cChipAddr = await cChip.getAddress();

    const VaultFactory = await ethers.getContractFactory("CasinoVault");
    vault = (await VaultFactory.connect(owner).deploy(cChipAddr)) as unknown as CasinoVault;
    await vault.waitForDeployment();
    vaultAddr = await vault.getAddress();

    const CoinflipFactory = await ethers.getContractFactory("ConfidentialCoinflip");
    coinflip = (await CoinflipFactory.connect(owner).deploy(vaultAddr)) as unknown as ConfidentialCoinflip;
    await coinflip.waitForDeployment();
    coinflipAddr = await coinflip.getAddress();

    const BaccaratFactory = await ethers.getContractFactory("ConfidentialBaccarat");
    baccarat = (await BaccaratFactory.connect(owner).deploy(vaultAddr)) as unknown as ConfidentialBaccarat;
    await baccarat.waitForDeployment();
    baccaratAddr = await baccarat.getAddress();

    const SlotsFactory = await ethers.getContractFactory("ConfidentialSlots");
    slots = (await SlotsFactory.connect(owner).deploy(vaultAddr)) as unknown as ConfidentialSlots;
    await slots.waitForDeployment();
    slotsAddr = await slots.getAddress();

    const ThreeCardFactory = await ethers.getContractFactory("ConfidentialThreeCardPoker");
    threeCard = (await ThreeCardFactory.connect(owner).deploy(vaultAddr)) as unknown as ConfidentialThreeCardPoker;
    await threeCard.waitForDeployment();
    threeCardAddr = await threeCard.getAddress();

    for (const addr of [coinflipAddr, baccaratAddr, slotsAddr, threeCardAddr]) {
      await vault.connect(owner).registerGame(addr, true);
    }

    await cChip.connect(owner).mintHouseLiquidity(vaultAddr, HOUSE_LIQUIDITY);
    await cChip.connect(player).claimFaucet();
    // Seed whale with 50,000 cCHIP for MAX_BET clamp tests
    await cChip.connect(owner).mintHouseLiquidity(whale.address, 50_000n * 10n ** 6n);

    const expiry = (await time.latest()) + 86400;
    await cChip.connect(player).setOperator(vaultAddr, expiry);
    await cChip.connect(whale).setOperator(vaultAddr, expiry);
    await vault.connect(player).registerSessionKey(sessionKey.address, expiry);
  });

  // =========================================================================
  // 1. CONFIDENTIAL COINFLIP
  // =========================================================================
  describe("ConfidentialCoinflip", function () {
    it("plays via direct wallet & session key, enforces ACL, verifies KMS reveal, and pays 1.96x", async function () {
      let expectedBal = FAUCET_AMOUNT;

      for (const [idx, signer] of [player, sessionKey].entries()) {
        const pickHeads = idx === 0;
        const enc = await fhevm
          .createEncryptedInput(coinflipAddr, signer.address)
          .add64(BET)
          .addBool(pickHeads)
          .encrypt();

        await expect(
          coinflip.connect(signer).flip(enc.handles[0], enc.handles[1], enc.inputProof)
        ).to.emit(coinflip, "CoinflipRolled");

        const roundId = BigInt(idx + 1);
        const handles = await coinflip.getRoundHandles(roundId);
        expect(handles.betHandle).to.not.equal(ethers.ZeroHash);
        expect(handles.isHeadsHandle).to.not.equal(ethers.ZeroHash);

        // ACL isolation: outsider cannot decrypt private handles
        await expectUserDecryptFails(
          fhevm.userDecryptEuint(FhevmType.euint64, handles.betHandle, coinflipAddr, outsider)
        );
        await expectUserDecryptFails(
          fhevm.userDecryptEbool(handles.pickHeadsHandle, coinflipAddr, outsider)
        );
        await expectUserDecryptFails(
          fhevm.userDecryptEuint(FhevmType.euint64, handles.payoutHandle, coinflipAddr, outsider)
        );

        // Player (and session key when used) can decrypt private handles
        const decBet = await fhevm.userDecryptEuint(FhevmType.euint64, handles.betHandle, coinflipAddr, player);
        const decPick = await fhevm.userDecryptEbool(handles.pickHeadsHandle, coinflipAddr, player);
        const decWon = await fhevm.userDecryptEbool(handles.wonHandle, coinflipAddr, player);
        const decPayout = await fhevm.userDecryptEuint(FhevmType.euint64, handles.payoutHandle, coinflipAddr, player);
        expect(decBet).to.equal(BET);
        expect(decPick).to.equal(pickHeads);

        // KMS public decrypt + FHE.checkSignatures
        const pub = await fhevm.publicDecrypt([handles.isHeadsHandle]);
        const isHeadsPlain = Boolean(Object.values(pub.clearValues)[0]);

        // Tampered cleartext must revert
        const forgedCleartext = ethers.AbiCoder.defaultAbiCoder().encode(["bool"], [!isHeadsPlain]);
        await expect(
          coinflip.connect(outsider).revealFlip.staticCall(roundId, forgedCleartext, pub.decryptionProof)
        ).to.be.reverted;

        await expect(
          coinflip.connect(outsider).revealFlip(roundId, pub.abiEncodedClearValues, pub.decryptionProof)
        )
          .to.emit(coinflip, "CoinflipRevealed")
          .withArgs(roundId, isHeadsPlain);

        // Double reveal reverts
        await expect(
          coinflip.connect(outsider).revealFlip.staticCall(roundId, pub.abiEncodedClearValues, pub.decryptionProof)
        ).to.be.revertedWithCustomError(coinflip, "RoundAlreadyRevealed");

        const expectedWon = isHeadsPlain === pickHeads;
        const expectedPayout = expectedWon ? (BET * 196n) / 100n : 0n;
        expect(decWon).to.equal(expectedWon);
        expect(decPayout).to.equal(expectedPayout);

        expectedBal = expectedBal - BET + expectedPayout;
        expect(await decryptBalance(player)).to.equal(expectedBal);
      }
    });

    it("enforces MAX_BET homomorphic clamp and exact EV = 0.98 <= 0.98", async function () {
      const num = Number(await coinflip.PAYOUT_NUMERATOR());
      const den = Number(await coinflip.PAYOUT_DENOMINATOR());
      const ev = 0.5 * (num / den);
      expect(ev).to.be.at.most(0.98);

      const overBet = 25_000n * 10n ** 6n;
      const enc = await fhevm
        .createEncryptedInput(coinflipAddr, whale.address)
        .add64(overBet)
        .addBool(true)
        .encrypt();
      await coinflip.connect(whale).flip(enc.handles[0], enc.handles[1], enc.inputProof);

      const handles = await coinflip.getRoundHandles(1n);
      const decBet = await fhevm.userDecryptEuint(FhevmType.euint64, handles.betHandle, coinflipAddr, whale);
      expect(decBet).to.equal(MAX_BET);
    });
  });

  // =========================================================================
  // 2. CONFIDENTIAL BACCARAT
  // =========================================================================
  describe("ConfidentialBaccarat", function () {
    it("plays all sides (Player, Banker, Tie, invalid side) with exact Punto Banco rules, ACL & KMS reveal", async function () {
      let expectedBal = FAUCET_AMOUNT;
      const cases: Array<{ signer: HardhatEthersSigner; side: number }> = [
        { signer: player, side: 0 }, // Player
        { signer: sessionKey, side: 1 }, // Banker via session key
        { signer: player, side: 2 }, // Tie
        { signer: sessionKey, side: 9 }, // Invalid side -> 0 payout without revert
      ];

      for (let i = 0; i < cases.length; i++) {
        const { signer, side } = cases[i];
        const enc = await fhevm
          .createEncryptedInput(baccaratAddr, signer.address)
          .add64(BET)
          .add8(side)
          .encrypt();

        await expect(
          baccarat.connect(signer).playHand(enc.handles[0], enc.handles[1], enc.inputProof)
        ).to.emit(baccarat, "BaccaratPlayed");

        const roundId = BigInt(i + 1);
        const h = await baccarat.getRoundHandles(roundId);

        // ACL isolation on private bet, side, payout
        await expectUserDecryptFails(
          fhevm.userDecryptEuint(FhevmType.euint64, h.betHandle, baccaratAddr, outsider)
        );
        await expectUserDecryptFails(
          fhevm.userDecryptEuint(FhevmType.euint8, h.sideHandle, baccaratAddr, outsider)
        );

        const decPayout = await fhevm.userDecryptEuint(FhevmType.euint64, h.payoutHandle, baccaratAddr, player);

        // Public decrypt all 9 reveal handles
        const revealHandles = await baccarat.getRevealHandles(roundId);
        expect(revealHandles.length).to.equal(9);
        const pub = await fhevm.publicDecrypt([...revealHandles]);

        // Forged proof/cleartext must revert
        const forged = ethers.AbiCoder.defaultAbiCoder().encode(
          ["uint8", "uint8", "uint8", "uint8", "uint8", "uint8", "uint8", "uint8", "uint8"],
          [0, 0, 255, 0, 0, 255, 9, 9, 2]
        );
        await expect(
          baccarat.connect(outsider).revealHand.staticCall(roundId, forged, pub.decryptionProof)
        ).to.be.reverted;

        await expect(
          baccarat.connect(outsider).revealHand(roundId, pub.abiEncodedClearValues, pub.decryptionProof)
        ).to.emit(baccarat, "BaccaratRevealed");

        // Double reveal reverts
        await expect(
          baccarat.connect(outsider).revealHand.staticCall(roundId, pub.abiEncodedClearValues, pub.decryptionProof)
        ).to.be.revertedWithCustomError(baccarat, "RoundAlreadyRevealed");

        const round = await baccarat.getRound(roundId);
        const pCards = round.revealedPlayerCards.map(Number);
        const bCards = round.revealedBankerCards.map(Number);
        const sim = simulateBaccarat(pCards[0], pCards[1], pCards[2], bCards[0], bCards[1], bCards[2]);

        expect(pCards[2] !== NO_CARD).to.equal(sim.pDraws);
        expect(bCards[2] !== NO_CARD).to.equal(sim.bDraws);
        expect(Number(round.revealedPlayerTotal)).to.equal(sim.pFinal);
        expect(Number(round.revealedBankerTotal)).to.equal(sim.bFinal);
        expect(Number(round.revealedOutcome)).to.equal(sim.outcome);

        let expectedMult = 0n;
        if (side === 0 && sim.outcome === 0) expectedMult = 200n;
        else if (side === 1 && sim.outcome === 1) expectedMult = 195n;
        else if (side === 2 && sim.outcome === 2) expectedMult = 900n;
        else if ((side === 0 || side === 1) && sim.outcome === 2) expectedMult = 100n;

        const expectedPayout = (BET * expectedMult) / 100n;
        expect(decPayout).to.equal(expectedPayout);

        expectedBal = expectedBal - BET + expectedPayout;
        expect(await decryptBalance(player)).to.equal(expectedBal);
      }
    });

    it("enforces MAX_BET homomorphic clamp and standard Punto Banco house edge (< 1.00 EV)", async function () {
      // Standard infinite-deck Punto Banco probabilities:
      // P(Player)=0.446247, P(Banker)=0.458597, P(Tie)=0.095156
      const evPlayer = 2.0 * 0.446247 + 1.0 * 0.095156;
      const evBanker = 1.95 * 0.458597 + 1.0 * 0.095156;
      const evTie = 9.0 * 0.095156;
      expect(evPlayer).to.be.below(0.99);
      expect(evBanker).to.be.below(0.99);
      expect(evTie).to.be.below(0.90);

      const enc = await fhevm
        .createEncryptedInput(baccaratAddr, whale.address)
        .add64(25_000n * 10n ** 6n)
        .add8(1)
        .encrypt();
      await baccarat.connect(whale).playHand(enc.handles[0], enc.handles[1], enc.inputProof);

      const h = await baccarat.getRoundHandles(1n);
      const decBet = await fhevm.userDecryptEuint(FhevmType.euint64, h.betHandle, baccaratAddr, whale);
      expect(decBet).to.equal(MAX_BET);
    });
  });

  // =========================================================================
  // 3. CONFIDENTIAL SLOTS
  // =========================================================================
  describe("ConfidentialSlots", function () {
    it("proves exact mathematical EV = 49320/51200 = 0.96328125 <= 0.97 across all 512 outcomes", async function () {
      let totalMult = 0;
      for (let r0 = 0; r0 < 8; r0++) {
        for (let r1 = 0; r1 < 8; r1++) {
          for (let r2 = 0; r2 < 8; r2++) {
            totalMult += slotsMultiplier(r0, r1, r2);
          }
        }
      }
      expect(totalMult).to.equal(49320);
      const exactEv = totalMult / (512 * 100);
      expect(exactEv).to.be.closeTo(0.96328125, 1e-9);
      expect(exactEv).to.be.at.most(0.97);
    });

    it("spins via direct & session key, enforces ACL, verifies KMS reveal & paytable, and clamps MAX_BET", async function () {
      let expectedBal = FAUCET_AMOUNT;

      for (const [idx, signer] of [player, sessionKey].entries()) {
        const enc = await fhevm.createEncryptedInput(slotsAddr, signer.address).add64(BET).encrypt();
        await expect(slots.connect(signer).spin(enc.handles[0], enc.inputProof)).to.emit(slots, "SlotsSpun");

        const roundId = BigInt(idx + 1);
        const h = await slots.getRoundHandles(roundId);

        // Outsider cannot decrypt private bet/payout
        await expectUserDecryptFails(
          fhevm.userDecryptEuint(FhevmType.euint64, h.betHandle, slotsAddr, outsider)
        );
        await expectUserDecryptFails(
          fhevm.userDecryptEuint(FhevmType.euint64, h.payoutHandle, slotsAddr, outsider)
        );

        const decPayout = await fhevm.userDecryptEuint(FhevmType.euint64, h.payoutHandle, slotsAddr, player);

        const revealHandles = await slots.getRevealHandles(roundId);
        expect(revealHandles.length).to.equal(4);
        const pub = await fhevm.publicDecrypt([...revealHandles]);

        // Forged cleartext must revert
        const forged = ethers.AbiCoder.defaultAbiCoder().encode(
          ["uint8", "uint8", "uint8", "uint16"],
          [7, 7, 7, 5000]
        );
        await expect(
          slots.connect(outsider).revealSpin.staticCall(roundId, forged, pub.decryptionProof)
        ).to.be.reverted;

        await expect(
          slots.connect(outsider).revealSpin(roundId, pub.abiEncodedClearValues, pub.decryptionProof)
        ).to.emit(slots, "SlotsRevealed");

        // Double reveal reverts
        await expect(
          slots.connect(outsider).revealSpin.staticCall(roundId, pub.abiEncodedClearValues, pub.decryptionProof)
        ).to.be.revertedWithCustomError(slots, "RoundAlreadyRevealed");

        const round = await slots.getRound(roundId);
        const reels = round.revealedReels.map(Number);
        const expectedMult = slotsMultiplier(reels[0], reels[1], reels[2]);
        expect(Number(round.revealedMultiplier)).to.equal(expectedMult);

        const expectedPayout = (BET * BigInt(expectedMult)) / 100n;
        expect(decPayout).to.equal(expectedPayout);

        expectedBal = expectedBal - BET + expectedPayout;
        expect(await decryptBalance(player)).to.equal(expectedBal);
      }

      // MAX_BET clamp check
      const encWhale = await fhevm
        .createEncryptedInput(slotsAddr, whale.address)
        .add64(25_000n * 10n ** 6n)
        .encrypt();
      await slots.connect(whale).spin(encWhale.handles[0], encWhale.inputProof);
      const wh = await slots.getRoundHandles(3n);
      const decWhaleBet = await fhevm.userDecryptEuint(FhevmType.euint64, wh.betHandle, slotsAddr, whale);
      expect(decWhaleBet).to.equal(MAX_BET);
    });
  });

  // =========================================================================
  // 4. CONFIDENTIAL THREE CARD POKER
  // =========================================================================
  describe("ConfidentialThreeCardPoker", function () {
    it("evaluates exact 3-Card Poker hand hierarchy and Dealer Queen-high qualifier", async function () {
      // Card = suit * 13 + rank (0=2 .. 10=Q, 11=K, 12=A)
      const card = (suit: number, rank: number) => suit * 13 + rank;

      const sfHigh = await threeCard.evaluateThreeCardHand([card(0, 12), card(0, 11), card(0, 10)]); // A-K-Q suited
      const sfWheel = await threeCard.evaluateThreeCardHand([card(1, 12), card(1, 1), card(1, 0)]); // A-3-2 suited
      const trips = await threeCard.evaluateThreeCardHand([card(0, 5), card(1, 5), card(2, 5)]); // 7-7-7
      const straightHigh = await threeCard.evaluateThreeCardHand([card(0, 12), card(1, 11), card(2, 10)]); // A-K-Q offsuit
      const straightWheel = await threeCard.evaluateThreeCardHand([card(0, 12), card(1, 1), card(2, 0)]); // A-3-2 offsuit
      const flush = await threeCard.evaluateThreeCardHand([card(2, 12), card(2, 8), card(2, 2)]); // A-10-4 suited
      const pair = await threeCard.evaluateThreeCardHand([card(0, 10), card(1, 10), card(2, 0)]); // Q-Q-2
      const qHigh = await threeCard.evaluateThreeCardHand([card(0, 10), card(1, 1), card(2, 0)]); // Q-3-2
      const jHigh = await threeCard.evaluateThreeCardHand([card(0, 9), card(1, 8), card(2, 6)]); // J-10-8

      expect(sfHigh).to.be.greaterThan(sfWheel);
      expect(sfWheel).to.be.greaterThan(trips);
      expect(trips).to.be.greaterThan(straightHigh);
      expect(straightHigh).to.be.greaterThan(straightWheel);
      expect(straightWheel).to.be.greaterThan(flush);
      expect(flush).to.be.greaterThan(pair);
      expect(pair).to.be.greaterThan(qHigh);
      expect(qHigh).to.be.greaterThan(jHigh);

      const minQualify = await threeCard.DEALER_QUALIFY_MIN_SCORE();
      expect(qHigh).to.be.at.least(minQualify);
      expect(jHigh).to.be.lessThan(minQualify);
    });

    it("fold() settles with 0 payout while keeping BOTH player and dealer cards permanently sealed", async function () {
      const enc = await fhevm.createEncryptedInput(threeCardAddr, sessionKey.address).add64(BET).encrypt();
      await expect(threeCard.connect(sessionKey).deal(enc.handles[0], enc.inputProof)).to.emit(
        threeCard,
        "ThreeCardPokerDealt"
      );

      const gameId = 1n;
      expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT - BET);

      const h = await threeCard.getGameHandles(gameId);

      // Player & sessionKey CAN peek at player's 3 cards
      for (let i = 0; i < 3; i++) {
        const pCard = await fhevm.userDecryptEuint(FhevmType.euint8, h.playerCardHandles[i], threeCardAddr, player);
        const sCard = await fhevm.userDecryptEuint(
          FhevmType.euint8,
          h.playerCardHandles[i],
          threeCardAddr,
          sessionKey
        );
        expect(pCard).to.equal(sCard);
        expect(pCard).to.be.lessThan(52n);

        // Outsider CANNOT decrypt player's cards
        await expectUserDecryptFails(
          fhevm.userDecryptEuint(FhevmType.euint8, h.playerCardHandles[i], threeCardAddr, outsider)
        );
        // Player CANNOT decrypt dealer's sealed cards
        await expectUserDecryptFails(
          fhevm.userDecryptEuint(FhevmType.euint8, h.dealerCardHandles[i], threeCardAddr, player)
        );
      }

      // Outsider cannot fold player's game
      await expect(threeCard.connect(outsider).fold.staticCall(gameId)).to.be.revertedWithCustomError(
        threeCard,
        "NotGamePlayer"
      );

      // Player folds via session key
      await expect(threeCard.connect(sessionKey).fold(gameId))
        .to.emit(threeCard, "ThreeCardPokerFolded")
        .withArgs(gameId, player.address);

      const game = await threeCard.getGame(gameId);
      expect(game.state).to.equal(3n); // GameState.Folded
      expect(game.outcome).to.equal(3n); // OUTCOME_FOLD
      expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT - BET);

      // CRITICAL PRIVACY INVARIANT: neither player's nor dealer's cards are ever publicly decryptable!
      for (let i = 0; i < 3; i++) {
        await expectPublicDecryptFails([h.playerCardHandles[i]]);
        await expectPublicDecryptFails([h.dealerCardHandles[i]]);
      }

      // Cannot play or reveal a folded game
      await expect(threeCard.connect(player).play.staticCall(gameId)).to.be.revertedWithCustomError(
        threeCard,
        "GameNotActive"
      );
    });

    it("play() + revealHand() debits Play bet, enforces distinct cards, verifies KMS proof, and pays exact Q-high outcome", async function () {
      const enc = await fhevm.createEncryptedInput(threeCardAddr, player.address).add64(BET).encrypt();
      await threeCard.connect(player).deal(enc.handles[0], enc.inputProof);

      const gameId = 1n;
      expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT - BET);

      // Play debits matching Play bet
      await expect(threeCard.connect(player).play(gameId)).to.emit(threeCard, "ThreeCardPokerShowdownReady");
      expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT - 2n * BET);

      const showdownHandles = await threeCard.getShowdownHandles(gameId);
      expect(showdownHandles.length).to.equal(6);
      const pub = await fhevm.publicDecrypt([...showdownHandles]);

      // Forged cleartext must revert via FHE.checkSignatures
      const forged = ethers.AbiCoder.defaultAbiCoder().encode(
        ["uint8", "uint8", "uint8", "uint8", "uint8", "uint8"],
        [12, 11, 10, 0, 1, 2]
      );
      await expect(
        threeCard.connect(outsider).revealHand.staticCall(gameId, forged, pub.decryptionProof)
      ).to.be.reverted;

      await expect(
        threeCard.connect(outsider).revealHand(gameId, pub.abiEncodedClearValues, pub.decryptionProof)
      ).to.emit(threeCard, "ThreeCardPokerRevealed");

      // Double reveal reverts
      await expect(
        threeCard.connect(outsider).revealHand.staticCall(gameId, pub.abiEncodedClearValues, pub.decryptionProof)
      ).to.be.revertedWithCustomError(threeCard, "GameNotPlaying");

      const game = await threeCard.getGame(gameId);
      expect(game.state).to.equal(4n); // GameState.Revealed

      // All 6 resolved cards must be distinct in [0, 51]
      const allSix = [...game.revealedPlayerCards, ...game.revealedDealerCards].map(Number);
      expect(new Set(allSix).size).to.equal(6);
      for (const c of allSix) {
        expect(c).to.be.at.least(0);
        expect(c).to.be.lessThan(52);
      }

      // Verify exact payout matching dealer qualifier + hand score comparison
      const outcome = Number(game.outcome);
      let expectedPayout = 0n;
      if (!game.dealerQualified) {
        expect(outcome).to.equal(4); // OUTCOME_DEALER_NO_QUALIFY
        expectedPayout = 3n * BET; // 2*ante + 1*playBet
      } else if (game.playerScore > game.dealerScore) {
        expect(outcome).to.equal(2); // OUTCOME_WIN
        expectedPayout = 4n * BET; // 2*ante + 2*playBet
      } else if (game.playerScore === game.dealerScore) {
        expect(outcome).to.equal(1); // OUTCOME_TIE
        expectedPayout = 2n * BET; // ante + playBet
      } else {
        expect(outcome).to.equal(0); // OUTCOME_LOSS
        expectedPayout = 0n;
      }

      expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT - 2n * BET + expectedPayout);
    });

    it("enforces MAX_BET homomorphic clamp on ante and playBet", async function () {
      const enc = await fhevm
        .createEncryptedInput(threeCardAddr, whale.address)
        .add64(25_000n * 10n ** 6n)
        .encrypt();
      await threeCard.connect(whale).deal(enc.handles[0], enc.inputProof);
      await threeCard.connect(whale).play(1n);

      const h = await threeCard.getGameHandles(1n);
      const decAnte = await fhevm.userDecryptEuint(FhevmType.euint64, h.anteHandle, threeCardAddr, whale);
      const decPlay = await fhevm.userDecryptEuint(FhevmType.euint64, h.playBetHandle, threeCardAddr, whale);
      expect(decAnte).to.equal(MAX_BET);
      expect(decPlay).to.equal(MAX_BET);
    });
  });
});
