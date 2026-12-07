import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronDown,
  ExternalLink,
  HelpCircle,
  Lightbulb,
  Lock,
  Play,
  ScanEye,
  Search,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { GameIcon } from '@/components/shell/GameIcon';
import { GAMES, type GameCategory, type GameId } from '@/data/games';
import { FAQ_ITEMS, GAME_RULES_BY_ID, QUICKSTART_STEPS } from '@/data/gameRules';
import { SEPOLIA_CONTRACTS, useCasino } from '@/store/casinoStore';

type RuleCategoryTab = 'all' | GameCategory;

export function HelpPage() {
  const {
    helpFocusGameId,
    openLobby,
    openGame,
    openPage,
    openWalletDrawer,
    openXrayDrawer,
    playSfx,
    reducedMotionPref,
  } = useCasino();

  const [activeCategory, setActiveCategory] = useState<RuleCategoryTab>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedGames, setExpandedGames] = useState<ReadonlySet<GameId>>(() =>
    helpFocusGameId ? new Set<GameId>([helpFocusGameId]) : new Set<GameId>(),
  );
  const [focusedGameId, setFocusedGameId] = useState<GameId | null>(helpFocusGameId);
  const [expandedFaqs, setExpandedFaqs] = useState<ReadonlySet<string>>(
    () => new Set<string>([FAQ_ITEMS[0].id]),
  );

  const cardRefs = useRef<Partial<Record<GameId, HTMLDivElement | null>>>({});

  // Auto-expand and smoothly scroll to focused game when arriving from an in-game ? trigger or hash route
  useEffect(() => {
    if (!helpFocusGameId) return;

    setActiveCategory('all');
    setSearchQuery('');
    setFocusedGameId(helpFocusGameId);
    setExpandedGames((prev) => {
      if (prev.has(helpFocusGameId)) return prev;
      const next = new Set(prev);
      next.add(helpFocusGameId);
      return next;
    });

    let rafId = 0;
    const timerId = window.setTimeout(() => {
      rafId = window.requestAnimationFrame(() => {
        const el = cardRefs.current[helpFocusGameId];
        if (el) {
          el.scrollIntoView({
            behavior: reducedMotionPref ? 'auto' : 'smooth',
            block: 'center',
          });
        }
      });
    }, 80);

    return () => {
      window.clearTimeout(timerId);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [helpFocusGameId, reducedMotionPref]);

  const categoryCounts = useMemo(() => {
    let originals = 0;
    let tables = 0;
    for (const game of GAMES) {
      if (game.category === 'originals') originals += 1;
      else tables += 1;
    }
    return { all: GAMES.length, originals, tables };
  }, []);

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return GAMES.filter((meta) => {
      if (activeCategory !== 'all' && meta.category !== activeCategory) {
        return false;
      }
      if (!q) return true;
      const rule = GAME_RULES_BY_ID[meta.id];
      const haystack = [
        meta.name,
        meta.shortName,
        meta.fheType,
        meta.contractName,
        meta.houseEdge,
        meta.maxPayout,
        meta.tagline,
        rule.objective,
        rule.fheSecretTitle,
        rule.fhePrivacyNote,
        ...rule.howToPlay,
        ...rule.payouts.map((p) => `${p.label} ${p.payout} ${p.note ?? ''}`),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [activeCategory, searchQuery]);

  const allVisibleExpanded =
    filteredGames.length > 0 && filteredGames.every((g) => expandedGames.has(g.id));

  const toggleGameCard = (id: GameId) => {
    setExpandedGames((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
    playSfx('click');
  };

  const toggleAllVisible = () => {
    setExpandedGames((prev) => {
      const next = new Set(prev);
      if (allVisibleExpanded) {
        for (const g of filteredGames) next.delete(g.id);
      } else {
        for (const g of filteredGames) next.add(g.id);
      }
      return next;
    });
    playSfx('toggle');
  };

  const toggleFaq = (id: string) => {
    setExpandedFaqs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
    playSfx('click');
  };

  const categoryTabs: readonly { id: RuleCategoryTab; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: categoryCounts.all },
    { id: 'originals', label: 'Originals', count: categoryCounts.originals },
    { id: 'tables', label: 'Classic Tables', count: categoryCounts.tables },
  ];

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6 lg:px-8 pb-24 md:pb-12 space-y-8">
      {/* Top Breadcrumb Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={openLobby}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#12161E] hover:bg-[#171C26] border border-white/[0.08] hover:border-white/[0.16] px-3.5 text-[13.5px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer active:scale-[0.98]"
        >
          <ArrowLeft strokeWidth={1.75} className="h-4 w-4 text-[#9BA3B4]" />
          <span>Back to Lobby</span>
        </button>

        <div className="flex items-center gap-2 text-[12px] font-mono text-[#9BA3B4]">
          <span>14 House Tables</span>
          <span className="text-white/25">·</span>
          <span>ERC-7984 cUSDT</span>
        </div>
      </div>

      {/* Page Header */}
      <header className="rounded-2xl bg-[#12161E] border border-white/[0.08] p-6 sm:p-8">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-2.5 max-w-2xl min-w-0">
            <div className="inline-flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.12em] text-[#E6B23C]">
              <BookOpen strokeWidth={1.8} className="h-3.5 w-3.5" />
              <span>House Reference &amp; Onboarding</span>
            </div>
            <h1 className="font-display text-[26px] sm:text-[32px] font-bold leading-tight tracking-tight text-[#F4F5F7]">
              Help, Game Rules &amp; FAQ
            </h1>
            <p className="text-[14.5px] sm:text-[15px] leading-relaxed text-[#9BA3B4]">
              Complete rules, verified paytables, encrypted FHE data types, and Sepolia wallet
              setup for all 14 pure vs. House tables.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => openWalletDrawer('deposit')}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C156] px-4 text-[13.5px] font-semibold text-[#0E1117] transition-colors cursor-pointer active:scale-[0.98]"
            >
              <Wallet strokeWidth={1.9} className="h-4 w-4" />
              <span>Open Wallet Drawer</span>
            </button>
            <button
              type="button"
              onClick={() => openXrayDrawer('all')}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] hover:border-white/[0.16] px-4 text-[13.5px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer active:scale-[0.98]"
            >
              <ScanEye strokeWidth={1.75} className="h-4 w-4 text-[#9BA3B4]" />
              <span>Ciphertext X-Ray</span>
            </button>
          </div>
        </div>
      </header>

      {/* Section 1: Quickstart 4-Step Guide */}
      <section aria-labelledby="quickstart-heading" className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[#E6B23C]">
              Quickstart Guide
            </p>
            <h2
              id="quickstart-heading"
              className="mt-0.5 font-display text-[20px] sm:text-[22px] font-bold tracking-tight text-[#F4F5F7]"
            >
              Start Playing in 4 Steps
            </h2>
          </div>

          <button
            type="button"
            onClick={() => openWalletDrawer('deposit')}
            className="hidden sm:inline-flex min-h-[40px] self-start sm:self-auto items-center gap-1.5 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] hover:border-[#E6B23C]/40 px-3.5 text-[13px] font-semibold text-[#E6B23C] transition-colors cursor-pointer"
          >
            <Wallet strokeWidth={1.75} className="h-3.5 w-3.5" />
            <span>Open Wallet Drawer</span>
            <ArrowRight strokeWidth={1.75} className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {QUICKSTART_STEPS.map((item) => (
            <div
              key={item.step}
              className="flex flex-col justify-between rounded-xl bg-[#171C26] border border-white/[0.08] p-4 sm:p-5 space-y-4"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex h-7 min-w-[34px] items-center justify-center rounded-md bg-[#1F2533] border border-[#E6B23C]/30 px-2 font-mono-num text-[12px] font-semibold text-[#E6B23C]">
                    {item.step}
                  </span>
                  <span className="font-mono text-[12px] text-[#9BA3B4]">{item.badge}</span>
                </div>
                <h3 className="font-display text-[16px] font-semibold text-[#F4F5F7]">
                  {item.title}
                </h3>
                <p className="text-[14px] leading-relaxed text-[#9BA3B4]">{item.description}</p>
              </div>

              {item.actionTab && item.actionLabel ? (
                <button
                  type="button"
                  onClick={() => openWalletDrawer(item.actionTab)}
                  className="inline-flex min-h-[40px] w-full items-center justify-between rounded-lg bg-[#12161E] hover:bg-[#1F2533] border border-white/[0.08] hover:border-white/[0.16] px-3 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
                >
                  <span>{item.actionLabel}</span>
                  <ArrowRight strokeWidth={1.75} className="h-3.5 w-3.5 text-[#E6B23C]" />
                </button>
              ) : (
                <a
                  href={`${SEPOLIA_CONTRACTS.etherscanBaseUrl}/address/${SEPOLIA_CONTRACTS.casinoVault}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[40px] w-full items-center justify-between rounded-lg bg-[#12161E] hover:bg-[#1F2533] border border-white/[0.08] hover:border-white/[0.16] px-3 text-[13px] font-semibold text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors"
                >
                  <span>Sepolia Explorer</span>
                  <ExternalLink strokeWidth={1.75} className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Section 2: 14-Game Rules & Payout Reference */}
      <section aria-labelledby="rules-heading" className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[#E6B23C]">
              Paytables &amp; Cryptography
            </p>
            <h2
              id="rules-heading"
              className="mt-0.5 font-display text-[20px] sm:text-[22px] font-bold tracking-tight text-[#F4F5F7]"
            >
              14-Game Rules &amp; Payout Reference
            </h2>
          </div>

          {filteredGames.length > 0 && (
            <button
              type="button"
              onClick={toggleAllVisible}
              className="inline-flex min-h-[40px] self-start sm:self-auto items-center gap-1.5 rounded-lg bg-[#12161E] hover:bg-[#171C26] border border-white/[0.08] px-3.5 text-[13px] font-semibold text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors cursor-pointer"
            >
              <span>{allVisibleExpanded ? 'Collapse All' : 'Expand All'}</span>
            </button>
          )}
        </div>

        {/* Category Tabs + Search Filter */}
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div
            role="tablist"
            aria-label="Filter game rules by category"
            className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5"
          >
            {categoryTabs.map((tab) => {
              const selected = activeCategory === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    setActiveCategory(tab.id);
                    playSfx('click');
                  }}
                  className={[
                    'inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg px-3.5 text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]',
                    selected
                      ? 'bg-[#E6B23C] text-[#0E1117]'
                      : 'bg-[#12161E] text-[#9BA3B4] border border-white/[0.08] hover:bg-[#171C26] hover:text-[#F4F5F7]',
                  ].join(' ')}
                >
                  <span>{tab.label}</span>
                  <span
                    className={[
                      'font-mono-num text-[12px]',
                      selected ? 'text-[#0E1117]/75' : 'text-[#9BA3B4]/80',
                    ].join(' ')}
                  >
                    ({tab.count})
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full md:w-[320px] shrink-0">
            <label htmlFor="help-rules-search" className="sr-only">
              Search game rules, payouts, or FHE types
            </label>
            <Search
              strokeWidth={1.75}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9BA3B4]"
            />
            <input
              id="help-rules-search"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search game, rule, or euint type..."
              autoComplete="off"
              className="min-h-[40px] w-full rounded-lg bg-[#12161E] border border-white/[0.08] focus:border-[#E6B23C]/50 pl-9 pr-9 text-[14px] text-[#F4F5F7] placeholder:text-[#9BA3B4]/75 focus:outline-none transition-colors"
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear rules search"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-md text-[#9BA3B4] hover:bg-[#1F2533] hover:text-[#F4F5F7] cursor-pointer"
              >
                <X strokeWidth={2} className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Accordion List */}
        {filteredGames.length === 0 ? (
          <div className="rounded-xl bg-[#12161E] border border-white/[0.08] px-6 py-12 text-center space-y-3">
            <p className="font-display text-[17px] font-semibold text-[#F4F5F7]">
              No matching game rules found
            </p>
            <p className="text-[14px] text-[#9BA3B4]">
              No table matched &ldquo;{searchQuery.trim()}&rdquo;. Reset filters to view all 14
              house rules.
            </p>
            <button
              type="button"
              onClick={() => {
                setActiveCategory('all');
                setSearchQuery('');
              }}
              className="inline-flex min-h-[40px] items-center justify-center rounded-lg bg-[#E6B23C] hover:bg-[#F0C156] px-4 text-[13.5px] font-semibold text-[#0E1117] transition-colors cursor-pointer"
            >
              Show All 14 Games
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredGames.map((meta) => {
              const rule = GAME_RULES_BY_ID[meta.id];
              const isOpen = expandedGames.has(meta.id);
              const isFocused = focusedGameId === meta.id;
              const panelId = `rule-panel-${meta.id}`;
              const contractAddress = SEPOLIA_CONTRACTS.games[meta.id];

              return (
                <div
                  key={meta.id}
                  id={`game-rule-${meta.id}`}
                  ref={(el) => {
                    cardRefs.current[meta.id] = el;
                  }}
                  className={[
                    'overflow-hidden rounded-xl border transition-colors',
                    isFocused
                      ? 'relative bg-[#171C26] border-[#E6B23C]/45 shadow-[inset_0_1px_0_rgba(230,178,60,0.35)]'
                      : isOpen
                        ? 'bg-[#171C26] border-white/[0.12]'
                        : 'bg-[#12161E] border-white/[0.08] hover:border-white/[0.14]',
                  ].join(' ')}
                >
                  {/* Accordion Header */}
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => toggleGameCard(meta.id)}
                    className="flex w-full min-h-[60px] items-center justify-between gap-3 px-4 py-3.5 sm:px-5 text-left cursor-pointer focus-visible:outline-none focus-visible:bg-[#171C26]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={[
                          'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border',
                          isFocused || isOpen
                            ? 'bg-[#1F2533] border-[#E6B23C]/35 text-[#E6B23C]'
                            : 'bg-[#171C26] border-white/[0.08] text-[#9BA3B4]',
                        ].join(' ')}
                      >
                        <GameIcon name={meta.iconName} className="h-[18px] w-[18px]" />
                      </span>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-[15.5px] font-semibold text-[#F4F5F7]">
                            {meta.name}
                          </span>
                          <span className="rounded bg-[#1F2533] border border-white/[0.07] px-2 py-0.5 font-mono text-[12px] text-[#9BA3B4]">
                            {meta.fheType}
                          </span>
                          {isFocused && (
                            <span className="rounded bg-[#1F2533] border border-[#E6B23C]/40 px-2 py-0.5 text-[12px] font-semibold text-[#E6B23C]">
                              Selected Table
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-[13px] text-[#9BA3B4] sm:hidden">
                          Edge {meta.houseEdge} · Max {meta.maxPayout}
                        </p>
                        <p className="mt-0.5 hidden truncate text-[13.5px] text-[#9BA3B4] sm:block">
                          {meta.tagline}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 sm:gap-6 shrink-0">
                      <div className="hidden sm:flex items-center gap-5 text-right">
                        <div>
                          <div className="text-[12px] uppercase tracking-[0.06em] text-[#9BA3B4]">
                            House Edge
                          </div>
                          <div className="font-mono-num text-[13.5px] font-semibold text-[#F4F5F7]">
                            {meta.houseEdge}
                          </div>
                        </div>
                        <div className="min-w-[78px]">
                          <div className="text-[12px] uppercase tracking-[0.06em] text-[#9BA3B4]">
                            Max Payout
                          </div>
                          <div className="font-mono-num text-[13.5px] font-semibold text-[#E6B23C]">
                            {meta.maxPayout}
                          </div>
                        </div>
                      </div>

                      <ChevronDown
                        strokeWidth={1.85}
                        className={[
                          'h-4 w-4 text-[#9BA3B4] transition-transform duration-150',
                          isOpen ? 'rotate-180 text-[#E6B23C]' : '',
                        ].join(' ')}
                      />
                    </div>
                  </button>

                  {/* Accordion Body */}
                  {isOpen && (
                    <div
                      id={panelId}
                      className="border-t border-white/[0.08] bg-[#0E1117]/55 px-4 py-5 sm:px-6 space-y-5"
                    >
                      {/* Objective & Metadata Strip */}
                      <div className="space-y-3">
                        <div>
                          <h3 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#9BA3B4]">
                            Objective
                          </h3>
                          <p className="mt-1 text-[14.5px] leading-relaxed text-[#F4F5F7]">
                            {rule.objective}
                          </p>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                          <div className="rounded-lg bg-[#12161E] border border-white/[0.07] px-3 py-2">
                            <div className="text-[12px] text-[#9BA3B4]">House Edge</div>
                            <div className="mt-0.5 font-mono-num text-[14px] font-semibold text-[#F4F5F7]">
                              {meta.houseEdge}
                            </div>
                          </div>
                          <div className="rounded-lg bg-[#12161E] border border-white/[0.07] px-3 py-2">
                            <div className="text-[12px] text-[#9BA3B4]">Max Payout</div>
                            <div className="mt-0.5 font-mono-num text-[14px] font-semibold text-[#E6B23C]">
                              {meta.maxPayout}
                            </div>
                          </div>
                          <div className="rounded-lg bg-[#12161E] border border-white/[0.07] px-3 py-2">
                            <div className="text-[12px] text-[#9BA3B4]">Bet Limits</div>
                            <div className="mt-0.5 font-mono-num text-[14px] font-semibold text-[#F4F5F7]">
                              {meta.minBet.toLocaleString('en-US')} to{' '}
                              {meta.maxBet.toLocaleString('en-US')}
                            </div>
                          </div>
                          <div className="rounded-lg bg-[#12161E] border border-white/[0.07] px-3 py-2">
                            <div className="text-[12px] text-[#9BA3B4]">Ciphertext Type</div>
                            <div className="mt-0.5 font-mono text-[14px] font-semibold text-[#34D399]">
                              {meta.fheType}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Two-Column Details: Steps/Controls/Tips vs Payouts/FHE Secret */}
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                        <div className="lg:col-span-7 space-y-4 min-w-0">
                          {/* How to Play */}
                          <div>
                            <h4 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#9BA3B4]">
                              How to Play
                            </h4>
                            <ol className="mt-2.5 space-y-2">
                              {rule.howToPlay.map((step, idx) => (
                                <li
                                  key={step}
                                  className="flex items-start gap-2.5 text-[14px] leading-relaxed text-[#D8DCE6]"
                                >
                                  <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[#1F2533] border border-white/[0.08] font-mono-num text-[12px] font-semibold text-[#E6B23C]">
                                    {idx + 1}
                                  </span>
                                  <span>{step}</span>
                                </li>
                              ))}
                            </ol>
                          </div>

                          {/* Controls */}
                          <div>
                            <h4 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#9BA3B4]">
                              Table Controls
                            </h4>
                            <div className="mt-2 flex flex-wrap gap-2">
                              {rule.controls.map((control) => (
                                <span
                                  key={control}
                                  className="inline-flex items-center rounded-md bg-[#1F2533] border border-white/[0.08] px-2.5 py-1 text-[12.5px] font-medium text-[#F4F5F7]"
                                >
                                  {control}
                                </span>
                              ))}
                            </div>
                          </div>

                          {/* Strategy Tips */}
                          <div className="rounded-lg bg-[#12161E] border border-white/[0.07] p-3.5 space-y-1.5">
                            <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.08em] text-[#E6B23C]">
                              <Lightbulb strokeWidth={1.8} className="h-3.5 w-3.5" />
                              <span>Table Notes</span>
                            </div>
                            <ul className="space-y-1.5">
                              {rule.tips.map((tip) => (
                                <li
                                  key={tip}
                                  className="text-[13.5px] leading-relaxed text-[#9BA3B4]"
                                >
                                  · {tip}
                                </li>
                              ))}
                            </ul>
                          </div>
                        </div>

                        <div className="lg:col-span-5 space-y-4 min-w-0">
                          {/* Payout Highlights */}
                          <div>
                            <h4 className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[#9BA3B4]">
                              Payout Highlights
                            </h4>
                            <div className="mt-2.5 overflow-hidden rounded-lg bg-[#12161E] border border-white/[0.08] divide-y divide-white/[0.06]">
                              {rule.payouts.map((row) => (
                                <div
                                  key={row.label}
                                  className="flex items-start justify-between gap-3 px-3.5 py-2.5"
                                >
                                  <div className="min-w-0">
                                    <div className="text-[13.5px] font-semibold text-[#F4F5F7]">
                                      {row.label}
                                    </div>
                                    {row.note && (
                                      <div className="text-[12px] text-[#9BA3B4]">{row.note}</div>
                                    )}
                                  </div>
                                  <span className="shrink-0 font-mono-num text-[13px] font-semibold text-[#E6B23C] text-right">
                                    {row.payout}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>

                          {/* Encrypted Secret Explanation */}
                          <div className="relative overflow-hidden rounded-lg bg-[#12161E] border border-[#34D399]/24 p-4 space-y-2 shadow-[inset_0_1px_0_rgba(52,211,153,0.22)]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.08em] text-[#34D399]">
                                <Lock strokeWidth={1.85} className="h-3.5 w-3.5" />
                                <span>Encrypted Secret</span>
                              </span>
                              <span className="font-mono text-[12px] text-[#9BA3B4]">
                                {meta.fheType}
                              </span>
                            </div>
                            <div className="text-[14px] font-semibold text-[#F4F5F7]">
                              {rule.fheSecretTitle}
                            </div>
                            <p className="text-[13.5px] leading-relaxed text-[#9BA3B4]">
                              {rule.fhePrivacyNote}
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Card Action Footer */}
                      <div className="flex flex-col gap-3 border-t border-white/[0.07] pt-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => openGame(meta.id)}
                            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C156] px-4.5 text-[14px] font-semibold text-[#0E1117] transition-colors cursor-pointer active:scale-[0.98]"
                          >
                            <Play strokeWidth={2.2} className="h-3.5 w-3.5 fill-current" />
                            <span>Play {meta.name}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => openXrayDrawer(meta.id)}
                            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] hover:border-white/[0.16] px-3.5 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
                          >
                            <ScanEye strokeWidth={1.75} className="h-4 w-4 text-[#9BA3B4]" />
                            <span>{meta.shortName} X-Ray</span>
                          </button>
                        </div>

                        <a
                          href={`${SEPOLIA_CONTRACTS.etherscanBaseUrl}/address/${contractAddress}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[40px] items-center gap-1.5 font-mono text-[12.5px] text-[#9BA3B4] hover:text-[#E6B23C] transition-colors"
                        >
                          <span>{meta.contractName}</span>
                          <ExternalLink strokeWidth={1.75} className="h-3.5 w-3.5 shrink-0" />
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 3: Frequently Asked Questions */}
      <section aria-labelledby="faq-heading" className="space-y-4">
        <div>
          <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[#E6B23C]">
            Common Questions
          </p>
          <h2
            id="faq-heading"
            className="mt-0.5 font-display text-[20px] sm:text-[22px] font-bold tracking-tight text-[#F4F5F7]"
          >
            Frequently Asked Questions
          </h2>
        </div>

        <div className="space-y-2.5">
          {FAQ_ITEMS.map((faq) => {
            const isOpen = expandedFaqs.has(faq.id);
            const panelId = `faq-panel-${faq.id}`;
            return (
              <div
                key={faq.id}
                className={[
                  'overflow-hidden rounded-xl border transition-colors',
                  isOpen
                    ? 'bg-[#171C26] border-white/[0.12]'
                    : 'bg-[#12161E] border-white/[0.08] hover:border-white/[0.14]',
                ].join(' ')}
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => toggleFaq(faq.id)}
                  className="flex w-full min-h-[54px] items-center justify-between gap-4 px-4 py-3.5 sm:px-5 text-left cursor-pointer"
                >
                  <div className="min-w-0 space-y-1">
                    <span className="inline-block font-mono text-[12px] uppercase tracking-[0.06em] text-[#9BA3B4]">
                      {faq.category}
                    </span>
                    <div className="font-display text-[15px] sm:text-[15.5px] font-semibold text-[#F4F5F7]">
                      {faq.question}
                    </div>
                  </div>
                  <ChevronDown
                    strokeWidth={1.85}
                    className={[
                      'h-4 w-4 shrink-0 text-[#9BA3B4] transition-transform duration-150',
                      isOpen ? 'rotate-180 text-[#E6B23C]' : '',
                    ].join(' ')}
                  />
                </button>

                {isOpen && (
                  <div
                    id={panelId}
                    className="border-t border-white/[0.07] bg-[#0E1117]/45 px-4 py-4 sm:px-5"
                  >
                    <p className="text-[14.5px] leading-relaxed text-[#9BA3B4]">{faq.answer}</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Bottom Cross-Links */}
      <section aria-label="Further documentation" className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <button
          type="button"
          onClick={() => openPage('fairness')}
          className="group flex min-h-[84px] items-center justify-between gap-4 rounded-xl bg-[#12161E] hover:bg-[#171C26] border border-white/[0.08] hover:border-[#E6B23C]/40 p-5 text-left transition-colors cursor-pointer"
        >
          <div className="flex items-start gap-3.5 min-w-0">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#1F2533] border border-white/[0.08] text-[#34D399]">
              <ShieldCheck strokeWidth={1.75} className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="font-display text-[16px] font-semibold text-[#F4F5F7] group-hover:text-[#E6B23C] transition-colors">
                Provably Fair &amp; FHE Proofs
              </div>
              <p className="mt-0.5 text-[13.5px] text-[#9BA3B4]">
                Inspect how Zama FHEVM handles, ACL permissions, and KMS threshold signatures work.
              </p>
            </div>
          </div>
          <ArrowRight
            strokeWidth={1.75}
            className="h-4 w-4 shrink-0 text-[#9BA3B4] group-hover:text-[#E6B23C] group-hover:translate-x-0.5 transition-all"
          />
        </button>

        <button
          type="button"
          onClick={() => openPage('about')}
          className="group flex min-h-[84px] items-center justify-between gap-4 rounded-xl bg-[#12161E] hover:bg-[#171C26] border border-white/[0.08] hover:border-[#E6B23C]/40 p-5 text-left transition-colors cursor-pointer"
        >
          <div className="flex items-start gap-3.5 min-w-0">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#1F2533] border border-white/[0.08] text-[#E6B23C]">
              <HelpCircle strokeWidth={1.75} className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="font-display text-[16px] font-semibold text-[#F4F5F7] group-hover:text-[#E6B23C] transition-colors">
                About HTTPZ Casino
              </div>
              <p className="mt-0.5 text-[13.5px] text-[#9BA3B4]">
                Protocol overview, verified Sepolia contract registry, vault liquidity, and roadmap.
              </p>
            </div>
          </div>
          <ArrowRight
            strokeWidth={1.75}
            className="h-4 w-4 shrink-0 text-[#9BA3B4] group-hover:text-[#E6B23C] group-hover:translate-x-0.5 transition-all"
          />
        </button>
      </section>
    </div>
  );
}

export default HelpPage;
