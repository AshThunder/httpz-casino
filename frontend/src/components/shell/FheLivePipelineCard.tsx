import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  EyeOff,
  Loader2,
  Lock,
  ScanEye,
  ShieldCheck,
} from 'lucide-react';
import type { GameMeta } from '@/data/games';
import {
  formatDurationCompact,
  type FheTelemetryRun,
  type FheTelemetryStep,
} from '@/lib/fhe/fheTelemetry';
import { truncateHex, type NetworkMode } from '@/store/casinoStore';
import type { StageProofStatus } from './GameStageFrame';

export type TelemetryTone = 'idle' | 'working' | 'sealed' | 'verified' | 'zero-reveal' | 'error';

export interface DerivedTelemetryMeta {
  tone: TelemetryTone;
  badgeText: string;
  stepProgressText: string | null;
  narration: string;
  isWorking: boolean;
  elapsedMs: number | null;
  txHash: string | null;
  handle: string | null;
}

const ACTIVE_VERB_RE =
  /^(encrypting|submitting|drawing|spinning|dealing|sealing|launching|dropping|sweeping|standing|matching|polling|decrypting|verifying|syncing|settling|folding|calling|cashing|rolling|locking|waiting|confirming|sponsoring|top-up|natural 21 check|player bust|you called liar)/i;

export function isLiveActionMessage(label: string): boolean {
  const trimmed = label.trim();
  if (!trimmed) return false;
  return trimmed.endsWith('...') || ACTIVE_VERB_RE.test(trimmed);
}

export function useLiveElapsedMs(
  run: FheTelemetryRun | null,
  active: boolean,
): number | null {
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!active || !run) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [active, run?.id]);

  if (!run) return null;
  if (run.finishedAt && !active) {
    return Math.max(100, run.finishedAt - run.startedAt);
  }
  return Math.max(0, now - run.startedAt);
}

