import { useMemo, useState } from 'react'
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  Lock,
  Radio,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import {
  etherscanAddressUrl,
  etherscanTxUrl,
  isZeroAddress,
} from '@/config/contracts'
import type { CiphertextCategory } from '@/games/types'
import { toast } from '@/lib/toast'
import { useSalonWallet } from '@/providers/SalonWalletProvider'

interface ChainSeesXRayProps {
  open: boolean
  onClose: () => void
}

const CATEGORY_LABELS: Record<CiphertextCategory | 'all', string> = {
  all: 'All Handles',
  balance: 'cUSDT Balance',
  blackjack: 'Dealer Hole Card',
  mines: '5×5 Mine Mask',
  crash: 'Crash Target',
  dice: 'Dice Roll',
  roulette: 'Roulette Pocket',
  coinflip: 'Coinflip Toss',
  baccarat: 'Baccarat Hands',
  slots: 'Slot Reels',
  'three-card-poker': '3-Card Poker',
  plinko: 'Plinko Path',
  hilo: 'Hi-Lo Deck',
  keno: 'Keno Bitmask',
  'liars-dice': 'Dice Cup',
  holdem: "Hold'em Cards",
}

const INSPECTABLE_SECRETS = [
  { label: 'cUSDT Balance', type: 'euint64', note: 'Zama Official cUSDT · ERC-7984 encrypted balance' },
  { label: 'Dealer Hole Card', type: 'euint8', note: 'Hidden until player stands' },
  { label: '5×5 Mine Mask', type: 'euint32', note: 'Bitmask sealed on-chain' },
  { label: 'Crash Target', type: 'euint16', note: 'Auto-eject sealed before launch' },
  { label: 'European Roulette', type: 'euint8', note: 'Encrypted pocket pick & 37-pocket single-zero spin' },
  { label: 'Confidential Dice', type: 'euint8', note: 'Encrypted target & 0–99 random roll settled homomorphically' },
  { label: 'Coinflip Toss', type: 'ebool', note: 'Encrypted Heads/Tails pick & flip' },
  { label: 'Baccarat Hands', type: 'euint8', note: 'Homomorphic Punto Banco & 3rd-card draw' },
  { label: 'Slot Reels', type: 'euint8[3]', note: '3 encrypted reels settled on-chain' },
  { label: '3-Card Poker', type: 'euint8[3]', note: 'Private player hand; fold stays secret forever' },
  { label: 'Plinko Path', type: 'euint8', note: '8-bit encrypted peg bounce path & risk tier' },
  { label: 'Hi-Lo Deck', type: 'euint8', note: 'Gold-sealed next card & progressive streak state' },
  { label: 'Keno Bitmask', type: 'euint32', note: '25-tile encrypted pick & 5-draw winning bitmask' },
  { label: 'Dice Cup', type: 'euint8[5]', note: 'Private cup until Liar call' },
  { label: "Hold'em Hole Cards", type: 'euint8[2]', note: 'Owner-only decrypt until showdown' },
]

const WAGER_LABEL_RE = /\b(wager|bet|stake|ante|buy-in|pot|chips?)\b/i

function formatDecryptedValue(rec: {
  label: string
  fheType: string
  decryptedValue?: string
}): string | undefined {
  if (!rec.decryptedValue) return undefined
  const trimmed = rec.decryptedValue.trim()
  if (/^\d+$/.test(trimmed) && (rec.fheType === 'euint64' || WAGER_LABEL_RE.test(rec.label))) {
    const raw = BigInt(trimmed)
    const whole = raw / 1_000_000n
    const frac = raw % 1_000_000n
    const fracStr =
      frac === 0n ? '' : `.${frac.toString().padStart(6, '0').replace(/0+$/, '')}`
    return `${whole.toLocaleString()}${fracStr} cUSDT (${raw.toLocaleString()} µ)`
  }
  return rec.decryptedValue
}

