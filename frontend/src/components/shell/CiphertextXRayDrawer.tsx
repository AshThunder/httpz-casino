import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  ScanEye,
  X,
} from 'lucide-react';
import { GAMES } from '@/data/games';
import {
  formatDurationCompact,
  useActiveFheRun,
  useRecentFheRuns,
} from '@/lib/fhe/fheTelemetry';
import {
  SEPOLIA_CONTRACTS,
  truncateHex,
  useCasino,
  type XRaySourceId,
} from '@/store/casinoStore';
import { FhePhaseBadge } from './FheLivePipelineCard';

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 5) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  return `${Math.floor(diffMin / 60)}h ago`;
}

export function CiphertextXRayDrawer() {
  const {
    xrayDrawerOpen,
    closeXrayDrawer,
    xrayFeed,
    xrayFilterGameId,
    setXrayFilterGameId,
  } = useCasino();

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const activeFheRun = useActiveFheRun();
  const recentFheRuns = useRecentFheRuns();

  const spotlightRun = useMemo(() => {
    if (
      activeFheRun &&
      (xrayFilterGameId === 'all' || activeFheRun.gameId === xrayFilterGameId)
    ) {
      return activeFheRun;
    }
    if (xrayFilterGameId === 'vault') return null;
    if (xrayFilterGameId === 'all') return recentFheRuns[0] ?? null;
    return recentFheRuns.find((r) => r.gameId === xrayFilterGameId) ?? null;
  }, [activeFheRun, recentFheRuns, xrayFilterGameId]);

  useEffect(() => {
    if (!xrayDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeXrayDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [xrayDrawerOpen, closeXrayDrawer]);

  const filteredFeed = useMemo(() => {
    if (xrayFilterGameId === 'all') return xrayFeed;
    return xrayFeed.filter((entry) => entry.gameId === xrayFilterGameId);
  }, [xrayFeed, xrayFilterGameId]);

  const activeSourceIdsInFeed = useMemo(() => {
    const ids = new Set<XRaySourceId>();
    xrayFeed.forEach((item) => ids.add(item.gameId));
    return ids;
  }, [xrayFeed]);

  if (!xrayDrawerOpen) return null;

  const sealedCount = filteredFeed.filter((item) => item.status !== 'verified').length;
  const verifiedCount = filteredFeed.filter((item) => item.status === 'verified').length;

  const copyHandle = (id: string, handle: string) => {
    void navigator.clipboard?.writeText(handle).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1500);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ciphertext X-Ray Inspector"
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-sm animate-backdrop-in"
      onClick={closeXrayDrawer}
    >
      <div
        className="flex h-[100dvh] w-full sm:max-w-[440px] lg:max-w-[560px] flex-col bg-[#101216] sm:border-l border-white/[0.08] shadow-[-20px_0_56px_rgba(0,0,0,0.6)] animate-drawer-in overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.07] px-4 sm:px-5 py-4">
          <div className="min-w-0">
            <h2 className="font-display text-[16px] font-semibold tracking-tight text-[#F4F5F7]">
              Ciphertext X-Ray
            </h2>
            <p className="mt-0.5 text-[13px] text-[#8E95A5]">
              Public chain handles alongside private KMS decryption proofs
            </p>
          </div>

          <button
            type="button"
            onClick={closeXrayDrawer}
            aria-label="Close Ciphertext X-Ray"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#8E95A5] hover:bg-[#181C23] hover:text-[#F4F5F7] transition-colors cursor-pointer"
          >
            <X strokeWidth={1.75} className="h-4 w-4" />
          </button>
        </div>

        {/* Summary & Game Filter Bar */}
        <div className="border-b border-white/[0.07] bg-[#0D0F14]/70 px-4 sm:px-5 py-3 space-y-3">
          <div className="flex items-center justify-between gap-2 text-[13px]">
            <div className="flex items-center gap-2 font-mono text-[12px] text-[#8E95A5] shrink-0">
              <span>
                <strong className="font-mono-num font-semibold text-[#F4F5F7]">
                  {sealedCount}
                </strong>{' '}
                Sealed
              </span>
              <span aria-hidden="true" className="text-white/20">
                ·
              </span>
              <span>
                <strong className="font-mono-num font-semibold text-[#F4F5F7]">
                  {verifiedCount}
                </strong>{' '}
                Verified
              </span>
            </div>

            <select
              aria-label="Filter X-Ray entries by game"
              value={xrayFilterGameId}
              onChange={(e) => setXrayFilterGameId(e.target.value as XRaySourceId | 'all')}
              className="h-8 min-w-0 max-w-[165px] sm:max-w-none rounded-md bg-[#14171D] border border-white/[0.08] px-2.5 text-[12.5px] sm:text-[13px] font-semibold text-[#F4F5F7] focus:border-white/[0.2] focus:outline-none cursor-pointer"
            >
              <option value="all">All Proofs</option>
              <option value="vault">
                Vault &amp; cUSDT{activeSourceIdsInFeed.has('vault') ? ' •' : ''}
              </option>
              {GAMES.map((game) => (
                <option key={game.id} value={game.id}>
                  {game.name}
                  {activeSourceIdsInFeed.has(game.id) ? ' •' : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Filter Tab Strip */}
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setXrayFilterGameId('all')}
              className={[
                'shrink-0 rounded-md px-2.5 py-1 text-[12px] font-semibold border transition-colors cursor-pointer whitespace-nowrap',
                xrayFilterGameId === 'all'
                  ? 'bg-[#202530] border-white/[0.16] text-[#F4F5F7]'
                  : 'bg-[#12151B] border-white/[0.07] text-[#8E95A5] hover:text-[#F4F5F7]',
              ].join(' ')}
            >
              All ({xrayFeed.length})
            </button>
            {(activeSourceIdsInFeed.has('vault') || xrayFilterGameId === 'vault') && (
              <button
                type="button"
                onClick={() => setXrayFilterGameId('vault')}
                className={[
                  'shrink-0 rounded-md px-2.5 py-1 text-[12px] font-semibold border transition-colors cursor-pointer whitespace-nowrap',
                  xrayFilterGameId === 'vault'
                    ? 'bg-[#202530] border-white/[0.16] text-[#F4F5F7]'
                    : 'bg-[#12151B] border-white/[0.07] text-[#8E95A5] hover:text-[#F4F5F7]',
                ].join(' ')}
              >
                Vault
              </button>
            )}
            {GAMES.filter((g) => activeSourceIdsInFeed.has(g.id) || g.id === xrayFilterGameId).map(
              (game) => {
                const active = xrayFilterGameId === game.id;
                return (
                  <button
                    key={game.id}
                    type="button"
                    onClick={() => setXrayFilterGameId(game.id)}
                    className={[
                      'shrink-0 rounded-md px-2.5 py-1 text-[12px] font-semibold border transition-colors cursor-pointer whitespace-nowrap',
                      active
                        ? 'bg-[#202530] border-white/[0.16] text-[#F4F5F7]'
                        : 'bg-[#12151B] border-white/[0.07] text-[#8E95A5] hover:text-[#F4F5F7]',
                    ].join(' ')}
                  >
                    {game.shortName}
                  </button>
                );
              },
            )}
          </div>
        </div>

        {/* Feed Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-3">
          {/* Live / Most Recent Cryptographic Pipeline Execution Trace */}
          {spotlightRun ? (
            <section
              aria-label="Live FHEVM cryptographic execution trace"
              className={[
                'relative overflow-hidden rounded-lg border p-3.5 space-y-2.5',
                spotlightRun.status === 'working'
                  ? 'border-[#E6B23C]/45 bg-[#141926]'
                  : spotlightRun.status === 'error'
                    ? 'border-[#F2485B]/40 bg-[#1B1217]'
                    : 'border-[#34D399]/30 bg-[#10171E]',
              ].join(' ')}
            >
              {spotlightRun.status === 'working' ? (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-[2px] overflow-hidden bg-[#E6B23C]/15"
                >
                  <div className="fhe-scanline h-full w-2/5 bg-gradient-to-r from-transparent via-[#E6B23C] to-transparent" />
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <FhePhaseBadge
                    tone={
                      spotlightRun.status === 'working'
                        ? 'working'
                        : spotlightRun.status === 'error'
                          ? 'error'
                          : spotlightRun.mode === 'zero-reveal'
                            ? 'zero-reveal'
                            : spotlightRun.status === 'verified'
                              ? 'verified'
                              : 'sealed'
                    }
                    text={
                      spotlightRun.status === 'working'
                        ? 'LIVE TRACE'
                        : spotlightRun.mode === 'zero-reveal'
                          ? 'ZERO-REVEAL'
                          : spotlightRun.status === 'verified'
                            ? 'KMS VERIFIED'
                            : spotlightRun.status === 'error'
                              ? 'TX FAILED'
                              : 'ACL SEALED'
                    }
                    compact
                  />
                  <span className="truncate font-display text-[13.5px] font-semibold text-[#F4F5F7]">
                    {spotlightRun.gameName}
                  </span>
                </div>
                <span className="shrink-0 font-mono-num text-[11.5px] font-semibold text-[#C8CFDC]">
                  {spotlightRun.finishedAt
                    ? formatDurationCompact(spotlightRun.finishedAt - spotlightRun.startedAt)
                    : 'Running...'}
                </span>
              </div>

              <p className="font-mono text-[12px] leading-snug text-[#E2E7F0] break-words [overflow-wrap:anywhere]">
                {spotlightRun.message}
              </p>

              <ol className="space-y-1.5 rounded-md bg-[#0B0E14]/80 border border-white/[0.06] px-3 py-2">
                {spotlightRun.steps.map((step) => (
                  <li
                    key={step.id}
                    className="flex items-center justify-between gap-2 text-[11.5px]"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {step.state === 'active' ? (
                        <Loader2
                          strokeWidth={2.2}
                          className="h-3.5 w-3.5 shrink-0 animate-spin text-[#E6B23C]"
                        />
                      ) : step.state === 'done' ? (
                        <Check strokeWidth={2.4} className="h-3.5 w-3.5 shrink-0 text-[#34D399]" />
                      ) : step.state === 'error' ? (
                        <AlertCircle
                          strokeWidth={2.2}
                          className="h-3.5 w-3.5 shrink-0 text-[#F2485B]"
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="mx-1 h-1.5 w-1.5 shrink-0 rounded-full bg-white/20"
                        />
                      )}
                      <span
                        className={[
                          'font-semibold',
                          step.state === 'active'
                            ? 'text-[#F8D678]'
                            : step.state === 'done'
                              ? 'text-[#F4F5F7]'
                              : step.state === 'error'
                                ? 'text-[#FCA5A5]'
                                : 'text-[#7D8596]',
                        ].join(' ')}
                      >
                        {step.label}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
                      {step.txHash ? (
                        <a
                          href={`https://sepolia.etherscan.io/tx/${step.txHash}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#E6B23C] hover:text-[#F5CC6A]"
                        >
                          <span>{truncateHex(step.txHash, 5, 4)}</span>
                          <ExternalLink strokeWidth={2} className="h-3 w-3" />
                        </a>
                      ) : step.detail ? (
                        <span className="max-w-[160px] truncate text-[#9BA3B4]">{step.detail}</span>
                      ) : null}
                      {typeof step.durationMs === 'number' && step.durationMs > 0 ? (
                        <span className="font-mono-num text-[#7E8799] tabular-nums">
                          {formatDurationCompact(step.durationMs)}
                        </span>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}

          {filteredFeed.length === 0 ? (
            <div className="rounded-lg bg-[#12151B] border border-white/[0.07] px-5 py-10 text-center">
              <ScanEye strokeWidth={1.5} className="mx-auto h-6 w-6 text-[#7D8596]" />
              <p className="mt-3 text-[15px] font-semibold text-[#F4F5F7]">
                No ciphertext handles recorded for this table yet
              </p>
              <p className="mt-1 text-[13px] text-[#8E95A5]">
                Place a wager to inspect the sealed 32-byte handle alongside its KMS proof.
              </p>
            </div>
          ) : (
            filteredFeed.map((entry) => {
              const isVerified = entry.status === 'verified';
              return (
                <article
                  key={entry.id}
                  className="rounded-lg bg-[#12151B] border border-white/[0.07] overflow-hidden"
                >
                  {/* Entry Top Meta */}
                  <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-3.5 py-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="shrink-0 text-[13.5px] font-semibold text-[#F4F5F7] whitespace-nowrap">
                        {entry.gameName}
                      </span>
                      <span className="font-mono text-[11.5px] text-[#7D8596] shrink-0">
                        {entry.fheType}
                      </span>
                      <span aria-hidden="true" className="text-white/15 shrink-0">
                        ·
                      </span>
                      <span className="truncate text-[13px] text-[#8E95A5]">
                        {entry.secretLabel}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[11.5px] text-[#6F7685]">
                      {formatRelativeTime(entry.timestamp)}
                    </span>
                  </div>

                  {/* Side-by-Side Comparison: Public Chain View vs Private Wallet / KMS View */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.06]">
                    {/* Left: Public Chain View */}
                    <div className="p-3.5 space-y-2 bg-[#0D0F14]/50">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#7D8596]">
                          Public Chain View
                        </span>
                        <button
                          type="button"
                          onClick={() => copyHandle(entry.id, entry.handle)}
                          aria-label="Copy 32-byte ciphertext handle"
                          className="inline-flex items-center gap-1 text-[11.5px] font-mono text-[#8E95A5] hover:text-[#F4F5F7] cursor-pointer"
                        >
                          {copiedId === entry.id ? (
                            <>
                              <Check strokeWidth={2} className="h-3 w-3 text-[#F4F5F7]" />
                              <span className="text-[#F4F5F7]">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy strokeWidth={1.75} className="h-3 w-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>

                      <div
                        title={entry.handle}
                        className="rounded-md bg-[#0B0C0E] border border-white/[0.07] px-2.5 py-2 font-mono text-[11.5px] leading-relaxed text-[#C5CAD6] truncate whitespace-nowrap"
                      >
                        {truncateHex(entry.handle, 12, 8)}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono text-[11px] text-[#6F7685]">
                        <span>Opaque 32-byte handle</span>
                        {entry.network === 'sepolia' && entry.txHash && /^0x[a-fA-F0-9]{64}$/.test(entry.txHash) ? (
                          <a
                            href={`${SEPOLIA_CONTRACTS.etherscanBaseUrl}/tx/${entry.txHash}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[#E6B23C] hover:underline"
                          >
                            <span>Etherscan tx</span>
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        ) : (
                          <span>{entry.roundId}</span>
                        )}
                      </div>
                    </div>

                    {/* Right: Private Wallet / KMS View */}
                    <div className="p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#7D8596]">
                          Private KMS View
                        </span>
                        <span className="inline-flex items-center gap-1.5 font-mono text-[11.5px] text-[#A2A9B8]">
                          <span
                            aria-hidden="true"
                            className={[
                              'h-[5px] w-[5px] rounded-full',
                              isVerified ? 'bg-[#34D399]/75' : 'bg-[#E6B23C]/80',
                            ].join(' ')}
                          />
                          <span>{isVerified ? 'Verified' : 'Sealed'}</span>
                        </span>
                      </div>

                      {isVerified ? (
                        <div className="rounded-md bg-[#181C23] border border-white/[0.08] px-2.5 py-2 font-mono text-[13px] font-semibold text-[#F4F5F7] break-words">
                          {entry.decryptedValue}
                        </div>
                      ) : (
                        <div className="rounded-md bg-[#14171D] border border-white/[0.07] px-2.5 py-2 font-mono text-[12px] text-[#8E95A5]">
                          Hidden from validators and house until settlement...
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono text-[11px] text-[#6F7685]">
                        <span className="truncate">
                          {entry.proofSignature
                            ? `KMS sig ${entry.proofSignature}`
                            : 'FHE.checkSignatures pending'}
                        </span>
                        <span className="uppercase shrink-0">{entry.network}</span>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
