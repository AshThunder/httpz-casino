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
    const prefix = `${address.toLowerCase()}:`;
    for (const k of sdkCache.keys()) {
      if (k.startsWith(prefix)) {
        sdkCache.delete(k);
      }
    }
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

function isTransientRelayerError(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('status: 503') ||
    lower.includes('status: 502') ||
    lower.includes('status: 504') ||
    lower.includes('status: 429') ||
    lower.includes('ring-balancer') ||
    lower.includes('relayer.testnet.zama') ||
    lower.includes('failed to fetch') ||
    lower.includes('timeout') ||
    lower.includes('timed out')
  );
}

/**
 * Batch-encrypt FHE inputs with a single ZKPoK bound strictly to `signer.address === msg.sender`.
 * Automatically retries transient Zama Sepolia relayer 503/502/ring-balancer blips.
 */
export async function encryptBatchLive(
  signer: SignerBundle,
  contractAddress: Address,
  specs: readonly FheInputSpec[],
  options?: { onRetry?: (attempt: number, max: number) => void },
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

  const retryDelays = [1200, 2400, 4000] as const;
  const maxAttempts = retryDelays.length + 1;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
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
    } catch (err) {
      lastErr = err;
      if (isUserRejectedError(err)) throw err;
      const text = extractErrorText(err);
      if (attempt < maxAttempts && isTransientRelayerError(text)) {
        clearSdkCache(signer.address);
        options?.onRetry?.(attempt + 1, maxAttempts);
        await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt - 1]));
        continue;
      }
      throw new Error(formatCompactWeb3Error(err, 'Local ZKPoK encryption failed.'));
    }
  }

  throw new Error(formatCompactWeb3Error(lastErr, 'Local ZKPoK encryption failed.'));
}

function isUserRejectedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: number; shortMessage?: string; message?: string };
  if (e.code === 4001) return true;
  const msg = `${e.shortMessage ?? ''} ${e.message ?? ''}`.toLowerCase();
  return msg.includes('user rejected') || msg.includes('user denied') || msg.includes('rejected the request');
}

function isRetryableUserDecryptError(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('not entitled to decrypt') ||
    lower.includes('not allowed') ||
    lower.includes('not authorized') ||
    lower.includes('acl grant') ||
    lower.includes('persistallowed') ||
    lower.includes('header not found') ||
    lower.includes('failed to fetch') ||
    lower.includes('http request failed') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('429') ||
    lower.includes('502') ||
    lower.includes('503') ||
    lower.includes('504')
  );
}

const USER_DECRYPT_RETRY_DELAYS_MS = [1500, 2300, 3400, 5000, 6500] as const;

async function decryptValuesWithReplicaRetry(
  signer: SignerBundle,
  requests: readonly { encryptedValue: Hex; contractAddress: Address }[],
): Promise<Record<string, unknown>> {
  const sdk = await getZamaSdkForSigner(signer);
  const maxAttempts = USER_DECRYPT_RETRY_DELAYS_MS.length + 1;
  let lastErr: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return (await sdk.decryption.decryptValues([...requests])) as Record<string, unknown>;
    } catch (err) {
      lastErr = err;
      if (isUserRejectedError(err)) {
        throw new Error('Request was rejected in your wallet.');
      }
      const text = extractErrorText(err);
      if (attempt < maxAttempts && isRetryableUserDecryptError(text)) {
        const delayMs = USER_DECRYPT_RETRY_DELAYS_MS[attempt - 1];
        await new Promise((resolve) => window.setTimeout(resolve, delayMs));
        continue;
      }
      throw new Error(formatCompactWeb3Error(err, 'EIP-712 user decryption failed.'));
    }
  }

  throw new Error(formatCompactWeb3Error(lastErr, 'EIP-712 user decryption failed.'));
}

/**
 * EIP-712 user decryption for ACL-private handles (balance, hole cards, Liar's Dice cup).
 * Automatically retries transient stale-replica ACL read lags after a fresh transaction.
 * Zero wallet popups for inbuilt local wallets; prompts once for external browser wallets.
 */
