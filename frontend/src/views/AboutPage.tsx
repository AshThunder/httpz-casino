import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Cpu,
  ExternalLink,
  KeyRound,
  Layers,
  Lock,
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import { GAMES } from '@/data/games';
import { SEPOLIA_CONTRACTS, useCasino } from '@/store/casinoStore';

interface WagerFlowStep {
  number: string;
  title: string;
  shortTag: string;
  summary: string;
  primitive: string;
  visibleOnChain: string;
  protectedState: string;
  detail: string;
}

const WAGER_FLOW_STEPS: readonly WagerFlowStep[] = [
  {
    number: '01',
    title: 'Wrap USDT → cUSDT',
    shortTag: 'ERC-7984 Wrapper',
    summary:
      'Mint permissionless Sepolia USDTMock and wrap 1:1 into official Zama ERC-7984 cUSDT (rate = 1, 6 decimals). Balances remain encrypted on Etherscan.',
    primitive: 'cUSDT.wrap(player, amount) -> euint64',
    visibleOnChain: 'Wrap transaction sender and wrapper contract call.',
    protectedState: 'Ongoing cUSDT balance and every confidential transfer amount.',
    detail:
      'A single setOperator call authorizes CasinoVault across all 14 games. Individual game contracts never hold direct transfer rights over your wallet.',
  },
  {
    number: '02',
    title: 'Local ZKPoK Encryption',
    shortTag: 'Client Input Proof',
    summary:
      'Your browser encrypts the wager amount and secret game choices alongside a zero-knowledge input proof bound strictly to the active signer.',
    primitive: 'FHE.fromExternal(encHandle, inputProof)',
    visibleOnChain: 'Opaque bytes32 handle and compact ZK proof calldata.',
    protectedState: 'Plaintext stake, crash auto-eject target, dice direction, and tile picks.',
    detail:
      'Multi-input tables batch every encrypted scalar under one shared proof bound to (contractAddress, signingAddress), preventing replay or substitution.',
  },
  {
    number: '03',
    title: 'Homomorphic Play',
    shortTag: 'On-Chain FHEVM',
    summary:
      'Smart contracts run FHE.add, FHE.sub, FHE.min, and FHE.select directly on ebool, euint8, euint16, euint32, and euint64 ciphertexts with zero house sight.',
    primitive: 'FHE.select(win, FHE.mul(bet, mult), zero)',
    visibleOnChain: 'Method selector, gas fee, and emitted opaque ciphertext handles.',
    protectedState: 'Dealer hole card, 25-tile mine mask, reels, dice cups, and payout math.',
    detail:
      'Because validators compute over encrypted handles without ever seeing keys, neither the house, RPC providers, nor block builders can peek or front-run.',
  },
  {
    number: '04',
    title: 'KMS Threshold Proof',
    shortTag: 'Verified Reveal',
    summary:
      'Only finished reveals pass through Zama KMS publicDecrypt and are verified on-chain via FHE.checkSignatures against stored immutable handles.',
    primitive: 'FHE.checkSignatures(handles, cleartexts, proof)',
    visibleOnChain: 'Final revealed card, roll, or pocket plus verified KMS signature.',
    protectedState: 'Folded poker hands and unrevealed cards remain encrypted forever.',
    detail:
      'Threshold decryption is gated by contract ACLs. Each reveal transition executes strictly once on an acyclic state machine, preventing double settlement.',
  },
] as const;

const SESSION_CAN_DO: readonly string[] = [
  'Sign encrypted gameplay wagers across all 14 tables with zero MetaMask popups',
  'Submit local ZKPoK encrypted inputs bound directly to the ephemeral session signer',
  'Execute Hit, Stand, Reveal Tile, Roll, Spin, Cashout, Bid, Check, Call, and Fold calls',
  'Request client userDecrypt shares for private hands dealt during the active session',
];

const SESSION_CANNOT_DO: readonly string[] = [
  'Withdraw cUSDT funds from your primary wallet to any external address',
  'Unwrap confidential cUSDT back into public ERC-20 USDT tokens',
  'Change ERC-7984 operator permissions or approve external spender contracts',
  'Transfer assets outside CasinoVault, register sub-session keys, or revoke owner keys',
];

