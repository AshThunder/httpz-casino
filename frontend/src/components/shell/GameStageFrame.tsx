import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ExternalLink, HelpCircle, ScanEye, Star } from 'lucide-react';
import { ThreeWinBurst, type BurstVariant } from '@/components/three/ThreeWinBurst';
import { GAMES_BY_ID, type GameId } from '@/data/games';
import {
  fheTelemetry,
  formatDurationCompact,
  useGameFheTelemetry,
} from '@/lib/fhe/fheTelemetry';
import { truncateHex, useCasino } from '@/store/casinoStore';
import {
  FheInlineStepDots,
  FheLivePipelineCard,
  FheMobileTelemetryStrip,
  FhePhaseBadge,
  deriveTelemetryMeta,
  useLiveElapsedMs,
} from './FheLivePipelineCard';
import { GameIcon } from './GameIcon';

export type StageProofStatus = 'idle' | 'encrypted' | 'decrypting' | 'verified';

export interface GameStageFrameProps {
  gameId: GameId;
  /** Left 320px wager & game controls panel */
  controls: ReactNode;
  /** Right flex-1 interactive game canvas / felt */
  stage: ReactNode;
  /** Optional inline telemetry element anchored top-right inside the stage canvas */
  stageHeaderRight?: ReactNode;
  /** Optional active ciphertext handle displayed in the 40px FHE Proof & Fairness bar */
  activeHandle?: string | null;
  /** Optional current cryptographic proof status */
  proofStatus?: StageProofStatus;
  /** Optional short caption displayed in the 40px FHE Proof & Fairness bar */
  proofLabel?: string;
  /** Optional custom class on the right stage container */
  stageClassName?: string;
}

interface StageWinBurstState {
  key: number;
  big: boolean;
  variant: BurstVariant;
}

const TABLE_FELT_GAMES: ReadonlySet<GameId> = new Set<GameId>([
  'blackjack',
  'roulette',
  'baccarat',
  'three-card-poker',
  'holdem',
  'hilo',
]);

