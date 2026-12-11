import {
  createPublicClient,
  createWalletClient,
  formatEther,
  http,
  isAddress,
  parseEther,
  verifyMessage,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';

interface ApiRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  socket?: { remoteAddress?: string };
}

interface ApiResponse {
  statusCode?: number;
  setHeader: (name: string, value: string) => void;
  status: (code: number) => ApiResponse;
  json: (data: unknown) => void;
}

const DEFAULT_RPC_URL = 'https://ethereum-sepolia-rpc.publicnode.com';
const DEFAULT_DRIP_ETH = '0.015';
const DEFAULT_MIN_BAL_ETH = '0.004';
const DEFAULT_COOLDOWN_HOURS = 6;
const DEFAULT_MAX_DAILY_ETH = '0.5';
const SIGNATURE_WINDOW_MS = 5 * 60 * 1000;

// In-memory rate-limit & daily budget tracker (for multi-instance prod, pair with Upstash/Vercel KV)
const addressLastDrip = new Map<string, number>();
const ipDripTimestamps = new Map<string, number[]>();
let dailyBudgetDay = new Date().toISOString().slice(0, 10);
let dailyBudgetSpentWei = 0n;
const inflightAddresses = new Set<string>();

function buildSponsorMessage(address: string, timestamp: number): string {
  return [
    'HTTPZ Casino Sepolia Gas Sponsorship',
    `Address: ${address.toLowerCase()}`,
    `ChainId: ${sepolia.id}`,
    `Timestamp: ${timestamp}`,
  ].join('\n');
}

