import { expect } from "chai";
import { ethers, fhevm } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { FhevmType } from "@fhevm/mock-utils";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type {
  ConfidentialChip,
  CasinoVault,
  ConfidentialBlackjack,
} from "../typechain-types";

function evalHand(cards: number[]): { total: number; softAces: number } {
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

function evalOutcome(
  playerTotal: number,
  playerCardCount: number,
  dealerInitialTotal: number,
  dealerFinalTotal: number
): number {
  const pBust = playerTotal > 21;
  const dBust = dealerFinalTotal > 21;
  const pNaturalBJ = playerCardCount === 2 && playerTotal === 21;
  const dNaturalBJ = dealerInitialTotal === 21;

  if (pNaturalBJ && dNaturalBJ) return 1; // Push
  if (pNaturalBJ && !dNaturalBJ) return 3; // Blackjack
  if (pBust) return 0; // Loss
  if (dNaturalBJ && !pNaturalBJ) return 0; // Loss
  if (dBust || playerTotal > dealerFinalTotal) return 2; // Win
  if (playerTotal === dealerFinalTotal) return 1; // Push
  return 0; // Loss
}

function expectedPayout(bet: bigint, outcome: number): bigint {
  if (outcome === 1) return bet;
  if (outcome === 2) return bet * 2n;
  if (outcome === 3) return (bet * 5n) / 2n;
  return 0n;
}

describe("ConfidentialBlackjack", function () {
  const FAUCET_AMOUNT = 1_000n * 10n ** 6n;
  const HOUSE_LIQUIDITY = 1_000_000n * 10n ** 6n;

  let owner: HardhatEthersSigner;
  let player: HardhatEthersSigner;
  let sessionKey: HardhatEthersSigner;
  let attacker: HardhatEthersSigner;

  let cChip: ConfidentialChip;
  let vault: CasinoVault;
  let blackjack: ConfidentialBlackjack;

  let cChipAddr: string;
  let vaultAddr: string;
  let bjAddr: string;

  async function decryptBalance(holder: HardhatEthersSigner): Promise<bigint> {
    const handle = await cChip.confidentialBalanceOf(holder.address);
    if (handle === ethers.ZeroHash) return 0n;
    return fhevm.userDecryptEuint(FhevmType.euint64, handle, cChipAddr, holder);
  }

  async function encryptBet(amount: bigint, caller: HardhatEthersSigner) {
    return fhevm.createEncryptedInput(bjAddr, caller.address).add64(amount).encrypt();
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

    const BJFactory = await ethers.getContractFactory("ConfidentialBlackjack");
    blackjack = (await BJFactory.connect(owner).deploy(vaultAddr)) as unknown as ConfidentialBlackjack;
    await blackjack.waitForDeployment();
    bjAddr = await blackjack.getAddress();

    // Authorize game, seed house bankroll, fund player, approve operator, register session key
    await vault.connect(owner).registerGame(bjAddr, true);
    await cChip.connect(owner).mintHouseLiquidity(vaultAddr, HOUSE_LIQUIDITY);
    await cChip.connect(player).claimFaucet();

    const expiry = (await time.latest()) + 86400;
    await cChip.connect(player).setOperator(vaultAddr, expiry);
    await vault.connect(player).registerSessionKey(sessionKey.address, expiry);
  });

  it("rejects zero vault address in constructor", async function () {
    const BJFactory = await ethers.getContractFactory("ConfidentialBlackjack");
    await expect(BJFactory.connect(owner).deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(
      blackjack,
      "InvalidVaultAddress"
    );
  });

  it("deals cards, enforces ACL isolation on dealer hole card, and blocks unauthorized actors", async function () {
    const bet = 100n * 10n ** 6n;
    const enc = await encryptBet(bet, player);

    await expect(blackjack.connect(player).deal(enc.handles[0], enc.inputProof)).to.emit(
      blackjack,
      "GameDealt"
    );

    expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT - bet);

    const handles = await blackjack.getGameHandles(1);
    expect(handles.player).to.equal(player.address);
    expect(handles.state).to.equal(1n); // Active
    expect(handles.playerCardCount).to.equal(2n);
    expect(handles.betHandle).to.not.equal(ethers.ZeroHash);
    expect(handles.dealerCardHandles[1]).to.not.equal(ethers.ZeroHash);

    // Player can decrypt own cards, dealer up-card, playerTotal, and playerBust
    const pCard0 = Number(
      await fhevm.userDecryptEuint(FhevmType.euint8, handles.playerCardHandles[0], bjAddr, player)
    );
    const pCard1 = Number(
      await fhevm.userDecryptEuint(FhevmType.euint8, handles.playerCardHandles[1], bjAddr, player)
    );
    const dUpCard = Number(
      await fhevm.userDecryptEuint(FhevmType.euint8, handles.dealerCardHandles[0], bjAddr, player)
    );
    const pTotal = Number(
      await fhevm.userDecryptEuint(FhevmType.euint8, handles.playerTotalHandle, bjAddr, player)
    );
    const pBust = await fhevm.userDecryptEbool(handles.playerBustHandle, bjAddr, player);

    expect(pCard0).to.be.gte(0).and.lte(51);
    expect(pCard1).to.be.gte(0).and.lte(51);
    expect(dUpCard).to.be.gte(0).and.lte(51);
    expect(pTotal).to.equal(evalHand([pCard0, pCard1]).total);
    expect(pBust).to.equal(false);

    // ACL isolation: player MUST NOT be able to decrypt dealer hole card or dealerTotal before stand
    await expect(
      fhevm.userDecryptEuint(FhevmType.euint8, handles.dealerCardHandles[1], bjAddr, player)
    ).to.be.rejected;
    await expect(
      fhevm.userDecryptEuint(FhevmType.euint8, handles.dealerTotalHandle, bjAddr, player)
    ).to.be.rejected;

    // Attacker cannot decrypt player's card or act on player's game
    await expect(
      fhevm.userDecryptEuint(FhevmType.euint8, handles.playerCardHandles[0], bjAddr, attacker)
    ).to.be.rejected;

    await expect(blackjack.connect(attacker).hit.staticCall(1))
      .to.be.revertedWithCustomError(blackjack, "NotGamePlayer")
      .withArgs(1, attacker.address);
    await expect(blackjack.connect(attacker).stand.staticCall(1))
      .to.be.revertedWithCustomError(blackjack, "NotGamePlayer")
      .withArgs(1, attacker.address);
  });

  it("supports hit up to 5 cards with branchless soft-Ace tracking and bust freeze", async function () {
    const bet = 50n * 10n ** 6n;
    const enc = await encryptBet(bet, player);
    await blackjack.connect(player).deal(enc.handles[0], enc.inputProof);

    let handles = await blackjack.getGameHandles(1);
    const cards: number[] = [
      Number(await fhevm.userDecryptEuint(FhevmType.euint8, handles.playerCardHandles[0], bjAddr, player)),
      Number(await fhevm.userDecryptEuint(FhevmType.euint8, handles.playerCardHandles[1], bjAddr, player)),
    ];

    let frozenTotal = evalHand(cards).total;
    let wasBust = frozenTotal > 21;

    // Hit 3 times to reach max 5 cards
    for (let slot = 2; slot < 5; slot++) {
      await expect(blackjack.connect(player).hit(1)).to.emit(blackjack, "PlayerHit");
      handles = await blackjack.getGameHandles(1);
      expect(handles.playerCardCount).to.equal(BigInt(slot + 1));

      const newCard = Number(
        await fhevm.userDecryptEuint(FhevmType.euint8, handles.playerCardHandles[slot], bjAddr, player)
      );
      expect(newCard).to.be.gte(0).and.lte(51);

      if (!wasBust) {
        cards.push(newCard);
        frozenTotal = evalHand(cards).total;
        wasBust = frozenTotal > 21;
      }

      const onChainTotal = Number(
        await fhevm.userDecryptEuint(FhevmType.euint8, handles.playerTotalHandle, bjAddr, player)
      );
      const onChainBust = await fhevm.userDecryptEbool(handles.playerBustHandle, bjAddr, player);

      expect(onChainTotal).to.equal(frozenTotal);
      expect(onChainBust).to.equal(wasBust);
    }

    // 6th card reverts with MaxPlayerCardsReached
    await expect(blackjack.connect(player).hit.staticCall(1))
      .to.be.revertedWithCustomError(blackjack, "MaxPlayerCardsReached")
      .withArgs(1);
  });

  it("completes full stand -> publicDecrypt -> revealShowdown flow with exact payout math across multiple hands", async function () {
    const bet = 100n * 10n ** 6n;
    let runningBalance = FAUCET_AMOUNT;

    for (let round = 1; round <= 4; round++) {
      const enc = await encryptBet(bet, player);
      await blackjack.connect(player).deal(enc.handles[0], enc.inputProof);

      // Stand on round 1 & 2, hit once on round 3 & 4
      if (round >= 3) {
        await blackjack.connect(player).hit(round);
      }

      const preStandHandles = await blackjack.getGameHandles(round);
      const dUpCard = Number(
        await fhevm.userDecryptEuint(FhevmType.euint8, preStandHandles.dealerCardHandles[0], bjAddr, player)
      );
      const pTotalBefore = Number(
        await fhevm.userDecryptEuint(FhevmType.euint8, preStandHandles.playerTotalHandle, bjAddr, player)
      );
      const pCardCount = Number(preStandHandles.playerCardCount);

      await expect(blackjack.connect(player).stand(round)).to.emit(blackjack, "GameSettled");

      // Cannot hit or stand again after settle
      await expect(blackjack.connect(player).hit.staticCall(round))
        .to.be.revertedWithCustomError(blackjack, "GameNotActive")
        .withArgs(round);

      // Public decryption + KMS proof verification
      const showdownHandles = await blackjack.getShowdownHandles(round);
      expect(showdownHandles.length).to.equal(7);

      const decrypted = await fhevm.publicDecrypt(showdownHandles);
      const holeCard = Number(decrypted.clearValues[showdownHandles[0]]);
      const extra0 = Number(decrypted.clearValues[showdownHandles[1]]);
      const extra1 = Number(decrypted.clearValues[showdownHandles[2]]);
      const extra2 = Number(decrypted.clearValues[showdownHandles[3]]);
      const dealerTotal = Number(decrypted.clearValues[showdownHandles[4]]);
      const playerTotal = Number(decrypted.clearValues[showdownHandles[5]]);
      const outcome = Number(decrypted.clearValues[showdownHandles[6]]);

      await expect(
        blackjack
          .connect(player)
          .revealShowdown(round, decrypted.abiEncodedClearValues, decrypted.decryptionProof)
      )
        .to.emit(blackjack, "ShowdownRevealed")
        .withArgs(round, player.address, holeCard, [extra0, extra1, extra2], dealerTotal, playerTotal, outcome);

      // Re-verifying after reveal reverts
      await expect(
        blackjack
          .connect(player)
          .revealShowdown.staticCall(round, decrypted.abiEncodedClearValues, decrypted.decryptionProof)
      )
        .to.be.revertedWithCustomError(blackjack, "GameNotSettled")
        .withArgs(round);

      // Verify dealer hand math and outcome against reference evaluator
      const dealerInitTotal = evalHand([dUpCard, holeCard]).total;
      const dealerFinalTotal = evalHand([dUpCard, holeCard, extra0, extra1, extra2]).total;
      expect(playerTotal).to.equal(pTotalBefore);
      expect(dealerTotal).to.equal(dealerFinalTotal);

      // Verify conditional draw sentinel logic
      if (dealerInitTotal >= 17) {
        expect(extra0).to.equal(255);
        expect(extra1).to.equal(255);
        expect(extra2).to.equal(255);
      }

      const expectedOut = evalOutcome(playerTotal, pCardCount, dealerInitTotal, dealerFinalTotal);
      expect(outcome).to.equal(expectedOut);

      // Verify encrypted payout and actual cCHIP balance delta
      const postHandles = await blackjack.getGameHandles(round);
      const decryptedPayout = await fhevm.userDecryptEuint(
        FhevmType.euint64,
        postHandles.payoutHandle,
        bjAddr,
        player
      );
      const expPay = expectedPayout(bet, outcome);
      expect(decryptedPayout).to.equal(expPay);

      runningBalance = runningBalance - bet + expPay;
      expect(await decryptBalance(player)).to.equal(runningBalance);
    }
  });

  it("supports zero-popup session key gameplay with dual owner+actor ACL decryption", async function () {
    const bet = 120n * 10n ** 6n;
    const enc = await encryptBet(bet, sessionKey);

    await blackjack.connect(sessionKey).deal(enc.handles[0], enc.inputProof);
    await blackjack.connect(sessionKey).hit(1);
    await blackjack.connect(sessionKey).stand(1);

    const handles = await blackjack.getGameHandles(1);
    expect(handles.player).to.equal(player.address);

    // Both primary owner and session key can decrypt player's private handles and payout
    const ownerCard2 = await fhevm.userDecryptEuint(
      FhevmType.euint8,
      handles.playerCardHandles[2],
      bjAddr,
      player
    );
    const sessionCard2 = await fhevm.userDecryptEuint(
      FhevmType.euint8,
      handles.playerCardHandles[2],
      bjAddr,
      sessionKey
    );
    expect(ownerCard2).to.equal(sessionCard2);

    const ownerPayout = await fhevm.userDecryptEuint(
      FhevmType.euint64,
      handles.payoutHandle,
      bjAddr,
      player
    );
    const sessionPayout = await fhevm.userDecryptEuint(
      FhevmType.euint64,
      handles.payoutHandle,
      bjAddr,
      sessionKey
    );
    expect(ownerPayout).to.equal(sessionPayout);
    expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT - bet + ownerPayout);
    expect(await decryptBalance(sessionKey)).to.equal(0n);
  });

  it("rejects tampered cleartexts in revealShowdown and handles insufficient balance safely", async function () {
    // 1. Insufficient balance -> actualBet == 0, payout == 0
    const oversizedBet = 5_000n * 10n ** 6n;
    const enc = await encryptBet(oversizedBet, player);
    await blackjack.connect(player).deal(enc.handles[0], enc.inputProof);
    await blackjack.connect(player).stand(1);

    const handles = await blackjack.getGameHandles(1);
    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, handles.betHandle, bjAddr, player)
    ).to.equal(0n);
    expect(
      await fhevm.userDecryptEuint(FhevmType.euint64, handles.payoutHandle, bjAddr, player)
    ).to.equal(0n);
    expect(await decryptBalance(player)).to.equal(FAUCET_AMOUNT);

    // 2. Tampered cleartexts fail FHE.checkSignatures
    const showdownHandles = await blackjack.getShowdownHandles(1);
    const decrypted = await fhevm.publicDecrypt(showdownHandles);
    const forgedCleartexts = ethers.AbiCoder.defaultAbiCoder().encode(
      ["uint8", "uint8", "uint8", "uint8", "uint8", "uint8", "uint8"],
      [0, 255, 255, 255, 17, 21, 3]
    );

    if (forgedCleartexts !== decrypted.abiEncodedClearValues) {
      await expect(
        blackjack
          .connect(player)
          .revealShowdown.staticCall(1, forgedCleartexts, decrypted.decryptionProof)
      ).to.be.reverted;
    }
  });
});
