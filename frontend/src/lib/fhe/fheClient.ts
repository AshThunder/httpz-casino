import {
  createPublicClient,
  createWalletClient,
  custom,
  fallback,
  formatEther,
  http,
  maxUint256,
  parseEventLogs,
  type Abi,
  type Account,
  type Address,
  type Chain,
  type EIP1193Provider,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type Transport,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import type { ZamaSDK } from '@zama-fhe/sdk';
import {
  CASINO_VAULT_ABI,
  CONFIDENTIAL_CHIP_ABI,
  LIVE_ADDRESSES,
  SEPOLIA_CHAIN_ID,
  SEPOLIA_FALLBACK_RPC_URLS,
  UNDERLYING_ERC20_ABI,
  ZERO_HANDLE,
  fromCusdtUnits,
  toCusdtUnits,
} from './contracts';

export type FheInputSpec =
  | { type: 'ebool'; value: boolean }
  | { type: 'euint8'; value: number }
  | { type: 'euint16'; value: number }
  | { type: 'euint32'; value: number }
  | { type: 'euint64'; value: bigint | number };

export interface EncryptedBatchOutput {
  handles: Hex[];
  inputProof: Hex;
}

export interface PublicDecryptOutput {
  clearValues: Record<Hex, bigint | boolean | string>;
  abiEncodedClearValues: Hex;
  decryptionProof: Hex;
}

export interface SponsorGasStatus {
  ok: boolean;
  enabled: boolean;
  sponsorAddress?: string;
  sponsorBalanceEth?: string;
  dripEth?: string;
  minBalanceEth?: string;
  dailyRemainingEth?: string;
  reason?: string;
}

export interface SponsorGasResponse {
  ok: boolean;
  status?: 'sponsored' | 'already_funded';
  recipient?: string;
  txHash?: Hex;
  amountEth?: string;
  balanceEth?: string;
  error?: string;
}

export interface SignerBundle {
  walletClient: WalletClient<Transport, Chain, Account | undefined>;
  account: PrivateKeyAccount | Address;
  address: Address;
  isLocal: boolean;
}

// ============================================================================
// Shared Sepolia Viem PublicClient + SDK Instance Cache
// ============================================================================

let cachedPublicClient: PublicClient | null = null;
const sdkCache = new Map<string, Promise<ZamaSDK>>();

export function getSepoliaPublicClient(): PublicClient {
  if (cachedPublicClient) return cachedPublicClient;
  const transports = SEPOLIA_FALLBACK_RPC_URLS.map((url) =>
    http(url, { timeout: 25_000, retryCount: 2, retryDelay: 600 }),
  );
  cachedPublicClient = createPublicClient({
    chain: sepolia,
    transport: transports.length > 1 ? fallback(transports, { rank: false }) : transports[0],
  });
  return cachedPublicClient;
}

export function createLocalSigner(privateKey: Hex): SignerBundle {
  const account = privateKeyToAccount(privateKey);
  const transports = SEPOLIA_FALLBACK_RPC_URLS.map((url) =>
    http(url, { timeout: 30_000, retryCount: 2, retryDelay: 600 }),
  );
  const walletClient = createWalletClient({
    account,
    chain: sepolia,
    transport: transports.length > 1 ? fallback(transports, { rank: false }) : transports[0],
  });
  return {
    walletClient,
    account,
    address: account.address,
    isLocal: true,
  };
}

export function createInjectedSigner(provider: EIP1193Provider, address: Address): SignerBundle {
  const walletClient = createWalletClient({
    account: address,
    chain: sepolia,
    transport: custom(provider),
  });
  return {
    walletClient,
    account: address,
    address,
    isLocal: false,
  };
}

export function clearSdkCache(address?: Address) {
  if (!address) {
    sdkCache.clear();
  } else {
    sdkCache.delete(address.toLowerCase());
  }
}

/**
 * Initialize and cache @zama-fhe/sdk strictly on Ethereum Sepolia (never zamaHardhat).
 * Throws loudly on missing/failed WASM init — NEVER silently produces fake ciphertexts.
 */
export async function getZamaSdkForSigner(signer: SignerBundle): Promise<ZamaSDK> {
  const key = `${signer.address.toLowerCase()}:${signer.isLocal ? 'local' : 'ext'}`;
  const existing = sdkCache.get(key);
  if (existing) return existing;

  const promise = (async () => {
    const [
      { ZamaSDK: ZamaSDKCtor, indexedDBStorage },
      { sepolia: zamaSepolia },
      { createConfig: createZamaViemConfig },
      { web: webRelayer },
    ] = await Promise.all([
      import('@zama-fhe/sdk'),
      import('@zama-fhe/sdk/chains'),
      import('@zama-fhe/sdk/viem'),
      import('@zama-fhe/sdk/web'),
    ]);

    const config = createZamaViemConfig({
      chains: [zamaSepolia],
      publicClient: getSepoliaPublicClient(),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      walletClient: signer.walletClient as any,
      relayers: {
        [zamaSepolia.id]: webRelayer({ offloadEncrypt: 'auto' }),
      },
      storage: indexedDBStorage,
    });

    return new ZamaSDKCtor(config);
  })().catch((err) => {
    sdkCache.delete(key);
    throw err;
  });

  sdkCache.set(key, promise);
  return promise;
}

function normalizeClearValue(v: unknown): bigint | boolean | string {
  if (typeof v === 'boolean' || typeof v === 'bigint' || typeof v === 'string') return v;
  if (typeof v === 'number') return BigInt(v);
  return String(v);
}

/**
 * Batch-encrypt FHE inputs with a single ZKPoK bound strictly to `signer.address === msg.sender`.
 */
export async function encryptBatchLive(
  signer: SignerBundle,
  contractAddress: Address,
  specs: readonly FheInputSpec[],
): Promise<EncryptedBatchOutput> {
  if (specs.length === 0) {
    return { handles: [], inputProof: '0x' as Hex };
  }

  const typedValues = specs.map((spec) => {
    if (spec.type === 'ebool') {
      return { type: 'ebool' as const, value: Boolean(spec.value) };
    }
    if (spec.type === 'euint8') {
      return { type: 'euint8' as const, value: BigInt(Math.max(0, Math.min(255, Math.floor(spec.value)))) };
    }
    if (spec.type === 'euint16') {
      return {
        type: 'euint16' as const,
        value: BigInt(Math.max(0, Math.min(65535, Math.floor(spec.value)))),
      };
    }
    if (spec.type === 'euint32') {
      return {
        type: 'euint32' as const,
        value: BigInt((Math.max(0, Math.min(0xffffffff, Math.floor(spec.value))) >>> 0)),
      };
    }
    return { type: 'euint64' as const, value: BigInt(spec.value) };
  });

  const sdk = await getZamaSdkForSigner(signer);
  const res = await sdk.encrypt({
    values: typedValues,
    contractAddress,
    userAddress: signer.address,
  });

  return {
    handles: res.encryptedValues.map((h) => h as Hex),
    inputProof: res.inputProof as Hex,
  };
}

/**
 * EIP-712 user decryption for ACL-private handles (balance, hole cards, Liar's Dice cup).
 * Zero wallet popups for inbuilt local wallets; prompts once for external browser wallets.
 */
export async function userDecryptLive(
  signer: SignerBundle,
  handle: Hex,
  contractAddress: Address,
): Promise<bigint | boolean | string> {
  if (!handle || handle === ZERO_HANDLE) return 0n;
  const sdk = await getZamaSdkForSigner(signer);
  const res = await sdk.decryption.decryptValues([
    { encryptedValue: handle, contractAddress },
  ]);
  const clear = res[handle];
  if (clear === undefined) {
    throw new Error('Zama KMS userDecrypt did not return a clear value for handle.');
  }
  return normalizeClearValue(clear);
}

export async function userDecryptBatchLive(
  signer: SignerBundle,
  items: readonly { handle: Hex; contractAddress: Address }[],
): Promise<Record<Hex, bigint | boolean | string>> {
  const nonZero = items.filter((item) => item.handle && item.handle !== ZERO_HANDLE);
  const out: Record<Hex, bigint | boolean | string> = {};
  if (nonZero.length === 0) return out;
  const sdk = await getZamaSdkForSigner(signer);
  const res = await sdk.decryption.decryptValues(
    nonZero.map((item) => ({
      encryptedValue: item.handle,
      contractAddress: item.contractAddress,
    })),
  );
  for (const item of nonZero) {
    if (res[item.handle] !== undefined) {
      out[item.handle] = normalizeClearValue(res[item.handle]);
    }
  }
  return out;
}

/**
 * Poll Zama Sepolia KMS public threshold decryption with exponential backoff (~75s max).
 */
export async function pollPublicDecryptLive(
  signer: SignerBundle,
  handles: readonly Hex[],
  options?: {
    maxAttempts?: number;
    initialDelayMs?: number;
    maxDelayMs?: number;
    onAttempt?: (attempt: number, max: number) => void;
    signal?: AbortSignal;
  },
): Promise<PublicDecryptOutput> {
  const maxAttempts = options?.maxAttempts ?? 15;
  const initialDelayMs = options?.initialDelayMs ?? 1600;
  const maxDelayMs = options?.maxDelayMs ?? 7000;
  const sdk = await getZamaSdkForSigner(signer);

  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (options?.signal?.aborted) {
      throw new DOMException('Decryption polling aborted', 'AbortError');
    }
    options?.onAttempt?.(attempt, maxAttempts);
    try {
      const res = await sdk.decryption.decryptPublicValues([...handles]);
      const clearValues: Record<Hex, bigint | boolean | string> = {};
      for (const h of handles) {
        if (res.clearValues[h] !== undefined) {
          clearValues[h] = normalizeClearValue(res.clearValues[h]);
        }
      }
      const allReady = handles.every((h) => clearValues[h] !== undefined);
      const hasProof =
        typeof res.decryptionProof === 'string' && res.decryptionProof.length > 2;
      if (allReady && hasProof) {
        return {
          clearValues,
          abiEncodedClearValues: res.abiEncodedClearValues as Hex,
          decryptionProof: res.decryptionProof as Hex,
        };
      }
      lastErr = new Error('KMS returned incomplete public decryption proof');
    } catch (err) {
      lastErr = err;
    }

    if (attempt < maxAttempts) {
      const delay = Math.min(maxDelayMs, Math.round(initialDelayMs * Math.pow(1.4, attempt - 1)));
      await new Promise((resolve) => window.setTimeout(resolve, delay));
    }
  }

  throw new Error(
    `Zama Sepolia KMS proof timed out after ${maxAttempts} checks: ${
      lastErr instanceof Error ? lastErr.message : String(lastErr ?? 'unknown')
    }`,
  );
}

