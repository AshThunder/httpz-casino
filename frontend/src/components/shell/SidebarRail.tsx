import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  BookOpen,
  FileText,
  HelpCircle,
  LayoutGrid,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  ScanEye,
  Shield,
  SlidersHorizontal,
  Star,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  GAME_CATEGORIES,
  GAMES_BY_ID,
  getGamesByCategory,
  type GameId,
  type GameMeta,
} from '@/data/games';
import { useCasino, type InfoPageId } from '@/store/casinoStore';
import { GameIcon } from './GameIcon';

type RailSectionSlot = 'favorites' | 'category';

interface ResourceNavEntry {
  id: InfoPageId | 'preferences';
  label: string;
  icon: LucideIcon;
}

const RESOURCE_ENTRIES: readonly ResourceNavEntry[] = [
  { id: 'my-bets', label: 'My Bets', icon: Receipt },
  { id: 'fairness', label: 'Fairness & Vault', icon: Shield },
  { id: 'help', label: 'Help & Rules', icon: HelpCircle },
  { id: 'about', label: 'About FHE', icon: BookOpen },
  { id: 'terms', label: 'Terms & Limits', icon: FileText },
  { id: 'preferences', label: 'Preferences', icon: SlidersHorizontal },
];

function RailGameItem({
  game,
  active,
  primaryActive,
  staticBar,
  collapsed,
  favorited,
  slot,
  onSelect,
}: {
  game: GameMeta;
  active: boolean;
  primaryActive: boolean;
  staticBar?: boolean;
  collapsed: boolean;
  favorited: boolean;
  slot: RailSectionSlot;
  onSelect: (id: GameId, slot: RailSectionSlot) => void;
}) {
  return (
    <button
      type="button"
      data-rail-item={`${slot}:${game.id}`}
      data-rail-primary={!staticBar && primaryActive ? 'true' : undefined}
      onClick={() => onSelect(game.id, slot)}
      title={collapsed ? `${game.name} (${game.fheType})` : undefined}
      className={[
        'group relative flex w-full items-center rounded-lg text-left transition-colors duration-150 cursor-pointer active:scale-[0.985]',
        collapsed ? 'justify-center h-10 px-0' : 'gap-2.5 h-9 px-2.5',
        active
          ? 'bg-[#1F2533] text-[#F4F5F7]'
          : 'text-[#8E95A5] hover:bg-[#171C26] hover:text-[#F4F5F7]',
      ].join(' ')}
    >
      {/* Active bar: static on mobile drawer, or secondary indicator when game appears in both Favorites & Category */}
      {active && (staticBar || !primaryActive) && (
        <span
          aria-hidden="true"
          className={[
            'pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 rounded-r-sm transition-all duration-200 motion-reduce:transition-none',
            staticBar && primaryActive
              ? 'h-[18px] w-[2.5px] bg-[#E6B23C]'
              : 'h-4 w-[2px] bg-[#E6B23C]/80',
          ].join(' ')}
        />
      )}

      <span
        className={[
          'flex min-w-0 flex-1 items-center',
          collapsed ? 'justify-center' : 'gap-2.5',
        ].join(' ')}
      >
        <GameIcon
          name={game.iconName}
          className={[
            'h-4 w-4 shrink-0 transition-colors duration-150',
            active ? 'text-[#E6B23C]' : 'text-[#8E95A5] group-hover:text-[#F4F5F7]',
          ].join(' ')}
        />
        {!collapsed && (
          <>
            <span className="truncate text-[14px] font-semibold flex-1">{game.name}</span>
            {favorited && (
              <Star
                strokeWidth={1.75}
                className="h-3 w-3 shrink-0 fill-[#E6B23C] text-[#E6B23C] opacity-80"
              />
            )}
          </>
        )}
      </span>
    </button>
  );
}