export function GameStageFrame({
  gameId,
  controls,
  stage,
  stageHeaderRight,
  activeHandle,
  proofStatus,
  proofLabel,
  stageClassName,
}: GameStageFrameProps) {
  const {
    openLobby,
    openPage,
    isFavorite,
    toggleFavorite,
    openXrayDrawer,
    openConnectModal,
    openWalletDrawer,
    walletConnected,
    walletKind,
    wrongNetwork,
    switchToSepolia,
    operatorApproved,
    sepoliaBalance,
    cusdtBalanceHandle,
    balanceDecrypted,
    sessionEthBalance,
    walletMode,
    sessionActive,
    xrayFeed,
    liveTape,
    networkMode,
  } = useCasino();

  const game = GAMES_BY_ID[gameId];
  const favorited = isFavorite(gameId);
  const isTableFelt = TABLE_FELT_GAMES.has(gameId);
  const stageSurfaceClass = isTableFelt ? 'stage-table-felt' : 'stage-vault-slate';
  const isSepoliaActive = walletConnected && networkMode === 'sepolia';
  const isInbuiltLive = isSepoliaActive && walletKind === 'inbuilt';
  const isSessionLive = isSepoliaActive && walletKind === 'external' && walletMode === 'session' && sessionActive;
  const isSessionGasLow = isSessionLive && sessionEthBalance < 0.0025;
  const hasSealedCusdtHandle =
    Boolean(cusdtBalanceHandle) && !/^0x0+$/.test(cusdtBalanceHandle);
  const hasCusdtFunded = sepoliaBalance > 0 || (!balanceDecrypted && hasSealedCusdtHandle);
  const setupIncomplete = isSepoliaActive && !wrongNetwork && (!hasCusdtFunded || !operatorApproved);

  // Track latest liveTape entry ID so initial mount or returning to a game never replays old outcomes
  const lastSeenTapeIdRef = useRef<string | null>(liveTape[0]?.id ?? null);
  const [winBurst, setWinBurst] = useState<StageWinBurstState>({
    key: 0,
    big: false,
    variant: 'win',
  });

  useEffect(() => {
    lastSeenTapeIdRef.current = liveTape[0]?.id ?? null;
    // Only resync when switching gameId without remounting
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId]);

  useEffect(() => {
    const latest = liveTape[0];
    if (!latest) return;
    if (latest.id === lastSeenTapeIdRef.current) return;
    lastSeenTapeIdRef.current = latest.id;

    if (latest.gameId === gameId && latest.player === 'You') {
      if (latest.outcome === 'win' && latest.payout > 0) {
        const isBig = latest.multiplier >= 3 || latest.profit >= 200;
        setWinBurst((prev) => ({
          key: prev.key + 1,
          big: isBig,
          variant: isBig ? 'big-win' : 'win',
        }));
      } else if (latest.outcome === 'loss') {
        setWinBurst((prev) => ({
          key: prev.key + 1,
          big: false,
          variant: 'loss',
        }));
      }
    }
  }, [liveTape, gameId]);

  const latestGameXray = xrayFeed.find((entry) => entry.gameId === gameId);
  const liveTelemetryRun = useGameFheTelemetry(gameId);
  const isNewLiveWorking =
    networkMode === 'sepolia' && liveTelemetryRun?.status === 'working';
  const displayHandle = isNewLiveWorking
    ? (liveTelemetryRun.latestHandle ?? null)
    : (activeHandle ?? liveTelemetryRun?.latestHandle ?? latestGameXray?.handle ?? null);
  const resolvedStatus: StageProofStatus =
    proofStatus ??
    (latestGameXray
      ? latestGameXray.status === 'verified'
        ? 'verified'
        : 'encrypted'
      : 'idle');

  const resolvedProofLabel =
    proofLabel ??
    (resolvedStatus === 'encrypted'
      ? 'Ciphertext sealed'
      : resolvedStatus === 'decrypting'
        ? 'Verifying KMS proof'
        : resolvedStatus === 'verified'
          ? 'KMS Verified'
          : game.fheSummary);

  // Keep game-specific status lines synced into the centralized telemetry store for X-Ray
  useEffect(() => {
    if (networkMode !== 'sepolia') return;
    if (!liveTelemetryRun) return;
    if (!proofLabel || proofLabel === game.fheSummary) return;
    if (
      liveTelemetryRun.status === 'working' ||
      (liveTelemetryRun.status === 'verified' && resolvedStatus === 'verified')
    ) {
      fheTelemetry.setMessage(gameId, proofLabel);
    }
  }, [game.fheSummary, gameId, liveTelemetryRun, networkMode, proofLabel, resolvedStatus]);

  const elapsedMs = useLiveElapsedMs(
    networkMode === 'sepolia' ? liveTelemetryRun : null,
    networkMode === 'sepolia' && liveTelemetryRun?.status === 'working',
  );

  const telemetryMeta = deriveTelemetryMeta({
    run: liveTelemetryRun,
    networkMode,
    proofStatus: resolvedStatus,
    proofLabel: resolvedProofLabel,
    activeHandle: displayHandle,
    game,
    elapsedMs,
  });

  const liveRunForDisplay = networkMode === 'sepolia' ? liveTelemetryRun : null;

  return (
    <section
      aria-label={`${game.name} game stage`}
      className="flex min-h-full w-full flex-col bg-[#0E1117] pb-[62px] md:pb-0 lg:h-full lg:max-h-[calc(100dvh-60px)] lg:flex-1 lg:min-h-0 lg:overflow-hidden"
    >
      {/* Compact Mobile & Tablet Game Header Bar (< lg) */}
      <div className="flex lg:hidden shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#12161E] px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={openLobby}
            aria-label="Back to lobby"
            title="Back to lobby"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] text-[#8E95A5] hover:text-[#F4F5F7] transition-colors cursor-pointer active:scale-95"
          >
            <ArrowLeft strokeWidth={1.75} className="h-3.5 w-3.5" />
          </button>
          <GameIcon name={game.iconName} className="h-4 w-4 shrink-0 text-[#E6B23C]" />
          <h1 className="truncate font-display text-[16px] font-bold tracking-tight text-[#F4F5F7]">
            {game.name}
          </h1>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => openPage('help', gameId)}
            aria-label={`View ${game.name} rules and payouts`}
            title="View game rules & payouts"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[#8E95A5] hover:bg-[#1F2533] hover:text-[#F4F5F7] transition-colors cursor-pointer active:scale-95"
          >
            <HelpCircle strokeWidth={1.75} className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => toggleFavorite(gameId)}
            aria-label={favorited ? `Remove ${game.name} from favorites` : `Favorite ${game.name}`}
            title={favorited ? 'Favorited' : 'Add to favorites'}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md hover:bg-[#1F2533] transition-colors cursor-pointer active:scale-95"
          >
            <Star
              strokeWidth={1.75}
              className={[
                'h-4 w-4 transition-colors',
                favorited
                  ? 'fill-[#E6B23C] text-[#E6B23C]'
                  : 'text-[#8E95A5] hover:text-[#F4F5F7]',
              ].join(' ')}
            />
          </button>
        </div>
      </div>

      {/* Compact Mobile & Tablet Live FHE Telemetry Strip (< lg) */}
      <FheMobileTelemetryStrip
        run={liveTelemetryRun}
        meta={telemetryMeta}
        networkMode={networkMode}
        onOpenXray={() => openXrayDrawer(gameId)}
      />

      {/* Upper Split Pane: Mobile = Stage First + Controls Below | Desktop (lg+) = Left 320px Deck + Right Flex-1 Stage */}
      <div className="flex flex-1 flex-col lg:min-h-0 lg:flex-row lg:overflow-hidden">
        {/* Wager Control Deck (2nd on mobile, Left 320px on desktop) */}
        <aside className="order-2 lg:order-1 flex w-full lg:w-[320px] shrink-0 flex-col bg-[#12161E] border-t lg:border-t-0 lg:border-r border-white/[0.08] lg:min-h-0">
          {/* Desktop Compact Table Identity Header (lg+) */}
          <div className="hidden lg:flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] px-3.5 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={openLobby}
                aria-label="Back to lobby"
                title="Back to lobby"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] text-[#8E95A5] hover:text-[#F4F5F7] transition-colors cursor-pointer active:scale-95"
              >
                <ArrowLeft strokeWidth={1.75} className="h-3.5 w-3.5" />
              </button>
              <GameIcon name={game.iconName} className="h-4 w-4 shrink-0 text-[#8E95A5]" />
              <h1 className="truncate font-display text-[17px] font-bold tracking-tight text-[#F4F5F7]">
                {game.name}
              </h1>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => openPage('help', gameId)}
                aria-label={`View ${game.name} rules and payouts`}
                title="View game rules & payouts"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8E95A5] hover:bg-[#1F2533] hover:text-[#F4F5F7] transition-colors cursor-pointer active:scale-95"
              >
                <HelpCircle strokeWidth={1.75} className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => toggleFavorite(gameId)}
                aria-label={favorited ? `Remove ${game.name} from favorites` : `Favorite ${game.name}`}
                title={favorited ? 'Favorited' : 'Add to favorites'}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-[#1F2533] transition-colors cursor-pointer active:scale-95"
              >
                <Star
                  strokeWidth={1.75}
                  className={[
                    'h-3.5 w-3.5 transition-colors',
                    favorited
                      ? 'fill-[#E6B23C] text-[#E6B23C]'
                      : 'text-[#8E95A5] hover:text-[#F4F5F7]',
                  ].join(' ')}
                />
              </button>
            </div>
          </div>

          {/* Control Deck Body: natural scroll on mobile, independent scroll on desktop */}
          <div className="p-3.5 sm:p-4 lg:flex-1 lg:overflow-y-auto">{controls}</div>

          {/* Docked Live Zama FHEVM Execution Pipeline Card (lg+, right beneath CTA, zero 3D canvas overlap) */}
          <FheLivePipelineCard
            game={game}
            run={liveTelemetryRun}
            meta={telemetryMeta}
            networkMode={networkMode}
            onOpenXray={() => openXrayDrawer(gameId)}
          />

          {/* Pinned 1-Line Active Signer Bar (with metallic top chamfer accent, no vertical left stripe) */}
          <div
            className={[
              'relative flex shrink-0 items-center justify-between gap-2 border-t border-white/[0.08] px-3.5 py-2 text-[12.5px] font-medium',
              isSepoliaActive && wrongNetwork
                ? 'bg-[#22190B]'
                : isSessionLive
                  ? 'bg-[#171C27]'
                  : 'bg-[#141821]',
            ].join(' ')}
          >
            {(isSessionLive || (isSepoliaActive && wrongNetwork)) && (
              <span
                aria-hidden="true"
                className={[
                  'pointer-events-none absolute inset-x-4 top-0 h-[1.5px] bg-gradient-to-r',
                  isSepoliaActive && wrongNetwork
                    ? 'from-transparent via-[#F59E0B]/65 to-transparent'
                    : 'from-transparent via-[#E6B23C]/55 to-transparent',
                ].join(' ')}
              />
            )}

            <div className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className={[
                  'h-[6px] w-[6px] shrink-0 rounded-full',
                  isSepoliaActive && wrongNetwork
                    ? 'bg-[#F59E0B]'
                    : setupIncomplete || isSessionGasLow
                      ? 'bg-[#E6B23C]'
                      : isSessionLive
                        ? 'bg-[#E6B23C]'
                        : isSepoliaActive
                          ? 'bg-[#34D399]'
                          : 'bg-[#7D8596]',
                ].join(' ')}
              />
              <span className="truncate">
                {!isSepoliaActive ? (
                  <>
                    <span className="text-[#8E95A5]">Mode: </span>
                    <span className="font-semibold text-[#D6DBE5]">Practice Local</span>
                  </>
                ) : wrongNetwork ? (
                  <span className="font-semibold text-[#FCD34D]">Wrong Network</span>
                ) : setupIncomplete ? (
                  <>
                    <span className="text-[#9BA3B4]">Sepolia: </span>
                    <span className="font-semibold text-[#F5CC6A]">Setup pending</span>
                  </>
                ) : isInbuiltLive ? (
                  <>
                    <span className="font-bold text-[#F4F5F7]">Inbuilt Key</span>
                    <span className="text-[#8EE0C0]"> (Gas-Free)</span>
                  </>
                ) : isSessionLive ? (
                  <>
                    <span className="font-bold text-[#F4F5F7]">Session Key</span>
                    <span className={isSessionGasLow ? 'text-[#FCD34D]' : 'text-[#9BA3B4]'}>
                      {isSessionGasLow ? ' (Low gas)' : ' (0 popups)'}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-[#8E95A5]">Signing: </span>
                    <span className="font-semibold text-[#D6DBE5]">Direct EOA</span>
                  </>
                )}
              </span>
            </div>

            {!walletConnected ? (
              <button
                type="button"
                onClick={() => openConnectModal()}
                className="shrink-0 rounded-md bg-[#E6B23C]/16 hover:bg-[#E6B23C]/26 border border-[#E6B23C]/38 px-2.5 py-0.5 text-[11.5px] font-bold text-[#F5CC6A] transition-colors cursor-pointer whitespace-nowrap"
              >
                Connect
              </button>
            ) : isSepoliaActive && wrongNetwork ? (
              <button
                type="button"
                onClick={() => void switchToSepolia()}
                className="shrink-0 rounded-md bg-[#E6B23C] hover:bg-[#F0C156] px-2.5 py-0.5 text-[11.5px] font-bold text-[#0E1117] transition-colors cursor-pointer whitespace-nowrap"
              >
                Switch
              </button>
            ) : setupIncomplete ? (
              <button
                type="button"
                onClick={() => openWalletDrawer('deposit')}
                className="shrink-0 rounded-md bg-[#E6B23C]/16 hover:bg-[#E6B23C]/26 border border-[#E6B23C]/38 px-2.5 py-0.5 text-[11.5px] font-bold text-[#F5CC6A] transition-colors cursor-pointer whitespace-nowrap"
              >
                Finish
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openWalletDrawer('wallet')}
                className="shrink-0 rounded-md bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.08] hover:border-white/[0.16] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#E2E6EE] hover:text-[#F4F5F7] transition-colors cursor-pointer whitespace-nowrap"
              >
                {isSessionLive ? 'Manage' : 'Switch'}
              </button>
            )}
          </div>
        </aside>

        {/* Interactive 3D Game Stage Canvas (1st on mobile, Right Flex-1 on desktop) */}
        <div
          className={[
            'order-1 lg:order-2 relative flex w-full min-w-0 shrink-0 lg:shrink lg:h-auto lg:min-h-0 lg:max-h-none lg:flex-1 flex-col overflow-hidden',
            stageClassName ? stageClassName : 'h-[46dvh] min-h-[300px] max-h-[440px]',
            stageSurfaceClass,
          ].join(' ')}
        >
          {/* Inset Architectural Brass Hairline Frame for Classic Salon Felt Tables */}
          {isTableFelt && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-2.5 sm:inset-4 z-[1] rounded-xl sm:rounded-2xl border border-[#E6B23C]/12"
            />
          )}

          {stageHeaderRight && (
            <div className="pointer-events-auto absolute right-2.5 top-2 sm:right-4 sm:top-3 z-10 flex items-center gap-2">
              {stageHeaderRight}
            </div>
          )}
          <div className="relative z-[2] flex min-h-0 flex-1 w-full flex-col overflow-hidden">
            {stage}
          </div>

          {/* Non-Blocking Outcome Confetti & Vignette FX Layer (soft top mask keeps outcome plaques crisp) */}
          <div
            aria-hidden="true"
            style={{
              WebkitMaskImage:
                'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.18) 11%, black 22%)',
              maskImage:
                'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.18) 11%, black 22%)',
            }}
            className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
          >
            <ThreeWinBurst
              triggerKey={winBurst.key}
              big={winBurst.big}
              variant={winBurst.variant}
            />
          </div>
        </div>
      </div>

      {/* Bottom Elevated FHE Telemetry & Proof Console Bar (fixed 48px on lg+, zero stage resize) */}
      <footer
        aria-live="polite"
        className={[
          'relative flex flex-wrap lg:flex-nowrap min-h-[46px] lg:h-[48px] shrink-0 items-center justify-between gap-x-3 gap-y-1.5 border-t px-3 sm:px-4 py-2 lg:py-0 text-[12px] transition-colors',
          telemetryMeta.tone === 'working'
            ? 'border-[#E6B23C]/50 bg-[#141926]'
            : telemetryMeta.tone === 'verified' || telemetryMeta.tone === 'zero-reveal'
              ? 'border-[#34D399]/35 bg-[#11171F]'
              : telemetryMeta.tone === 'error'
                ? 'border-[#F2485B]/45 bg-[#1B1217]'
                : 'border-white/[0.09] bg-[#12161E]',
        ].join(' ')}
      >
        {/* Top Animated Gold Scanline during active FHE cryptographic work */}
        {telemetryMeta.isWorking ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[2px] overflow-hidden bg-[#E6B23C]/15"
          >
            <div className="fhe-scanline h-full w-1/3 bg-gradient-to-r from-transparent via-[#E6B23C] to-transparent" />
          </div>
        ) : telemetryMeta.tone === 'verified' || telemetryMeta.tone === 'zero-reveal' ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-[#34D399]/60 to-transparent"
          />
        ) : null}

        {/* Left Cluster: Phase Badge + High-Contrast Live Cryptographic Narration + Inline Stepper */}
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 max-w-full flex-1">
          <FhePhaseBadge tone={telemetryMeta.tone} text={telemetryMeta.badgeText} />

          <span
            title={telemetryMeta.narration}
            className={[
              'min-w-0 flex-1 truncate font-mono text-[11.5px] sm:text-[12.5px] font-medium transition-colors',
              telemetryMeta.tone === 'working'
                ? 'text-[#F8FAFC]'
                : telemetryMeta.tone === 'error'
                  ? 'text-[#FCA5A5]'
                  : telemetryMeta.tone === 'verified' || telemetryMeta.tone === 'zero-reveal'
                    ? 'text-[#E5ECE9]'
                    : 'text-[#C8D0DE]',
            ].join(' ')}
          >
            {telemetryMeta.narration}
          </span>

          {liveRunForDisplay ? <FheInlineStepDots steps={liveRunForDisplay.steps} /> : null}
        </div>

        {/* Right Cluster: Elapsed Clock, Live Sepolia Tx, Ciphertext Handle, Edge/Max, Fairness X-Ray */}
        <div className="flex items-center gap-2 lg:gap-2.5 shrink-0">
          {telemetryMeta.elapsedMs !== null ? (
            <span className="font-mono-num text-[11.5px] font-bold text-[#F5CC6A] tabular-nums whitespace-nowrap">
              {formatDurationCompact(telemetryMeta.elapsedMs)}
            </span>
          ) : null}

          {telemetryMeta.txHash ? (
            <a
              href={`https://sepolia.etherscan.io/tx/${telemetryMeta.txHash}`}
              target="_blank"
              rel="noreferrer"
              title="Inspect live Sepolia transaction on Etherscan"
              className="inline-flex h-7 items-center gap-1 rounded-md bg-[#1A2130] hover:bg-[#232C3F] border border-[#E6B23C]/35 px-2 font-mono text-[11px] font-semibold text-[#F5CC6A] hover:text-[#FBE29D] transition-colors whitespace-nowrap"
            >
              <span>tx {truncateHex(telemetryMeta.txHash, 4, 3)}</span>
              <ExternalLink strokeWidth={2} className="h-3 w-3" />
            </a>
          ) : null}

          {telemetryMeta.handle ? (
            <button
              type="button"
              onClick={() => openXrayDrawer(gameId)}
              title="Inspect handle in Ciphertext X-Ray"
              className="hidden sm:inline-flex h-7 items-center rounded-md bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] px-2 font-mono text-[11px] font-medium text-[#B8C0D0] hover:text-[#F4F5F7] transition-colors cursor-pointer whitespace-nowrap"
            >
              {truncateHex(telemetryMeta.handle, 5, 4)}
            </button>
          ) : null}

          <span className="hidden 2xl:inline font-mono-num text-[11.5px] font-semibold text-[#8E95A5] whitespace-nowrap">
            {game.fheType} · Edge {game.houseEdge}
          </span>

          <button
            type="button"
            onClick={() => openXrayDrawer(gameId)}
            className={[
              'inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap',
              telemetryMeta.tone === 'working'
                ? 'bg-[#221D11] hover:bg-[#2B2415] border-[#E6B23C]/50 text-[#F8D678]'
                : telemetryMeta.tone === 'verified' || telemetryMeta.tone === 'zero-reveal'
                  ? 'bg-[#12241E] hover:bg-[#173028] border-[#34D399]/45 text-[#86EFAC]'
                  : 'bg-[#171C26] hover:bg-[#1F2533] border-white/[0.1] hover:border-white/[0.18] text-[#E2E6EE] hover:text-[#F4F5F7]',
            ].join(' ')}
          >
            <ScanEye
              strokeWidth={1.85}
              className={[
                'h-3.5 w-3.5',
                telemetryMeta.tone === 'working'
                  ? 'text-[#E6B23C]'
                  : telemetryMeta.tone === 'verified' || telemetryMeta.tone === 'zero-reveal'
                    ? 'text-[#34D399]'
                    : 'text-[#9BA3B4]',
              ].join(' ')}
            />
            <span className="sm:hidden">X-Ray</span>
            <span className="hidden sm:inline">Fairness X-Ray</span>
          </button>
        </div>
      </footer>
    </section>
  );
}

