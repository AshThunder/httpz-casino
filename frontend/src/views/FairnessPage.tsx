import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  FileCode2,
  Lock,
  Play,
  ScanEye,
  ShieldCheck,
  Vault,
} from 'lucide-react';
import { GAMES, type GameCategory, type GameId, type GameIconKey } from '@/data/games';
import { GameIcon } from '@/components/shell';
import { SEPOLIA_CONTRACTS, truncateHex, useCasino } from '@/store/casinoStore';

type RegistryFilter = 'all' | 'core' | 'games';
type MatrixFilter = 'all' | GameCategory;

interface RegistryEntry {
  key: string;
  contractName: string;
  role: string;
  group: 'core' | 'game';
  standardOrType: string;
  address: string;
  gameId?: GameId;
  iconName?: GameIconKey;
}

const AUDIT_STATS = [
  {
    value: '25',
    label: 'Invariants Audited',
    sub: 'INV-1.1 through INV-5.4',
    tone: 'text-[#F4F5F7]',
  },
  {
    value: '86/86',
    label: 'Tests Passing',
    sub: 'Hardhat FHEVM · 9 suites',
    tone: 'text-[#34D399]',
  },
  {
    value: '24/24',
    label: 'Live Sepolia Txs',
    sub: 'Verified on chain 11155111',
    tone: 'text-[#E6B23C]',
  },
  {
    value: '0',
    label: 'Critical / High Open',
    sub: 'All P0 & P1 findings closed',
    tone: 'text-[#34D399]',
  },
] as const;

const AUDIT_HIGHLIGHTS = [
  {
    ref: 'INV-4.5 · INV-4.6',
    title: 'Calibrated EV Tiers (<= 0.98)',
    detail:
      'Recalibrated SealedCrash tail thresholds (eliminating a +16.04% player edge at 6.00x) and ConfidentialDice high-chance payouts (eliminating a +2.60% edge at winChance 93 to 95) so every selectable tier preserves negative player EV <= 0.98.',
  },
  {
    ref: 'INV-1.1 · INV-1.2',
    title: 'Homomorphic FHE.min Bet Clamps',
    detail:
      'Added explicit per-game encrypted MAX_BET clamps via FHE.min(rawBet, MAX_BET) prior to FHE.mul to prevent unchecked modulo 2^64 euint64 payout wraparound, including EncryptedMines K=5, s=20 (525,987,000 bps factor).',
  },
  {
    ref: 'INV-4.7 · INV-4.9',
    title: 'Liar’s Dice Bot & Deal Hardening',
    detail:
      'Hardened LiarsDice bot bidding response against opening 5x6 blind-raise exploits (formerly 99.76% win rate) and resolved duplicate card draw collisions in HeadsUpHoldem so dealt hole cards never mutate at showdown.',
  },
  {
    ref: 'INV-5.3 · INV-5.4 · HCU',
    title: 'HCU Cap, Session Rotation & ZKPoK Binding',
    detail:
      'Shallow _addMod10 and SWAR popcount trees keep all 14 games within Zama FHEVM HCU caps. Session key rotation revokes the prior key automatically, and multi-scalar bets share a single batched inputProof bound to signingAddress.',
  },
  {
    ref: 'INV-2.1..2.5 · INV-3.1',
    title: 'Proven ACL Isolation & Zero-Bet Safety',
    detail:
      'Dealer hole cards, 25-bit mine masks, dice cups, and folded poker hands stay strictly isolated via FHE.allowThis. Underfunded ERC-7984 bets silently yield actualBet = 0 and linear payout formulas strictly return 0.',
  },
] as const;

function formatDeployedDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  const datePart = parsed.toISOString().slice(0, 10);
  const timePart = parsed.toISOString().slice(11, 16);
  return `${datePart} · ${timePart} UTC`;
}

