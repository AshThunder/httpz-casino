import * as fs from "fs";
import * as path from "path";
import hre, { ethers } from "hardhat";
import type { ContractTransactionResponse, EventLog, Log } from "ethers";
import type {
  CasinoVault,
  ConfidentialCoinflip,
  ConfidentialPlinko,
  ConfidentialSlots,
  ConfidentialBaccarat,
  ConfidentialThreeCardPoker,
  ConfidentialKeno,
  ConfidentialHiLo,
} from "../typechain-types";

interface DeploymentFile {
  network: string;
  chainId: number;
  deployer: string;
  deployedAt: string;
  tokenSymbol: string;
  underlyingUsdt: string;
  houseLiquidityBaseUnits: string;
  contracts: {
    ConfidentialChip: string;
    CasinoVault: string;
    ConfidentialCoinflip: string;
    ConfidentialPlinko: string;
    ConfidentialSlots: string;
    ConfidentialBaccarat: string;
    ConfidentialThreeCardPoker: string;
    ConfidentialKeno: string;
    ConfidentialHiLo: string;
    [key: string]: string;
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

interface GameOutcomeRecord {
  game: string;
  roundOrGameId: string;
  playTxs: string[];
  revealTx: string;
  decryptedOutcome: string;
}

const USDT_MOCK_ABI = [
  "function mint(address to, uint256 amount) external",
  "function approve(address spender, uint256 amount) external returns (bool)",
  "function balanceOf(address account) external view returns (uint256)",
] as const;

const CUSDT_ABI = [
  "function wrap(address to, uint256 amount) external",
  "function setOperator(address operator, uint48 until) external",
  "function isOperator(address holder, address spender) external view returns (bool)",
  "function confidentialBalanceOf(address account) external view returns (bytes32)",
] as const;

const WRAP_1000_CUSDT = 1_000_000_000n; // 1,000 cUSDT (6 decimals)
const BET_25_CUSDT = 25n * 10n ** 6n; // 25 cUSDT (6 decimals)

const txRecords: TxRecord[] = [];
const gameOutcomes: GameOutcomeRecord[] = [];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatCardAceLow(cardId: number): string {
  if (cardId === 255) return "NONE";
  const ranks = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
  const suits = ["♠", "♥", "♦", "♣"];
  return `${ranks[cardId % 13] ?? "?"}${suits[Math.floor(cardId / 13) % 4] ?? "?"}(#${cardId})`;
}

function formatCardTwoLow(cardId: number): string {
  if (cardId === 255) return "NONE";
  const ranks = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
  const suits = ["♠", "♥", "♦", "♣"];
  return `${ranks[cardId % 13] ?? "?"}${suits[Math.floor(cardId / 13) % 4] ?? "?"}(#${cardId})`;
}

function formatSlotSymbol(sym: number): string {
  const names = ["Cherry", "Lemon", "Bell", "Diamond", "Spade", "GoldBar", "Crown", "Cipher7"];
  return `${names[sym] ?? "?"}(${sym})`;
}

function formatBaccaratOutcome(outcome: number): string {
  if (outcome === 0) return "PLAYER_WIN (0)";
  if (outcome === 1) return "BANKER_WIN (1)";
  if (outcome === 2) return "TIE (2)";
  return `UNKNOWN (${outcome})`;
}

function formatTcpOutcome(outcome: number): string {
  switch (outcome) {
    case 0:
      return "LOSS (0)";
    case 1:
      return "TIE (1)";
    case 2:
      return "WIN (2)";
    case 3:
      return "FOLD (3)";
    case 4:
      return "DEALER_NO_QUALIFY (4)";
    default:
      return `UNKNOWN (${outcome})`;
  }
}

function tileIndicesFromMask(mask: number, count = 25): number[] {
  const indices: number[] = [];
  for (let i = 0; i < count; i++) {
    if (((mask >>> i) & 1) === 1) {
      indices.push(i);
    }
  }
  return indices;
}

function isTransientNetworkError(err: any): boolean {
  const code = String(err?.code || err?.cause?.code || "");
  const msg = String(err?.message || err || "");
  if (
    [
      "ETIMEDOUT",
      "ECONNRESET",
      "ECONNREFUSED",
      "ENETUNREACH",
      "EAI_AGAIN",
      "UND_ERR_HEADERS_TIMEOUT",
      "UND_ERR_CONNECT_TIMEOUT",
      "UND_ERR_SOCKET",
    ].includes(code)
  ) {
    return true;
  }
  if (err?.name === "AggregateError") return true;
  return /ETIMEDOUT|ECONNRESET|ENETUNREACH|Headers Timeout|fetch failed|socket hang up|502|503|504|timeout|network error/i.test(
    msg
  );
}

async function withNetworkRetry<T>(fn: () => Promise<T>, label: string, attempts = 5): Promise<T> {
  let delayMs = 3000;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (err: any) {
      if (!isTransientNetworkError(err) || i === attempts) {
        throw err;
      }
      const msg = err?.message || err?.code || String(err);
      console.log(
        `     [NET RETRY] ${label} attempt ${i}/${attempts} hit transient error (${String(msg).slice(0, 120)}) — retrying in ${delayMs / 1000}s...`
      );
      await sleep(delayMs);
      delayMs = Math.min(delayMs + 2000, 10_000);
    }
  }
  throw new Error(`Unreachable retry failure for ${label}`);
}

async function waitForReceiptResilient(hash: string, step: string, timeoutMs = 180_000) {
  const start = Date.now();
  while (true) {
    try {
      const receipt = await ethers.provider.getTransactionReceipt(hash);
      if (receipt) {
        return receipt;
      }
    } catch (err: any) {
      const msg = err?.message || String(err);
      console.log(`     [RPC RETRY] getTransactionReceipt(${hash.slice(0, 10)}...) transient error: ${msg.slice(0, 120)}`);
    }
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Timed out waiting for receipt of ${step} (${hash}) after ${timeoutMs / 1000}s`);
    }
    await sleep(3500);
  }
}

async function waitTx(
  step: string,
  signer: "deployer" | "session",
  txFn: () => Promise<ContractTransactionResponse>,
  details = ""
) {
  console.log(`\n[TX] ${step} (signer=${signer})...`);
  const tx = await withNetworkRetry(txFn, `send:${step}`);
  console.log(`     sent: ${tx.hash}`);
  const receipt = await waitForReceiptResilient(tx.hash, step);
  if (!receipt || receipt.status !== 1) {
    throw new Error(`Transaction failed (status=${receipt?.status}) for step "${step}": ${tx.hash}`);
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
  iface: {
    parseLog: (log: { topics: readonly string[]; data: string }) => { name: string; args: any } | null;
  },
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

async function retryRead<T>(fn: () => Promise<T>, label: string, attempts = 6, delayMs = 2500): Promise<T> {
  let lastErr: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i < attempts) {
        console.log(`     [READ RETRY] ${label} attempt ${i}/${attempts} failed, retrying in ${delayMs}ms...`);
        await sleep(delayMs);
      }
    }
  }
  throw new Error(`Read "${label}" failed after ${attempts} attempts: ${String(lastErr)}`);
}

async function publicDecryptWithRetry(handles: string[], label: string, maxWaitMs = 120_000) {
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
  console.log("HTTPZ CASINO — LIVE SEPOLIA OFFICIAL cUSDT + 7-GAME FHEVM/KMS E2E");
  console.log("======================================================================");
  console.log(`Chain ID                  : ${network.chainId.toString()}`);
  console.log(`Deployer                  : ${deployer.address}`);
  console.log(`Deployer Start ETH        : ${ethers.formatEther(startEthBalance)} ETH`);
  console.log(`USDTMock                  : ${deployment.underlyingUsdt}`);
  console.log(`Official cUSDT            : ${deployment.contracts.ConfidentialChip}`);
  console.log(`CasinoVault               : ${deployment.contracts.CasinoVault}`);
  console.log(`ConfidentialCoinflip      : ${deployment.contracts.ConfidentialCoinflip}`);
  console.log(`ConfidentialPlinko        : ${deployment.contracts.ConfidentialPlinko}`);
  console.log(`ConfidentialSlots         : ${deployment.contracts.ConfidentialSlots}`);
  console.log(`ConfidentialBaccarat      : ${deployment.contracts.ConfidentialBaccarat}`);
  console.log(`ConfidentialThreeCardPoker: ${deployment.contracts.ConfidentialThreeCardPoker}`);
  console.log(`ConfidentialKeno          : ${deployment.contracts.ConfidentialKeno}`);
  console.log(`ConfidentialHiLo          : ${deployment.contracts.ConfidentialHiLo}`);

  console.log("\n[INIT] Initializing hre.fhevm CLI API for Sepolia...");
  await hre.fhevm.initializeCLIApi();
  console.log(`[INIT] FHEVM CLI API ready (isMock=${hre.fhevm.isMock})`);
  if (hre.fhevm.isMock) {
    throw new Error("Expected live Sepolia FHEVM (isMock=false), but isMock=true");
  }

  // Attach contracts
  const usdt = new ethers.Contract(deployment.underlyingUsdt, USDT_MOCK_ABI, deployer);
  const cusdt = new ethers.Contract(deployment.contracts.ConfidentialChip, CUSDT_ABI, deployer);
  const vault = (await ethers.getContractAt(
    "CasinoVault",
    deployment.contracts.CasinoVault
  )) as unknown as CasinoVault;
  const coinflip = (await ethers.getContractAt(
    "ConfidentialCoinflip",
    deployment.contracts.ConfidentialCoinflip
  )) as unknown as ConfidentialCoinflip;
  const plinko = (await ethers.getContractAt(
    "ConfidentialPlinko",
    deployment.contracts.ConfidentialPlinko
  )) as unknown as ConfidentialPlinko;
  const slots = (await ethers.getContractAt(
    "ConfidentialSlots",
    deployment.contracts.ConfidentialSlots
  )) as unknown as ConfidentialSlots;
  const baccarat = (await ethers.getContractAt(
    "ConfidentialBaccarat",
    deployment.contracts.ConfidentialBaccarat
  )) as unknown as ConfidentialBaccarat;
  const threeCardPoker = (await ethers.getContractAt(
    "ConfidentialThreeCardPoker",
    deployment.contracts.ConfidentialThreeCardPoker
  )) as unknown as ConfidentialThreeCardPoker;
  const keno = (await ethers.getContractAt(
    "ConfidentialKeno",
    deployment.contracts.ConfidentialKeno
  )) as unknown as ConfidentialKeno;
  const hilo = (await ethers.getContractAt(
    "ConfidentialHiLo",
    deployment.contracts.ConfidentialHiLo
  )) as unknown as ConfidentialHiLo;

  const sessionWallet = ethers.Wallet.createRandom().connect(ethers.provider);
  let sessionRegistered = false;

  try {
    // =========================================================================
    // STEP 1: OFFICIAL ZAMA cUSDT ONBOARDING + ZERO-POPUP SESSION KEY
    // =========================================================================
    console.log("\n======================================================================");
    console.log("STEP 1: OFFICIAL cUSDT ONBOARDING + ZERO-POPUP SESSION KEY");
    console.log("======================================================================");

    await waitTx(
      "1a. USDTMock.mint(deployer, 1,000 USDT)",
      "deployer",
      () => usdt.mint(deployer.address, WRAP_1000_CUSDT),
      "1,000,000,000 base units"
    );

    await waitTx(
      "1b. USDTMock.approve(cUSDT, 1,000 USDT)",
      "deployer",
      () => usdt.approve(deployment.contracts.ConfidentialChip, WRAP_1000_CUSDT),
      `spender=${deployment.contracts.ConfidentialChip}`
    );

    await waitTx(
      "1c. cUSDT.wrap(deployer, 1,000 cUSDT)",
      "deployer",
      () => cusdt.wrap(deployer.address, WRAP_1000_CUSDT),
      "1,000 cUSDT wrapped"
    );

    const latestBlock = await withNetworkRetry(
      () => ethers.provider.getBlock("latest"),
      "getBlock(latest)"
    );
    const nowSec = Math.max(latestBlock?.timestamp ?? 0, Math.floor(Date.now() / 1000));
    const expiry = nowSec + 3600;

    await waitTx(
      "1d. cUSDT.setOperator(CasinoVault, now+3600)",
      "deployer",
      () => cusdt.setOperator(deployment.contracts.CasinoVault, expiry),
      `expiry=${expiry}`
    );

    console.log(`\n[SESSION] Ephemeral sessionWallet: ${sessionWallet.address}`);
    await waitTx(
      "1e. Fund sessionWallet (0.005 ETH)",
      "deployer",
      () =>
        deployer.sendTransaction({
          to: sessionWallet.address,
          value: ethers.parseEther("0.005"),
        }),
      `to=${sessionWallet.address}`
    );

    await waitTx(
      "1f. CasinoVault.registerSessionKey()",
      "deployer",
      () => vault.connect(deployer).registerSessionKey(sessionWallet.address, expiry),
      `session=${sessionWallet.address}`
    );
    sessionRegistered = true;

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
    // GAME 1: ConfidentialCoinflip — flip(25 cUSDT, true) -> KMS -> revealFlip
    // =========================================================================
    console.log("\n======================================================================");
    console.log("GAME 1/7: ConfidentialCoinflip (25 cUSDT, pickHeads=true)");
    console.log("======================================================================");

    const cfInput = await withNetworkRetry(
      () =>
        hre.fhevm
          .createEncryptedInput(deployment.contracts.ConfidentialCoinflip, sessionWallet.address)
          .add64(BET_25_CUSDT)
          .addBool(true)
          .encrypt(),
      "encrypt:Coinflip"
    );

    const cfFlipReceipt = await waitTx(
      "G1a. ConfidentialCoinflip.flip(25 cUSDT, true)",
      "session",
      () =>
        coinflip.connect(sessionWallet).flip(cfInput.handles[0], cfInput.handles[1], cfInput.inputProof)
    );
    const cfRolledEv = findParsedEvent(cfFlipReceipt.logs, coinflip.interface, "CoinflipRolled");
    const cfRoundId: bigint = cfRolledEv.args.roundId;
    const cfIsHeadsHandle: string = cfRolledEv.args.isHeadsHandle;
    console.log(`     roundId=${cfRoundId} | isHeadsHandle=${cfIsHeadsHandle}`);

    const cfDecrypted = await publicDecryptWithRetry([cfIsHeadsHandle], "ConfidentialCoinflip");
    const cfRevealReceipt = await waitTx(
      `G1b. ConfidentialCoinflip.revealFlip(roundId=${cfRoundId})`,
      "session",
      () =>
        coinflip
          .connect(sessionWallet)
          .revealFlip(cfRoundId, cfDecrypted.abiEncodedClearValues, cfDecrypted.decryptionProof)
    );
    const cfRevealedEv = findParsedEvent(cfRevealReceipt.logs, coinflip.interface, "CoinflipRevealed");
    const cfIsHeads = Boolean(cfRevealedEv.args.isHeads);
    const cfSummary = `isHeads=${cfIsHeads} (pick=Heads -> ${cfIsHeads ? "WIN 1.96x" : "LOSS 0x"})`;
    console.log(`[RESULT 1/7 Coinflip] roundId=${cfRoundId} | ${cfSummary}`);
    gameOutcomes.push({
      game: "ConfidentialCoinflip",
      roundOrGameId: cfRoundId.toString(),
      playTxs: [cfFlipReceipt.hash],
      revealTx: cfRevealReceipt.hash,
      decryptedOutcome: cfSummary,
    });

    // =========================================================================
    // GAME 2: ConfidentialPlinko — drop(25 cUSDT, risk=1) -> KMS -> revealDrop
    // =========================================================================
    console.log("\n======================================================================");
    console.log("GAME 2/7: ConfidentialPlinko (25 cUSDT, risk=1 Medium)");
    console.log("======================================================================");

    const plinkoInput = await withNetworkRetry(
      () =>
        hre.fhevm
          .createEncryptedInput(deployment.contracts.ConfidentialPlinko, sessionWallet.address)
          .add64(BET_25_CUSDT)
          .add8(1)
          .encrypt(),
      "encrypt:Plinko"
    );

    const plinkoDropReceipt = await waitTx(
      "G2a. ConfidentialPlinko.drop(25 cUSDT, risk=1)",
      "session",
      () =>
        plinko
          .connect(sessionWallet)
          .drop(plinkoInput.handles[0], plinkoInput.handles[1], plinkoInput.inputProof)
    );
    const plinkoDroppedEv = findParsedEvent(plinkoDropReceipt.logs, plinko.interface, "PlinkoDropped");
    const plinkoRoundId: bigint = plinkoDroppedEv.args.roundId;
    const plinkoHandles: string[] = [
      plinkoDroppedEv.args.pathBitsHandle,
      plinkoDroppedEv.args.bucketHandle,
      plinkoDroppedEv.args.multBpsHandle,
    ];
    console.log(`     roundId=${plinkoRoundId}`);

    const plinkoDecrypted = await publicDecryptWithRetry(plinkoHandles, "ConfidentialPlinko");
    const plinkoRevealReceipt = await waitTx(
      `G2b. ConfidentialPlinko.revealDrop(roundId=${plinkoRoundId})`,
      "session",
      () =>
        plinko
          .connect(sessionWallet)
          .revealDrop(plinkoRoundId, plinkoDecrypted.abiEncodedClearValues, plinkoDecrypted.decryptionProof)
    );
    const plinkoRevealedEv = findParsedEvent(
      plinkoRevealReceipt.logs,
      plinko.interface,
      "PlinkoRevealed"
    );
    const pathBits = Number(plinkoRevealedEv.args.pathBits);
    const bucket = Number(plinkoRevealedEv.args.bucket);
    const multBps = Number(plinkoRevealedEv.args.multBps);
    const plinkoSummary = `pathBits=0b${pathBits.toString(2).padStart(8, "0")}, bucket=${bucket}/8, mult=${(multBps / 100).toFixed(2)}x`;
    console.log(`[RESULT 2/7 Plinko] roundId=${plinkoRoundId} | ${plinkoSummary}`);
    gameOutcomes.push({
      game: "ConfidentialPlinko",
      roundOrGameId: plinkoRoundId.toString(),
      playTxs: [plinkoDropReceipt.hash],
      revealTx: plinkoRevealReceipt.hash,
      decryptedOutcome: plinkoSummary,
    });

    // =========================================================================
    // GAME 3: ConfidentialSlots — spin(25 cUSDT) -> KMS -> revealSpin
    // =========================================================================
    console.log("\n======================================================================");
    console.log("GAME 3/7: ConfidentialSlots (25 cUSDT)");
    console.log("======================================================================");

    const slotsInput = await withNetworkRetry(
      () =>
        hre.fhevm
          .createEncryptedInput(deployment.contracts.ConfidentialSlots, sessionWallet.address)
          .add64(BET_25_CUSDT)
          .encrypt(),
      "encrypt:Slots"
    );

    const slotsSpinReceipt = await waitTx(
      "G3a. ConfidentialSlots.spin(25 cUSDT)",
      "session",
      () => slots.connect(sessionWallet).spin(slotsInput.handles[0], slotsInput.inputProof)
    );
    const slotsSpunEv = findParsedEvent(slotsSpinReceipt.logs, slots.interface, "SlotsSpun");
    const slotsRoundId: bigint = slotsSpunEv.args.roundId;
    const slotsHandles: string[] = [
      slotsSpunEv.args.reelHandles[0],
      slotsSpunEv.args.reelHandles[1],
      slotsSpunEv.args.reelHandles[2],
      slotsSpunEv.args.multiplierHandle,
    ];
    console.log(`     roundId=${slotsRoundId}`);

    const slotsDecrypted = await publicDecryptWithRetry(slotsHandles, "ConfidentialSlots");
    const slotsRevealReceipt = await waitTx(
      `G3b. ConfidentialSlots.revealSpin(roundId=${slotsRoundId})`,
      "session",
      () =>
        slots
          .connect(sessionWallet)
          .revealSpin(slotsRoundId, slotsDecrypted.abiEncodedClearValues, slotsDecrypted.decryptionProof)
    );
    const slotsRevealedEv = findParsedEvent(slotsRevealReceipt.logs, slots.interface, "SlotsRevealed");
    const reels = Array.from(slotsRevealedEv.args.reels).map((r: any) => Number(r));
    const slotsMult = Number(slotsRevealedEv.args.multiplier);
    const slotsSummary = `reels=[${reels.map(formatSlotSymbol).join(", ")}], mult=${(slotsMult / 100).toFixed(2)}x`;
    console.log(`[RESULT 3/7 Slots] roundId=${slotsRoundId} | ${slotsSummary}`);
    gameOutcomes.push({
      game: "ConfidentialSlots",
      roundOrGameId: slotsRoundId.toString(),
      playTxs: [slotsSpinReceipt.hash],
      revealTx: slotsRevealReceipt.hash,
      decryptedOutcome: slotsSummary,
    });

    // =========================================================================
    // GAME 4: ConfidentialBaccarat — playHand(25 cUSDT, side=0) -> KMS -> revealHand
    // =========================================================================
    console.log("\n======================================================================");
    console.log("GAME 4/7: ConfidentialBaccarat (25 cUSDT, side=0 Player)");
    console.log("======================================================================");

    const baccInput = await withNetworkRetry(
      () =>
        hre.fhevm
          .createEncryptedInput(deployment.contracts.ConfidentialBaccarat, sessionWallet.address)
          .add64(BET_25_CUSDT)
          .add8(0)
          .encrypt(),
      "encrypt:Baccarat"
    );

    const baccPlayReceipt = await waitTx(
      "G4a. ConfidentialBaccarat.playHand(25 cUSDT, side=0)",
      "session",
      () =>
        baccarat
          .connect(sessionWallet)
          .playHand(baccInput.handles[0], baccInput.handles[1], baccInput.inputProof)
    );
    const baccPlayedEv = findParsedEvent(baccPlayReceipt.logs, baccarat.interface, "BaccaratPlayed");
    const baccRoundId: bigint = baccPlayedEv.args.roundId;
    console.log(`     roundId=${baccRoundId}`);

    const baccHandles = Array.from(
      await retryRead(() => baccarat.getRevealHandles(baccRoundId), "baccarat.getRevealHandles")
    );
    const baccDecrypted = await publicDecryptWithRetry(baccHandles, "ConfidentialBaccarat");
    const baccRevealReceipt = await waitTx(
      `G4b. ConfidentialBaccarat.revealHand(roundId=${baccRoundId})`,
      "session",
      () =>
        baccarat
          .connect(sessionWallet)
          .revealHand(baccRoundId, baccDecrypted.abiEncodedClearValues, baccDecrypted.decryptionProof)
    );
    const baccRevealedEv = findParsedEvent(
      baccRevealReceipt.logs,
      baccarat.interface,
      "BaccaratRevealed"
    );
    const baccPCards = Array.from(baccRevealedEv.args.playerCards).map((c: any) =>
      formatCardAceLow(Number(c))
    );
    const baccBCards = Array.from(baccRevealedEv.args.bankerCards).map((c: any) =>
      formatCardAceLow(Number(c))
    );
    const baccPTotal = Number(baccRevealedEv.args.playerTotal);
    const baccBTotal = Number(baccRevealedEv.args.bankerTotal);
    const baccOutcome = Number(baccRevealedEv.args.outcome);
    const baccSummary = `P=[${baccPCards.join(",")}](${baccPTotal}) vs B=[${baccBCards.join(",")}](${baccBTotal}) => ${formatBaccaratOutcome(baccOutcome)}`;
    console.log(`[RESULT 4/7 Baccarat] roundId=${baccRoundId} | ${baccSummary}`);
    gameOutcomes.push({
      game: "ConfidentialBaccarat",
      roundOrGameId: baccRoundId.toString(),
      playTxs: [baccPlayReceipt.hash],
      revealTx: baccRevealReceipt.hash,
      decryptedOutcome: baccSummary,
    });

    // =========================================================================
    // GAME 5: ConfidentialThreeCardPoker — deal(25 cUSDT) -> play -> KMS -> revealHand
    // =========================================================================
    console.log("\n======================================================================");
    console.log("GAME 5/7: ConfidentialThreeCardPoker (25 cUSDT Ante + 25 cUSDT Play)");
    console.log("======================================================================");

    const tcpInput = await withNetworkRetry(
      () =>
        hre.fhevm
          .createEncryptedInput(deployment.contracts.ConfidentialThreeCardPoker, sessionWallet.address)
          .add64(BET_25_CUSDT)
          .encrypt(),
      "encrypt:ThreeCardPoker"
    );

    const tcpDealReceipt = await waitTx(
      "G5a. ConfidentialThreeCardPoker.deal(25 cUSDT)",
      "session",
      () => threeCardPoker.connect(sessionWallet).deal(tcpInput.handles[0], tcpInput.inputProof)
    );
    const tcpDealtEv = findParsedEvent(
      tcpDealReceipt.logs,
      threeCardPoker.interface,
      "ThreeCardPokerDealt"
    );
    const tcpGameId: bigint = tcpDealtEv.args.gameId;
    console.log(`     gameId=${tcpGameId}`);

    const tcpPlayReceipt = await waitTx(
      `G5b. ConfidentialThreeCardPoker.play(gameId=${tcpGameId})`,
      "session",
      () => threeCardPoker.connect(sessionWallet).play(tcpGameId)
    );
    const tcpReadyEv = findParsedEvent(
      tcpPlayReceipt.logs,
      threeCardPoker.interface,
      "ThreeCardPokerShowdownReady"
    );
    const tcpHandles: string[] = Array.from(tcpReadyEv.args.cardHandles);

    const tcpDecrypted = await publicDecryptWithRetry(tcpHandles, "ConfidentialThreeCardPoker");
    const tcpRevealReceipt = await waitTx(
      `G5c. ConfidentialThreeCardPoker.revealHand(gameId=${tcpGameId})`,
      "session",
      () =>
        threeCardPoker
          .connect(sessionWallet)
          .revealHand(tcpGameId, tcpDecrypted.abiEncodedClearValues, tcpDecrypted.decryptionProof)
    );
    const tcpRevealedEv = findParsedEvent(
      tcpRevealReceipt.logs,
      threeCardPoker.interface,
      "ThreeCardPokerRevealed"
    );
    const tcpPCards = Array.from(tcpRevealedEv.args.playerCards).map((c: any) =>
      formatCardTwoLow(Number(c))
    );
    const tcpDCards = Array.from(tcpRevealedEv.args.dealerCards).map((c: any) =>
      formatCardTwoLow(Number(c))
    );
    const tcpQualified = Boolean(tcpRevealedEv.args.dealerQualified);
    const tcpOutcome = Number(tcpRevealedEv.args.outcome);
    const tcpSummary = `P=[${tcpPCards.join(",")}] vs D=[${tcpDCards.join(",")}] | dealerQualified=${tcpQualified} | ${formatTcpOutcome(tcpOutcome)}`;
    console.log(`[RESULT 5/7 ThreeCardPoker] gameId=${tcpGameId} | ${tcpSummary}`);
    gameOutcomes.push({
      game: "ConfidentialThreeCardPoker",
      roundOrGameId: tcpGameId.toString(),
      playTxs: [tcpDealReceipt.hash, tcpPlayReceipt.hash],
      revealTx: tcpRevealReceipt.hash,
      decryptedOutcome: tcpSummary,
    });

    // =========================================================================
    // GAME 6: ConfidentialKeno — play(3, 25 cUSDT, pickMask=0b111) -> KMS -> revealKeno
    // =========================================================================
    console.log("\n======================================================================");
    console.log("GAME 6/7: ConfidentialKeno (pickCount=3, 25 cUSDT, pickMask=0b111)");
    console.log("======================================================================");

    const kenoInput = await withNetworkRetry(
      () =>
        hre.fhevm
          .createEncryptedInput(deployment.contracts.ConfidentialKeno, sessionWallet.address)
          .add64(BET_25_CUSDT)
          .add32(0b111)
          .encrypt(),
      "encrypt:Keno"
    );

    const kenoPlayReceipt = await waitTx(
      "G6a. ConfidentialKeno.play(3, 25 cUSDT, pickMask=0b111)",
      "session",
      () =>
        keno
          .connect(sessionWallet)
          .play(3, kenoInput.handles[0], kenoInput.handles[1], kenoInput.inputProof)
    );
    const kenoPlayedEv = findParsedEvent(kenoPlayReceipt.logs, keno.interface, "KenoPlayed");
    const kenoRoundId: bigint = kenoPlayedEv.args.roundId;
    const kenoHandles: string[] = [
      kenoPlayedEv.args.drawMaskHandle,
      kenoPlayedEv.args.hitsHandle,
    ];
    console.log(`     roundId=${kenoRoundId}`);

    const kenoDecrypted = await publicDecryptWithRetry(kenoHandles, "ConfidentialKeno");
    const kenoRevealReceipt = await waitTx(
      `G6b. ConfidentialKeno.revealKeno(roundId=${kenoRoundId})`,
      "session",
      () =>
        keno
          .connect(sessionWallet)
          .revealKeno(kenoRoundId, kenoDecrypted.abiEncodedClearValues, kenoDecrypted.decryptionProof)
    );
    const kenoRevealedEv = findParsedEvent(kenoRevealReceipt.logs, keno.interface, "KenoRevealed");
    const drawMask = Number(kenoRevealedEv.args.drawMask);
    const hits = Number(kenoRevealedEv.args.hits);
    const drawnTiles = tileIndicesFromMask(drawMask, 25);
    const kenoSummary = `drawn=[${drawnTiles.join(",")}] (count=${drawnTiles.length}), picks=[0,1,2], hits=${hits}/3`;
    console.log(`[RESULT 6/7 Keno] roundId=${kenoRoundId} | ${kenoSummary}`);
    if (drawnTiles.length !== 5) {
      throw new Error(`Expected 5 distinct Keno drawn tiles, got ${drawnTiles.length}`);
    }
    gameOutcomes.push({
      game: "ConfidentialKeno",
      roundOrGameId: kenoRoundId.toString(),
      playTxs: [kenoPlayReceipt.hash],
      revealTx: kenoRevealReceipt.hash,
      decryptedOutcome: kenoSummary,
    });

    // =========================================================================
    // GAME 7: ConfidentialHiLo — startGame(25 cUSDT) -> guess(true) -> cashout -> KMS -> revealGame
    // =========================================================================
    console.log("\n======================================================================");
    console.log("GAME 7/7: ConfidentialHiLo (25 cUSDT -> guess(Higher) -> cashout)");
    console.log("======================================================================");

    const hiloInput = await withNetworkRetry(
      () =>
        hre.fhevm
          .createEncryptedInput(deployment.contracts.ConfidentialHiLo, sessionWallet.address)
          .add64(BET_25_CUSDT)
          .encrypt(),
      "encrypt:HiLo"
    );

    const hiloStartReceipt = await waitTx(
      "G7a. ConfidentialHiLo.startGame(25 cUSDT)",
      "session",
      () => hilo.connect(sessionWallet).startGame(hiloInput.handles[0], hiloInput.inputProof)
    );
    const hiloStartedEv = findParsedEvent(hiloStartReceipt.logs, hilo.interface, "HiLoStarted");
    const hiloGameId: bigint = hiloStartedEv.args.gameId;
    console.log(`     gameId=${hiloGameId}`);

    const hiloGuessReceipt = await waitTx(
      `G7b. ConfidentialHiLo.guess(gameId=${hiloGameId}, guessHigher=true)`,
      "session",
      () => hilo.connect(sessionWallet).guess(hiloGameId, true)
    );

    const hiloCashoutReceipt = await waitTx(
      `G7c. ConfidentialHiLo.cashout(gameId=${hiloGameId})`,
      "session",
      () => hilo.connect(sessionWallet).cashout(hiloGameId)
    );
    const hiloCashoutEv = findParsedEvent(hiloCashoutReceipt.logs, hilo.interface, "HiLoCashedOut");
    console.log(
      `     streak=${hiloCashoutEv.args.streak}, multBps=${hiloCashoutEv.args.multiplierBps}`
    );

    const hiloHandles = Array.from(
      await retryRead(() => hilo.getRevealHandles(hiloGameId), "hilo.getRevealHandles")
    );
    const hiloDecrypted = await publicDecryptWithRetry(hiloHandles, "ConfidentialHiLo");
    const hiloRevealReceipt = await waitTx(
      `G7d. ConfidentialHiLo.revealGame(gameId=${hiloGameId})`,
      "session",
      () =>
        hilo
          .connect(sessionWallet)
          .revealGame(hiloGameId, hiloDecrypted.abiEncodedClearValues, hiloDecrypted.decryptionProof)
    );
    const hiloRevealedEv = findParsedEvent(hiloRevealReceipt.logs, hilo.interface, "HiLoRevealed");
    const hiloSurvived = Boolean(hiloRevealedEv.args.survived);
    const hiloFinalCard = Number(hiloRevealedEv.args.finalCard);
    const hiloSummary = `survived=${hiloSurvived}, finalCard=${formatCardAceLow(hiloFinalCard)}, mult=${hiloSurvived ? "1.37x" : "0.00x"}`;
    console.log(`[RESULT 7/7 HiLo] gameId=${hiloGameId} | ${hiloSummary}`);
    gameOutcomes.push({
      game: "ConfidentialHiLo",
      roundOrGameId: hiloGameId.toString(),
      playTxs: [hiloStartReceipt.hash, hiloGuessReceipt.hash, hiloCashoutReceipt.hash],
      revealTx: hiloRevealReceipt.hash,
      decryptedOutcome: hiloSummary,
    });
  } finally {
    // =========================================================================
    // STEP 3: CLEANUP (Revoke Session Key + Remaining Deployer Balance)
    // =========================================================================
    console.log("\n======================================================================");
    console.log("STEP 3: CLEANUP (Revoke Session Key & Balance Summary)");
    console.log("======================================================================");

    if (sessionRegistered) {
      await waitTx(
        "3a. CasinoVault.revokeSessionKey()",
        "deployer",
        () => vault.connect(deployer).revokeSessionKey(sessionWallet.address),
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

    console.log("\n--- GAME OUTCOMES ---");
    for (const g of gameOutcomes) {
      console.log(
        `| ${g.game} | id=${g.roundOrGameId} | play=${g.playTxs.join(",")} | reveal=${g.revealTx} | ${g.decryptedOutcome} |`
      );
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\n[FATAL ERROR]", err);
    process.exit(1);
  });
