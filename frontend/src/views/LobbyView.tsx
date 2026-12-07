import { useMemo, useState } from 'react';
import { Clock, ExternalLink, Search, Star, X } from 'lucide-react';
import { GAMES, getGameById, type GameCategory, type GameMeta } from '@/data/games';
import { GameIcon } from '@/components/shell';
import { HeroBanner } from '@/components/lobby/HeroBanner';
import { GamePosterCard } from '@/components/lobby/GamePosterCard';
import { LiveSalonTape } from '@/components/lobby/LiveSalonTape';
import {
  SEPOLIA_CONTRACTS,
  truncateHex,
  useCasino,
  type InfoPageId,
} from '@/store/casinoStore';

type LobbyTab = 'all' | GameCategory | 'favorites';

export function LobbyView() {
  const {
    openGame,
    openPage,
    openPreferences,
    isFavorite,
    toggleFavorite,
    favorites,
    recentGames,
  } = useCasino();
  const [activeTab, setActiveTab] = useState<LobbyTab>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const counts = useMemo(() => {
    let originals = 0;
    let tables = 0;
    for (const game of GAMES) {
      if (game.category === 'originals') originals += 1;
      else if (game.category === 'tables') tables += 1;
    }
    return {
      all: GAMES.length,
      originals,
      tables,
      favorites: favorites.length,
    };
  }, [favorites.length]);

  const recentGameList = useMemo<GameMeta[]>(() => {
    const resolved: GameMeta[] = [];
    for (const id of recentGames) {
      const meta = getGameById(id);
      if (meta) resolved.push(meta);
    }
    return resolved.slice(0, 6);
  }, [recentGames]);

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return GAMES.filter((game) => {
      if (activeTab === 'favorites' && !favorites.includes(game.id)) {
        return false;
      }
      if (activeTab !== 'all' && activeTab !== 'favorites' && game.category !== activeTab) {
        return false;
      }
      if (!q) return true;
      return (
        game.name.toLowerCase().includes(q) ||
        game.shortName.toLowerCase().includes(q) ||
        game.fheType.toLowerCase().includes(q) ||
        game.tagline.toLowerCase().includes(q) ||
        game.category.toLowerCase().includes(q)
      );
    });
  }, [activeTab, favorites, searchQuery]);

  const tabs: readonly { id: LobbyTab; label: string; count: number; isFavoriteTab?: boolean }[] = [
    { id: 'all', label: 'All Games', count: counts.all },
    { id: 'originals', label: 'Originals', count: counts.originals },
    { id: 'tables', label: 'Classic Tables', count: counts.tables },
    { id: 'favorites', label: 'Favorites', count: counts.favorites, isFavoriteTab: true },
  ];

  const resetFilters = () => {
    setActiveTab('all');
    setSearchQuery('');
  };

  return (
    <div className="mx-auto w-full max-w-[1480px] px-3.5 pt-4 sm:px-6 lg:px-7 pb-24 md:pb-8 space-y-5">
      {/* Compact Bento Top Strip */}
      <HeroBanner />

      {/* Recent Played Strip */}
      {recentGameList.length > 0 && (
        <section aria-label="Recently played games" className="flex min-w-0 items-center gap-2.5">
          <div className="flex shrink-0 items-center gap-1.5 text-[12px] font-medium text-[#7D8596]">
            <Clock strokeWidth={1.75} className="h-3.5 w-3.5 text-[#7D8596]" />
            <span className="hidden sm:inline">Recent</span>
          </div>

          <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-0.5">
            {recentGameList.map((game) => (
              <button
                key={game.id}
                type="button"
                onClick={() => openGame(game.id)}
                className="group inline-flex shrink-0 items-center gap-2 rounded-lg bg-[#12151B] hover:bg-[#181C23] border border-white/[0.07] hover:border-white/[0.16] px-3 py-1.5 transition-colors cursor-pointer active:scale-[0.98]"
              >
                <GameIcon
                  name={game.iconName}
                  className="h-3.5 w-3.5 text-[#8E95A5] group-hover:text-[#F4F5F7] transition-colors"
                />
                <span className="text-[12.5px] font-medium text-[#D6DBE5] group-hover:text-[#F4F5F7] whitespace-nowrap">
                  {game.shortName}
                </span>
                <span className="font-mono text-[10.5px] text-[#6F7685]">{game.fheType}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Floor Navigation Toolbar: Category Tabs + Instant Inline Search */}
      <section aria-label="Casino Floor Directory" className="space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Category Tabs */}
          <div
            role="tablist"
            aria-label="Game categories"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            {tabs.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={[
                    'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3.5 text-[12.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]',
                    selected
                      ? 'bg-[#E6B23C] text-[#0B0C0E]'
                      : 'bg-[#12151B] text-[#9BA2B2] border border-white/[0.07] hover:bg-[#181C23] hover:text-[#F4F5F7] hover:border-white/[0.14]',
                  ].join(' ')}
                >
                  <span>{tab.label}</span>
                  {tab.isFavoriteTab && (
                    <Star
                      strokeWidth={2}
                      className={[
                        'h-3 w-3',
                        selected ? 'fill-[#0B0C0E] text-[#0B0C0E]' : 'text-[#8E95A5]',
                      ].join(' ')}
                    />
                  )}
                  <span
                    className={[
                      'font-mono-num text-[11px]',
                      selected ? 'text-[#0B0C0E]/70' : 'text-[#6F7685]',
                    ].join(' ')}
                  >
                    ({tab.count})
                  </span>
                </button>
              );
            })}
          </div>

          {/* Instant Inline Filter Search Input */}
          <div className="relative w-full lg:w-[270px] shrink-0">
            <label htmlFor="lobby-game-filter" className="sr-only">
              Filter games by title or FHE type
            </label>
            <Search
              strokeWidth={1.75}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#7D8596]"
            />
            <input
              id="lobby-game-filter"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter games or euint type..."
              autoComplete="off"
              className="h-9 w-full rounded-lg bg-[#12151B] border border-white/[0.08] focus:border-white/[0.22] pl-9 pr-8 text-[13px] text-[#F4F5F7] placeholder:text-[#7D8596] focus:outline-none transition-colors"
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear filter query"
                className="absolute right-2 top-1/2 -translate-y-1/2 flex h-5 w-5 items-center justify-center rounded-md text-[#8E95A5] hover:bg-white/[0.06] hover:text-[#F4F5F7] cursor-pointer"
              >
                <X strokeWidth={2} className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Responsive 3:4 Studio Poster Grid */}
        {filteredGames.length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-7 gap-3.5">
            {filteredGames.map((game) => (
              <GamePosterCard
                key={game.id}
                game={game}
                favorite={isFavorite(game.id)}
                onPlay={openGame}
                onToggleFavorite={toggleFavorite}
              />
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-xl bg-[#12151B] border border-white/[0.07] px-6 py-12 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#181C23] border border-white/[0.08] text-[#8E95A5]">
              {activeTab === 'favorites' && !searchQuery ? (
                <Star strokeWidth={1.75} className="h-5 w-5" />
              ) : (
                <Search strokeWidth={1.75} className="h-5 w-5" />
              )}
            </div>
            <h3 className="mt-3.5 font-display text-[16px] font-semibold text-[#F4F5F7]">
              {activeTab === 'favorites' && !searchQuery
                ? 'No favorite tables pinned yet'
                : 'No matching encrypted tables'}
            </h3>
            <p className="mt-1 max-w-[360px] text-[13px] text-[#8E95A5]">
              {activeTab === 'favorites' && !searchQuery
                ? 'Select the star icon on any game poster to keep your preferred tables pinned here.'
                : `No games matched "${searchQuery.trim()}". Reset your filter to view all 14 tables.`}
            </p>
            <button
              type="button"
              onClick={resetFilters}
              className="mt-4 inline-flex h-9 items-center justify-center rounded-lg bg-[#E6B23C] hover:bg-[#F0C156] px-4 text-[13px] font-semibold text-[#0B0C0E] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
            >
              Browse All 14 Games
            </button>
          </div>
        )}
      </section>

      {/* Compact High-Contrast Live Encrypted Salon Ticker */}
      <LiveSalonTape />

      {/* Swiss-Luxury Architectural Lobby Footer */}
      <footer
        aria-label="HTTPZ Casino information and verification links"
        className="mt-4 border-t border-white/[0.08] pt-7 pb-2 space-y-6"
      >
        <div className="grid grid-cols-1 gap-6 md:grid-cols-12 md:gap-8">
          {/* Brand Identity & Sepolia Testnet Notice */}
          <div className="md:col-span-5 space-y-2.5 min-w-0">
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#171C26] border border-white/[0.1]">
                <span className="font-display text-[13.5px] font-bold tracking-tight text-[#E6B23C]">
                  H
                </span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="font-display text-[14.5px] font-bold tracking-tight text-[#F4F5F7]">
                  HTTPZ
                </span>
                <span aria-hidden="true" className="text-white/25">
                  ·
                </span>
                <span className="font-mono text-[10.5px] font-semibold tracking-[0.12em] text-[#8E95A5]">
                  FHE CASINO
                </span>
              </div>
            </div>
            <p className="max-w-[380px] text-[12.5px] leading-relaxed text-[#8E95A5]">
              Private high-limit tables backed by Zama FHEVM ciphertext computation and official
              ERC-7984 cUSDT settlement on Ethereum Sepolia.
            </p>
            <p className="font-mono text-[11px] leading-relaxed text-[#6F7685]">
              Sepolia testnet deployment. No real-money wagering or commercial custody. Practice
              mode uses simulated local balances.
            </p>
          </div>

          {/* Quick Internal Links */}
          <div className="md:col-span-4 space-y-2.5">
            <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#7D8596]">
              Platform
            </h3>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
              {(
                [
                  { label: 'About', page: 'about' },
                  { label: 'Fairness & Contracts', page: 'fairness' },
                  { label: 'Help & Rules', page: 'help' },
                  { label: 'My Bets', page: 'my-bets' },
                  { label: 'Terms & Limits', page: 'terms' },
                ] as readonly { label: string; page: InfoPageId }[]
              ).map((item) => (
                <button
                  key={item.page}
                  type="button"
                  onClick={() => openPage(item.page)}
                  className="text-left font-medium text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors cursor-pointer w-fit"
                >
                  {item.label}
                </button>
              ))}
              <button
                type="button"
                onClick={openPreferences}
                className="text-left font-medium text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors cursor-pointer w-fit"
              >
                Preferences
              </button>
            </div>
          </div>

          {/* External On-Chain Verification Links */}
          <div className="md:col-span-3 space-y-2.5">
            <h3 className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#7D8596]">
              Verification
            </h3>
            <div className="flex flex-col gap-2 text-[13px]">
              <a
                href={`${SEPOLIA_CONTRACTS.etherscanBaseUrl}/address/${SEPOLIA_CONTRACTS.casinoVault}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex w-fit items-center gap-1.5 font-medium text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors"
              >
                <span>Sepolia Etherscan</span>
                <ExternalLink strokeWidth={1.75} className="h-3 w-3 text-[#6F7685]" />
              </a>
              <a
                href={SEPOLIA_CONTRACTS.zamaPortalUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex w-fit items-center gap-1.5 font-medium text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors"
              >
                <span>Zama Portfolio Portal</span>
                <ExternalLink strokeWidth={1.75} className="h-3 w-3 text-[#6F7685]" />
              </a>
              <a
                href={SEPOLIA_CONTRACTS.githubRepoUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex w-fit items-center gap-1.5 font-medium text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors"
              >
                <span>GitHub Repository</span>
                <ExternalLink strokeWidth={1.75} className="h-3 w-3 text-[#6F7685]" />
              </a>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-4 font-mono text-[11px] text-[#6F7685]">
          <span className="truncate">
            Vault {truncateHex(SEPOLIA_CONTRACTS.casinoVault, 8, 6)} · Chain ID{' '}
            {SEPOLIA_CONTRACTS.chainId}
          </span>
          <span>14 Verified FHEVM Tables · {SEPOLIA_CONTRACTS.liquidityAmount} Pool</span>
        </div>
      </footer>
    </div>
  );
}

export default LobbyView;
