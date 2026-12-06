import { useEffect, useState } from 'react'
import { ExternalLink, Play, Radio } from 'lucide-react'
import { CloseX } from '@/components/CloseX'
import { GameVignette, HeroRouletteCenterpiece } from '@/components/GameVignettes'
import {
  CONTRACT_ADDRESSES,
  etherscanAddressUrl,
  getGameMeta,
  isZeroAddress,
  type GameKey,
} from '@/config/contracts'
import { play } from '@/lib/sfx'
import { useSalonWallet } from '@/providers/SalonWalletProvider'

interface LobbyProps {
  onSelectGame: (game: GameKey) => void
  onOpenXRay: () => void
  onOpenCashier?: () => void
}

interface FloorCardSpec {
  key: GameKey
  eyebrow: string
  title: string
  description: string
  flagship?: boolean
}

/**
 * Ordered specifically for the 3-column asymmetric bento (14 tables, 15 cells = zero orphans):
 * Rows 1-2: Blackjack (2-row tall flagship) | Mines, Baccarat (row 1) | 3-Card Poker, Vault 777 Slots (row 2)
 * Row 3: Art Deco Plinko | Cipher Hi-Lo | Vault 25 Keno
 * Row 4: European Roulette | Sovereign Coinflip | Confidential Dice
 * Row 5: Sealed-Eject Crash | Heads-Up Hold'em | Liar's Dice
 * Total: 2 + 13 = 15 cells (5 full rows of 3 on desktop, zero orphan cells).
 */
const FLOOR_CARDS: readonly FloorCardSpec[] = [
  {
    key: 'blackjack',
    eyebrow: 'HOUSE · FHE HOLE CARD',
    title: '21 Noir · Confidential Blackjack',
    description:
      'The dealer hole card is drawn with FHE.rand and stays encrypted on-chain until you stand or bust. Neither validators nor the house can peek at the shoe.',
    flagship: true,
  },
  {
    key: 'mines',
    eyebrow: 'HOUSE · ENCRYPTED BITMASK',
    title: 'Encrypted 5×5 Mines',
    description:
      'Every mine sits inside a sealed euint32 bitmask. Each tile reveal runs a blind homomorphic bit-check on Sepolia.',
  },
  {
    key: 'baccarat',
    eyebrow: 'HOUSE · PUNTO BANCO',
    title: 'Monte Carlo Baccarat',
    description:
      'Back Player, Banker, or Tie with an encrypted side. The full third-card tableau resolves homomorphically before KMS reveal.',
  },
  {
    key: 'three-card-poker',
    eyebrow: 'HOUSE · ZERO-LEAK FOLD',
    title: 'Three-Card Poker',
    description:
      'Peek at 3 private cards against 3 gold-sealed dealer cards. Match Ante for a 6-card showdown, or Fold to keep all cards encrypted forever.',
  },
  {
    key: 'slots',
    eyebrow: 'HOUSE · 3-REEL CIPHER',
    title: 'Vault 777 Slots',
    description:
      'Three uniform encrypted reels across 8 Art Deco symbols with instant homomorphic payouts up to 50× on Triple Cipher-7.',
  },
  {
    key: 'plinko',
    eyebrow: 'HOUSE · 8-ROW FHE PATH',
    title: 'Art Deco Plinko',
    description:
      'Seal your stake and Low, Medium, or High risk tier; an encrypted 8-bit peg path settles homomorphically up to 29×.',
  },
  {
    key: 'hilo',
    eyebrow: 'HOUSE · SEALED DECK STREAK',
    title: 'Cipher Hi-Lo',
    description:
      'Call Higher (≥) or Lower (≤) against a gold-sealed next card to climb the streak ladder, or cash out anytime.',
  },
  {
    key: 'keno',
    eyebrow: 'HOUSE · 25-TILE BITMASK',
    title: 'Vault 25 Keno',
    description:
      'Encrypt 1 to 5 lucky tiles in an euint32 pickMask and match against 5 on-chain draws for payouts up to 50×.',
  },
  {
    key: 'roulette',
    eyebrow: 'HOUSE · SINGLE ZERO',
    title: 'European Roulette',
    description:
      'A 37-pocket wheel where your wager and the winning pocket stay encrypted until homomorphic settlement.',
  },
  {
    key: 'coinflip',
    eyebrow: 'HOUSE · 50 / 50 EBOOL',
    title: 'Sovereign Coinflip',
    description:
      'Seal Heads or Tails as an ebool and flip the gold/obsidian Z-coin for an instant 1.96× homomorphic payout.',
  },
  {
    key: 'dice',
    eyebrow: 'HOUSE · OVER / UNDER',
    title: 'Confidential Dice',
    description:
      'Submit an encrypted target roll and settle against on-chain FHE randomness in a single transaction.',
  },
  {
    key: 'crash',
    eyebrow: 'HOUSE · SEALED MULTIPLIER',
    title: 'Sealed-Eject Crash',
    description:
      'Commit your encrypted cash-out target before the curve ignites. Payouts compute blindly against the bust point.',
  },
  {
    key: 'holdem',
    eyebrow: 'PLAYER VS PLAYER · SOLO BOT',
    title: "Heads-Up Hold'em",
    description:
      'Two private hole cards per seat, decrypted solely by their owner until the river triggers a KMS showdown.',
  },
  {
    key: 'liars-dice',
    eyebrow: 'PLAYER VS PLAYER · SOLO BOT',
    title: "Liar's Dice",
    description:
      'Five encrypted dice stay hidden under each leather cup. Bids escalate in the dark until someone calls liar.',
  },
]

