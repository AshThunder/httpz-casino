import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ExternalLink,
  Eye,
  EyeOff,
  Play,
  ReceiptText,
  ScanEye,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { GameIcon } from '@/components/shell/GameIcon';
import { GAMES, getGameById, type GameId } from '@/data/games';
import {
  SEPOLIA_CONTRACTS,
  truncateHex,
  useCasino,
  type WagerOutcome,
} from '@/store/casinoStore';

type OutcomeFilter = 'all' | WagerOutcome;

function formatTimeAgo(timestamp: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestamp) / 1000));
  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

function outcomeLabel(outcome: WagerOutcome): string {
  if (outcome === 'win') return 'Win';
  if (outcome === 'push') return 'Push';
  return 'Loss';
}

export function MyBetsPage() {
  const {
    liveTape,
    balanceHidden,
    toggleBalanceHidden,
    formatCUSDT,
    networkMode,
    lossLimit,
    lossLimitExceeded,
    openGame,
    openLobby,
    openXrayDrawer,
    openPreferences,
    playSfx,
  } = useCasino();

  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilter>('all');
  const [gameFilter, setGameFilter] = useState<GameId | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Strictly personal settled bets
  const myBets = useMemo(
    () => liveTape.filter((entry) => entry.player === 'You'),
    [liveTape],
  );

  const stats = useMemo(() => {
    let totalWagered = 0;
    let netPnl = 0;
    let wins = 0;
    let losses = 0;
    let pushes = 0;
    let bestMultiplier = 0;
    let bestGameName: string | null = null;

    for (const entry of myBets) {
      totalWagered += entry.wager;
      netPnl += entry.profit;
      if (entry.outcome === 'win') {
        wins += 1;
      } else if (entry.outcome === 'push') {
        pushes += 1;
      } else {
        losses += 1;
      }
      if (entry.multiplier > bestMultiplier) {
        bestMultiplier = entry.multiplier;
        bestGameName = entry.gameName;
      }
    }

    const settledCount = myBets.length;
    const winRate = settledCount > 0 ? (wins / settledCount) * 100 : 0;
    const roi = totalWagered > 0 ? (netPnl / totalWagered) * 100 : 0;

    return {
      totalWagered: Math.round(totalWagered * 100) / 100,
      netPnl: Math.round(netPnl * 100) / 100,
      wins,
      losses,
      pushes,
      settledCount,
      winRate,
      roi,
      bestMultiplier,
      bestGameName,
    };
  }, [myBets]);

  const filteredBets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return myBets.filter((entry) => {
      if (outcomeFilter !== 'all' && entry.outcome !== outcomeFilter) {
        return false;
      }
      if (gameFilter !== 'all' && entry.gameId !== gameFilter) {
        return false;
      }
      if (!q) return true;
      return (
        entry.gameName.toLowerCase().includes(q) ||
        entry.gameId.toLowerCase().includes(q) ||
        entry.handle.toLowerCase().includes(q) ||
        entry.txHash.toLowerCase().includes(q) ||
        entry.fheType.toLowerCase().includes(q) ||
        entry.network.toLowerCase().includes(q)
      );
    });
  }, [myBets, outcomeFilter, gameFilter, searchQuery]);

  const hasActiveFilters =
    outcomeFilter !== 'all' || gameFilter !== 'all' || searchQuery.trim().length > 0;

  const resetFilters = () => {
    setOutcomeFilter('all');
    setGameFilter('all');
    setSearchQuery('');
    playSfx('click');
  };

  const outcomeChips: readonly { id: OutcomeFilter; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: stats.settledCount },
    { id: 'win', label: 'Wins', count: stats.wins },
    { id: 'loss', label: 'Losses', count: stats.losses },
    { id: 'push', label: 'Pushes', count: stats.pushes },
  ];

  const pnlColorClass = balanceHidden
    ? 'text-[#F4F5F7]'
    : stats.netPnl > 0
      ? 'text-[#34D399]'
      : stats.netPnl < 0
        ? 'text-[#D1435B]'
        : 'text-[#F4F5F7]';

  const quickLaunchIds: readonly GameId[] = ['mines', 'roulette', 'crash'];

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 py-6 sm:px-6 lg:px-8 pb-24 md:pb-12 space-y-6">
      {/* Top Breadcrumb Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={openLobby}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#12161E] hover:bg-[#171C26] border border-white/[0.08] hover:border-white/[0.16] px-3.5 text-[13.5px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer active:scale-[0.98]"
        >
          <ArrowLeft strokeWidth={1.75} className="h-4 w-4 text-[#9BA3B4]" />
          <span>Back to Lobby</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleBalanceHidden}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#12161E] hover:bg-[#171C26] border border-white/[0.08] hover:border-white/[0.16] px-3 text-[13px] font-semibold text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors cursor-pointer"
          >
            {balanceHidden ? (
              <>
                <Eye strokeWidth={1.75} className="h-4 w-4 text-[#E6B23C]" />
                <span>Show Amounts</span>
              </>
            ) : (
              <>
                <EyeOff strokeWidth={1.75} className="h-4 w-4" />
                <span>Hide Amounts</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => openXrayDrawer('all')}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] hover:border-white/[0.16] px-3.5 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
          >
            <ScanEye strokeWidth={1.75} className="h-4 w-4 text-[#9BA3B4]" />
            <span>X-Ray Log</span>
          </button>
        </div>
      </div>

      {/* Page Header */}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5 min-w-0">
          <div className="inline-flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.12em] text-[#E6B23C]">
            <ReceiptText strokeWidth={1.8} className="h-3.5 w-3.5" />
            <span>Personal Ledger</span>
          </div>
          <h1 className="font-display text-[26px] sm:text-[30px] font-bold leading-tight tracking-tight text-[#F4F5F7]">
            My Bets &amp; Verified Receipts
          </h1>
          <p className="text-[14px] sm:text-[15px] text-[#9BA3B4]">
            Your private session settlement history with ciphertext handles, multipliers, and proof
            links.
          </p>
        </div>

        <div className="flex items-center gap-2 text-[12px] font-mono text-[#9BA3B4] shrink-0">
          <span className="rounded-md bg-[#171C26] border border-white/[0.08] px-2.5 py-1.5">
            Mode:{' '}
            <span className={networkMode === 'sepolia' ? 'text-[#E6B23C]' : 'text-[#F4F5F7]'}>
              {networkMode === 'sepolia' ? 'Sepolia' : 'Practice'}
            </span>
          </span>
          {lossLimit !== null && (
            <button
              type="button"
              onClick={openPreferences}
              className={[
                'inline-flex min-h-[34px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-mono transition-colors cursor-pointer',
                lossLimitExceeded
                  ? 'bg-[#D1435B]/15 border-[#D1435B]/45 text-[#D1435B]'
                  : 'bg-[#171C26] border-white/[0.08] text-[#9BA3B4] hover:text-[#F4F5F7]',
              ].join(' ')}
            >
              <SlidersHorizontal strokeWidth={1.75} className="h-3 w-3" />
              <span>Limit: {lossLimit.toLocaleString('en-US')}</span>
            </button>
          )}
        </div>
      </header>

      {/* 4 KPI Stat Cards */}
      <section aria-label="Session performance metrics" className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* Total Wagered */}
        <div className="rounded-xl bg-[#171C26] border border-white/[0.08] p-4 sm:p-5 min-w-0">
          <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#9BA3B4]">
            Total Wagered
          </div>
          <div className="mt-2 font-mono-num text-[20px] sm:text-[24px] font-bold tracking-tight text-[#F4F5F7] truncate">
            {formatCUSDT(stats.totalWagered, { hideable: true })}
          </div>
          <div className="mt-1 text-[12.5px] font-mono text-[#9BA3B4] truncate">
            cUSDT · {stats.settledCount} {stats.settledCount === 1 ? 'round' : 'rounds'}
          </div>
        </div>

        {/* Net P&L */}
        <div className="rounded-xl bg-[#171C26] border border-white/[0.08] p-4 sm:p-5 min-w-0">
          <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#9BA3B4]">
            Net P&amp;L
          </div>
          <div
            className={[
              'mt-2 font-mono-num text-[20px] sm:text-[24px] font-bold tracking-tight truncate',
              pnlColorClass,
            ].join(' ')}
          >
            {formatCUSDT(stats.netPnl, { hideable: true, showSign: true })}
          </div>
          <div className="mt-1 text-[12.5px] font-mono text-[#9BA3B4] truncate">
            {balanceHidden
              ? 'cUSDT · Hidden'
              : stats.totalWagered > 0
                ? `cUSDT · ${stats.roi >= 0 ? '+' : ''}${stats.roi.toFixed(1)}% ROI`
                : 'cUSDT · Even'}
          </div>
        </div>

        {/* Win Rate */}
        <div className="rounded-xl bg-[#171C26] border border-white/[0.08] p-4 sm:p-5 min-w-0">
          <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#9BA3B4]">
            Win Rate
          </div>
          <div className="mt-2 font-mono-num text-[20px] sm:text-[24px] font-bold tracking-tight text-[#F4F5F7] truncate">
            {stats.winRate.toFixed(1)}%
          </div>
          <div className="mt-1 text-[12.5px] font-mono-num text-[#9BA3B4] truncate">
            {stats.wins} / {stats.settledCount} settled
          </div>
        </div>

        {/* Best Multiplier */}
        <div className="rounded-xl bg-[#171C26] border border-white/[0.08] p-4 sm:p-5 min-w-0">
          <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#9BA3B4]">
            Best Multiplier
          </div>
          <div
            className={[
              'mt-2 font-mono-num text-[20px] sm:text-[24px] font-bold tracking-tight truncate',
              stats.bestMultiplier > 0 ? 'text-[#E6B23C]' : 'text-[#F4F5F7]',
            ].join(' ')}
          >
            {stats.bestMultiplier.toFixed(2)}×
          </div>
          <div className="mt-1 text-[12.5px] text-[#9BA3B4] truncate">
            {stats.bestGameName ? `Hit on ${stats.bestGameName}` : 'No winning hit yet'}
          </div>
        </div>
      </section>

      {/* Filter Controls */}
      <section aria-label="Filter personal bet history" className="space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Outcome Chips */}
          <div
            role="group"
            aria-label="Filter by outcome"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            {outcomeChips.map((chip) => {
              const selected = outcomeFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setOutcomeFilter(chip.id);
                    playSfx('click');
                  }}
                  className={[
                    'inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg px-3.5 text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]',
                    selected
                      ? 'bg-[#E6B23C] text-[#0E1117]'
                      : 'bg-[#12161E] text-[#9BA3B4] border border-white/[0.08] hover:bg-[#171C26] hover:text-[#F4F5F7]',
                  ].join(' ')}
                >
                  <span>{chip.label}</span>
                  <span
                    className={[
                      'font-mono-num text-[12px]',
                      selected ? 'text-[#0E1117]/75' : 'text-[#9BA3B4]/80',
                    ].join(' ')}
                  >
                    ({chip.count})
                  </span>
                </button>
              );
            })}
          </div>

          {/* Game Select + Search Input */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-[205px] shrink-0">
              <label htmlFor="my-bets-game-select" className="sr-only">
                Filter by game
              </label>
              <select
                id="my-bets-game-select"
                value={gameFilter}
                onChange={(e) => {
                  setGameFilter(e.target.value as GameId | 'all');
                  playSfx('click');
                }}
                className="min-h-[40px] w-full appearance-none rounded-lg bg-[#12161E] border border-white/[0.08] focus:border-[#E6B23C]/50 pl-3.5 pr-9 text-[13.5px] font-medium text-[#F4F5F7] focus:outline-none transition-colors cursor-pointer"
              >
                <option value="all" className="bg-[#12161E] text-[#F4F5F7]">
                  All 14 Games
                </option>
                {GAMES.map((game) => (
                  <option key={game.id} value={game.id} className="bg-[#12161E] text-[#F4F5F7]">
                    {game.name}
                  </option>
                ))}
              </select>
              <ChevronDown
                strokeWidth={1.8}
                className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9BA3B4]"
              />
            </div>

            <div className="relative w-full sm:w-[260px] shrink-0">
              <label htmlFor="my-bets-search" className="sr-only">
                Search by ciphertext handle, transaction hash, or game
              </label>
              <Search
                strokeWidth={1.75}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9BA3B4]"
              />
              <input
                id="my-bets-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Handle, tx hash, or game..."
                autoComplete="off"
                className="min-h-[40px] w-full rounded-lg bg-[#12161E] border border-white/[0.08] focus:border-[#E6B23C]/50 pl-9 pr-9 text-[13.5px] text-[#F4F5F7] placeholder:text-[#9BA3B4]/75 focus:outline-none transition-colors"
              />
              {searchQuery.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear receipt search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-md text-[#9BA3B4] hover:bg-[#1F2533] hover:text-[#F4F5F7] cursor-pointer"
                >
                  <X strokeWidth={2} className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {hasActiveFilters && myBets.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#9BA3B4]">
            <span>
              Showing <span className="font-mono-num text-[#F4F5F7]">{filteredBets.length}</span> of{' '}
              <span className="font-mono-num text-[#F4F5F7]">{myBets.length}</span> personal
              receipts
            </span>
            <button
              type="button"
              onClick={resetFilters}
              className="text-[13px] font-semibold text-[#E6B23C] hover:text-[#F0C156] cursor-pointer"
            >
              Reset Filters
            </button>
          </div>
        )}
      </section>

      {/* Main Content: Empty State / Filtered Empty / Table + Mobile Receipt Cards */}
      {myBets.length === 0 ? (
        <section
          aria-label="Empty bet history"
          className="rounded-2xl bg-[#12161E] border border-white/[0.08] px-6 py-12 sm:px-10 sm:py-16 text-center"
        >
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl bg-[#171C26] border border-white/[0.08] text-[#E6B23C]">
            <ReceiptText strokeWidth={1.65} className="h-6 w-6" />
          </div>

          <h2 className="mt-5 font-display text-[20px] sm:text-[22px] font-bold text-[#F4F5F7]">
            No personal bets settled yet
          </h2>
          <p className="mx-auto mt-2 max-w-[490px] text-[14.5px] leading-relaxed text-[#9BA3B4]">
            Every round you complete in Practice or Sepolia mode appears here with its encrypted
            FHE handle, wager, payout multiplier, net profit, and Sepolia explorer receipt.
          </p>

          <div className="mt-6 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => openGame('blackjack')}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C156] px-5 text-[14px] font-semibold text-[#0E1117] transition-colors cursor-pointer active:scale-[0.98]"
            >
              <Play strokeWidth={2.2} className="h-3.5 w-3.5 fill-current" />
              <span>Launch Blackjack</span>
            </button>
            <button
              type="button"
              onClick={openLobby}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] hover:border-white/[0.16] px-5 text-[14px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer active:scale-[0.98]"
            >
              <span>Back to Lobby</span>
            </button>
          </div>

          <div className="mt-7 pt-6 border-t border-white/[0.06] flex flex-wrap items-center justify-center gap-2">
            <span className="text-[12.5px] text-[#9BA3B4] mr-1">Or try:</span>
            {quickLaunchIds.map((id) => {
              const g = getGameById(id);
              if (!g) return null;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => openGame(id)}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] px-3.5 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
                >
                  <GameIcon name={g.iconName} className="h-3.5 w-3.5 text-[#E6B23C]" />
                  <span>{g.name}</span>
                </button>
              );
            })}
          </div>
        </section>
      ) : filteredBets.length === 0 ? (
        <section
          aria-label="No matching receipts"
          className="rounded-xl bg-[#12161E] border border-white/[0.08] px-6 py-12 text-center space-y-3"
        >
          <p className="font-display text-[17px] font-semibold text-[#F4F5F7]">
            No receipts match your filters
          </p>
          <p className="text-[14px] text-[#9BA3B4]">
            Adjust your outcome chip, game selection, or search query to inspect your settled bets.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex min-h-[40px] items-center justify-center rounded-lg bg-[#E6B23C] hover:bg-[#F0C156] px-4 text-[13.5px] font-semibold text-[#0E1117] transition-colors cursor-pointer"
          >
            Reset Filters
          </button>
        </section>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden md:block overflow-hidden rounded-xl bg-[#12161E] border border-white/[0.08]">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[880px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#0E1117] text-[12px] font-semibold uppercase tracking-[0.06em] text-[#9BA3B4]">
                    <th scope="col" className="py-3 pl-4 pr-3">
                      Game
                    </th>
                    <th scope="col" className="px-3 py-3">
                      Time
                    </th>
                    <th scope="col" className="px-3 py-3">
                      Mode
                    </th>
                    <th scope="col" className="px-3 py-3">
                      FHE Handle
                    </th>
                    <th scope="col" className="px-3 py-3 text-right">
                      Wager
                    </th>
                    <th scope="col" className="px-3 py-3 text-right">
                      Mult
                    </th>
                    <th scope="col" className="px-3 py-3 text-right">
                      Payout
                    </th>
                    <th scope="col" className="px-3 py-3 text-right">
                      Net Profit
                    </th>
                    <th scope="col" className="py-3 pl-3 pr-4 text-right">
                      Tx Link
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {filteredBets.map((entry) => {
                    const meta = getGameById(entry.gameId);
                    const isWin = entry.outcome === 'win';
                    const isPush = entry.outcome === 'push';
                    const profitClass = balanceHidden
                      ? 'text-[#9BA3B4]'
                      : entry.profit > 0
                        ? 'text-[#34D399]'
                        : entry.profit < 0
                          ? 'text-[#D1435B]'
                          : 'text-[#9BA3B4]';

                    return (
                      <tr
                        key={entry.id}
                        className="transition-colors hover:bg-[#171C26]"
                      >
                        {/* Game */}
                        <td className="py-3 pl-4 pr-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openGame(entry.gameId)}
                            className="group inline-flex min-h-[36px] items-center gap-2.5 text-left cursor-pointer"
                            title={`Open ${entry.gameName}`}
                          >
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#1F2533] border border-white/[0.07] text-[#9BA3B4] group-hover:text-[#E6B23C] group-hover:border-[#E6B23C]/35 transition-colors">
                              <GameIcon
                                name={meta?.iconName ?? 'spade'}
                                className="h-4 w-4"
                              />
                            </span>
                            <span className="text-[14px] font-semibold text-[#F4F5F7] group-hover:text-[#E6B23C] transition-colors">
                              {entry.gameName}
                            </span>
                          </button>
                        </td>

                        {/* Time ago */}
                        <td
                          className="px-3 py-3 whitespace-nowrap font-mono-num text-[13px] text-[#9BA3B4]"
                          title={new Date(entry.timestamp).toLocaleString()}
                        >
                          {formatTimeAgo(entry.timestamp, nowMs)}
                        </td>

                        {/* Mode */}
                        <td className="px-3 py-3 whitespace-nowrap">
                          <span
                            className={[
                              'inline-flex items-center rounded px-2 py-0.5 font-mono text-[12px] border',
                              entry.network === 'sepolia'
                                ? 'bg-[#1F2533] border-[#E6B23C]/35 text-[#E6B23C]'
                                : 'bg-[#171C26] border-white/[0.08] text-[#9BA3B4]',
                            ].join(' ')}
                          >
                            {entry.network === 'sepolia' ? 'Sepolia' : 'Practice'}
                          </span>
                        </td>

                        {/* FHE Handle */}
                        <td className="px-3 py-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openXrayDrawer(entry.gameId)}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.07] hover:border-white/[0.16] px-2.5 font-mono text-[12.5px] text-[#D8DCE6] hover:text-[#F4F5F7] transition-colors cursor-pointer"
                            title={`Inspect ${entry.handle} in Ciphertext X-Ray`}
                          >
                            <ScanEye strokeWidth={1.75} className="h-3.5 w-3.5 text-[#9BA3B4]" />
                            <span>{truncateHex(entry.handle, 8, 6)}</span>
                          </button>
                        </td>

                        {/* Wager */}
                        <td className="px-3 py-3 text-right whitespace-nowrap font-mono-num text-[13.5px] text-[#F4F5F7]">
                          {formatCUSDT(entry.wager, { hideable: true })}
                        </td>

                        {/* Multiplier */}
                        <td className="px-3 py-3 text-right whitespace-nowrap font-mono-num text-[13.5px] font-semibold">
                          <span
                            className={
                              isWin
                                ? 'text-[#34D399]'
                                : isPush
                                  ? 'text-[#F4F5F7]'
                                  : 'text-[#9BA3B4]'
                            }
                          >
                            {entry.multiplier.toFixed(2)}×
                          </span>
                        </td>

                        {/* Payout */}
                        <td className="px-3 py-3 text-right whitespace-nowrap font-mono-num text-[13.5px] text-[#F4F5F7]">
                          {formatCUSDT(entry.payout, { hideable: true })}
                        </td>

                        {/* Net Profit */}
                        <td
                          className={[
                            'px-3 py-3 text-right whitespace-nowrap font-mono-num text-[13.5px] font-semibold',
                            profitClass,
                          ].join(' ')}
                        >
                          {formatCUSDT(entry.profit, { hideable: true, showSign: true })}
                        </td>

                        {/* Tx Link */}
                        <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                          {entry.network === 'sepolia' ? (
                            <a
                              href={`${SEPOLIA_CONTRACTS.etherscanBaseUrl}/tx/${entry.txHash}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-md px-2 font-mono text-[12px] font-medium text-[#E6B23C] hover:bg-[#1F2533] transition-colors"
                              title={`View tx ${entry.txHash} on Sepolia Etherscan`}
                            >
                              <span>Etherscan</span>
                              <ExternalLink strokeWidth={1.75} className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="font-mono text-[12px] text-[#9BA3B4]">Local</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Stacked Mobile Receipt Cards */}
          <div className="md:hidden space-y-3">
            {filteredBets.map((entry) => {
              const meta = getGameById(entry.gameId);
              const isWin = entry.outcome === 'win';
              const isPush = entry.outcome === 'push';
              const profitClass = balanceHidden
                ? 'text-[#F4F5F7]'
                : entry.profit > 0
                  ? 'text-[#34D399]'
                  : entry.profit < 0
                    ? 'text-[#D1435B]'
                    : 'text-[#9BA3B4]';

              return (
                <article
                  key={entry.id}
                  className="rounded-xl bg-[#171C26] border border-white/[0.08] p-4 space-y-3 overflow-hidden"
                >
                  {/* Top row: Game + Outcome/Mode */}
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => openGame(entry.gameId)}
                      className="flex min-h-[40px] items-center gap-2.5 text-left min-w-0 cursor-pointer"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1F2533] border border-white/[0.08] text-[#E6B23C]">
                        <GameIcon name={meta?.iconName ?? 'spade'} className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-display text-[15px] font-semibold text-[#F4F5F7]">
                          {entry.gameName}
                        </div>
                        <div className="font-mono-num text-[12px] text-[#9BA3B4]">
                          {formatTimeAgo(entry.timestamp, nowMs)}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={[
                          'rounded px-2 py-0.5 text-[12px] font-semibold border',
                          isWin
                            ? 'bg-[#34D399]/10 border-[#34D399]/30 text-[#34D399]'
                            : isPush
                              ? 'bg-[#1F2533] border-white/[0.1] text-[#F4F5F7]'
                              : 'bg-[#D1435B]/10 border-[#D1435B]/30 text-[#D1435B]',
                        ].join(' ')}
                      >
                        {outcomeLabel(entry.outcome)}
                      </span>
                      <span
                        className={[
                          'rounded px-2 py-0.5 font-mono text-[12px] border',
                          entry.network === 'sepolia'
                            ? 'bg-[#1F2533] border-[#E6B23C]/35 text-[#E6B23C]'
                            : 'bg-[#12161E] border-white/[0.08] text-[#9BA3B4]',
                        ].join(' ')}
                      >
                        {entry.network === 'sepolia' ? 'Sepolia' : 'Practice'}
                      </span>
                    </div>
                  </div>

                  {/* Metrics 2x2 Grid */}
                  <div className="grid grid-cols-2 gap-3 rounded-lg bg-[#12161E] border border-white/[0.06] p-3">
                    <div className="min-w-0">
                      <div className="text-[12px] text-[#9BA3B4]">Wager</div>
                      <div className="mt-0.5 truncate font-mono-num text-[14px] font-semibold text-[#F4F5F7]">
                        {formatCUSDT(entry.wager, { hideable: true })} cUSDT
                      </div>
                    </div>
                    <div className="min-w-0 text-right">
                      <div className="text-[12px] text-[#9BA3B4]">Multiplier</div>
                      <div
                        className={[
                          'mt-0.5 font-mono-num text-[14px] font-semibold',
                          isWin
                            ? 'text-[#34D399]'
                            : isPush
                              ? 'text-[#F4F5F7]'
                              : 'text-[#9BA3B4]',
                        ].join(' ')}
                      >
                        {entry.multiplier.toFixed(2)}×
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-[12px] text-[#9BA3B4]">Payout</div>
                      <div className="mt-0.5 truncate font-mono-num text-[14px] font-semibold text-[#F4F5F7]">
                        {formatCUSDT(entry.payout, { hideable: true })} cUSDT
                      </div>
                    </div>
                    <div className="min-w-0 text-right">
                      <div className="text-[12px] text-[#9BA3B4]">Net Profit</div>
                      <div
                        className={[
                          'mt-0.5 truncate font-mono-num text-[14px] font-semibold',
                          profitClass,
                        ].join(' ')}
                      >
                        {formatCUSDT(entry.profit, { hideable: true, showSign: true })}
                      </div>
                    </div>
                  </div>

                  {/* Footer: Handle + Tx Link */}
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => openXrayDrawer(entry.gameId)}
                      className="inline-flex min-h-[40px] min-w-0 items-center gap-1.5 rounded-lg bg-[#12161E] hover:bg-[#1F2533] border border-white/[0.08] px-3 font-mono text-[12px] text-[#D8DCE6] cursor-pointer"
                    >
                      <ScanEye strokeWidth={1.75} className="h-3.5 w-3.5 shrink-0 text-[#9BA3B4]" />
                      <span className="truncate">{truncateHex(entry.handle, 8, 6)}</span>
                    </button>

                    {entry.network === 'sepolia' ? (
                      <a
                        href={`${SEPOLIA_CONTRACTS.etherscanBaseUrl}/tx/${entry.txHash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg bg-[#12161E] border border-[#E6B23C]/30 px-3 font-mono text-[12px] font-semibold text-[#E6B23C]"
                      >
                        <span>Etherscan</span>
                        <ExternalLink strokeWidth={1.75} className="h-3.5 w-3.5" />
                      </a>
                    ) : (
                      <span className="shrink-0 px-2 font-mono text-[12px] text-[#9BA3B4]">
                        Local
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          <p className="text-[12.5px] text-[#9BA3B4]">
            Currency values shown in confidential cUSDT. Session feed retains up to the 40 most
            recent settled salon rounds.
          </p>
        </>
      )}
    </div>
  );
}

export default MyBetsPage;