function getSponsorKey(): Hex | null {
  const raw =
    process.env.SPONSOR_PRIVATE_KEY ||
    (process.env.NODE_ENV !== 'production' ? process.env.DEPLOYER_PRIVATE_KEY : undefined);
  if (!raw) return null;
  const trimmed = raw.trim();
  const normalized = trimmed.startsWith('0x') ? trimmed : `0x${trimmed}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(normalized)) return null;
  return normalized as Hex;
}

function getRpcUrl(): string {
  return (
    process.env.SEPOLIA_RPC_URL?.trim() ||
    process.env.VITE_SEPOLIA_RPC_URL?.trim() ||
    DEFAULT_RPC_URL
  );
}

function getClientIp(req: ApiRequest): string {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  if (Array.isArray(fwd) && fwd[0]) {
    return fwd[0].trim();
  }
  return req.socket?.remoteAddress || 'local';
}

function resetDailyBudgetIfNeeded() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== dailyBudgetDay) {
    dailyBudgetDay = today;
    dailyBudgetSpentWei = 0n;
  }
}

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');

  const sponsorKey = getSponsorKey();
  const rpcUrl = getRpcUrl();
  const dripEthStr = process.env.SPONSOR_DRIP_ETH || DEFAULT_DRIP_ETH;
  const minBalEthStr = process.env.SPONSOR_MIN_BALANCE_ETH || DEFAULT_MIN_BAL_ETH;
  const cooldownHours = Math.max(
    0.1,
    Number(process.env.SPONSOR_COOLDOWN_HOURS || DEFAULT_COOLDOWN_HOURS),
  );
  const maxDailyWei = parseEther(process.env.SPONSOR_MAX_DAILY_ETH || DEFAULT_MAX_DAILY_ETH);
  const dripWei = parseEther(dripEthStr);
  const minBalWei = parseEther(minBalEthStr);

  // GET /api/sponsor-gas — public health/balance telemetry (never exposes private key)
  if (req.method === 'GET') {
    if (!sponsorKey) {
      res.status(200).json({
        ok: true,
        enabled: false,
        reason: 'SPONSOR_PRIVATE_KEY not configured on server',
        dripEth: dripEthStr,
        minBalanceEth: minBalEthStr,
      });
      return;
    }

    try {
      const account = privateKeyToAccount(sponsorKey);
      const publicClient = createPublicClient({ chain: sepolia, transport: http(rpcUrl) });
      const balWei = await publicClient.getBalance({ address: account.address });
      resetDailyBudgetIfNeeded();
      res.status(200).json({
        ok: true,
        enabled: balWei > dripWei,
        sponsorAddress: account.address,
        sponsorBalanceEth: Number(formatEther(balWei)).toFixed(4),
        dripEth: dripEthStr,
        minBalanceEth: minBalEthStr,
        dailyRemainingEth: Number(
          formatEther(maxDailyWei > dailyBudgetSpentWei ? maxDailyWei - dailyBudgetSpentWei : 0n),
        ).toFixed(4),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        enabled: false,
        error: err instanceof Error ? err.message : 'Unable to query sponsor balance',
      });
    }
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method not allowed' });
    return;
  }

  if (!sponsorKey) {
    res.status(503).json({
      ok: false,
      error:
        'Gas sponsorship is not configured yet on this deployment. Add SPONSOR_PRIVATE_KEY to server environment variables.',
    });
    return;
  }

  const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {}) as {
    address?: string;
    timestamp?: number;
    signature?: string;
    recipient?: string;
  };

  const targetAddr = body.address?.trim();
  const recipientAddr = (body.recipient?.trim() || targetAddr) as string | undefined;
  const timestamp = Number(body.timestamp);
  const signature = body.signature?.trim();

  if (!targetAddr || !isAddress(targetAddr) || !recipientAddr || !isAddress(recipientAddr)) {
    res.status(400).json({ ok: false, error: 'Valid Ethereum address is required.' });
    return;
  }

  if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > SIGNATURE_WINDOW_MS) {
    res.status(400).json({ ok: false, error: 'Sponsorship request expired. Please retry.' });
    return;
  }

  if (!signature || !/^0x[0-9a-fA-F]+$/.test(signature)) {
    res.status(400).json({ ok: false, error: 'Signed ownership proof is required.' });
    return;
  }

  // Verify the caller owns `targetAddr` via EIP-191 signature (prevents third-party griefing)
  const expectedMessage = buildSponsorMessage(targetAddr, timestamp);
  let validSig = false;
  try {
    validSig = await verifyMessage({
      address: targetAddr as Address,
      message: expectedMessage,
      signature: signature as Hex,
    });
  } catch {
    validSig = false;
  }

  if (!validSig) {
    res.status(401).json({ ok: false, error: 'Invalid wallet ownership signature.' });
    return;
  }

  const keyLower = recipientAddr.toLowerCase();
  if (inflightAddresses.has(keyLower)) {
    res.status(429).json({ ok: false, error: 'A gas top-up is already pending for this wallet.' });
    return;
  }

  const now = Date.now();
  const cooldownMs = cooldownHours * 3600 * 1000;
  const prevDrip = addressLastDrip.get(keyLower);
  if (prevDrip && now - prevDrip < cooldownMs) {
    const minsLeft = Math.ceil((cooldownMs - (now - prevDrip)) / 60000);
    res.status(429).json({
      ok: false,
      error: `Wallet recently sponsored. Next top-up available in ~${minsLeft} min.`,
    });
    return;
  }

  // IP throttle: max 6 drips per hour per IP (friendly for hackathon demos / judges)
  const ip = getClientIp(req);
  const recentIpDrips = (ipDripTimestamps.get(ip) || []).filter((ts) => now - ts < 3600 * 1000);
  if (recentIpDrips.length >= 6) {
    res.status(429).json({
      ok: false,
      error: 'Hourly sponsorship rate limit reached for this network. Please retry shortly.',
    });
    return;
  }

  resetDailyBudgetIfNeeded();
  if (dailyBudgetSpentWei + dripWei > maxDailyWei) {
    res.status(429).json({
      ok: false,
      error: 'Daily Sepolia gas sponsor budget reached. Use a public faucet or try tomorrow.',
    });
    return;
  }

  inflightAddresses.add(keyLower);
  try {
    const sponsorAccount = privateKeyToAccount(sponsorKey);
    const transport = http(rpcUrl);
    const publicClient = createPublicClient({ chain: sepolia, transport });

    // Check current recipient balance; skip sending if already funded
    const currentRecipientWei = await publicClient.getBalance({
      address: recipientAddr as Address,
    });
    if (currentRecipientWei >= minBalWei) {
      res.status(200).json({
        ok: true,
        status: 'already_funded',
        recipient: recipientAddr,
        balanceEth: formatEther(currentRecipientWei),
        amountEth: '0',
      });
      return;
    }

    // Reserve small buffer for sponsor tx fee itself
    const sponsorBalWei = await publicClient.getBalance({ address: sponsorAccount.address });
    const neededWei = dripWei + parseEther('0.001');
    if (sponsorBalWei < neededWei) {
      res.status(503).json({
        ok: false,
        error: `Sponsor reserve is low (${Number(formatEther(sponsorBalWei)).toFixed(4)} Sepolia ETH). Please top up sponsor address ${sponsorAccount.address}.`,
      });
      return;
    }

    const walletClient = createWalletClient({
      account: sponsorAccount,
      chain: sepolia,
      transport,
    });

    const fees = await publicClient.estimateFeesPerGas().catch(() => null);
    const minPrio = 50_000_000n; // 0.05 gwei floor for reliable Sepolia inclusion
    const maxPriorityFeePerGas =
      fees?.maxPriorityFeePerGas && fees.maxPriorityFeePerGas >= minPrio
        ? fees.maxPriorityFeePerGas
        : minPrio;
    const maxFeePerGas =
      fees?.maxFeePerGas && fees.maxFeePerGas > maxPriorityFeePerGas
        ? fees.maxFeePerGas + maxPriorityFeePerGas
        : maxPriorityFeePerGas * 6n;

    const txHash = await walletClient.sendTransaction({
      account: sponsorAccount,
      chain: sepolia,
      to: recipientAddr as Address,
      value: dripWei,
      maxPriorityFeePerGas,
      maxFeePerGas,
    });

    await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 45_000 });

    const newRecipientWei = await publicClient.getBalance({
      address: recipientAddr as Address,
    });

    addressLastDrip.set(keyLower, now);
    recentIpDrips.push(now);
    ipDripTimestamps.set(ip, recentIpDrips);
    dailyBudgetSpentWei += dripWei;

    res.status(200).json({
      ok: true,
      status: 'sponsored',
      recipient: recipientAddr,
      txHash,
      amountEth: dripEthStr,
      balanceEth: formatEther(newRecipientWei),
    });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Gas sponsor transfer failed.',
    });
  } finally {
    inflightAddresses.delete(keyLower);
  }
}