// ============================================================================
// Receipt & Event Parsing
// ============================================================================

export async function fetchReceiptAndEvent<TArgs = Record<string, unknown>>(
  txHash: Hex,
  abi: Abi,
  eventName: string,
): Promise<{ receipt: TransactionReceipt; args: TArgs | undefined; allArgs: TArgs[] }> {
  const publicClient = getSepoliaPublicClient();
  let receipt: TransactionReceipt;
  try {
    receipt = await publicClient.getTransactionReceipt({ hash: txHash });
  } catch {
    receipt = await publicClient.waitForTransactionReceipt({
      hash: txHash,
      timeout: 90_000,
    });
  }

  if (receipt.status === 'reverted') {
    throw new Error(`Sepolia transaction reverted (${txHash.slice(0, 10)}...).`);
  }

  const parsed = parseEventLogs({
    abi,
    logs: receipt.logs,
    eventName,
    strict: false,
  });

  const allArgs = parsed.map((entry) => ((entry.args ?? {}) as unknown) as TArgs);
  return { receipt, args: allArgs[0], allArgs };
}

// ============================================================================
// Serverless Gas Sponsor Client (`POST /api/sponsor-gas`)
// ============================================================================

export function buildSponsorAuthMessage(address: Address, timestamp: number): string {
  return [
    'HTTPZ Casino Sepolia Gas Sponsorship',
    `Address: ${address.toLowerCase()}`,
    `ChainId: ${SEPOLIA_CHAIN_ID}`,
    `Timestamp: ${timestamp}`,
  ].join('\n');
}