export async function userDecryptLive(
  signer: SignerBundle,
  handle: Hex,
  contractAddress: Address,
): Promise<bigint | boolean | string> {
  if (!handle || handle === ZERO_HANDLE) return 0n;
  const res = await decryptValuesWithReplicaRetry(signer, [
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
  const res = await decryptValuesWithReplicaRetry(
    signer,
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

// ============================================================================
// Monotonic Per-Address Nonce Manager & Reliable Local-Signer Tx Wrapper
// (Prevents stale load-balanced RPC replicas returning old pending nonces)
// ============================================================================

const localNextNonceMap = new Map<string, number>();
const localTxQueueMap = new Map<string, Promise<unknown>>();

function enqueueAddressTx<T>(address: Address, task: () => Promise<T>): Promise<T> {
  const key = address.toLowerCase();
  const prev = localTxQueueMap.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  localTxQueueMap.set(
    key,
    next.catch(() => undefined),
  );
  return next;
}

function extractErrorText(err: unknown): string {
  if (!err) return '';
  if (typeof err === 'string') return err;
  const e = err as { shortMessage?: string; message?: string; details?: string; cause?: unknown };
  const parts = [e.shortMessage, e.message, e.details];
  if (e.cause && e.cause !== err) {
    parts.push(extractErrorText(e.cause));
  }
  return parts.filter(Boolean).join(' | ');
}

function parseExpectedNonce(text: string): number | null {
  const m =
    text.match(/next nonce\s+(\d+)/i) ||
    text.match(/expected(?: nonce)?\s+(\d+)/i) ||
    text.match(/state:\s*(\d+)/i);
  if (!m) return null;
  const parsed = Number.parseInt(m[1], 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function isNonceTooLowError(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('nonce too low') ||
    lower.includes('nonce has already been used') ||
    lower.includes('already known') ||
    lower.includes('replacement transaction underpriced')
  );
}

export function formatCompactWeb3Error(err: unknown, fallback = 'Transaction failed.'): string {
  if (!err) return fallback;
  if (typeof err === 'string') return err.length > 220 ? `${err.slice(0, 217)}...` : err;
  const e = err as { code?: number; shortMessage?: string; message?: string };
  if (e.code === 4001) return 'Request was rejected in your wallet.';
  const raw = (e.shortMessage || e.message || fallback)
    .split(/Request Arguments:|Contract Call:|Raw Call Arguments:/i)[0]
    .replace(/\s+/g, ' ')
    .trim();
  const rawLower = raw.toLowerCase();
  if (rawLower.includes('user rejected') || rawLower.includes('denied')) {
    return 'Request was rejected in your wallet.';
  }
  if (
    rawLower.includes('relayer.testnet.zama') ||
    rawLower.includes('ring-balancer') ||
    (rawLower.includes('status: 503') && rawLower.includes('key_url'))
  ) {
    const codeMatch = raw.match(/status:\s*(\d{3})/i);
    const code = codeMatch ? `HTTP ${codeMatch[1]}` : 'HTTP 503';
    return `Zama Sepolia relayer is temporarily unavailable (${code}). Retry shortly or switch to Practice mode.`;
  }
  if (!raw) return fallback;
  return raw.length > 210 ? `${raw.slice(0, 207)}...` : raw;
}

function isTransientReplicaLagError(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('insufficient funds for gas') ||
    lower.includes('erc20insufficientbalance') ||
    lower.includes('erc20insufficientallowance') ||
    lower.includes('transfer amount exceeds balance') ||
    lower.includes('transfer amount exceeds allowance') ||
    lower.includes('is not an operator') ||
    lower.includes('unauthorized') ||
    lower.includes('header not found') ||
    lower.includes('gamenotsettled') ||
    lower.includes('0x6bced9d3') ||
    lower.includes('roundnotfound') ||
    lower.includes('gamenotfound') ||
    lower.includes('matchnotfound') ||
    lower.includes('tablenotfound') ||
    lower.includes('gamenotactive') ||
    lower.includes('gamenotplaying') ||
    lower.includes('invalidmatchstate') ||
    lower.includes('invalidstreet') ||
    lower.includes('notyourturn') ||
    lower.includes('notgameplayer')
  );
}

async function resolveNextLocalNonce(address: Address, forceBumpFrom?: number): Promise<number> {
  const client = getSepoliaPublicClient();
  const key = address.toLowerCase();
  const [latest, pending] = await Promise.all([
    client.getTransactionCount({ address, blockTag: 'latest' }).catch(() => 0),
    client.getTransactionCount({ address, blockTag: 'pending' }).catch(() => 0),
  ]);
  const cached = localNextNonceMap.get(key) ?? 0;
  const next = Math.max(latest, pending, cached, forceBumpFrom ?? 0);
  localNextNonceMap.set(key, next);
  return next;
}

const MAX_RETRY_GAS = 12_000_000n;
const MIN_SEPOLIA_PRIORITY_FEE_WEI = 50_000_000n; // 0.05 gwei floor prevents PublicNode 2-wei stalls

/**
 * Estimates EIP-1559 fees with a 0.05 gwei priority-fee floor so local-account txs
 * are picked up in the next Sepolia block even when PublicNode suggests `0x2` wei.
 */
async function resolveFastSepoliaFees(): Promise<{
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint;
} | null> {
  try {
    const fees = await getSepoliaPublicClient().estimateFeesPerGas();
    const prio =
      fees.maxPriorityFeePerGas && fees.maxPriorityFeePerGas >= MIN_SEPOLIA_PRIORITY_FEE_WEI
        ? fees.maxPriorityFeePerGas
        : MIN_SEPOLIA_PRIORITY_FEE_WEI;
    const maxFee =
      fees.maxFeePerGas && fees.maxFeePerGas > prio
        ? fees.maxFeePerGas + prio
        : prio * 6n;
    return { maxPriorityFeePerGas: prio, maxFeePerGas: maxFee };
  } catch {
    return null;
  }
}

/**
 * Estimates gas and pads it (+35% + 30k). Raw `eth_estimateGas` returns the *exact minimum*
 * for the simulated block, so any state or `block.prevrandao` difference at inclusion time
 * (e.g. LiarsDice's on-chain bot choosing a different branch) would run out of gas.
 * Returns `undefined` when estimation itself fails so viem re-estimates and surfaces the
 * real revert reason (keeping replica-lag retry logic intact).
 */
async function resolvePaddedGas(
  signer: SignerBundle,
  params: {
    address: Address;
    abi: Abi;
    functionName: string;
    args?: readonly unknown[];
    minGas?: bigint;
  },
  override?: bigint,
): Promise<bigint | undefined> {
  if (override) return override;
  try {
    const est = await getSepoliaPublicClient().estimateContractGas({
      account: signer.account,
      address: params.address,
      abi: params.abi,
      functionName: params.functionName,
      args: params.args ?? [],
    });
    let padded = (est * 135n) / 100n + 30_000n;
    if (params.minGas && padded < params.minGas) padded = params.minGas;
    return padded;
  } catch {
    return undefined;
  }
}

function isOutOfGasReceipt(receipt: TransactionReceipt, gasLimit: bigint | undefined): boolean {
  if (!gasLimit || gasLimit <= 0n) return false;
  return receipt.gasUsed * 100n >= gasLimit * 99n;
}

export async function writeContractAndWaitReliable(
  signer: SignerBundle,
  params: {
    address: Address;
    abi: Abi;
    functionName: string;
    args?: readonly unknown[];
    retryOnReplicaLag?: boolean;
    timeoutMs?: number;
    onTxHash?: (hash: Hex) => void;
    /** Minimum gas limit floor for calls whose execution path can branch at inclusion time. */
    minGas?: bigint;
  },
): Promise<{ hash: Hex; receipt: TransactionReceipt }> {
  const client = getSepoliaPublicClient();
  const timeout = params.timeoutMs ?? 90_000;

  // External wallets (MetaMask / EIP-6963) manage their own nonce queue
  if (!signer.isLocal) {
    const gas = await resolvePaddedGas(signer, params);
    const hash = await signer.walletClient.writeContract({
      account: signer.account,
      chain: sepolia,
      address: params.address,
      abi: params.abi,
      functionName: params.functionName,
      args: params.args ?? [],
      ...(gas ? { gas } : {}),
    });
    params.onTxHash?.(hash);
    const receipt = await client.waitForTransactionReceipt({
      hash,
      timeout,
      pollingInterval: 1_500,
    });
    if (receipt.status === 'reverted') {
      if (isOutOfGasReceipt(receipt, gas)) {
        throw new Error(
          `Transaction ${params.functionName} ran out of gas on Sepolia (${hash.slice(0, 10)}...). Please retry.`,
        );
      }
      throw new Error(`Transaction ${params.functionName} reverted on Sepolia (${hash.slice(0, 10)}...).`);
    }
    return { hash, receipt };
  }

  return enqueueAddressTx(signer.address, async () => {
    const key = signer.address.toLowerCase();
    const maxAttempts = 5;
    let lastErr: unknown;
    let forcedFloor: number | undefined;
    let gasOverride: bigint | undefined;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const nonce = await resolveNextLocalNonce(signer.address, forcedFloor);
      try {
        const [gas, fastFees] = await Promise.all([
          resolvePaddedGas(signer, params, gasOverride),
          resolveFastSepoliaFees(),
        ]);
        const hash = await signer.walletClient.writeContract({
          account: signer.account,
          chain: sepolia,
          address: params.address,
          abi: params.abi,
          functionName: params.functionName,
          args: params.args ?? [],
          nonce,
          ...(gas ? { gas } : {}),
          ...(fastFees ?? {}),
        });

        // Reserve next nonce immediately on successful broadcast
        const prevCached = localNextNonceMap.get(key) ?? 0;
        if (nonce + 1 > prevCached) {
          localNextNonceMap.set(key, nonce + 1);
        }
        params.onTxHash?.(hash);

        const receipt = await client.waitForTransactionReceipt({
          hash,
          timeout,
          pollingInterval: 1_500,
        });
        if (receipt.status === 'reverted') {
          // Out-of-gas (gasUsed == gasLimit): retry automatically with a doubled limit
          if (isOutOfGasReceipt(receipt, gas) && gas && attempt < maxAttempts) {
            const doubled = gas * 2n;
            gasOverride = doubled > MAX_RETRY_GAS ? MAX_RETRY_GAS : doubled;
            lastErr = new Error(
              `Transaction ${params.functionName} ran out of gas on Sepolia (${hash.slice(0, 10)}...).`,
            );
            continue;
          }
          throw new Error(
            `Transaction ${params.functionName} reverted on Sepolia (${hash.slice(0, 10)}...).`,
          );
        }
        return { hash, receipt };
      } catch (err) {
        lastErr = err;
        const text = extractErrorText(err);

        if (isNonceTooLowError(text) && attempt < maxAttempts) {
          const expected = parseExpectedNonce(text);
          forcedFloor = expected !== null ? Math.max(expected, nonce + 1) : nonce + 1;
          localNextNonceMap.set(key, forcedFloor);
          await new Promise((resolve) => setTimeout(resolve, 650));
          continue;
        }

        if (params.retryOnReplicaLag && isTransientReplicaLagError(text) && attempt < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, 1_600 * attempt));
          continue;
        }

        throw new Error(formatCompactWeb3Error(err, `Failed to execute ${params.functionName}.`));
      }
    }

    throw new Error(formatCompactWeb3Error(lastErr, `Failed to send ${params.functionName}.`));
  });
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
  await writeContractAndWaitReliable(ownerSigner, {
    address: LIVE_ADDRESSES.usdtMock,
    abi: UNDERLYING_ERC20_ABI,
    functionName: 'mint',
    args: [ownerSigner.address, units],
    retryOnReplicaLag: true,
  });

  const allowance = (await client
    .readContract({
      address: LIVE_ADDRESSES.usdtMock,
      abi: UNDERLYING_ERC20_ABI,
      functionName: 'allowance',
      args: [ownerSigner.address, LIVE_ADDRESSES.cUSDT],
    })
    .catch(() => 0n)) as bigint;

  if (allowance < units) {
    onStep?.('2/3 Approving Official Zama cUSDT wrapper...');
    await writeContractAndWaitReliable(ownerSigner, {
      address: LIVE_ADDRESSES.usdtMock,
      abi: UNDERLYING_ERC20_ABI,
      functionName: 'approve',
      args: [LIVE_ADDRESSES.cUSDT, maxUint256],
      retryOnReplicaLag: true,
    });
  }

  onStep?.(`3/3 Shielding ${amountCusdt.toLocaleString('en-US')} USDT → cUSDT (ERC-7984)...`);
  const { hash: wrapHash } = await writeContractAndWaitReliable(ownerSigner, {
    address: LIVE_ADDRESSES.cUSDT,
    abi: CONFIDENTIAL_CHIP_ABI,
    functionName: 'wrap',
    args: [ownerSigner.address, units],
    retryOnReplicaLag: true,
  });

  let balanceHandle: Hex = ZERO_HANDLE;
  for (let i = 0; i < 4; i += 1) {
    const h = (await client
      .readContract({
        address: LIVE_ADDRESSES.cUSDT,
        abi: CONFIDENTIAL_CHIP_ABI,
        functionName: 'confidentialBalanceOf',
        args: [ownerSigner.address],
      })
      .catch(() => ZERO_HANDLE)) as Hex;
    if (h && h !== ZERO_HANDLE) {
      balanceHandle = h;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_100));
  }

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

  const allowance = (await client
    .readContract({
      address: LIVE_ADDRESSES.usdtMock,
      abi: UNDERLYING_ERC20_ABI,
      functionName: 'allowance',
      args: [ownerSigner.address, LIVE_ADDRESSES.cUSDT],
    })
    .catch(() => 0n)) as bigint;

  if (allowance < units) {
    onStep?.('1/2 Approving Zama cUSDT wrapper...');
    await writeContractAndWaitReliable(ownerSigner, {
      address: LIVE_ADDRESSES.usdtMock,
      abi: UNDERLYING_ERC20_ABI,
      functionName: 'approve',
      args: [LIVE_ADDRESSES.cUSDT, maxUint256],
      retryOnReplicaLag: true,
    });
  }

  onStep?.('Shielding public USDT → encrypted cUSDT...');
  const { hash: wrapHash } = await writeContractAndWaitReliable(ownerSigner, {
    address: LIVE_ADDRESSES.cUSDT,
    abi: CONFIDENTIAL_CHIP_ABI,
    functionName: 'wrap',
    args: [ownerSigner.address, units],
    retryOnReplicaLag: true,
  });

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
  const units = toCusdtUnits(amountCusdt);
  if (units <= 0n) throw new Error('Amount must be greater than 0.');

  onStep?.('1/2 Generating ZKPoK for unshield amount...');
  const { handles, inputProof } = await encryptBatchLive(ownerSigner, LIVE_ADDRESSES.cUSDT, [
    { type: 'euint64', value: units },
  ]);

  onStep?.('2/2 Submitting ERC-7984 unwrap on Sepolia...');
  const { hash: unwrapHash } = await writeContractAndWaitReliable(ownerSigner, {
    address: LIVE_ADDRESSES.cUSDT,
    abi: CONFIDENTIAL_CHIP_ABI,
    functionName: 'unwrap',
    args: [ownerSigner.address, ownerSigner.address, handles[0], inputProof],
    retryOnReplicaLag: true,
  });

  return { unwrapTxHash: unwrapHash, encryptedHandle: handles[0] };
}