export function ChainSeesXRay({ open, onClose }: ChainSeesXRayProps) {
  const wallet = useSalonWallet()
  const [filter, setFilter] = useState<CiphertextCategory | 'all'>('all')
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const categoriesPresent = useMemo(() => {
    const set = new Set<CiphertextCategory>()
    wallet.xrayRecords.forEach((r) => set.add(r.category))
    return ['all', ...Array.from(set)] as Array<CiphertextCategory | 'all'>
  }, [wallet.xrayRecords])

  const visibleRecords = useMemo(() => {
    if (filter === 'all') return wallet.xrayRecords
    return wallet.xrayRecords.filter((r) => r.category === filter)
  }, [wallet.xrayRecords, filter])

  if (!open) return null

  const copyHandle = async (id: string, handle: string) => {
    try {
      await navigator.clipboard.writeText(handle)
      setCopiedId(id)
      toast({ kind: 'info', title: 'Ciphertext handle copied', body: `${handle.slice(0, 22)}…` })
      setTimeout(() => setCopiedId(null), 1600)
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-2xl flex-col border-l border-[#D4AF37]/35 bg-[#0A0E0C] shadow-[-24px_0_80px_rgba(0,0,0,0.85)]"
        onClick={(e) => e.stopPropagation()}
        aria-label="Ciphertext X-Ray Inspector"
      >
        {/* Drawer Header */}
        <div className="flex items-start justify-between border-b border-[var(--line)] px-6 py-5">
          <div>
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-emerald-400" />
              <span className="eyebrow !mb-0 !text-emerald-300">
                Live FHEVM Telemetry · Chain Inspector
              </span>
            </div>
            <h2 className="mt-1 text-2xl text-[var(--ivory)]">Ciphertext X-Ray</h2>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Compare opaque Sepolia ciphertext handles against values decrypted exclusively by your wallet.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {wallet.xrayRecords.length > 0 && (
              <button
                type="button"
                onClick={wallet.clearCiphertexts}
                className="grid h-9 w-9 place-items-center rounded-full border border-[var(--line)] text-[var(--muted)] transition-colors hover:border-red-400/60 hover:text-red-300"
                title="Clear telemetry log"
                aria-label="Clear telemetry log"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="grid h-9 w-9 place-items-center rounded-full border border-[var(--line)] text-[var(--muted)] transition-colors hover:border-[#D4AF37] hover:text-[var(--ivory)]"
              aria-label="Close Ciphertext X-Ray"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Category Filter Bar */}
        <div className="flex flex-wrap gap-1.5 border-b border-[var(--line)] bg-[#0E1311] px-6 py-3">
          {categoriesPresent.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilter(cat)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                filter === cat
                  ? 'border border-[#D4AF37] bg-[#D4AF37]/15 text-[var(--gold-hi)]'
                  : 'border border-[var(--line)] bg-[#141A17] text-[var(--muted)] hover:text-[var(--ivory)]'
              }`}
            >
              {CATEGORY_LABELS[cat]}
            </button>
          ))}
        </div>

        {/* Split Column Legend */}
        <div className="grid grid-cols-1 gap-2 border-b border-[var(--line)] bg-[#111714] px-6 py-2.5 text-[11px] font-semibold tracking-wider uppercase sm:grid-cols-2">
          <div className="flex items-center gap-1.5 text-[var(--muted)]">
            <Lock className="h-3.5 w-3.5 text-amber-400" />
            What Sepolia / Etherscan Sees
          </div>
          <div className="flex items-center gap-1.5 text-emerald-300">
            <Eye className="h-3.5 w-3.5 text-emerald-400" />
            What Only Your Wallet Sees
          </div>
        </div>

        {/* Records Feed */}
        <div className="flex-1 space-y-3 overflow-y-auto px-6 py-5">
          {visibleRecords.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--line)] bg-[#101613] p-8 text-center">
              <ShieldCheck className="mx-auto h-8 w-8 text-[var(--gold)] opacity-80" />
              <p className="mt-3 text-sm font-medium text-[var(--ivory)]">
                No ciphertexts captured in this filter yet.
              </p>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Mint &amp; shield cUSDT or play any table to inspect live FHE handles and ZKPoK proofs here.
              </p>
            </div>
          ) : (
            visibleRecords.map((rec) => (
              <div
                key={rec.id}
                className="overflow-hidden rounded-xl border border-[var(--line)] bg-[#111614]"
              >
                {/* Record Top Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 bg-[#151C19] px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[var(--ivory)]">{rec.label}</span>
                    <span className="mono rounded bg-[#D4AF37]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--gold-hi)]">
                      {rec.fheType}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[10px]">
                    <span
                      className={`rounded-full px-2 py-0.5 font-semibold uppercase tracking-wider ${
                        rec.mode === 'live'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-amber-500/15 text-amber-200'
                      }`}
                    >
                      {rec.mode === 'live' ? 'Sepolia Live' : 'Salon Preview'}
                    </span>
                    <span className="mono text-[var(--muted)]">
                      {new Date(rec.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                </div>

                {/* Split View */}
                <div className="grid grid-cols-1 divide-y divide-white/5 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                  {/* Left: Public Chain View */}
                  <div className="space-y-2 p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] tracking-wider text-[var(--muted)] uppercase">
                        Ciphertext Handle (bytes32)
                      </span>
                      <button
                        type="button"
                        onClick={() => void copyHandle(rec.id, rec.handle)}
                        className="inline-flex items-center gap-1 text-[10px] text-[var(--muted)] hover:text-[var(--gold-hi)]"
                      >
                        {copiedId === rec.id ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        Copy
                      </button>
                    </div>
                    <code className="mono block break-all rounded-lg bg-[#090C0B] p-2 text-[11px] leading-relaxed text-amber-200/90">
                      {rec.handle}
                    </code>
                    {rec.calldataPreview && (
                      <div className="mono truncate text-[10px] text-[var(--muted)]">
                        calldata: {rec.calldataPreview}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-3 pt-1">
                      {rec.txHash && (
                        <a
                          href={etherscanTxUrl(rec.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-[var(--gold-hi)] hover:underline"
                        >
                          Tx on Etherscan <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {rec.contractAddress && !isZeroAddress(rec.contractAddress) && (
                        <a
                          href={etherscanAddressUrl(rec.contractAddress)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-[var(--muted)] hover:text-[var(--ivory)]"
                        >
                          Contract <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Right: Wallet Private View */}
                  <div className="flex flex-col justify-between bg-emerald-950/15 p-4">
                    <div>
                      <span className="text-[10px] tracking-wider text-emerald-300/80 uppercase">
                        EIP-712 / KMS Decrypted View
                      </span>
                      {rec.decryptedValue ? (
                        <div className="mono mt-2 rounded-lg border border-emerald-400/25 bg-[#081510] px-3 py-2.5 text-sm font-semibold text-emerald-200">
                          {formatDecryptedValue(rec)}
                        </div>
                      ) : (
                        <div className="mt-2 flex items-center gap-2 rounded-lg border border-white/10 bg-[#0A0E0C] px-3 py-2.5 text-xs text-[var(--muted)]">
                          <Lock className="h-3.5 w-3.5 text-amber-400" />
                          ACL Protected · Encrypted on-chain
                        </div>
                      )}
                    </div>
                    <p className="mt-3 text-[11px] leading-relaxed text-[var(--muted)]">
                      Validators & Etherscan see only the 256-bit handle—never the plaintext cards, mines, or wagers.
                    </p>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer Secret Reference Strip */}
        <div className="border-t border-[var(--line)] bg-[#0E1311] px-6 py-3.5">
          <div className="mb-2 text-[10px] font-semibold tracking-[0.18em] text-[var(--muted)] uppercase">
            Encrypted On-Chain Primitives Tracked
          </div>
          <div className="flex flex-wrap gap-1.5">
            {INSPECTABLE_SECRETS.map((s) => (
              <span
                key={s.label}
                title={s.note}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[#141A17] px-2.5 py-1 text-[11px] text-[var(--ivory)]"
              >
                <span>{s.label}</span>
                <span className="mono text-[10px] text-[var(--gold)]">{s.type}</span>
              </span>
            ))}
          </div>
        </div>
      </aside>
    </div>
  )
}