export async function fetchGasSponsorStatus(): Promise<SponsorGasStatus> {
  try {
    const res = await fetch('/api/sponsor-gas', { method: 'GET' });
    if (!res.ok) {
      return { ok: false, enabled: false, reason: `HTTP ${res.status}` };
    }
    return (await res.json()) as SponsorGasStatus;
  } catch {
    return { ok: false, enabled: false, reason: 'Sponsor endpoint unreachable' };
  }
}

export async function requestGasSponsorship(
  signer: SignerBundle,
  recipient?: Address,
): Promise<SponsorGasResponse> {
  const timestamp = Date.now();
  const message = buildSponsorAuthMessage(signer.address, timestamp);

  let signature: Hex;
  if (signer.isLocal && typeof signer.account !== 'string' && signer.account.signMessage) {
    signature = await signer.account.signMessage({ message });
  } else {
    signature = await signer.walletClient.signMessage({
      account: signer.account,
      message,
    });
  }

  const res = await fetch('/api/sponsor-gas', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      address: signer.address,
      recipient: recipient ?? signer.address,
      timestamp,
      signature,
    }),
  });

  const data = (await res.json()) as SponsorGasResponse;
  if (!res.ok && !data.error) {
    return { ok: false, error: `Gas sponsor request failed (HTTP ${res.status}).` };
  }
  return data;
}