const EVOLUTION_ROWS = [
  {
    index: '01',
    era: 'Zecasino (Zcash)',
    verdict: 'Shielded payments only',
    note: 'Private deposits and withdrawals, but a custodial Rust backend controlled balances and house RNG.',
    highlight: false,
  },
  {
    index: '02',
    era: 'Public EVM Casinos',
    verdict: 'Transparent storage',
    note: 'Self-custodial contracts, yet every card, minefield, and target is readable on-chain immediately.',
    highlight: false,
  },
  {
    index: '03',
    era: 'HTTPZ (Zama FHEVM)',
    verdict: 'Shielded house on-chain',
    note: 'Custodial Rust backend deleted completely. Every balance, bet, deck, and die computes encrypted on-chain.',
    highlight: true,
  },
] as const;

const HOUSE_ADVANTAGES = [
  {
    title: 'Instant 1-Click Action',
    tag: 'Zero Queue',
    body: 'Launch Blackjack, Mines, Liar’s Dice, or Heads-Up Hold’em immediately without waiting in empty lobbies for a matched counterparty.',
  },
  {
    title: 'Zero Matchmaking Lockups',
    tag: 'Always Live',
    body: 'Eliminates PvP ghosting griefing where an unresponsive opponent stalls mid-hand and freezes escrowed pots across turns.',
  },
  {
    title: 'Zero Blind-Stake Risk',
    tag: 'Linear Solvency',
    body: 'Eliminates underfunded ERC-7984 silent-zero join free-rolls. Every house payout is strictly linear in the verified debited actualBet handle.',
  },
] as const;