async function copyText(value: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    if (typeof document === 'undefined') return false;
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function FairnessPage() {
  const { openLobby, openGame, openXrayDrawer, openPage } = useCasino();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [registryFilter, setRegistryFilter] = useState<RegistryFilter>('all');
  const [matrixFilter, setMatrixFilter] = useState<MatrixFilter>('all');
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback((id: string, value: string) => {
    void copyText(value).then((ok) => {
      if (!ok) return;
      setCopiedId(id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    });
  }, []);

  const coreEntries = useMemo<RegistryEntry[]>(
    () => [
      {
        key: 'core-cusdt',
        contractName: 'cUSDT (ERC-7984)',
        role: 'Official Zama Confidential Wrapper (1:1)',
        group: 'core',
        standardOrType: 'ERC-7984',
        address: SEPOLIA_CONTRACTS.cUSDT,
      },
      {
        key: 'core-usdtmock',
        contractName: 'USDTMock',
        role: 'Underlying Testnet ERC-20 & Faucet',
        group: 'core',
        standardOrType: 'ERC-20 (6d)',
        address: SEPOLIA_CONTRACTS.usdtMock,
      },
      {
        key: 'core-vault',
        contractName: 'CasinoVault',
        role: 'Shared Bankroll · Single Operator · Session Registry',
        group: 'core',
        standardOrType: 'euint64 Vault',
        address: SEPOLIA_CONTRACTS.casinoVault,
      },
    ],
    [],
  );

  const gameEntries = useMemo<RegistryEntry[]>(
    () =>
      GAMES.map((game) => ({
        key: `game-${game.id}`,
        contractName: game.contractName,
        role: `${game.name} · ${game.category === 'originals' ? 'Original' : 'Classic Table'}`,
        group: 'game',
        standardOrType: game.fheType,
        address: SEPOLIA_CONTRACTS.games[game.id],
        gameId: game.id,
        iconName: game.iconName,
      })),
    [],
  );

  const visibleRegistry = useMemo(() => {
    if (registryFilter === 'core') return coreEntries;
    if (registryFilter === 'games') return gameEntries;
    return [...coreEntries, ...gameEntries];
  }, [coreEntries, gameEntries, registryFilter]);

  const categoryCounts = useMemo(() => {
    let originals = 0;
    let tables = 0;
    for (const g of GAMES) {
      if (g.category === 'originals') originals += 1;
      else tables += 1;
    }
    return { all: GAMES.length, originals, tables };
  }, []);

  const filteredMatrixGames = useMemo(() => {
    if (matrixFilter === 'all') return GAMES;
    return GAMES.filter((game) => game.category === matrixFilter);
  }, [matrixFilter]);

  const etherscan = SEPOLIA_CONTRACTS.etherscanBaseUrl;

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
            Lobby / Provably Fair &amp; Verified Contracts
          </span>
        </div>

        <button
          type="button"
          onClick={() => openXrayDrawer('all')}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] hover:border-white/[0.16] px-3.5 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer whitespace-nowrap active:scale-[0.98]"
        >
          <ScanEye strokeWidth={1.8} className="h-4 w-4 text-[#E6B23C]" />
          <span>Ciphertext X-Ray</span>
        </button>
      </div>

      {/* Page Header */}
      <header className="space-y-2 border-b border-white/[0.08] pb-5">
        <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#E6B23C]">
          On-Chain Verification · Ethereum Sepolia ({SEPOLIA_CONTRACTS.chainId})
        </p>
        <h1 className="font-display text-[28px] sm:text-[36px] font-bold tracking-[-0.025em] leading-[1.1] text-[#F4F5F7]">
          Provably Fair &amp; Vault Reserve
        </h1>
        <p className="max-w-[760px] text-[14.5px] sm:text-[15px] leading-relaxed text-[#9BA3B4]">
          Inspect the live house liquidity proof, copy verified Sepolia contract addresses, compare
          table house edges and FHE types, and review the formal invariant audit.
        </p>
      </header>

      {/* Vault & Proof of Liquidity Hero Panel */}
      <section
        aria-labelledby="vault-proof-heading"
        className="overflow-hidden rounded-xl bg-[#12161E] border border-white/[0.08]"
      >
        <div
          aria-hidden="true"
          className="h-px w-full bg-gradient-to-r from-[#E6B23C]/60 via-[#34D399]/30 to-transparent"
        />

        <div className="p-5 sm:p-7 space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
            <div className="space-y-2 min-w-0">
              <div className="inline-flex items-center gap-2 rounded-md bg-[#171C26] border border-white/[0.08] px-3 py-1.5">
                <Vault strokeWidth={1.75} className="h-3.5 w-3.5 text-[#E6B23C]" />
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#34D399]">
                  Verified Reserve · Proof of Liquidity
                </span>
              </div>
              <h2
                id="vault-proof-heading"
                className="font-display font-mono-num text-[30px] sm:text-[38px] font-bold tracking-[-0.025em] leading-none text-[#F4F5F7]"
              >
                {SEPOLIA_CONTRACTS.liquidityAmount}
              </h2>
              <p className="text-[14px] sm:text-[14.5px] text-[#9BA3B4]">
                Wrapped directly into <strong className="text-[#F4F5F7]">CasinoVault</strong> via
                official Zama Sepolia ERC-7984 <code className="font-mono text-[12.5px] text-[#E6B23C]">cUSDT</code>.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="rounded-lg bg-[#171C26] border border-white/[0.08] px-3.5 py-2.5">
                <div className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#9BA3B4]">
                  Chain ID
                </div>
                <div className="font-mono-num text-[13.5px] font-semibold text-[#F4F5F7]">
                  {SEPOLIA_CONTRACTS.chainId}
                </div>
              </div>
              <div className="rounded-lg bg-[#171C26] border border-white/[0.08] px-3.5 py-2.5 min-w-0">
                <div className="font-mono text-[11px] uppercase tracking-[0.1em] text-[#9BA3B4]">
                  Deployed
                </div>
                <div className="font-mono-num text-[13px] font-semibold text-[#F4F5F7]">
                  {formatDeployedDate(SEPOLIA_CONTRACTS.deployedAt)}
                </div>
              </div>
            </div>
          </div>

          {/* Proof Records Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* CasinoVault Contract */}
            <div className="rounded-xl bg-[#171C26] border border-white/[0.08] p-4 space-y-2.5 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  CasinoVault Reserve Address
                </span>
                <span className="shrink-0 font-mono text-[11px] text-[#E6B23C] whitespace-nowrap">
                  Single Operator
                </span>
              </div>
              <p className="font-mono-num text-[11px] sm:text-[12.5px] text-[#F4F5F7] break-all">
                {SEPOLIA_CONTRACTS.casinoVault}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => handleCopy('hero-vault', SEPOLIA_CONTRACTS.casinoVault)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.08] px-3 text-[12px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
                >
                  {copiedId === 'hero-vault' ? (
                    <>
                      <Check strokeWidth={2.2} className="h-3.5 w-3.5 text-[#34D399]" />
                      <span className="text-[#34D399]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy strokeWidth={1.8} className="h-3.5 w-3.5 text-[#9BA3B4]" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
                <a
                  href={`${etherscan}/address/${SEPOLIA_CONTRACTS.casinoVault}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#12161E] hover:bg-[#1F2533] border border-white/[0.08] px-3 text-[12px] font-medium text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors"
                >
                  <span>Etherscan</span>
                  <ExternalLink strokeWidth={1.75} className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>

            {/* Live Wrap Tx Proof */}
            <div className="rounded-xl bg-[#171C26] border border-white/[0.08] p-4 space-y-2.5 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  Sepolia Wrap Tx Proof
                </span>
                <span className="font-mono text-[11px] text-[#34D399]">Confirmed</span>
              </div>
              <p className="font-mono-num text-[12.5px] sm:text-[13px] text-[#F4F5F7] break-all">
                {SEPOLIA_CONTRACTS.liquidityTxHash}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => handleCopy('hero-tx', SEPOLIA_CONTRACTS.liquidityTxHash)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.08] px-3 text-[12px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
                >
                  {copiedId === 'hero-tx' ? (
                    <>
                      <Check strokeWidth={2.2} className="h-3.5 w-3.5 text-[#34D399]" />
                      <span className="text-[#34D399]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy strokeWidth={1.8} className="h-3.5 w-3.5 text-[#9BA3B4]" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
                <a
                  href={`${etherscan}/tx/${SEPOLIA_CONTRACTS.liquidityTxHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#12161E] hover:bg-[#1F2533] border border-white/[0.08] px-3 text-[12px] font-medium text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors"
                >
                  <span>View Tx</span>
                  <ExternalLink strokeWidth={1.75} className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>

            {/* Encrypted vaultBalanceHandle */}
            <div className="rounded-xl bg-[#171C26] border border-white/[0.08] p-4 space-y-2.5 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  Encrypted vaultBalanceHandle
                </span>
                <span className="font-mono text-[11px] text-[#9BA3B4]">euint64</span>
              </div>
              <p className="font-mono-num text-[12.5px] sm:text-[13px] text-[#E6B23C] break-all">
                {SEPOLIA_CONTRACTS.vaultBalanceHandle}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => handleCopy('hero-handle', SEPOLIA_CONTRACTS.vaultBalanceHandle)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.08] px-3 text-[12px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
                >
                  {copiedId === 'hero-handle' ? (
                    <>
                      <Check strokeWidth={2.2} className="h-3.5 w-3.5 text-[#34D399]" />
                      <span className="text-[#34D399]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy strokeWidth={1.8} className="h-3.5 w-3.5 text-[#9BA3B4]" />
                      <span>Copy Handle</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Deployer Address */}
            <div className="rounded-xl bg-[#171C26] border border-white/[0.08] p-4 space-y-2.5 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  Deployer Address
                </span>
                <span className="font-mono text-[11px] text-[#9BA3B4]">Solidity 0.8.27</span>
              </div>
              <p className="font-mono-num text-[12.5px] sm:text-[13px] text-[#F4F5F7] break-all">
                {SEPOLIA_CONTRACTS.deployer}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => handleCopy('hero-deployer', SEPOLIA_CONTRACTS.deployer)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.08] px-3 text-[12px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
                >
                  {copiedId === 'hero-deployer' ? (
                    <>
                      <Check strokeWidth={2.2} className="h-3.5 w-3.5 text-[#34D399]" />
                      <span className="text-[#34D399]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy strokeWidth={1.8} className="h-3.5 w-3.5 text-[#9BA3B4]" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
                <a
                  href={`${etherscan}/address/${SEPOLIA_CONTRACTS.deployer}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#12161E] hover:bg-[#1F2533] border border-white/[0.08] px-3 text-[12px] font-medium text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors"
                >
                  <span>Etherscan</span>
                  <ExternalLink strokeWidth={1.75} className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          </div>

          {/* Single-Operator ERC-7984 + Homomorphic FHE.min Clamp Explanation */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div className="rounded-lg bg-[#0E1117]/75 border border-white/[0.08] p-4 space-y-1.5">
              <div className="flex items-center gap-2">
                <Lock strokeWidth={1.75} className="h-4 w-4 text-[#E6B23C]" />
                <h3 className="font-display text-[15px] font-semibold text-[#F4F5F7]">
                  Single-Operator ERC-7984 Model
                </h3>
              </div>
              <p className="text-[13.5px] leading-relaxed text-[#9BA3B4]">
                Players grant ERC-7984 operator authority strictly to{' '}
                <code className="font-mono text-[12px] text-[#D6DBE5]">CasinoVault</code> once,
                covering all 14 games. Transfers run through transient ACL grants (
                <code className="font-mono text-[12px] text-[#D6DBE5]">FHE.allowTransient</code>)
                that expire at transaction end.
              </p>
            </div>

            <div className="rounded-lg bg-[#0E1117]/75 border border-white/[0.08] p-4 space-y-1.5">
              <div className="flex items-center gap-2">
                <ShieldCheck strokeWidth={1.75} className="h-4 w-4 text-[#34D399]" />
                <h3 className="font-display text-[15px] font-semibold text-[#F4F5F7]">
                  Homomorphic FHE.min Max-Bet Clamp
                </h3>
              </div>
              <p className="text-[13.5px] leading-relaxed text-[#9BA3B4]">
                All FHEVM arithmetic runs unchecked modulo <span className="font-mono-num">2^64</span>.
                Every contract clamps incoming wagers via{' '}
                <code className="font-mono text-[12px] text-[#D6DBE5]">
                  FHE.min(rawBet, MAX_BET)
                </code>{' '}
                before debiting so payouts never overflow <code className="font-mono text-[12px] text-[#D6DBE5]">euint64</code>{' '}
                or exceed vault capacity.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Complete Live Sepolia Contract Registry */}
      <section aria-labelledby="contract-registry-heading" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <FileCode2 strokeWidth={1.75} className="h-4 w-4 text-[#E6B23C]" />
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#9BA3B4]">
                17 Verified Addresses · Sepolia
              </span>
            </div>
            <h2
              id="contract-registry-heading"
              className="font-display text-[22px] sm:text-[26px] font-bold tracking-[-0.02em] text-[#F4F5F7]"
            >
              Live Sepolia Contract Registry
            </h2>
          </div>

          <div
            role="tablist"
            aria-label="Filter contracts by group"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            {(
              [
                { id: 'all', label: `All (${coreEntries.length + gameEntries.length})` },
                { id: 'core', label: `Core (${coreEntries.length})` },
                { id: 'games', label: `Games (${gameEntries.length})` },
              ] as const
            ).map((tab) => {
              const active = registryFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setRegistryFilter(tab.id)}
                  className={[
                    'inline-flex min-h-[40px] shrink-0 items-center rounded-lg px-3.5 text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap',
                    active
                      ? 'bg-[#E6B23C] text-[#0E1117]'
                      : 'bg-[#12161E] text-[#9BA3B4] border border-white/[0.08] hover:bg-[#171C26] hover:text-[#F4F5F7]',
                  ].join(' ')}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto rounded-xl bg-[#12161E] border border-white/[0.08]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] bg-[#171C26]/70">
                <th className="px-5 py-3.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  Contract
                </th>
                <th className="px-4 py-3.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  Game / Role
                </th>
                <th className="px-4 py-3.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  Type
                </th>
                <th className="px-4 py-3.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  Sepolia Address
                </th>
                <th className="px-5 py-3.5 text-right font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.08]">
              {visibleRegistry.map((row) => {
                const isCopied = copiedId === row.key;
                return (
                  <tr
                    key={row.key}
                    className="hover:bg-[#171C26]/70 transition-colors"
                  >
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={[
                            'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border',
                            row.group === 'core'
                              ? 'bg-[#E6B23C]/10 border-[#E6B23C]/30 text-[#E6B23C]'
                              : 'bg-[#171C26] border-white/[0.08] text-[#9BA3B4]',
                          ].join(' ')}
                        >
                          {row.iconName ? (
                            <GameIcon name={row.iconName} className="h-4 w-4" />
                          ) : (
                            <Vault strokeWidth={1.75} className="h-4 w-4" />
                          )}
                        </span>
                        <span className="font-mono text-[13px] font-semibold text-[#F4F5F7]">
                          {row.contractName}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-[13.5px] text-[#9BA3B4]">
                      {row.role}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span className="inline-flex rounded-md bg-[#171C26] border border-white/[0.08] px-2.5 py-1 font-mono text-[12px] text-[#D6DBE5]">
                        {row.standardOrType}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span
                        title={row.address}
                        className="font-mono-num text-[12.5px] text-[#D6DBE5]"
                      >
                        {truncateHex(row.address, 10, 8)}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopy(row.key, row.address)}
                          aria-label={`Copy ${row.contractName} address`}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.08] px-3 text-[12px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
                        >
                          {isCopied ? (
                            <>
                              <Check strokeWidth={2.2} className="h-3.5 w-3.5 text-[#34D399]" />
                              <span className="text-[#34D399]">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy strokeWidth={1.8} className="h-3.5 w-3.5 text-[#9BA3B4]" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>

                        <a
                          href={`${etherscan}/address/${row.address}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`View ${row.contractName} on Etherscan`}
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] px-3 text-[12px] font-medium text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors"
                        >
                          <span>Scan</span>
                          <ExternalLink strokeWidth={1.75} className="h-3.5 w-3.5" />
                        </a>

                        {row.gameId && (
                          <button
                            type="button"
                            onClick={() => openGame(row.gameId!)}
                            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-[#E6B23C] hover:bg-[#F0C156] px-3.5 text-[12px] font-semibold text-[#0E1117] transition-colors cursor-pointer active:scale-[0.98]"
                          >
                            <Play strokeWidth={2.2} className="h-3 w-3 fill-[#0E1117]" />
                            <span>Play</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile Stacked Cards */}
        <div className="grid grid-cols-1 gap-3 md:hidden">
          {visibleRegistry.map((row) => {
            const isCopied = copiedId === row.key;
            return (
              <div
                key={row.key}
                className="rounded-xl bg-[#12161E] border border-white/[0.08] p-4 space-y-3 min-w-0"
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className={[
                        'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border',
                        row.group === 'core'
                          ? 'bg-[#E6B23C]/10 border-[#E6B23C]/30 text-[#E6B23C]'
                          : 'bg-[#171C26] border-white/[0.08] text-[#9BA3B4]',
                      ].join(' ')}
                    >
                      {row.iconName ? (
                        <GameIcon name={row.iconName} className="h-4 w-4" />
                      ) : (
                        <Vault strokeWidth={1.75} className="h-4 w-4" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="font-mono text-[13px] font-semibold text-[#F4F5F7] break-words">
                        {row.contractName}
                      </div>
                      <div className="text-[12.5px] text-[#9BA3B4]">{row.role}</div>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-md bg-[#171C26] border border-white/[0.08] px-2 py-0.5 font-mono text-[11px] text-[#D6DBE5]">
                    {row.standardOrType}
                  </span>
                </div>

                <div className="rounded-lg bg-[#0E1117] border border-white/[0.08] px-3 py-2 font-mono-num text-[12px] text-[#D6DBE5] flex items-center justify-between gap-2">
                  <span className="truncate">{truncateHex(row.address, 12, 8)}</span>
                  <span className="text-[11px] text-[#9BA3B4] shrink-0">
                    {row.group === 'core' ? 'Core' : 'Game'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy(row.key, row.address)}
                    className="flex-1 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.08] px-3 text-[12.5px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
                  >
                    {isCopied ? (
                      <>
                        <Check strokeWidth={2.2} className="h-3.5 w-3.5 text-[#34D399]" />
                        <span className="text-[#34D399]">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy strokeWidth={1.8} className="h-3.5 w-3.5 text-[#9BA3B4]" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>

                  <a
                    href={`${etherscan}/address/${row.address}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] px-3 text-[12.5px] font-medium text-[#9BA3B4] hover:text-[#F4F5F7] transition-colors"
                  >
                    <span>Etherscan</span>
                    <ExternalLink strokeWidth={1.75} className="h-3.5 w-3.5" />
                  </a>

                  {row.gameId && (
                    <button
                      type="button"
                      onClick={() => openGame(row.gameId!)}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#E6B23C] hover:bg-[#F0C156] px-4 text-[12.5px] font-semibold text-[#0E1117] transition-colors cursor-pointer"
                    >
                      <Play strokeWidth={2.2} className="h-3 w-3 fill-[#0E1117]" />
                      <span>Play</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* House Edge, Max Payout & FHE Type Matrix */}
      <section aria-labelledby="edge-matrix-heading" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-1">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#9BA3B4]">
              Auto-Derived From Live Table Config
            </p>
            <h2
              id="edge-matrix-heading"
              className="font-display text-[22px] sm:text-[26px] font-bold tracking-[-0.02em] text-[#F4F5F7]"
            >
              House Edge, Max Payout &amp; FHE Type Matrix
            </h2>
          </div>

          <div
            role="tablist"
            aria-label="Filter matrix by game category"
            className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            {(
              [
                { id: 'all', label: `All (${categoryCounts.all})` },
                { id: 'originals', label: `Originals (${categoryCounts.originals})` },
                { id: 'tables', label: `Classic Tables (${categoryCounts.tables})` },
              ] as const
            ).map((tab) => {
              const active = matrixFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMatrixFilter(tab.id)}
                  className={[
                    'inline-flex min-h-[40px] shrink-0 items-center rounded-lg px-3.5 text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap',
                    active
                      ? 'bg-[#E6B23C] text-[#0E1117]'
                      : 'bg-[#12161E] text-[#9BA3B4] border border-white/[0.08] hover:bg-[#171C26] hover:text-[#F4F5F7]',
                  ].join(' ')}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Desktop Matrix Table */}
        <div className="hidden md:block overflow-x-auto rounded-xl bg-[#12161E] border border-white/[0.08]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] bg-[#171C26]/70">
                <th className="px-5 py-3.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  Table
                </th>
                <th className="px-4 py-3.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  Category
                </th>
                <th className="px-4 py-3.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  House Edge
                </th>
                <th className="px-4 py-3.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  Max Payout
                </th>
                <th className="px-4 py-3.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  Limits (cUSDT)
                </th>
                <th className="px-4 py-3.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  FHE Type
                </th>
                <th className="px-5 py-3.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[#9BA3B4]">
                  Sealed State Guarantee
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.08]">
              {filteredMatrixGames.map((game) => (
                <tr key={game.id} className="hover:bg-[#171C26]/70 transition-colors">
                  <td className="px-5 py-3.5 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openGame(game.id)}
                      className="inline-flex items-center gap-2.5 text-left font-display text-[14.5px] font-semibold text-[#F4F5F7] hover:text-[#E6B23C] transition-colors cursor-pointer"
                    >
                      <GameIcon name={game.iconName} className="h-4 w-4 text-[#9BA3B4]" />
                      <span>{game.name}</span>
                    </button>
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap text-[13px] text-[#9BA3B4]">
                    {game.category === 'originals' ? 'Originals' : 'Classic Tables'}
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap font-mono-num text-[13px] font-medium text-[#F4F5F7]">
                    {game.houseEdge}
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap font-mono-num text-[13px] font-semibold text-[#E6B23C]">
                    {game.maxPayout}
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap font-mono-num text-[12.5px] text-[#9BA3B4]">
                    {game.minBet.toLocaleString('en-US')} to {game.maxBet.toLocaleString('en-US')}
                  </td>
                  <td className="px-4 py-3.5 whitespace-nowrap">
                    <span className="inline-flex rounded-md bg-[#171C26] border border-white/[0.08] px-2 py-0.5 font-mono text-[12px] text-[#34D399]">
                      {game.fheType}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-[13px] text-[#9BA3B4] max-w-[340px]">
                    {game.fheSummary}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile Stacked Matrix Cards */}
        <div className="grid grid-cols-1 gap-3 md:hidden">
          {filteredMatrixGames.map((game) => (
            <div
              key={game.id}
              className="rounded-xl bg-[#12161E] border border-white/[0.08] p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#171C26] border border-white/[0.08] text-[#E6B23C]">
                    <GameIcon name={game.iconName} className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-display text-[15px] font-semibold text-[#F4F5F7] truncate">
                      {game.name}
                    </div>
                    <div className="text-[12px] text-[#9BA3B4]">
                      {game.category === 'originals' ? 'Originals' : 'Classic Tables'}
                    </div>
                  </div>
                </div>
                <span className="shrink-0 rounded-md bg-[#171C26] border border-white/[0.08] px-2 py-0.5 font-mono text-[12px] text-[#34D399]">
                  {game.fheType}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 rounded-lg bg-[#171C26] border border-white/[0.08] p-3">
                <div>
                  <div className="font-mono text-[11px] text-[#9BA3B4]">Edge</div>
                  <div className="font-mono-num text-[13px] font-semibold text-[#F4F5F7]">
                    {game.houseEdge}
                  </div>
                </div>
                <div>
                  <div className="font-mono text-[11px] text-[#9BA3B4]">Max Pay</div>
                  <div className="font-mono-num text-[13px] font-semibold text-[#E6B23C]">
                    {game.maxPayout}
                  </div>
                </div>
                <div>
                  <div className="font-mono text-[11px] text-[#9BA3B4]">Limits</div>
                  <div className="font-mono-num text-[12px] font-medium text-[#D6DBE5]">
                    {game.minBet}..{game.maxBet}
                  </div>
                </div>
              </div>

              <p className="text-[13px] leading-relaxed text-[#9BA3B4]">{game.fheSummary}</p>

              <button
                type="button"
                onClick={() => openGame(game.id)}
                className="w-full inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-[#1F2533] hover:bg-[#272F40] border border-white/[0.08] text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
              >
                <Play strokeWidth={2} className="h-3.5 w-3.5 text-[#E6B23C]" />
                <span>Open {game.shortName}</span>
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Formal Invariant & Security Audit Summary */}
      <section
        aria-labelledby="audit-summary-heading"
        className="rounded-xl bg-[#12161E] border border-white/[0.08] p-5 sm:p-7 space-y-5"
      >
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
          <div className="space-y-1">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#34D399]">
              SECURITY.md · Threat Model &amp; Verification
            </p>
            <h2
              id="audit-summary-heading"
              className="font-display text-[22px] sm:text-[26px] font-bold tracking-[-0.02em] text-[#F4F5F7]"
            >
              Formal Invariant &amp; Security Audit Summary
            </h2>
            <p className="max-w-[720px] text-[14px] text-[#9BA3B4]">
              Arithmetic bounds, ACL non-interference, vault solvency, game mathematics, and FHEVM
              state machines were audited via inductive proofs and concrete counterexamples.
            </p>
          </div>

          <a
            href={`${SEPOLIA_CONTRACTS.githubRepoUrl}/blob/main/SECURITY.md`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] px-3.5 text-[12.5px] font-semibold text-[#F4F5F7] transition-colors whitespace-nowrap"
          >
            <span>Read Full Report</span>
            <ExternalLink strokeWidth={1.75} className="h-3.5 w-3.5" />
          </a>
        </div>

        {/* 4 Stat Boxes */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          {AUDIT_STATS.map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl bg-[#171C26] border border-white/[0.08] p-4 sm:p-5 space-y-1"
            >
              <div
                className={[
                  'font-display font-mono-num text-[26px] sm:text-[30px] font-bold leading-none',
                  stat.tone,
                ].join(' ')}
              >
                {stat.value}
              </div>
              <div className="pt-1 text-[13.5px] font-semibold text-[#F4F5F7]">{stat.label}</div>
              <div className="font-mono text-[11.5px] text-[#9BA3B4]">{stat.sub}</div>
            </div>
          ))}
        </div>

        {/* Verified Remediation Bullets */}
        <div className="rounded-xl bg-[#171C26] border border-white/[0.08] divide-y divide-white/[0.08]">
          {AUDIT_HIGHLIGHTS.map((item) => (
            <div
              key={item.ref}
              className="p-4 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-start gap-2.5 sm:gap-4"
            >
              <div className="flex items-center gap-2 sm:w-[190px] shrink-0">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#34D399]/15 border border-[#34D399]/30 text-[#34D399]">
                  <Check strokeWidth={2.4} className="h-3.5 w-3.5" />
                </span>
                <span className="font-mono text-[11.5px] font-semibold text-[#E6B23C]">
                  {item.ref}
                </span>
              </div>
              <div className="space-y-1 min-w-0">
                <h3 className="font-display text-[15px] font-semibold text-[#F4F5F7]">
                  {item.title}
                </h3>
                <p className="text-[13.5px] leading-relaxed text-[#9BA3B4]">{item.detail}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Footer cross-links */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-[13px] text-[#9BA3B4]">
            Want to set local session guardrails or inspect privacy boundaries?
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => openPage('about')}
              className="inline-flex min-h-[40px] items-center rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] px-3.5 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
            >
              How FHE Works
            </button>
            <button
              type="button"
              onClick={() => openPage('terms')}
              className="inline-flex min-h-[40px] items-center rounded-lg bg-[#171C26] hover:bg-[#1F2533] border border-white/[0.08] px-3.5 text-[13px] font-semibold text-[#F4F5F7] transition-colors cursor-pointer"
            >
              Responsible Gaming &amp; Terms
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

export default FairnessPage;
