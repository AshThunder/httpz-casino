import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  Eye,
  EyeOff,
  FileText,
  Headphones,
  HelpCircle,
  Loader2,
  Lock,
  Menu,
  Receipt,
  ScanEye,
  Search,
  Settings,
  Shield,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { isAmbienceEnabled, setAmbienceEnabled } from '@/lib/audio';
import { useActiveFheRun } from '@/lib/fhe/fheTelemetry';
import { OdometerNumber } from '@/components/ui/OdometerNumber';
import { truncateHex, useCasino, type InfoPageId } from '@/store/casinoStore';

interface HeaderResourceItem {
  id: InfoPageId | 'preferences';
  label: string;
  caption: string;
  icon: LucideIcon;
}

const HEADER_RESOURCE_ITEMS: readonly HeaderResourceItem[] = [
  { id: 'my-bets', label: 'My Bets', caption: 'Wager & payout ledger', icon: Receipt },
  { id: 'fairness', label: 'Fairness & Vault', caption: 'Sepolia contracts & KMS proofs', icon: Shield },
  { id: 'help', label: 'Help & Rules', caption: '14-game guides & payouts', icon: HelpCircle },
  { id: 'about', label: 'About FHE', caption: 'Zero House Sight architecture', icon: BookOpen },
  { id: 'terms', label: 'Terms & Limits', caption: 'Session caps & legal', icon: FileText },
  { id: 'preferences', label: 'Preferences', caption: 'Audio, hotkeys & motion', icon: SlidersHorizontal },
];

