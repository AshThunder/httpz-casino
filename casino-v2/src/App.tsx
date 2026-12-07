import { lazy, Suspense, useEffect, useRef } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import {
  CiphertextXRayDrawer,
  CommandSearchModal,
  ConnectWalletModal,
  MobileBottomNav,
  PreferencesModal,
  SidebarRail,
  TopUtilityBar,
  VaultWalletDrawer,
} from '@/components/shell';
import { GameRouter } from '@/games/GameRouter';
import { CasinoProvider, useCasino, type InfoPageId } from '@/store/casinoStore';
import { LobbyView } from '@/views/LobbyView';

const AboutPage = lazy(() =>
  import('@/views/AboutPage').then((mod) => ({ default: mod.AboutPage })),
);
const FairnessPage = lazy(() =>
  import('@/views/FairnessPage').then((mod) => ({ default: mod.FairnessPage })),
);
const HelpPage = lazy(() =>
  import('@/views/HelpPage').then((mod) => ({ default: mod.HelpPage })),
);
const MyBetsPage = lazy(() =>
  import('@/views/MyBetsPage').then((mod) => ({ default: mod.MyBetsPage })),
);
const TermsPage = lazy(() =>
  import('@/views/TermsPage').then((mod) => ({ default: mod.TermsPage })),
);

