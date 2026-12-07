import { type FormEvent, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Scale,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { SEPOLIA_CONTRACTS, truncateHex, useCasino } from '@/store/casinoStore';

const LOSS_LIMIT_PRESETS: readonly { label: string; value: number | null }[] = [
  { label: 'Off', value: null },
  { label: '100', value: 100 },
  { label: '250', value: 250 },
  { label: '500', value: 500 },
  { label: '1,000', value: 1000 },
] as const;

const ENCRYPTED_SCOPE: readonly string[] = [
  'cUSDT wallet and CasinoVault reserve balances (ERC-7984 euint64)',
  'Encrypted wager amounts and multi-scalar input choices (ZKPoK)',
  'Hidden dealer hole cards, 5x5 mine masks, crash points, and reel stops',
  'Private Liar’s Dice cups and player hole cards during active betting',
  'Folded poker hands in Three Card Poker and Hold’em (never decrypted)',
];

const PUBLIC_SCOPE: readonly string[] = [
  'Ethereum sender EOA and registered ephemeral session key addresses',
  'Sepolia ETH gas fees, transaction hashes, nonces, and block timestamps',
  'Target contract addresses (CasinoVault and 14 game contracts) and selectors',
  'Opaque bytes32 ciphertext handles emitted in contract logs',
  'Final settled public reveals decrypted through Zama KMS publicDecrypt',
];

const RESPONSIBLE_PRINCIPLES: readonly string[] = [
  'Set a clear local loss-limit reminder before starting a sequence of rounds.',
  'Fund ephemeral session keys only with minimal Sepolia ETH required for gas.',
  'Revoke your active session key whenever stepping away from a shared device.',
  'Review settled outcomes objectively in My Bets rather than increasing stakes after variance.',
];

export function TermsPage() {
  const {
    lossLimit,
    setLossLimit,
    sessionNetPnl,
    lossLimitExceeded,
    liveTape,
    formatCUSDT,
    openLobby,
    openPreferences,
    openPage,
    openWalletDrawer,
  } = useCasino();

  const [customInput, setCustomInput] = useState<string>(() =>
    lossLimit !== null ? String(lossLimit) : '',
  );
  const [inputError, setInputError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    setCustomInput(lossLimit !== null ? String(lossLimit) : '');
  }, [lossLimit]);

  useEffect(() => {
    if (!savedNotice) return;
    const timer = window.setTimeout(() => setSavedNotice(null), 2000);
    return () => window.clearTimeout(timer);
  }, [savedNotice]);

  const userRoundCount = useMemo(
    () => liveTape.filter((entry) => entry.player === 'You').length,
    [liveTape],
  );

  // Mirrors casinoStore.tsx: lossLimitExceeded = lossLimit !== null && sessionNetPnl <= -lossLimit
  const drawdownUsed = Math.max(0, -sessionNetPnl);
  const usedPercent =
    lossLimit !== null && lossLimit > 0
      ? Math.min(100, Math.round((drawdownUsed / lossLimit) * 1000) / 10)
      : 0;
  const remainingBuffer =
    lossLimit !== null ? Math.max(0, Math.round((lossLimit + sessionNetPnl) * 100) / 100) : null;
  const isNearLimit = lossLimit !== null && !lossLimitExceeded && usedPercent >= 75;

  const handleSelectPreset = (value: number | null) => {
    setLossLimit(value);
    setInputError(null);
    setSavedNotice(value === null ? 'Reminder turned off' : `Limit set to ${value.toLocaleString('en-US')} cUSDT`);
  };

  const handleApplyCustom = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleaned = customInput.replace(/,/g, '').trim();
    if (!cleaned) {
      setLossLimit(null);
      setInputError(null);
      setSavedNotice('Reminder turned off');
      return;
    }
    const parsed = Number(cleaned);
    if (!Number.isFinite(parsed) || parsed < 1) {
      setInputError('Enter a whole amount of at least 1 cUSDT, or select Off.');
      return;
    }
    if (parsed > 1_000_000) {
      setInputError('Maximum local reminder limit is 1,000,000 cUSDT.');
      return;
    }
    const rounded = Math.round(parsed);
    setLossLimit(rounded);
    setCustomInput(String(rounded));
    setInputError(null);
    setSavedNotice(`Limit set to ${rounded.toLocaleString('en-US')} cUSDT`);
  };

  const pnlColorClass =
    sessionNetPnl > 0
      ? 'text-[#34D399]'
      : sessionNetPnl < 0
        ? 'text-[#D1435B]'
        : 'text-[#F4F5F7]';

  const progressFillClass =
    lossLimitExceeded || isNearLimit ? 'bg-[#D1435B]' : 'bg-[#E6B23C]';

  return (
    <div className="mx-auto w-full max-w-[1180px] px-4 py-5 sm:px-6 lg:px-8 pb-24 md:pb-12 space-y-6">
      {/* Top Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={openLobby}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#12161E] hover:bg-[#171C26] border border-white/[0.08] hover:border-white/[0.16] px-3.5 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
          >
            <ArrowLeft strokeWidth={1.9} className="h-4 w-4 text-[#E6B23C]" />
            <span>Back to Lobby</span>
          </button>
          <span className="hidden sm:inline font-mono text-[12px] text-[#9BA3B4] truncate">
            Lobby / Responsible Gaming &amp; Terms
          </span>
        </div>

        <button
          type="button"
          onClick={openPreferences}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] hover:border-white/[0.16] px-3.5 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
        >
          <SlidersHorizontal strokeWidth={1.8} className="h-4 w-4 text-[#E6B23C]" />
          <span>Preferences</span>
        </button>
      </div>

      {/* Page Header */}
      <header className="space-y-2 border-b border-white/[0.08] pb-5">
        <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E6B23C]">
          Responsible Play · Testnet Disclosure
        </p>
        <h1 className="font-display text-[28px] sm:text-[36px] font-bold tracking-[-0.025em] leading-[1.1] text-[#F4F5F7]">
          Responsible Gaming &amp; Testnet Terms
        </h1>
        <p className="max-w-[740px] text-[14.5px] sm:text-[15px] leading-relaxed text-[#9BA3B4]">
          Configure an optional local session loss-limit reminder and review HTTPZ Casino&apos;s
          Ethereum Sepolia testnet disclosures, on-chain privacy scope, and MIT software terms.
        </p>
      </header>

      {/* Interactive Local Session Loss-Limit Reminder Panel */}
      <section
        aria-labelledby="loss-limit-heading"
        className="overflow-hidden rounded-xl bg-[#12161E] border border-white/[0.08]"
      >
        <div
          aria-hidden="true"
          className={[
            'h-px w-full bg-gradient-to-r to-transparent',
            lossLimitExceeded
              ? 'from-[#D1435B]/80 via-[#D1435B]/30'
              : 'from-[#E6B23C]/60 via-[#E6B23C]/15',
          ].join(' ')}
        />

        <div className="p-5 sm:p-7 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <ShieldAlert
                  strokeWidth={1.8}
                  className={[
                    'h-4 w-4',
                    lossLimitExceeded ? 'text-[#D1435B]' : 'text-[#E6B23C]',
                  ].join(' ')}
                />
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#9BA3B4]">
                  Local Session Guardrail · Stored in Browser
                </span>
              </div>
              <h2
                id="loss-limit-heading"
                className="font-display text-[21px] sm:text-[24px] font-bold tracking-[-0.02em] text-[#F4F5F7]"
              >
                Session Loss-Limit Reminder
              </h2>
            </div>

            {savedNotice && (
              <div
                role="status"
                className="inline-flex items-center gap-1.5 self-start rounded-md bg-[#34D399]/10 border border-[#34D399]/30 px-3 py-1.5 font-mono text-[12px] font-medium text-[#34D399]"
              >
                <Check strokeWidth={2.2} className="h-3.5 w-3.5" />
                <span>{savedNotice}</span>
              </div>
            )}
          </div>

          {/* Live Alert if Exceeded */}
          {lossLimitExceeded && lossLimit !== null && (
            <div
              role="alert"
              className="rounded-xl bg-[#D1435B]/[0.09] border border-[#D1435B]/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle strokeWidth={2} className="h-5 w-5 shrink-0 text-[#D1435B] mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-display text-[15px] font-semibold text-[#F4F5F7]">
                    Session loss-limit threshold reached
                  </div>
                  <p className="text-[13.5px] text-[#D6DBE5]">
                    Your current session net P&amp;L is{' '}
                    <span className="font-mono-num font-semibold text-[#D1435B]">
                      {formatCUSDT(sessionNetPnl, { showSign: true })} cUSDT
                    </span>
                    , reaching your reminder limit of{' '}
                    <span className="font-mono-num font-semibold text-[#F4F5F7]">
                      {lossLimit.toLocaleString('en-US')} cUSDT
                    </span>
                    . Consider taking a break or reviewing your recent rounds.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openPage('my-bets')}
                className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.12] px-3.5 text-[12.5px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer whitespace-nowrap"
              >
                Review My Bets
              </button>
            </div>
          )}

          {/* Presets + Custom Numeric Input */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
            <div className="lg:col-span-7 space-y-2">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                Quick Presets (cUSDT)
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {LOSS_LIMIT_PRESETS.map((preset) => {
                  const isActive = lossLimit === preset.value;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => handleSelectPreset(preset.value)}
                      className={[
                        'inline-flex min-h-[42px] items-center justify-center rounded-lg px-4 text-[13.5px] font-semibold font-mono-num transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]',
                        isActive
                          ? 'bg-[#E6B23C] text-[#0E1117]'
                          : 'bg-[#171C26] text-[#D6DBE5] border border-white/[0.08] hover:bg-[#1F2533] hover:border-white/[0.16]',
                      ].join(' ')}
                    >
                      {preset.value === null ? 'Off' : `${preset.label} cUSDT`}
                    </button>
                  );
                })}
              </div>
            </div>

            <form
              onSubmit={handleApplyCustom}
              className="lg:col-span-5 space-y-2"
              noValidate
            >
              <label
                htmlFor="custom-loss-limit"
                className="block font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]"
              >
                Custom Limit (cUSDT)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="custom-loss-limit"
                  type="number"
                  min={1}
                  max={1000000}
                  step={1}
                  inputMode="numeric"
                  value={customInput}
                  onChange={(e) => {
                    setCustomInput(e.target.value);
                    if (inputError) setInputError(null);
                  }}
                  placeholder="e.g. 350"
                  className="min-h-[42px] w-full min-w-0 rounded-lg bg-[#0E1117] border border-white/[0.1] focus:border-[#E6B23C]/70 px-3.5 font-mono-num text-[14px] text-[#F4F5F7] placeholder:text-[#9BA3B4]/50 focus:outline-none transition-colors"
                />
                <button
                  type="submit"
                  className="inline-flex min-h-[42px] shrink-0 items-center justify-center rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.12] px-4 text-[13.5px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
                >
                  Apply
                </button>
              </div>
              {inputError && (
                <p className="text-[12.5px] text-[#D1435B]" role="alert">
                  {inputError}
                </p>
              )}
            </form>
          </div>

          {/* Session Stats + Buffer Bar */}
          <div className="rounded-xl bg-[#171C26] border border-white/[0.08] p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1">
                <div className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#9BA3B4]">
                  Current Session Net P&amp;L
                </div>
                <div
                  className={[
                    'font-mono-num text-[20px] font-semibold leading-tight',
                    pnlColorClass,
                  ].join(' ')}
                >
                  {formatCUSDT(sessionNetPnl, { showSign: true })} cUSDT
                </div>
                <div className="text-[12px] text-[#9BA3B4]">
                  {userRoundCount === 0
                    ? 'No settled personal rounds yet'
                    : `Across ${userRoundCount} settled ${userRoundCount === 1 ? 'round' : 'rounds'}`}
                </div>
              </div>

              <div className="space-y-1">
                <div className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#9BA3B4]">
                  Active Reminder Limit
                </div>
                <div className="font-mono-num text-[20px] font-semibold leading-tight text-[#F4F5F7]">
                  {lossLimit !== null ? `${lossLimit.toLocaleString('en-US')}.00 cUSDT` : 'Off'}
                </div>
                <div className="text-[12px] text-[#9BA3B4]">
                  {lossLimit !== null
                    ? `Triggers at -${lossLimit.toLocaleString('en-US')}.00 cUSDT net`
                    : 'Select a preset to enable'}
                </div>
              </div>

              <div className="space-y-1">
                <div className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#9BA3B4]">
                  Remaining Buffer
                </div>
                <div
                  className={[
                    'font-mono-num text-[20px] font-semibold leading-tight',
                    lossLimit === null
                      ? 'text-[#9BA3B4]'
                      : lossLimitExceeded
                        ? 'text-[#D1435B]'
                        : isNearLimit
                          ? 'text-[#D1435B]'
                          : 'text-[#E6B23C]',
                  ].join(' ')}
                >
                  {remainingBuffer !== null
                    ? `${formatCUSDT(remainingBuffer)} cUSDT`
                    : 'Unlimited'}
                </div>
                <div className="text-[12px] text-[#9BA3B4]">
                  {lossLimit === null
                    ? 'No alert active'
                    : lossLimitExceeded
                      ? 'Reminder threshold reached'
                      : sessionNetPnl > 0
                        ? `Includes +${formatCUSDT(sessionNetPnl)} session profit`
                        : `${usedPercent.toFixed(0)}% of drawdown limit used`}
                </div>
              </div>
            </div>

            {/* Buffer Progress Track */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 font-mono text-[11.5px] text-[#9BA3B4]">
                <span>Drawdown Progress</span>
                <span className="font-mono-num text-[#D6DBE5]">
                  {lossLimit !== null
                    ? `${formatCUSDT(drawdownUsed)} / ${lossLimit.toLocaleString('en-US')}.00 cUSDT (${usedPercent.toFixed(0)}%)`
                    : 'Disabled'}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="Session loss limit usage"
                aria-valuemin={0}
                aria-valuemax={lossLimit ?? 100}
                aria-valuenow={lossLimit !== null ? Math.min(drawdownUsed, lossLimit) : 0}
                className="h-2.5 w-full overflow-hidden rounded-full bg-[#0E1117] border border-white/[0.08]"
              >
                <div
                  className={[
                    'h-full rounded-full transition-all duration-300',
                    lossLimit === null ? 'bg-white/[0.08]' : progressFillClass,
                  ].join(' ')}
                  style={{ width: lossLimit === null ? '0%' : `${usedPercent}%` }}
                />
              </div>
            </div>
          </div>

          <p className="text-[13px] leading-relaxed text-[#9BA3B4]">
            When your session net P&amp;L drops to or below the negative limit, a non-intrusive
            reminder banner appears in the app. Your setting is stored strictly locally in browser{' '}
            <code className="font-mono text-[12px] text-[#D6DBE5]">localStorage</code> with no
            server tracking and does not lock on-chain wallet funds.
          </p>
        </div>
      </section>

      {/* Numbered Testnet Disclosure & Terms Sections */}
      <div className="grid grid-cols-1 gap-4">
        {/* Section 01 */}
        <section
          aria-labelledby="terms-01"
          className="rounded-xl bg-[#12161E] border border-white/[0.08] p-5 sm:p-6 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[12px] font-semibold uppercase tracking-[0.12em] text-[#E6B23C]">
              01 · Network &amp; Currency
            </span>
            <span className="font-mono text-[11.5px] text-[#9BA3B4]">
              Chain ID {SEPOLIA_CONTRACTS.chainId}
            </span>
          </div>
          <h2
            id="terms-01"
            className="font-display text-[20px] font-semibold tracking-[-0.015em] text-[#F4F5F7]"
          >
            Sepolia Testnet Only
          </h2>
          <p className="text-[14.5px] leading-relaxed text-[#9BA3B4]">
            HTTPZ Casino operates exclusively on the Ethereum Sepolia test network and in local
            client Practice mode. All balances, wagers, and payouts use permissionless{' '}
            <code className="font-mono text-[12.5px] text-[#D6DBE5]">USDTMock</code> faucet tokens (
            <code className="font-mono-num text-[12px] text-[#D6DBE5]">
              {truncateHex(SEPOLIA_CONTRACTS.usdtMock, 8, 6)}
            </code>
            ) wrapped 1:1 into Zama&apos;s official Sepolia ERC-7984{' '}
            <code className="font-mono text-[12.5px] text-[#D6DBE5]">cUSDT</code> test token (
            <code className="font-mono-num text-[12px] text-[#D6DBE5]">
              {truncateHex(SEPOLIA_CONTRACTS.cUSDT, 8, 6)}
            </code>
            ). Testnet tokens hold zero monetary value, cannot be redeemed for fiat or mainnet
            assets, and exist strictly for cryptographic demonstration and testing.
          </p>
        </section>

        {/* Section 02 */}
        <section
          aria-labelledby="terms-02"
          className="rounded-xl bg-[#12161E] border border-white/[0.08] p-5 sm:p-6 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[12px] font-semibold uppercase tracking-[0.12em] text-[#E6B23C]">
              02 · Software License
            </span>
            <span className="inline-flex items-center gap-1.5 font-mono text-[11.5px] text-[#9BA3B4]">
              <Scale strokeWidth={1.75} className="h-3.5 w-3.5" />
              <span>MIT License</span>
            </span>
          </div>
          <h2
            id="terms-02"
            className="font-display text-[20px] font-semibold tracking-[-0.015em] text-[#F4F5F7]"
          >
            Experimental FHE Smart Contracts
          </h2>
          <p className="text-[14.5px] leading-relaxed text-[#9BA3B4]">
            The smart contracts, ZKPoK client tooling, and interface are experimental software built
            on Zama FHEVM and provided strictly &ldquo;as-is&rdquo; without warranties of any kind,
            express or implied, under the open-source <strong className="text-[#F4F5F7]">MIT License</strong>.
            Sepolia contract state, coprocessor gateways, and KMS endpoints may experience latency,
            upgrades, or testnet resets without notice. Never reuse mainnet private keys for testnet
            experimentation.
          </p>
          <div className="pt-1 flex flex-wrap items-center gap-2.5">
            <a
              href={SEPOLIA_CONTRACTS.githubRepoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] px-3.5 text-[13px] font-semibold text-[#F4F5F7] transition-colors"
            >
              <span>Inspect Repository on GitHub</span>
              <ExternalLink strokeWidth={1.75} className="h-3.5 w-3.5 text-[#E6B23C]" />
            </a>
            <button
              type="button"
              onClick={() => openPage('fairness')}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] px-3.5 text-[13px] font-medium text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors cursor-pointer"
            >
              <ShieldCheck strokeWidth={1.75} className="h-4 w-4 text-[#34D399]" />
              <span>Verified Contracts &amp; Audit</span>
            </button>
          </div>
        </section>

        {/* Section 03 */}
        <section
          aria-labelledby="terms-03"
          className="rounded-xl bg-[#12161E] border border-white/[0.08] p-5 sm:p-6 space-y-4"
        >
          <div className="space-y-1.5">
            <span className="font-mono text-[12px] font-semibold uppercase tracking-[0.12em] text-[#E6B23C]">
              03 · Cryptographic Boundaries
            </span>
            <h2
              id="terms-03"
              className="font-display text-[20px] font-semibold tracking-[-0.015em] text-[#F4F5F7]"
            >
              On-Chain Privacy Scope
            </h2>
            <p className="text-[14.5px] leading-relaxed text-[#9BA3B4]">
              Fully homomorphic encryption hides application state and ERC-7984 token amounts, not
              base-layer Ethereum transaction metadata. Understand both boundaries before submitting
              Sepolia transactions:
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div className="rounded-xl bg-[#171C26] border border-[#34D399]/25 p-4 space-y-2.5">
              <div className="flex items-center gap-2 font-mono text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[#34D399]">
                <EyeOff strokeWidth={1.85} className="h-3.5 w-3.5" />
                <span>Encrypted (ERC-7984 &amp; FHEVM)</span>
              </div>
              <ul className="space-y-2">
                {ENCRYPTED_SCOPE.map((item) => (
                  <li key={item} className="flex items-start gap-2.5 text-[13.5px] leading-relaxed text-[#D6DBE5]">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#34D399]" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl bg-[#171C26] border border-white/[0.08] p-4 space-y-2.5">
              <div className="flex items-center gap-2 font-mono text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[#9BA3B4]">
                <Eye strokeWidth={1.85} className="h-3.5 w-3.5" />
                <span>Visible on Sepolia</span>
              </div>
              <ul className="space-y-2">
                {PUBLIC_SCOPE.map((item) => (
                  <li key={item} className="flex items-start gap-2.5 text-[13.5px] leading-relaxed text-[#9BA3B4]">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#9BA3B4]" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* Section 04 */}
        <section
          aria-labelledby="terms-04"
          className="rounded-xl bg-[#12161E] border border-white/[0.08] p-5 sm:p-6 space-y-4"
        >
          <div className="space-y-1.5">
            <span className="font-mono text-[12px] font-semibold uppercase tracking-[0.12em] text-[#E6B23C]">
              04 · Self-Control &amp; Habits
            </span>
            <h2
              id="terms-04"
              className="font-display text-[20px] font-semibold tracking-[-0.015em] text-[#F4F5F7]"
            >
              Responsible Play Principles &amp; Self-Control Tools
            </h2>
            <p className="text-[14.5px] leading-relaxed text-[#9BA3B4]">
              Even in a zero-value testnet sandbox, disciplined controls keep play transparent and
              intentional. Use the built-in client tools at any time:
            </p>
          </div>

          <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {RESPONSIBLE_PRINCIPLES.map((principle, idx) => (
              <li
                key={principle}
                className="rounded-lg bg-[#171C26] border border-white/[0.08] p-3.5 flex items-start gap-3"
              >
                <span className="font-mono-num text-[12px] font-semibold text-[#E6B23C] mt-0.5">
                  0{idx + 1}
                </span>
                <span className="text-[13.5px] leading-relaxed text-[#D6DBE5]">{principle}</span>
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={openPreferences}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C156] px-4 text-[13.5px] font-semibold text-[#0E1117] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
            >
              <SlidersHorizontal strokeWidth={2} className="h-4 w-4" />
              <span>Open Preferences</span>
            </button>

            <button
              type="button"
              onClick={() => openPage('my-bets')}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.1] px-4 text-[13.5px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
            >
              <History strokeWidth={1.85} className="h-4 w-4 text-[#E6B23C]" />
              <span>View My Bets</span>
            </button>

            <button
              type="button"
              onClick={() => openWalletDrawer('wallet')}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] px-4 text-[13.5px] font-medium text-[#D6DBE5] hover:text-[#F4F5F7] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
            >
              <KeyRound strokeWidth={1.85} className="h-4 w-4 text-[#9BA3B4]" />
              <span>Manage Session Key</span>
            </button>
          </div>
        </section>
      </div>

      {/* Footer Note */}
      <footer className="border-t border-white/[0.08] pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[12.5px] text-[#9BA3B4]">
        <span>MIT License · Ethereum Sepolia Testnet ({SEPOLIA_CONTRACTS.chainId}) · No Real-Money Wagering</span>
        <span className="font-mono text-[12px]">Preferences stored locally</span>
      </footer>
    </div>
  );
}

export default TermsPage;