export function TopUtilityBar() {
  const {
    balance,
    balanceHidden,
    toggleBalanceHidden,
    balanceDecrypted,
    balanceDecrypting,
    revealEncryptedBalance,
    walletConnected,
    walletKind,
    inbuiltBackedUp,
    walletAddress,
    wrongNetwork,
    switchingNetwork,
    switchToSepolia,
    operatorApproved,
    sepoliaBalance,
    cusdtBalanceHandle,
    walletMode,
    sessionActive,
    sessionAddress,
    networkMode,
    setNetworkMode,
    soundOn,
    toggleSound,
    playSfx,
    activeGameId,
    activePage,
    xrayFeed,
    mobileNavOpen,
    toggleMobileNav,
    openLobby,
    openPage,
    openCommandSearch,
    openConnectModal,
    openWalletDrawer,
    openXrayDrawer,
    openPreferences,
    preferencesOpen,
  } = useCasino();

  const [ambienceOn, setAmbienceOn] = useState<boolean>(() => isAmbienceEnabled());
  const [resourcesOpen, setResourcesOpen] = useState<boolean>(false);
  const resourcesRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!resourcesOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (resourcesRef.current && !resourcesRef.current.contains(e.target as Node)) {
        setResourcesOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setResourcesOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [resourcesOpen]);

  const activeResourceItem = HEADER_RESOURCE_ITEMS.find((item) =>
    item.id === 'preferences'
      ? false
      : activeGameId === null && activePage === item.id,
  );

  const handleSelectResource = useCallback(
    (id: InfoPageId | 'preferences') => {
      setResourcesOpen(false);
      if (id === 'preferences') {
        openPreferences();
      } else {
        openPage(id);
      }
      playSfx('click');
    },
    [openPage, openPreferences, playSfx],
  );
  const isMac =
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
  const shortcutLabel = isMac ? '⌘K' : 'Ctrl K';

  const handleToggleAmbience = useCallback(() => {
    const next = !ambienceOn;
    setAmbienceEnabled(next);
    setAmbienceOn(next);
    playSfx('toggle');
  }, [ambienceOn, playSfx]);

  const activeFheRun = useActiveFheRun();
  const fheComputing = Boolean(activeFheRun && activeFheRun.status === 'working');
  const sealedCount = xrayFeed.filter((item) => item.status !== 'verified').length;
  const isSepoliaActive = walletConnected && networkMode === 'sepolia';
  const isInbuilt = walletConnected && walletKind === 'inbuilt';
  const isSessionLive = walletConnected && walletKind === 'external' && walletMode === 'session' && sessionActive;
  const shortSessionPrefix = sessionAddress ? sessionAddress.slice(0, 6) : '';
  const hasSealedCusdtHandle =
    Boolean(cusdtBalanceHandle) && !/^0x0+$/.test(cusdtBalanceHandle);
  const hasCusdtFunded = sepoliaBalance > 0 || (!balanceDecrypted && hasSealedCusdtHandle);
  const setupIncomplete = isSepoliaActive && !wrongNetwork && (!hasCusdtFunded || !operatorApproved);

  const accountChipTitle = wrongNetwork
    ? 'Wrong network connected. Click to switch to Sepolia.'
    : isInbuilt
      ? `Inbuilt gas-free wallet (${truncateHex(walletAddress ?? '', 6, 4)})${inbuiltBackedUp ? '' : ' · Back up private key'}`
      : isSessionLive
        ? `Zero-popup session key active (${shortSessionPrefix})`
        : `Connected direct EOA (${truncateHex(walletAddress ?? '', 6, 4)})`;

  return (
    <header className="sticky top-0 z-40 flex h-[60px] w-full shrink-0 items-center justify-between gap-1.5 sm:gap-2.5 lg:gap-3 bg-[#12161E] border-b border-white/[0.08] px-2.5 sm:px-3.5 lg:px-5">
      {/* Left: Mobile Menu + Compact Mark (< md) | Quick Search + Desktop Resources Dropdown (lg+) */}
      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink-0">
        {/* Mobile Hamburger (< md) */}
        <button
          type="button"
          onClick={toggleMobileNav}
          aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileNavOpen}
          className="flex md:hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] hover:border-white/[0.16] text-[#D6DBE5] hover:text-[#F4F5F7] transition-colors cursor-pointer active:scale-95"
        >
          <Menu strokeWidth={1.85} className="h-4 w-4" />
        </button>

        {/* Compact Mobile Brand Mark (sm only, between 640px and 767px) */}
        <button
          type="button"
          onClick={openLobby}
          aria-label="HTTPZ Lobby"
          title="Return to HTTPZ Lobby"
          className="hidden sm:inline-flex md:hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.1] hover:border-white/[0.18] transition-colors cursor-pointer active:scale-95"
        >
          <span className="font-display text-[15px] font-bold tracking-tight text-[#E6B23C]">
            H
          </span>
        </button>

        {/* Desktop / Tablet Search Trigger (md+) */}
        <button
          type="button"
          onClick={openCommandSearch}
          aria-label="Search 14 games and pages"
          title={`Search games & pages (${shortcutLabel})`}
          className="hidden md:flex group h-9 w-9 lg:w-[172px] xl:w-[214px] items-center justify-center lg:justify-between gap-2 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] hover:border-white/[0.16] px-0 lg:px-3 text-[13.5px] font-medium text-[#9BA3B4] transition-colors cursor-pointer shrink-0"
        >
          <span className="flex items-center gap-2 min-w-0">
            <Search
              strokeWidth={1.75}
              className="h-3.5 w-3.5 shrink-0 text-[#8E95A5] group-hover:text-[#F4F5F7]"
            />
            <span className="hidden lg:inline truncate group-hover:text-[#F4F5F7] transition-colors">
              Search 14 games...
            </span>
          </span>
          <kbd className="hidden xl:inline-flex shrink-0 items-center rounded bg-[#1F2533] border border-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#8E95A5] whitespace-nowrap">
            {shortcutLabel}
          </kbd>
        </button>

        {/* Desktop Resources Dropdown (lg+) */}
        <div ref={resourcesRef} className="relative hidden lg:block shrink-0">
          <button
            type="button"
            onClick={() => {
              setResourcesOpen((prev) => !prev);
              playSfx('toggle');
            }}
            aria-haspopup="menu"
            aria-expanded={resourcesOpen}
            className={[
              'flex h-9 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]',
              resourcesOpen || activeResourceItem
                ? 'bg-[#1F2533] border-[#E6B23C]/45 text-[#F4F5F7]'
                : 'bg-[#171C26] hover:bg-[#1F2533] border-white/[0.08] hover:border-white/[0.16] text-[#D6DBE5] hover:text-[#F4F5F7]',
            ].join(' ')}
          >
            <BookOpen
              strokeWidth={1.75}
              className={[
                'h-3.5 w-3.5 shrink-0',
                resourcesOpen || activeResourceItem ? 'text-[#E6B23C]' : 'text-[#8E95A5]',
              ].join(' ')}
            />
            <span>{activeResourceItem ? activeResourceItem.label : 'Resources'}</span>
            <ChevronDown
              strokeWidth={2}
              className={[
                'h-3.5 w-3.5 text-[#8E95A5] transition-transform duration-150',
                resourcesOpen ? 'rotate-180 text-[#E6B23C]' : '',
              ].join(' ')}
            />
          </button>

          {resourcesOpen && (
            <div
              role="menu"
              aria-label="Casino resources"
              className="absolute left-0 top-[calc(100%+8px)] z-50 w-[264px] rounded-xl bg-[#131720] border border-white/[0.11] p-1.5 shadow-[0_18px_48px_rgba(0,0,0,0.65)] animate-modal-in"
            >
              <div className="px-2.5 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.09em] text-[#7D8596]">
                Resources &amp; Verification
              </div>
              <div className="space-y-0.5">
                {HEADER_RESOURCE_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive =
                    item.id === 'preferences'
                      ? preferencesOpen
                      : activeGameId === null && activePage === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      onClick={() => handleSelectResource(item.id)}
                      className={[
                        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors cursor-pointer',
                        isActive
                          ? 'bg-[#1F2533] text-[#F4F5F7]'
                          : 'text-[#D6DBE5] hover:bg-[#1A202D] hover:text-[#F4F5F7]',
                      ].join(' ')}
                    >
                      <div
                        className={[
                          'flex h-7 w-7 shrink-0 items-center justify-center rounded-md border',
                          isActive
                            ? 'bg-[#252D3E] border-[#E6B23C]/40 text-[#E6B23C]'
                            : 'bg-[#171C26] border-white/[0.07] text-[#8E95A5]',
                        ].join(' ')}
                      >
                        <Icon strokeWidth={1.75} className="h-3.5 w-3.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-semibold leading-tight">
                          {item.label}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] font-medium text-[#858E9F]">
                          {item.caption}
                        </div>
                      </div>
                      {isActive && (
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#E6B23C]"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Center: Honest 2-State Architectural Balance & Wallet Bar */}
      <div className="flex min-w-0 items-center justify-center shrink-0">
        {isSepoliaActive && wrongNetwork ? (
          /* Wrong Network State */
          <div className="flex items-center gap-1.5 sm:gap-2 rounded-lg bg-[#241B0C] border border-[#F59E0B]/40 p-0.5 pl-2.5 sm:p-1 sm:pl-3 max-w-full">
            <div className="flex items-center gap-1.5 text-[#FCD34D] whitespace-nowrap">
              <AlertTriangle strokeWidth={2} className="h-3.5 w-3.5 shrink-0" />
              <span className="text-[12px] sm:text-[13px] font-semibold">
                <span className="sm:hidden">Wrong Net</span>
                <span className="hidden sm:inline">Wrong Network</span>
              </span>
            </div>
            <button
              type="button"
              disabled={switchingNetwork}
              onClick={() => void switchToSepolia()}
              className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-[#E6B23C] hover:bg-[#F0C156] disabled:opacity-60 px-2.5 sm:px-3 text-[12px] sm:text-[13px] font-bold text-[#0E1117] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
            >
              {switchingNetwork && <Loader2 strokeWidth={2.2} className="h-3.5 w-3.5 animate-spin" />}
              <span className="sm:hidden">{switchingNetwork ? 'Wait...' : 'Sepolia'}</span>
              <span className="hidden sm:inline">
                {switchingNetwork ? 'Switching...' : 'Switch to Sepolia'}
              </span>
            </button>
          </div>
        ) : isSepoliaActive && !balanceDecrypted ? (
          /* Connected on Sepolia: True ERC-7984 Encrypted (Unrevealed) State */
          <div className="flex items-center gap-1 rounded-lg bg-[#171C26] border border-[#E6B23C]/22 p-0.5 pl-2 sm:p-1 sm:pl-3 max-w-full shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
            <span className="hidden sm:inline font-mono text-[11px] font-semibold text-[#9BA3B4] whitespace-nowrap pr-1">
              cUSDT
            </span>

            <button
              type="button"
              disabled={balanceDecrypting}
              onClick={() => void revealEncryptedBalance()}
              title="Sign EIP-712 userDecrypt request to reveal your cUSDT balance locally"
              className="flex h-7 items-center gap-1.5 rounded-md border border-[#E6B23C]/32 bg-[#E6B23C]/10 hover:bg-[#E6B23C]/18 px-2 sm:px-2.5 text-[12px] sm:text-[12.5px] font-semibold text-[#F5CC6A] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              {balanceDecrypting ? (
                <Loader2 strokeWidth={2.2} className="h-3 w-3 animate-spin" />
              ) : (
                <Lock strokeWidth={2} className="h-3 w-3" />
              )}
              <span className="sm:hidden">{balanceDecrypting ? 'Decrypt...' : 'Reveal'}</span>
              <span className="hidden sm:inline">
                {balanceDecrypting ? 'Decrypting...' : 'Encrypted · Reveal'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => openWalletDrawer('deposit')}
              className="relative flex h-7 shrink-0 items-center gap-1 sm:gap-1.5 rounded-md bg-gradient-to-b from-[#F0C156] to-[#DDA42C] hover:from-[#F6CC6B] hover:to-[#E5AE37] px-2 sm:px-3 text-[12px] sm:text-[13px] font-bold text-[#0E1117] transition-all cursor-pointer whitespace-nowrap active:scale-[0.98]"
            >
              <Wallet strokeWidth={2.1} className="h-3.5 w-3.5 shrink-0" />
              <span>Vault</span>
              {setupIncomplete && (
                <span
                  aria-label="Setup steps pending"
                  className="h-1.5 w-1.5 rounded-full bg-[#0E1117]"
                />
              )}
            </button>
          </div>
        ) : (
          /* Disconnected Practice State OR Connected Revealed State */
          <div className="flex items-center gap-0.5 sm:gap-1 rounded-lg bg-[#171C26] border border-white/[0.09] p-0.5 pl-2 sm:p-1 sm:pl-3 max-w-full shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
            <button
              type="button"
              onClick={() => openWalletDrawer('deposit')}
              title={
                isSepoliaActive
                  ? 'Open Confidential Vault'
                  : 'Practice bankroll · Click to open faucet or add chips'
              }
              className="flex items-center gap-1.5 sm:gap-2 pr-0.5 sm:pr-1 min-w-0 cursor-pointer rounded-md hover:opacity-90 transition-opacity"
            >
              {!isSepoliaActive && (
                <span className="hidden sm:inline-flex items-center rounded bg-[#222938] border border-white/[0.08] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[#B8C0D0] whitespace-nowrap">
                  Practice
                </span>
              )}

              {balanceHidden ? (
                <span
                  className="font-mono-num text-[13.5px] sm:text-[15px] font-bold tracking-tight text-[#F4F5F7] min-w-[54px] sm:min-w-[74px] text-right whitespace-nowrap"
                  aria-label="Confidential USDT balance hidden"
                >
                  ••••••
                </span>
              ) : (
                <OdometerNumber
                  value={balance}
                  decimals={2}
                  aria-label={isSepoliaActive ? 'Confidential USDT balance' : 'Practice cUSDT balance'}
                  className="text-[13.5px] sm:text-[15px] font-bold tracking-tight text-[#F4F5F7] sm:min-w-[72px] text-right whitespace-nowrap"
                />
              )}

              <span className="hidden sm:inline font-mono text-[10.5px] lg:text-[11px] font-semibold text-[#8E95A5] whitespace-nowrap">
                cUSDT
              </span>
            </button>

            <button
              type="button"
              onClick={toggleBalanceHidden}
              aria-label={balanceHidden ? 'Show balance' : 'Hide balance'}
              title={balanceHidden ? 'Show balance' : 'Hide balance'}
              className="flex h-7 w-6 sm:w-7 shrink-0 items-center justify-center rounded-md text-[#8E95A5] hover:bg-white/[0.06] hover:text-[#F4F5F7] transition-colors cursor-pointer"
            >
              {balanceHidden ? (
                <EyeOff strokeWidth={1.75} className="h-3.5 w-3.5" />
              ) : (
                <Eye strokeWidth={1.75} className="h-3.5 w-3.5" />
              )}
            </button>

            {walletConnected ? (
              <button
                type="button"
                onClick={() => openWalletDrawer('deposit')}
                className="relative flex h-7 shrink-0 items-center gap-1 sm:gap-1.5 rounded-md bg-gradient-to-b from-[#F0C156] to-[#DDA42C] hover:from-[#F6CC6B] hover:to-[#E5AE37] px-2 sm:px-3 text-[12px] sm:text-[13px] font-bold text-[#0E1117] transition-all cursor-pointer whitespace-nowrap active:scale-[0.98]"
              >
                <Wallet strokeWidth={2.1} className="h-3.5 w-3.5 shrink-0" />
                <span>Vault</span>
                {setupIncomplete && (
                  <span
                    aria-label="Setup steps pending"
                    className="h-1.5 w-1.5 rounded-full bg-[#0E1117]"
                  />
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openConnectModal()}
                className="flex h-7 shrink-0 items-center gap-1 sm:gap-1.5 rounded-md bg-gradient-to-b from-[#F0C156] to-[#DDA42C] hover:from-[#F6CC6B] hover:to-[#E5AE37] px-2 sm:px-3 text-[12px] sm:text-[13px] font-bold text-[#0E1117] shadow-[inset_0_1px_0_rgba(255,244,205,0.5)] transition-all cursor-pointer whitespace-nowrap active:scale-[0.98]"
              >
                <Wallet strokeWidth={2.1} className="h-3.5 w-3.5 shrink-0" />
                <span className="lg:hidden">Connect</span>
                <span className="hidden lg:inline">Connect Wallet</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Right: Monochrome Network Toggle, X-Ray, Audio, Ambience, Preferences, Connected Account Chip */}
      <div className="flex items-center justify-end gap-1.5 shrink-0">
        {/* Sepolia / Practice Segmented Control */}
        <div
          role="group"
          aria-label="Network mode"
          className="hidden xl:flex items-center rounded-lg bg-[#171C26] border border-white/[0.08] p-0.5 shrink-0"
        >
          <button
            type="button"
            onClick={() => setNetworkMode('sepolia')}
            className={[
              'rounded-md px-2.5 py-1 text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap',
              isSepoliaActive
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
              'rounded-md px-2.5 py-1 text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap',
              !isSepoliaActive
                ? 'bg-[#252C3B] text-[#F4F5F7]'
                : 'text-[#8E95A5] hover:text-[#F4F5F7]',
            ].join(' ')}
          >
            Practice
          </button>
        </div>

        {/* X-Ray Button (hidden on < sm phones so 360px header breathes cleanly) */}
        <button
          type="button"
          onClick={() => openXrayDrawer(activeGameId ?? 'all')}
          title={
            fheComputing && activeFheRun
              ? `Live FHEVM: ${activeFheRun.message}`
              : 'Open Ciphertext X-Ray'
          }
          aria-label="Open Ciphertext X-Ray"
          className={[
            'hidden sm:flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]',
            fheComputing
              ? 'bg-[#211C10] hover:bg-[#2B2414] border-[#E6B23C]/55 text-[#F8D678]'
              : 'bg-[#171C26] hover:bg-[#1F2533] border-white/[0.08] hover:border-white/[0.16] text-[#E2E6EE] hover:text-[#F4F5F7]',
          ].join(' ')}
        >
          {fheComputing ? (
            <span
              aria-hidden="true"
              className="h-2 w-2 rounded-full bg-[#E6B23C] animate-pulse shrink-0"
            />
          ) : (
            <ScanEye strokeWidth={1.75} className="h-3.5 w-3.5 text-[#9BA3B4]" />
          )}
          <span className="hidden xl:inline">{fheComputing ? 'FHE Live' : 'X-Ray'}</span>
          <span
            className={[
              'font-mono-num text-[12px] font-bold',
              fheComputing ? 'text-[#E6B23C]' : 'text-[#9BA3B4]',
            ].join(' ')}
          >
            {fheComputing ? '•••' : sealedCount > 0 ? `${sealedCount} live` : xrayFeed.length}
          </span>
        </button>

        {/* Sound Mute Toggle (always visible, symmetric to mobile hamburger on < sm) */}
        <button
          type="button"
          onClick={toggleSound}
          aria-label={soundOn ? 'Mute sound effects' : 'Enable sound effects'}
          aria-pressed={soundOn}
          title={soundOn ? 'Sound on' : 'Sound muted'}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] hover:border-white/[0.16] text-[#8E95A5] hover:text-[#F4F5F7] transition-colors cursor-pointer active:scale-[0.98]"
        >
          {soundOn ? (
            <Volume2 strokeWidth={1.75} className="h-4 w-4 text-[#F4F5F7]" />
          ) : (
            <VolumeX strokeWidth={1.75} className="h-4 w-4 text-[#8E95A5]" />
          )}
        </button>

        {/* Lounge Ambience Toggle */}
        <button
          type="button"
          onClick={handleToggleAmbience}
          aria-label={ambienceOn ? 'Disable lounge ambience' : 'Enable lounge ambience'}
          aria-pressed={ambienceOn}
          title={ambienceOn ? 'Lounge ambience on' : 'Lounge ambience off'}
          className={[
            'hidden lg:flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors cursor-pointer active:scale-[0.98]',
            ambienceOn
              ? 'bg-[#222938] border-white/[0.16] text-[#F4F5F7]'
              : 'bg-[#171C26] hover:bg-[#1F2533] border-white/[0.08] hover:border-white/[0.16] text-[#8E95A5] hover:text-[#F4F5F7]',
          ].join(' ')}
        >
          <Headphones strokeWidth={1.75} className="h-4 w-4" />
        </button>

        {/* Preferences Gear Toggle */}
        <button
          type="button"
          onClick={openPreferences}
          aria-label="Open preferences"
          aria-pressed={preferencesOpen}
          title="Preferences & audio"
          className={[
            'hidden sm:flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors cursor-pointer active:scale-[0.98]',
            preferencesOpen
              ? 'bg-[#222938] border-[#E6B23C]/40 text-[#E6B23C]'
              : 'bg-[#171C26] hover:bg-[#1F2533] border-white/[0.08] hover:border-white/[0.16] text-[#8E95A5] hover:text-[#F4F5F7]',
          ].join(' ')}
        >
          <Settings strokeWidth={1.75} className="h-4 w-4" />
        </button>

        {/* Connected Account / Signer Chip (rendered ONLY when a real wallet is connected) */}
        {walletConnected && walletAddress && (
          <button
            type="button"
            onClick={() => openWalletDrawer('wallet')}
            title={accountChipTitle}
            className={[
              'hidden lg:flex h-9 items-center gap-2 rounded-lg border px-3 text-[12.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]',
              wrongNetwork
                ? 'bg-[#241B0C] hover:bg-[#2E220F] border-[#F59E0B]/45 text-[#FCD34D]'
                : isSessionLive
                  ? 'bg-[#1A1F2B] hover:bg-[#222838] border-[#E6B23C]/38 hover:border-[#E6B23C]/58 text-[#F4F5F7]'
                  : 'bg-[#171C26] hover:bg-[#1F2533] border-white/[0.12] hover:border-white/[0.2] text-[#E2E6EE]',
            ].join(' ')}
          >
            <span
              aria-hidden="true"
              className={[
                'h-[6px] w-[6px] shrink-0 rounded-full',
                wrongNetwork
                  ? 'bg-[#F59E0B]'
                  : isSessionLive
                    ? 'bg-[#E6B23C]'
                    : 'bg-[#34D399]',
              ].join(' ')}
            />
            {wrongNetwork ? (
              <span className="font-mono text-[11.5px] font-bold">Wrong Chain</span>
            ) : isInbuilt ? (
              <span className="flex items-center gap-1.5 font-bold text-[#F4F5F7]">
                <span className="text-[#8EE0C0] font-mono text-[10.5px] uppercase tracking-wider">
                  Free
                </span>
                <span aria-hidden="true" className="text-white/25">
                  ·
                </span>
                <span className="font-mono text-[12px] font-bold text-[#F4F5F7]">
                  {truncateHex(walletAddress, 6, 4)}
                </span>
                {!inbuiltBackedUp && (
                  <span
                    aria-label="Private key backup recommended"
                    className="h-1.5 w-1.5 rounded-full bg-[#E6B23C]"
                  />
                )}
              </span>
            ) : isSessionLive ? (
              <span className="flex items-center gap-1.5 font-bold text-[#F4F5F7]">
                <span>Session</span>
                <span aria-hidden="true" className="text-white/30">
                  ·
                </span>
                <span className="font-mono text-[12px] font-bold text-[#F4F5F7]">
                  {shortSessionPrefix}
                </span>
              </span>
            ) : (
              <span className="font-mono text-[12px] font-semibold text-[#E2E6EE]">
                {truncateHex(walletAddress, 6, 4)}
              </span>
            )}
          </button>
        )}
      </div>
    </header>
  );
}