export function AboutPage() {
  const {
    openLobby,
    openPage,
    openConnectModal,
    openWalletDrawer,
    walletConnected,
    walletMode,
    sessionActive,
  } = useCasino();
  const [selectedStep, setSelectedStep] = useState<number>(0);

  const activeStep = WAGER_FLOW_STEPS[selectedStep];
  const isSessionLive = walletConnected && walletMode === 'session' && sessionActive;

  const handlePrevStep = () => {
    setSelectedStep((prev) => (prev === 0 ? WAGER_FLOW_STEPS.length - 1 : prev - 1));
  };

  const handleNextStep = () => {
    setSelectedStep((prev) => (prev === WAGER_FLOW_STEPS.length - 1 ? 0 : prev + 1));
  };

  return (
    <div className="mx-auto w-full max-w-[1360px] px-4 py-5 sm:px-6 lg:px-8 pb-24 md:pb-12 space-y-6">
      {/* Top Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={openLobby}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#12161E] hover:bg-[#171C26] border border-white/[0.08] hover:border-white/[0.16] px-3.5 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
          >
            <ArrowLeft strokeWidth={1.9} className="h-4 w-4 text-[#E6B23C]" />
            <span>Back to Lobby</span>
          </button>
          <span className="hidden sm:inline font-mono text-[12px] text-[#9BA3B4] truncate">
            Lobby / About &amp; How FHE Works
          </span>
        </div>

        <a
          href={SEPOLIA_CONTRACTS.githubRepoUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#12161E] hover:bg-[#171C26] border border-white/[0.08] hover:border-white/[0.16] px-3.5 text-[12.5px] font-medium text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors whitespace-nowrap"
        >
          <span>Source on GitHub</span>
          <ExternalLink strokeWidth={1.75} className="h-3.5 w-3.5" />
        </a>
      </div>

      {/* Page Header */}
      <header className="space-y-2 border-b border-white/[0.08] pb-5">
        <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E6B23C]">
          Protocol Architecture · Zama FHEVM
        </p>
        <h1 className="font-display text-[28px] sm:text-[36px] font-bold tracking-[-0.025em] leading-[1.1] text-[#F4F5F7]">
          About HTTPZ Casino
        </h1>
        <p className="max-w-[740px] text-[14.5px] sm:text-[15px] leading-relaxed text-[#9BA3B4]">
          An end-to-end encrypted on-chain casino on Ethereum Sepolia. Wagers, balances, decks,
          minefields, and dice cups stay sealed inside Zama FHEVM ciphertexts from deal to
          threshold-verified reveal.
        </p>
      </header>

      {/* Hero Editorial Card: Shielded Payments to Shielded House */}
      <section
        aria-labelledby="about-thesis-heading"
        className="relative overflow-hidden rounded-xl bg-[#12161E] border border-white/[0.08]"
      >
        <div
          aria-hidden="true"
          className="h-px w-full bg-gradient-to-r from-[#E6B23C]/60 via-[#E6B23C]/15 to-transparent"
        />

        <div className="p-5 sm:p-7 lg:p-8 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          <div className="lg:col-span-7 space-y-4 min-w-0">
            <div className="inline-flex items-center gap-2 rounded-md bg-[#171C26] border border-white/[0.08] px-3 py-1.5">
              <Sparkles strokeWidth={1.75} className="h-3.5 w-3.5 text-[#E6B23C]" />
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#F4F5F7]">
                Architectural Thesis
              </span>
            </div>

            <h2
              id="about-thesis-heading"
              className="font-display text-[24px] sm:text-[30px] font-bold tracking-[-0.02em] leading-[1.14] text-[#F4F5F7]"
            >
              Shielded Payments to{' '}
              <span className="text-[#E6B23C]">Shielded House</span>
            </h2>

            <p className="text-[14.5px] sm:text-[15px] leading-relaxed text-[#D6DBE5]">
              HTTPZ Casino evolved directly from our earlier Zcash casino,{' '}
              <a
                href="https://github.com/AshThunder/zecasino"
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[13px] text-[#E6B23C] hover:text-[#F0C156] underline underline-offset-4 decoration-[#E6B23C]/40"
              >
                AshThunder/zecasino
              </a>
              . Shielded Zcash transfers hid deposits and payouts, yet the game loop still depended
              on a custodial Rust backend for RNG, dealer state, and player balances.
            </p>

            <p className="text-[14px] sm:text-[15px] leading-relaxed text-[#9BA3B4]">
              In HTTPZ Casino, we deleted the custodial Rust backend completely. Every bet, deck,
              wheel spin, mine mask, die, and chip balance now lives directly on Ethereum Sepolia
              using <strong className="font-semibold text-[#F4F5F7]">Zama FHEVM</strong> and
              official <strong className="font-semibold text-[#F4F5F7]">ERC-7984 cUSDT</strong>.
              There is no off-chain house database to trust, audit, or compromise.
            </p>
          </div>

          <div className="lg:col-span-5 rounded-xl bg-[#171C26] border border-white/[0.08] divide-y divide-white/[0.08] min-w-0">
            {EVOLUTION_ROWS.map((row) => (
              <div
                key={row.index}
                className={[
                  'p-4 sm:p-4.5 space-y-1.5',
                  row.highlight ? 'bg-[#1F2533]/70' : '',
                ].join(' ')}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={[
                        'font-mono-num text-[12px] font-semibold',
                        row.highlight ? 'text-[#E6B23C]' : 'text-[#9BA3B4]',
                      ].join(' ')}
                    >
                      {row.index}
                    </span>
                    <span className="font-display text-[14.5px] font-semibold text-[#F4F5F7]">
                      {row.era}
                    </span>
                  </div>
                  <span
                    className={[
                      'font-mono text-[11px] font-medium px-2 py-0.5 rounded border',
                      row.highlight
                        ? 'text-[#34D399] border-[#34D399]/30 bg-[#34D399]/[0.08]'
                        : 'text-[#9BA3B4] border-white/[0.08] bg-[#12161E]',
                    ].join(' ')}
                  >
                    {row.verdict}
                  </span>
                </div>
                <p className="text-[13.5px] leading-relaxed text-[#9BA3B4]">{row.note}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom Architectural Stat Ribbon */}
        <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-white/[0.08] bg-[#0E1117]/50">
          <div className="px-4 py-3.5 sm:px-6 border-r border-b lg:border-b-0 border-white/[0.08]">
            <div className="font-mono-num text-[18px] sm:text-[20px] font-semibold text-[#F4F5F7]">
              {GAMES.length} Tables
            </div>
            <div className="mt-0.5 text-[12px] text-[#9BA3B4]">All on-chain FHE contracts</div>
          </div>
          <div className="px-4 py-3.5 sm:px-6 border-b lg:border-b-0 lg:border-r border-white/[0.08]">
            <div className="font-mono-num text-[18px] sm:text-[20px] font-semibold text-[#E6B23C]">
              0 Servers
            </div>
            <div className="mt-0.5 text-[12px] text-[#9BA3B4]">Custodial Rust backend deleted</div>
          </div>
          <div className="px-4 py-3.5 sm:px-6 border-r border-white/[0.08]">
            <div className="font-mono-num text-[18px] sm:text-[20px] font-semibold text-[#F4F5F7]">
              1:1 cUSDT
            </div>
            <div className="mt-0.5 text-[12px] text-[#9BA3B4]">Official ERC-7984 wrapper</div>
          </div>
          <div className="px-4 py-3.5 sm:px-6">
            <div className="font-mono-num text-[18px] sm:text-[20px] font-semibold text-[#34D399]">
              {SEPOLIA_CONTRACTS.chainId}
            </div>
            <div className="mt-0.5 text-[12px] text-[#9BA3B4]">Ethereum Sepolia live</div>
          </div>
        </div>
      </section>

      {/* Interactive 4-Step Encrypted Wager Flow */}
      <section aria-labelledby="wager-flow-heading" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-1">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#9BA3B4]">
              Lifecycle of a Bet
            </p>
            <h2
              id="wager-flow-heading"
              className="font-display text-[22px] sm:text-[25px] font-bold tracking-[-0.02em] text-[#F4F5F7]"
            >
              4-Step Encrypted Wager Flow
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <span className="font-mono-num text-[12px] text-[#9BA3B4] mr-1">
              Step {activeStep.number} of 04
            </span>
            <button
              type="button"
              onClick={handlePrevStep}
              aria-label="Previous flow step"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] hover:border-white/[0.16] text-[#F4F5F7] transition-colors cursor-pointer"
            >
              <ChevronLeft strokeWidth={1.85} className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleNextStep}
              aria-label="Next flow step"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] hover:border-white/[0.16] text-[#F4F5F7] transition-colors cursor-pointer"
            >
              <ChevronRight strokeWidth={1.85} className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {WAGER_FLOW_STEPS.map((step, idx) => {
            const isSelected = idx === selectedStep;
            return (
              <button
                key={step.number}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSelectedStep(idx)}
                className={[
                  'group relative flex flex-col justify-between text-left rounded-xl p-5 border transition-colors cursor-pointer min-h-[188px]',
                  isSelected
                    ? 'bg-[#171C26] border-[#E6B23C]/60'
                    : 'bg-[#12161E] border-white/[0.08] hover:bg-[#171C26] hover:border-white/[0.16]',
                ].join(' ')}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={[
                        'font-mono-num text-[12px] font-semibold tracking-[0.06em]',
                        isSelected ? 'text-[#E6B23C]' : 'text-[#9BA3B4]',
                      ].join(' ')}
                    >
                      {step.number} · {step.shortTag}
                    </span>
                    <span
                      className={[
                        'h-2 w-2 rounded-full transition-colors',
                        isSelected ? 'bg-[#E6B23C]' : 'bg-white/[0.14] group-hover:bg-white/[0.3]',
                      ].join(' ')}
                    />
                  </div>

                  <h3 className="font-display text-[17px] font-semibold tracking-[-0.015em] text-[#F4F5F7]">
                    {step.title}
                  </h3>

                  <p className="text-[13.5px] leading-relaxed text-[#9BA3B4]">{step.summary}</p>
                </div>

                <div className="mt-4 pt-3 border-t border-white/[0.08] flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-[#9BA3B4] group-hover:text-[#F4F5F7] transition-colors">
                    {isSelected ? 'Inspecting trace' : 'Inspect step'}
                  </span>
                  <ArrowRight
                    strokeWidth={1.75}
                    className={[
                      'h-3.5 w-3.5 transition-transform',
                      isSelected
                        ? 'text-[#E6B23C] translate-x-0.5'
                        : 'text-[#9BA3B4] group-hover:translate-x-0.5',
                    ].join(' ')}
                  />
                </div>
              </button>
            );
          })}
        </div>

        {/* Active Step Inspector Panel */}
        <div className="rounded-xl bg-[#171C26] border border-white/[0.08] p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.08] pb-3.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <Cpu strokeWidth={1.75} className="h-4 w-4 shrink-0 text-[#E6B23C]" />
              <span className="font-display text-[16px] font-semibold text-[#F4F5F7]">
                {activeStep.number} · {activeStep.title}
              </span>
            </div>
            <code className="font-mono text-[12px] text-[#E6B23C] bg-[#0E1117] border border-white/[0.08] rounded-md px-2.5 py-1 overflow-x-auto max-w-full">
              {activeStep.primitive}
            </code>
          </div>

          <p className="text-[14px] sm:text-[14.5px] leading-relaxed text-[#D6DBE5]">
            {activeStep.detail}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div className="rounded-lg bg-[#12161E] border border-white/[0.08] p-4 space-y-1">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                Visible on Sepolia Etherscan
              </div>
              <p className="text-[13.5px] leading-relaxed text-[#D6DBE5]">
                {activeStep.visibleOnChain}
              </p>
            </div>
            <div className="rounded-lg bg-[#12161E] border border-[#34D399]/25 p-4 space-y-1">
              <div className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#34D399]">
                Encrypted Under FHEVM
              </div>
              <p className="text-[13.5px] leading-relaxed text-[#D6DBE5]">
                {activeStep.protectedState}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Zero-Popup Session Keys Architecture Card */}
      <section
        aria-labelledby="session-keys-heading"
        className="rounded-xl bg-[#12161E] border border-white/[0.08] p-5 sm:p-7 space-y-5"
      >
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-[700px]">
            <div className="flex flex-wrap items-center gap-2">
              <KeyRound strokeWidth={1.75} className="h-4 w-4 text-[#E6B23C]" />
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E6B23C]">
                CasinoVault.registerSessionKey · 6h TTL
              </span>
              <span
                className={[
                  'font-mono text-[11px] px-2 py-0.5 rounded border',
                  isSessionLive
                    ? 'text-[#34D399] border-[#34D399]/30 bg-[#34D399]/[0.08]'
                    : 'text-[#9BA3B4] border-white/[0.08] bg-[#171C26]',
                ].join(' ')}
              >
                {isSessionLive
                  ? 'Session Active'
                  : walletConnected
                    ? 'Direct Wallet (EOA)'
                    : 'Not Connected'}
              </span>
            </div>
            <h2
              id="session-keys-heading"
              className="font-display text-[22px] sm:text-[26px] font-bold tracking-[-0.02em] text-[#F4F5F7]"
            >
              Zero-Popup Session Keys Architecture
            </h2>
            <p className="text-[14px] sm:text-[14.5px] leading-relaxed text-[#9BA3B4]">
              Authorize an ephemeral browser signer once for up to 6 hours so every Hit, Tile Pick,
              or Spin executes without a MetaMask modal. Rotating a key automatically invalidates
              the previous signer, and your primary wallet can call{' '}
              <code className="font-mono text-[12.5px] text-[#F4F5F7]">revokeSessionKey</code> at
              any moment.
            </p>
          </div>

          <button
            type="button"
            onClick={() =>
              walletConnected
                ? openWalletDrawer('wallet')
                : openConnectModal('Connect a wallet to authorize a 0-popup Session Key.')
            }
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.12] px-4 text-[13.5px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
          >
            <KeyRound strokeWidth={1.8} className="h-4 w-4 text-[#E6B23C]" />
            <span>{walletConnected ? 'Manage Session Key' : 'Connect to Enable'}</span>
          </button>
        </div>

        {/* 2-Column Permission Matrix */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* CAN DO */}
          <div className="rounded-xl bg-[#171C26] border border-white/[0.08] overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-white/[0.08] bg-[#34D399]/[0.05]">
              <span className="font-display text-[15px] font-semibold text-[#F4F5F7]">
                Session Key CAN Do
              </span>
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-[#34D399]">
                Allowed Scope
              </span>
            </div>
            <ul className="divide-y divide-white/[0.08]">
              {SESSION_CAN_DO.map((item) => (
                <li key={item} className="flex items-start gap-3 px-4 sm:px-5 py-3.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#34D399]/15 border border-[#34D399]/30 text-[#34D399]">
                    <Check strokeWidth={2.4} className="h-3.5 w-3.5" />
                  </span>
                  <span className="text-[14px] leading-relaxed text-[#D6DBE5]">{item}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* CANNOT DO */}
          <div className="rounded-xl bg-[#171C26] border border-white/[0.08] overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-white/[0.08] bg-[#D1435B]/[0.06]">
              <span className="font-display text-[15px] font-semibold text-[#F4F5F7]">
                Session Key CANNOT Do
              </span>
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-[#D1435B]">
                Hard Blocked
              </span>
            </div>
            <ul className="divide-y divide-white/[0.08]">
              {SESSION_CANNOT_DO.map((item) => (
                <li key={item} className="flex items-start gap-3 px-4 sm:px-5 py-3.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#D1435B]/15 border border-[#D1435B]/30 text-[#D1435B]">
                    <X strokeWidth={2.4} className="h-3.5 w-3.5" />
                  </span>
                  <span className="text-[14px] leading-relaxed text-[#D6DBE5]">{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="rounded-lg bg-[#0E1117]/70 border border-white/[0.08] px-4 py-3 flex items-start gap-3">
          <Lock strokeWidth={1.75} className="h-4 w-4 shrink-0 text-[#9BA3B4] mt-0.5" />
          <p className="text-[13px] leading-relaxed text-[#9BA3B4]">
            Single-hop enforcement: <code className="font-mono text-[12px] text-[#D6DBE5]">resolveActor</code>{' '}
            maps an active session key strictly to its owner for registered game calls. Session
            signers cannot escalate permissions or delegate to secondary keys.
          </p>
        </div>
      </section>

      {/* All 14 Tables: Pure vs. House Note */}
      <section
        aria-labelledby="pure-vs-house-heading"
        className="rounded-xl bg-[#12161E] border border-white/[0.08] p-5 sm:p-7 space-y-5"
      >
        <div className="space-y-1.5 max-w-[760px]">
          <div className="flex items-center gap-2">
            <Layers strokeWidth={1.75} className="h-4 w-4 text-[#E6B23C]" />
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#9BA3B4]">
              Table Model · 14 Encrypted Contracts
            </span>
          </div>
          <h2
            id="pure-vs-house-heading"
            className="font-display text-[22px] sm:text-[26px] font-bold tracking-[-0.02em] text-[#F4F5F7]"
          >
            All 14 Tables: Single-Player vs. Encrypted House
          </h2>
          <p className="text-[14px] sm:text-[14.5px] leading-relaxed text-[#9BA3B4]">
            Our formal invariant audit identified structural griefing risks in open PvP escrow
            rooms under confidential ERC-7984 balances. Every table in HTTPZ Casino v2 runs directly
            against the verified <strong className="text-[#F4F5F7]">CasinoVault</strong> house
            bankroll, pairing true hidden-information cryptography with immediate single-player flow.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {HOUSE_ADVANTAGES.map((card) => (
            <div
              key={card.title}
              className="rounded-xl bg-[#171C26] border border-white/[0.08] p-5 space-y-2"
            >
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#E6B23C]">
                {card.tag}
              </span>
              <h3 className="font-display text-[17px] font-semibold text-[#F4F5F7]">
                {card.title}
              </h3>
              <p className="text-[13.5px] leading-relaxed text-[#9BA3B4]">{card.body}</p>
            </div>
          ))}
        </div>

        <p className="text-[13px] leading-relaxed text-[#9BA3B4] border-t border-white/[0.08] pt-4">
          Hidden-information guarantees remain intact across every salon game: in{' '}
          <span className="text-[#F4F5F7]">Three Card Poker</span> and{' '}
          <span className="text-[#F4F5F7]">Texas Hold&apos;em</span>, folding transitions directly
          to settled state without calling{' '}
          <code className="font-mono text-[12px] text-[#D6DBE5]">makePubliclyDecryptable</code>, so
          folded hole cards can never be decrypted on-chain.
        </p>
      </section>

      {/* Clean CTA Strip */}
      <section
        aria-label="Explore next"
        className="rounded-xl bg-[#171C26] border border-white/[0.08] p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
      >
        <div className="space-y-1">
          <h2 className="font-display text-[19px] font-semibold text-[#F4F5F7]">
            Ready to inspect the vault or take a seat?
          </h2>
          <p className="text-[13.5px] text-[#9BA3B4]">
            Verify all 17 live Sepolia contracts, review table rules, or shield free testnet cUSDT.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => openWalletDrawer('deposit')}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-[#E6B23C] hover:bg-[#F0C156] px-4 text-[13.5px] font-semibold text-[#0E1117] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
          >
            <Wallet strokeWidth={2} className="h-4 w-4" />
            <span>Mint &amp; Shield cUSDT</span>
          </button>

          <button
            type="button"
            onClick={() => openPage('fairness')}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.1] px-4 text-[13.5px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
          >
            <ShieldCheck strokeWidth={1.85} className="h-4 w-4 text-[#34D399]" />
            <span>Provably Fair</span>
          </button>

          <button
            type="button"
            onClick={() => openPage('help')}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-[#12161E] hover:bg-[#1F2533] border border-white/[0.08] px-4 text-[13.5px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
          >
            <BookOpen strokeWidth={1.85} className="h-4 w-4 text-[#9BA3B4]" />
            <span>Rules &amp; Help</span>
          </button>

          <button
            type="button"
            onClick={openLobby}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-[#12161E] hover:bg-[#1F2533] border border-white/[0.08] px-4 text-[13.5px] font-semibold text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
          >
            <span>Lobby</span>
            <ArrowRight strokeWidth={1.85} className="h-3.5 w-3.5" />
          </button>
        </div>
      </section>
    </div>
  );
}

export default AboutPage;