/**
 * Wait until the browser's Sepolia RPC edge node observes a newly sponsored ETH
 * drip before immediately submitting follow-up transactions (`mint`, `wrap`, etc.).
 */
export async function waitForClientGasBalance(
  address: Address,
  minEth = 0.002,
  dripTxHash?: Hex,
  timeoutMs = 24_000,
): Promise<number> {
  const client = getSepoliaPublicClient();
  const minWei = BigInt(Math.max(1, Math.round(minEth * 1e9))) * 1_000_000_000n;
  const deadline = Date.now() + timeoutMs;

  if (dripTxHash) {
    try {
      await client.waitForTransactionReceipt({
        hash: dripTxHash,
        timeout: Math.min(18_000, timeoutMs),
        pollingInterval: 1_200,
      });
    } catch {
      // Fall through to direct balance polling in case receipt lookup lags
    }
  }

  let latestWei = 0n;
  while (Date.now() < deadline) {
    try {
      latestWei = await client.getBalance({ address, blockTag: 'latest' });
      if (latestWei >= minWei) {
        return Number(latestWei) / 1e18;
      }
    } catch {
      // Ignore transient RPC read glitches while edge catches up
    }
    await new Promise((resolve) => setTimeout(resolve, 1_200));
  }
  return Number(latestWei) / 1e18;
}

// ============================================================================
// Live On-Chain Sepolia Reads & ERC-7984 Vault Operations
// ============================================================================

export interface OnChainAccountSnapshot {
  ethBalance: number;
  publicUsdt: number;
  cusdtHandle: Hex;
  operatorApproved: boolean;
}

export async function readOnChainSnapshot(address: Address): Promise<OnChainAccountSnapshot> {
  const client = getSepoliaPublicClient();
  const [ethWei, usdtUnits, cusdtHandle, isOp] = await Promise.all([
    client.getBalance({ address }),
    client
      .readContract({
        address: LIVE_ADDRESSES.usdtMock,
        abi: UNDERLYING_ERC20_ABI,
        functionName: 'balanceOf',
        args: [address],
      })
      .catch(() => 0n) as Promise<bigint>,
    client
      .readContract({
        address: LIVE_ADDRESSES.cUSDT,
        abi: CONFIDENTIAL_CHIP_ABI,
        functionName: 'confidentialBalanceOf',
        args: [address],
      })
      .catch(() => ZERO_HANDLE) as Promise<Hex>,
    client
      .readContract({
        address: LIVE_ADDRESSES.cUSDT,
        abi: CONFIDENTIAL_CHIP_ABI,
        functionName: 'isOperator',
        args: [address, LIVE_ADDRESSES.casinoVault],
      })
      .catch(() => false) as Promise<boolean>,
  ]);

  return {
    ethBalance: Math.round(Number(formatEther(ethWei)) * 100000) / 100000,
    publicUsdt: fromCusdtUnits(usdtUnits),
    cusdtHandle: cusdtHandle || ZERO_HANDLE,
    operatorApproved: Boolean(isOp),
  };
}

export async function readEthBalance(address: Address): Promise<number> {
  const client = getSepoliaPublicClient();
  const wei = await client.getBalance({ address });
  return Math.round(Number(formatEther(wei)) * 100000) / 100000;
}