function RailResourceItem({
  entry,
  active,
  staticBar,
  collapsed,
  onSelect,
}: {
  entry: ResourceNavEntry;
  active: boolean;
  staticBar?: boolean;
  collapsed: boolean;
  onSelect: () => void;
}) {
  const Icon = entry.icon;
  const isPage = entry.id !== 'preferences';

  return (
    <button
      type="button"
      data-rail-item={`resource:${entry.id}`}
      data-rail-primary={!staticBar && isPage && active ? 'true' : undefined}
      onClick={onSelect}
      title={collapsed ? entry.label : undefined}
      aria-current={isPage && active ? 'page' : undefined}
      className={[
        'group relative flex w-full items-center rounded-lg text-left transition-colors duration-150 cursor-pointer active:scale-[0.985]',
        collapsed ? 'justify-center h-9 px-0' : 'gap-2.5 h-8.5 px-2.5',
        active
          ? 'bg-[#1F2533] text-[#F4F5F7]'
          : 'text-[#8E95A5] hover:bg-[#171C26] hover:text-[#F4F5F7]',
      ].join(' ')}
    >
      {staticBar && isPage && active && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 h-[18px] w-[2.5px] rounded-r-sm bg-[#E6B23C]"
        />
      )}
      <span
        className={[
          'flex min-w-0 flex-1 items-center',
          collapsed ? 'justify-center' : 'gap-2.5',
        ].join(' ')}
      >
        <Icon
          strokeWidth={1.75}
          className={[
            'h-4 w-4 shrink-0 transition-colors duration-150',
            active ? 'text-[#E6B23C]' : 'text-[#8E95A5] group-hover:text-[#F4F5F7]',
          ].join(' ')}
        />
        {!collapsed && (
          <span className="truncate text-[13.5px] font-medium flex-1">{entry.label}</span>
        )}
      </span>
    </button>
  );
}

