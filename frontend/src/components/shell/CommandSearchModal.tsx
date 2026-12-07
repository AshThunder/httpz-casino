import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Clock,
  CornerDownLeft,
  FileText,
  HelpCircle,
  LayoutGrid,
  Receipt,
  ScanEye,
  Search,
  Shield,
  SlidersHorizontal,
  Star,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import { GAMES, GAMES_BY_ID, type GameId, type GameMeta } from '@/data/games';
import { useCasino } from '@/store/casinoStore';
import { GameIcon } from './GameIcon';

type PaletteItem =
  | { kind: 'game'; game: GameMeta; section: string }
  | {
      kind: 'action';
      id: string;
      section: string;
      label: string;
      subtitle: string;
      keywords: string;
      icon: LucideIcon;
      run: () => void;
    };

export function CommandSearchModal() {
  const {
    commandSearchOpen,
    closeCommandSearch,
    openGame,
    openPage,
    openLobby,
    openConnectModal,
    openWalletDrawer,
    openXrayDrawer,
    openPreferences,
    walletConnected,
    recentGames,
    favorites,
    toggleFavorite,
  } = useCasino();

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (commandSearchOpen) {
      setQuery('');
      setSelectedIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [commandSearchOpen]);

  const items = useMemo<PaletteItem[]>(() => {
    const trimmed = query.trim().toLowerCase();

    const pageActions: PaletteItem[] = [
      {
        kind: 'action',
        id: 'page-my-bets',
        section: 'Pages & Actions',
        label: 'My Bets History',
        subtitle: 'Personal wager log, session PnL, and verified proofs',
        keywords: 'bets history log pnl profit receipts proofs',
        icon: Receipt,
        run: () => openPage('my-bets'),
      },
      {
        kind: 'action',
        id: 'page-fairness',
        section: 'Pages & Actions',
        label: 'Provably Fair & Contracts',
        subtitle: 'Verified Sepolia FHEVM addresses, KMS pipeline, and vault audit',
        keywords: 'fairness contracts sepolia etherscan vault cusdt kms audit verify',
        icon: Shield,
        run: () => openPage('fairness'),
      },
      {
        kind: 'action',
        id: 'page-help',
        section: 'Pages & Actions',
        label: 'Help, Rules & FAQ',
        subtitle: 'Game rules, payout tables, house edge, and FHE troubleshooting',
        keywords: 'help rules faq payouts guide how to play edge rtp support',
        icon: HelpCircle,
        run: () => openPage('help'),
      },
      {
        kind: 'action',
        id: 'page-about',
        section: 'Pages & Actions',
        label: 'About HTTPZ & FHE',
        subtitle: 'How Zama FHEVM keeps cards, dice, and cUSDT balances encrypted',
        keywords: 'about httpz zama fhevm architecture encryption privacy erc7984',
        icon: BookOpen,
        run: () => openPage('about'),
      },
      {
        kind: 'action',
        id: 'page-terms',
        section: 'Pages & Actions',
        label: 'Terms & Loss Limits',
        subtitle: 'Sepolia testnet disclosures and session loss-limit guardrails',
        keywords: 'terms legal limits responsible gaming guardrail testnet disclosure',
        icon: FileText,
        run: () => openPage('terms'),
      },
      {
        kind: 'action',
        id: 'action-preferences',
        section: 'Pages & Actions',
        label: 'Preferences & Audio',
        subtitle: 'SFX volume, ambience, reduced motion, hotkeys, and privacy',
        keywords: 'preferences settings audio volume sound hotkeys motion privacy',
        icon: SlidersHorizontal,
        run: openPreferences,
      },
    ];

    const quickActions: PaletteItem[] = [
      {
        kind: 'action',
        id: 'lobby',
        section: 'Quick Actions',
        label: 'Return to Casino Lobby',
        subtitle: 'Browse all 14 confidential FHE games',
        keywords: 'home floor directory lobby games',
        icon: LayoutGrid,
        run: openLobby,
      },
      ...(!walletConnected
        ? [
            {
              kind: 'action' as const,
              id: 'connect-wallet',
              section: 'Quick Actions',
              label: 'Connect Sepolia Wallet',
              subtitle: 'Link MetaMask, Rabby, Coinbase, or WalletConnect via EIP-6963',
              keywords: 'connect wallet metamask rabby coinbase walletconnect sepolia login sign',
              icon: Wallet,
              run: () => openConnectModal(),
            },
          ]
        : []),
      {
        kind: 'action',
        id: 'wallet',
        section: 'Quick Actions',
        label: 'Open cUSDT Vault & Faucet',
        subtitle: 'Mint +1,000 cUSDT, unshield, or manage Session Key',
        keywords: 'wallet deposit faucet mint shield unshield usdt session key',
        icon: Wallet,
        run: () => openWalletDrawer('deposit'),
      },
      {
        kind: 'action',
        id: 'xray',
        section: 'Quick Actions',
        label: 'Inspect Ciphertext X-Ray',
        subtitle: 'Compare public 0x handles against KMS decrypted values',
        keywords: 'xray inspector handle ciphertext proof decrypt',
        icon: ScanEye,
        run: () => openXrayDrawer('all'),
      },
    ];

    if (!trimmed) {
      const recentList: PaletteItem[] = recentGames
        .slice(0, 4)
        .map((id) => GAMES_BY_ID[id])
        .filter((g): g is GameMeta => Boolean(g))
        .map((game) => ({ kind: 'game', game, section: 'Recent' }));

      const recentSet = new Set(recentGames.slice(0, 4));
      const allRemaining: PaletteItem[] = GAMES.filter((g) => !recentSet.has(g.id)).map(
        (game) => ({
          kind: 'game',
          game,
          section: 'All Tables',
        }),
      );

      return [...recentList, ...allRemaining, ...pageActions, ...quickActions];
    }

    const matchingGames: PaletteItem[] = GAMES.filter((game) => {
      const haystack =
        `${game.name} ${game.shortName} ${game.category} ${game.fheType} ${game.tagline} ${game.contractName}`.toLowerCase();
      return haystack.includes(trimmed);
    }).map((game) => ({ kind: 'game', game, section: 'Matching Tables' }));

    const matchingPages = pageActions.filter(
      (action) =>
        action.kind === 'action' &&
        `${action.label} ${action.subtitle} ${action.keywords}`.toLowerCase().includes(trimmed),
    );

    const matchingQuick = quickActions.filter(
      (action) =>
        action.kind === 'action' &&
        `${action.label} ${action.subtitle} ${action.keywords}`.toLowerCase().includes(trimmed),
    );

    return [...matchingGames, ...matchingPages, ...matchingQuick];
  }, [
    query,
    recentGames,
    openLobby,
    openPage,
    openPreferences,
    openConnectModal,
    openWalletDrawer,
    openXrayDrawer,
    walletConnected,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!commandSearchOpen) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-palette-index="${selectedIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [commandSearchOpen, selectedIndex]);

  useEffect(() => {
    if (!commandSearchOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeCommandSearch();
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelectedIndex((prev) => (items.length > 0 ? (prev + 1) % items.length : 0));
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelectedIndex((prev) =>
          items.length > 0 ? (prev - 1 + items.length) % items.length : 0,
        );
        return;
      }
      if (event.key === 'Enter' && items.length > 0) {
        event.preventDefault();
        const chosen = items[selectedIndex] ?? items[0];
        if (chosen.kind === 'game') {
          openGame(chosen.game.id);
        } else {
          chosen.run();
        }
        closeCommandSearch();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [commandSearchOpen, items, selectedIndex, openGame, closeCommandSearch]);

  if (!commandSearchOpen) return null;

  const handleSelectGame = (gameId: GameId) => {
    openGame(gameId);
    closeCommandSearch();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick search"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 backdrop-blur-sm px-3 pt-[6vh] sm:px-4 sm:pt-[11vh] animate-backdrop-in"
      onClick={closeCommandSearch}
    >
      <div
        className="w-full max-w-[560px] overflow-hidden rounded-xl bg-[#101216] border border-white/[0.1] shadow-[0_24px_64px_rgba(0,0,0,0.68)] animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Row */}
        <div className="flex items-center gap-2.5 sm:gap-3 border-b border-white/[0.07] px-3.5 sm:px-4 py-3 sm:py-3.5">
          <Search strokeWidth={1.75} className="h-4 w-4 shrink-0 text-[#8E95A5]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search games, pages, FHE types, or actions..."
            aria-label="Search games, pages, and actions"
            className="min-w-0 w-full bg-transparent text-[14.5px] sm:text-[15px] text-[#F4F5F7] placeholder:text-[#8E95A5] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8E95A5] hover:bg-[#181C23] hover:text-[#F4F5F7] cursor-pointer"
            >
              <X strokeWidth={1.75} className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={closeCommandSearch}
            className="shrink-0 rounded bg-[#181C23] border border-white/[0.08] px-1.5 py-0.5 font-mono text-[11px] text-[#8E95A5] hover:text-[#F4F5F7] cursor-pointer"
          >
            ESC
          </button>
        </div>

        {/* Results */}
        <div
          ref={listRef}
          className="max-h-[70dvh] sm:max-h-[420px] overflow-y-auto p-2 space-y-1"
        >
          {items.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <p className="text-[15px] font-semibold text-[#F4F5F7]">No matching results found</p>
              <p className="mt-1 text-[13px] text-[#8E95A5]">
                Try searching for Blackjack, Mines, Fairness, Rules, My Bets, or Preferences.
              </p>
            </div>
          ) : (
            items.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              const prevItem = idx > 0 ? items[idx - 1] : null;
              const currentSection = item.section;
              const prevSection = prevItem === null ? null : prevItem.section;
              const showHeader = currentSection !== prevSection;

              return (
                <div
                  key={item.kind === 'game' ? `${item.section}-${item.game.id}` : item.id}
                  data-palette-index={idx}
                >
                  {showHeader && (
                    <div className="flex items-center gap-1.5 px-2.5 pt-2 pb-1 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-[#7D8596]">
                      {currentSection === 'Recent' && (
                        <Clock strokeWidth={1.75} className="h-3 w-3 text-[#7D8596]" />
                      )}
                      <span>{currentSection}</span>
                    </div>
                  )}

                  {item.kind === 'game' ? (
                    <div
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => handleSelectGame(item.game.id)}
                      className={[
                        'flex items-center justify-between gap-2.5 sm:gap-3 rounded-lg px-2.5 py-2 transition-colors cursor-pointer',
                        isSelected
                          ? 'bg-[#181C23] text-[#F4F5F7]'
                          : 'text-[#F4F5F7]/90 hover:bg-[#14171D]',
                      ].join(' ')}
                    >
                      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                        <GameIcon
                          name={item.game.iconName}
                          className={[
                            'h-4 w-4 shrink-0 transition-colors',
                            isSelected ? 'text-[#E6B23C]' : 'text-[#8E95A5]',
                          ].join(' ')}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="truncate text-[14px] font-semibold text-[#F4F5F7]">
                              {item.game.name}
                            </span>
                            <span className="shrink-0 font-mono text-[11px] sm:text-[11.5px] text-[#7D8596]">
                              {item.game.fheType}
                            </span>
                          </div>
                          <p className="truncate text-[12.5px] sm:text-[13px] text-[#8E95A5]">
                            {item.game.tagline}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                        <span className="hidden sm:inline font-mono-num text-[12px] text-[#8E95A5]">
                          {item.game.maxPayout}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFavorite(item.game.id);
                          }}
                          aria-label={`Toggle favorite for ${item.game.name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-white/[0.06] cursor-pointer"
                        >
                          <Star
                            strokeWidth={1.75}
                            className={[
                              'h-3.5 w-3.5',
                              favorites.includes(item.game.id)
                                ? 'fill-[#E6B23C] text-[#E6B23C]'
                                : 'text-[#8E95A5]',
                            ].join(' ')}
                          />
                        </button>
                        <ArrowRight
                          strokeWidth={1.75}
                          className={[
                            'h-3.5 w-3.5 transition-transform',
                            isSelected ? 'text-[#E6B23C] translate-x-0.5' : 'text-[#6F7685]',
                          ].join(' ')}
                        />
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => {
                        item.run();
                        closeCommandSearch();
                      }}
                      className={[
                        'flex w-full items-center justify-between gap-2.5 sm:gap-3 rounded-lg px-2.5 py-2 text-left transition-colors cursor-pointer',
                        isSelected
                          ? 'bg-[#181C23] text-[#F4F5F7]'
                          : 'text-[#F4F5F7]/90 hover:bg-[#14171D]',
                      ].join(' ')}
                    >
                      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                        <span
                          className={[
                            'shrink-0 transition-colors',
                            isSelected ? 'text-[#E6B23C]' : 'text-[#8E95A5]',
                          ].join(' ')}
                        >
                          <item.icon strokeWidth={1.75} className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-[14px] font-semibold text-[#F4F5F7]">
                            {item.label}
                          </div>
                          <div className="truncate text-[12.5px] sm:text-[13px] text-[#8E95A5]">
                            {item.subtitle}
                          </div>
                        </div>
                      </div>
                      <ArrowRight
                        strokeWidth={1.75}
                        className={[
                          'h-3.5 w-3.5 shrink-0 transition-transform',
                          isSelected ? 'text-[#E6B23C] translate-x-0.5' : 'text-[#6F7685]',
                        ].join(' ')}
                      />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer Keyboard Hints */}
        <div className="flex items-center justify-between gap-2 border-t border-white/[0.07] bg-[#0D0F14] px-3.5 sm:px-4 py-2 text-[12px] text-[#8E95A5]">
          <div className="hidden sm:flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded bg-[#181C23] border border-white/[0.07] px-1.5 py-0.5 font-mono text-[11px]">
                ↑↓
              </kbd>
              <span>Navigate</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="inline-flex items-center rounded bg-[#181C23] border border-white/[0.07] px-1.5 py-0.5 font-mono text-[11px]">
                <CornerDownLeft strokeWidth={2} className="h-2.5 w-2.5" />
              </kbd>
              <span>Open</span>
            </span>
          </div>
          <span className="font-mono text-[11px] text-[#7D8596] ml-auto">
            14 tables · 6 pages &amp; actions indexed
          </span>
        </div>
      </div>
    </div>
  );
}