export async function mintAndWrapCusdtLive(
  ownerSigner: SignerBundle,
  amountCusdt: number,
  onStep?: (label: string) => void,
): Promise<{ wrapTxHash: Hex; balanceHandle: Hex }> {
  const client = getSepoliaPublicClient();
  const units = toCusdtUnits(amountCusdt);
  if (units <= 0n) throw new Error('Amount must be greater than 0.');

  onStep?.(`1/3 Minting ${amountCusdt.toLocaleString('en-US')} USDTMock on Sepolia...`);
  const mintHash = await ownerSigner.walletClient.writeContract({
    account: ownerSigner.account,
    chain: sepolia,
    address: LIVE_ADDRESSES.usdtMock,
    abi: UNDERLYING_ERC20_ABI,
    functionName: 'mint',
    args: [ownerSigner.address, units],
  });
  await client.waitForTransactionReceipt({ hash: mintHash, timeout: 90_000 });

  const allowance = (await client.readContract({
    address: LIVE_ADDRESSES.usdtMock,
    abi: UNDERLYING_ERC20_ABI,
    functionName: 'allowance',
    args: [ownerSigner.address, LIVE_ADDRESSES.cUSDT],
  })) as bigint;

  if (allowance < units) {
    onStep?.('2/3 Approving Official Zama cUSDT wrapper...');
    const approveHash = await ownerSigner.walletClient.writeContract({
      account: ownerSigner.account,
      chain: sepolia,
      address: LIVE_ADDRESSES.usdtMock,
      abi: UNDERLYING_ERC20_ABI,
      functionName: 'approve',
      args: [LIVE_ADDRESSES.cUSDT, maxUint256],
    });
    await client.waitForTransactionReceipt({ hash: approveHash, timeout: 90_000 });
  }

  onStep?.(`3/3 Shielding ${amountCusdt.toLocaleString('en-US')} USDT → cUSDT (ERC-7984)...`);
  const wrapHash = await ownerSigner.walletClient.writeContract({
    account: ownerSigner.account,
    chain: sepolia,
    address: LIVE_ADDRESSES.cUSDT,
    abi: CONFIDENTIAL_CHIP_ABI,
    functionName: 'wrap',
    args: [ownerSigner.address, units],
  });
  await client.waitForTransactionReceipt({ hash: wrapHash, timeout: 90_000 });

  const balanceHandle = (await client
    .readContract({
      address: LIVE_ADDRESSES.cUSDT,
      abi: CONFIDENTIAL_CHIP_ABI,
      functionName: 'confidentialBalanceOf',
      args: [ownerSigner.address],
    })
    .catch(() => ZERO_HANDLE)) as Hex;

  return { wrapTxHash: wrapHash, balanceHandle };
}

export async function wrapExistingUsdtLive(
  ownerSigner: SignerBundle,
  amountUsdt: number,
  onStep?: (label: string) => void,
): Promise<{ wrapTxHash: Hex; balanceHandle: Hex }> {
  const client = getSepoliaPublicClient();
  const units = toCusdtUnits(amountUsdt);
  if (units <= 0n) throw new Error('Amount must be greater than 0.');

  const allowance = (await client.readContract({
    address: LIVE_ADDRESSES.usdtMock,
    abi: UNDERLYING_ERC20_ABI,
    functionName: 'allowance',
    args: [ownerSigner.address, LIVE_ADDRESSES.cUSDT],
  })) as bigint;

  if (allowance < units) {
    onStep?.('1/2 Approving Zama cUSDT wrapper...');
    const approveHash = await ownerSigner.walletClient.writeContract({
      account: ownerSigner.account,
      chain: sepolia,
      address: LIVE_ADDRESSES.usdtMock,
      abi: UNDERLYING_ERC20_ABI,
      functionName: 'approve',
      args: [LIVE_ADDRESSES.cUSDT, maxUint256],
    });
    await client.waitForTransactionReceipt({ hash: approveHash, timeout: 90_000 });
  }

  onStep?.('Shielding public USDT → encrypted cUSDT...');
  const wrapHash = await ownerSigner.walletClient.writeContract({
    account: ownerSigner.account,
    chain: sepolia,
    address: LIVE_ADDRESSES.cUSDT,
    abi: CONFIDENTIAL_CHIP_ABI,
    functionName: 'wrap',
    args: [ownerSigner.address, units],
  });
  await client.waitForTransactionReceipt({ hash: wrapHash, timeout: 90_000 });

  const balanceHandle = (await client
    .readContract({
      address: LIVE_ADDRESSES.cUSDT,
      abi: CONFIDENTIAL_CHIP_ABI,
      functionName: 'confidentialBalanceOf',
      args: [ownerSigner.address],
    })
    .catch(() => ZERO_HANDLE)) as Hex;

  return { wrapTxHash: wrapHash, balanceHandle };
}

