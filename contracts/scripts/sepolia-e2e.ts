import * as fs from "fs";
import * as path from "path";
import hre, { ethers } from "hardhat";
import type { ContractTransactionResponse, EventLog, Log } from "ethers";
import type {
  ConfidentialChip,
  CasinoVault,
  EncryptedMines,
  ConfidentialBlackjack,
  SealedCrash,
  CarrotInABox,
} from "../typechain-types";

interface DeploymentFile {
  network: string;
  chainId: number;
  deployer: string;
  deployedAt: string;
  houseLiquidityBaseUnits: string;
  contracts: {
    ConfidentialChip: string;
    CasinoVault: string;
    ConfidentialBlackjack: string;
    EncryptedMines: string;
    SealedCrash: string;
    ConfidentialDice: string;
    ConfidentialRoulette: string;
    CarrotInABox: string;
    LiarsDice: string;
    HeadsUpHoldem: string;
  };
}

interface TxRecord {
  step: string;
  signer: "deployer" | "session";
  hash: string;
  blockNumber: number;
  gasUsed: bigint;
  details: string;
}

const txRecords: TxRecord[] = [];
const BET_25_CCHIP = 25n * 10n ** 6n; // 25 cCHIP (6 decimals)

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function mineIndicesFromMask(mask: number): number[] {
  const indices: number[] = [];
  for (let i = 0; i < 25; i++) {
    if (((mask >>> i) & 1) === 1) {
      indices.push(i);
    }
  }
  return indices;
}

function formatCard(cardId: number): string {
  if (cardId === 255) return "NONE";
  const ranks = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
  const suits = ["♠", "♥", "♦", "♣"];
  const rank = ranks[cardId % 13] ?? `?`;
  const suit = suits[Math.floor(cardId / 13) % 4] ?? `?`;
  return `${rank}${suit} (#${cardId})`;
}

function formatOutcome(outcome: number): string {
  switch (outcome) {
    case 0:
      return "LOSS (0)";
    case 1:
      return "PUSH (1)";
    case 2:
      return "WIN (2)";
    case 3:
      return "BLACKJACK (3)";
    default:
      return `UNKNOWN (${outcome})`;
  }
}

async function waitTx(
  step: string,
  signer: "deployer" | "session",
  txPromise: Promise<ContractTransactionResponse>,
  details = ""
) {
  console.log(`\n[TX] ${step} (signer=${signer})...`);
  const tx = await txPromise;
  console.log(`     sent: ${tx.hash}`);
  const receipt = await tx.wait(1);
  if (!receipt || receipt.status !== 1) {
    throw new Error(`Transaction failed for step "${step}": ${tx.hash}`);
  }
  txRecords.push({
    step,
    signer,
    hash: receipt.hash,
    blockNumber: receipt.blockNumber,
    gasUsed: receipt.gasUsed,
    details,
  });
  console.log(
    `     confirmed: block=${receipt.blockNumber} gasUsed=${receipt.gasUsed.toString()} https://sepolia.etherscan.io/tx/${receipt.hash}`
  );
  return receipt;
}

function findParsedEvent(
  logs: readonly (EventLog | Log)[],
  iface: { parseLog: (log: { topics: readonly string[]; data: string }) => { name: string; args: any } | null },
  eventName: string
) {
  for (const log of logs) {
    try {
      const parsed = iface.parseLog({ topics: log.topics, data: log.data });
      if (parsed && parsed.name === eventName) {
        return parsed;
      }
    } catch {
      // ignore logs from other contracts
    }
  }
  throw new Error(`Event "${eventName}" not found in transaction receipt`);
}

