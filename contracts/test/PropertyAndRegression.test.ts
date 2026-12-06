import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { FhevmType } from "@fhevm/mock-utils";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type {
  ConfidentialChip,
  CasinoVault,
  EncryptedMines,
  ConfidentialBlackjack,
  HeadsUpHoldem,
  SealedCrash,
  ConfidentialDice,
  ConfidentialRoulette,
  MockCasinoGame,
} from "../typechain-types";

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG (Mulberry32) for 100% reproducible CI runs
// ---------------------------------------------------------------------------
function createPrng(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, maxInclusive: number): number {
  return min + Math.floor(rng() * (maxInclusive - min + 1));
}

function popcount32(mask: number): number {
  let x = mask >>> 0;
  let count = 0;
  while (x !== 0) {
    count += x & 1;
    x >>>= 1;
  }
  return count;
}

function shuffleArray<T>(rng: () => number, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randInt(rng, 0, i);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

function drawDistinctCards(rng: () => number, count: number): number[] {
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 0; i < count; i++) {
    const j = randInt(rng, i, 51);
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  return deck.slice(0, count);
}

function evalBlackjackHand(cards: number[]): { total: number; softAces: number } {
  let total = 0;
  let softAces = 0;
  for (const card of cards) {
    if (card === 255) continue;
    const rank = card % 13;
    let val: number;
    if (rank === 0) {
      if (total <= 10) {
        val = 11;
        softAces += 1;
      } else {
        val = 1;
      }
    } else if (rank >= 9) {
      val = 10;
    } else {
      val = rank + 1;
    }
    total += val;
    if (total > 21 && softAces > 0) {
      total -= 10;
      softAces -= 1;
    }
  }
  return { total, softAces };
}

async function expectPublicDecryptFails(handles: string[]) {
  let failed = false;
  try {
    await fhevm.publicDecrypt(handles);
  } catch {
    failed = true;
  }
  expect(failed, "Expected publicDecrypt to fail on private handle").to.equal(true);
}

const OFFICIAL_EUROPEAN_RED_POCKETS = new Set([
  1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
]);

describe("PropertyAndRegression (Randomized Property-Based & Security Guard Suite)", function () {
  const HOUSE_LIQUIDITY = 5_000_000n * 10n ** 6n;

  let owner: HardhatEthersSigner;
  let player: HardhatEthersSigner;
  let player2: HardhatEthersSigner;
  let sessionKey: HardhatEthersSigner;
  let attacker: HardhatEthersSigner;
  let extraSigners: HardhatEthersSigner[];

  let cChip: ConfidentialChip;
  let vault: CasinoVault;
  let cChipAddr: string;
  let vaultAddr: string;

  async function deployCore() {
    const signers = await ethers.getSigners();
    [owner, player, player2, sessionKey, attacker] = signers;
    extraSigners = signers.slice(5);

    const ChipFactory = await ethers.getContractFactory("ConfidentialChip");
    cChip = (await ChipFactory.connect(owner).deploy()) as unknown as ConfidentialChip;
    await cChip.waitForDeployment();
    cChipAddr = await cChip.getAddress();

    const VaultFactory = await ethers.getContractFactory("CasinoVault");
    vault = (await VaultFactory.connect(owner).deploy(cChipAddr)) as unknown as CasinoVault;
    await vault.waitForDeployment();
    vaultAddr = await vault.getAddress();

    await cChip.connect(owner).mintHouseLiquidity(vaultAddr, HOUSE_LIQUIDITY);
    await cChip.connect(player).claimFaucet();
    await cChip.connect(player).claimFaucet(); // 2,000 cCHIP
    await cChip.connect(player2).claimFaucet();
    await cChip.connect(player2).claimFaucet();

    const expiry = (await time.latest()) + 86400;
    await cChip.connect(player).setOperator(vaultAddr, expiry);
    await cChip.connect(player2).setOperator(vaultAddr, expiry);
    await vault.connect(player).registerSessionKey(sessionKey.address, expiry);
  }

  // =========================================================================
  // 1. EncryptedMines: K-popcount, bit bounds, invalid K, duplicate & OOB tiles
  // =========================================================================
  describe("1. EncryptedMines K-Popcount & Bounds Properties", function () {
    let mines: EncryptedMines;
    let minesAddr: string;

    beforeEach(async function () {
      await deployCore();
      const MinesFactory = await ethers.getContractFactory("EncryptedMines");
      mines = (await MinesFactory.connect(owner).deploy(vaultAddr)) as unknown as EncryptedMines;
      await mines.waitForDeployment();
      minesAddr = await mines.getAddress();
      await vault.connect(owner).registerGame(minesAddr, true);
    });

    it("Property: across 12 randomized runs for K in {1, 3, 5}, popcount(mineMask) === K and all bits < 25", async function () {
      const rng = createPrng(0x001a_5e51);
      const validKs = [1, 3, 5];
      let gameId = 0;

      for (const k of validKs) {
        for (let run = 0; run < 4; run++) {
          gameId++;
          const betUnits = BigInt(randInt(rng, 5, 50)) * 10n ** 6n;
          const actor = run % 2 === 0 ? player : sessionKey;
          const enc = await fhevm.createEncryptedInput(minesAddr, actor.address).add64(betUnits).encrypt();

          await mines.connect(actor).startGame(k, enc.handles[0], enc.inputProof);

          // ACL isolation: mineMask MUST NOT be decryptable before cashout
          const preHandles = await mines.getGameHandles(gameId);
          await expect(
            fhevm.userDecryptEuint(FhevmType.euint32, preHandles.mineMaskHandle, minesAddr, player)
          ).to.be.rejected;
          await expect(
            fhevm.userDecryptEuint(FhevmType.euint32, preHandles.mineMaskHandle, minesAddr, sessionKey)
          ).to.be.rejected;

          // Click 1..3 distinct random tiles
          const tileCount = randInt(rng, 1, 3);
          const tiles = shuffleArray(rng, Array.from({ length: 25 }, (_, i) => i)).slice(0, tileCount);
          for (const t of tiles) {
            await mines.connect(actor).revealTile(gameId, t);
          }

          await mines.connect(actor).cashout(gameId);

          const revealHandles = await mines.getRevealHandles(gameId);
          const decrypted = await fhevm.publicDecrypt(revealHandles);
          const mineMaskPlain = Number(decrypted.clearValues[revealHandles[0]]);

          await mines
            .connect(actor)
            .revealBoard(gameId, decrypted.abiEncodedClearValues, decrypted.decryptionProof);

          expect(mineMaskPlain, `K=${k} run=${run}: bit >= 25 set`).to.be.lt(1 << 25);
          expect(popcount32(mineMaskPlain), `K=${k} run=${run}: popcount mismatch`).to.equal(k);
        }
      }
    });

    it("Property: any K not in {1, 3, 5} ALWAYS reverts; duplicate tile clicks & tileIdx >= 25 ALWAYS revert", async function () {
      const rng = createPrng(0x001a_badc);
      const validSet = new Set([1, 3, 5]);
      const enc = await fhevm
        .createEncryptedInput(minesAddr, player.address)
        .add64(10n * 10n ** 6n)
        .encrypt();

      // Test boundary invalid Ks + 15 randomized invalid Ks in [0, 255]
      const invalidKs = [0, 2, 4, 6, 25, 255];
      while (invalidKs.length < 21) {
        const candidate = randInt(rng, 0, 255);
        if (!validSet.has(candidate)) invalidKs.push(candidate);
      }

      for (const badK of invalidKs) {
        await expect(mines.connect(player).startGame.staticCall(badK, enc.handles[0], enc.inputProof))
          .to.be.revertedWithCustomError(mines, "InvalidMineCount")
          .withArgs(badK);
      }

      // Start one valid game and test randomized duplicate clicks & out-of-bounds tile indices
      await mines.connect(player).startGame(3, enc.handles[0], enc.inputProof);

      // 15 randomized out-of-bounds indices in [25, 255]
      const oobIndices = [25, 26, 31, 32, 255];
      while (oobIndices.length < 15) {
        oobIndices.push(randInt(rng, 25, 255));
      }
      for (const badTile of oobIndices) {
        await expect(mines.connect(player).revealTile.staticCall(1, badTile))
          .to.be.revertedWithCustomError(mines, "InvalidTileIndex")
          .withArgs(badTile);
      }

      // Reveal 6 random distinct tiles and verify EVERY one reverts on duplicate click
      const chosen = shuffleArray(rng, Array.from({ length: 25 }, (_, i) => i)).slice(0, 6);
      for (const tileIdx of chosen) {
        await mines.connect(player).revealTile(1, tileIdx);
        await expect(mines.connect(player).revealTile.staticCall(1, tileIdx))
          .to.be.revertedWithCustomError(mines, "TileAlreadyRevealed")
          .withArgs(tileIdx);
      }
    });
  });

  // =========================================================================
  // 2. ConfidentialBlackjack: Soft-Ace, Bust-Freeze, Hole-Card ACL & Tampered Showdown
  // =========================================================================
  describe("2. ConfidentialBlackjack Soft-Ace, Bust-Freeze & ACL Isolation Properties", function () {
    let blackjack: ConfidentialBlackjack;
    let bjAddr: string;

    beforeEach(async function () {
      await deployCore();
      const BJFactory = await ethers.getContractFactory("ConfidentialBlackjack");
      blackjack = (await BJFactory.connect(owner).deploy(vaultAddr)) as unknown as ConfidentialBlackjack;
      await blackjack.waitForDeployment();
      bjAddr = await blackjack.getAddress();
      await vault.connect(owner).registerGame(bjAddr, true);
    });

    it("Property: across 8 random hands, dealer hole card is NEVER decryptable pre-stand, bust freezes total, and mutated showdown reverts", async function () {
      const rng = createPrng(0xb1ac_4ac0);
      let sawBustFreeze = false;

      for (let round = 1; round <= 8; round++) {
        const actor = round % 2 === 0 ? sessionKey : player;
        const bet = BigInt(randInt(rng, 10, 40)) * 10n ** 6n;
        const enc = await fhevm.createEncryptedInput(bjAddr, actor.address).add64(bet).encrypt();

        await blackjack.connect(actor).deal(enc.handles[0], enc.inputProof);

        let handles = await blackjack.getGameHandles(round);

        // ACL Isolation: dealer hole card & dealer total MUST NOT be decryptable by player or sessionKey before stand()
        await expect(
          fhevm.userDecryptEuint(FhevmType.euint8, handles.dealerCardHandles[1], bjAddr, player)
        ).to.be.rejected;
        await expect(
          fhevm.userDecryptEuint(FhevmType.euint8, handles.dealerCardHandles[1], bjAddr, sessionKey)
        ).to.be.rejected;
        await expect(
          fhevm.userDecryptEuint(FhevmType.euint8, handles.dealerTotalHandle, bjAddr, player)
        ).to.be.rejected;

        const cards: number[] = [
          Number(await fhevm.userDecryptEuint(FhevmType.euint8, handles.playerCardHandles[0], bjAddr, actor)),
          Number(await fhevm.userDecryptEuint(FhevmType.euint8, handles.playerCardHandles[1], bjAddr, actor)),
        ];

        let expectedTotal = evalBlackjackHand(cards).total;
        let wasBust = expectedTotal > 21;

        // Hit all 3 remaining slots (up to 5 cards) to maximize bust-freeze & soft-Ace coverage
        for (let slot = 2; slot < 5; slot++) {
          await blackjack.connect(actor).hit(round);
          handles = await blackjack.getGameHandles(round);

          // Hole card MUST STILL be unreadable after hitting
          await expect(
            fhevm.userDecryptEuint(FhevmType.euint8, handles.dealerCardHandles[1], bjAddr, actor)
          ).to.be.rejected;

          const newCard = Number(
            await fhevm.userDecryptEuint(FhevmType.euint8, handles.playerCardHandles[slot], bjAddr, actor)
          );
          expect(newCard).to.be.gte(0).and.lte(51);

          const prevTotal = expectedTotal;
          if (!wasBust) {
            cards.push(newCard);
            expectedTotal = evalBlackjackHand(cards).total;
            wasBust = expectedTotal > 21;
          } else {
            sawBustFreeze = true;
          }

          const onChainTotal = Number(
            await fhevm.userDecryptEuint(FhevmType.euint8, handles.playerTotalHandle, bjAddr, actor)
          );
          const onChainBust = await fhevm.userDecryptEbool(handles.playerBustHandle, bjAddr, actor);

          expect(onChainTotal, `round=${round} slot=${slot}: soft-Ace/total mismatch`).to.equal(expectedTotal);
          expect(onChainBust, `round=${round} slot=${slot}: bust flag mismatch`).to.equal(wasBust);
          if (wasBust && prevTotal > 21) {
            expect(onChainTotal, `round=${round} slot=${slot}: busted total mutated`).to.equal(prevTotal);
          }
        }

        await blackjack.connect(actor).stand(round);

        // Showdown proof forgery guard: mutating any cleartext field MUST revert
        const showdownHandles = await blackjack.getShowdownHandles(round);
        const decrypted = await fhevm.publicDecrypt(showdownHandles);
        const vals = showdownHandles.map((h) => Number(decrypted.clearValues[h]));

        // Mutate a different field per round (holeCard, extra0, dealerTotal, playerTotal, outcome)
        const mutateIdx = round % 7;
        const mutatedVals = [...vals];
        mutatedVals[mutateIdx] = (mutatedVals[mutateIdx] + 1) % 256;
        const forgedCleartext = ethers.AbiCoder.defaultAbiCoder().encode(
          ["uint8", "uint8", "uint8", "uint8", "uint8", "uint8", "uint8"],
          mutatedVals
        );
        await expect(
          blackjack.connect(actor).revealShowdown.staticCall(round, forgedCleartext, decrypted.decryptionProof)
        ).to.be.reverted;

        // Genuine reveal succeeds
        await expect(
          blackjack
            .connect(actor)
            .revealShowdown(round, decrypted.abiEncodedClearValues, decrypted.decryptionProof)
        ).to.emit(blackjack, "ShowdownRevealed");
      }

      // With 8 hands hitting to 5 cards, bust-freeze is exercised reliably
      expect(sawBustFreeze, "Expected at least one hand to exercise bust-freeze").to.equal(true);
    });
  });

  // =========================================================================
  // 3. HeadsUpHoldem: 9-Card Collision Resolver, Permutation-Invariance & Fold Privacy
  // =========================================================================
  describe("3. HeadsUpHoldem Collision Resolver, Permutation-Invariance & Fold Privacy", function () {
    let holdem: HeadsUpHoldem;
    let holdemAddr: string;

    beforeEach(async function () {
      await deployCore();
      const HoldemFactory = await ethers.getContractFactory("HeadsUpHoldem");
      holdem = (await HoldemFactory.connect(owner).deploy(vaultAddr)) as unknown as HeadsUpHoldem;
      await holdem.waitForDeployment();
      holdemAddr = await holdem.getAddress();
      await vault.connect(owner).registerGame(holdemAddr, true);
    });

    it("Property: evaluate7Cards is strictly permutation-invariant across 250 random 7-card hands", async function () {
      const rng = createPrng(0x7e4a_501d);

      for (let i = 0; i < 250; i++) {
        let hand: number[];
        if (i < 10) {
          // Force wheel straight (A-2-3-4-5) + 2 random cards
          const wheelRanks = [12, 0, 1, 2, 3];
          const used = new Set<number>();
          hand = wheelRanks.map((r) => {
            const c = randInt(rng, 0, 3) * 13 + r;
            used.add(c);
            return c;
          });
          while (hand.length < 7) {
            const c = randInt(rng, 0, 51);
            if (!used.has(c)) {
              used.add(c);
              hand.push(c);
            }
          }
        } else if (i < 25) {
          // Force a 5+ card flush
          const suit = randInt(rng, 0, 3);
          const suitCards = shuffleArray(
            rng,
            Array.from({ length: 13 }, (_, r) => suit * 13 + r)
          ).slice(0, 5);
          const used = new Set(suitCards);
          hand = [...suitCards];
          while (hand.length < 7) {
            const c = randInt(rng, 0, 51);
            if (!used.has(c)) {
              used.add(c);
              hand.push(c);
            }
          }
        } else {
          hand = drawDistinctCards(rng, 7);
        }

        const perm1 = shuffleArray(rng, hand);
        const perm2 = shuffleArray(rng, hand);

        const rankOriginal = await holdem.evaluate7Cards(hand as [number, number, number, number, number, number, number]);
        const rankPerm1 = await holdem.evaluate7Cards(perm1 as [number, number, number, number, number, number, number]);
        const rankPerm2 = await holdem.evaluate7Cards(perm2 as [number, number, number, number, number, number, number]);

        expect(rankPerm1, `hand #${i} perm1 rank mismatch`).to.equal(rankOriginal);
        expect(rankPerm2, `hand #${i} perm2 rank mismatch`).to.equal(rankOriginal);
        expect(rankOriginal).to.be.gt(0n);
      }
    });

    it("Property: 9-card collision resolver deals 9 strictly distinct cards in [0, 51] across multiple full showdowns", async function () {
      const stake = 25n * 10n ** 6n;

      for (let t = 1; t <= 4; t++) {
        const encAnte = await fhevm.createEncryptedInput(holdemAddr, player.address).add64(stake).encrypt();
        await holdem.connect(player).createTable(encAnte.handles[0], encAnte.inputProof, false);
        await holdem.connect(player2).joinTable(t);

        // Check through PreFlop -> Flop -> Turn -> River -> Showdown
        // Street 1: PreFlop (P1 acts, P2 checks -> Flop)
        await holdem.connect(player).checkOrCall(t);
        await holdem.connect(player2).checkOrCall(t);
        // Street 2: Flop
        await holdem.connect(player).checkOrCall(t);
        await holdem.connect(player2).checkOrCall(t);
        // Street 3: Turn
        await holdem.connect(player).checkOrCall(t);
        await holdem.connect(player2).checkOrCall(t);
        // Street 4: River
        await holdem.connect(player).checkOrCall(t);
        await holdem.connect(player2).checkOrCall(t);

        const all9Handles = await holdem.getPublicDecryptHandles(t);
        expect(all9Handles.length).to.equal(9);
        const pub = await fhevm.publicDecrypt(all9Handles);
        const rawCards9 = all9Handles.map((h) => Number(pub.clearValues[h]));

        for (const c of rawCards9) {
          expect(c, `table ${t}: raw card out of range`).to.be.gte(0).and.lte(51);
        }

        await expect(
          holdem.connect(player).settleShowdown(t, pub.abiEncodedClearValues, pub.decryptionProof)
        ).to.emit(holdem, "HoldemSettled");

        // _resolveDistinctCards MUST guarantee 9 strictly distinct cards in [0, 51] even when raw draws collide
        const revealed = await holdem.getRevealedCards(t);
        const onChain9 = [...revealed.board, ...revealed.p1Hole, ...revealed.p2Hole].map((c) => Number(c));
        for (const c of onChain9) {
          expect(c, `table ${t}: resolved card out of range`).to.be.gte(0).and.lte(51);
        }
        expect(new Set(onChain9).size, `table ${t}: resolved cards not 9 distinct [${onChain9.join(",")}]`).to.equal(9);
      }
    });

    it("Property: folding (P1 fold, P2 fold, and Solo-Bot fold) NEVER marks hole cards publicly decryptable", async function () {
      const stake = 25n * 10n ** 6n;

      // Case 1: 2P PvP — Player 1 folds PreFlop
      const enc1 = await fhevm.createEncryptedInput(holdemAddr, player.address).add64(stake).encrypt();
      await holdem.connect(player).createTable(enc1.handles[0], enc1.inputProof, false);
      await holdem.connect(player2).joinTable(1);
      await holdem.connect(player).fold(1);

      const [, , p1h1, p2h1] = await holdem.getTableHandles(1);
      await expectPublicDecryptFails([p1h1[0]]);
      await expectPublicDecryptFails([p1h1[1]]);
      await expectPublicDecryptFails([p2h1[0]]);
      await expectPublicDecryptFails([p2h1[1]]);

      // Case 2: 2P PvP — Player 2 folds on Flop
      const enc2 = await fhevm.createEncryptedInput(holdemAddr, player.address).add64(stake).encrypt();
      await holdem.connect(player).createTable(enc2.handles[0], enc2.inputProof, false);
      await holdem.connect(player2).joinTable(2);
      await holdem.connect(player).checkOrCall(2);
      await holdem.connect(player2).checkOrCall(2); // Advances to Flop
      await holdem.connect(player).checkOrCall(2);
      await holdem.connect(player2).fold(2);

      const [, , p1h2, p2h2] = await holdem.getTableHandles(2);
      await expectPublicDecryptFails([p1h2[0]]);
      await expectPublicDecryptFails([p1h2[1]]);
      await expectPublicDecryptFails([p2h2[0]]);
      await expectPublicDecryptFails([p2h2[1]]);

      // Case 3: Solo-Bot — Player folds
      const enc3 = await fhevm.createEncryptedInput(holdemAddr, player.address).add64(stake).encrypt();
      await holdem.connect(player).createTable(enc3.handles[0], enc3.inputProof, true);
      await holdem.connect(player).fold(3);

      const [, , p1h3, botH3] = await holdem.getTableHandles(3);
      await expectPublicDecryptFails([p1h3[0]]);
      await expectPublicDecryptFails([p1h3[1]]);
      await expectPublicDecryptFails([botH3[0]]);
      await expectPublicDecryptFails([botH3[1]]);
    });
  });

  // =========================================================================
  // 4. CasinoVault: Session Key Security & Unauthorized Game Guards
  // =========================================================================
  describe("4. CasinoVault Session Key & Authorization Security Properties", function () {
    let mockGame: MockCasinoGame;
    let mockGameAddr: string;

    beforeEach(async function () {
      await deployCore();
      const MockGameFactory = await ethers.getContractFactory("MockCasinoGame");
      mockGame = (await MockGameFactory.connect(owner).deploy(vaultAddr)) as unknown as MockCasinoGame;
      await mockGame.waitForDeployment();
      mockGameAddr = await mockGame.getAddress();
    });

    it("Property: across 10 random wallets & expiries, expired/revoked keys resolve to (caller, caller) and hijacking ALWAYS reverts", async function () {
      const rng = createPrng(0x5e55_10a1);
      const wallets = [player, player2, attacker, ...extraSigners.slice(0, 7)];

      for (let i = 0; i < 10; i++) {
        const wOwner = wallets[i % wallets.length];
        const wHijacker = wallets[(i + 1) % wallets.length];
        const ephemeral = ethers.Wallet.createRandom();
        const now = await time.latest();
        const ttl = randInt(rng, 120, 7200);
        const expiry = now + ttl;

        // Unregistered key resolves to (caller, caller)
        expect(await vault.resolveActor(ephemeral.address)).to.deep.equal([
          ephemeral.address,
          ephemeral.address,
        ]);

        // Register session key
        await vault.connect(wOwner).registerSessionKey(ephemeral.address, expiry);
        expect(await vault.resolveActor(ephemeral.address)).to.deep.equal([
          wOwner.address,
          ephemeral.address,
        ]);
        expect(await vault.isActiveSessionKey(wOwner.address, ephemeral.address)).to.equal(true);

        // Hijacking another user's active session key ALWAYS reverts
        await expect(vault.connect(wHijacker).registerSessionKey(ephemeral.address, expiry + 300))
          .to.be.revertedWithCustomError(vault, "SessionKeyAlreadyAssigned")
          .withArgs(ephemeral.address);

        // Unauthorized revocation ALWAYS reverts
        await expect(vault.connect(wHijacker).revokeSessionKey(ephemeral.address))
          .to.be.revertedWithCustomError(vault, "UnauthorizedSessionRevoke")
          .withArgs(wHijacker.address, ephemeral.address);

        if (i % 2 === 0) {
          // Revocation path
          await vault.connect(wOwner).revokeSessionKey(ephemeral.address);
        } else {
          // Expiry path
          await time.increaseTo(expiry + randInt(rng, 1, 60));
        }

        // Expired OR revoked session keys ALWAYS resolve to (caller, caller)
        expect(await vault.isActiveSessionKey(wOwner.address, ephemeral.address)).to.equal(false);
        expect(await vault.resolveActor(ephemeral.address)).to.deep.equal([
          ephemeral.address,
          ephemeral.address,
        ]);
      }
    });

    it("Property: unauthorized game contracts & random EOAs ALWAYS revert on debit, credit, escrow, and payoutFromEscrow", async function () {
      const unauthorizedCallers = [attacker, player, player2, ...extraSigners.slice(0, 5)];

      // Unregistered MockCasinoGame reverts on all 4 vault hooks
      await expect(mockGame.connect(player).placeEncryptedWager.staticCall(ethers.ZeroHash, "0x"))
        .to.be.reverted;
      await expect(mockGame.connect(owner).creditPlainPayout.staticCall(player.address, 1_000_000n))
        .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
        .withArgs(mockGameAddr);
      await expect(mockGame.connect(player).escrowPlainStake.staticCall(1_000_000n))
        .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
        .withArgs(mockGameAddr);
      await expect(mockGame.connect(owner).releaseEscrowPlain.staticCall(player.address, 1_000_000n))
        .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
        .withArgs(mockGameAddr);

      // Every unauthorized EOA reverts on all 4 vault hooks directly
      for (const caller of unauthorizedCallers) {
        await expect(vault.connect(caller).debitPlayer.staticCall(player.address, ethers.ZeroHash))
          .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
          .withArgs(caller.address);
        await expect(vault.connect(caller).creditPlayer.staticCall(player.address, ethers.ZeroHash))
          .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
          .withArgs(caller.address);
        await expect(vault.connect(caller).escrowFromPlayer.staticCall(player.address, ethers.ZeroHash))
          .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
          .withArgs(caller.address);
        await expect(vault.connect(caller).payoutFromEscrow.staticCall(player.address, ethers.ZeroHash))
          .to.be.revertedWithCustomError(vault, "UnauthorizedGame")
          .withArgs(caller.address);
      }
    });
  });

  // =========================================================================
  // 5. Crash / Dice / Roulette: Clamp Properties & European RED_MASK Verification
  // =========================================================================
  describe("5. Crash / Dice / Roulette Clamp & RED_MASK Properties", function () {
    let crash: SealedCrash;
    let dice: ConfidentialDice;
    let roulette: ConfidentialRoulette;
    let crashAddr: string;
    let diceAddr: string;
    let rouletteAddr: string;

    beforeEach(async function () {
      await deployCore();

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

      await vault.connect(owner).registerGame(crashAddr, true);
      await vault.connect(owner).registerGame(diceAddr, true);
      await vault.connect(owner).registerGame(rouletteAddr, true);
    });

    it("Property: SealedCrash clamps targetBps strictly into [105, 2000] across 12 boundary & random inputs", async function () {
      const rng = createPrng(0xc4a5_b001);
      const bet = 10n * 10n ** 6n;
      const testTargets = [
        0,
        1,
        104,
        105,
        2000,
        2001,
        65535,
        randInt(rng, 2, 103),
        randInt(rng, 106, 1999),
        randInt(rng, 106, 1999),
        randInt(rng, 2002, 50000),
        randInt(rng, 2002, 50000),
      ];

      for (let i = 0; i < testTargets.length; i++) {
        const raw = testTargets[i];
        const expectedClamped = BigInt(Math.min(2000, Math.max(105, raw)));
        const enc = await fhevm
          .createEncryptedInput(crashAddr, player.address)
          .add64(bet)
          .add16(raw)
          .encrypt();
        await crash.connect(player).launch(enc.handles[0], enc.handles[1], enc.inputProof);

        const h = await crash.getRoundHandles(BigInt(i + 1));
        const actualClamped = await fhevm.userDecryptEuint(FhevmType.euint16, h.targetBpsHandle, crashAddr, player);
        expect(actualClamped, `raw targetBps=${raw}`).to.equal(expectedClamped);
      }
    });

    it("Property: ConfidentialDice clamps target strictly into [5, 95] across 12 boundary & random inputs", async function () {
      const rng = createPrng(0xd1ce_5095);
      const bet = 10n * 10n ** 6n;
      const testTargets = [
        0,
        1,
        4,
        5,
        95,
        96,
        255,
        randInt(rng, 2, 3),
        randInt(rng, 6, 94),
        randInt(rng, 6, 94),
        randInt(rng, 97, 254),
        randInt(rng, 97, 254),
      ];

      for (let i = 0; i < testTargets.length; i++) {
        const raw = testTargets[i];
        const expectedClamped = BigInt(Math.min(95, Math.max(5, raw)));
        const rollOver = i % 2 === 0;
        const enc = await fhevm
          .createEncryptedInput(diceAddr, player.address)
          .add64(bet)
          .add8(raw)
          .addBool(rollOver)
          .encrypt();
        await dice.connect(player).roll(enc.handles[0], enc.handles[1], enc.handles[2], enc.inputProof);

        const h = await dice.getRoundHandles(BigInt(i + 1));
        const actualClamped = await fhevm.userDecryptEuint(FhevmType.euint8, h.targetHandle, diceAddr, player);
        expect(actualClamped, `raw diceTarget=${raw}`).to.equal(expectedClamped);
      }
    });

    it("Property: ConfidentialRoulette RED_MASK matches all 18 European red pockets with 0 neither red nor black, and live spins agree", async function () {
      // 1. Exhaustive bit-level verification of on-chain RED_MASK across all 64 bits
      const redMask = await roulette.RED_MASK();
      let bitCount = 0;

      // Pocket 0 MUST NOT be red
      expect((redMask >> 0n) & 1n, "Pocket 0 must not be red").to.equal(0n);

      for (let pocket = 0; pocket < 64; pocket++) {
        const isRedBit = ((redMask >> BigInt(pocket)) & 1n) === 1n;
        if (isRedBit) bitCount++;
        const expectedRed = OFFICIAL_EUROPEAN_RED_POCKETS.has(pocket);
        expect(isRedBit, `RED_MASK bit ${pocket} mismatch`).to.equal(expectedRed);
      }
      expect(bitCount, "European roulette must have exactly 18 red pockets").to.equal(18);

      // 2. Live randomized Red (1) & Black (2) spin verification
      const bet = 10n * 10n ** 6n;
      for (let i = 0; i < 12; i++) {
        const betType = i % 2 === 0 ? 1 : 2; // Alternate BET_RED and BET_BLACK
        const enc = await fhevm
          .createEncryptedInput(rouletteAddr, player.address)
          .add64(bet)
          .add8(betType)
          .add8(0)
          .encrypt();
        await roulette.connect(player).spin(enc.handles[0], enc.handles[1], enc.handles[2], enc.inputProof);

        const roundId = BigInt(i + 1);
        const h = await roulette.getRoundHandles(roundId);
        const pub = await fhevm.publicDecrypt([h.pocketHandle]);
        const pocket = Number(pub.clearValues[h.pocketHandle as `0x${string}`]);
        expect(pocket).to.be.gte(0).and.lte(36);

        const won = await fhevm.userDecryptEbool(h.wonHandle, rouletteAddr, player);
        const payout = await fhevm.userDecryptEuint(FhevmType.euint64, h.payoutHandle, rouletteAddr, player);

        const isRed = OFFICIAL_EUROPEAN_RED_POCKETS.has(pocket);
        const isBlack = pocket !== 0 && !isRed;
        const expectedWin = betType === 1 ? isRed : isBlack;

        if (pocket === 0) {
          expect(won, "Pocket 0 must never win Red or Black").to.equal(false);
          expect(payout).to.equal(0n);
        }
        expect(won, `round=${roundId} betType=${betType} pocket=${pocket}`).to.equal(expectedWin);
        expect(payout).to.equal(expectedWin ? bet * 2n : 0n);
      }
    });
  });
});