export function SidebarRail() {
  const {
    activeGameId,
    activePage,
    favorites,
    sidebarCollapsed,
    toggleSidebar,
    mobileNavOpen,
    openMobileNav,
    closeMobileNav,
    openLobby,
    openGame,
    openPage,
    openPreferences,
    preferencesOpen,
    openXrayDrawer,
    networkMode,
    xrayFeed,
  } = useCasino();

  const navRef = useRef<HTMLElement | null>(null);
  const hasMeasuredRef = useRef<boolean>(false);
  const [isTabletBand, setIsTabletBand] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 && window.innerWidth < 1024 : false,
  );
  const [preferredSlot, setPreferredSlot] = useState<RailSectionSlot>('category');

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 768px) and (max-width: 1023px)');
    const sync = () => setIsTabletBand(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const effectiveCollapsed = isTabletBand ? true : sidebarCollapsed;
  const [indicator, setIndicator] = useState<{
    top: number;
    height: number;
    visible: boolean;
    animate: boolean;
  }>({
    top: 0,
    height: 18,
    visible: false,
    animate: false,
  });

  const favoriteGames = favorites
    .map((id) => GAMES_BY_ID[id])
    .filter((game): game is GameMeta => Boolean(game));

  const sealedCount = xrayFeed.filter((item) => item.status !== 'verified').length;
  const isLobbyActive = activeGameId === null && activePage === null;

  const isFavoriteActive = activeGameId !== null && favorites.includes(activeGameId);
  const primarySlot: RailSectionSlot =
    isFavoriteActive && preferredSlot === 'favorites' ? 'favorites' : 'category';

  const handleSelectGame = useCallback(
    (id: GameId, slot: RailSectionSlot) => {
      setPreferredSlot(slot);
      openGame(id);
    },
    [openGame],
  );

  const handleSelectResource = useCallback(
    (id: InfoPageId | 'preferences') => {
      if (id === 'preferences') {
        openPreferences();
      } else {
        openPage(id);
      }
    },
    [openPage, openPreferences],
  );

  const handleOpenXrayFromDrawer = useCallback(() => {
    closeMobileNav();
    openXrayDrawer(activeGameId ?? 'all');
  }, [closeMobileNav, openXrayDrawer, activeGameId]);

  const syncActiveBar = useCallback(() => {
    const navEl = navRef.current;
    if (!navEl) return;

    const target = navEl.querySelector<HTMLElement>('[data-rail-primary="true"]');
    if (!target) {
      setIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }

    const navRect = navEl.getBoundingClientRect();
    const itemRect = target.getBoundingClientRect();
    if (navRect.height === 0 || itemRect.height === 0) return;

    const barHeight = 18;
    const top = Math.round(
      itemRect.top - navRect.top + navEl.scrollTop + (itemRect.height - barHeight) / 2,
    );

    const shouldAnimate = hasMeasuredRef.current;
    hasMeasuredRef.current = true;

    setIndicator((prev) =>
      prev.visible && prev.top === top && prev.height === barHeight && prev.animate === shouldAnimate
        ? prev
        : { top, height: barHeight, visible: true, animate: shouldAnimate },
    );
  }, []);

  useLayoutEffect(() => {
    syncActiveBar();

    const navEl = navRef.current;
    if (!navEl || typeof ResizeObserver === 'undefined') return;

    const ro = new ResizeObserver(() => {
      syncActiveBar();
    });
    ro.observe(navEl);
    return () => ro.disconnect();
  }, [syncActiveBar, activeGameId, activePage, sidebarCollapsed, favorites.length, primarySlot]);

  const renderSections = (collapsed: boolean, isMobileDrawer: boolean) => (
    <>
      {/* Primary Lobby */}
      <div className="space-y-1">
        <button
          type="button"
          data-rail-item="lobby"
          data-rail-primary={!isMobileDrawer && isLobbyActive ? 'true' : undefined}
          onClick={openLobby}
          title={collapsed ? 'Lobby' : undefined}
          aria-current={isLobbyActive ? 'page' : undefined}
          className={[
            'group relative flex w-full items-center rounded-lg transition-colors duration-150 cursor-pointer active:scale-[0.985]',
            collapsed ? 'justify-center h-10 px-0' : 'gap-2.5 h-9 px-2.5',
            isLobbyActive
              ? 'bg-[#1F2533] text-[#F4F5F7]'
              : 'text-[#8E95A5] hover:bg-[#171C26] hover:text-[#F4F5F7]',
          ].join(' ')}
        >
          {isMobileDrawer && isLobbyActive && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 h-[18px] w-[2.5px] rounded-r-sm bg-[#E6B23C]"
            />
          )}
          <span
            className={[
              'flex min-w-0 flex-1 items-center',
              collapsed ? 'justify-center' : 'gap-2.5',
            ].join(' ')}
          >
            <LayoutGrid
              strokeWidth={1.75}
              className={[
                'h-4 w-4 shrink-0 transition-colors duration-150',
                isLobbyActive
                  ? 'text-[#E6B23C]'
                  : 'text-[#8E95A5] group-hover:text-[#F4F5F7]',
              ].join(' ')}
            />
            {!collapsed && <span className="text-[14px] font-bold tracking-tight">Lobby</span>}
          </span>
        </button>
      </div>

      {/* Favorites */}
      <div className="space-y-1">
        {!collapsed ? (
          <div className="flex items-center justify-between px-2.5 pb-1">
            <div className="flex items-center gap-1.5 text-[11.5px] font-bold uppercase tracking-[0.08em] text-[#8E95A5]">
              <span>Favorites</span>
            </div>
            <span className="font-mono-num text-[11.5px] font-semibold text-[#7D8596]">
              {favoriteGames.length}
            </span>
          </div>
        ) : (
          <div className="mx-auto my-1 h-px w-6 bg-white/[0.07]" />
        )}

        {favoriteGames.length > 0 ? (
          <div className="space-y-0.5">
            {favoriteGames.map((game) => (
              <RailGameItem
                key={`fav-${game.id}`}
                game={game}
                active={activeGameId === game.id}
                primaryActive={activeGameId === game.id && primarySlot === 'favorites'}
                staticBar={isMobileDrawer}
                collapsed={collapsed}
                favorited
                slot="favorites"
                onSelect={handleSelectGame}
              />
            ))}
          </div>
        ) : (
          !collapsed && (
            <p className="px-2.5 py-1.5 text-[12px] text-[#6F7685]">
              Star any table for quick access.
            </p>
          )
        )}
      </div>

      {/* Category Sections: Originals (7), Classic Tables (7) */}
      {GAME_CATEGORIES.map((category) => {
        const games = getGamesByCategory(category.id);
        return (
          <div key={category.id} className="space-y-1">
            {!collapsed ? (
              <div className="flex items-center justify-between px-2.5 pb-1">
                <span className="text-[11.5px] font-bold uppercase tracking-[0.08em] text-[#8E95A5]">
                  {category.label}
                </span>
                <span className="font-mono-num text-[11.5px] font-semibold text-[#7D8596]">
                  {games.length}
                </span>
              </div>
            ) : (
              <div className="mx-auto my-1 h-px w-6 bg-white/[0.07]" />
            )}
            <div className="space-y-0.5">
              {games.map((game) => (
                <RailGameItem
                  key={game.id}
                  game={game}
                  active={activeGameId === game.id}
                  primaryActive={activeGameId === game.id && primarySlot === 'category'}
                  staticBar={isMobileDrawer}
                  collapsed={collapsed}
                  favorited={favorites.includes(game.id)}
                  slot="category"
                  onSelect={handleSelectGame}
                />
              ))}
            </div>
          </div>
        );
      })}

      {/* Resources Section */}
      <div className="space-y-1 pt-1">
        {!collapsed ? (
          <div className="flex items-center justify-between px-2.5 pb-1 border-t border-white/[0.06] pt-3">
            <span className="text-[11.5px] font-bold uppercase tracking-[0.08em] text-[#7D8596]">
              Resources
            </span>
          </div>
        ) : (
          <div className="mx-auto my-1 h-px w-6 bg-white/[0.07]" />
        )}
        <div className="space-y-0.5">
          {RESOURCE_ENTRIES.map((entry) => {
            const isActive =
              entry.id === 'preferences'
                ? preferencesOpen
                : activeGameId === null && activePage === entry.id;
            return (
              <RailResourceItem
                key={entry.id}
                entry={entry}
                active={isActive}
                staticBar={isMobileDrawer}
                collapsed={collapsed}
                onSelect={() => handleSelectResource(entry.id)}
              />
            );
          })}
        </div>
      </div>
    </>
  );

  return (
    <>
      {/* Desktop Persistent Collapsible Rail (auto-compact 68px icon rail on tablet 768-1023px) */}
      <aside
        aria-label="Casino navigation"
        className={[
          'relative z-30 hidden md:flex h-[100dvh] shrink-0 flex-col bg-[#12161E] border-r border-white/[0.08] transition-[width] duration-200 ease-out select-none',
          effectiveCollapsed ? 'w-[68px]' : 'w-[236px]',
        ].join(' ')}
      >
        {/* Brand Bar */}
        <div
          className={[
            'flex h-[60px] shrink-0 items-center border-b border-white/[0.08]',
            effectiveCollapsed ? 'justify-center px-2' : 'justify-between px-3.5',
          ].join(' ')}
        >
          {!effectiveCollapsed && (
            <button
              type="button"
              onClick={openLobby}
              className="flex items-center gap-2.5 text-left group cursor-pointer focus:outline-none"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#171C26] border border-white/[0.1] group-hover:border-white/[0.18] transition-colors">
                <span className="font-display text-[15px] font-bold tracking-tight text-[#E6B23C]">
                  H
                </span>
              </div>
              <div className="flex flex-col leading-none">
                <span className="font-display text-[16.5px] font-bold tracking-tight text-[#F4F5F7] group-hover:text-white transition-colors">
                  HTTPZ
                </span>
                <span className="mt-0.5 font-mono text-[10.5px] font-semibold tracking-wider text-[#8E95A5]">
                  FHE CASINO
                </span>
              </div>
            </button>
          )}

          <button
            type="button"
            onClick={isTabletBand ? openMobileNav : toggleSidebar}
            aria-label={effectiveCollapsed ? 'Expand navigation rail' : 'Collapse navigation rail'}
            title={effectiveCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#8E95A5] hover:bg-[#1F2533] hover:text-[#F4F5F7] transition-colors cursor-pointer active:scale-95"
          >
            {effectiveCollapsed ? (
              <PanelLeftOpen strokeWidth={1.75} className="h-4 w-4" />
            ) : (
              <PanelLeftClose strokeWidth={1.75} className="h-4 w-4" />
            )}
          </button>
        </div>

        {/* Scrollable Rail Navigation */}
        <nav ref={navRef} className="relative flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {renderSections(effectiveCollapsed, false)}

          {/* Crisp Gliding Matte Gold Active-Rail Accent Bar */}
          <span
            aria-hidden="true"
            style={{
              transform: `translate3d(0, ${indicator.top}px, 0)`,
              height: `${indicator.height}px`,
              opacity: indicator.visible ? 1 : 0,
            }}
            className={[
              'pointer-events-none absolute left-2.5 top-0 z-20 !mt-0 w-[2.5px] rounded-r-sm bg-[#E6B23C] motion-reduce:transition-none',
              indicator.animate
                ? 'transition-[transform,opacity] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]'
                : 'transition-opacity duration-150',
            ].join(' ')}
          />
        </nav>

        {/* Bottom Pinned FHEVM Proof Footer */}
        <div className="shrink-0 border-t border-white/[0.08] p-2.5">
          {effectiveCollapsed ? (
            <button
              type="button"
              onClick={() => openXrayDrawer(activeGameId ?? 'all')}
              title="Ciphertext X-Ray"
              aria-label="Open Ciphertext X-Ray"
              className="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] hover:border-white/[0.16] text-[#8E95A5] hover:text-[#F4F5F7] transition-colors cursor-pointer active:scale-95"
            >
              <ScanEye strokeWidth={1.75} className="h-4 w-4" />
            </button>
          ) : (
            <div className="rounded-lg bg-[#171C26] border border-white/[0.08] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2 px-0.5">
                <span className="truncate text-[12px] font-medium text-[#D6DBE5]">
                  FHEVM Proofs
                </span>
                <span className="font-mono text-[10.5px] text-[#7D8596]">
                  {networkMode === 'sepolia' ? 'Sepolia' : 'Practice'}
                </span>
              </div>

              <button
                type="button"
                onClick={() => openXrayDrawer(activeGameId ?? 'all')}
                className="flex w-full items-center justify-between rounded-md bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.08] hover:border-white/[0.16] px-2.5 py-1.5 text-[12px] font-medium text-[#D6DBE5] hover:text-[#F4F5F7] transition-colors cursor-pointer active:scale-[0.985]"
              >
                <span className="flex items-center gap-1.5 whitespace-nowrap">
                  <ScanEye strokeWidth={1.75} className="h-3.5 w-3.5 text-[#8E95A5]" />
                  <span>Open X-Ray</span>
                </span>
                <span className="font-mono-num text-[11px] text-[#8E95A5]">
                  {sealedCount > 0 ? `${sealedCount} live` : `${xrayFeed.length}`}
                </span>
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Mobile & Tablet Full-Height Slide-Over Navigation Drawer (< lg) */}
      {mobileNavOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Mobile casino navigation"
          className="fixed inset-0 z-50 flex lg:hidden bg-black/65 backdrop-blur-xs animate-backdrop-in"
          onClick={closeMobileNav}
        >
          <aside
            className="flex h-[100dvh] w-[280px] max-w-[86vw] flex-col bg-[#12161E] border-r border-white/[0.08] shadow-[20px_0_56px_rgba(0,0,0,0.65)] select-none animate-drawer-left-in"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Mobile Drawer Brand Header */}
            <div className="flex h-[60px] shrink-0 items-center justify-between border-b border-white/[0.08] px-3.5">
              <button
                type="button"
                onClick={openLobby}
                className="flex items-center gap-2.5 text-left group cursor-pointer focus:outline-none"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#171C26] border border-white/[0.1]">
                  <span className="font-display text-[15px] font-bold tracking-tight text-[#E6B23C]">
                    H
                  </span>
                </div>
                <div className="flex flex-col leading-none">
                  <span className="font-display text-[16.5px] font-bold tracking-tight text-[#F4F5F7]">
                    HTTPZ
                  </span>
                  <span className="mt-0.5 font-mono text-[10.5px] font-semibold tracking-wider text-[#8E95A5]">
                    FHE CASINO
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={closeMobileNav}
                aria-label="Close navigation menu"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#8E95A5] hover:bg-[#1F2533] hover:text-[#F4F5F7] transition-colors cursor-pointer active:scale-95"
              >
                <X strokeWidth={1.75} className="h-4 w-4" />
              </button>
            </div>

            {/* Mobile Scrollable Sections */}
            <nav
              aria-label="Casino sections"
              className="relative flex-1 overflow-y-auto px-2.5 py-3 space-y-4"
            >
              {renderSections(false, true)}
            </nav>

            {/* Mobile Drawer Proof Footer */}
            <div className="shrink-0 border-t border-white/[0.08] p-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))]">
              <div className="rounded-lg bg-[#171C26] border border-white/[0.08] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <span className="truncate text-[12px] font-medium text-[#D6DBE5]">
                    FHEVM Proofs
                  </span>
                  <span className="font-mono text-[10.5px] text-[#7D8596]">
                    {networkMode === 'sepolia' ? 'Sepolia' : 'Practice'}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleOpenXrayFromDrawer}
                  className="flex w-full items-center justify-between rounded-md bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.08] px-2.5 py-2 text-[12.5px] font-medium text-[#D6DBE5] hover:text-[#F4F5F7] transition-colors cursor-pointer active:scale-[0.985]"
                >
                  <span className="flex items-center gap-1.5 whitespace-nowrap">
                    <ScanEye strokeWidth={1.75} className="h-3.5 w-3.5 text-[#8E95A5]" />
                    <span>Open X-Ray</span>
                  </span>
                  <span className="font-mono-num text-[11px] text-[#8E95A5]">
                    {sealedCount > 0 ? `${sealedCount} live` : `${xrayFeed.length}`}
                  </span>
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
