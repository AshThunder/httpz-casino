import { useState } from 'react';
import { ArrowRight, Play } from 'lucide-react';
import { useCasino } from '@/store/casinoStore';

const HERO_BANNER_SRC = '/art/hero-salon-v2.jpg';

export function HeroBanner() {
  const {
    openGame,
    openPage,
    openConnectModal,
    openWalletDrawer,
    walletConnected,
    walletKind,
    walletAddress,
    wrongNetwork,
    switchToSepolia,
    walletMode,
    sessionActive,
    sessionAddress,
    xrayFeed,
  } = useCasino();
  const [heroArtFailed, setHeroArtFailed] = useState(false);

  const isInbuilt = walletConnected && walletKind === 'inbuilt';
  const isSessionLive = walletConnected && walletKind === 'external' && walletMode === 'session' && sessionActive;
  const shortSession = sessionAddress ? sessionAddress.slice(0, 6) : '';
  const shortWallet = walletAddress ? walletAddress.slice(0, 6) : '';
  const verifiedSepoliaProofs = xrayFeed.filter(
    (entry) => entry.status === 'verified' && entry.network === 'sepolia',
  ).length;

  return (
    <section
      aria-label="HTTPZ Confidential Floor Overview"
      className="grid grid-cols-1 lg:grid-cols-12 gap-3.5"
    >
      {/* Left 2/3 Primary Cinematic Monte Carlo Salon Hero */}
      <div
        className={[
          'group/hero relative lg:col-span-8 overflow-hidden rounded-2xl',
          'bg-[#0A1713] border border-[#E6B23C]/18',
          'px-5 py-6 sm:px-7 sm:py-6 lg:h-[252px]',
          'flex flex-col justify-between min-w-0',
          'shadow-[inset_0_1px_0_rgba(255,255,255,0.1),0_16px_40px_rgba(0,0,0,0.48)]',
        ].join(' ')}
      >
        {/* Top chamfered champagne-gold hairline accent */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-10 top-0 z-20 h-[1.5px] bg-gradient-to-r from-transparent via-[#E6B23C]/55 to-transparent"
        />

        {/* Full-bleed photorealistic Monte Carlo baize & roulette studio plate */}
        {!heroArtFailed ? (
          <img
            src={HERO_BANNER_SRC}
            alt=""
            aria-hidden="true"
            loading="eager"
            decoding="async"
            draggable={false}
            onError={() => setHeroArtFailed(true)}
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-[78%_54%] sm:object-[72%_52%] brightness-[0.98] contrast-[1.03] transition-transform duration-700 ease-out group-hover/hero:scale-[1.025] motion-reduce:transition-none"
          />
        ) : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 stage-table-felt"
          />
        )}

        {/* Mobile emerald-slate scrim for crisp narrow-screen legibility */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[#0A1512]/62 sm:bg-transparent"
        />

        {/* Tinted deep emerald-obsidian directional scrim (preserves wool baize richness) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'linear-gradient(90deg, rgba(8,19,16,0.94) 0%, rgba(9,22,18,0.86) 44%, rgba(10,23,19,0.52) 64%, rgba(10,23,19,0.12) 82%, rgba(10,23,19,0) 100%)',
          }}
        />

        {/* Subtle warm bottom/top studio depth vignette */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(7,15,13,0.22) 0%, rgba(7,15,13,0) 26%, rgba(7,15,13,0) 72%, rgba(6,13,11,0.45) 100%)',
          }}
        />

        {/* Subtle machined brass inset frame hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-2.5 z-10 rounded-xl border border-[#E6B23C]/[0.08]"
        />

        {/* Foreground Content Stack */}
        <div className="relative z-20 flex flex-col justify-between h-full max-w-[490px] min-w-0">
          <div>
            <div className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-[#DFC075]">
              <span
                aria-hidden="true"
                className="h-[5px] w-[5px] rounded-full bg-[#E6B23C]"
              />
              <span>Zama FHEVM · ERC-7984 cUSDT</span>
            </div>

            <h1 className="mt-2 font-display text-[25px] sm:text-[33px] lg:text-[36px] font-bold tracking-[-0.025em] leading-[1.08] text-[#F4F5F7]">
              Private High-Limit Floor.
              <span className="block text-[#E6B23C]">Zero House Sight.</span>
            </h1>

            <p className="mt-2.5 text-[13.5px] sm:text-[14.5px] font-medium leading-snug text-[#B9C3BF]">
              14 encrypted 3D tables · Zero custodial servers · KMS verified
            </p>
          </div>

          <div className="mt-5 lg:mt-0 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => openGame('blackjack')}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-[#F0C156] to-[#DDA42C] hover:from-[#F6CC6B] hover:to-[#E5AE37] px-4 text-[14px] font-bold text-[#0B0E12] shadow-[inset_0_1px_0_rgba(255,244,205,0.6),0_6px_18px_rgba(0,0,0,0.38)] transition-all cursor-pointer whitespace-nowrap active:scale-[0.98]"
            >
              <Play strokeWidth={2.2} className="h-3.5 w-3.5 fill-[#0B0E12]" />
              <span>Play Blackjack</span>
            </button>

            <button
              type="button"
              onClick={() => openWalletDrawer('deposit')}
              className="inline-flex h-10 items-center justify-center rounded-lg bg-[#101A17]/88 hover:bg-[#172420] border border-white/[0.16] hover:border-[#E6B23C]/40 px-4 text-[14px] font-semibold text-[#F4F5F7] backdrop-blur-xs shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-all cursor-pointer whitespace-nowrap active:scale-[0.98]"
            >
              Mint &amp; Shield cUSDT
            </button>
          </div>
        </div>
      </div>

      {/* Right 1/3 Stacked Sculpted Hardware Bento Cards */}
      <div className="lg:col-span-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3 sm:gap-3.5 lg:h-[252px] min-w-0">
        {/* Top Hardware Card: Session Keys */}
        <button
          type="button"
          onClick={() => {
            if (!walletConnected) {
              openConnectModal('Connect a wallet to activate a 0-popup Session Key.');
            } else if (wrongNetwork) {
              void switchToSepolia();
            } else {
              openWalletDrawer('wallet');
            }
          }}
          className={[
            'group relative min-w-0 overflow-hidden rounded-2xl border px-5 py-4 text-left transition-all cursor-pointer flex flex-col justify-between active:scale-[0.99]',
            'bg-gradient-to-b from-[#1D2330] via-[#151A25] to-[#10141D]',
            'hover:from-[#222938] hover:via-[#181E2B]',
            wrongNetwork
              ? 'border-[#F59E0B]/40 hover:border-[#F59E0B]/60'
              : isSessionLive
                ? 'border-[#E6B23C]/32 hover:border-[#E6B23C]/52'
                : 'border-white/[0.1] hover:border-[#E6B23C]/35',
            'shadow-[inset_0_1px_0_rgba(255,255,255,0.11),inset_0_-1px_0_rgba(0,0,0,0.65),0_12px_28px_rgba(0,0,0,0.42)]',
          ].join(' ')}
        >
          {/* Top metallic chamfer highlight */}
          <span
            aria-hidden="true"
            className={[
              'pointer-events-none absolute inset-x-8 top-0 h-[1.5px] bg-gradient-to-r',
              wrongNetwork
                ? 'from-transparent via-[#F59E0B]/65 to-transparent'
                : isSessionLive
                  ? 'from-transparent via-[#E6B23C]/65 to-transparent'
                  : 'from-transparent via-white/25 to-transparent',
            ].join(' ')}
          />

          {/* Subtle corner micro-rivets */}
          <span aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2.5 h-[2.5px] w-[2.5px] rounded-full bg-white/15" />
          <span aria-hidden="true" className="pointer-events-none absolute right-2.5 top-2.5 h-[2.5px] w-[2.5px] rounded-full bg-white/15" />
          <span aria-hidden="true" className="pointer-events-none absolute left-2.5 bottom-2.5 h-[2.5px] w-[2.5px] rounded-full bg-white/10" />
          <span aria-hidden="true" className="pointer-events-none absolute right-2.5 bottom-2.5 h-[2.5px] w-[2.5px] rounded-full bg-white/10" />

          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.13em] text-[#B8C0D0]">
              <span
                aria-hidden="true"
                className={[
                  'h-[6px] w-[6px] rounded-full',
                  wrongNetwork
                    ? 'bg-[#F59E0B]'
                    : isSessionLive
                      ? 'bg-[#E6B23C]'
                      : walletConnected
                        ? 'bg-[#34D399]'
                        : 'bg-[#7D8596]',
                ].join(' ')}
              />
              <span>
                {wrongNetwork
                  ? 'Network · Wrong Chain'
                  : isInbuilt
                    ? 'Inbuilt Wallet · Gas-Free'
                    : isSessionLive
                      ? 'Session Key · Active'
                      : walletConnected
                        ? 'Direct Wallet · EOA'
                        : 'Gas-Free · 0-Popup Play'}
              </span>
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              {wrongNetwork ? (
                <span className="rounded border border-[#F59E0B]/40 bg-[#261D0D] px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-[#FCD34D]">
                  Switch
                </span>
              ) : isSessionLive ? (
                <span className="rounded border border-[#E6B23C]/30 bg-[#1A160D] px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-[#F0C869]">
                  {shortSession}
                </span>
              ) : walletConnected ? (
                <span className="rounded border border-white/[0.14] bg-[#161B26] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#D6DBE5]">
                  {shortWallet}
                </span>
              ) : null}
              <ArrowRight
                strokeWidth={2}
                className="h-3.5 w-3.5 text-[#8E95A5] group-hover:text-[#E6B23C] group-hover:translate-x-0.5 transition-all"
              />
            </div>
          </div>

          <div className="mt-2.5">
            <h2 className="font-display text-[20px] font-bold tracking-[-0.02em] leading-tight text-[#F4F5F7]">
              {isInbuilt ? 'Sponsored Play Active' : 'Instant Gas-Free Play'}
            </h2>
            <p className="mt-1 truncate text-[13px] font-medium text-[#9BA3B4]">
              {wrongNetwork
                ? 'Switch to Ethereum Sepolia (11155111) to wager.'
                : isInbuilt
                  ? '0 popups · Gas sponsored · Manage or export key.'
                  : walletConnected
                    ? 'Sign once · bet across all 14 tables seamlessly.'
                    : '1-click wallet · gas sponsored · export your key.'}
            </p>
          </div>
        </button>

        {/* Bottom Hardware Card: Sepolia Vault Reserve (links directly to #/fairness) */}
        <button
          type="button"
          onClick={() => openPage('fairness')}
          className={[
            'group relative min-w-0 overflow-hidden rounded-2xl border px-5 py-4 text-left transition-all cursor-pointer flex flex-col justify-between active:scale-[0.99]',
            'bg-gradient-to-b from-[#172321] via-[#141A22] to-[#10141C]',
            'hover:from-[#1B2B28] hover:via-[#171E28]',
            'border-[#34C693]/24 hover:border-[#34C693]/44',
            'shadow-[inset_0_1px_0_rgba(255,255,255,0.11),inset_0_-1px_0_rgba(0,0,0,0.65),0_12px_28px_rgba(0,0,0,0.42)]',
          ].join(' ')}
        >
          {/* Top metallic chamfer highlight */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-8 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-[#34C693]/60 to-transparent"
          />

          {/* Subtle corner micro-rivets */}
          <span aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2.5 h-[2.5px] w-[2.5px] rounded-full bg-white/15" />
          <span aria-hidden="true" className="pointer-events-none absolute right-2.5 top-2.5 h-[2.5px] w-[2.5px] rounded-full bg-white/15" />
          <span aria-hidden="true" className="pointer-events-none absolute left-2.5 bottom-2.5 h-[2.5px] w-[2.5px] rounded-full bg-white/10" />
          <span aria-hidden="true" className="pointer-events-none absolute right-2.5 bottom-2.5 h-[2.5px] w-[2.5px] rounded-full bg-white/10" />

          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.13em] text-[#B8C4C0]">
              <span
                aria-hidden="true"
                className="h-[6px] w-[6px] rounded-full bg-[#34C693]"
              />
              <span>Sepolia Reserve</span>
            </span>

            <span className="inline-flex items-center gap-1 shrink-0 font-mono text-[11px] font-semibold text-[#8EE0C0] group-hover:text-[#B4F0D8] transition-colors">
              <span>Proof</span>
              <ArrowRight
                strokeWidth={2}
                className="h-3.5 w-3.5 group-hover:translate-x-0.5 transition-transform"
              />
            </span>
          </div>

          <div className="mt-2.5">
            <h2 className="font-mono-num text-[21px] font-bold tracking-[-0.02em] leading-tight text-[#F4F5F7]">
              1,000,000 <span className="text-[15px] font-semibold text-[#D6DBE5]">cUSDT</span>
            </h2>
            <p className="mt-1 truncate text-[13px] font-medium text-[#9BA3B4]">
              ERC-7984 liquidity · {verifiedSepoliaProofs} verified Sepolia proofs.
            </p>
          </div>
        </button>
      </div>
    </section>
  );
}