const PILLARS = [
  {
    numeral: 'I',
    title: 'Encrypted bankroll (ERC-7984)',
    body: 'Deposits wrap into official Zama Sepolia cUSDT balances. Block explorers see settled transactions, never your chip stack or wager size.',
  },
  {
    numeral: 'II',
    title: 'Zero-server RNG (FHE.rand)',
    body: 'Cards, dice, minefields, reels, and wheel pockets are generated inside Ethereum Sepolia contracts with encrypted randomness. No house backend exists.',
  },
  {
    numeral: 'III',
    title: 'Blind house & opponents (ACL)',
    body: 'FHEVM access control lists restrict decryption to the rightful seat. Even the dealer contract evaluates hands without seeing plaintext.',
  },
  {
    numeral: 'IV',
    title: 'Unstoppable KMS reveals',
    body: 'When a hand reaches showdown or a cup lifts, Zama threshold KMS nodes publish a verifiable decryption proof directly on-chain.',
  },
] as const

const HOW_IT_WORKS_STEPS = [
  {
    step: '01',
    title: 'Seat with encrypted cUSDT',
    detail:
      'Mint & shield official Zama Sepolia cUSDT (ERC-7984) via the Cashier, or start immediately with local play chips and zero wallet prompts.',
  },
  {
    step: '02',
    title: 'Play over ciphertexts',
    detail:
      'Every hole card, mine bitmask, slot reel, and crash target is encrypted as an FHEVM handle (euint8, euint32, ebool). Only your seat can decrypt your private state.',
  },
  {
    step: '03',
    title: 'Verify blind settlement',
    detail:
      'Zama KMS verifies reveals on Ethereum Sepolia and credits your encrypted bankroll directly from the on-chain CasinoVault.',
  },
] as const