export function deriveTelemetryMeta(params: {
  run: FheTelemetryRun | null;
  networkMode: NetworkMode;
  proofStatus: StageProofStatus;
  proofLabel: string;
  activeHandle: string | null;
  game: GameMeta;
  elapsedMs: number | null;
}): DerivedTelemetryMeta {
  const { run, networkMode, proofStatus, proofLabel, activeHandle, game, elapsedMs } = params;
  const isSepolia = networkMode === 'sepolia';
  const liveRun = isSepolia ? run : null;

  // 1. Live Sepolia structured run takes precedence
  if (liveRun) {
    const total = liveRun.steps.length;
    const activeIdx = liveRun.steps.findIndex((s) => s.state === 'active');
    const doneCount = liveRun.steps.filter((s) => s.state === 'done').length;

    const narration =
      liveRun.status === 'working' && proofLabel && isLiveActionMessage(proofLabel)
        ? proofLabel
        : liveRun.status === 'error'
          ? liveRun.errorMessage || liveRun.message
          : proofLabel && proofLabel !== game.fheSummary
            ? proofLabel
            : liveRun.message;

    if (liveRun.status === 'working') {
      const activeStep = activeIdx >= 0 ? liveRun.steps[activeIdx] : null;
      const stepNum = activeIdx >= 0 ? activeIdx + 1 : Math.min(total, doneCount + 1);
      const badgeMap: Record<string, string> = {
        encrypt: 'ZKPoK',
        submit: 'SEPOLIA TX',
        decrypt: liveRun.mode === 'private-acl' ? 'EIP-712 ACL' : 'ZAMA KMS',
        verify: liveRun.mode === 'zero-reveal' ? '0-REVEAL' : 'VERIFYING',
      };
      const tag = activeStep ? badgeMap[activeStep.id] ?? 'FHEVM' : 'FHEVM';
      return {
        tone: 'working',
        badgeText: total > 1 ? `${stepNum}/${total} · ${tag}` : tag,
        stepProgressText: total > 0 ? `Step ${stepNum}/${total}` : null,
        narration,
        isWorking: true,
        elapsedMs,
        txHash: liveRun.latestTxHash ?? null,
        handle: activeHandle ?? liveRun.latestHandle ?? null,
      };
    }

    if (liveRun.status === 'error') {
      const failedStep = liveRun.steps.find((s) => s.state === 'error');
      const errText = `${liveRun.errorMessage ?? ''} ${liveRun.message}`.toLowerCase();
      const badgeText =
        errText.includes('relayer') || errText.includes('503') || errText.includes('ring-balancer')
          ? 'RELAYER 503'
          : failedStep?.id === 'encrypt'
            ? 'ENCRYPT ERR'
            : failedStep?.id === 'decrypt'
              ? 'KMS ERR'
              : 'TX FAILED';
      return {
        tone: 'error',
        badgeText,
        stepProgressText: null,
        narration,
        isWorking: false,
        elapsedMs,
        txHash: liveRun.latestTxHash ?? null,
        handle: activeHandle ?? liveRun.latestHandle ?? null,
      };
    }

    if (liveRun.mode === 'zero-reveal') {
      return {
        tone: 'zero-reveal',
        badgeText: 'ZERO-REVEAL',
        stepProgressText: '0 KMS decrypts',
        narration,
        isWorking: false,
        elapsedMs,
        txHash: liveRun.latestTxHash ?? null,
        handle: activeHandle ?? liveRun.latestHandle ?? null,
      };
    }

    if (liveRun.status === 'verified' || proofStatus === 'verified') {
      return {
        tone: 'verified',
        badgeText: 'KMS VERIFIED',
        stepProgressText: total > 0 ? `${total}/${total} Verified` : null,
        narration,
        isWorking: false,
        elapsedMs,
        txHash: liveRun.latestTxHash ?? null,
        handle: activeHandle ?? liveRun.latestHandle ?? null,
      };
    }

    // Sealed private ACL state (e.g., active hand in Blackjack/Mines/Poker/HiLo/Hold'em)
    return {
      tone: 'sealed',
      badgeText: liveRun.mode === 'private-acl' ? 'ACL SEALED' : 'SEALED',
      stepProgressText: total > 0 ? `${doneCount}/${total} Sealed` : null,
      narration,
      isWorking: false,
      elapsedMs,
      txHash: liveRun.latestTxHash ?? null,
      handle: activeHandle ?? liveRun.latestHandle ?? null,
    };
  }

  // 2. Fallback (Practice mode or Sepolia before first live action in session)
  if (!isSepolia && /sepolia\s*#/i.test(proofLabel)) {
    return {
      tone: 'idle',
      badgeText: 'PRACTICE',
      stepProgressText: null,
      narration: game.fheSummary,
      isWorking: false,
      elapsedMs: null,
      txHash: null,
      handle: null,
    };
  }

  const labelActive = isLiveActionMessage(proofLabel);
  if (proofStatus === 'decrypting' || (proofStatus === 'encrypted' && labelActive)) {
    return {
      tone: 'working',
      badgeText: isSepolia ? 'FHEVM LIVE' : 'PRACTICE SIM',
      stepProgressText: null,
      narration: proofLabel || game.fheSummary,
      isWorking: true,
      elapsedMs: null,
      txHash: null,
      handle: activeHandle,
    };
  }

  if (proofStatus === 'verified') {
    return {
      tone: 'verified',
      badgeText: isSepolia ? 'KMS VERIFIED' : 'SIM VERIFIED',
      stepProgressText: null,
      narration: proofLabel || 'KMS Verified',
      isWorking: false,
      elapsedMs: null,
      txHash: null,
      handle: activeHandle,
    };
  }

  if (proofStatus === 'encrypted') {
    const isZeroReveal = /zero kms reveal|sealed forever|encrypted forever/i.test(proofLabel);
    return {
      tone: isZeroReveal ? 'zero-reveal' : 'sealed',
      badgeText: isZeroReveal ? 'ZERO-REVEAL' : isSepolia ? 'SEALED' : 'SIM SEALED',
      stepProgressText: null,
      narration: proofLabel || 'Ciphertext sealed',
      isWorking: false,
      elapsedMs: null,
      txHash: null,
      handle: activeHandle,
    };
  }

  return {
    tone: 'idle',
    badgeText: isSepolia ? 'FHEVM READY' : 'PRACTICE',
    stepProgressText: null,
    narration: proofLabel || game.fheSummary,
    isWorking: false,
    elapsedMs: null,
    txHash: null,
    handle: activeHandle,
  };
}

