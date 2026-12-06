import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { FhevmType } from "@fhevm/mock-utils";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type {
  ConfidentialChip,
  CasinoVault,
  LiarsDice,
  HeadsUpHoldem,
} from "../typechain-types";

describe("PvP + Solo-Bot Games (LiarsDice, HeadsUpHoldem)", function () {
  const FAUCET_AMOUNT = 1_000n * 10n ** 6n; // 1,000 cCHIP
  const HOUSE_LIQUIDITY = 1_000_000n * 10n ** 6n; // 1,000,000 cCHIP
  const STAKE = 100n * 10n ** 6n; // 100 cCHIP

  let owner: HardhatEthersSigner;
  let player1: HardhatEthersSigner;
  let player2: HardhatEthersSigner;
  let p1Session: HardhatEthersSigner;
  let outsider: HardhatEthersSigner;

  let cChip: ConfidentialChip;
  let vault: CasinoVault;
  let liarsDice: LiarsDice;
  let holdem: HeadsUpHoldem;

  let cChipAddr: string;
  let vaultAddr: string;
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

  beforeEach(async function () {
    [owner, player1, player2, p1Session, outsider] = await ethers.getSigners();

    const ChipFactory = await ethers.getContractFactory("ConfidentialChip");
    cChip = (await ChipFactory.connect(owner).deploy()) as unknown as ConfidentialChip;
    await cChip.waitForDeployment();
    cChipAddr = await cChip.getAddress();

    const VaultFactory = await ethers.getContractFactory("CasinoVault");
    vault = (await VaultFactory.connect(owner).deploy(cChipAddr)) as unknown as CasinoVault;
    await vault.waitForDeployment();
    vaultAddr = await vault.getAddress();

    const LiarsFactory = await ethers.getContractFactory("LiarsDice");
    liarsDice = (await LiarsFactory.connect(owner).deploy(vaultAddr)) as unknown as LiarsDice;
    await liarsDice.waitForDeployment();
    liarsDiceAddr = await liarsDice.getAddress();

    const HoldemFactory = await ethers.getContractFactory("HeadsUpHoldem");
    holdem = (await HoldemFactory.connect(owner).deploy(vaultAddr)) as unknown as HeadsUpHoldem;
    await holdem.waitForDeployment();
    holdemAddr = await holdem.getAddress();

    // Register PvP games in CasinoVault
    await vault.connect(owner).registerGame(liarsDiceAddr, true);
    await vault.connect(owner).registerGame(holdemAddr, true);

    // Seed house bankroll & mint player chips
    await cChip.connect(owner).mintHouseLiquidity(vaultAddr, HOUSE_LIQUIDITY);
    await cChip.connect(player1).claimFaucet();
    await cChip.connect(player2).claimFaucet();

    // Approve CasinoVault as ERC-7984 operator for both players
    const expiry = (await time.latest()) + 86400;
    await cChip.connect(player1).setOperator(vaultAddr, expiry);
    await cChip.connect(player2).setOperator(vaultAddr, expiry);

    // Register p1Session as player1's ephemeral session key
    await vault.connect(player1).registerSessionKey(p1Session.address, expiry);
  });

  // =========================================================================
  // 1. LIAR'S DICE
  // =========================================================================
  describe("LiarsDice", function () {
    it("2P PvP: enforces per-cup ACL isolation, ascending bids, homomorphic count, and KMS settlement", async function () {
      const encStake = await encryptU64(liarsDiceAddr, player1, STAKE);
      await expect(
        liarsDice.connect(player1).createMatch(encStake.handles[0], encStake.inputProof, false)
      ).to.emit(liarsDice, "MatchCreated");

      const matchId = 1n;
      await expect(liarsDice.connect(player2).joinMatch(matchId)).to.emit(liarsDice, "MatchJoined");

      const [, , p1DiceHandles, p2DiceHandles] = await liarsDice.getMatchHandles(matchId);

      // P1 can decrypt all 5 of P1's dice (values 1..6), and CANNOT decrypt P2's dice
      const p1Dice: bigint[] = [];
      for (let i = 0; i < 5; i++) {
        const d = await fhevm.userDecryptEuint(FhevmType.euint8, p1DiceHandles[i], liarsDiceAddr, player1);
        expect(d).to.be.gte(1n).and.lte(6n);
        p1Dice.push(d);
      }
      await expectUserDecryptFails(
        fhevm.userDecryptEuint(FhevmType.euint8, p2DiceHandles[0], liarsDiceAddr, player1)
      );

      // P2 can decrypt all 5 of P2's dice (values 1..6), and CANNOT decrypt P1's dice
      const p2Dice: bigint[] = [];
      for (let i = 0; i < 5; i++) {
        const d = await fhevm.userDecryptEuint(FhevmType.euint8, p2DiceHandles[i], liarsDiceAddr, player2);
        expect(d).to.be.gte(1n).and.lte(6n);
        p2Dice.push(d);
      }
      await expectUserDecryptFails(
        fhevm.userDecryptEuint(FhevmType.euint8, p1DiceHandles[0], liarsDiceAddr, player2)
      );

      // Cannot call Liar before first bid
      await expect(liarsDice.connect(player1).callLiar.staticCall(matchId))
        .to.be.revertedWithCustomError(liarsDice, "NoBidToChallenge");

      // P1 bids 2x threes via session key
      await expect(liarsDice.connect(p1Session).placeBid(matchId, 2, 3))
        .to.emit(liarsDice, "BidPlaced")
        .withArgs(matchId, player1.address, 2, 3);

      // P1 cannot bid twice in a row
      await expect(liarsDice.connect(player1).placeBid.staticCall(matchId, 3, 3))
        .to.be.revertedWithCustomError(liarsDice, "NotYourTurn");

      // P2 cannot place a lower or equal bid
      await expect(liarsDice.connect(player2).placeBid.staticCall(matchId, 2, 3))
        .to.be.revertedWithCustomError(liarsDice, "BidNotHigher");

      // P2 bids 3x fours
      await liarsDice.connect(player2).placeBid(matchId, 3, 4);

      // P1 calls Liar!
      await expect(liarsDice.connect(player1).callLiar(matchId)).to.emit(liarsDice, "LiarCalled");

      // Public decrypt all 12 handles & settle via FHE.checkSignatures
      const handles = await liarsDice.getPublicDecryptHandles(matchId);
      expect(handles.length).to.equal(12);
      const decrypted = await fhevm.publicDecrypt(handles);

      await expect(
        liarsDice
          .connect(outsider)
          .settleMatch(matchId, decrypted.abiEncodedClearValues, decrypted.decryptionProof)
      ).to.emit(liarsDice, "LiarsDiceSettled");

      const revealed = await liarsDice.getRevealedResult(matchId);
      const allDice = [...p1Dice, ...p2Dice];
      const expectedMatches = BigInt(allDice.filter((d) => d === 4n).length);
      expect(revealed.totalMatching).to.equal(expectedMatches);
      expect(revealed.bidWasValid).to.equal(expectedMatches >= 3n);

      const m = await liarsDice.getMatch(matchId);
      // Bid was placed by P2, challenged by P1
      const expectedWinner = revealed.bidWasValid ? player2.address : player1.address;
      expect(m.winner).to.equal(expectedWinner);

      if (expectedWinner === player2.address) {
        expect(await decryptBalance(player2)).to.equal(FAUCET_AMOUNT + STAKE);
        expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT - STAKE);
      } else {
        expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT + STAKE);
        expect(await decryptBalance(player2)).to.equal(FAUCET_AMOUNT - STAKE);
      }
    });

    it("Solo-Bot mode: bot keeps dice private, counter-bids, and settles on player callLiar", async function () {
      const encStake = await encryptU64(liarsDiceAddr, player1, STAKE);
      await liarsDice.connect(player1).createMatch(encStake.handles[0], encStake.inputProof, true);

      const matchId = 1n;
      const [, , p1DiceHandles, botDiceHandles] = await liarsDice.getMatchHandles(matchId);

      // P1 can decrypt own dice, CANNOT decrypt Bot's dice
      const d0 = await fhevm.userDecryptEuint(FhevmType.euint8, p1DiceHandles[0], liarsDiceAddr, player1);
      expect(d0).to.be.gte(1n).and.lte(6n);
      await expectUserDecryptFails(
        fhevm.userDecryptEuint(FhevmType.euint8, botDiceHandles[0], liarsDiceAddr, player1)
      );

      // P1 bids 1x2 -> Bot automatically counter-bids
      await liarsDice.connect(player1).placeBid(matchId, 1, 2);
      const afterBot = await liarsDice.getMatch(matchId);
      expect(afterBot.state).to.equal(2n); // Active
      expect(afterBot.lastBidder).to.equal(ethers.ZeroAddress); // Bot
      expect(afterBot.currentTurn).to.equal(player1.address);

      // P1 calls Liar on Bot's bid
      await expect(liarsDice.connect(player1).callLiar(matchId)).to.emit(liarsDice, "LiarCalled");

      const handles = await liarsDice.getPublicDecryptHandles(matchId);
      const decrypted = await fhevm.publicDecrypt(handles);

      await expect(
        liarsDice
          .connect(player1)
          .settleMatch(matchId, decrypted.abiEncodedClearValues, decrypted.decryptionProof)
      ).to.emit(liarsDice, "LiarsDiceSettled");

      const m = await liarsDice.getMatch(matchId);
      const revealed = await liarsDice.getRevealedResult(matchId);
      if (!revealed.bidWasValid) {
        // Challenger (P1) wins 2x stake
        expect(m.winner).to.equal(player1.address);
        expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT + STAKE);
      } else {
        // Bot wins
        expect(m.winner).to.equal(ethers.ZeroAddress);
        expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT - STAKE);
      }
    });

    it("Solo-Bot mode: bot automatically calls Liar when player bids quantity >= 6", async function () {
      const encStake = await encryptU64(liarsDiceAddr, player1, STAKE);
      await liarsDice.connect(player1).createMatch(encStake.handles[0], encStake.inputProof, true);

      const matchId = 1n;
      // Aggressive bid triggers Bot auto-callLiar
      await expect(liarsDice.connect(player1).placeBid(matchId, 7, 5)).to.emit(liarsDice, "LiarCalled");

      const m = await liarsDice.getMatch(matchId);
      expect(m.state).to.equal(3n); // ReadyToSettle
      expect(m.challenger).to.equal(ethers.ZeroAddress); // Bot challenged

      const handles = await liarsDice.getPublicDecryptHandles(matchId);
      const decrypted = await fhevm.publicDecrypt(handles);
      await liarsDice
        .connect(player1)
        .settleMatch(matchId, decrypted.abiEncodedClearValues, decrypted.decryptionProof);

      const settled = await liarsDice.getMatch(matchId);
      expect(settled.state).to.equal(4n); // Settled
    });

    it("2P PvP: allows Player 1 to cancel an unjoined match and receive full refund", async function () {
      const encStake = await encryptU64(liarsDiceAddr, player1, STAKE);
      await liarsDice.connect(player1).createMatch(encStake.handles[0], encStake.inputProof, false);
      expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT - STAKE);

      await expect(liarsDice.connect(player1).cancelMatch(1n)).to.emit(liarsDice, "MatchCancelled");
      expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT);
    });
  });

  // =========================================================================
  // 3. HEADS-UP TEXAS HOLD'EM
  // =========================================================================
  describe("HeadsUpHoldem", function () {
    // Helper: card(rank 0..12 [2..A], suit 0..3 [C,D,H,S])
    const card = (rank: number, suit: number) => suit * 13 + rank;

    it("evaluate7Cards ranks all 9 Texas Hold'em categories and wheel straights accurately", async function () {
      // High Card: A-K-9-7-5 (offsuit)
      const highCard = await holdem.evaluate7Cards([
        card(12, 0), card(11, 1), card(7, 2), card(5, 3), card(3, 0), card(1, 1), card(0, 2),
      ]);
      // One Pair: Pair of 2s
      const onePair = await holdem.evaluate7Cards([
        card(0, 0), card(0, 1), card(12, 2), card(10, 3), card(7, 0), card(4, 1), card(2, 2),
      ]);
      // Two Pair: 4s and 2s
      const twoPair = await holdem.evaluate7Cards([
        card(2, 0), card(2, 1), card(0, 2), card(0, 3), card(12, 0), card(7, 1), card(5, 2),
      ]);
      // Three of a Kind: Trip 3s
      const trips = await holdem.evaluate7Cards([
        card(1, 0), card(1, 1), card(1, 2), card(12, 3), card(9, 0), card(5, 1), card(3, 2),
      ]);
      // Wheel Straight: A-2-3-4-5
      const wheel = await holdem.evaluate7Cards([
        card(12, 0), card(0, 1), card(1, 2), card(2, 3), card(3, 0), card(9, 1), card(11, 2),
      ]);
      // 6-High Straight: 2-3-4-5-6
      const sixStraight = await holdem.evaluate7Cards([
        card(0, 0), card(1, 1), card(2, 2), card(3, 3), card(4, 0), card(10, 1), card(12, 2),
      ]);
      // Flush: 5 Hearts
      const flush = await holdem.evaluate7Cards([
        card(12, 2), card(9, 2), card(6, 2), card(3, 2), card(0, 2), card(11, 0), card(10, 1),
      ]);
      // Full House: 2s full of 3s
      const fullHouse = await holdem.evaluate7Cards([
        card(0, 0), card(0, 1), card(0, 2), card(1, 0), card(1, 1), card(12, 2), card(11, 3),
      ]);
      // Four of a Kind: Quad 5s
      const quads = await holdem.evaluate7Cards([
        card(3, 0), card(3, 1), card(3, 2), card(3, 3), card(12, 0), card(10, 1), card(8, 2),
      ]);
      // Straight Flush: 5-6-7-8-9 Spades
      const straightFlush = await holdem.evaluate7Cards([
        card(3, 3), card(4, 3), card(5, 3), card(6, 3), card(7, 3), card(12, 0), card(11, 1),
      ]);
      // Royal Flush: T-J-Q-K-A Clubs
      const royalFlush = await holdem.evaluate7Cards([
        card(8, 0), card(9, 0), card(10, 0), card(11, 0), card(12, 0), card(0, 1), card(1, 2),
      ]);

      expect(highCard).to.be.lt(onePair);
      expect(onePair).to.be.lt(twoPair);
      expect(twoPair).to.be.lt(trips);
      expect(trips).to.be.lt(wheel);
      expect(wheel).to.be.lt(sixStraight);
      expect(sixStraight).to.be.lt(flush);
      expect(flush).to.be.lt(fullHouse);
      expect(fullHouse).to.be.lt(quads);
      expect(quads).to.be.lt(straightFlush);
      expect(straightFlush).to.be.lt(royalFlush);
    });

    it("2P PvP Fold Privacy: folding awards pot immediately and NEVER decrypts either player's hole cards", async function () {
      const encAnte = await encryptU64(holdemAddr, player1, STAKE);
      await holdem.connect(player1).createTable(encAnte.handles[0], encAnte.inputProof, false);
      const tableId = 1n;

      await holdem.connect(player2).joinTable(tableId);

      const [, , p1Hole, p2Hole, board] = await holdem.getTableHandles(tableId);

      // ACL isolation: P1 sees P1 hole only; P2 sees P2 hole only; neither sees board yet
      const p1c0 = await fhevm.userDecryptEuint(FhevmType.euint8, p1Hole[0], holdemAddr, player1);
      const p2c0 = await fhevm.userDecryptEuint(FhevmType.euint8, p2Hole[0], holdemAddr, player2);
      expect(p1c0).to.be.lt(52n);
      expect(p2c0).to.be.lt(52n);

      await expectUserDecryptFails(
        fhevm.userDecryptEuint(FhevmType.euint8, p2Hole[0], holdemAddr, player1)
      );
      await expectUserDecryptFails(
        fhevm.userDecryptEuint(FhevmType.euint8, p1Hole[0], holdemAddr, player2)
      );
      await expectPublicDecryptFails([board[0]]);

      // P1 raises 50 cCHIP on PreFlop
      const raiseAmt = 50n * 10n ** 6n;
      const encRaise = await encryptU64(holdemAddr, player1, raiseAmt);
      await holdem.connect(player1).raise(tableId, encRaise.handles[0], encRaise.inputProof);

      // P2 folds!
      await expect(holdem.connect(player2).fold(tableId))
        .to.emit(holdem, "HoldemFolded")
        .withArgs(tableId, player2.address, player1.address);

      const t = await holdem.getTable(tableId);
      expect(t.street).to.equal(7n); // Settled
      expect(t.foldedBy).to.equal(player2.address);
      expect(t.winner).to.equal(player1.address);

      // P1 gets full pot (P1's ante+raise + P2's ante => net +STAKE)
      expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT + STAKE);
      expect(await decryptBalance(player2)).to.equal(FAUCET_AMOUNT - STAKE);

      // CRITICAL PRIVACY CHECK: Neither player's hole cards are publicly decryptable after fold!
      await expectPublicDecryptFails([p1Hole[0]]);
      await expectPublicDecryptFails([p2Hole[0]]);
    });

    it("2P PvP Showdown: reveals Flop/Turn/River incrementally, verifies KMS proof, and settles exact 7-card showdown", async function () {
      const encAnte = await encryptU64(holdemAddr, player1, STAKE);
      await holdem.connect(player1).createTable(encAnte.handles[0], encAnte.inputProof, false);
      const tableId = 1n;
      await holdem.connect(player2).joinTable(tableId);

      const [, , p1Hole, p2Hole, board] = await holdem.getTableHandles(tableId);

      // PreFlop: P1 checks, P2 checks -> advances to Flop
      await holdem.connect(player1).checkOrCall(tableId);
      await expect(holdem.connect(player2).checkOrCall(tableId))
        .to.emit(holdem, "StreetAdvanced")
        .withArgs(tableId, 3); // Flop

      // Flop cards [0..2] are now publicly decryptable; Turn [3] and hole cards still hidden!
      const flopDec = await fhevm.publicDecrypt([board[0], board[1], board[2]]);
      expect(flopDec.decryptionProof).to.not.equal("0x");
      await expectPublicDecryptFails([board[3]]);
      await expectPublicDecryptFails([p1Hole[0]]);

      // Flop: P1 raises 50 cCHIP, P2 calls -> advances to Turn
      const raiseAmt = 50n * 10n ** 6n;
      const encRaise = await encryptU64(holdemAddr, player1, raiseAmt);
      await holdem.connect(player1).raise(tableId, encRaise.handles[0], encRaise.inputProof);
      await expect(holdem.connect(player2).checkOrCall(tableId))
        .to.emit(holdem, "StreetAdvanced")
        .withArgs(tableId, 4); // Turn

      // Turn card [3] is now publicly decryptable
      const turnDec = await fhevm.publicDecrypt([board[3]]);
      expect(turnDec.decryptionProof).to.not.equal("0x");

      // Turn: check / check -> River
      await holdem.connect(player1).checkOrCall(tableId);
      await expect(holdem.connect(player2).checkOrCall(tableId))
        .to.emit(holdem, "StreetAdvanced")
        .withArgs(tableId, 5); // River

      // River card [4] is now publicly decryptable; hole cards still private
      const riverDec = await fhevm.publicDecrypt([board[4]]);
      expect(riverDec.decryptionProof).to.not.equal("0x");
      await expectPublicDecryptFails([p2Hole[0]]);

      // River: check / check -> Showdown (all 4 hole cards become publicly decryptable!)
      await holdem.connect(player1).checkOrCall(tableId);
      await expect(holdem.connect(player2).checkOrCall(tableId)).to.emit(holdem, "ShowdownReady");

      const handles = await holdem.getPublicDecryptHandles(tableId);
      expect(handles.length).to.equal(9);
      const decrypted = await fhevm.publicDecrypt(handles);

      await expect(
        holdem
          .connect(outsider)
          .settleShowdown(tableId, decrypted.abiEncodedClearValues, decrypted.decryptionProof)
      ).to.emit(holdem, "HoldemSettled");

      const t = await holdem.getTable(tableId);
      expect(t.street).to.equal(7n); // Settled

      // Verify all 9 resolved cards are strictly distinct and within 0..51
      const revealed = await holdem.getRevealedCards(tableId);
      const nineCards = [...revealed.board, ...revealed.p1Hole, ...revealed.p2Hole];
      const unique = new Set(nineCards.map((c) => Number(c)));
      expect(unique.size).to.equal(9);
      for (const c of unique) {
        expect(c).to.be.gte(0).and.lt(52);
      }

      // Verify exact balance settlement (each player put in STAKE + raiseAmt)
      const totalContributed = STAKE + raiseAmt;
      if (t.isTie) {
        expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT);
        expect(await decryptBalance(player2)).to.equal(FAUCET_AMOUNT);
      } else if (t.winner === player1.address) {
        expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT + totalContributed);
        expect(await decryptBalance(player2)).to.equal(FAUCET_AMOUNT - totalContributed);
      } else {
        expect(t.winner).to.equal(player2.address);
        expect(await decryptBalance(player2)).to.equal(FAUCET_AMOUNT + totalContributed);
        expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT - totalContributed);
      }
    });

    it("Solo-Bot mode: plays full hand via session key against encrypted bot and settles showdown", async function () {
      const encAnte = await encryptU64(holdemAddr, p1Session, STAKE);
      await holdem.connect(p1Session).createTable(encAnte.handles[0], encAnte.inputProof, true);
      const tableId = 1n;

      const [, , p1Hole, botHole] = await holdem.getTableHandles(tableId);

      // P1 + session key can decrypt P1 hole cards, CANNOT decrypt Bot hole cards
      const c0 = await fhevm.userDecryptEuint(FhevmType.euint8, p1Hole[0], holdemAddr, p1Session);
      expect(c0).to.be.lt(52n);
      await expectUserDecryptFails(
        fhevm.userDecryptEuint(FhevmType.euint8, botHole[0], holdemAddr, player1)
      );

      // PreFlop: check -> Flop
      await holdem.connect(p1Session).checkOrCall(tableId);
      // Flop: raise 50 cCHIP (Bot matches!) -> Turn
      const raiseAmt = 50n * 10n ** 6n;
      const encRaise = await encryptU64(holdemAddr, p1Session, raiseAmt);
      await holdem.connect(p1Session).raise(tableId, encRaise.handles[0], encRaise.inputProof);
      // Turn: check -> River
      await holdem.connect(p1Session).checkOrCall(tableId);
      // River: check -> Showdown
      await expect(holdem.connect(p1Session).checkOrCall(tableId)).to.emit(holdem, "ShowdownReady");

      const handles = await holdem.getPublicDecryptHandles(tableId);
      const decrypted = await fhevm.publicDecrypt(handles);

      await expect(
        holdem
          .connect(p1Session)
          .settleShowdown(tableId, decrypted.abiEncodedClearValues, decrypted.decryptionProof)
      ).to.emit(holdem, "HoldemSettled");

      const t = await holdem.getTable(tableId);
      expect(t.street).to.equal(7n); // Settled

      const contributed = STAKE + raiseAmt;
      if (t.isTie) {
        expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT);
      } else if (t.winner === player1.address) {
        expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT + contributed);
      } else {
        expect(t.winner).to.equal(ethers.ZeroAddress);
        expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT - contributed);
      }
    });

    it("Solo-Bot Fold Privacy & 2P cancelTable refund", async function () {
      // Solo fold: hole cards remain private, house keeps ante
      const encAnte = await encryptU64(holdemAddr, player1, STAKE);
      await holdem.connect(player1).createTable(encAnte.handles[0], encAnte.inputProof, true);
      const [, , p1Hole, botHole] = await holdem.getTableHandles(1n);

      await expect(holdem.connect(player1).fold(1n))
        .to.emit(holdem, "HoldemFolded")
        .withArgs(1n, player1.address, ethers.ZeroAddress);

      await expectPublicDecryptFails([p1Hole[0]]);
      await expectPublicDecryptFails([botHole[0]]);
      expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT - STAKE);

      // 2P cancelTable refunds ante
      const encAnte2 = await encryptU64(holdemAddr, player1, STAKE);
      await holdem.connect(player1).createTable(encAnte2.handles[0], encAnte2.inputProof, false);
      expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT - STAKE * 2n);

      await expect(holdem.connect(player1).cancelTable(2n)).to.emit(holdem, "TableCancelled");
      expect(await decryptBalance(player1)).to.equal(FAUCET_AMOUNT - STAKE);
    });
  });
});
