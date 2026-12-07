import { LayoutGrid, Menu, Receipt, Search, Wallet } from 'lucide-react';
import { useCasino } from '@/store/casinoStore';

export function MobileBottomNav() {
  const {
    activeGameId,
    activePage,
    commandSearchOpen,
    connectModalOpen,
    walletDrawerOpen,
    mobileNavOpen,
    walletConnected,
    networkMode,
    wrongNetwork,
    operatorApproved,
    sepoliaBalance,
    openLobby,
    openCommandSearch,
    openWalletDrawer,
    openPage,
    toggleMobileNav,
  } = useCasino();

  const overlayActive = commandSearchOpen || connectModalOpen || walletDrawerOpen || mobileNavOpen;
  const walletNeedsAttention =
    walletConnected &&
    networkMode === 'sepolia' &&
    (wrongNetwork || sepoliaBalance <= 0 || !operatorApproved);

  const items = [
    {
      id: 'lobby',
      label: 'Lobby',
      icon: LayoutGrid,
      active: !overlayActive && activeGameId === null && activePage === null,
      isRoute: true,
      onClick: openLobby,
    },
    {
      id: 'search',
      label: 'Search',
      icon: Search,
      active: commandSearchOpen,
      isRoute: false,
      onClick: openCommandSearch,
    },
    {
      id: 'wallet',
      label: walletConnected ? 'Vault' : 'Wallet',
      icon: Wallet,
      active: walletDrawerOpen || connectModalOpen,
      isRoute: false,
      badge: walletNeedsAttention ? (wrongNetwork ? 'amber' : 'gold') : null,
      onClick: () => openWalletDrawer('deposit'),
    },
    {
      id: 'my-bets',
      label: 'My Bets',
      icon: Receipt,
      active: !overlayActive && activeGameId === null && activePage === 'my-bets',
      isRoute: true,
      onClick: () => openPage('my-bets'),
    },
    {
      id: 'menu',
      label: 'Menu',
      icon: Menu,
      active: mobileNavOpen,
      isRoute: false,
      onClick: toggleMobileNav,
    },
  ] as const;

  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-30 md:hidden bg-[#12161E]/96 backdrop-blur-md border-t border-white/[0.08] pb-[env(safe-area-inset-bottom)] select-none"
    >
      <div className="grid h-[58px] grid-cols-5 items-stretch px-1">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              aria-current={item.isRoute && item.active ? 'page' : undefined}
              aria-label={item.label}
              className={[
                'relative flex flex-col items-center justify-center gap-1 rounded-lg transition-colors cursor-pointer active:scale-[0.96]',
                item.active
                  ? 'text-[#E6B23C]'
                  : 'text-[#8E95A5] hover:text-[#F4F5F7]',
              ].join(' ')}
            >
              {item.active && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 h-[2px] w-6 rounded-b-full bg-[#E6B23C]"
                />
              )}
              <span className="relative">
                <Icon
                  strokeWidth={item.active ? 2 : 1.75}
                  className="h-[18px] w-[18px] shrink-0"
                />
                {'badge' in item && item.badge && (
                  <span
                    aria-hidden="true"
                    className={[
                      'absolute -right-1 -top-0.5 h-2 w-2 rounded-full border border-[#12161E]',
                      item.badge === 'amber' ? 'bg-[#F59E0B]' : 'bg-[#E6B23C]',
                    ].join(' ')}
                  />
                )}
              </span>
              <span className="text-[10.5px] font-semibold leading-none tracking-tight whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