async function publicDecryptWithRetry(
  handles: string[],
  label: string,
  maxWaitMs = 90_000
) {
  console.log(`\n[KMS] publicDecrypt (${label}) for ${handles.length} handle(s):`);
  handles.forEach((h, i) => console.log(`      handle[${i}] = ${h}`));

  const start = Date.now();
  let attempt = 0;
  let delayMs = 4000;

  while (true) {
    attempt++;
    try {
      const res = await hre.fhevm.publicDecrypt(handles);
      console.log(
        `[KMS] publicDecrypt (${label}) succeeded on attempt ${attempt} (${((Date.now() - start) / 1000).toFixed(1)}s)`
      );
      return res;
    } catch (err: any) {
      const elapsed = Date.now() - start;
      const msg = err?.message || String(err);
      if (elapsed >= maxWaitMs) {
        throw new Error(
          `KMS publicDecrypt (${label}) timed out after ${(elapsed / 1000).toFixed(1)}s (${attempt} attempts). Last error: ${msg}`
        );
      }
      console.log(
        `      attempt ${attempt} pending (${(elapsed / 1000).toFixed(1)}s elapsed): ${msg.slice(0, 140)} — retrying in ${delayMs / 1000}s...`
      );
      await sleep(delayMs);
      delayMs = Math.min(delayMs + 2000, 8000);
    }
  }
}