export async function unwrapCusdtLive(
  ownerSigner: SignerBundle,
  amountCusdt: number,
  onStep?: (label: string) => void,
): Promise<{ unwrapTxHash: Hex; encryptedHandle: Hex }> {
  const client = getSepoliaPublicClient();
  const units = toCusdtUnits(amountCusdt);
  if (units <= 0n) throw new Error('Amount must be greater than 0.');

  onStep?.('1/2 Generating ZKPoK for unshield amount...');
  const { handles, inputProof } = await encryptBatchLive(ownerSigner, LIVE_ADDRESSES.cUSDT, [
    { type: 'euint64', value: units },
  ]);

  onStep?.('2/2 Submitting ERC-7984 unwrap on Sepolia...');
  const unwrapHash = await ownerSigner.walletClient.writeContract({
    account: ownerSigner.account,
    chain: sepolia,
    address: LIVE_ADDRESSES.cUSDT,
    abi: CONFIDENTIAL_CHIP_ABI,
    functionName: 'unwrap',
    args: [ownerSigner.address, ownerSigner.address, handles[0], inputProof],
  });
  await client.waitForTransactionReceipt({ hash: unwrapHash, timeout: 90_000 });

  return { unwrapTxHash: unwrapHash, encryptedHandle: handles[0] };
}

export async function approveVaultOperatorLive(
  ownerSigner: SignerBundle,
  days = 30,
): Promise<Hex | null> {
  const client = getSepoliaPublicClient();
  const already = (await client.readContract({
    address: LIVE_ADDRESSES.cUSDT,
    abi: CONFIDENTIAL_CHIP_ABI,
    functionName: 'isOperator',
    args: [ownerSigner.address, LIVE_ADDRESSES.casinoVault],
  })) as boolean;
  if (already) return null;

  const until = Math.floor(Date.now() / 1000) + days * 24 * 60 * 60;
  const txHash = await ownerSigner.walletClient.writeContract({
    account: ownerSigner.account,
    chain: sepolia,
    address: LIVE_ADDRESSES.cUSDT,
    abi: CONFIDENTIAL_CHIP_ABI,
    functionName: 'setOperator',
    args: [LIVE_ADDRESSES.casinoVault, until],
  });
  await client.waitForTransactionReceipt({ hash: txHash, timeout: 90_000 });
  return txHash;
}

export async function registerSessionKeyLive(
  ownerSigner: SignerBundle,
  sessionAddress: Address,
  expiryUnixSec: number,
): Promise<Hex> {
  const client = getSepoliaPublicClient();
  const hash = await ownerSigner.walletClient.writeContract({
    account: ownerSigner.account,
    chain: sepolia,
    address: LIVE_ADDRESSES.casinoVault,
    abi: CASINO_VAULT_ABI,
    functionName: 'registerSessionKey',
    args: [sessionAddress, expiryUnixSec],
  });
  await client.waitForTransactionReceipt({ hash, timeout: 90_000 });
  return hash;
}

export async function revokeSessionKeyLive(
  ownerSigner: SignerBundle,
  sessionAddress: Address,
): Promise<Hex> {
  const client = getSepoliaPublicClient();
  const hash = await ownerSigner.walletClient.writeContract({
    account: ownerSigner.account,
    chain: sepolia,
    address: LIVE_ADDRESSES.casinoVault,
    abi: CASINO_VAULT_ABI,
    functionName: 'revokeSessionKey',
    args: [sessionAddress],
  });
  await client.waitForTransactionReceipt({ hash, timeout: 90_000 });
  return hash;
}

export async function sweepSessionEthLive(
  sessionSigner: SignerBundle,
  recipient: Address,
): Promise<{ txHash: Hex | null; sweptEth: number }> {
  const client = getSepoliaPublicClient();
  const balanceWei = await client.getBalance({ address: sessionSigner.address });
  const gasPrice = await client.getGasPrice();
  const feeReserve = gasPrice * 21_000n * 2n;
  if (balanceWei <= feeReserve) {
    return { txHash: null, sweptEth: 0 };
  }
  const value = balanceWei - feeReserve;
  const txHash = await sessionSigner.walletClient.sendTransaction({
    account: sessionSigner.account,
    chain: sepolia,
    to: recipient,
    value,
    gas: 21_000n,
  });
  await client.waitForTransactionReceipt({ hash: txHash, timeout: 60_000 });
  return {
    txHash,
    sweptEth: Math.round(Number(formatEther(value)) * 100000) / 100000,
  };
}
