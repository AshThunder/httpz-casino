import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Address, Hex } from 'viem';

const INBUILT_WALLET_STORAGE_KEY = 'httpz_casino_v2_inbuilt_wallet_v1';
const SESSION_KEY_STORAGE_KEY = 'httpz_casino_v2_session_key_v1';

const PBKDF2_ITERATIONS = 150_000;

export interface StoredInbuiltWallet {
  version: 1;
  address: Address;
  encrypted: boolean;
  /** Present when encrypted === false (instant testnet burner mode) */
  privateKey?: Hex;
  /** Present when encrypted === true (AES-256-GCM encrypted private key) */
  cipherB64?: string;
  ivB64?: string;
  saltB64?: string;
  backedUp: boolean;
  createdAt: number;
  label?: string;
}

export interface StoredSessionKey {
  owner: Address;
  privateKey: Hex;
  address: Address;
  expiresAt: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export function normalizePrivateKey(input: string): {
  privateKey: Hex;
  address: Address;
  account: PrivateKeyAccount;
} {
  const cleaned = input.trim().replace(/\s+/g, '');
  const withPrefix = cleaned.startsWith('0x') || cleaned.startsWith('0X')
    ? `0x${cleaned.slice(2)}`
    : `0x${cleaned}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(withPrefix)) {
    throw new Error('Private key must be 64 hexadecimal characters (with or without 0x prefix).');
  }
  const privateKey = withPrefix.toLowerCase() as Hex;
  const account = privateKeyToAccount(privateKey);
  return { privateKey, address: account.address, account };
}

export function createFreshPrivateKey(): {
  privateKey: Hex;
  address: Address;
  account: PrivateKeyAccount;
} {
  const privateKey = generatePrivateKey();
  const account = privateKeyToAccount(privateKey);
  return { privateKey, address: account.address, account };
}

export function readStoredInbuiltWallet(): StoredInbuiltWallet | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(INBUILT_WALLET_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredInbuiltWallet;
    if (parsed?.version !== 1 || !parsed.address) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function saveInbuiltWallet(
  privateKey: Hex,
  options?: {
    passphrase?: string;
    backedUp?: boolean;
    label?: string;
    createdAt?: number;
  },
): Promise<StoredInbuiltWallet> {
  const { privateKey: normKey, address } = normalizePrivateKey(privateKey);
  const passphrase = options?.passphrase?.trim();

  let record: StoredInbuiltWallet;
  if (passphrase && passphrase.length > 0 && typeof crypto !== 'undefined' && crypto.subtle) {
    const salt = new Uint8Array(new ArrayBuffer(16));
    const iv = new Uint8Array(new ArrayBuffer(12));
    crypto.getRandomValues(salt);
    crypto.getRandomValues(iv);
    const key = await deriveAesKey(passphrase, salt);
    const plainBytes = new TextEncoder().encode(normKey);
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBytes);
    record = {
      version: 1,
      address,
      encrypted: true,
      cipherB64: bytesToBase64(new Uint8Array(cipherBuf)),
      ivB64: bytesToBase64(iv),
      saltB64: bytesToBase64(salt),
      backedUp: Boolean(options?.backedUp),
      createdAt: options?.createdAt ?? Date.now(),
      label: options?.label ?? 'HTTPZ Instant Wallet',
    };
  } else {
    record = {
      version: 1,
      address,
      encrypted: false,
      privateKey: normKey,
      backedUp: Boolean(options?.backedUp),
      createdAt: options?.createdAt ?? Date.now(),
      label: options?.label ?? 'HTTPZ Instant Wallet',
    };
  }

  window.localStorage.setItem(INBUILT_WALLET_STORAGE_KEY, JSON.stringify(record));
  return record;
}

export async function unlockStoredInbuiltWallet(
  record: StoredInbuiltWallet,
  passphrase?: string,
): Promise<{ privateKey: Hex; address: Address; account: PrivateKeyAccount }> {
  if (!record.encrypted) {
    if (!record.privateKey) {
      throw new Error('Stored wallet key is missing.');
    }
    return normalizePrivateKey(record.privateKey);
  }
  if (!passphrase || !passphrase.trim()) {
    throw new Error('Enter your wallet passphrase to unlock.');
  }
  if (!record.cipherB64 || !record.ivB64 || !record.saltB64) {
    throw new Error('Encrypted wallet payload is incomplete.');
  }
  try {
    const salt = base64ToBytes(record.saltB64);
    const iv = base64ToBytes(record.ivB64);
    const cipher = base64ToBytes(record.cipherB64);
    const key = await deriveAesKey(passphrase.trim(), salt);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
    const decoded = new TextDecoder().decode(plainBuf);
    return normalizePrivateKey(decoded);
  } catch {
    throw new Error('Incorrect passphrase. Unable to decrypt your local wallet.');
  }
}

export function markStoredWalletBackedUp(backedUp = true): StoredInbuiltWallet | null {
  const existing = readStoredInbuiltWallet();
  if (!existing) return null;
  const next: StoredInbuiltWallet = { ...existing, backedUp };
  window.localStorage.setItem(INBUILT_WALLET_STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function deleteStoredInbuiltWallet(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(INBUILT_WALLET_STORAGE_KEY);
}

export function downloadWalletBackupFile(address: Address, privateKey: Hex): void {
  const payload = {
    app: 'HTTPZ Casino (Zama FHEVM Sepolia)',
    network: 'Ethereum Sepolia (chainId 11155111)',
    exportedAt: new Date().toISOString(),
    address,
    privateKey,
    warning:
      'Anyone with this private key controls all funds and encrypted cUSDT ACL decryption rights for this address. Keep it offline and never share it.',
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `httpz-wallet-${address.slice(2, 8).toLowerCase()}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// ============================================================================
// Ephemeral Session Key persistence (for external browser wallets on Sepolia)
// ============================================================================

export function createEphemeralSessionKey(owner: Address, ttlSeconds: number): StoredSessionKey {
  const { privateKey, address } = createFreshPrivateKey();
  const record: StoredSessionKey = {
    owner,
    privateKey,
    address,
    expiresAt: Date.now() + ttlSeconds * 1000,
  };
  try {
    window.localStorage.setItem(SESSION_KEY_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota errors
  }
  return record;
}

export function readStoredSessionKey(owner?: Address | null): StoredSessionKey | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSessionKey;
    if (!parsed?.privateKey || !parsed?.address || !parsed?.owner) return null;
    if (parsed.expiresAt <= Date.now()) {
      window.localStorage.removeItem(SESSION_KEY_STORAGE_KEY);
      return null;
    }
    if (owner && parsed.owner.toLowerCase() !== owner.toLowerCase()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearStoredSessionKey(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(SESSION_KEY_STORAGE_KEY);
}