export async function approveVaultOperatorLive(
  ownerSigner: SignerBundle,
  days = 30,
): Promise<Hex | null> {
  const client = getSepoliaPublicClient();
  const already = (await client
    .readContract({
      address: LIVE_ADDRESSES.cUSDT,
      abi: CONFIDENTIAL_CHIP_ABI,
      functionName: 'isOperator',
      args: [ownerSigner.address, LIVE_ADDRESSES.casinoVault],
    })
    .catch(() => false)) as boolean;
  if (already) return null;

  const until = Math.floor(Date.now() / 1000) + days * 24 * 60 * 60;
  const { hash: txHash } = await writeContractAndWaitReliable(ownerSigner, {
    address: LIVE_ADDRESSES.cUSDT,
    abi: CONFIDENTIAL_CHIP_ABI,
    functionName: 'setOperator',
    args: [LIVE_ADDRESSES.casinoVault, until],
    retryOnReplicaLag: true,
  });
  return txHash;
}

export async function registerSessionKeyLive(
  ownerSigner: SignerBundle,
  sessionAddress: Address,
  expiryUnixSec: number,
): Promise<Hex> {
  const { hash } = await writeContractAndWaitReliable(ownerSigner, {
    address: LIVE_ADDRESSES.casinoVault,
    abi: CASINO_VAULT_ABI,
    functionName: 'registerSessionKey',
    args: [sessionAddress, expiryUnixSec],
    retryOnReplicaLag: true,
  });
  return hash;
}