export function FhePhaseBadge({
  tone,
  text,
  compact = false,
}: {
  tone: TelemetryTone;
  text: string;
  compact?: boolean;
}) {
  const palette =
    tone === 'working'
      ? 'bg-[#E6B23C]/18 border-[#E6B23C]/50 text-[#F8D678]'
      : tone === 'verified'
        ? 'bg-[#34D399]/16 border-[#34D399]/45 text-[#6EE7B7]'
        : tone === 'zero-reveal'
          ? 'bg-[#34D399]/14 border-[#E6B23C]/45 text-[#8EE0C0]'
          : tone === 'sealed'
            ? 'bg-[#E6B23C]/12 border-[#E6B23C]/32 text-[#EED082]'
            : tone === 'error'
              ? 'bg-[#F2485B]/16 border-[#F2485B]/45 text-[#FCA5A5]'
              : 'bg-[#1F2533] border-white/[0.1] text-[#B8C0D0]';

  return (
    <span
      className={[
        'inline-flex shrink-0 items-center gap-1.5 rounded-md border font-mono font-bold uppercase tracking-wider whitespace-nowrap',
        compact ? 'px-1.5 py-0.5 text-[9.5px]' : 'px-2 py-0.5 text-[10.5px]',
        palette,
      ].join(' ')}
    >
      {tone === 'working' ? (
        <Loader2 strokeWidth={2.25} className="h-3 w-3 animate-spin text-[#E6B23C]" />
      ) : tone === 'verified' ? (
        <ShieldCheck strokeWidth={2.1} className="h-3 w-3 text-[#34D399]" />
      ) : tone === 'zero-reveal' ? (
        <EyeOff strokeWidth={2.1} className="h-3 w-3 text-[#34D399]" />
      ) : tone === 'sealed' ? (
        <Lock strokeWidth={2.1} className="h-3 w-3 text-[#E6B23C]" />
      ) : tone === 'error' ? (
        <AlertCircle strokeWidth={2.1} className="h-3 w-3 text-[#F2485B]" />
      ) : (
        <Cpu strokeWidth={2} className="h-3 w-3 text-[#8E95A5]" />
      )}
      <span>{text}</span>
    </span>
  );
}

export function FheInlineStepDots({ steps }: { steps: readonly FheTelemetryStep[] }) {
  if (steps.length === 0) return null;
  return (
    <div
      className="hidden md:flex items-center gap-1 shrink-0"
      aria-label="FHE cryptographic pipeline progress"
    >
      {steps.map((step, idx) => (
        <div key={step.id} className="flex items-center gap-1">
          <span
            title={`${step.label}${step.detail ? ` — ${step.detail}` : ''}`}
            className={[
              'inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold transition-colors whitespace-nowrap',
              step.state === 'active'
                ? 'bg-[#E6B23C]/20 text-[#F8D678] ring-1 ring-[#E6B23C]/45'
                : step.state === 'done'
                  ? 'bg-[#34D399]/12 text-[#6EE7B7]'
                  : step.state === 'error'
                    ? 'bg-[#F2485B]/15 text-[#FCA5A5]'
                    : 'bg-white/[0.04] text-[#6B7280]',
            ].join(' ')}
          >
            <span
              className={[
                'h-1.5 w-1.5 rounded-full',
                step.state === 'active'
                  ? 'bg-[#E6B23C] animate-pulse'
                  : step.state === 'done'
                    ? 'bg-[#34D399]'
                    : step.state === 'error'
                      ? 'bg-[#F2485B]'
                      : 'bg-white/20',
              ].join(' ')}
            />
            <span className="hidden xl:inline">{step.shortLabel}</span>
          </span>
          {idx < steps.length - 1 ? (
            <span
              aria-hidden="true"
              className={[
                'h-[1px] w-2',
                step.state === 'done' ? 'bg-[#34D399]/50' : 'bg-white/12',
              ].join(' ')}
            />
          ) : null}
        </div>
      ))}
    </div>
  );
}

export interface FheLivePipelineCardProps {
  game: GameMeta;
  run: FheTelemetryRun | null;
  meta: DerivedTelemetryMeta;
  networkMode: NetworkMode;
  onOpenXray: () => void;
}

/**
 * Desktop Left-Deck Docked Live FHEVM Pipeline Card (lg+).
 * Sits directly inside the left control aside above the pinned Signer Bar —
 * right beneath the primary wager CTA with zero overlap on the 3D game canvas.
 */