function PageSuspenseFallback() {
  return (
    <div
      role="status"
      aria-label="Loading page"
      className="flex min-h-[320px] w-full items-center justify-center px-6 py-16"
    >
      <div className="flex items-center gap-3 rounded-lg bg-[#12161E] border border-white/[0.08] px-4 py-2.5">
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 rounded-full border-2 border-[#E6B23C]/30 border-t-[#E6B23C] animate-spin"
        />
        <span className="font-mono text-[12px] font-medium tracking-wide text-[#8E95A5]">
          Loading view...
        </span>
      </div>
    </div>
  );
}

function renderInfoPage(page: InfoPageId) {
  switch (page) {
    case 'about':
      return <AboutPage />;
    case 'fairness':
      return <FairnessPage />;
    case 'help':
      return <HelpPage />;
    case 'my-bets':
      return <MyBetsPage />;
    case 'terms':
      return <TermsPage />;
  }
}

function CasinoShellLayout() {
  const {
    activeGameId,
    activePage,
    openPage,
    hotkeysEnabled,
    commandSearchOpen,
    openCommandSearch,
    closeCommandSearch,
    connectModalOpen,
    closeConnectModal,
    preferencesOpen,
    closePreferences,
    walletDrawerOpen,
    closeWalletDrawer,
    xrayDrawerOpen,
    closeXrayDrawer,
    mobileNavOpen,
    closeMobileNav,
    lossLimit,
    sessionNetPnl,
    lossLimitExceeded,
    lossLimitAlertDismissed,
    dismissLossLimitAlert,
    formatCUSDT,
  } = useCasino();

  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (mainRef.current) {
      mainRef.current.scrollTop = 0;
    }
  }, [activeGameId, activePage]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (connectModalOpen) {
          event.preventDefault();
          closeConnectModal();
        } else if (commandSearchOpen) {
          event.preventDefault();
          closeCommandSearch();
        } else if (preferencesOpen) {
          event.preventDefault();
          closePreferences();
        } else if (walletDrawerOpen) {
          event.preventDefault();
          closeWalletDrawer();
        } else if (xrayDrawerOpen) {
          event.preventDefault();
          closeXrayDrawer();
        } else if (mobileNavOpen) {
          event.preventDefault();
          closeMobileNav();
        }
        return;
      }

      if (!hotkeysEnabled) return;

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (commandSearchOpen) {
          closeCommandSearch();
        } else {
          openCommandSearch();
        }
        return;
      }

      if (
        event.key === '/' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !commandSearchOpen
      ) {
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        const isEditable =
          tag === 'input' ||
          tag === 'textarea' ||
          tag === 'select' ||
          Boolean(target?.isContentEditable);
        if (!isEditable) {
          event.preventDefault();
          openCommandSearch();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    hotkeysEnabled,
    commandSearchOpen,
    openCommandSearch,
    closeCommandSearch,
    connectModalOpen,
    closeConnectModal,
    preferencesOpen,
    closePreferences,
    walletDrawerOpen,
    closeWalletDrawer,
    xrayDrawerOpen,
    closeXrayDrawer,
    mobileNavOpen,
    closeMobileNav,
  ]);

  const showLossLimitBanner = lossLimitExceeded && !lossLimitAlertDismissed && lossLimit !== null;

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-[#0B0C0E] text-[#F4F5F7]">
      {/* Persistent Collapsible Left Casino Rail (Desktop) + Slide-Over Drawer (Mobile) */}
      <SidebarRail />

      {/* Main Column: Top Utility Bar + Optional Loss-Limit Strip + Active Viewport */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopUtilityBar />

        {showLossLimitBanner && (
          <div
            role="status"
            aria-live="polite"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#E6B23C]/30 bg-[#1B1710] px-3 sm:px-4 lg:px-5 py-2 text-[12.5px]"
          >
            <div className="flex min-w-0 items-center gap-2 text-[#F4E6C1]">
              <AlertTriangle
                strokeWidth={1.85}
                className="h-3.5 w-3.5 shrink-0 text-[#E6B23C]"
              />
              <p className="min-w-0 leading-snug">
                <span className="font-semibold text-[#F4F5F7]">Session loss limit reached</span>
                <span className="hidden sm:inline text-[#C9BDA0]">
                  {' '}
                  (net {formatCUSDT(sessionNetPnl, { showSign: true })} cUSDT vs{' '}
                  {formatCUSDT(lossLimit)} cUSDT limit). Take a break or update your guardrail.
                </span>
                <span className="sm:hidden font-mono-num text-[#C9BDA0]">
                  {' '}
                  ({formatCUSDT(Math.abs(sessionNetPnl))} / {formatCUSDT(lossLimit)} cUSDT)
                </span>
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => openPage('terms')}
                className="inline-flex h-7 items-center rounded-md bg-[#E6B23C]/15 hover:bg-[#E6B23C]/25 border border-[#E6B23C]/35 px-2.5 text-[11.5px] font-semibold text-[#E6B23C] transition-colors cursor-pointer whitespace-nowrap"
              >
                Terms &amp; Limits
              </button>
              <button
                type="button"
                onClick={dismissLossLimitAlert}
                aria-label="Dismiss loss-limit reminder"
                title="Dismiss reminder"
                className="flex h-7 w-7 items-center justify-center rounded-md text-[#C9BDA0] hover:bg-white/[0.07] hover:text-[#F4F5F7] transition-colors cursor-pointer"
              >
                <X strokeWidth={1.75} className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <main
          ref={mainRef}
          className={
            activeGameId !== null
              ? 'flex-1 min-h-0 overflow-y-auto lg:overflow-hidden lg:flex lg:flex-col bg-[#0B0C0E]'
              : 'flex-1 min-h-0 overflow-y-auto bg-[#0B0C0E]'
          }
        >
          {activeGameId !== null ? (
            <GameRouter gameId={activeGameId} />
          ) : activePage !== null ? (
            <Suspense fallback={<PageSuspenseFallback />}>
              {renderInfoPage(activePage)}
            </Suspense>
          ) : (
            <LobbyView />
          )}
        </main>
      </div>

      {/* Persistent Mobile Bottom Navigation (< md) */}
      <MobileBottomNav />

      {/* Global Overlays */}
      <CommandSearchModal />
      <ConnectWalletModal />
      <VaultWalletDrawer />
      <CiphertextXRayDrawer />
      <PreferencesModal />
    </div>
  );
}

export default function App() {
  return (
    <CasinoProvider>
      <CasinoShellLayout />
    </CasinoProvider>
  );
}