async function main() {
  const network = await ethers.provider.getNetwork();
  if (network.chainId !== 11155111n) {
    throw new Error(`Expected Sepolia (11155111), got chainId=${network.chainId.toString()}`);
  }

  const deploymentPath = path.resolve(__dirname, "../deployments/sepolia.json");
  const deployment: DeploymentFile = JSON.parse(fs.readFileSync(deploymentPath, "utf8"));

  const [deployer] = await ethers.getSigners();
  if (deployer.address.toLowerCase() !== deployment.deployer.toLowerCase()) {
    throw new Error(
      `Deployer mismatch: signer=${deployer.address}, sepolia.json=${deployment.deployer}`
    );
  }

  const startEthBalance = await ethers.provider.getBalance(deployer.address);
  console.log("======================================================================");
  console.log("HTTPZ CASINO — LIVE SEPOLIA FHEVM + KMS END-TO-END TEST");
  console.log("======================================================================");
  console.log(`Chain ID        : ${network.chainId.toString()}`);
  console.log(`Deployer        : ${deployer.address}`);
  console.log(`Deployer ETH    : ${ethers.formatEther(startEthBalance)} ETH`);
  console.log(`ConfidentialChip: ${deployment.contracts.ConfidentialChip}`);
  console.log(`CasinoVault     : ${deployment.contracts.CasinoVault}`);
  console.log(`EncryptedMines  : ${deployment.contracts.EncryptedMines}`);
  console.log(`Blackjack       : ${deployment.contracts.ConfidentialBlackjack}`);
  console.log(`SealedCrash     : ${deployment.contracts.SealedCrash}`);
  console.log(`CarrotInABox    : ${deployment.contracts.CarrotInABox}`);

  // Initialize FHEVM CLI API for live Sepolia Zama Relayer + KMS
  console.log("\n[INIT] Initializing hre.fhevm CLI API for Sepolia...");
  await hre.fhevm.initializeCLIApi();
  console.log(`[INIT] FHEVM CLI API ready (isMock=${hre.fhevm.isMock})`);
  if (hre.fhevm.isMock) {
    throw new Error("Expected live Sepolia FHEVM (isMock=false), but isMock=true");
  }

  // Attach contracts
  const cChip = (await ethers.getContractAt(
    "ConfidentialChip",
    deployment.contracts.ConfidentialChip
  )) as unknown as ConfidentialChip;
  const vault = (await ethers.getContractAt(
    "CasinoVault",
    deployment.contracts.CasinoVault
  )) as unknown as CasinoVault;
  const mines = (await ethers.getContractAt(
    "EncryptedMines",
    deployment.contracts.EncryptedMines
  )) as unknown as EncryptedMines;
  const blackjack = (await ethers.getContractAt(
    "ConfidentialBlackjack",
    deployment.contracts.ConfidentialBlackjack
  )) as unknown as ConfidentialBlackjack;
  const crash = (await ethers.getContractAt(
    "SealedCrash",
    deployment.contracts.SealedCrash
  )) as unknown as SealedCrash;
  const carrot = (await ethers.getContractAt(
    "CarrotInABox",
    deployment.contracts.CarrotInABox
  )) as unknown as CarrotInABox;

  // =========================================================================
  // STEP 1: SETUP (Deployer Wallet)
  // =========================================================================
  console.log("\n======================================================================");
  console.log("STEP 1: SETUP (Faucet + Operator + Ephemeral Session Key)");
  console.log("======================================================================");

  // 1a. claimFaucet()
  const faucetReceipt = await waitTx(
    "1a. ConfidentialChip.claimFaucet()",
    "deployer",
    cChip.connect(deployer).claimFaucet(),
    "1,000 cCHIP minted"
  );
  const faucetEv = findParsedEvent(faucetReceipt.logs, cChip.interface, "FaucetClaimed");
  console.log(`     FaucetClaimed transferred handle: ${faucetEv.args.transferred}`);

  // 1b. setOperator(CasinoVault, now + 3600)
  const latestBlock = await ethers.provider.getBlock("latest");
  const nowSec = Math.max(latestBlock?.timestamp ?? 0, Math.floor(Date.now() / 1000));
  const expiry = nowSec + 3600;
  await waitTx(
    "1b. ConfidentialChip.setOperator(CasinoVault, now+3600)",
    "deployer",
    cChip.connect(deployer).setOperator(deployment.contracts.CasinoVault, expiry),
    `expiry=${expiry}`
  );

  // 1c. Create ephemeral sessionWallet & fund 0.005 Sepolia ETH
  const sessionWallet = ethers.Wallet.createRandom().connect(ethers.provider);
  console.log(`\n[SESSION] Ephemeral sessionWallet: ${sessionWallet.address}`);
  await waitTx(
    "1c. Fund sessionWallet (0.005 ETH)",
    "deployer",
    deployer.sendTransaction({
      to: sessionWallet.address,
      value: ethers.parseEther("0.005"),
    }),
    `to=${sessionWallet.address}`
  );

  // 1d. registerSessionKey(sessionWallet.address, expiry)
  await waitTx(
    "1d. CasinoVault.registerSessionKey()",
    "deployer",
    vault.connect(deployer).registerSessionKey(sessionWallet.address, expiry),
    `session=${sessionWallet.address}`
  );

  // 1e. Verify resolveActor (retry briefly for load-balanced RPC read-after-write lag)
  let resolvedOwner = "";
  let resolvedActor = "";
  for (let attempt = 1; attempt <= 6; attempt++) {
    [resolvedOwner, resolvedActor] = await vault.resolveActor(sessionWallet.address);
    if (
      resolvedOwner.toLowerCase() === deployer.address.toLowerCase() &&
      resolvedActor.toLowerCase() === sessionWallet.address.toLowerCase()
    ) {
      break;
    }
    await sleep(2500);
  }
  console.log(
    `[VERIFY] CasinoVault.resolveActor(${sessionWallet.address}) => owner=${resolvedOwner}, actor=${resolvedActor}`
  );
  if (
    resolvedOwner.toLowerCase() !== deployer.address.toLowerCase() ||
    resolvedActor.toLowerCase() !== sessionWallet.address.toLowerCase()
  ) {
    throw new Error("resolveActor did not return (deployer, sessionWallet)!");
  }

  // =========================================================================
  // ROUND A: EncryptedMines (K=3) via sessionWallet
  // =========================================================================
  console.log("\n======================================================================");
  console.log("ROUND A: EncryptedMines (K=3) via sessionWallet");
  console.log("======================================================================");

  const minesInput = await hre.fhevm
    .createEncryptedInput(deployment.contracts.EncryptedMines, sessionWallet.address)
    .add64(BET_25_CCHIP)
    .encrypt();

  const minesStartReceipt = await waitTx(
    "A1. EncryptedMines.startGame(K=3, 25 cCHIP)",
    "session",
    mines.connect(sessionWallet).startGame(3, minesInput.handles[0], minesInput.inputProof)
  );
  const gameStartedEv = findParsedEvent(minesStartReceipt.logs, mines.interface, "GameStarted");
  const minesGameId: bigint = gameStartedEv.args.gameId;
  console.log(`     gameId=${minesGameId.toString()}, actualBetHandle=${gameStartedEv.args.actualBet}`);

  const tileReceipt = await waitTx(
    `A2. EncryptedMines.revealTile(gameId=${minesGameId}, tile=12)`,
    "session",
    mines.connect(sessionWallet).revealTile(minesGameId, 12)
  );
  const tileEv = findParsedEvent(tileReceipt.logs, mines.interface, "TileRevealed");
  console.log(`     tile=12 hitMineHandle=${tileEv.args.hitMine}`);

  const cashoutReceipt = await waitTx(
    `A3. EncryptedMines.cashout(gameId=${minesGameId})`,
    "session",
    mines.connect(sessionWallet).cashout(minesGameId)
  );
  const cashoutEv = findParsedEvent(cashoutReceipt.logs, mines.interface, "GameCashedOut");
  console.log(
    `     safeClicks=${cashoutEv.args.safeClicks}, multiplierBps=${cashoutEv.args.multiplierBps}, payoutHandle=${cashoutEv.args.payout}`
  );

  const minesRevealHandles = Array.from(await mines.getRevealHandles(minesGameId));
  const minesDecrypted = await publicDecryptWithRetry(minesRevealHandles, "EncryptedMines");

  const revealBoardReceipt = await waitTx(
    `A4. EncryptedMines.revealBoard(gameId=${minesGameId})`,
    "session",
    mines
      .connect(sessionWallet)
      .revealBoard(
        minesGameId,
        minesDecrypted.abiEncodedClearValues,
        minesDecrypted.decryptionProof
      )
  );
  const boardRevealedEv = findParsedEvent(revealBoardReceipt.logs, mines.interface, "BoardRevealed");
  const mineMaskPlain = Number(boardRevealedEv.args.mineMaskPlain);
  const survived = Boolean(boardRevealedEv.args.survived);
  const mineCountVerified = popcount32(mineMaskPlain);
  const minePositions = mineIndicesFromMask(mineMaskPlain);
  console.log(
    `[RESULT A] gameId=${minesGameId} | mineMask=0x${mineMaskPlain.toString(16)} | popcount=${mineCountVerified} | mines=[${minePositions.join(", ")}] | tile12Hit=${minePositions.includes(12)} | survived=${survived}`
  );
  if (mineCountVerified !== 3) {
    throw new Error(`Expected exactly 3 mines in mineMask, got ${mineCountVerified}`);
  }

  // =========================================================================
  // ROUND B: ConfidentialBlackjack via sessionWallet
  // =========================================================================
  console.log("\n======================================================================");
  console.log("ROUND B: ConfidentialBlackjack via sessionWallet");
  console.log("======================================================================");

  const bjInput = await hre.fhevm
    .createEncryptedInput(deployment.contracts.ConfidentialBlackjack, sessionWallet.address)
    .add64(BET_25_CCHIP)
    .encrypt();

  const bjDealReceipt = await waitTx(
    "B1. ConfidentialBlackjack.deal(25 cCHIP)",
    "session",
    blackjack.connect(sessionWallet).deal(bjInput.handles[0], bjInput.inputProof)
  );
  const dealtEv = findParsedEvent(bjDealReceipt.logs, blackjack.interface, "GameDealt");
  const bjGameId: bigint = dealtEv.args.gameId;
  console.log(
    `     gameId=${bjGameId.toString()} | p0=${dealtEv.args.playerCard0} | p1=${dealtEv.args.playerCard1} | dUp=${dealtEv.args.dealerUpCard} | dHole=${dealtEv.args.dealerHoleCard}`
  );

  const bjStandReceipt = await waitTx(
    `B2. ConfidentialBlackjack.stand(gameId=${bjGameId})`,
    "session",
    blackjack.connect(sessionWallet).stand(bjGameId)
  );
  const bjSettledEv = findParsedEvent(bjStandReceipt.logs, blackjack.interface, "GameSettled");
  console.log(`     outcomeHandle=${bjSettledEv.args.outcome}, payoutHandle=${bjSettledEv.args.payout}`);

  const showdownHandles = Array.from(await blackjack.getShowdownHandles(bjGameId));
  const bjDecrypted = await publicDecryptWithRetry(showdownHandles, "ConfidentialBlackjack");

  const bjRevealReceipt = await waitTx(
    `B3. ConfidentialBlackjack.revealShowdown(gameId=${bjGameId})`,
    "session",
    blackjack
      .connect(sessionWallet)
      .revealShowdown(bjGameId, bjDecrypted.abiEncodedClearValues, bjDecrypted.decryptionProof)
  );
  const showdownEv = findParsedEvent(bjRevealReceipt.logs, blackjack.interface, "ShowdownRevealed");
  const holeCard = Number(showdownEv.args.dealerHoleCard);
  const extraCards = Array.from(showdownEv.args.dealerExtraCards).map((c: any) => Number(c));
  const dealerTotal = Number(showdownEv.args.dealerTotal);
  const playerTotal = Number(showdownEv.args.playerTotal);
  const outcome = Number(showdownEv.args.outcome);
  console.log(
    `[RESULT B] gameId=${bjGameId} | dealerHole=${formatCard(holeCard)} | dealerExtras=[${extraCards.map(formatCard).join(", ")}] | dealerTotal=${dealerTotal} | playerTotal=${playerTotal} | outcome=${formatOutcome(outcome)}`
  );

  // =========================================================================
  // ROUND C: SealedCrash via sessionWallet
  // =========================================================================
  console.log("\n======================================================================");
  console.log("ROUND C: SealedCrash (bet=25 cCHIP, target=1.50x) via sessionWallet");
  console.log("======================================================================");

  const crashInput = await hre.fhevm
    .createEncryptedInput(deployment.contracts.SealedCrash, sessionWallet.address)
    .add64(BET_25_CCHIP)
    .add16(150)
    .encrypt();

  const crashLaunchReceipt = await waitTx(
    "C1. SealedCrash.launch(25 cCHIP, target=150)",
    "session",
    crash
      .connect(sessionWallet)
      .launch(crashInput.handles[0], crashInput.handles[1], crashInput.inputProof)
  );
  const crashLaunchEv = findParsedEvent(crashLaunchReceipt.logs, crash.interface, "CrashLaunched");
  const crashRoundId: bigint = crashLaunchEv.args.roundId;
  const crashBpsHandle: string = crashLaunchEv.args.crashBpsHandle;
  console.log(`     roundId=${crashRoundId.toString()} | crashBpsHandle=${crashBpsHandle}`);

  const crashDecrypted = await publicDecryptWithRetry([crashBpsHandle], "SealedCrash");

  const crashRevealReceipt = await waitTx(
    `C2. SealedCrash.revealCrash(roundId=${crashRoundId})`,
    "session",
    crash
      .connect(sessionWallet)
      .revealCrash(
        crashRoundId,
        crashDecrypted.abiEncodedClearValues,
        crashDecrypted.decryptionProof
      )
  );
  const crashRevealedEv = findParsedEvent(crashRevealReceipt.logs, crash.interface, "CrashRevealed");
  const crashBpsPlain = Number(crashRevealedEv.args.crashBps);
  console.log(
    `[RESULT C] roundId=${crashRoundId} | crashPoint=${(crashBpsPlain / 100).toFixed(2)}x (${crashBpsPlain} bps) | target=1.50x | won=${crashBpsPlain >= 150}`
  );

  // =========================================================================
  // ROUND D: CarrotInABox (Solo Bot) via sessionWallet
  // =========================================================================
  console.log("\n======================================================================");
  console.log("ROUND D: CarrotInABox (Solo Bot, swap=false) via sessionWallet");
  console.log("======================================================================");

  const carrotInput = await hre.fhevm
    .createEncryptedInput(deployment.contracts.CarrotInABox, sessionWallet.address)
    .add64(BET_25_CCHIP)
    .encrypt();

  const carrotCreateReceipt = await waitTx(
    "D1. CarrotInABox.createRoom(25 cCHIP, solo=true)",
    "session",
    carrot.connect(sessionWallet).createRoom(carrotInput.handles[0], carrotInput.inputProof, true)
  );
  const roomCreatedEv = findParsedEvent(carrotCreateReceipt.logs, carrot.interface, "RoomCreated");
  const carrotRoomId: bigint = roomCreatedEv.args.roomId;
  console.log(
    `     roomId=${carrotRoomId.toString()} | stakeHandle=${roomCreatedEv.args.stake} | carrotHandle=${roomCreatedEv.args.carrotInBoxA}`
  );

  await waitTx(
    `D2. CarrotInABox.decideSwap(roomId=${carrotRoomId}, swap=false)`,
    "session",
    carrot.connect(sessionWallet).decideSwap(carrotRoomId, false)
  );

  const carrotHandles = Array.from(await carrot.getPublicDecryptHandles(carrotRoomId));
  const carrotDecrypted = await publicDecryptWithRetry(carrotHandles, "CarrotInABox");

  const carrotSettleReceipt = await waitTx(
    `D3. CarrotInABox.settleRoom(roomId=${carrotRoomId})`,
    "session",
    carrot
      .connect(sessionWallet)
      .settleRoom(
        carrotRoomId,
        carrotDecrypted.abiEncodedClearValues,
        carrotDecrypted.decryptionProof
      )
  );
  const carrotSettledEv = findParsedEvent(carrotSettleReceipt.logs, carrot.interface, "CarrotSettled");
  const carrotInBoxA = Boolean(carrotSettledEv.args.carrotInBoxA);
  const swapped = Boolean(carrotSettledEv.args.swapped);
  const winner: string = carrotSettledEv.args.winner;
  const winnerLabel =
    winner === ethers.ZeroAddress
      ? "Contract Bot (0x000...000)"
      : winner.toLowerCase() === deployer.address.toLowerCase()
        ? `Player (${winner})`
        : winner;
  console.log(
    `[RESULT D] roomId=${carrotRoomId} | carrotBox=${carrotInBoxA ? "Box A (Bot)" : "Box B (Player)"} | swapped=${swapped} | winner=${winnerLabel}`
  );

  // =========================================================================
  // STEP 4: CLEANUP (Revoke Session Key)
  // =========================================================================
  console.log("\n======================================================================");
  console.log("STEP 4: CLEANUP (Revoke Session Key & Balance Summary)");
  console.log("======================================================================");

  await waitTx(
    "4a. CasinoVault.revokeSessionKey()",
    "deployer",
    vault.connect(deployer).revokeSessionKey(sessionWallet.address),
    `revoked=${sessionWallet.address}`
  );

  let postOwner = "";
  let postActor = "";
  for (let attempt = 1; attempt <= 6; attempt++) {
    [postOwner, postActor] = await vault.resolveActor(sessionWallet.address);
    if (postOwner.toLowerCase() !== deployer.address.toLowerCase()) {
      break;
    }
    await sleep(2500);
  }
  console.log(
    `[VERIFY] Post-revoke resolveActor(${sessionWallet.address}) => owner=${postOwner}, actor=${postActor}`
  );
  if (postOwner.toLowerCase() === deployer.address.toLowerCase()) {
    throw new Error("Session key STILL resolves to deployer after revoke!");
  }

  const endDeployerBalance = await ethers.provider.getBalance(deployer.address);
  const endSessionBalance = await ethers.provider.getBalance(sessionWallet.address);
  const totalGasUsed = txRecords.reduce((acc, r) => acc + r.gasUsed, 0n);

  console.log("\n======================================================================");
  console.log("SUMMARY");
  console.log("======================================================================");
  console.log(`Total Confirmed Txs       : ${txRecords.length}`);
  console.log(`Total Gas Used            : ${totalGasUsed.toString()}`);
  console.log(`Deployer Start ETH        : ${ethers.formatEther(startEthBalance)} ETH`);
  console.log(`Deployer Remaining ETH    : ${ethers.formatEther(endDeployerBalance)} ETH`);
  console.log(
    `Deployer Net ETH Delta    : ${ethers.formatEther(startEthBalance - endDeployerBalance)} ETH`
  );
  console.log(`SessionWallet Remaining   : ${ethers.formatEther(endSessionBalance)} ETH`);

  console.log("\n--- TX TABLE ---");
  for (const r of txRecords) {
    console.log(
      `| ${r.step} | ${r.signer} | ${r.blockNumber} | ${r.gasUsed.toString()} | ${r.hash} |`
    );
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\n[FATAL ERROR]", err);
    process.exit(1);
  });
