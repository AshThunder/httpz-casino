import { useEffect, useMemo, useState } from 'react';
import type { EIP1193Provider } from 'viem';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Fuel,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  SEPOLIA_CONTRACTS,
  truncateHex,
  useCasino,
  type ConnectedWalletMeta,
  type OnboardProgress,
} from '@/store/casinoStore';

interface Eip6963ProviderInfo {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
}

interface Eip6963Discovered {
  info: Eip6963ProviderInfo;
  provider: EIP1193Provider;
}

interface Eip6963AnnounceEvent extends Event {
  detail?: {
    info?: Eip6963ProviderInfo;
    provider?: EIP1193Provider;
  };
}

interface WalletCatalogOption {
  id: string;
  name: string;
  rdns: string;
  subtitle: string;
  installUrl: string;
  iconDataUrl?: string;
  provider?: EIP1193Provider;
  detected: boolean;
}

type ModalView = 'main' | 'creating' | 'backup' | 'import' | 'unlock';

const DEFAULT_WALLETS: readonly Omit<WalletCatalogOption, 'detected' | 'provider'>[] = [
  {
    id: 'metamask',
    name: 'MetaMask',
    rdns: 'io.metamask',
    subtitle: 'Browser extension & mobile',
    installUrl: 'https://metamask.io/download/',
  },
  {
    id: 'rabby',
    name: 'Rabby Wallet',
    rdns: 'io.rabby',
    subtitle: 'Security-first EVM extension',
    installUrl: 'https://rabby.io/',
  },
  {
    id: 'coinbase',
    name: 'Coinbase Wallet',
    rdns: 'com.coinbase.wallet',
    subtitle: 'Smart wallet & extension',
    installUrl: 'https://www.coinbase.com/wallet',
  },
];