export async function revokeSessionKeyLive(
  ownerSigner: SignerBundle,
  sessionAddress: Address,
): Promise<Hex> {
  const { hash } = await writeContractAndWaitReliable(ownerSigner, {
    address: LIVE_ADDRESSES.casinoVault,
    abi: CASINO_VAULT_ABI,
    functionName: 'revokeSessionKey',
    args: [sessionAddress],
    retryOnReplicaLag: true,
  });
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
  return enqueueAddressTx(sessionSigner.address, async () => {
    const key = sessionSigner.address.toLowerCase();
    let forcedFloor: number | undefined;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const nonce = await resolveNextLocalNonce(sessionSigner.address, forcedFloor);
      try {
        const fastFees = await resolveFastSepoliaFees();
        const txHash = await sessionSigner.walletClient.sendTransaction({
          account: sessionSigner.account,
          chain: sepolia,
          to: recipient,
          value,
          gas: 21_000n,
          nonce,
          ...(fastFees ?? {}),
        });
        localNextNonceMap.set(key, Math.max(localNextNonceMap.get(key) ?? 0, nonce + 1));
        await client.waitForTransactionReceipt({ hash: txHash, timeout: 60_000 });
        return {
          txHash,
          sweptEth: Math.round(Number(formatEther(value)) * 100000) / 100000,
        };
      } catch (err) {
        const text = extractErrorText(err);
        if (isNonceTooLowError(text) && attempt < 4) {
          const expected = parseExpectedNonce(text);
          forcedFloor = expected !== null ? Math.max(expected, nonce + 1) : nonce + 1;
          localNextNonceMap.set(key, forcedFloor);
          await new Promise((resolve) => setTimeout(resolve, 650));
          continue;
        }
        throw err;
      }
    }
    return { txHash: null, sweptEth: 0 };
  });
}
