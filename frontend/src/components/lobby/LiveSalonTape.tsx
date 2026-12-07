import { useMemo, useState } from 'react';
import { ArrowUpRight, ScanEye } from 'lucide-react';
import { getGameById } from '@/data/games';
import { GameIcon } from '@/components/shell';
import { truncateHex, useCasino } from '@/store/casinoStore';

type TapeFilter = 'all' | 'wins';

export function LiveSalonTape() {
  const { liveTape, openXrayDrawer, formatCUSDT } = useCasino();
  const [filter, setFilter] = useState<TapeFilter>('all');

  const visibleRows = useMemo(() => {
    const base =
      filter === 'wins'
        ? liveTape.filter((entry) => entry.outcome === 'win' && entry.multiplier >= 1.5)
        : liveTape;
    return base.slice(0, 10);
  }, [filter, liveTape]);

  return (
    <section aria-label="Live Encrypted Salon Tape" className="space-y-3 pt-1">
      {/* Compact Header Strip */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-baseline gap-3">
          <h2 className="font-display text-[17px] font-semibold tracking-tight text-[#F4F5F7]">
            Live Encrypted Salon
          </h2>
          <span className="hidden sm:inline text-[13px] text-[#7D8596]">
            Select any row to inspect its ciphertext handle
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Filter live bets"
            className="inline-flex items-center rounded-lg bg-[#12151B] border border-white/[0.07] p-0.5"
          >
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={[
                'rounded-md px-2.5 py-1 text-[12.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap',
                filter === 'all'
                  ? 'bg-[#1D212B] text-[#F4F5F7]'
                  : 'text-[#8E95A5] hover:text-[#F4F5F7]',
              ].join(' ')}
            >
              All Bets
            </button>
            <button
              type="button"
              onClick={() => setFilter('wins')}
              className={[
                'rounded-md px-2.5 py-1 text-[12.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap',
                filter === 'wins'
                  ? 'bg-[#1D212B] text-[#F4F5F7]'
                  : 'text-[#8E95A5] hover:text-[#F4F5F7]',
              ].join(' ')}
            >
              High Wins
            </button>
          </div>

          <button
            type="button"
            onClick={() => openXrayDrawer('all')}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#14171D] hover:bg-[#1B1F28] border border-white/[0.08] hover:border-white/[0.15] px-2.5 text-[12.5px] font-semibold text-[#D6DBE5] hover:text-[#F4F5F7] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
          >
            <ScanEye strokeWidth={1.75} className="h-3.5 w-3.5 text-[#8E95A5]" />
            <span>X-Ray Log</span>
          </button>
        </div>
      </div>

      {/* Architectural Live Settlement List (stacked cards on < md, full table on md+) */}
      <div className="overflow-hidden rounded-xl bg-[#111318] border border-white/[0.07]">
        {/* Mobile Stacked Settlement Rows (< md, zero horizontal overflow) */}
        <div className="md:hidden divide-y divide-white/[0.06]">
          {visibleRows.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13.5px] text-[#8E95A5]">
              No qualifying high-win settlements yet. Place a wager on any table to stream live
              proofs.
            </div>
          ) : (
            visibleRows.map((entry) => {
              const meta = getGameById(entry.gameId);
              const isWin = entry.outcome === 'win' && entry.payout > 0;
              const isPush = entry.outcome === 'push';
              const isSelf = entry.player === 'You';

              return (
                <button
                  key={`mobile-${entry.id}`}
                  type="button"
                  onClick={() => openXrayDrawer(entry.gameId)}
                  className="group flex w-full flex-col gap-1.5 px-3.5 py-3 text-left transition-colors hover:bg-[#161A22] active:bg-[#161A22] cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <GameIcon
                        name={meta?.iconName ?? 'spade'}
                        className="h-3.5 w-3.5 shrink-0 text-[#7D8596]"
                      />
                      <span className="truncate text-[13.5px] font-semibold text-[#F4F5F7]">
                        {entry.gameName}
                      </span>
                      <span
                        className={[
                          'truncate font-mono text-[11.5px]',
                          isSelf ? 'font-semibold text-[#E6B23C]' : 'text-[#7D8596]',
                        ].join(' ')}
                      >
                        {entry.player}
                      </span>
                    </div>

                    <div className="flex items-baseline gap-2 shrink-0 font-mono-num text-[12.5px] font-semibold">
                      <span
                        className={
                          isWin
                            ? 'text-[#34D399]'
                            : isPush
                              ? 'text-[#C5CAD6]'
                              : 'text-[#6D7586]'
                        }
                      >
                        {entry.multiplier.toFixed(2)}×
                      </span>
                      <span
                        className={
                          isWin
                            ? 'text-[#34D399]'
                            : isPush
                              ? 'text-[#C5CAD6]'
                              : 'text-[#6D7586]'
                        }
                      >
                        {isWin
                          ? `+${formatCUSDT(entry.payout)}`
                          : isPush
                            ? formatCUSDT(entry.payout)
                            : '0.00'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-[#7D8596]">
                    <span className="truncate">
                      {truncateHex(entry.handle, 6, 4)} · {entry.fheType}
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1.5">
                      <span className="font-mono-num text-[#8E95A5]">
                        Bet {formatCUSDT(entry.wager)}
                      </span>
                      <span aria-hidden="true" className="text-white/20">
                        ·
                      </span>
                      <span className="inline-flex items-center gap-0.5 text-[#8E95A5]">
                        Verified
                        <ArrowUpRight strokeWidth={1.75} className="h-3 w-3 opacity-60" />
                      </span>
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Desktop & Tablet Table (md+) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left">
            <thead>
              <tr className="border-b border-white/[0.07] bg-[#0D0F14] text-[12px] font-semibold uppercase tracking-[0.06em] text-[#7D8596]">
                <th scope="col" className="py-2.5 pl-4 pr-3">
                  Game
                </th>
                <th scope="col" className="px-3 py-2.5">
                  Player
                </th>
                <th scope="col" className="px-3 py-2.5">
                  Encrypted Handle
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  Wager
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  Multiplier
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  Payout
                </th>
                <th scope="col" className="py-2.5 pl-3 pr-4 text-right">
                  Proof
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[14px] text-[#8E95A5]">
                    No qualifying high-win settlements yet. Place a wager on any table to stream
                    live proofs.
                  </td>
                </tr>
              ) : (
                visibleRows.map((entry) => {
                  const meta = getGameById(entry.gameId);
                  const isWin = entry.outcome === 'win' && entry.payout > 0;
                  const isPush = entry.outcome === 'push';
                  const isSelf = entry.player === 'You';

                  return (
                    <tr
                      key={entry.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => openXrayDrawer(entry.gameId)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openXrayDrawer(entry.gameId);
                        }
                      }}
                      className="group transition-colors hover:bg-[#161A22] focus-visible:bg-[#161A22] focus-visible:outline-none cursor-pointer"
                    >
                      {/* Game */}
                      <td className="py-2.5 pl-4 pr-3">
                        <div className="flex items-center gap-2.5">
                          <GameIcon
                            name={meta?.iconName ?? 'spade'}
                            className="h-3.5 w-3.5 shrink-0 text-[#7D8596] group-hover:text-[#F4F5F7] transition-colors"
                          />
                          <span className="truncate text-[14px] font-semibold text-[#F4F5F7]">
                            {entry.gameName}
                          </span>
                        </div>
                      </td>

                      {/* Player */}
                      <td className="px-3 py-2.5">
                        <span
                          className={[
                            'font-mono text-[13px]',
                            isSelf ? 'font-semibold text-[#E6B23C]' : 'text-[#8E95A5]',
                          ].join(' ')}
                        >
                          {entry.player}
                        </span>
                      </td>

                      {/* Encrypted Handle */}
                      <td className="px-3 py-2.5">
                        <div className="inline-flex items-center gap-2 font-mono text-[13px]">
                          <span className="text-[#8E95A5] group-hover:text-[#D6DBE5] transition-colors">
                            {truncateHex(entry.handle, 8, 6)}
                          </span>
                          <span className="hidden xl:inline text-[11.5px] text-[#5F6778]">
                            {entry.fheType}
                          </span>
                        </div>
                      </td>

                      {/* Wager */}
                      <td className="px-3 py-2.5 text-right font-mono-num text-[13.5px] text-[#D7DBE4] whitespace-nowrap">
                        {formatCUSDT(entry.wager)}{' '}
                        <span className="text-[12px] text-[#7D8596]">cUSDT</span>
                      </td>

                      {/* Multiplier */}
                      <td className="px-3 py-2.5 text-right font-mono-num text-[13.5px] font-semibold whitespace-nowrap">
                        <span
                          className={
                            isWin
                              ? 'text-[#34D399]'
                              : isPush
                                ? 'text-[#C5CAD6]'
                                : 'text-[#6D7586]'
                          }
                        >
                          {entry.multiplier.toFixed(2)}×
                        </span>
                      </td>

                      {/* Payout */}
                      <td className="px-3 py-2.5 text-right font-mono-num text-[13.5px] font-semibold whitespace-nowrap">
                        {isWin ? (
                          <span className="text-[#34D399]">
                            +{formatCUSDT(entry.payout)} cUSDT
                          </span>
                        ) : isPush ? (
                          <span className="text-[#C5CAD6]">
                            {formatCUSDT(entry.payout)} cUSDT
                          </span>
                        ) : (
                          <span className="text-[#6D7586]">0.00 cUSDT</span>
                        )}
                      </td>

                      {/* Proof */}
                      <td className="py-2.5 pl-3 pr-4 text-right">
                        <span className="inline-flex items-center gap-1 font-mono text-[12px] text-[#7D8596] group-hover:text-[#D6DBE5] transition-colors whitespace-nowrap">
                          <span>Verified</span>
                          <ArrowUpRight
                            strokeWidth={1.75}
                            className="h-3 w-3 opacity-50 group-hover:opacity-100 transition-opacity"
                          />
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
