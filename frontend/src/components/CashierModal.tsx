import { useEffect, useState } from 'react'
import {
  ArrowDownUp,
  Check,
  Coins,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Fuel,
  KeyRound,
  LogOut,
  RefreshCw,
  Shield,
  Sparkles,
  UserCheck,
  Wallet,
  X,
  Zap,
} from 'lucide-react'
import { formatEther, type Hex } from 'viem'
import {
  ACTIVE_CHAIN_ID,
  CONTRACT_ADDRESSES,
  NETWORKS,
  etherscanAddressUrl,
  etherscanTxUrl,
  isZeroAddress,
} from '@/config/contracts'
import { play } from '@/lib/sfx'
import { toast } from '@/lib/toast'
import { useSalonWallet } from '@/providers/SalonWalletProvider'

export type CashierTab = 'wallet' | 'chips'

export interface CashierModalProps {
  open: boolean
  onClose: () => void
  initialTab?: CashierTab
}

function shortAddr(addr: string | undefined): string {
  if (!addr) return 'Not connected'
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`
}

function shortHandle(handle: string): string {
  if (handle.length <= 22) return handle
  return `${handle.slice(0, 14)}…${handle.slice(-8)}`
}

function formatExpiryRemaining(expirySec: number | null): string {
  if (!expirySec) return ''
  const diff = expirySec - Math.floor(Date.now() / 1000)
  if (diff <= 0) return 'Expired'
  const hrs = Math.floor(diff / 3600)
  const mins = Math.floor((diff % 3600) / 60)
  if (hrs > 0) return `${hrs}h ${mins}m left`
  return `${Math.max(1, mins)}m left`
}

export function CashierModal({ open, onClose, initialTab = 'wallet' }: CashierModalProps) {
  const wallet = useSalonWallet()
  const [tab, setTab] = useState<CashierTab>(initialTab)
  const [showGuestKey, setShowGuestKey] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [unshieldInput, setUnshieldInput] = useState<string>('100')
  const [lastUnshieldTx, setLastUnshieldTx] = useState<Hex | null>(null)

  useEffect(() => {
    if (open) {
      setTab(initialTab)
    }
  }, [open, initialTab])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(label)
      toast({ kind: 'info', title: `${label} copied`, body: `${text.slice(0, 28)}…` })
      setTimeout(() => setCopiedKey(null), 1800)
    } catch {
      toast({ kind: 'error', title: 'Copy failed', body: 'Clipboard permission denied.' })
    }
  }

  const guestPrivateKey = wallet.exportGuestPrivateKey()
  const ethFormatted = Number(formatEther(wallet.ethBalanceWei)).toFixed(4)
  const activeNetwork = NETWORKS[ACTIVE_CHAIN_ID]
  const chipContractUrl = !isZeroAddress(CONTRACT_ADDRESSES.confidentialChip)
    ? etherscanAddressUrl(CONTRACT_ADDRESSES.confidentialChip)
    : activeNetwork.explorerUrl

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="cashier-modal-title"
    >
      <div
        className="relative flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#D4AF37]/30 bg-[#0C100F] shadow-[0_32px_96px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(242,220,145,0.14)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top subtle gold sheen */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#D4AF37]/60 to-transparent"
          aria-hidden="true"
        />

        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 px-6 pt-6 pb-4">
          <div>
            <h2
              id="cashier-modal-title"
              className="text-2xl font-semibold tracking-wide text-[var(--ivory)]"
              style={{ fontFamily: 'var(--font-display), Georgia, serif' }}
            >
              Salon Cashier
            </h2>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Choose how you sign at the tables or mint &amp; shield official Zama cUSDT for Sepolia play.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/10 bg-white/[0.03] text-[var(--muted)] transition-colors hover:border-[#D4AF37]/50 hover:text-[var(--ivory)]"
            aria-label="Close Cashier"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 2-Tab Segmented Switch */}
        <div className="px-6 pb-4">
          <div
            className="grid grid-cols-2 gap-1 rounded-full border border-white/10 bg-[#070A09] p-1"
            role="tablist"
            aria-label="Cashier sections"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'wallet'}
              onClick={() => {
                setTab('wallet')
                play('chip', 0.25)
              }}
              className={`flex items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-semibold tracking-wide transition-all ${
                tab === 'wallet'
                  ? 'border border-[#D4AF37]/40 bg-[#1B170C] text-[var(--gold-hi)] shadow-[0_4px_16px_-6px_rgba(212,175,55,0.45)]'
                  : 'border border-transparent text-[var(--muted)] hover:text-[var(--ivory)]'
              }`}
            >
              <Wallet className="h-3.5 w-3.5" />
              <span>Wallet &amp; Mode</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'chips'}
              onClick={() => {
                setTab('chips')
                play('chip', 0.25)
              }}
              className={`flex items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-semibold tracking-wide transition-all ${
                tab === 'chips'
                  ? 'border border-[#D4AF37]/40 bg-[#1B170C] text-[var(--gold-hi)] shadow-[0_4px_16px_-6px_rgba(212,175,55,0.45)]'
                  : 'border border-transparent text-[var(--muted)] hover:text-[var(--ivory)]'
              }`}
            >
              <Coins className="h-3.5 w-3.5" />
              <span>cUSDT &amp; Faucet</span>
            </button>
          </div>
        </div>

        {/* Scrollable Tab Body */}
        <div className="flex-1 overflow-y-auto px-6 pb-6">
          {tab === 'wallet' ? (
            <div className="space-y-3" role="tabpanel" aria-label="Wallet and Mode">
              {/* Card 1: Salon Session Key */}
              <div
                className={`rounded-2xl border p-4 transition-all ${
                  wallet.mode === 'session'
                    ? 'border-[#D4AF37]/65 bg-gradient-to-b from-[#17150D] to-[#101412] shadow-[0_12px_36px_-18px_rgba(212,175,55,0.4)]'
                    : 'border-white/10 bg-[#111614] hover:border-[#D4AF37]/30'
                }`}
              >
                <button
                  type="button"
                  onClick={() => wallet.setMode('session')}
                  className="flex w-full items-start justify-between gap-3 text-left"
                >
                  <div className="flex items-start gap-3">
                    <span
                      className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border ${
                        wallet.mode === 'session'
                          ? 'border-[#D4AF37]/50 bg-[#D4AF37]/15 text-[var(--gold-hi)]'
                          : 'border-white/10 bg-white/[0.04] text-[var(--muted)]'
                      }`}
                    >
                      <Zap className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--ivory)]">
                          Salon Session Key
                        </span>
                        {wallet.isSessionActive ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]" />
                            Active · 0 popups
                          </span>
                        ) : (
                          <span className="rounded-full border border-[#D4AF37]/30 bg-[#D4AF37]/10 px-2.5 py-0.5 text-[11px] font-medium text-[var(--gold-hi)]">
                            Recommended · Zero Popups
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
                        Connect MetaMask once, authorize an ephemeral key, and play every hand with
                        zero popups.
                      </p>
                    </div>
                  </div>
                  <span
                    className={`mt-1.5 h-4 w-4 shrink-0 rounded-full border transition-colors ${
                      wallet.mode === 'session'
                        ? 'border-[#D4AF37] bg-[#D4AF37] shadow-[inset_0_0_0_3px_#121410]'
                        : 'border-white/25 bg-transparent'
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {wallet.mode === 'session' && (
                  <div className="mt-4 space-y-3 border-t border-white/10 pt-4">
                    {/* Step 1: MetaMask connection row */}
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#0A0E0C] px-3.5 py-3">
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium tracking-wider text-[var(--muted)] uppercase">
                          Main Wallet (MetaMask)
                        </div>
                        <div className="mono mt-0.5 truncate text-xs text-[var(--ivory)]">
                          {wallet.address ? shortAddr(wallet.address) : 'Not connected yet'}
                        </div>
                      </div>
                      {!wallet.isConnected ? (
                        <button
                          type="button"
                          onClick={() => void wallet.connectInjected()}
                          disabled={wallet.isBusy}
                          className="btn gold sm"
                        >
                          Connect MetaMask
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={wallet.disconnectWallet}
                          className="btn ghost sm flex items-center gap-1.5"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          <span>Disconnect</span>
                        </button>
                      )}
                    </div>

                    {/* Step 2: Ephemeral session key controls */}
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#0A0E0C] px-3.5 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ivory)]">
                          <KeyRound className="h-3.5 w-3.5 text-[var(--gold)]" />
                          <span>Ephemeral Key</span>
                          {wallet.isSessionActive && wallet.sessionExpiry && (
                            <span className="mono text-[11px] font-normal text-emerald-300/90">
                              · {formatExpiryRemaining(wallet.sessionExpiry)}
                            </span>
                          )}
                        </div>
                        <div className="mono mt-0.5 truncate text-[11px] text-[var(--muted)]">
                          {wallet.sessionAddress
                            ? shortAddr(wallet.sessionAddress)
                            : 'Generated locally in sessionStorage upon activation'}
                        </div>
                      </div>
                      {!wallet.isSessionActive ? (
                        <button
                          type="button"
                          onClick={() =>
                            void wallet.activateSession({ fundEth: '0.01', durationHours: 6 })
                          }
                          disabled={wallet.isBusy}
                          className="btn gold sm"
                        >
                          {wallet.isBusy && wallet.busyLabel
                            ? wallet.busyLabel
                            : 'Activate Zero-Popup Session'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void wallet.endSessionAndSweep()}
                          disabled={wallet.isBusy}
                          className="btn ghost sm"
                        >
                          End Session &amp; Sweep
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Card 2: Instant Guest Play */}
              <div
                className={`rounded-2xl border p-4 transition-all ${
                  wallet.mode === 'guest'
                    ? 'border-[#D4AF37]/65 bg-gradient-to-b from-[#141A16] to-[#0E1311] shadow-[0_12px_36px_-18px_rgba(212,175,55,0.35)]'
                    : 'border-white/10 bg-[#111614] hover:border-[#D4AF37]/30'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (wallet.mode !== 'guest') {
                      wallet.initGuestWallet()
                    }
                  }}
                  className="flex w-full items-start justify-between gap-3 text-left"
                >
                  <div className="flex items-start gap-3">
                    <span
                      className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border ${
                        wallet.mode === 'guest'
                          ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-300'
                          : 'border-white/10 bg-white/[0.04] text-[var(--muted)]'
                      }`}
                    >
                      <Sparkles className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--ivory)]">
                          Instant Guest Play
                        </span>
                        <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                          No Wallet Needed
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
                        Persistent local burner wallet. Sit down immediately in Practice mode or
                        drip Sepolia ETH for live on-chain play.
                      </p>
                    </div>
                  </div>
                  <span
                    className={`mt-1.5 h-4 w-4 shrink-0 rounded-full border transition-colors ${
                      wallet.mode === 'guest'
                        ? 'border-[#D4AF37] bg-[#D4AF37] shadow-[inset_0_0_0_3px_#121410]'
                        : 'border-white/25 bg-transparent'
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {wallet.mode === 'guest' && (
                  <div className="mt-4 space-y-3 border-t border-white/10 pt-4">
                    {/* Guest Address + Copy */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#0A0E0C] px-3.5 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[11px] font-medium tracking-wider text-[var(--muted)] uppercase">
                          <UserCheck className="h-3.5 w-3.5 text-emerald-400" />
                          <span>Persistent Guest Address</span>
                        </div>
                        <div className="mono mt-0.5 truncate text-xs text-[var(--ivory)]">
                          {wallet.address ?? 'Initializing…'}
                        </div>
                      </div>
                      {wallet.address && (
                        <button
                          type="button"
                          onClick={() => void copyText('Guest Address', wallet.address!)}
                          className="btn ghost sm flex items-center gap-1.5"
                        >
                          {copiedKey === 'Guest Address' ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          <span>{copiedKey === 'Guest Address' ? 'Copied' : 'Copy'}</span>
                        </button>
                      )}
                    </div>

                    {/* Status + Export Key 2-col grid */}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-xl border border-white/8 bg-[#0A0E0C] p-3">
                        <div className="text-[11px] tracking-wider text-[var(--muted)] uppercase">
                          Network Status
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-[var(--ivory)]">
                          <span
                            className={`h-2 w-2 rounded-full ${
                              wallet.isSimulationMode ? 'bg-[#D4AF37]' : 'bg-emerald-400'
                            }`}
                          />
                          <span>
                            {wallet.isSimulationMode ? 'Practice Preview' : 'Live Sepolia On-Chain'}
                          </span>
                        </div>
                        <div className="mono mt-1 text-[11px] text-[var(--muted)]">
                          Gas: {ethFormatted} ETH
                        </div>
                      </div>

                      <div className="rounded-xl border border-white/8 bg-[#0A0E0C] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] tracking-wider text-[var(--muted)] uppercase">
                            Export Key
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowGuestKey((v) => !v)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--gold-hi)] hover:underline"
                          >
                            {showGuestKey ? (
                              <>
                                <EyeOff className="h-3 w-3" /> Hide
                              </>
                            ) : (
                              <>
                                <Eye className="h-3 w-3" /> Reveal
                              </>
                            )}
                          </button>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between gap-2">
                          <code className="mono truncate text-[11px] text-[var(--ivory)]">
                            {showGuestKey && guestPrivateKey
                              ? guestPrivateKey
                              : '0x••••••••••••'}
                          </code>
                          {guestPrivateKey && (
                            <button
                              type="button"
                              onClick={() => void copyText('Guest Private Key', guestPrivateKey)}
                              className="shrink-0 rounded-full border border-white/15 px-2 py-0.5 text-[10px] font-medium text-[var(--muted)] transition-colors hover:border-[#D4AF37]/60 hover:text-[var(--ivory)]"
                            >
                              {copiedKey === 'Guest Private Key' ? 'Copied' : 'Copy'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Card 3: Direct Wallet (MetaMask) */}
              <div
                className={`rounded-2xl border p-4 transition-all ${
                  wallet.mode === 'direct'
                    ? 'border-[#D4AF37]/65 bg-gradient-to-b from-[#17150D] to-[#101412] shadow-[0_12px_36px_-18px_rgba(212,175,55,0.4)]'
                    : 'border-white/10 bg-[#111614] hover:border-[#D4AF37]/30'
                }`}
              >
                <button
                  type="button"
                  onClick={() => wallet.setMode('direct')}
                  className="flex w-full items-start justify-between gap-3 text-left"
                >
                  <div className="flex items-start gap-3">
                    <span
                      className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border ${
                        wallet.mode === 'direct'
                          ? 'border-[#D4AF37]/50 bg-[#D4AF37]/15 text-[var(--gold-hi)]'
                          : 'border-white/10 bg-white/[0.04] text-[var(--muted)]'
                      }`}
                    >
                      <Shield className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--ivory)]">
                          Direct Wallet (MetaMask)
                        </span>
                        <span className="rounded-full border border-white/15 bg-white/[0.05] px-2.5 py-0.5 text-[11px] font-medium text-[var(--muted)]">
                          EIP-712 Salon Pass
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
                        Sign every table transaction directly in MetaMask with a cached EIP-712
                        permit for private card &amp; balance decrypts.
                      </p>
                    </div>
                  </div>
                  <span
                    className={`mt-1.5 h-4 w-4 shrink-0 rounded-full border transition-colors ${
                      wallet.mode === 'direct'
                        ? 'border-[#D4AF37] bg-[#D4AF37] shadow-[inset_0_0_0_3px_#121410]'
                        : 'border-white/25 bg-transparent'
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {wallet.mode === 'direct' && (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="mono text-xs text-[var(--ivory)]">
                          {wallet.isConnected && wallet.address
                            ? shortAddr(wallet.address)
                            : 'No wallet connected'}
                        </span>
                        {wallet.isConnected && (
                          <span className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                            Salon Pass Ready
                          </span>
                        )}
                      </div>
                      {wallet.isConnected && wallet.address && (
                        <a
                          href={etherscanAddressUrl(wallet.address)}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1 inline-flex items-center gap-1 text-[11px] text-[var(--gold-hi)] hover:underline"
                        >
                          View on Sepolia Etherscan
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                    {!wallet.isConnected ? (
                      <button
                        type="button"
                        onClick={() => void wallet.connectInjected()}
                        disabled={wallet.isBusy}
                        className="btn gold sm"
                      >
                        Connect MetaMask
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={wallet.disconnectWallet}
                        className="btn ghost sm flex items-center gap-1.5"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Disconnect</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4" role="tabpanel" aria-label="Chips and Faucet">
              {/* Encrypted Balance Card */}
              <div className="rounded-2xl border border-[#D4AF37]/30 bg-gradient-to-b from-[#161A17] to-[#0D110F] p-5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-medium tracking-[0.18em] text-[var(--muted)] uppercase">
                      Confidential Bankroll
                    </span>
                    <div className="mt-0.5 text-[11px] font-medium text-emerald-300/90">
                      Zama Official cUSDT · ERC-7984
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void wallet.decryptLiveBalance()}
                      disabled={wallet.isDecryptingBalance || wallet.isBusy}
                      className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 transition-colors hover:border-emerald-400/50 hover:bg-emerald-500/15 disabled:opacity-60"
                      title={
                        wallet.isSimulationMode
                          ? 'Refresh simulated cUSDT ciphertext handle'
                          : 'Decrypt real on-chain Sepolia cUSDT balance via EIP-712 Salon Pass'
                      }
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${wallet.isDecryptingBalance ? 'animate-spin' : ''}`}
                      />
                      <span>
                        {wallet.isDecryptingBalance ? 'Decrypting…' : 'Decrypt Live Balance'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={wallet.toggleBalanceRevealed}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-[var(--muted)] transition-colors hover:border-[#D4AF37]/50 hover:text-[var(--gold-hi)]"
                    >
                      {wallet.balanceRevealed ? (
                        <>
                          <EyeOff className="h-3.5 w-3.5" /> Hide
                        </>
                      ) : (
                        <>
                          <Eye className="h-3.5 w-3.5" /> Reveal
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="mt-3 flex items-baseline gap-2.5">
                  <span
                    className={`mono text-3xl font-semibold tracking-tight text-[var(--ivory)] tabular-nums transition-all ${
                      wallet.balanceRevealed ? '' : 'blur-[6px] select-none'
                    }`}
                  >
                    {wallet.balance.toLocaleString()}
                  </span>
                  <span className="text-sm font-semibold tracking-wider text-[var(--gold)]">
                    cUSDT
                  </span>
                </div>

                {/* Ciphertext handle preview */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#080B0A] px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-[10px] tracking-wider text-[var(--muted)] uppercase">
                      Zama Official cUSDT · ERC-7984 Handle
                    </div>
                    <code className="mono mt-0.5 block truncate text-[11px] text-emerald-300/90">
                      {shortHandle(wallet.balanceHandle)}
                    </code>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void copyText('Ciphertext Handle', wallet.balanceHandle)}
                      className="rounded-full border border-white/12 px-2.5 py-1 text-[11px] text-[var(--muted)] transition-colors hover:border-[#D4AF37]/50 hover:text-[var(--ivory)]"
                    >
                      {copiedKey === 'Ciphertext Handle' ? 'Copied' : 'Copy'}
                    </button>
                    <a
                      href={chipContractUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border border-white/12 px-2.5 py-1 text-[11px] text-[var(--gold-hi)] transition-colors hover:border-[#D4AF37]/60"
                    >
                      Contract
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>

                {/* 1-Click Faucet CTA */}
                <button
                  type="button"
                  onClick={() => void wallet.claimFaucet()}
                  disabled={wallet.isBusy}
                  className="btn gold wide mt-4 flex items-center justify-center gap-2 text-sm"
                >
                  <Coins className="h-4 w-4" />
                  <span>
                    {wallet.isBusy && wallet.busyLabel
                      ? wallet.busyLabel
                      : 'Mint & Shield 1,000 cUSDT'}
                  </span>
                </button>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
                  <span>Mints Sepolia USDTMock and wraps 1:1 into ERC-7984 cUSDT.</span>
                  <a
                    href="https://app.zama.org"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[var(--gold-hi)] transition-colors hover:underline"
                  >
                    View in Zama Portal ↗
                  </a>
                </div>
              </div>

              {/* Compact In-App Unshield cUSDT -> USDT */}
              <div className="rounded-2xl border border-white/10 bg-[#111614] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/[0.04] text-[var(--gold)]">
                      <ArrowDownUp className="h-3.5 w-3.5" />
                    </span>
                    <div>
                      <div className="text-xs font-semibold text-[var(--ivory)]">
                        Unshield cUSDT → USDT
                      </div>
                      <div className="text-[11px] text-[var(--muted)]">
                        Mint → Shield → Play → Unshield (ERC-7984 unwrap)
                      </div>
                    </div>
                  </div>
                  <a
                    href="https://app.zama.org"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--gold-hi)] hover:underline"
                  >
                    Finalize on Zama Portal
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[140px]">
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={unshieldInput}
                      onChange={(e) => setUnshieldInput(e.target.value)}
                      placeholder="Amount"
                      aria-label="cUSDT amount to unshield"
                      className="mono w-full rounded-xl border border-white/12 bg-[#080B0A] py-2 pr-14 pl-3 text-xs text-[var(--ivory)] outline-none transition-colors focus:border-[#D4AF37]/60"
                    />
                    <span className="mono pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[10px] font-medium text-[var(--muted)]">
                      cUSDT
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    {[100, 500].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setUnshieldInput(String(preset))}
                        className="mono rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1.5 text-[11px] text-[var(--muted)] transition-colors hover:border-[#D4AF37]/50 hover:text-[var(--ivory)]"
                      >
                        {preset}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setUnshieldInput(String(Math.max(0, Math.floor(wallet.balance))))}
                      className="mono rounded-lg border border-white/10 bg-white/[0.03] px-2 py-1.5 text-[11px] text-[var(--gold-hi)] transition-colors hover:border-[#D4AF37]/50"
                    >
                      Max
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={wallet.isBusy || !Number(unshieldInput) || Number(unshieldInput) <= 0}
                    onClick={async () => {
                      const amt = Number(unshieldInput)
                      const hash = await wallet.unshieldChips(amt)
                      if (hash && !wallet.isSimulationMode) {
                        setLastUnshieldTx(hash)
                      }
                    }}
                    className="btn ghost sm shrink-0"
                  >
                    Unshield
                  </button>
                </div>

                {lastUnshieldTx && !wallet.isSimulationMode && (
                  <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-emerald-400/20 bg-emerald-500/10 px-3 py-1.5 text-[11px] text-emerald-200">
                    <span>Unwrap tx submitted · finalize release in Zama Portal</span>
                    <a
                      href={etherscanTxUrl(lastUnshieldTx)}
                      target="_blank"
                      rel="noreferrer"
                      className="mono inline-flex items-center gap-1 font-medium text-emerald-300 hover:underline"
                    >
                      {lastUnshieldTx.slice(0, 10)}…
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                )}
              </div>

              {/* Sepolia ETH Gas Faucet */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#111614] px-4 py-3.5">
                <div className="flex items-center gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/[0.04] text-[var(--gold)]">
                    <Fuel className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-xs font-semibold text-[var(--ivory)]">
                      {activeNetwork.name} Gas
                    </div>
                    <div className="mono mt-0.5 text-[11px] text-[var(--muted)]">
                      Balance: {ethFormatted} ETH · Needed for live Sepolia txs
                    </div>
                  </div>
                </div>
                <a
                  href={activeNetwork.faucetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn ghost sm inline-flex items-center gap-1.5"
                >
                  <span>Sepolia ETH Faucet</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
