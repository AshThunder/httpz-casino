import { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownUp,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Fuel,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Unlock,
  Wallet,
  X,
} from 'lucide-react';
import {
  SEPOLIA_CONTRACTS,
  truncateHex,
  useCasino,
  type WalletDrawerTab,
  type WalletMode,
} from '@/store/casinoStore';

const SEPOLIA_FAUCET_URL = 'https://cloud.google.com/application/web3/faucet/ethereum/sepolia';
const GAS_PER_BET_ETH = 0.00025;
const GAS_TANK_TARGET_ETH = 0.02;

function formatCountdown(expiresAt: number | null, nowMs: number): string {
  if (!expiresAt) return 'Inactive';
  const remainingSec = Math.max(0, Math.floor((expiresAt - nowMs) / 1000));
  if (remainingSec <= 0) return 'Expired';
  const hours = Math.floor(remainingSec / 3600);
  const mins = Math.floor((remainingSec % 3600) / 60);
  const secs = remainingSec % 60;
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s left`;
  }
  return `${mins}m ${String(secs).padStart(2, '0')}s left`;
}

function formatSyncAge(timestamp: number | null, nowMs: number): string {
  if (!timestamp) return 'Not decrypted yet';
  const diffSec = Math.max(0, Math.floor((nowMs - timestamp) / 1000));
  if (diffSec < 8) return 'Synced just now';
  if (diffSec < 60) return `Synced ${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  return `Synced ${diffMin}m ago`;
}

export function VaultWalletDrawer() {
  const {
    walletDrawerOpen,
    closeWalletDrawer,
    walletDrawerTab,
    setWalletDrawerTab,
    openConnectModal,
    disconnectWallet,
    walletConnected,
    walletKind,
    connectedWallet,
    walletAddress,
    activeChainId,
    wrongNetwork,
    switchingNetwork,
    switchToSepolia,
    operatorApproved,
    operatorApproving,
    approveOperator,
    balance,
    sepoliaBalance,
    cusdtBalanceHandle,
    practiceBalance,
    unshieldedUsdt,
    ethBalance,
    sessionEthBalance,
    balanceHidden,
    toggleBalanceHidden,
    balanceDecrypted,
    balanceDecrypting,
    balanceLastSyncedAt,
    revealEncryptedBalance,
    resyncEncryptedBalance,
    sealEncryptedBalance,
    sessionAddress,
    sessionActive,
    sessionAuthorizing,
    sessionExpiresAt,
    walletMode,
    networkMode,
    setWalletMode,
    setNetworkMode,
    activateSession,
    topUpSessionGas,
    revokeAndSweepSession,
    depositFaucet,
    wrapPublicUsdt,
    unshieldFunds,
    resetPracticeBalance,
    inbuiltPrivateKey,
    inbuiltBackedUp,
    inbuiltEncrypted,
    markInbuiltBackedUp,
    downloadInbuiltBackup,
    updateInbuiltPassphrase,
    lockInbuiltWallet,
    burnInbuiltWallet,
    sponsorStatus,
    sponsoringGas,
    requestGasTopUp,
    liveBusyLabel,
    lastWalletError,
    clearWalletError,
    formatCUSDT,
  } = useCasino();

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [unshieldInput, setUnshieldInput] = useState<string>('100');
  const [unshieldError, setUnshieldError] = useState<string | null>(null);
  const [unshieldSuccess, setUnshieldSuccess] = useState<string | null>(null);
  const [checklistExpanded, setChecklistExpanded] = useState<boolean>(true);
  const [userToggledChecklist, setUserToggledChecklist] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Inbuilt key reveal / passphrase / burn controls
  const [pkRevealed, setPkRevealed] = useState<boolean>(false);
  const [newPassphrase, setNewPassphrase] = useState<string>('');
  const [showPassForm, setShowPassForm] = useState<boolean>(false);
  const [confirmBurn, setConfirmBurn] = useState<boolean>(false);

  const isInbuilt = walletConnected && walletKind === 'inbuilt';
  const isSepoliaView = walletConnected && networkMode === 'sepolia';
  const isSessionLive = walletConnected && walletKind === 'external' && walletMode === 'session' && sessionActive;
  const hasEnoughGas = ethBalance >= 0.004;
  const isActionBusy = Boolean(liveBusyLabel) || sponsoringGas || operatorApproving || sessionAuthorizing;

  const hasSealedCusdtHandle =
    Boolean(cusdtBalanceHandle) && !/^0x0+$/.test(cusdtBalanceHandle);
  const step1Done = walletConnected && !wrongNetwork && hasEnoughGas;
  const step2Done = sepoliaBalance > 0 || (!balanceDecrypted && hasSealedCusdtHandle);
  const step3Done = operatorApproved;
  const step4Done = isInbuilt ? inbuiltBackedUp : sessionActive;
  const completedSteps = [step1Done, step2Done, step3Done, step4Done].filter(Boolean).length;
  const allStepsDone = completedSteps === 4;

  const tabs: readonly { id: WalletDrawerTab; label: string; shortLabel: string }[] = [
    { id: 'deposit', label: 'Vault / Faucet', shortLabel: 'Faucet' },
    { id: 'unshield', label: 'Unshield', shortLabel: 'Unshield' },
    {
      id: 'wallet',
      label: isInbuilt ? 'Key & Security' : 'Signer & Session',
      shortLabel: isInbuilt ? 'Key' : 'Session',
    },
  ];

  // Auto-hide revealed private key after 15 seconds for shoulder-surfing safety
  useEffect(() => {
    if (!pkRevealed) return;
    const t = window.setTimeout(() => setPkRevealed(false), 15_000);
    return () => window.clearTimeout(t);
  }, [pkRevealed]);

  // Reset sensitive states whenever drawer closes
  useEffect(() => {
    if (!walletDrawerOpen) {
      setPkRevealed(false);
      setConfirmBurn(false);
      setShowPassForm(false);
      setNewPassphrase('');
    }
  }, [walletDrawerOpen]);

  useEffect(() => {
    if (allStepsDone && !userToggledChecklist) {
      setChecklistExpanded(false);
    }
  }, [allStepsDone, userToggledChecklist]);

  useEffect(() => {
    if (!walletConnected) {
      setUserToggledChecklist(false);
      setChecklistExpanded(true);
    }
  }, [walletConnected]);

  useEffect(() => {
    if (!walletDrawerOpen) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [walletDrawerOpen]);

  useEffect(() => {
    if (!walletDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeWalletDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [walletDrawerOpen, closeWalletDrawer]);

  useEffect(() => {
    if (!statusFeedback) return;
    const timer = window.setTimeout(() => setStatusFeedback(null), 4200);
    return () => window.clearTimeout(timer);
  }, [statusFeedback]);

  useEffect(() => {
    if (!unshieldSuccess) return;
    const timer = window.setTimeout(() => setUnshieldSuccess(null), 4200);
    return () => window.clearTimeout(timer);
  }, [unshieldSuccess]);

  if (!walletDrawerOpen) return null;

  const copyValue = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value).catch(() => { });
    setCopiedKey(key);
    if (key === 'inbuilt-pk') {
      markInbuiltBackedUp();
    }
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const handleSponsorGas = async (target: 'owner' | 'session' = 'owner') => {
    const res = await requestGasTopUp(target);
    if (res.ok) setStatusFeedback(res.message);
  };

  const handleMintAndShield = async (amount: number) => {
    if (isSepoliaView && wrongNetwork) return;
    const ok = await depositFaucet(amount);
    if (ok) {
      setStatusFeedback(
        isSepoliaView
          ? `Minted & shielded +${amount.toLocaleString('en-US')} official Zama cUSDT`
          : `Added +${amount.toLocaleString('en-US')} Practice cUSDT`,
      );
    }
  };

  const handleWrapExistingUsdt = async () => {
    if (unshieldedUsdt <= 0) return;
    const amt = unshieldedUsdt;
    const ok = await wrapPublicUsdt(amt);
    if (ok) {
      setStatusFeedback(`Wrapped ${formatCUSDT(amt)} public USDT into encrypted cUSDT`);
    }
  };

  const handleApproveOperator = async () => {
    const ok = await approveOperator();
    if (ok) setStatusFeedback('CasinoVault authorized via ERC-7984 setOperator (30 days)');
  };

  const handleActivateSession = async () => {
    const ok = await activateSession();
    if (ok) setStatusFeedback('Zero-popup Session Key authorized with sponsored gas');
  };

  const handleTopUpSessionGas = async () => {
    const ok = await topUpSessionGas(0.01);
    if (ok) setStatusFeedback('Session Key gas tank refilled on Sepolia');
  };

  const handleRevokeAndSweep = async () => {
    if (wrongNetwork) return;
    const swept = await revokeAndSweepSession();
    if (swept > 0 && walletAddress) {
      setStatusFeedback(
        `Session revoked · swept ${swept.toFixed(4)} ETH back to ${truncateHex(walletAddress, 6, 4)}`,
      );
    } else if (!lastWalletError) {
      setStatusFeedback('Session key revoked on CasinoVault');
    }
  };

  const handleSavePassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await updateInbuiltPassphrase(newPassphrase);
    if (ok) {
      setStatusFeedback(
        newPassphrase.trim()
          ? 'Local wallet encrypted with AES-256-GCM passphrase'
          : 'Passphrase lock removed (instant unlock active)',
      );
      setNewPassphrase('');
      setShowPassForm(false);
    }
  };

  const handleUnshieldSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnshieldError(null);
    setUnshieldSuccess(null);

    if (isSepoliaView && wrongNetwork) {
      setUnshieldError('Switch to Ethereum Sepolia before unshielding cUSDT.');
      return;
    }

    const parsed = Number.parseFloat(unshieldInput);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setUnshieldError('Enter a valid amount greater than 0.');
      return;
    }
    if ((!isSepoliaView || balanceDecrypted) && parsed > balance) {
      setUnshieldError(`Amount exceeds shielded balance (${formatCUSDT(balance)} cUSDT).`);
      return;
    }

    const ok = await unshieldFunds(parsed);
    if (ok) {
      setUnshieldSuccess(
        isSepoliaView
          ? `Unshield tx for ${parsed.toFixed(2)} cUSDT confirmed on Sepolia`
          : `Unshielded ${parsed.toFixed(2)} cUSDT (Practice)`,
      );
      setUnshieldInput('');
    }
  };

  const signingOptions: readonly {
    id: WalletMode;
    title: string;
    badge: string;
    description: string;
  }[] = [
      {
        id: 'session',
        title: 'Zero-Popup Session Key',
        badge: 'Recommended',
        description:
          'Authorize one ephemeral signer for 6h (gas sponsored) so every spin, deal, or tile pick executes without popups.',
      },
      {
        id: 'direct',
        title: 'Direct Wallet (EOA)',
        badge: 'Per-round',
        description:
          'Confirm every encrypted wager directly in your connected browser or hardware wallet.',
      },
    ];

  const shortSessionAddr = sessionAddress ? truncateHex(sessionAddress, 6, 4) : 'Not authorized';
  const estimatedBetsLeft = Math.floor(sessionEthBalance / GAS_PER_BET_ETH);
  const gasTankPct = Math.max(0, Math.min(100, (sessionEthBalance / GAS_TANK_TARGET_ETH) * 100));
  const isSessionGasLow = sessionActive && sessionEthBalance < 0.0025;

  const activeSessionTitle = !walletConnected
    ? 'Practice Bankroll Active'
    : networkMode === 'practice'
      ? 'Practice Mode (Wallet Linked)'
      : wrongNetwork
        ? 'Wrong Network Connected'
        : isInbuilt
          ? 'Inbuilt Wallet · Gas-Free'
          : isSessionLive
            ? 'Session Key Active'
            : 'Direct Wallet (EOA)';

  const activeSessionDetail = !walletConnected
    ? 'Local simulated cUSDT · Connect for live Sepolia'
    : networkMode === 'practice'
      ? `${truncateHex(walletAddress ?? '', 6, 4)} linked · Toggle to Sepolia anytime`
      : wrongNetwork
        ? `Chain ${activeChainId} detected · Switch to Sepolia (${SEPOLIA_CONTRACTS.chainId})`
        : isInbuilt
          ? `${inbuiltBackedUp ? 'Key backed up' : 'Backup key recommended'} · 0 popups · Sponsored gas`
          : isSessionLive
            ? `${shortSessionAddr} · ${formatCountdown(sessionExpiresAt, nowMs)}`
            : `${truncateHex(walletAddress ?? '', 6, 4)} · Prompt on every wager`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Confidential Vault and Wallet Drawer"
      className="fixed inset-0 z-50 flex justify-end bg-black/68 backdrop-blur-sm animate-backdrop-in"
      onClick={closeWalletDrawer}
    >
      <div
        className="flex h-[100dvh] w-full sm:max-w-[452px] flex-col bg-[#11151D] sm:border-l border-white/[0.1] shadow-[-24px_0_64px_rgba(0,0,0,0.68)] animate-drawer-in overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Pinned Drawer Header */}
        <div className="relative flex shrink-0 items-start justify-between gap-3 border-b border-white/[0.08] bg-gradient-to-b from-[#171C27] to-[#12161E] px-4 sm:px-5 py-4">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-8 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-[#E6B23C]/50 to-transparent"
          />

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="font-display text-[17px] font-bold tracking-tight text-[#F4F5F7]">
                Confidential Vault
              </h2>
              {walletConnected ? (
                <span
                  className={[
                    'inline-flex items-center gap-1.5 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em]',
                    wrongNetwork
                      ? 'border-[#F59E0B]/45 bg-[#2A1F0D] text-[#FCD34D]'
                      : networkMode === 'sepolia'
                        ? 'border-[#34D399]/30 bg-[#0F231C] text-[#8EE0C0]'
                        : 'border-white/[0.12] bg-[#1B212E] text-[#B8C0D0]',
                  ].join(' ')}
                >
                  <span
                    aria-hidden="true"
                    className={[
                      'h-1.5 w-1.5 rounded-full',
                      wrongNetwork
                        ? 'bg-[#F59E0B]'
                        : networkMode === 'sepolia'
                          ? 'bg-[#34D399]'
                          : 'bg-[#8E95A5]',
                    ].join(' ')}
                  />
                  <span>
                    {wrongNetwork
                      ? `Chain ${activeChainId}`
                      : networkMode === 'sepolia'
                        ? 'Sepolia Live'
                        : 'Practice'}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center rounded-md border border-white/[0.1] bg-[#1A202C] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[#9BA3B4]">
                  Practice
                </span>
              )}
            </div>

            {walletConnected && walletAddress ? (
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] font-mono text-[#9BA3B4]">
                <span className="font-semibold text-[#D6DBE5]">
                  {truncateHex(walletAddress, 6, 4)}
                </span>
                <button
                  type="button"
                  onClick={() => copyValue('wallet', walletAddress)}
                  aria-label="Copy connected wallet address"
                  title="Copy address"
                  className="text-[#8E95A5] hover:text-[#F4F5F7] transition-colors cursor-pointer"
                >
                  {copiedKey === 'wallet' ? (
                    <Check strokeWidth={2.2} className="h-3 w-3 text-[#34D399]" />
                  ) : (
                    <Copy strokeWidth={1.75} className="h-3 w-3" />
                  )}
                </button>
                <a
                  href={`${SEPOLIA_CONTRACTS.etherscanBaseUrl}/address/${walletAddress}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="View wallet on Sepolia Etherscan"
                  title="View on Etherscan"
                  className="text-[#8E95A5] hover:text-[#E6B23C] transition-colors"
                >
                  <ExternalLink strokeWidth={1.75} className="h-3 w-3" />
                </a>
                <span aria-hidden="true" className="text-white/20">
                  ·
                </span>
                <span className="font-mono-num text-[#DFC075]" title="Sepolia ETH gas balance">
                  {ethBalance.toFixed(4)} ETH
                </span>
                {connectedWallet?.name && (
                  <span className="inline-flex items-center rounded bg-white/[0.06] px-1.5 py-0.5 text-[10.5px] font-sans font-semibold text-[#A2AAB9] whitespace-nowrap">
                    {connectedWallet.name}
                  </span>
                )}
              </div>
            ) : (
              <p className="mt-1 text-[12.5px] font-medium text-[#8E95A5]">
                Local simulated bankroll · No wallet linked yet
              </p>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {walletConnected && (
              <button
                type="button"
                onClick={isInbuilt && inbuiltEncrypted ? lockInbuiltWallet : disconnectWallet}
                aria-label={isInbuilt && inbuiltEncrypted ? 'Lock wallet' : 'Disconnect wallet'}
                title={isInbuilt && inbuiltEncrypted ? 'Lock wallet' : 'Disconnect wallet'}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/[0.1] bg-[#171C26] hover:bg-[#2A171C] hover:border-[#F2485B]/35 px-2 text-[11.5px] font-semibold text-[#B8C0D0] hover:text-[#FDA4AF] transition-colors cursor-pointer"
              >
                {isInbuilt && inbuiltEncrypted ? (
                  <Lock strokeWidth={1.85} className="h-3.5 w-3.5" />
                ) : (
                  <LogOut strokeWidth={1.85} className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">
                  {isInbuilt && inbuiltEncrypted ? 'Lock' : 'Disconnect'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={closeWalletDrawer}
              aria-label="Close vault drawer"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#8E95A5] hover:bg-[#1F2533] hover:text-[#F4F5F7] transition-colors cursor-pointer"
            >
              <X strokeWidth={1.85} className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Pinned Wrong Network Banner */}
        {walletConnected && wrongNetwork && (
          <div
            role="alert"
            className="shrink-0 border-b border-[#F59E0B]/35 bg-gradient-to-r from-[#291F0C] via-[#21190B] to-[#1A140A] px-4 sm:px-5 py-3"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle strokeWidth={2} className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
                <div className="min-w-0">
                  <div className="text-[13px] font-bold text-[#FEF3C7]">
                    Switch to Ethereum Sepolia
                  </div>
                  <p className="text-[12px] text-[#E5C989] leading-snug">
                    Connected to chain {activeChainId}. Zama FHEVM contracts live on Sepolia (
                    {SEPOLIA_CONTRACTS.chainId}).
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={switchingNetwork}
                onClick={() => void switchToSepolia()}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#E6B23C] hover:bg-[#F0C156] px-3 text-[12px] font-bold text-[#0E1117] cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                {switchingNetwork && <Loader2 strokeWidth={2.2} className="h-3.5 w-3.5 animate-spin" />}
                <span>{switchingNetwork ? 'Switching...' : 'Switch'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Pinned Live On-Chain Busy Strip */}
        {(liveBusyLabel || sponsoringGas) && (
          <div
            role="status"
            aria-live="polite"
            className="shrink-0 flex items-center gap-2 border-b border-[#E6B23C]/28 bg-[#1E1A11] px-4 sm:px-5 py-2 text-[12px] font-mono text-[#F5D076]"
          >
            <Loader2 strokeWidth={2.2} className="h-3.5 w-3.5 shrink-0 animate-spin text-[#E6B23C]" />
            <span className="truncate">{liveBusyLabel || 'Sponsoring free Sepolia gas...'}</span>
          </div>
        )}

        {/* Pinned Error Strip */}
        {lastWalletError && (
          <div
            role="alert"
            className="shrink-0 flex items-start justify-between gap-2 border-b border-[#F2485B]/35 bg-[#2A141A] px-4 sm:px-5 py-2 text-[12px] text-[#FBD5DA]"
          >
            <span className="flex items-start gap-2 min-w-0">
              <AlertCircle strokeWidth={2} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#F2485B]" />
              <span className="leading-snug">{lastWalletError}</span>
            </span>
            <button
              type="button"
              onClick={clearWalletError}
              aria-label="Dismiss error"
              className="shrink-0 text-[#FDA4AF] hover:text-white cursor-pointer"
            >
              <X strokeWidth={2} className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Pinned Success Toast */}
        {statusFeedback && (
          <div
            role="status"
            aria-live="polite"
            className="shrink-0 flex items-center justify-between gap-2 border-b border-[#34D399]/30 bg-[#10231C] px-4 sm:px-5 py-2 text-[12.5px] font-medium text-[#D1FAE5]"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Check strokeWidth={2.2} className="h-3.5 w-3.5 shrink-0 text-[#34D399]" />
              <span className="leading-snug truncate">{statusFeedback}</span>
            </span>
            <button
              type="button"
              onClick={() => setStatusFeedback(null)}
              aria-label="Dismiss notification"
              className="shrink-0 text-[#8EE0C0] hover:text-white cursor-pointer"
            >
              <X strokeWidth={2} className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {/* Balances & Active Mode */}
          <div className="space-y-3 border-b border-white/[0.08] bg-[#0D1016] px-4 sm:px-5 py-4">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10.5px] font-bold uppercase tracking-[0.13em] text-[#8E95A5]">
                Active Balance
              </span>
              <div
                role="group"
                aria-label="Drawer network mode"
                className="inline-flex items-center rounded-lg border border-white/[0.08] bg-[#141923] p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setNetworkMode('sepolia')}
                  className={[
                    'rounded-md px-2.5 py-1 text-[11.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap',
                    networkMode === 'sepolia' && walletConnected
                      ? 'bg-[#252C3B] text-[#F4F5F7]'
                      : 'text-[#8E95A5] hover:text-[#F4F5F7]',
                  ].join(' ')}
                >
                  Sepolia
                </button>
                <button
                  type="button"
                  onClick={() => setNetworkMode('practice')}
                  className={[
                    'rounded-md px-2.5 py-1 text-[11.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap',
                    networkMode === 'practice' || !walletConnected
                      ? 'bg-[#252C3B] text-[#F4F5F7]'
                      : 'text-[#8E95A5] hover:text-[#F4F5F7]',
                  ].join(' ')}
                >
                  Practice
                </button>
              </div>
            </div>

            {/* Balance Tiles */}
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
              <div
                className={[
                  'relative min-w-0 overflow-hidden rounded-xl border p-3.5',
                  'bg-gradient-to-b from-[#1E2432] via-[#151A25] to-[#11151E]',
                  isSepoliaView ? 'border-[#E6B23C]/30' : 'border-white/[0.1]',
                  'shadow-[inset_0_1px_0_rgba(255,255,255,0.1),inset_0_-1px_0_rgba(0,0,0,0.6),0_8px_20px_rgba(0,0,0,0.34)]',
                ].join(' ')}
              >
                <span
                  aria-hidden="true"
                  className={[
                    'pointer-events-none absolute inset-x-4 top-0 h-[1.5px] bg-gradient-to-r',
                    isSepoliaView
                      ? 'from-transparent via-[#E6B23C]/65 to-transparent'
                      : 'from-transparent via-white/25 to-transparent',
                  ].join(' ')}
                />
                <div className="flex h-5 items-center justify-between gap-1">
                  <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#B8C0D0] whitespace-nowrap">
                    {isSepoliaView ? 'cUSDT' : 'Practice cUSDT'}
                  </span>
                  {isSepoliaView && balanceDecrypted ? (
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void resyncEncryptedBalance()}
                        disabled={balanceDecrypting}
                        title="Re-sync on-chain balance"
                        aria-label="Re-sync decrypted balance"
                        className="flex h-5 w-5 items-center justify-center rounded text-[#8E95A5] hover:bg-white/[0.06] hover:text-[#F4F5F7] cursor-pointer"
                      >
                        <RefreshCw
                          strokeWidth={1.9}
                          className={['h-3 w-3', balanceDecrypting ? 'animate-spin text-[#E6B23C]' : ''].join(' ')}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={toggleBalanceHidden}
                        aria-label={balanceHidden ? 'Show balance' : 'Hide balance'}
                        className="flex h-5 w-5 items-center justify-center rounded text-[#8E95A5] hover:bg-white/[0.06] hover:text-[#F4F5F7] cursor-pointer"
                      >
                        {balanceHidden ? <EyeOff strokeWidth={1.9} className="h-3 w-3" /> : <Eye strokeWidth={1.9} className="h-3 w-3" />}
                      </button>
                      <button
                        type="button"
                        onClick={sealEncryptedBalance}
                        title="Re-seal balance"
                        aria-label="Re-seal encrypted balance"
                        className="flex h-5 w-5 items-center justify-center rounded text-[#8E95A5] hover:bg-white/[0.06] hover:text-[#E6B23C] cursor-pointer"
                      >
                        <Lock strokeWidth={1.9} className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  ) : !isSepoliaView ? (
                    <button
                      type="button"
                      onClick={toggleBalanceHidden}
                      aria-label={balanceHidden ? 'Show balance' : 'Hide balance'}
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[#8E95A5] hover:bg-white/[0.06] hover:text-[#F4F5F7] cursor-pointer"
                    >
                      {balanceHidden ? <EyeOff strokeWidth={1.9} className="h-3 w-3" /> : <Eye strokeWidth={1.9} className="h-3 w-3" />}
                    </button>
                  ) : (
                    <span className="font-mono text-[9.5px] font-semibold uppercase tracking-wider text-[#DFC075]">
                      Shielded
                    </span>
                  )}
                </div>

                {isSepoliaView && !balanceDecrypted ? (
                  <div className="mt-2 space-y-1.5">
                    <button
                      type="button"
                      disabled={balanceDecrypting}
                      onClick={() => void revealEncryptedBalance()}
                      className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-[#E6B23C]/40 bg-[#E6B23C]/12 hover:bg-[#E6B23C]/22 px-2 text-[12px] font-bold text-[#F6CE6D] cursor-pointer disabled:opacity-60"
                    >
                      {balanceDecrypting ? (
                        <>
                          <Loader2 strokeWidth={2.2} className="h-3.5 w-3.5 animate-spin" />
                          <span>Decrypting...</span>
                        </>
                      ) : (
                        <>
                          <Unlock strokeWidth={2} className="h-3.5 w-3.5" />
                          <span>Reveal (EIP-712)</span>
                        </>
                      )}
                    </button>
                    <div className="font-mono text-[10px] text-[#8E95A5] truncate">
                      euint64 handle sealed
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="mt-1.5 font-mono-num text-[18px] sm:text-[20px] font-bold tracking-tight text-[#F4F5F7] truncate">
                      {balanceHidden ? '••••••' : formatCUSDT(balance)}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] sm:text-[10.5px] text-[#8E95A5] truncate">
                      {isSepoliaView
                        ? formatSyncAge(balanceLastSyncedAt, nowMs)
                        : 'Simulated local bankroll'}
                    </div>
                  </>
                )}
              </div>

              <div className="relative min-w-0 overflow-hidden rounded-xl border border-white/[0.1] p-3.5 bg-gradient-to-b from-[#1A202C] via-[#141923] to-[#10141C] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),inset_0_-1px_0_rgba(0,0,0,0.6),0_8px_20px_rgba(0,0,0,0.34)]">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-4 top-0 h-[1px] bg-gradient-to-r from-transparent via-white/20 to-transparent"
                />
                <div className="flex h-5 items-center justify-between gap-1">
                  <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#9BA3B4] truncate">
                    {isSepoliaView ? 'Public USDT' : 'Sepolia Wallet'}
                  </span>
                  {isSepoliaView && sponsorStatus?.enabled && (
                    <span className="font-mono text-[9px] font-bold uppercase text-[#8EE0C0] shrink-0">
                      Free Gas
                    </span>
                  )}
                </div>
                {isSepoliaView ? (
                  <>
                    <div className="mt-1.5 font-mono-num text-[18px] sm:text-[20px] font-bold tracking-tight text-[#F4F5F7] truncate">
                      {formatCUSDT(unshieldedUsdt)}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] sm:text-[10.5px] text-[#8E95A5] truncate">
                      Gas · {ethBalance.toFixed(4)} ETH
                    </div>
                  </>
                ) : (
                  <>
                    <div className="mt-1.5 font-display text-[15px] sm:text-[16px] font-bold tracking-tight text-[#D6DBE5] truncate">
                      {walletConnected ? truncateHex(walletAddress ?? '', 6, 4) : 'Not Linked'}
                    </div>
                    <div className="mt-1 font-mono text-[10px] sm:text-[10.5px] text-[#8E95A5] truncate">
                      {walletConnected ? `${formatCUSDT(sepoliaBalance)} cUSDT` : 'Gas-free ready'}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Disconnected CTA OR Active Signer Strip */}
            {!walletConnected ? (
              <div className="relative overflow-hidden rounded-xl border border-[#E6B23C]/28 p-3.5 bg-gradient-to-b from-[#1F2430] via-[#171B24] to-[#12161F] shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-6 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-[#E6B23C]/55 to-transparent"
                />
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-bold text-[#F4F5F7]">
                      Play Live on Sepolia (Gas Free)
                    </div>
                    <p className="mt-0.5 text-[12px] text-[#9BA3B4] leading-snug">
                      Create an instant wallet with sponsored gas or link MetaMask.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openConnectModal()}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-gradient-to-b from-[#F0C156] to-[#DDA42C] hover:from-[#F6CC6B] hover:to-[#E5AE37] px-3 text-[12.5px] font-bold text-[#0E1117] cursor-pointer whitespace-nowrap active:scale-[0.98]"
                  >
                    <Wallet strokeWidth={2.1} className="h-3.5 w-3.5" />
                    <span>Connect</span>
                  </button>
                </div>
              </div>
            ) : (
              <div
                className={[
                  'relative overflow-hidden rounded-xl border px-3.5 py-2.5 bg-gradient-to-b from-[#1B212E] to-[#141923]',
                  wrongNetwork
                    ? 'border-[#F59E0B]/40'
                    : (isInbuilt || isSessionLive) && isSepoliaView
                      ? 'border-[#E6B23C]/32'
                      : 'border-white/[0.09]',
                ].join(' ')}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={[
                        'h-[6px] w-[6px] shrink-0 rounded-full',
                        wrongNetwork
                          ? 'bg-[#F59E0B]'
                          : isInbuilt && isSepoliaView
                            ? 'bg-[#34D399]'
                            : isSessionLive && isSepoliaView
                              ? 'bg-[#E6B23C]'
                              : 'bg-[#8E95A5]',
                      ].join(' ')}
                    />
                    <span className="truncate text-[13px] font-bold text-[#F4F5F7]">
                      {activeSessionTitle}
                    </span>
                  </div>
                  {wrongNetwork ? (
                    <span className="shrink-0 font-mono text-[10.5px] font-bold uppercase text-[#FCD34D]">
                      Paused
                    </span>
                  ) : walletDrawerTab !== 'wallet' ? (
                    <button
                      type="button"
                      onClick={() => setWalletDrawerTab('wallet')}
                      className="shrink-0 font-mono text-[11px] font-bold uppercase tracking-[0.08em] text-[#E6B23C] hover:text-[#F0C156] cursor-pointer"
                    >
                      {isInbuilt && !inbuiltBackedUp ? 'Backup Key' : 'Manage'}
                    </button>
                  ) : (
                    <span className="shrink-0 font-mono text-[10.5px] font-bold uppercase tracking-[0.12em] text-[#E6B23C]">
                      ACTIVE
                    </span>
                  )}
                </div>
                <div className="mt-1 truncate pl-[14px] font-mono text-[11.5px] text-[#9BA3B4]">
                  {activeSessionDetail}
                </div>
              </div>
            )}
          </div>

          {/* 4-Step Live Sepolia Readiness Checklist */}
          {isSepoliaView && (
            <div className="border-b border-white/[0.08] bg-[#10141C] px-4 sm:px-5 py-3">
              <button
                type="button"
                onClick={() => {
                  setUserToggledChecklist(true);
                  setChecklistExpanded((prev) => !prev);
                }}
                aria-expanded={checklistExpanded}
                className="flex w-full items-center justify-between gap-2 text-left cursor-pointer group"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck
                    strokeWidth={2}
                    className={['h-4 w-4 shrink-0', allStepsDone ? 'text-[#34D399]' : 'text-[#E6B23C]'].join(' ')}
                  />
                  <span className="truncate text-[13px] font-bold text-[#F4F5F7]">
                    {allStepsDone ? 'Ready on Sepolia' : 'Sepolia Setup Checklist'}
                  </span>
                  <span
                    className={[
                      'rounded px-1.5 py-0.5 font-mono text-[10.5px] font-bold',
                      allStepsDone ? 'bg-[#10261E] text-[#8EE0C0]' : 'bg-[#241E11] text-[#F0C869]',
                    ].join(' ')}
                  >
                    {completedSteps}/4
                  </span>
                </div>
                {checklistExpanded ? (
                  <ChevronUp strokeWidth={2} className="h-4 w-4 text-[#8E95A5]" />
                ) : (
                  <ChevronDown strokeWidth={2} className="h-4 w-4 text-[#8E95A5]" />
                )}
              </button>

              {checklistExpanded && (
                <ol className="mt-3 space-y-2">
                  {/* Step 1: Sponsored Gas */}
                  <li className="flex items-center justify-between gap-2.5 rounded-lg border border-white/[0.07] bg-[#151A24] px-3 py-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={[
                          'flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10.5px] font-bold',
                          step1Done
                            ? 'bg-[#34D399]/18 text-[#34D399] border border-[#34D399]/40'
                            : 'bg-[#F59E0B]/15 text-[#FCD34D] border border-[#F59E0B]/40',
                        ].join(' ')}
                      >
                        {step1Done ? <Check strokeWidth={2.5} className="h-3 w-3" /> : '1'}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[12.5px] font-semibold text-[#F4F5F7]">
                          Sponsored Sepolia Gas
                        </div>
                        <div className="truncate font-mono text-[10.5px] text-[#8E95A5]">
                          {wrongNetwork ? `Chain ${activeChainId}` : `${ethBalance.toFixed(4)} ETH ready`}
                        </div>
                      </div>
                    </div>
                    {wrongNetwork ? (
                      <span className="font-mono text-[10.5px] font-semibold text-[#FCD34D] shrink-0">
                        Switch above
                      </span>
                    ) : !hasEnoughGas ? (
                      <button
                        type="button"
                        disabled={isActionBusy}
                        onClick={() => void handleSponsorGas('owner')}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-[#E6B23C] hover:bg-[#F0C156] disabled:opacity-45 px-2.5 text-[11.5px] font-bold text-[#0E1117] cursor-pointer whitespace-nowrap"
                      >
                        <Fuel strokeWidth={2.1} className="h-3 w-3" />
                        <span>Get Free Gas</span>
                      </button>
                    ) : (
                      <span className="font-mono text-[10.5px] font-semibold text-[#34D399] shrink-0">
                        Funded
                      </span>
                    )}
                  </li>

                  {/* Step 2: Mint & Shield cUSDT */}
                  <li className="flex items-center justify-between gap-2.5 rounded-lg border border-white/[0.07] bg-[#151A24] px-3 py-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={[
                          'flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10.5px] font-bold',
                          step2Done
                            ? 'bg-[#34D399]/18 text-[#34D399] border border-[#34D399]/40'
                            : 'bg-[#1F2533] text-[#D6DBE5] border border-white/[0.15]',
                        ].join(' ')}
                      >
                        {step2Done ? <Check strokeWidth={2.5} className="h-3 w-3" /> : '2'}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[12.5px] font-semibold text-[#F4F5F7]">
                          Mint &amp; Shield cUSDT
                        </div>
                        <div className="truncate font-mono text-[10.5px] text-[#8E95A5]">
                          Official Zama ERC-7984 token
                        </div>
                      </div>
                    </div>
                    {step2Done ? (
                      <span className="font-mono text-[10.5px] font-semibold text-[#34D399] shrink-0">
                        Done
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={wrongNetwork || isActionBusy}
                        onClick={() => void handleMintAndShield(1000)}
                        className="h-7 shrink-0 rounded-md bg-[#E6B23C] hover:bg-[#F0C156] disabled:opacity-40 px-2.5 text-[11.5px] font-bold text-[#0E1117] cursor-pointer whitespace-nowrap"
                      >
                        +1,000 cUSDT
                      </button>
                    )}
                  </li>

                  {/* Step 3: Approve CasinoVault */}
                  <li className="flex items-center justify-between gap-2.5 rounded-lg border border-white/[0.07] bg-[#151A24] px-3 py-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={[
                          'flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10.5px] font-bold',
                          step3Done
                            ? 'bg-[#34D399]/18 text-[#34D399] border border-[#34D399]/40'
                            : 'bg-[#1F2533] text-[#D6DBE5] border border-white/[0.15]',
                        ].join(' ')}
                      >
                        {step3Done ? <Check strokeWidth={2.5} className="h-3 w-3" /> : '3'}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[12.5px] font-semibold text-[#F4F5F7]">
                          Authorize CasinoVault
                        </div>
                        <div className="truncate font-mono text-[10.5px] text-[#8E95A5]">
                          One-time cUSDT.setOperator
                        </div>
                      </div>
                    </div>
                    {step3Done ? (
                      <span className="font-mono text-[10.5px] font-semibold text-[#34D399] shrink-0">
                        Approved
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={wrongNetwork || isActionBusy}
                        onClick={() => void handleApproveOperator()}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[#E6B23C]/45 bg-[#E6B23C]/14 hover:bg-[#E6B23C]/24 disabled:opacity-40 px-2.5 text-[11.5px] font-bold text-[#F6CE6D] cursor-pointer whitespace-nowrap"
                      >
                        {operatorApproving && <Loader2 className="h-3 w-3 animate-spin" />}
                        <span>{operatorApproving ? 'Signing...' : 'Approve'}</span>
                      </button>
                    )}
                  </li>

                  {/* Step 4: Backup Key (Inbuilt) OR Session Key (External) */}
                  <li className="flex items-center justify-between gap-2.5 rounded-lg border border-white/[0.07] bg-[#151A24] px-3 py-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={[
                          'flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10.5px] font-bold',
                          step4Done
                            ? 'bg-[#34D399]/18 text-[#34D399] border border-[#34D399]/40'
                            : 'bg-[#1F2533] text-[#9BA3B4] border border-white/[0.12]',
                        ].join(' ')}
                      >
                        {step4Done ? <Check strokeWidth={2.5} className="h-3 w-3" /> : '4'}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[12.5px] font-semibold text-[#F4F5F7]">
                          {isInbuilt ? 'Back Up Private Key' : '0-Popup Session Key'}
                        </div>
                        <div className="truncate font-mono text-[10.5px] text-[#8E95A5]">
                          {isInbuilt
                            ? 'Export key for self-custody recovery'
                            : 'Optional · 6h key with free gas'}
                        </div>
                      </div>
                    </div>
                    {step4Done ? (
                      <span className="font-mono text-[10.5px] font-semibold text-[#34D399] shrink-0">
                        {isInbuilt ? 'Saved' : 'Active'}
                      </span>
                    ) : isInbuilt ? (
                      <button
                        type="button"
                        onClick={() => setWalletDrawerTab('wallet')}
                        className="h-7 shrink-0 rounded-md border border-white/[0.14] bg-[#1F2533] hover:bg-[#272F40] px-2.5 text-[11.5px] font-semibold text-[#F4F5F7] cursor-pointer whitespace-nowrap"
                      >
                        Export
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={wrongNetwork || isActionBusy}
                        onClick={() => void handleActivateSession()}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-white/[0.14] bg-[#1F2533] hover:bg-[#272F40] disabled:opacity-40 px-2.5 text-[11.5px] font-semibold text-[#F4F5F7] cursor-pointer whitespace-nowrap"
                      >
                        {sessionAuthorizing && <Loader2 className="h-3 w-3 animate-spin text-[#E6B23C]" />}
                        <span>{sessionAuthorizing ? 'Enabling...' : 'Enable'}</span>
                      </button>
                    )}
                  </li>
                </ol>
              )}
            </div>
          )}

          {/* Tab Bar */}
          <div className="sticky top-0 z-10 border-b border-white/[0.08] bg-[#11151D]/96 backdrop-blur-sm px-4 sm:px-5 py-3">
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#0B0E14] border border-white/[0.08] p-1">
              {tabs.map((tab) => {
                const active = walletDrawerTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setWalletDrawerTab(tab.id)}
                    className={[
                      'min-w-0 rounded-md px-1.5 sm:px-2 py-1.5 text-[12.5px] sm:text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap truncate',
                      active
                        ? 'bg-[#1F2533] text-[#F4F5F7] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'text-[#8E95A5] hover:text-[#F4F5F7]',
                    ].join(' ')}
                  >
                    <span className="sm:hidden">{tab.shortLabel}</span>
                    <span className="hidden sm:inline">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tab Content */}
          <div className="px-4 sm:px-5 py-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] space-y-4">
            {walletDrawerTab === 'deposit' && (
              <>
                {/* Mint & Shield Card */}
                <div className="rounded-xl border border-white/[0.09] bg-gradient-to-b from-[#191F2C] to-[#141923] p-4 space-y-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]">
                  <div>
                    <h3 className="font-display text-[15px] font-bold text-[#F4F5F7]">
                      {isSepoliaView ? 'Live Sepolia cUSDT Faucet' : 'Practice Bankroll Faucet'}
                    </h3>
                    <p className="mt-1 text-[13px] leading-relaxed text-[#9BA3B4]">
                      {isSepoliaView
                        ? 'Calls USDTMock.mint() and wraps into Official Zama Sepolia ERC-7984 cUSDT on-chain.'
                        : 'Top up your local simulated cUSDT balance to test all 14 encrypted 3D tables.'}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={(isSepoliaView && wrongNetwork) || isActionBusy}
                    onClick={() => void handleMintAndShield(1000)}
                    className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-[#F0C156] to-[#DDA42C] hover:from-[#F6CC6B] hover:to-[#E5AE37] disabled:opacity-45 px-4 text-[14px] font-bold text-[#0E1117] transition-all cursor-pointer whitespace-nowrap active:scale-[0.985]"
                  >
                    {isActionBusy && isSepoliaView ? (
                      <Loader2 strokeWidth={2.2} className="h-4 w-4 animate-spin" />
                    ) : (
                      <Plus strokeWidth={2.3} className="h-4 w-4" />
                    )}
                    <span>
                      {isSepoliaView
                        ? 'Mint & Shield +1,000 cUSDT'
                        : 'Add +1,000 Practice cUSDT'}
                    </span>
                  </button>

                  <div className="grid grid-cols-3 gap-2">
                    {[250, 500, 5000].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        disabled={(isSepoliaView && wrongNetwork) || isActionBusy}
                        onClick={() => void handleMintAndShield(amt)}
                        className="h-9 rounded-lg bg-[#1F2533] hover:bg-[#272F40] disabled:opacity-45 border border-white/[0.08] font-mono-num text-[13px] font-semibold text-[#D6DBE5] hover:text-[#F4F5F7] cursor-pointer active:scale-[0.98]"
                      >
                        +{amt.toLocaleString('en-US')}
                      </button>
                    ))}
                  </div>

                  {isSepoliaView && unshieldedUsdt > 0 && (
                    <button
                      type="button"
                      disabled={wrongNetwork || isActionBusy}
                      onClick={() => void handleWrapExistingUsdt()}
                      className="flex h-9 w-full items-center justify-between rounded-lg border border-white/[0.1] bg-[#12161E] hover:bg-[#1B212E] disabled:opacity-45 px-3 text-[12.5px] font-semibold text-[#D6DBE5] cursor-pointer"
                    >
                      <span>Wrap existing public USDT</span>
                      <span className="font-mono-num text-[#E6B23C]">
                        {formatCUSDT(unshieldedUsdt)} USDT
                      </span>
                    </button>
                  )}

                  {!isSepoliaView && practiceBalance !== 1000 && (
                    <button
                      type="button"
                      onClick={() => {
                        resetPracticeBalance();
                        setStatusFeedback('Practice bankroll reset to 1,000.00 cUSDT');
                      }}
                      className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#8E95A5] hover:text-[#F4F5F7] cursor-pointer"
                    >
                      <RotateCcw strokeWidth={1.85} className="h-3.5 w-3.5" />
                      <span>Reset practice bankroll to 1,000.00</span>
                    </button>
                  )}
                </div>

                {/* Gas Sponsor Refill Card (Live Sepolia) */}
                {isSepoliaView && (
                  <div className="rounded-xl border border-[#34D399]/22 bg-[#121C19] p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[13px] font-bold text-[#F4F5F7]">
                        <Fuel strokeWidth={1.9} className="h-4 w-4 text-[#34D399]" />
                        <span>Sponsored Gas Tank</span>
                      </span>
                      <span className="font-mono-num text-[12px] font-bold text-[#8EE0C0]">
                        {ethBalance.toFixed(4)} ETH
                      </span>
                    </div>
                    <p className="text-[12px] text-[#9BA3B4] leading-snug">
                      Every transaction is gas-sponsored. Inbuilt wallets auto-refill when ETH drops
                      below 0.004 ETH.
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={wrongNetwork || isActionBusy}
                        onClick={() => void handleSponsorGas('owner')}
                        className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#34D399]/35 bg-[#34D399]/12 hover:bg-[#34D399]/20 disabled:opacity-45 text-[12px] font-bold text-[#8EE0C0] cursor-pointer"
                      >
                        {sponsoringGas && <Loader2 className="h-3 w-3 animate-spin" />}
                        <span>
                          {sponsoringGas
                            ? 'Sponsoring...'
                            : `Request +${sponsorStatus?.dripEth ?? '0.015'} ETH`}
                        </span>
                      </button>
                      <a
                        href={SEPOLIA_FAUCET_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-white/[0.1] bg-[#161E1C] hover:bg-[#1E2926] px-2.5 text-[11.5px] font-semibold text-[#B8C0D0]"
                      >
                        <span>Faucet</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>
                )}

                {/* Zama Portal External Link */}
                <a
                  href={SEPOLIA_CONTRACTS.zamaPortalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="group flex items-center justify-between gap-3 rounded-xl bg-[#161B25] hover:bg-[#1C222F] border border-white/[0.08] hover:border-white/[0.16] p-3.5 transition-colors"
                >
                  <div>
                    <div className="text-[13.5px] font-bold text-[#F4F5F7]">
                      Zama Confidential Portfolio Portal
                    </div>
                    <p className="mt-0.5 text-[12.5px] text-[#8E95A5]">
                      Inspect live ERC-7984 cUSDT holdings and finalize public USDT unwraps.
                    </p>
                  </div>
                  <ExternalLink
                    strokeWidth={1.85}
                    className="h-4 w-4 shrink-0 text-[#7D8596] group-hover:text-[#E6B23C] transition-colors"
                  />
                </a>

                {/* Verified Sepolia Contract Addresses */}
                <div className="space-y-2">
                  <h4 className="font-mono text-[11px] font-bold uppercase tracking-[0.1em] text-[#8E95A5]">
                    Sepolia Settlement Contracts
                  </h4>
                  <div className="rounded-xl bg-[#151A24] border border-white/[0.08] divide-y divide-white/[0.07]">
                    {[
                      { key: 'vault', label: 'CasinoVault', addr: SEPOLIA_CONTRACTS.casinoVault },
                      { key: 'cusdt', label: 'Official cUSDT', addr: SEPOLIA_CONTRACTS.cUSDT },
                      { key: 'usdt', label: 'USDTMock', addr: SEPOLIA_CONTRACTS.usdtMock },
                    ].map((row) => (
                      <div key={row.key} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                        <span className="truncate text-[12.5px] font-semibold text-[#9BA3B4]">
                          {row.label}
                        </span>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="font-mono text-[12px] text-[#D6DBE5]">
                            {truncateHex(row.addr, 6, 4)}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyValue(row.key, row.addr)}
                            aria-label={`Copy ${row.label} address`}
                            className="text-[#8E95A5] hover:text-[#F4F5F7] cursor-pointer"
                          >
                            {copiedKey === row.key ? (
                              <Check strokeWidth={2.2} className="h-3.5 w-3.5 text-[#34D399]" />
                            ) : (
                              <Copy strokeWidth={1.75} className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <a
                            href={`${SEPOLIA_CONTRACTS.etherscanBaseUrl}/address/${row.addr}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`View ${row.label} on Etherscan`}
                            className="text-[#8E95A5] hover:text-[#E6B23C]"
                          >
                            <ExternalLink strokeWidth={1.75} className="h-3 w-3" />
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}

            {walletDrawerTab === 'unshield' && (
              <form onSubmit={(e) => void handleUnshieldSubmit(e)} className="space-y-4">
                <div className="rounded-xl border border-white/[0.09] bg-gradient-to-b from-[#191F2C] to-[#141923] p-4 space-y-4">
                  <div>
                    <h3 className="font-display text-[15px] font-bold text-[#F4F5F7]">
                      Unshield cUSDT to Public USDT
                    </h3>
                    <p className="mt-1 text-[13px] leading-relaxed text-[#9BA3B4]">
                      Encrypts your unwrap amount via ZKPoK and submits an ERC-7984{' '}
                      <code className="font-mono text-[12px] text-[#D6DBE5]">unwrap()</code> request
                      on Sepolia.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label htmlFor="unshield-amount" className="text-[13px] font-semibold text-[#F4F5F7]">
                        Amount to Unshield
                      </label>
                      <span className="font-mono-num text-[12px] text-[#8E95A5]">
                        Available {isSepoliaView && !balanceDecrypted ? 'Sealed' : formatCUSDT(balance)}
                      </span>
                    </div>

                    <div className="relative">
                      <input
                        id="unshield-amount"
                        type="number"
                        step="0.01"
                        min="0"
                        max={balance > 0 ? balance : undefined}
                        value={unshieldInput}
                        onChange={(e) => {
                          setUnshieldInput(e.target.value);
                          setUnshieldError(null);
                        }}
                        placeholder="0.00"
                        className="h-11 w-full rounded-lg bg-[#0D1016] border border-white/[0.1] focus:border-[#E6B23C] px-3.5 pr-16 font-mono-num text-[15px] font-semibold text-[#F4F5F7] placeholder:text-[#7D8596] focus:outline-none"
                      />
                      <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 font-mono text-[12px] font-semibold text-[#8E95A5]">
                        cUSDT
                      </span>
                    </div>

                    <div className="grid grid-cols-4 gap-2">
                      {[
                        { label: '25%', mult: 0.25 },
                        { label: '50%', mult: 0.5 },
                        { label: '75%', mult: 0.75 },
                        { label: 'Max', mult: 1 },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            setUnshieldInput((balance * preset.mult).toFixed(2));
                            setUnshieldError(null);
                          }}
                          className="h-8 rounded-md bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.08] font-mono text-[12px] font-semibold text-[#D6DBE5] cursor-pointer"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    {unshieldError && (
                      <p role="alert" className="text-[12.5px] font-semibold text-[#F2485B]">
                        {unshieldError}
                      </p>
                    )}
                  </div>

                  <div className="rounded-lg bg-[#0F131B] border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between text-[13px]">
                    <span className="flex items-center gap-1.5 text-[#8E95A5]">
                      <ArrowDownUp strokeWidth={1.75} className="h-3.5 w-3.5 text-[#7D8596]" />
                      <span>{isSepoliaView ? 'Release on Sepolia' : 'Simulated release'}</span>
                    </span>
                    <span className="font-mono-num font-bold text-[#F4F5F7]">
                      {Number.isFinite(Number.parseFloat(unshieldInput)) &&
                        Number.parseFloat(unshieldInput) > 0
                        ? `${Number.parseFloat(unshieldInput).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT`
                        : '0.00 USDT'}
                    </span>
                  </div>

                  <button
                    type="submit"
                    disabled={(isSepoliaView && wrongNetwork) || isActionBusy}
                    className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-[#F0C156] to-[#DDA42C] hover:from-[#F6CC6B] hover:to-[#E5AE37] disabled:opacity-45 px-4 text-[14px] font-bold text-[#0E1117] cursor-pointer active:scale-[0.985]"
                  >
                    {isActionBusy && isSepoliaView && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>Unshield to Public USDT</span>
                  </button>

                  {unshieldSuccess && (
                    <div className="flex items-center gap-2 rounded-lg bg-[#10231C] border border-[#34D399]/30 px-3 py-2 text-[12.5px] text-[#D1FAE5]">
                      <Check strokeWidth={2.2} className="h-3.5 w-3.5 shrink-0 text-[#34D399]" />
                      <span>{unshieldSuccess}</span>
                    </div>
                  )}
                </div>
              </form>
            )}

            {walletDrawerTab === 'wallet' && (
              <div className="space-y-4">
                {!walletConnected ? (
                  <div className="relative overflow-hidden rounded-xl border border-[#E6B23C]/26 bg-gradient-to-b from-[#1B212E] to-[#131720] p-5 text-center space-y-3.5">
                    <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-[#E6B23C]/30 bg-[#1F1B12]">
                      <KeyRound strokeWidth={1.85} className="h-5 w-5 text-[#E6B23C]" />
                    </div>
                    <div className="space-y-1">
                      <h4 className="font-display text-[16px] font-bold text-[#F4F5F7]">
                        Inbuilt Wallet &amp; Session Keys
                      </h4>
                      <p className="text-[13px] leading-relaxed text-[#9BA3B4]">
                        Generate an instant gas-free wallet with your own exportable private key, or
                        connect MetaMask with a 0-popup Session Key.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openConnectModal()}
                      className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-[#F0C156] to-[#DDA42C] hover:from-[#F6CC6B] hover:to-[#E5AE37] px-4 text-[14px] font-bold text-[#0E1117] cursor-pointer"
                    >
                      <Wallet strokeWidth={2.1} className="h-4 w-4" />
                      <span>Create or Connect Wallet</span>
                    </button>
                  </div>
                ) : isInbuilt && inbuiltPrivateKey && walletAddress ? (
                  /* INBUILT SELF-CUSTODIAL PRIVATE KEY MANAGEMENT */
                  <>
                    <div className="rounded-xl border border-[#E6B23C]/35 bg-gradient-to-b from-[#202634] to-[#131721] p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-display text-[15px] font-bold text-[#F4F5F7]">
                            Your Private Key
                          </h3>
                          <p className="mt-0.5 text-[12px] text-[#9BA3B4]">
                            Stored locally in your browser. Export to restore on any device or
                            import into MetaMask.
                          </p>
                        </div>
                        <span
                          className={[
                            'shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase',
                            inbuiltBackedUp
                              ? 'bg-[#0F241D] text-[#8EE0C0] border border-[#34D399]/35'
                              : 'bg-[#2A1F0D] text-[#FCD34D] border border-[#F59E0B]/40',
                          ].join(' ')}
                        >
                          {inbuiltBackedUp ? 'Backed Up' : 'Not Saved'}
                        </span>
                      </div>

                      <div className="rounded-lg border border-white/[0.08] bg-[#0A0D13] px-3 py-2.5 font-mono text-[11.5px] text-[#F4F5F7] break-all select-all">
                        {pkRevealed
                          ? inbuiltPrivateKey
                          : '0x••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••'}
                      </div>

                      {pkRevealed && (
                        <p className="font-mono text-[10.5px] text-[#FCD34D]">
                          Auto-hides in 15s · Never share this key with anyone.
                        </p>
                      )}

                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => setPkRevealed((prev) => !prev)}
                          className="inline-flex h-9 items-center justify-center gap-1 rounded-lg border border-white/[0.12] bg-[#1B212E] hover:bg-[#242B3C] text-[12px] font-semibold text-[#F4F5F7] cursor-pointer"
                        >
                          {pkRevealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                          <span>{pkRevealed ? 'Hide' : 'Reveal'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => copyValue('inbuilt-pk', inbuiltPrivateKey)}
                          className="inline-flex h-9 items-center justify-center gap-1 rounded-lg border border-white/[0.12] bg-[#1B212E] hover:bg-[#242B3C] text-[12px] font-semibold text-[#F4F5F7] cursor-pointer"
                        >
                          {copiedKey === 'inbuilt-pk' ? (
                            <Check className="h-3.5 w-3.5 text-[#34D399]" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          <span>{copiedKey === 'inbuilt-pk' ? 'Copied' : 'Copy'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            downloadInbuiltBackup();
                            setStatusFeedback('Wallet backup .json downloaded');
                          }}
                          className="inline-flex h-9 items-center justify-center gap-1 rounded-lg border border-[#E6B23C]/35 bg-[#E6B23C]/14 hover:bg-[#E6B23C]/22 text-[12px] font-bold text-[#F5CC6A] cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>JSON</span>
                        </button>
                      </div>
                    </div>

                    {/* AES-256-GCM Passphrase Lock */}
                    <div className="rounded-xl border border-white/[0.08] bg-[#141923] p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-[13px] font-semibold text-[#F4F5F7]">
                            AES-256-GCM Passphrase Lock
                          </div>
                          <div className="font-mono text-[11px] text-[#8E95A5]">
                            {inbuiltEncrypted
                              ? 'Encrypted in localStorage · Passphrase required on unlock'
                              : 'Instant unlock mode · Optional passphrase available'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowPassForm((prev) => !prev)}
                          className="h-8 shrink-0 rounded-md border border-white/[0.12] bg-[#1F2533] hover:bg-[#272F40] px-2.5 text-[11.5px] font-semibold text-[#F4F5F7] cursor-pointer"
                        >
                          {showPassForm ? 'Cancel' : inbuiltEncrypted ? 'Update' : 'Protect'}
                        </button>
                      </div>

                      {showPassForm && (
                        <form onSubmit={(e) => void handleSavePassphrase(e)} className="flex gap-2">
                          <input
                            type="password"
                            value={newPassphrase}
                            onChange={(e) => setNewPassphrase(e.target.value)}
                            placeholder={
                              inbuiltEncrypted
                                ? 'New passphrase (blank removes lock)'
                                : 'Enter new passphrase'
                            }
                            className="h-9 min-w-0 flex-1 rounded-lg border border-white/[0.12] bg-[#0B0E14] px-3 text-[12.5px] text-[#F4F5F7] placeholder:text-[#7D8596] focus:border-[#E6B23C] focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="h-9 shrink-0 rounded-lg bg-[#E6B23C] hover:bg-[#F0C156] px-3 text-[12px] font-bold text-[#0E1117] cursor-pointer"
                          >
                            Save
                          </button>
                        </form>
                      )}
                    </div>

                    {/* Operator Approval Row */}
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#141923] px-3.5 py-3">
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-[#F4F5F7]">
                          CasinoVault Operator
                        </div>
                        <div className="truncate font-mono text-[11px] text-[#8E95A5]">
                          {operatorApproved
                            ? 'Authorized via cUSDT.setOperator'
                            : 'Required before live wagers'}
                        </div>
                      </div>
                      {operatorApproved ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#34D399]/35 bg-[#0F241D] px-2 py-1 font-mono text-[10.5px] font-bold text-[#8EE0C0] shrink-0">
                          <Check strokeWidth={2.4} className="h-3 w-3" />
                          <span>Approved</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={isActionBusy}
                          onClick={() => void handleApproveOperator()}
                          className="h-8 shrink-0 rounded-md border border-[#E6B23C]/45 bg-[#E6B23C]/14 hover:bg-[#E6B23C]/24 px-2.5 text-[12px] font-bold text-[#F6CE6D] cursor-pointer"
                        >
                          Approve
                        </button>
                      )}
                    </div>

                    {/* Danger Zone: Remove Local Wallet */}
                    <div className="rounded-xl border border-[#F2485B]/22 bg-[#1A1115] p-3.5 space-y-2">
                      {!confirmBurn ? (
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-[12px] text-[#D6B4BA]">
                            Remove wallet from this browser
                          </div>
                          <button
                            type="button"
                            onClick={() => setConfirmBurn(true)}
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#F2485B]/35 px-2.5 text-[11.5px] font-semibold text-[#FDA4AF] hover:bg-[#F2485B]/15 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Remove</span>
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <p className="text-[12px] font-medium text-[#FBD5DA]">
                            Confirm wipe? Make sure you downloaded or copied your private key first.
                          </p>
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmBurn(false)}
                              className="h-8 rounded-md border border-white/[0.12] px-2.5 text-[11.5px] font-semibold text-[#D6DBE5] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={burnInbuiltWallet}
                              className="h-8 rounded-md bg-[#F2485B] hover:bg-[#FF5B6D] px-3 text-[11.5px] font-bold text-white cursor-pointer"
                            >
                              Delete Local Key
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  /* EXTERNAL WALLET: SESSION KEY VS DIRECT EOA */
                  <>
                    <div role="radiogroup" aria-label="Sepolia signing mode" className="space-y-2.5">
                      {signingOptions.map((option) => {
                        const selected = walletMode === option.id;
                        return (
                          <div
                            key={option.id}
                            className={[
                              'relative overflow-hidden rounded-xl border transition-all',
                              selected
                                ? 'bg-gradient-to-b from-[#202634] via-[#181D29] to-[#131721] border-[#E6B23C]/45'
                                : 'bg-[#151A24] border-white/[0.08] opacity-85 hover:opacity-100',
                            ].join(' ')}
                          >
                            {selected && (
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-x-8 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-[#E6B23C]/70 to-transparent"
                              />
                            )}
                            <button
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              disabled={wrongNetwork || isActionBusy}
                              onClick={() => setWalletMode(option.id)}
                              className="flex w-full items-start gap-3 p-4 text-left cursor-pointer disabled:cursor-not-allowed"
                            >
                              <span
                                aria-hidden="true"
                                className={[
                                  'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                                  selected ? 'border-[#E6B23C]' : 'border-white/[0.24]',
                                ].join(' ')}
                              >
                                {selected && <span className="h-2 w-2 rounded-full bg-[#E6B23C]" />}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-baseline justify-between gap-2">
                                  <span className="font-display text-[14.5px] font-bold text-[#F4F5F7]">
                                    {option.title}
                                  </span>
                                  <span
                                    className={[
                                      'font-mono text-[10.5px] font-bold uppercase',
                                      selected ? 'text-[#E6B23C]' : 'text-[#8E95A5]',
                                    ].join(' ')}
                                  >
                                    {selected ? 'ACTIVE' : option.badge}
                                  </span>
                                </div>
                                <p className="mt-1 text-[12.5px] leading-relaxed text-[#9BA3B4]">
                                  {option.description}
                                </p>
                              </div>
                            </button>

                            {option.id === 'session' && (
                              <div className="mx-4 mb-4 rounded-lg bg-[#0F131B] border border-white/[0.08] p-3 space-y-3">
                                <div className="flex items-center justify-between text-[12px]">
                                  <span className="text-[#8E95A5]">Session Signer</span>
                                  <div className="flex items-center gap-1.5 font-mono text-[#D6DBE5]">
                                    <span>{shortSessionAddr}</span>
                                    {sessionActive && sessionAddress && (
                                      <button
                                        type="button"
                                        onClick={() => copyValue('session', sessionAddress)}
                                        aria-label="Copy session signer address"
                                        className="text-[#8E95A5] hover:text-[#F4F5F7] cursor-pointer"
                                      >
                                        {copiedKey === 'session' ? (
                                          <Check className="h-3 w-3 text-[#34D399]" />
                                        ) : (
                                          <Copy className="h-3 w-3" />
                                        )}
                                      </button>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center justify-between text-[12px]">
                                  <span className="text-[#8E95A5]">Time Remaining</span>
                                  <span
                                    className={[
                                      'font-mono-num font-semibold',
                                      sessionActive ? 'text-[#F0C869]' : 'text-[#7D8596]',
                                    ].join(' ')}
                                  >
                                    {formatCountdown(sessionExpiresAt, nowMs)}
                                  </span>
                                </div>

                                {sessionActive && (
                                  <div className="space-y-1.5 border-t border-white/[0.06] pt-2.5">
                                    <div className="flex items-center justify-between text-[12px]">
                                      <span className="inline-flex items-center gap-1.5 text-[#8E95A5]">
                                        <Fuel className="h-3.5 w-3.5 text-[#E6B23C]" />
                                        <span>Session Gas</span>
                                      </span>
                                      <span className="font-mono-num font-semibold text-[#F4F5F7]">
                                        {sessionEthBalance.toFixed(4)} ETH · ~{estimatedBetsLeft} bets
                                      </span>
                                    </div>
                                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
                                      <div
                                        className={[
                                          'h-full rounded-full transition-all',
                                          isSessionGasLow ? 'bg-[#F59E0B]' : 'bg-[#E6B23C]',
                                        ].join(' ')}
                                        style={{ width: `${Math.max(4, gasTankPct)}%` }}
                                      />
                                    </div>
                                  </div>
                                )}

                                <div className="flex flex-wrap justify-end gap-2">
                                  {sessionActive ? (
                                    <>
                                      <button
                                        type="button"
                                        disabled={wrongNetwork || isActionBusy}
                                        onClick={() => void handleTopUpSessionGas()}
                                        className="h-8 rounded-md bg-[#1F2533] hover:bg-[#272F40] disabled:opacity-40 border border-white/[0.1] px-2.5 text-[12px] font-semibold text-[#F4F5F7] cursor-pointer"
                                      >
                                        Refill Free Gas
                                      </button>
                                      <button
                                        type="button"
                                        disabled={wrongNetwork || isActionBusy}
                                        onClick={() => void handleRevokeAndSweep()}
                                        className="h-8 rounded-md hover:bg-[#2A171C] disabled:opacity-40 border border-white/[0.14] hover:border-[#F2485B]/45 px-2.5 text-[12px] font-semibold text-[#D6DBE5] hover:text-[#FDA4AF] cursor-pointer"
                                      >
                                        Revoke &amp; Sweep ETH
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={wrongNetwork || isActionBusy}
                                      onClick={() => void handleActivateSession()}
                                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#E6B23C] hover:bg-[#F0C156] disabled:opacity-45 px-3 text-[12px] font-bold text-[#0E1117] cursor-pointer"
                                    >
                                      {sessionAuthorizing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                                      <span>Enable 0-Popup Session</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#141923] px-3.5 py-3">
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-[#F4F5F7]">
                          CasinoVault Operator
                        </div>
                        <div className="truncate font-mono text-[11px] text-[#8E95A5]">
                          {operatorApproved
                            ? 'Authorized via cUSDT.setOperator'
                            : 'Required before live wagers'}
                        </div>
                      </div>
                      {operatorApproved ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#34D399]/35 bg-[#0F241D] px-2 py-1 font-mono text-[10.5px] font-bold text-[#8EE0C0] shrink-0">
                          <Check strokeWidth={2.4} className="h-3 w-3" />
                          <span>Approved</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={wrongNetwork || isActionBusy}
                          onClick={() => void handleApproveOperator()}
                          className="h-8 shrink-0 rounded-md border border-[#E6B23C]/45 bg-[#E6B23C]/14 hover:bg-[#E6B23C]/24 px-2.5 text-[12px] font-bold text-[#F6CE6D] cursor-pointer"
                        >
                          Approve
                        </button>
                      )}
                    </div>
                  </>
                )}

                {walletConnected && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-[#0F131A] px-3.5 py-2.5 text-[12.5px]">
                    <button
                      type="button"
                      onClick={() =>
                        setNetworkMode(networkMode === 'sepolia' ? 'practice' : 'sepolia')
                      }
                      className="font-semibold text-[#B8C0D0] hover:text-[#F4F5F7] cursor-pointer"
                    >
                      {networkMode === 'sepolia'
                        ? 'Switch to Practice Mode'
                        : 'Return to Sepolia Mode'}
                    </button>
                    <button
                      type="button"
                      onClick={disconnectWallet}
                      className="inline-flex items-center gap-1 font-semibold text-[#9BA3B4] hover:text-[#FDA4AF] cursor-pointer"
                    >
                      <LogOut strokeWidth={1.85} className="h-3.5 w-3.5" />
                      <span>Disconnect</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