function WalletEmblem({ option }: { option: WalletCatalogOption }) {
  if (option.iconDataUrl) {
    return (
      <img
        src={option.iconDataUrl}
        alt=""
        aria-hidden="true"
        className="h-6 w-6 rounded-md object-contain"
      />
    );
  }
  const key = option.id.toLowerCase();
  if (key.includes('metamask')) {
    return (
      <svg viewBox="0 0 28 28" aria-hidden="true" className="h-6 w-6">
        <polygon points="14,5 23,8 20,17 14,14" fill="#E8822A" />
        <polygon points="14,5 5,8 8,17 14,14" fill="#F6A23C" />
        <polygon points="8,17 14,14 12,22 7,20" fill="#CD6116" />
        <polygon points="20,17 14,14 16,22 21,20" fill="#E2761B" />
        <polygon points="12,22 14,19 16,22 14,24" fill="#1F2533" />
      </svg>
    );
  }
  if (key.includes('rabby')) {
    return (
      <svg viewBox="0 0 28 28" aria-hidden="true" className="h-6 w-6">
        <rect x="3" y="3" width="22" height="22" rx="6" fill="#7084FF" fillOpacity="0.18" />
        <path
          d="M9 19c0-4.2 2.8-7 7-7 2.2 0 4 1.3 4 3.2 0 2.4-2.1 3.8-5.1 3.8H9Z"
          fill="#8697FF"
        />
        <ellipse
          cx="11.5"
          cy="9.5"
          rx="2"
          ry="3.5"
          transform="rotate(-18 11.5 9.5)"
          fill="#A5B4FC"
        />
        <circle cx="17.5" cy="14.7" r="1" fill="#0E1117" />
      </svg>
    );
  }
  if (key.includes('coinbase')) {
    return (
      <svg viewBox="0 0 28 28" aria-hidden="true" className="h-6 w-6">
        <circle cx="14" cy="14" r="10.5" fill="#2563EB" />
        <circle cx="14" cy="14" r="6.8" fill="#F4F5F7" />
        <rect x="11.4" y="11.4" width="5.2" height="5.2" rx="1.2" fill="#2563EB" />
      </svg>
    );
  }
  return (
    <span className="font-display text-[13px] font-bold text-[#E6B23C]">
      {option.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

const ONBOARD_STEP_LABELS = [
  'Generate local secp256k1 key',
  'Sponsor free Sepolia ETH gas',
  'Mint & shield 1,000 Zama cUSDT',
  'Approve CasinoVault operator',
] as const;

export function ConnectWalletModal() {
  const {
    connectModalOpen,
    connectModalReason,
    closeConnectModal,
    connectWallet,
    createInbuiltWallet,
    importInbuiltWallet,
    unlockInbuiltWallet,
    storedInbuiltWallet,
    walletAddress,
    inbuiltPrivateKey,
    downloadInbuiltBackup,
    markInbuiltBackedUp,
    sponsorStatus,
    setNetworkMode,
    openWalletDrawer,
    playSfx,
  } = useCasino();

  const [view, setView] = useState<ModalView>('main');
  const [discovered, setDiscovered] = useState<Eip6963Discovered[]>([]);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create wallet options & progress
  const [showCreatePassphrase, setShowCreatePassphrase] = useState(false);
  const [createPassphrase, setCreatePassphrase] = useState('');
  const [autoOnboard, setAutoOnboard] = useState(true);
  const [progress, setProgress] = useState<OnboardProgress | null>(null);
  const [onboardWarning, setOnboardWarning] = useState<string | null>(null);

  // Backup screen state
  const [keyRevealed, setKeyRevealed] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedAddr, setCopiedAddr] = useState(false);
  const [backupConfirmed, setBackupConfirmed] = useState(false);

  // Import & Unlock screen states
  const [importKeyInput, setImportKeyInput] = useState('');
  const [importPassphrase, setImportPassphrase] = useState('');
  const [unlockPassphrase, setUnlockPassphrase] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Real EIP-6963 browser wallet auto-discovery
  useEffect(() => {
    if (!connectModalOpen || typeof window === 'undefined') return;
    const seen = new Map<string, Eip6963Discovered>();
    const onAnnounce = (event: Event) => {
      const custom = event as Eip6963AnnounceEvent;
      const info = custom.detail?.info;
      const provider = custom.detail?.provider;
      if (!info?.rdns || !info?.name || !provider) return;
      seen.set(info.rdns.toLowerCase(), { info, provider });
      setDiscovered(Array.from(seen.values()));
    };

    window.addEventListener('eip6963:announceProvider', onAnnounce);
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    return () => window.removeEventListener('eip6963:announceProvider', onAnnounce);
  }, [connectModalOpen]);

  // Reset transient state when closed
  useEffect(() => {
    if (!connectModalOpen) {
      setView('main');
      setConnectingId(null);
      setErrorMsg(null);
      setShowCreatePassphrase(false);
      setCreatePassphrase('');
      setProgress(null);
      setOnboardWarning(null);
      setKeyRevealed(false);
      setCopiedKey(false);
      setCopiedAddr(false);
      setBackupConfirmed(false);
      setImportKeyInput('');
      setImportPassphrase('');
      setUnlockPassphrase('');
      setSubmitting(false);
    }
  }, [connectModalOpen]);

  useEffect(() => {
    if (!connectModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !connectingId && !submitting && view !== 'creating') {
        event.preventDefault();
        closeConnectModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeConnectModal, connectModalOpen, connectingId, submitting, view]);

  const walletOptions = useMemo<WalletCatalogOption[]>(() => {
    const byRdns = new Map(discovered.map((item) => [item.info.rdns.toLowerCase(), item]));
    const merged: WalletCatalogOption[] = DEFAULT_WALLETS.map((def) => {
      const match = byRdns.get(def.rdns.toLowerCase());
      if (match) {
        byRdns.delete(def.rdns.toLowerCase());
        return {
          ...def,
          name: match.info.name,
          iconDataUrl: match.info.icon,
          provider: match.provider,
          detected: true,
        };
      }
      return { ...def, detected: false };
    });

    for (const extra of byRdns.values()) {
      merged.unshift({
        id: extra.info.rdns,
        name: extra.info.name,
        rdns: extra.info.rdns,
        subtitle: 'Detected browser wallet',
        installUrl: 'https://ethereum.org/en/wallets/find-wallet/',
        iconDataUrl: extra.info.icon,
        provider: extra.provider,
        detected: true,
      });
    }

    return merged.sort((a, b) => Number(b.detected) - Number(a.detected));
  }, [discovered]);

  if (!connectModalOpen) return null;

  const isBusy = Boolean(connectingId) || submitting || view === 'creating';
  const sponsorOnline = Boolean(sponsorStatus?.enabled);

  const handleCreateWallet = async () => {
    setErrorMsg(null);
    setOnboardWarning(null);
    setView('creating');
    setProgress({
      step: 1,
      total: autoOnboard ? 4 : 1,
      label: 'Generating secp256k1 wallet locally...',
    });

    const res = await createInbuiltWallet({
      passphrase: createPassphrase.trim() || undefined,
      autoOnboard,
      onProgress: (p) => {
        setProgress(p);
        if (p.warning) setOnboardWarning(p.warning);
      },
    });

    if (!res.ok) {
      setErrorMsg(res.error ?? 'Could not create wallet.');
      setView('main');
      return;
    }

    setView('backup');
  };

  const handleResumeSaved = async () => {
    if (!storedInbuiltWallet) return;
    setErrorMsg(null);
    if (storedInbuiltWallet.encrypted) {
      setView('unlock');
      return;
    }
    setSubmitting(true);
    const res = await unlockInbuiltWallet();
    setSubmitting(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Could not unlock saved wallet.');
    }
  };

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    const res = await unlockInbuiltWallet(unlockPassphrase);
    setSubmitting(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Incorrect passphrase.');
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    const res = await importInbuiltWallet(importKeyInput, {
      passphrase: importPassphrase.trim() || undefined,
      requestGas: true,
    });
    setSubmitting(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Invalid private key.');
    }
  };

  const handleSelectExternal = async (option: WalletCatalogOption) => {
    if (isBusy) return;
    if (!option.detected && !option.provider) {
      window.open(option.installUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    setErrorMsg(null);
    setConnectingId(option.id);
    const meta: ConnectedWalletMeta = {
      id: option.id,
      name: option.name,
      rdns: option.rdns,
      iconDataUrl: option.iconDataUrl,
      detected: option.detected,
      kind: 'external',
    };
    const res = await connectWallet(meta, option.provider ?? null);
    setConnectingId(null);
    if (!res.ok) {
      setErrorMsg(res.error ?? `Failed to connect ${option.name}.`);
    }
  };

  const handleCopyText = (text: string, which: 'key' | 'addr') => {
    void navigator.clipboard?.writeText(text).catch(() => {});
    if (which === 'key') {
      setCopiedKey(true);
      setBackupConfirmed(true);
      markInbuiltBackedUp();
      window.setTimeout(() => setCopiedKey(false), 1800);
    } else {
      setCopiedAddr(true);
      window.setTimeout(() => setCopiedAddr(false), 1800);
    }
  };

  const handleFinishBackup = () => {
    if (backupConfirmed) {
      markInbuiltBackedUp();
    }
    closeConnectModal();
    if (onboardWarning) {
      openWalletDrawer('deposit');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-wallet-heading"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/74 backdrop-blur-sm p-3 sm:p-4 animate-backdrop-in"
      onClick={() => {
        if (!isBusy) closeConnectModal();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={[
          'relative flex w-full max-w-[460px] max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-2xl border border-[#E6B23C]/24',
          'bg-gradient-to-b from-[#1A202D] via-[#141923] to-[#10141C]',
          'shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_28px_72px_rgba(0,0,0,0.74)]',
          'animate-modal-in',
        ].join(' ')}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-10 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-[#E6B23C]/65 to-transparent"
        />

        {/* Pinned Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] font-bold uppercase tracking-[0.13em] text-[#DFC075]">
              <span className="inline-flex items-center gap-1.5">
                <Lock strokeWidth={2} className="h-3 w-3 text-[#E6B23C]" />
                <span>Sepolia · {SEPOLIA_CONTRACTS.chainId}</span>
              </span>
              {sponsorOnline && (
                <span className="inline-flex items-center gap-1 rounded border border-[#34D399]/30 bg-[#0F231C] px-1.5 py-0.5 text-[9.5px] text-[#8EE0C0]">
                  <Fuel strokeWidth={2.2} className="h-2.5 w-2.5" />
                  <span>Gas Free</span>
                </span>
              )}
            </div>
            <h2
              id="connect-wallet-heading"
              className="mt-1 font-display text-[20px] font-bold tracking-tight text-[#F4F5F7]"
            >
              {view === 'creating'
                ? 'Setting Up Gas-Free Wallet'
                : view === 'backup'
                  ? 'Save Your Private Key'
                  : view === 'import'
                    ? 'Import Private Key'
                    : view === 'unlock'
                      ? 'Unlock Saved Wallet'
                      : 'Enter Live Sepolia Floor'}
            </h2>
            <p className="mt-0.5 text-[12.5px] font-medium text-[#9BA3B4]">
              {view === 'creating'
                ? 'Sending live Ethereum Sepolia setup transactions with sponsored gas.'
                : view === 'backup'
                  ? 'You hold full custody. Export this key to recover your wallet & encrypted cUSDT.'
                  : view === 'import'
                    ? 'Restore an existing self-custodial EVM wallet locally in your browser.'
                    : view === 'unlock'
                      ? `Decrypt saved wallet ${truncateHex(storedInbuiltWallet?.address ?? '', 6, 4)} locally.`
                      : (connectModalReason ??
                        'Generate an instant gas-free wallet or connect MetaMask / Rabby.')}
            </p>
          </div>

          {view !== 'creating' && (
            <button
              type="button"
              onClick={closeConnectModal}
              disabled={isBusy}
              aria-label="Close connect wallet modal"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#8E95A5] hover:bg-white/[0.06] hover:text-[#F4F5F7] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <X strokeWidth={1.85} className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Scrollable Middle Body */}
        <div className="min-h-0 flex-1 overflow-y-auto space-y-4 px-5 py-4">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[#F2485B]/38 bg-[#2A141A] px-3.5 py-2.5 text-[12.5px] text-[#FBD5DA]"
            >
              <AlertCircle strokeWidth={2} className="mt-0.5 h-4 w-4 shrink-0 text-[#F2485B]" />
              <span className="leading-snug">{errorMsg}</span>
            </div>
          )}

          {/* VIEW: MAIN */}
          {view === 'main' && (
            <>
              {/* Returning User: Saved Local Wallet Card */}
              {storedInbuiltWallet && (
                <div className="rounded-xl border border-[#34D399]/30 bg-gradient-to-b from-[#132620] to-[#0F1B17] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-[10.5px] font-bold uppercase tracking-[0.11em] text-[#8EE0C0]">
                        Saved Inbuilt Wallet
                      </div>
                      <div className="mt-0.5 font-mono text-[13.5px] font-bold text-[#F4F5F7]">
                        {truncateHex(storedInbuiltWallet.address, 8, 6)}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleResumeSaved()}
                      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#E6B23C] hover:bg-[#F0C156] px-3 text-[12.5px] font-bold text-[#0E1117] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {submitting ? (
                        <Loader2 strokeWidth={2.2} className="h-3.5 w-3.5 animate-spin" />
                      ) : storedInbuiltWallet.encrypted ? (
                        <Unlock strokeWidth={2} className="h-3.5 w-3.5" />
                      ) : (
                        <ArrowRight strokeWidth={2.2} className="h-3.5 w-3.5" />
                      )}
                      <span>{storedInbuiltWallet.encrypted ? 'Unlock' : 'Resume'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Featured: Create Instant Gas-Free Wallet */}
              <div className="relative overflow-hidden rounded-xl border border-[#E6B23C]/40 bg-gradient-to-b from-[#252116] via-[#1A1C24] to-[#131720] p-4 space-y-3 shadow-[inset_0_1px_0_rgba(245,210,120,0.22)]">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-8 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-[#E6B23C]/75 to-transparent"
                />
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#E6B23C]/40 bg-[#2C2412] text-[#E6B23C]">
                      <Sparkles strokeWidth={2} className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-display text-[15.5px] font-bold text-[#F4F5F7]">
                          {storedInbuiltWallet
                            ? 'Generate New Instant Wallet'
                            : 'Create Instant Wallet'}
                        </span>
                        <span className="rounded border border-[#E6B23C]/35 bg-[#2A2210] px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase tracking-wider text-[#F4CC6C]">
                          Recommended
                        </span>
                      </div>
                      <p className="mt-0.5 text-[12px] leading-snug text-[#B8C0D0]">
                        0 popups · Gas sponsored · Exportable private key generated locally.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Auto-onboard toggle & optional AES-GCM passphrase */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#9BA3B4]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoOnboard}
                      onChange={(e) => setAutoOnboard(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#E6B23C]"
                    />
                    <span>Auto-sponsor gas &amp; mint 1,000 cUSDT</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowCreatePassphrase((prev) => !prev)}
                    className="font-mono text-[11px] font-semibold text-[#DFC075] hover:text-[#F4CC6C] cursor-pointer"
                  >
                    {showCreatePassphrase ? 'Hide passphrase' : '+ Add passphrase'}
                  </button>
                </div>

                {showCreatePassphrase && (
                  <input
                    type="password"
                    value={createPassphrase}
                    onChange={(e) => setCreatePassphrase(e.target.value)}
                    placeholder="Optional AES-256-GCM passphrase"
                    autoComplete="new-password"
                    className="h-9 w-full rounded-lg border border-white/[0.12] bg-[#0D1017] px-3 text-[12.5px] text-[#F4F5F7] placeholder:text-[#7D8596] focus:border-[#E6B23C] focus:outline-none"
                  />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleCreateWallet()}
                    className="flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-[#F0C156] to-[#DDA42C] hover:from-[#F6CC6B] hover:to-[#E5AE37] px-4 text-[13.5px] font-bold text-[#0E1117] shadow-[inset_0_1px_0_rgba(255,244,205,0.6)] transition-all cursor-pointer active:scale-[0.985]"
                  >
                    <KeyRound strokeWidth={2.2} className="h-4 w-4" />
                    <span>
                      {autoOnboard ? 'Create Gas-Free Wallet' : 'Generate Key Only'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setErrorMsg(null);
                      setView('import');
                    }}
                    title="Import an existing private key"
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#171C26] hover:bg-[#1F2533] px-3 text-[12.5px] font-semibold text-[#D6DBE5] hover:text-[#F4F5F7] transition-colors cursor-pointer"
                  >
                    <Upload strokeWidth={1.85} className="h-3.5 w-3.5" />
                    <span>Import</span>
                  </button>
                </div>
              </div>

              {/* Divider */}
              <div className="flex items-center gap-3">
                <span className="h-px flex-1 bg-white/[0.08]" />
                <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#7D8596]">
                  Or External Browser Wallet
                </span>
                <span className="h-px flex-1 bg-white/[0.08]" />
              </div>

              {/* EIP-6963 External Wallets */}
              <div className="space-y-2">
                {walletOptions.map((option) => {
                  const isConnecting = connectingId === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      disabled={isBusy && !isConnecting}
                      onClick={() => void handleSelectExternal(option)}
                      className={[
                        'group flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-all cursor-pointer active:scale-[0.99]',
                        isConnecting
                          ? 'border-[#E6B23C]/55 bg-[#202634]'
                          : 'border-white/[0.08] bg-[#161B25] hover:border-[#E6B23C]/35 hover:bg-[#1D2331]',
                        isBusy && !isConnecting ? 'opacity-45 cursor-not-allowed' : '',
                      ].join(' ')}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#10141C]">
                          <WalletEmblem option={option} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate font-display text-[14.5px] font-bold text-[#F4F5F7]">
                              {option.name}
                            </span>
                            {option.detected && (
                              <span className="rounded border border-white/[0.14] bg-[#202837] px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase tracking-[0.07em] text-[#D6DBE5]">
                                Installed
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[12px] font-medium text-[#8E95A5]">
                            {isConnecting
                              ? 'Awaiting wallet approval...'
                              : option.detected
                                ? option.subtitle
                                : 'Not installed · Click to download'}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0">
                        {isConnecting ? (
                          <Loader2 strokeWidth={2.2} className="h-4 w-4 text-[#E6B23C] animate-spin" />
                        ) : option.detected ? (
                          <ArrowRight
                            strokeWidth={2}
                            className="h-4 w-4 text-[#7D8596] group-hover:text-[#E6B23C] group-hover:translate-x-0.5 transition-all"
                          />
                        ) : (
                          <ExternalLink strokeWidth={1.8} className="h-3.5 w-3.5 text-[#7D8596]" />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-white/[0.07] bg-[#0F131A] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#9BA3B4]">
                <ShieldCheck strokeWidth={1.85} className="mt-0.5 h-4 w-4 shrink-0 text-[#E6B23C]" />
                <p>
                  Private keys stay strictly inside your browser. The gas sponsor endpoint only
                  sends Sepolia ETH and can never view your keys, cards, or{' '}
                  <span className="font-mono text-[#D6DBE5]">cUSDT</span> balances.
                </p>
              </div>
            </>
          )}

          {/* VIEW: CREATING (Live 4-step Sepolia auto-onboard) */}
          {view === 'creating' && (
            <div className="space-y-4 py-2">
              <div className="rounded-xl border border-[#E6B23C]/28 bg-[#121620] p-4 space-y-3">
                {(autoOnboard ? ONBOARD_STEP_LABELS : [ONBOARD_STEP_LABELS[0]]).map(
                  (label, idx) => {
                    const stepNum = idx + 1;
                    const activeStep = progress?.step ?? 1;
                    const done = stepNum < activeStep || Boolean(progress?.done);
                    const active = stepNum === activeStep && !progress?.done;

                    return (
                      <div key={label} className="flex items-center gap-3">
                        <span
                          className={[
                            'flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold',
                            done
                              ? 'bg-[#34D399]/18 text-[#34D399] border border-[#34D399]/45'
                              : active
                                ? 'bg-[#E6B23C]/18 text-[#E6B23C] border border-[#E6B23C]/50'
                                : 'bg-[#1A202D] text-[#7D8596] border border-white/[0.1]',
                          ].join(' ')}
                        >
                          {done ? (
                            <Check strokeWidth={2.5} className="h-3.5 w-3.5" />
                          ) : active ? (
                            <Loader2 strokeWidth={2.3} className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            stepNum
                          )}
                        </span>
                        <div className="min-w-0">
                          <div
                            className={[
                              'text-[13.5px] font-semibold',
                              done || active ? 'text-[#F4F5F7]' : 'text-[#7D8596]',
                            ].join(' ')}
                          >
                            {label}
                          </div>
                          {active && progress?.detail && (
                            <div className="text-[11.5px] font-mono text-[#9BA3B4] truncate">
                              {progress.detail}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  },
                )}
              </div>
              <p className="text-center font-mono text-[11.5px] text-[#8E95A5]">
                Confirming real Ethereum Sepolia blocks (typically 15 to 40 seconds)...
              </p>
            </div>
          )}

          {/* VIEW: BACKUP PRIVATE KEY */}
          {view === 'backup' && walletAddress && inbuiltPrivateKey && (
            <div className="space-y-4">
              {onboardWarning ? (
                <div className="rounded-xl border border-[#F59E0B]/38 bg-[#261D0D] px-3.5 py-2.5 text-[12px] text-[#FDE68A] leading-snug">
                  <strong>Wallet created.</strong> {onboardWarning}
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-xl border border-[#34D399]/35 bg-[#0F241D] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#D1FAE5]">
                  <Check strokeWidth={2.4} className="h-4 w-4 shrink-0 text-[#34D399]" />
                  <span>
                    {autoOnboard
                      ? 'Gas sponsored · 1,000 cUSDT shielded · CasinoVault approved'
                      : 'Self-custodial Sepolia wallet created locally'}
                  </span>
                </div>
              )}

              {/* Address */}
              <div className="rounded-xl border border-white/[0.08] bg-[#12161E] p-3.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono font-bold uppercase tracking-wider text-[#8E95A5]">
                  <span>Wallet Address (Sepolia)</span>
                  <button
                    type="button"
                    onClick={() => handleCopyText(walletAddress, 'addr')}
                    className="inline-flex items-center gap-1 text-[#E6B23C] hover:text-[#F0C156] cursor-pointer"
                  >
                    {copiedAddr ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedAddr ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <div className="font-mono text-[12px] text-[#F4F5F7] break-all">
                  {walletAddress}
                </div>
              </div>

              {/* Private Key */}
              <div className="rounded-xl border border-[#E6B23C]/32 bg-[#141720] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between text-[11px] font-mono font-bold uppercase tracking-wider text-[#DFC075]">
                  <span>Private Key (Self-Custody)</span>
                  <button
                    type="button"
                    onClick={() => setKeyRevealed((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[#D6DBE5] hover:text-[#F4F5F7] cursor-pointer"
                  >
                    {keyRevealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    <span>{keyRevealed ? 'Hide' : 'Reveal'}</span>
                  </button>
                </div>

                <div className="rounded-lg border border-white/[0.08] bg-[#0A0D13] px-3 py-2.5 font-mono text-[11.5px] text-[#F4F5F7] break-all select-all">
                  {keyRevealed
                    ? inbuiltPrivateKey
                    : '0x••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••'}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyText(inbuiltPrivateKey, 'key')}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#1B212E] hover:bg-[#232A3A] text-[12.5px] font-semibold text-[#F4F5F7] cursor-pointer"
                  >
                    {copiedKey ? (
                      <Check className="h-3.5 w-3.5 text-[#34D399]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedKey ? 'Copied Key' : 'Copy Key'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      downloadInbuiltBackup();
                      setBackupConfirmed(true);
                    }}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[#E6B23C]/35 bg-[#E6B23C]/14 hover:bg-[#E6B23C]/24 text-[12.5px] font-bold text-[#F5CC6A] cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download .json</span>
                  </button>
                </div>
              </div>

              <label className="flex items-start gap-2 text-[12px] text-[#B8C0D0] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={backupConfirmed}
                  onChange={(e) => setBackupConfirmed(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 rounded accent-[#E6B23C]"
                />
                <span>
                  I saved my private key. You can also export or lock it with a passphrase anytime
                  in the Vault drawer.
                </span>
              </label>

              <button
                type="button"
                onClick={handleFinishBackup}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-[#F0C156] to-[#DDA42C] hover:from-[#F6CC6B] hover:to-[#E5AE37] text-[14px] font-bold text-[#0E1117] cursor-pointer"
              >
                <span>{backupConfirmed ? 'Start Playing Gas-Free' : 'Continue (Remind Me Later)'}</span>
                <ArrowRight strokeWidth={2.2} className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* VIEW: IMPORT PRIVATE KEY */}
          {view === 'import' && (
            <form onSubmit={(e) => void handleImportSubmit(e)} className="space-y-3.5">
              <div className="space-y-1.5">
                <label
                  htmlFor="import-pk-input"
                  className="text-[12.5px] font-semibold text-[#F4F5F7]"
                >
                  Private Key (64 hex characters)
                </label>
                <textarea
                  id="import-pk-input"
                  rows={2}
                  required
                  value={importKeyInput}
                  onChange={(e) => setImportKeyInput(e.target.value)}
                  placeholder="0x..."
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded-lg border border-white/[0.12] bg-[#0B0E14] px-3 py-2 font-mono text-[12px] text-[#F4F5F7] placeholder:text-[#7D8596] focus:border-[#E6B23C] focus:outline-none resize-none"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="import-pass-input"
                  className="text-[12.5px] font-semibold text-[#D6DBE5]"
                >
                  Optional Passphrase Lock (AES-256-GCM)
                </label>
                <input
                  id="import-pass-input"
                  type="password"
                  value={importPassphrase}
                  onChange={(e) => setImportPassphrase(e.target.value)}
                  placeholder="Leave blank for instant auto-unlock"
                  autoComplete="new-password"
                  className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#0B0E14] px-3 text-[13px] text-[#F4F5F7] placeholder:text-[#7D8596] focus:border-[#E6B23C] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setErrorMsg(null);
                    setView('main');
                  }}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#171C26] hover:bg-[#1F2533] px-3.5 text-[13px] font-semibold text-[#D6DBE5] cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Back</span>
                </button>
                <button
                  type="submit"
                  disabled={submitting || importKeyInput.trim().length < 64}
                  className="flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-[#F0C156] to-[#DDA42C] hover:from-[#F6CC6B] hover:to-[#E5AE37] disabled:opacity-45 text-[13.5px] font-bold text-[#0E1117] cursor-pointer"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>{submitting ? 'Importing...' : 'Import & Connect on Sepolia'}</span>
                </button>
              </div>
            </form>
          )}

          {/* VIEW: UNLOCK ENCRYPTED WALLET */}
          {view === 'unlock' && (
            <form onSubmit={(e) => void handleUnlockSubmit(e)} className="space-y-3.5">
              <div className="space-y-1.5">
                <label
                  htmlFor="unlock-pass-input"
                  className="text-[12.5px] font-semibold text-[#F4F5F7]"
                >
                  Wallet Passphrase
                </label>
                <input
                  id="unlock-pass-input"
                  type="password"
                  required
                  autoFocus
                  value={unlockPassphrase}
                  onChange={(e) => setUnlockPassphrase(e.target.value)}
                  placeholder="Enter passphrase to decrypt key locally"
                  autoComplete="current-password"
                  className="h-10 w-full rounded-lg border border-white/[0.12] bg-[#0B0E14] px-3 text-[13px] text-[#F4F5F7] placeholder:text-[#7D8596] focus:border-[#E6B23C] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setErrorMsg(null);
                    setView('main');
                  }}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#171C26] hover:bg-[#1F2533] px-3.5 text-[13px] font-semibold text-[#D6DBE5] cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Back</span>
                </button>
                <button
                  type="submit"
                  disabled={submitting || !unlockPassphrase.trim()}
                  className="flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-[#F0C156] to-[#DDA42C] hover:from-[#F6CC6B] hover:to-[#E5AE37] disabled:opacity-45 text-[13.5px] font-bold text-[#0E1117] cursor-pointer"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Unlock className="h-4 w-4" />
                  )}
                  <span>{submitting ? 'Unlocking...' : 'Unlock Wallet'}</span>
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Pinned Footer */}
        {view !== 'creating' && view !== 'backup' && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[#0E1118]/92 px-5 py-3">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                setNetworkMode('practice');
                playSfx('click');
                closeConnectModal();
              }}
              className="text-[12.5px] font-semibold text-[#B8C0D0] hover:text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-40"
            >
              Continue in Practice Mode
            </button>

            <span className="font-mono text-[10.5px] text-[#8E95A5]">
              {sponsorOnline
                ? `Sponsor · ${sponsorStatus?.dripEth ?? '0.015'} ETH/wallet`
                : 'Live Sepolia FHEVM'}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