export function FheLivePipelineCard({
  game,
  run,
  meta,
  networkMode,
  onOpenXray,
}: FheLivePipelineCardProps) {
  const isSepolia = networkMode === 'sepolia';
  const liveRun = isSepolia ? run : null;
  const [expanded, setExpanded] = useState<boolean>(false);
  const lastAutoExpandedIdRef = useRef<string | null>(null);

  // Auto-expand whenever a new live Sepolia cryptographic run begins
  useEffect(() => {
    if (!liveRun) return;
    if (liveRun.id !== lastAutoExpandedIdRef.current && liveRun.status === 'working') {
      lastAutoExpandedIdRef.current = liveRun.id;
      setExpanded(true);
    }
  }, [liveRun]);

  // Reset expansion state cleanly when switching tables
  useEffect(() => {
    if (liveRun && liveRun.status === 'working') {
      setExpanded(true);
    } else {
      setExpanded(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.id]);

  // Compact idle / Practice bar when no live Sepolia pipeline run exists yet
  if (!liveRun) {
    return (
      <div className="hidden lg:block shrink-0 border-t border-white/[0.08] bg-[#10141C] px-3.5 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <FhePhaseBadge tone={meta.tone} text={meta.badgeText} compact />
            <span className="truncate font-mono text-[11px] font-medium text-[#A6AEBE]">
              {meta.tone === 'idle' ? `${game.fheType} · ${game.contractName}` : meta.narration}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenXray}
            title="Inspect Ciphertext X-Ray"
            className="shrink-0 font-mono text-[10.5px] font-semibold text-[#8E95A5] hover:text-[#E6B23C] transition-colors cursor-pointer"
          >
            X-Ray
          </button>
        </div>
      </div>
    );
  }

  const borderAccent =
    meta.tone === 'working'
      ? 'border-t-[#E6B23C]/50 bg-[#111622]'
      : meta.tone === 'verified' || meta.tone === 'zero-reveal'
        ? 'border-t-[#34D399]/40 bg-[#10161D]'
        : meta.tone === 'error'
          ? 'border-t-[#F2485B]/45 bg-[#191216]'
          : 'border-t-white/[0.1] bg-[#10141C]';

  return (
    <div
      aria-live="polite"
      className={[
        'hidden lg:block relative shrink-0 border-t transition-colors',
        borderAccent,
      ].join(' ')}
    >
      {/* Animated 2px gold scanline during active FHE execution */}
      {meta.isWorking ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] overflow-hidden bg-[#E6B23C]/15"
        >
          <div className="fhe-scanline h-full w-2/5 bg-gradient-to-r from-transparent via-[#E6B23C] to-transparent" />
        </div>
      ) : null}

      {/* Header Row (always visible, toggles expanded detail) */}
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <FhePhaseBadge tone={meta.tone} text={meta.badgeText} compact />
          {meta.elapsedMs !== null ? (
            <span className="font-mono-num text-[11px] font-semibold text-[#C8CFDC] tabular-nums">
              {formatDurationCompact(meta.elapsedMs)}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 text-[#8E95A5]">
          <span className="font-mono text-[10px] uppercase tracking-wider">
            {expanded ? 'Hide' : 'Pipeline'}
          </span>
          {expanded ? (
            <ChevronDown strokeWidth={2} className="h-3.5 w-3.5" />
          ) : (
            <ChevronUp strokeWidth={2} className="h-3.5 w-3.5" />
          )}
        </div>
      </button>

      {/* Live Narration Preview even when collapsed */}
      {!expanded ? (
        <div className="px-3.5 pb-2 -mt-0.5">
          <p className="truncate font-mono text-[11px] font-medium text-[#D6DCE8]">
            {meta.narration}
          </p>
        </div>
      ) : (
        <div className="px-3.5 pb-2.5 space-y-2">
          {/* High-contrast live narration */}
          <p
            className={[
              'text-[12px] leading-snug font-medium break-words [overflow-wrap:anywhere]',
              meta.tone === 'error' ? 'text-[#FCA5A5]' : 'text-[#F4F5F7]',
            ].join(' ')}
          >
            {meta.narration}
          </p>

          {/* Compact Step-by-Step Cryptographic Timeline */}
          <ol className="space-y-1 rounded-md bg-[#0B0E14]/85 border border-white/[0.07] px-2.5 py-2">
            {liveRun.steps.map((step) => (
              <li
                key={step.id}
                className="flex items-center justify-between gap-2 text-[11px] leading-tight"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  {step.state === 'active' ? (
                    <Loader2
                      strokeWidth={2.2}
                      className="h-3 w-3 shrink-0 animate-spin text-[#E6B23C]"
                    />
                  ) : step.state === 'done' ? (
                    <Check strokeWidth={2.5} className="h-3 w-3 shrink-0 text-[#34D399]" />
                  ) : step.state === 'error' ? (
                    <AlertCircle strokeWidth={2.2} className="h-3 w-3 shrink-0 text-[#F2485B]" />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="mx-[3px] h-1.5 w-1.5 shrink-0 rounded-full bg-white/20"
                    />
                  )}
                  <span
                    className={[
                      'truncate font-semibold',
                      step.state === 'active'
                        ? 'text-[#F8D678]'
                        : step.state === 'done'
                          ? 'text-[#E2E7F0]'
                          : step.state === 'error'
                            ? 'text-[#FCA5A5]'
                            : 'text-[#6E7687]',
                    ].join(' ')}
                  >
                    {step.label}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px]">
                  {step.txHash ? (
                    <a
                      href={`https://sepolia.etherscan.io/tx/${step.txHash}`}
                      target="_blank"
                      rel="noreferrer"
                      title={`View ${step.label} tx on Sepolia Etherscan`}
                      className="inline-flex items-center gap-0.5 text-[#E6B23C] hover:text-[#F5CC6A] transition-colors"
                    >
                      <span>{truncateHex(step.txHash, 4, 3)}</span>
                      <ExternalLink strokeWidth={2} className="h-2.5 w-2.5" />
                    </a>
                  ) : step.detail ? (
                    <span
                      className={[
                        'max-w-[116px] truncate',
                        step.state === 'active' ? 'text-[#CBD2DF]' : 'text-[#858E9F]',
                      ].join(' ')}
                      title={step.detail}
                    >
                      {step.detail}
                    </span>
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

          {/* Footer Quick Links: Handle + X-Ray */}
          <div className="flex items-center justify-between gap-2 font-mono text-[10.5px]">
            <div className="flex min-w-0 items-center gap-2 text-[#9BA3B4]">
              {meta.handle ? (
                <button
                  type="button"
                  onClick={onOpenXray}
                  title="Inspect ciphertext handle in X-Ray"
                  className="truncate hover:text-[#F4F5F7] transition-colors cursor-pointer"
                >
                  hdl {truncateHex(meta.handle, 5, 4)}
                </button>
              ) : (
                <span className="truncate text-[#7E8799]">{game.contractName}</span>
              )}
            </div>

            <button
              type="button"
              onClick={onOpenXray}
              className="inline-flex shrink-0 items-center gap-1 font-semibold text-[#E6B23C] hover:text-[#F5CC6A] transition-colors cursor-pointer"
            >
              <ScanEye strokeWidth={1.9} className="h-3 w-3" />
              <span>X-Ray</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Compact Mobile/Tablet Live FHE Telemetry Strip (< lg).
 * Renders directly beneath the mobile game header bar whenever an FHE operation
 * is actively running or recently settled on Sepolia.
 */
export function FheMobileTelemetryStrip({
  run,
  meta,
  networkMode,
  onOpenXray,
}: {
  run: FheTelemetryRun | null;
  meta: DerivedTelemetryMeta;
  networkMode: NetworkMode;
  onOpenXray: () => void;
}) {
  const isSepolia = networkMode === 'sepolia';
  const liveRun = isSepolia ? run : null;
  if (!liveRun && !meta.isWorking) return null;

  return (
    <div
      aria-live="polite"
      className={[
        'relative flex lg:hidden shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5 transition-colors',
        meta.tone === 'working'
          ? 'border-[#E6B23C]/40 bg-[#141926]'
          : meta.tone === 'verified' || meta.tone === 'zero-reveal'
            ? 'border-[#34D399]/30 bg-[#10171D]'
            : meta.tone === 'error'
              ? 'border-[#F2485B]/40 bg-[#1A1216]'
              : 'border-white/[0.08] bg-[#11151E]',
      ].join(' ')}
    >
      {meta.isWorking ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-[#E6B23C]/15"
        >
          <div className="fhe-scanline h-full w-2/5 bg-gradient-to-r from-transparent via-[#E6B23C] to-transparent" />
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 items-center gap-2">
        <FhePhaseBadge tone={meta.tone} text={meta.badgeText} compact />
        <span className="truncate font-mono text-[11.5px] font-medium text-[#F4F5F7]">
          {meta.narration}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {meta.elapsedMs !== null ? (
          <span className="font-mono-num text-[11px] font-semibold text-[#C8CFDC] tabular-nums">
            {formatDurationCompact(meta.elapsedMs)}
          </span>
        ) : null}
        {meta.txHash ? (
          <a
            href={`https://sepolia.etherscan.io/tx/${meta.txHash}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-0.5 rounded bg-[#1B2231] border border-[#E6B23C]/30 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#F5CC6A]"
          >
            <span>tx</span>
            <ExternalLink strokeWidth={2} className="h-2.5 w-2.5" />
          </a>
        ) : (
          <button
            type="button"
            onClick={onOpenXray}
            className="rounded bg-[#1B2231] border border-white/[0.1] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#D6DCE8]"
          >
            X-Ray
          </button>
        )}
      </div>
    </div>
  );
}