/** Optional standardized cUSDT wager input helper for game control decks */
export interface WagerAmountFieldProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  disabled?: boolean;
  label?: string;
}

export function WagerAmountField({
  value,
  onChange,
  min = 1,
  max,
  disabled = false,
  label = 'Wager Amount',
}: WagerAmountFieldProps) {
  const inputId = useId();
  const {
    balance,
    networkMode,
    walletConnected,
    balanceDecrypted,
    openWalletDrawer,
    formatCUSDT,
  } = useCasino();
  const isSealed = networkMode === 'sepolia' && walletConnected && !balanceDecrypted;
  const effectiveMax = Math.max(min, Math.min(balance, max ?? balance));

  const clamp = (n: number) => {
    if (!Number.isFinite(n)) return min;
    return Math.round(Math.max(0, Math.min(effectiveMax, n)) * 100) / 100;
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-[13px]">
        <label htmlFor={inputId} className="font-bold text-[#F4F5F7]">
          {label}
        </label>
        <div className="flex items-center gap-2 whitespace-nowrap">
          <span className="font-mono-num text-[12px] font-semibold text-[#9BA3B4]">
            Bal {formatCUSDT(balance, { hideable: true })}
          </span>
          {!isSealed && balance < min && (
            <button
              type="button"
              onClick={() => openWalletDrawer('deposit')}
              className="font-mono text-[11px] font-bold text-[#E6B23C] hover:text-[#F0C156] cursor-pointer"
            >
              + Add
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <input
            id={inputId}
            name="wager-amount"
            type="number"
            min={min}
            max={balance >= min ? effectiveMax : undefined}
            step="1"
            disabled={disabled}
            value={Number.isFinite(value) ? value : ''}
            onChange={(e) => {
              const parsed = Number.parseFloat(e.target.value);
              onChange(Number.isFinite(parsed) ? Math.max(0, parsed) : 0);
            }}
            className="h-10 w-full rounded-lg bg-[#0E1117] border border-white/[0.1] focus:border-[#E6B23C] px-3 pr-14 font-mono-num text-[15.5px] font-bold text-[#F4F5F7] focus:outline-none disabled:opacity-50"
          />
          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-[11px] font-semibold text-[#9BA3B4]">
            cUSDT
          </span>
        </div>

        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(Math.max(min, Math.round((value / 2) * 100) / 100))}
          className="h-10 w-10 shrink-0 rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.08] font-mono text-[12px] font-bold text-[#E2E6EE] hover:text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-45"
        >
          1/2
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(clamp(value * 2))}
          className="h-10 w-10 shrink-0 rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.08] font-mono text-[12px] font-bold text-[#E2E6EE] hover:text-[#F4F5F7] transition-colors cursor-pointer disabled:opacity-45"
        >
          2x
        </button>
      </div>
    </div>
  );
}