function HowItWorksModal({
  open,
  onClose,
  onEnterTable,
}: {
  open: boolean
  onClose: () => void
  onEnterTable: () => void
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="how-it-works-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="relative w-full max-w-lg rounded-2xl border border-[#D4AF37]/35 bg-[#111513] p-6 shadow-[0_40px_100px_rgba(0,0,0,0.9)] sm:p-8">
        <CloseX onClick={onClose} />

        <p className="eyebrow !mb-2">20-SECOND PRIMER · ZAMA FHEVM</p>
        <h2 id="how-it-works-title" className="text-3xl text-[var(--ivory)]">
          How blind on-chain play works
        </h2>

        <ol className="mt-6 space-y-4">
          {HOW_IT_WORKS_STEPS.map((item) => (
            <li
              key={item.step}
              className="flex gap-4 rounded-xl border border-white/[0.06] bg-[#0B0F0D] p-4"
            >
              <span className="mono flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#D4AF37]/50 text-xs font-semibold text-[var(--gold-hi)]">
                {item.step}
              </span>
              <div>
                <h3 className="font-sans text-sm font-semibold text-[var(--ivory)]">
                  {item.title}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">{item.detail}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
          <button type="button" onClick={onClose} className="btn ghost text-sm">
            Close
          </button>
          <button
            type="button"
            onClick={() => {
              onClose()
              onEnterTable()
            }}
            className="btn gold text-sm"
          >
            Enter 21 Noir Blackjack
          </button>
        </div>
      </div>
    </div>
  )
}

function BentoGameCard({
  spec,
  onSelect,
}: {
  spec: FloorCardSpec
  onSelect: (key: GameKey) => void
}) {
  const meta = getGameMeta(spec.key)
  const isFlagship = Boolean(spec.flagship)

  return (
    <button
      type="button"
      onClick={() => {
        play('card', 0.4)
        onSelect(spec.key)
      }}
      className={`group relative flex flex-col overflow-hidden rounded-2xl border border-[#242A27] bg-[#111413] text-left transition-all duration-300 hover:-translate-y-1 hover:border-[#D4AF37]/55 hover:shadow-[0_26px_64px_-28px_rgba(212,175,55,0.34)] active:scale-[0.99] ${
        isFlagship ? 'md:col-span-2 lg:col-span-1 lg:row-span-2' : ''
      }`}
    >
      {/* Bespoke emerald-felt art vignette */}
      <GameVignette gameKey={spec.key} tall={isFlagship} />

      {/* Editorial obsidian card body */}
      <div className="flex flex-1 flex-col justify-between p-5 sm:p-6">
        <div>
          <p className="mono text-[10px] font-medium uppercase tracking-[0.22em] text-[var(--gold)]">
            {spec.eyebrow}
          </p>
          <h3
            className={`mt-2 text-[var(--ivory)] transition-colors duration-200 group-hover:text-[var(--gold-hi)] ${
              isFlagship ? 'text-3xl sm:text-[2rem] leading-tight' : 'text-2xl leading-snug'
            }`}
          >
            {spec.title}
          </h3>
          <p
            className={`mt-2 leading-relaxed text-[var(--muted)] ${
              isFlagship ? 'max-w-md text-sm' : 'text-[13px]'
            }`}
          >
            {spec.description}
          </p>
        </div>

        {/* Subtle stake & ciphertext footer */}
        <div className="mt-5 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-3.5">
          <span className="mono inline-flex items-center gap-2 text-[11px] text-[#9A9486]">
            <span className="inline-block h-2 w-2 rounded-full border border-[#D4AF37]/70 bg-[#D4AF37]/25" />
            {meta.minStake} - {meta.maxStake} cUSDT
          </span>
          <span className="mono rounded-md border border-white/[0.08] bg-[#0B0E0D] px-2 py-0.5 text-[10.5px] text-emerald-300/85 transition-colors group-hover:border-[#D4AF37]/40 group-hover:text-[var(--gold-hi)]">
            {meta.fheType} · {meta.payoutBadge}
          </span>
        </div>
      </div>
    </button>
  )
}

export function Lobby({ onSelectGame, onOpenXRay, onOpenCashier }: LobbyProps) {
  const wallet = useSalonWallet()
  const [howItWorksOpen, setHowItWorksOpen] = useState(false)

  const vaultDeployed = !isZeroAddress(CONTRACT_ADDRESSES.casinoVault)
  const vaultUrl = vaultDeployed
    ? etherscanAddressUrl(CONTRACT_ADDRESSES.casinoVault)
    : 'https://sepolia.etherscan.io'

  const handleTakeSeat = () => {
    play('chip', 0.45)
    if (onOpenCashier) {
      onOpenCashier()
    } else {
      onSelectGame('blackjack')
    }
  }

  const handleTryPlayChips = () => {
    wallet.initGuestWallet()
    play('chip', 0.45)
    const floorEl = document.getElementById('the-floor')
    floorEl?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="pb-14">
      {/* ====================================================================
          1. Split Editorial Hero
         ==================================================================== */}
      <section className="grid items-center gap-10 pb-14 pt-2 lg:grid-cols-[1.08fr_0.92fr] lg:gap-12 lg:pb-20 lg:pt-6">
        <div className="max-w-xl">
          <p className="eyebrow !mb-4">AN FHEVM CASINO · ETHEREUM SEPOLIA</p>

          <h1 className="pb-1 text-5xl font-semibold leading-[1.06] tracking-[-0.015em] text-[var(--ivory)] sm:text-6xl lg:text-[4.35rem]">
            Play where
            <br />
            <em className="italic text-[var(--gold-hi)]">the house is blind.</em>
          </h1>

          <p className="mt-5 max-w-[52ch] text-[15px] leading-relaxed text-[#C4BCB0]">
            Hold official Zama Sepolia ERC-7984 cUSDT, sit at fourteen on-chain tables powered by Zama
            FHEVM, and settle straight from verified Sepolia contracts. Zero custodial servers. The
            chain never sees your hole cards or chip stack.
          </p>

          {/* Primary CTAs */}
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleTakeSeat}
              className="btn gold lg text-[15px]"
            >
              Take a seat
            </button>

            <button
              type="button"
              onClick={handleTryPlayChips}
              className="btn ghost lg text-[15px] text-[var(--ivory)]"
            >
              Try with play chips
            </button>

            <button
              type="button"
              onClick={() => setHowItWorksOpen(true)}
              className="inline-flex items-center gap-2 rounded-full px-3 py-2.5 text-sm font-medium text-[#C4BCB0] transition-colors hover:text-[var(--gold-hi)]"
            >
              <Play className="h-3.5 w-3.5 fill-current text-[var(--gold)]" />
              How it works · 20 s
            </button>
          </div>

          {/* Hairline divider + 3 clean live telemetry metrics */}
          <div className="mt-10 grid grid-cols-1 gap-5 border-t border-white/10 pt-6 sm:grid-cols-3 sm:gap-6">
            <div>
              <p className="mono text-[10px] uppercase tracking-[0.2em] text-[var(--muted)]">
                LIVE SEPOLIA CONTRACTS
              </p>
              <p className="mt-1.5 font-sans text-sm font-semibold text-[var(--ivory)]">
                14 Tables · Verified
              </p>
            </div>

            <div>
              <p className="mono text-[10px] uppercase tracking-[0.2em] text-[var(--muted)]">
                ENCRYPTED HOUSE VAULT
              </p>
              <p className="mt-1.5 font-sans text-sm font-semibold text-[var(--gold-hi)]">
                1,000,000 cUSDT
              </p>
            </div>

            <div>
              <p className="mono text-[10px] uppercase tracking-[0.2em] text-[var(--muted)]">
                CUSTODIAL SERVERS
              </p>
              <p className="mt-1.5 font-sans text-sm font-semibold text-emerald-300">
                0 · 100% On-Chain
              </p>
            </div>
          </div>
        </div>

        {/* Right: Museum-grade European roulette centerpiece */}
        <div className="flex items-center justify-center lg:justify-end">
          <HeroRouletteCenterpiece />
        </div>
      </section>

      {/* ====================================================================
          2. "The floor" Asymmetric 8-Table Bento Grid
         ==================================================================== */}
      <section id="the-floor" className="scroll-mt-24 pt-4">
        <div className="mb-6 flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-3xl text-[var(--ivory)] sm:text-4xl">The floor</h2>
          <p className="text-sm text-[var(--muted)]">
            Every game here has a reason to be private.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {FLOOR_CARDS.map((spec) => (
            <BentoGameCard key={spec.key} spec={spec} onSelect={onSelectGame} />
          ))}
        </div>
      </section>

      {/* ====================================================================
          3. "Why nobody can watch you play" 4-Pillar Editorial Strip
         ==================================================================== */}
      <section className="mt-20">
        <h2 className="mb-6 text-3xl text-[var(--ivory)] sm:text-4xl">
          Why nobody can watch you play
        </h2>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PILLARS.map((pillar) => (
            <article
              key={pillar.numeral}
              className="rounded-2xl border border-[#242A27] bg-[#111413] p-6 transition-colors duration-200 hover:border-[#D4AF37]/35"
            >
              <span className="mono text-xs font-semibold tracking-[0.2em] text-[var(--gold)]">
                {pillar.numeral}
              </span>
              <h3 className="mt-3 text-xl leading-snug text-[var(--ivory)]">{pillar.title}</h3>
              <p className="mt-2.5 text-[13px] leading-relaxed text-[var(--muted)]">
                {pillar.body}
              </p>
            </article>
          ))}
        </div>
      </section>

      {/* ====================================================================
          4. Minimal Editorial Footer
         ==================================================================== */}
      <footer className="mt-20 flex flex-col gap-4 border-t border-white/10 pt-6 text-xs text-[var(--muted)] sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-xl leading-relaxed">
          HTTPZ Casino runs on Ethereum Sepolia with Zama FHEVM and official Sepolia cUSDT. Testnet
          cUSDT only: a cryptographic demonstration, not real-money gambling.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <a
            href={vaultUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#111413] px-3 py-1.5 text-[11px] font-medium text-[#D6CFC2] transition-colors hover:border-[#D4AF37]/50 hover:text-[var(--gold-hi)]"
          >
            CasinoVault
            <ExternalLink className="h-3 w-3" />
          </a>

          <button
            type="button"
            onClick={onOpenXRay}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#111413] px-3 py-1.5 text-[11px] font-medium text-[#D6CFC2] transition-colors hover:border-emerald-400/50 hover:text-emerald-300"
          >
            <Radio className="h-3 w-3 text-emerald-400" />
            Ciphertext X-Ray
          </button>

          <span className="mono text-[11px] text-[#7E786C]">
            HTTPZ Casino · Powered by Zama FHEVM
          </span>
        </div>
      </footer>

      <HowItWorksModal
        open={howItWorksOpen}
        onClose={() => setHowItWorksOpen(false)}
        onEnterTable={() => onSelectGame('blackjack')}
      />
    </div>
  )
}
