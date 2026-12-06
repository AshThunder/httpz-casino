import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { FhevmType } from "@fhevm/mock-utils";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type {
  ConfidentialChip,
  CasinoVault,
  ConfidentialPlinko,
  ConfidentialHiLo,
  ConfidentialKeno,
} from "../typechain-types";

describe("Extra Hardened Casino Games (Plinko, HiLo, Keno)", function () {
  const HOUSE_LIQUIDITY = 5_000_000n * 10n ** 6n;
  const DEFAULT_MAX_BET = 10_000n * 10n ** 6n;
  const THREE_K_MAX_BET = 3_000n * 10n ** 6n;
  const BET = 100n * 10n ** 6n;

  let owner: HardhatEthersSigner;
  let player: HardhatEthersSigner;
  let sessionKey: HardhatEthersSigner;
  let outsider: HardhatEthersSigner;
  let whale: HardhatEthersSigner;

  let cChip: ConfidentialChip;
  let vault: CasinoVault;
  let plinko: ConfidentialPlinko;
  let hilo: ConfidentialHiLo;
  let keno: ConfidentialKeno;

  let cChipAddr: string;
  let vaultAddr: string;
  let plinkoAddr: string;
  let hiloAddr: string;
  let kenoAddr: string;

  function popcount(n: number): number {
    let x = n >>> 0;
    let c = 0;
    while (x !== 0) {
      c += x & 1;
      x >>>= 1;
    }
    return c;
  }

  function nCr(n: number, r: number): number {
    if (r < 0 || r > n) return 0;
    let num = 1;
    let den = 1;
    for (let i = 0; i < r; i++) {
      num *= n - i;
      den *= i + 1;
    }
    return Math.round(num / den);
  }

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

  async function encryptBet(gameAddr: string, signer: HardhatEthersSigner, amount: bigint) {
    return fhevm.createEncryptedInput(gameAddr, signer.address).add64(amount).encrypt();
  }

  async function encryptPlinko(gameAddr: string, signer: HardhatEthersSigner, amount: bigint, risk: number) {
    return fhevm.createEncryptedInput(gameAddr, signer.address).add64(amount).add8(risk).encrypt();
  }

  async function encryptKeno(gameAddr: string, signer: HardhatEthersSigner, amount: bigint, pickMask: number) {
    return fhevm.createEncryptedInput(gameAddr, signer.address).add64(amount).add32(pickMask).encrypt();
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

    const PlinkoFactory = await ethers.getContractFactory("ConfidentialPlinko");
    plinko = (await PlinkoFactory.connect(owner).deploy(vaultAddr)) as unknown as ConfidentialPlinko;
    await plinko.waitForDeployment();
    plinkoAddr = await plinko.getAddress();

    const HiLoFactory = await ethers.getContractFactory("ConfidentialHiLo");
    hilo = (await HiLoFactory.connect(owner).deploy(vaultAddr)) as unknown as ConfidentialHiLo;
    await hilo.waitForDeployment();
    hiloAddr = await hilo.getAddress();

    const KenoFactory = await ethers.getContractFactory("ConfidentialKeno");
    keno = (await KenoFactory.connect(owner).deploy(vaultAddr)) as unknown as ConfidentialKeno;
    await keno.waitForDeployment();
    kenoAddr = await keno.getAddress();

    for (const addr of [plinkoAddr, hiloAddr, kenoAddr]) {
      await vault.connect(owner).registerGame(addr, true);
    }

    await cChip.connect(owner).mintHouseLiquidity(vaultAddr, HOUSE_LIQUIDITY);
    await cChip.connect(player).claimFaucet();
    await cChip.connect(owner).mintHouseLiquidity(whale.address, 50_000n * 10n ** 6n);

    const operatorUntil = (await time.latest()) + 86_400;
    await cChip.connect(player).setOperator(vaultAddr, operatorUntil);
    await cChip.connect(whale).setOperator(vaultAddr, operatorUntil);
  });

  // =========================================================================
  // 1. ConfidentialPlinko
  // =========================================================================
  describe("ConfidentialPlinko", function () {
    it("proves exact binomial EV <= 0.98 across all 3 risk tiers", async function () {
      expect(await plinko.maxBet()).to.equal(DEFAULT_MAX_BET);

      const expectedSums = [25060, 25000, 25040];
      for (let risk = 0; risk <= 2; risk++) {
        let weightedSum = 0;
        for (let pathBits = 0; pathBits < 256; pathBits++) {
          const bucket = popcount(pathBits);
          const multBps = Number(await plinko.getMultiplierBps(risk, bucket));
          weightedSum += multBps;
        }
        expect(weightedSum).to.equal(expectedSums[risk]);
        const ev = weightedSum / (256 * 100);
        expect(ev).to.be.lte(0.98);
        expect(ev).to.be.gte(0.97);
      }

      await expect(plinko.getMultiplierBps(3, 0)).to.be.revertedWithCustomError(plinko, "InvalidRisk");
      await expect(plinko.getMultiplierBps(0, 9)).to.be.revertedWithCustomError(plinko, "InvalidBucket");
    });

    it("drops across Low, Medium, and High risk tiers with exact popcount, payout, and KMS reveal", async function () {
      for (const risk of [0, 1, 2]) {
        const beforeBal = await decryptBalance(player);
        const enc = await encryptPlinko(plinkoAddr, player, BET, risk);

        await expect(plinko.connect(player).drop(enc.handles[0], enc.handles[1], enc.inputProof)).to.emit(
          plinko,
          "PlinkoDropped"
        );

        const roundId = await plinko.latestRoundOf(player.address);
        const handles = await plinko.getRoundHandles(roundId);
        const revealHandles = await plinko.getRevealHandles(roundId);

        const dec = await fhevm.publicDecrypt([...revealHandles]);
        const pathBits = Number(dec.clearValues[revealHandles[0]]);
        const bucket = Number(dec.clearValues[revealHandles[1]]);
        const multBps = Number(dec.clearValues[revealHandles[2]]);

        expect(bucket).to.equal(popcount(pathBits));
        expect(multBps).to.equal(Number(await plinko.getMultiplierBps(risk, bucket)));

        const expectedPayout = (BET * BigInt(multBps)) / 100n;
        const afterBal = await decryptBalance(player);
        expect(afterBal).to.equal(beforeBal - BET + expectedPayout);

        await expect(plinko.connect(outsider).revealDrop(roundId, dec.abiEncodedClearValues, dec.decryptionProof))
          .to.emit(plinko, "PlinkoRevealed")
          .withArgs(roundId, pathBits, bucket, multBps);

        await expect(
          plinko.connect(outsider).revealDrop(roundId, dec.abiEncodedClearValues, dec.decryptionProof)
        ).to.be.revertedWithCustomError(plinko, "RoundAlreadyRevealed");

        // Outsider cannot userDecrypt private bet or payout handles
        await expectUserDecryptFails(
          fhevm.userDecryptEuint(FhevmType.euint64, handles.betHandle, plinkoAddr, outsider)
        );
      }
    });

    it("homomorphically clamps out-of-range risk > 2 to High risk (2)", async function () {
      const beforeBal = await decryptBalance(player);
      const enc = await encryptPlinko(plinkoAddr, player, BET, 99);
      await plinko.connect(player).drop(enc.handles[0], enc.handles[1], enc.inputProof);

      const roundId = await plinko.latestRoundOf(player.address);
      const handles = await plinko.getRoundHandles(roundId);
      const clampedRisk = await fhevm.userDecryptEuint(FhevmType.euint8, handles.riskHandle, plinkoAddr, player);
      expect(clampedRisk).to.equal(2n);

      const revealHandles = await plinko.getRevealHandles(roundId);
      const dec = await fhevm.publicDecrypt([...revealHandles]);
      const bucket = Number(dec.clearValues[revealHandles[1]]);
      const multBps = Number(dec.clearValues[revealHandles[2]]);
      expect(multBps).to.equal(Number(await plinko.getMultiplierBps(2, bucket)));

      const afterBal = await decryptBalance(player);
      expect(afterBal).to.equal(beforeBal - BET + (BET * BigInt(multBps)) / 100n);
    });

    it("enforces DEFAULT_MAX_BET clamp on whale bets and supports session-key drops", async function () {
      // Whale bet clamp
      const whaleBefore = await decryptBalance(whale);
      const hugeBet = 25_000n * 10n ** 6n;
      const encWhale = await encryptPlinko(plinkoAddr, whale, hugeBet, 1);
      await plinko.connect(whale).drop(encWhale.handles[0], encWhale.handles[1], encWhale.inputProof);

      const whaleRoundId = await plinko.latestRoundOf(whale.address);
      const whaleHandles = await plinko.getRoundHandles(whaleRoundId);
      const actualBet = await fhevm.userDecryptEuint(FhevmType.euint64, whaleHandles.betHandle, plinkoAddr, whale);
      expect(actualBet).to.equal(DEFAULT_MAX_BET);

      const revealHandles = await plinko.getRevealHandles(whaleRoundId);
      const dec = await fhevm.publicDecrypt([...revealHandles]);
      const multBps = BigInt(dec.clearValues[revealHandles[2]]);
      const whaleAfter = await decryptBalance(whale);
      expect(whaleAfter).to.equal(whaleBefore - DEFAULT_MAX_BET + (DEFAULT_MAX_BET * multBps) / 100n);

      // Session-key drop
      const expiry = (await time.latest()) + 3600;
      await vault.connect(player).registerSessionKey(sessionKey.address, expiry);

      const playerBefore = await decryptBalance(player);
      const encSess = await encryptPlinko(plinkoAddr, sessionKey, BET, 0);
      await plinko.connect(sessionKey).drop(encSess.handles[0], encSess.handles[1], encSess.inputProof);

      const sessRoundId = await plinko.latestRoundOf(player.address);
      const sessHandles = await plinko.getRoundHandles(sessRoundId);
      expect(sessHandles.player).to.equal(player.address);

      const sessBetOwner = await fhevm.userDecryptEuint(FhevmType.euint64, sessHandles.betHandle, plinkoAddr, player);
      const sessBetKey = await fhevm.userDecryptEuint(FhevmType.euint64, sessHandles.betHandle, plinkoAddr, sessionKey);
      expect(sessBetOwner).to.equal(BET);
      expect(sessBetKey).to.equal(BET);

      const sessReveal = await plinko.getRevealHandles(sessRoundId);
      const sessDec = await fhevm.publicDecrypt([...sessReveal]);
      const sessMult = BigInt(sessDec.clearValues[sessReveal[2]]);
      expect(await decryptBalance(player)).to.equal(playerBefore - BET + (BET * sessMult) / 100n);
    });

    it("rejects tampered cleartext in revealDrop", async function () {
      const enc = await encryptPlinko(plinkoAddr, player, BET, 0);
      await plinko.connect(player).drop(enc.handles[0], enc.handles[1], enc.inputProof);
      const roundId = await plinko.latestRoundOf(player.address);
      const revealHandles = await plinko.getRevealHandles(roundId);
      const dec = await fhevm.publicDecrypt([...revealHandles]);

      const fakeCleartexts = ethers.AbiCoder.defaultAbiCoder().encode(["uint8", "uint8", "uint16"], [255, 8, 500]);
      await expect(plinko.revealDrop(roundId, fakeCleartexts, dec.decryptionProof)).to.be.reverted;
    });
  });

  // =========================================================================
  // 2. ConfidentialHiLo
  // =========================================================================
  describe("ConfidentialHiLo", function () {
    it("proves exact optimal-side EV <= 0.98 for every streak 1..8 and maxBet == 3,000 cCHIP", async function () {
      expect(await hilo.maxBet()).to.equal(THREE_K_MAX_BET);
      expect(await hilo.getMultiplierBps(0)).to.equal(10_000n);

      // Optimal single-step win probability under strict gt/lt: 120 / 169
      const pOpt = 120 / 169;
      for (let streak = 1; streak <= 8; streak++) {
        const multBps = Number(await hilo.getMultiplierBps(streak));
        const ev = Math.pow(pOpt, streak) * (multBps / 10_000);
        expect(ev, `EV at streak ${streak}`).to.be.lte(0.98);
        expect(ev, `EV at streak ${streak}`).to.be.gte(0.97);
      }

      await expect(hilo.getMultiplierBps(9)).to.be.revertedWithCustomError(hilo, "InvalidStreak");
    });

    it("plays full hidden-card streak, enforces ACL privacy pre-cashout, settles, and verifies KMS reveal", async function () {
      const beforeBal = await decryptBalance(player);
      const enc = await encryptBet(hiloAddr, player, BET);
      await expect(hilo.connect(player).startGame(enc.handles[0], enc.inputProof)).to.emit(hilo, "HiLoStarted");

      const gameId = await hilo.latestGameOf(player.address);
      let handles = await hilo.getGameHandles(gameId);

      // Cashout at streak 0 is disallowed (prevents Ace-fishing refunds)
      await expect(hilo.connect(player).cashout(gameId)).to.be.revertedWithCustomError(hilo, "NoGuessesMade");

      // Outsider cannot decrypt player's starting card, nor is it publicly decryptable yet
      await expectUserDecryptFails(
        fhevm.userDecryptEuint(FhevmType.euint8, handles.currentCardHandle, hiloAddr, outsider)
      );
      await expectPublicDecryptFails([handles.isAliveHandle, handles.currentCardHandle]);

      // Player decrypts their starting card and makes 3 optimal guesses
      let expectedAlive = true;
      let curCard = Number(
        await fhevm.userDecryptEuint(FhevmType.euint8, handles.currentCardHandle, hiloAddr, player)
      );
      expect(curCard).to.be.lt(52);

      for (let step = 1; step <= 3; step++) {
        const curRank = curCard % 13;
        const guessHigher = curRank <= 6; // Optimal side for strict gt/lt
        await expect(hilo.connect(player).guess(gameId, guessHigher)).to.emit(hilo, "HiLoGuessed");

        handles = await hilo.getGameHandles(gameId);
        expect(handles.streak).to.equal(step);

        const nextCard = Number(
          await fhevm.userDecryptEuint(FhevmType.euint8, handles.currentCardHandle, hiloAddr, player)
        );
        const nextRank = nextCard % 13;
        const stepWin = guessHigher ? nextRank > curRank : nextRank < curRank;
        expectedAlive = expectedAlive && stepWin;

        const decryptedAlive = await fhevm.userDecryptEbool(handles.isAliveHandle, hiloAddr, player);
        expect(decryptedAlive).to.equal(expectedAlive);
        curCard = nextCard;
      }

      // Outsider cannot cashout or guess
      await expect(hilo.connect(outsider).guess(gameId, true)).to.be.revertedWithCustomError(hilo, "NotGamePlayer");
      await expect(hilo.connect(outsider).cashout(gameId)).to.be.revertedWithCustomError(hilo, "NotGamePlayer");

      // Cashout
      const multBps = await hilo.getMultiplierBps(3);
      await expect(hilo.connect(player).cashout(gameId)).to.emit(hilo, "HiLoCashedOut");

      const expectedPayout = expectedAlive ? (BET * multBps) / 10_000n : 0n;
      const afterBal = await decryptBalance(player);
      expect(afterBal).to.equal(beforeBal - BET + expectedPayout);

      // Reveal via KMS checkSignatures
      const revealHandles = await hilo.getRevealHandles(gameId);
      const dec = await fhevm.publicDecrypt([...revealHandles]);
      const survived = Boolean(dec.clearValues[revealHandles[0]]);
      const finalCard = Number(dec.clearValues[revealHandles[1]]);
      expect(survived).to.equal(expectedAlive);
      expect(finalCard).to.equal(curCard);

      await expect(hilo.connect(outsider).revealGame(gameId, dec.abiEncodedClearValues, dec.decryptionProof))
        .to.emit(hilo, "HiLoRevealed")
        .withArgs(gameId, survived, finalCard);

      await expect(
        hilo.connect(outsider).revealGame(gameId, dec.abiEncodedClearValues, dec.decryptionProof)
      ).to.be.revertedWithCustomError(hilo, "GameNotSettled");
    });

    it("caps guesses at MAX_STREAK (8), clamps HILO_MAX_BET, and supports session keys", async function () {
      // MAX_STREAK guard
      const enc = await encryptBet(hiloAddr, player, BET);
      await hilo.connect(player).startGame(enc.handles[0], enc.inputProof);
      const gameId = await hilo.latestGameOf(player.address);
      for (let i = 0; i < 8; i++) {
        await hilo.connect(player).guess(gameId, true);
      }
      await expect(hilo.connect(player).guess(gameId, true)).to.be.revertedWithCustomError(hilo, "MaxStreakReached");
      await hilo.connect(player).cashout(gameId);

      // Whale clamp to 3,000 cCHIP
      const encWhale = await encryptBet(hiloAddr, whale, 15_000n * 10n ** 6n);
      await hilo.connect(whale).startGame(encWhale.handles[0], encWhale.inputProof);
      const whaleGameId = await hilo.latestGameOf(whale.address);
      const whaleHandles = await hilo.getGameHandles(whaleGameId);
      const whaleBet = await fhevm.userDecryptEuint(FhevmType.euint64, whaleHandles.betHandle, hiloAddr, whale);
      expect(whaleBet).to.equal(THREE_K_MAX_BET);

      // Session-key play
      const expiry = (await time.latest()) + 3600;
      await vault.connect(player).registerSessionKey(sessionKey.address, expiry);
      const encSess = await encryptBet(hiloAddr, sessionKey, BET);
      await hilo.connect(sessionKey).startGame(encSess.handles[0], encSess.inputProof);
      const sessGameId = await hilo.latestGameOf(player.address);
      const sessHandles = await hilo.getGameHandles(sessGameId);
      expect(sessHandles.player).to.equal(player.address);

      // Both owner and sessionKey can decrypt currentCard
      const cOwner = await fhevm.userDecryptEuint(FhevmType.euint8, sessHandles.currentCardHandle, hiloAddr, player);
      const cKey = await fhevm.userDecryptEuint(FhevmType.euint8, sessHandles.currentCardHandle, hiloAddr, sessionKey);
      expect(cOwner).to.equal(cKey);

      await hilo.connect(sessionKey).guess(sessGameId, Number(cKey) % 13 <= 6);
      await hilo.connect(sessionKey).cashout(sessGameId);
    });
  });

  // =========================================================================
  // 3. ConfidentialKeno
  // =========================================================================
  describe("ConfidentialKeno", function () {
    it("proves exact hypergeometric EV <= 0.97 for all pickCount in 1..5 and maxBet == 3,000 cCHIP", async function () {
      expect(await keno.maxBet()).to.equal(THREE_K_MAX_BET);

      const totalDraws = nCr(25, 5); // 53,130
      expect(totalDraws).to.equal(53_130);

      for (let k = 1; k <= 5; k++) {
        let countSum = 0;
        let weightedMult = 0;
        for (let h = 0; h <= k; h++) {
          const ways = nCr(k, h) * nCr(25 - k, 5 - h);
          const multBps = Number(await keno.getMultiplierBps(k, h));
          countSum += ways;
          weightedMult += ways * multBps;
        }
        expect(countSum).to.equal(totalDraws);
        const ev = weightedMult / (totalDraws * 100);
        expect(ev, `Keno EV for pickCount=${k}`).to.be.lte(0.97);
        expect(ev, `Keno EV for pickCount=${k}`).to.be.gte(0.95);
      }

      await expect(keno.getMultiplierBps(0, 0)).to.be.revertedWithCustomError(keno, "InvalidPickCount");
      await expect(keno.getMultiplierBps(6, 0)).to.be.revertedWithCustomError(keno, "InvalidPickCount");
      await expect(keno.getMultiplierBps(2, 3)).to.be.revertedWithCustomError(keno, "InvalidHits");
    });

    it("plays all pickCounts 1..5 with exact 5-tile distinct draws, hits, payout, and KMS reveal", async function () {
      const masks = [
        0b00001, // 1 bit
        0b00101, // 2 bits
        0b10101, // 3 bits
        0b11011, // 4 bits
        (1 << 0) | (1 << 6) | (1 << 12) | (1 << 18) | (1 << 24), // 5 bits including top tile 24
      ];

      for (let k = 1; k <= 5; k++) {
        const pickMask = masks[k - 1];
        const beforeBal = await decryptBalance(player);
        const enc = await encryptKeno(kenoAddr, player, BET, pickMask);

        await expect(keno.connect(player).play(k, enc.handles[0], enc.handles[1], enc.inputProof)).to.emit(
          keno,
          "KenoPlayed"
        );

        const roundId = await keno.latestRoundOf(player.address);
        const handles = await keno.getRoundHandles(roundId);
        const revealHandles = await keno.getRevealHandles(roundId);

        const dec = await fhevm.publicDecrypt([...revealHandles]);
        const drawMask = Number(dec.clearValues[revealHandles[0]]);
        const hits = Number(dec.clearValues[revealHandles[1]]);

        // Draw must have exactly 5 distinct bits within 0..24
        expect(drawMask & ~((1 << 25) - 1)).to.equal(0);
        expect(popcount(drawMask)).to.equal(5);
        expect(hits).to.equal(popcount(pickMask & drawMask));

        const validPick = await fhevm.userDecryptEbool(handles.validPickHandle, kenoAddr, player);
        expect(validPick).to.equal(true);

        const expectedMult = await keno.getMultiplierBps(k, hits);
        const expectedPayout = (BET * expectedMult) / 100n;
        const afterBal = await decryptBalance(player);
        expect(afterBal).to.equal(beforeBal - BET + expectedPayout);

        await expect(keno.connect(outsider).revealKeno(roundId, dec.abiEncodedClearValues, dec.decryptionProof))
          .to.emit(keno, "KenoRevealed")
          .withArgs(roundId, drawMask, hits);

        await expect(
          keno.connect(outsider).revealKeno(roundId, dec.abiEncodedClearValues, dec.decryptionProof)
        ).to.be.revertedWithCustomError(keno, "RoundAlreadyRevealed");

        // Outsider cannot decrypt pickMask or payout
        await expectUserDecryptFails(
          fhevm.userDecryptEuint(FhevmType.euint32, handles.pickMaskHandle, kenoAddr, outsider)
        );
      }
    });

    it("zeros payout when player forges extra or fewer bits in pickMask", async function () {
      // Attack 1: claim pickCount = 1 but set all 25 bits (guaranteed 5 hits if unguarded!)
      const before1 = await decryptBalance(player);
      const forgedAll = (1 << 25) - 1;
      const enc1 = await encryptKeno(kenoAddr, player, BET, forgedAll);
      await keno.connect(player).play(1, enc1.handles[0], enc1.handles[1], enc1.inputProof);

      const round1 = await keno.latestRoundOf(player.address);
      const h1 = await keno.getRoundHandles(round1);
      expect(await fhevm.userDecryptEbool(h1.validPickHandle, kenoAddr, player)).to.equal(false);
      expect(await fhevm.userDecryptEuint(FhevmType.euint16, h1.multBpsHandle, kenoAddr, player)).to.equal(0n);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, h1.payoutHandle, kenoAddr, player)).to.equal(0n);
      expect(await decryptBalance(player)).to.equal(before1 - BET);

      // Attack 2: claim pickCount = 3 but set only 2 bits
      const before2 = await decryptBalance(player);
      const enc2 = await encryptKeno(kenoAddr, player, BET, 0b11);
      await keno.connect(player).play(3, enc2.handles[0], enc2.handles[1], enc2.inputProof);

      const round2 = await keno.latestRoundOf(player.address);
      const h2 = await keno.getRoundHandles(round2);
      expect(await fhevm.userDecryptEbool(h2.validPickHandle, kenoAddr, player)).to.equal(false);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, h2.payoutHandle, kenoAddr, player)).to.equal(0n);
      expect(await decryptBalance(player)).to.equal(before2 - BET);

      // High bits >= 25 are masked off cleanly before popcount validation
      const maskedPick = (1 << 26) | 0b101; // 2 valid bits + ignored bit 26
      const enc3 = await encryptKeno(kenoAddr, player, BET, maskedPick);
      await keno.connect(player).play(2, enc3.handles[0], enc3.handles[1], enc3.inputProof);
      const round3 = await keno.latestRoundOf(player.address);
      const h3 = await keno.getRoundHandles(round3);
      expect(await fhevm.userDecryptEbool(h3.validPickHandle, kenoAddr, player)).to.equal(true);
    });

    it("reverts on invalid pickCount, enforces KENO_MAX_BET clamp, and supports session keys", async function () {
      const encBad = await encryptKeno(kenoAddr, player, BET, 0b1);
      await expect(
        keno.connect(player).play(0, encBad.handles[0], encBad.handles[1], encBad.inputProof)
      ).to.be.revertedWithCustomError(keno, "InvalidPickCount");
      await expect(
        keno.connect(player).play(6, encBad.handles[0], encBad.handles[1], encBad.inputProof)
      ).to.be.revertedWithCustomError(keno, "InvalidPickCount");

      // Whale bet clamp to 3,000 cCHIP
      const encWhale = await encryptKeno(kenoAddr, whale, 15_000n * 10n ** 6n, 0b111);
      await keno.connect(whale).play(3, encWhale.handles[0], encWhale.handles[1], encWhale.inputProof);
      const whaleRound = await keno.latestRoundOf(whale.address);
      const whaleHandles = await keno.getRoundHandles(whaleRound);
      expect(await fhevm.userDecryptEuint(FhevmType.euint64, whaleHandles.betHandle, kenoAddr, whale)).to.equal(
        THREE_K_MAX_BET
      );

      // Session-key play
      const expiry = (await time.latest()) + 3600;
      await vault.connect(player).registerSessionKey(sessionKey.address, expiry);
      const encSess = await encryptKeno(kenoAddr, sessionKey, BET, 0b10011);
      await keno.connect(sessionKey).play(3, encSess.handles[0], encSess.handles[1], encSess.inputProof);

      const sessRound = await keno.latestRoundOf(player.address);
      const sessHandles = await keno.getRoundHandles(sessRound);
      expect(sessHandles.player).to.equal(player.address);
      expect(await fhevm.userDecryptEbool(sessHandles.validPickHandle, kenoAddr, sessionKey)).to.equal(true);

      // Tampered reveal proof reverts
      const revealHandles = await keno.getRevealHandles(sessRound);
      const dec = await fhevm.publicDecrypt([...revealHandles]);
      const fakeCleartexts = ethers.AbiCoder.defaultAbiCoder().encode(["uint32", "uint8"], [0b11111, 5]);
      await expect(keno.revealKeno(sessRound, fakeCleartexts, dec.decryptionProof)).to.be.reverted;
    });
  });
});
