import { useEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  ExternalLink,
  Plus,
  RefreshCw,
  Volume2,
  VolumeX,
} from 'lucide-react'
import {
  ACTIVE_CHAIN_ID,
  CONTRACT_ADDRESSES,
  HOUSE_GAMES,
  NETWORKS,
  PVP_GAMES,
  etherscanAddressUrl,
  isZeroAddress,
  type GameKey,
} from '@/config/contracts'
import type { CashierTab } from '@/components/CashierModal'
import { isMuted, play, setMuted } from '@/lib/sfx'
import { useSalonWallet } from '@/providers/SalonWalletProvider'

export interface SalonHeaderProps {
  activeGameKey?: GameKey | null
  onGoHome: () => void
  onSelectGame: (game: GameKey) => void
  onOpenXRay: () => void
  onOpenCashier: (tab?: CashierTab) => void
}

export function SalonHeader({
  activeGameKey = null,
  onGoHome,
  onSelectGame,
  onOpenXRay,
  onOpenCashier,
}: SalonHeaderProps) {
  const wallet = useSalonWallet()
  const [muted, setMutedState] = useState(() => isMuted())
  const [gamesOpen, setGamesOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!gamesOpen) return
    const handleOutsideClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setGamesOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setGamesOpen(false)
    }
    document.addEventListener('click', handleOutsideClick)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('click', handleOutsideClick)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [gamesOpen])

  const toggleMute = () => {
    const next = !muted
    setMuted(next)
    setMutedState(next)
    if (!next) play('chip', 0.35)
  }

  const handleSelectGame = (key: GameKey) => {
    setGamesOpen(false)
    play('card', 0.35)
    onSelectGame(key)
  }

  const handleSelectLiveMode = () => {
    play('chip', 0.25)
    if (wallet.mode === 'guest') {
      wallet.setMode('session')
    }
    if (!wallet.isConnected || (wallet.mode === 'session' && !wallet.isSessionActive)) {
      onOpenCashier('wallet')
    }
  }

  const handleSelectGuestMode = () => {
    play('chip', 0.25)
    if (wallet.mode !== 'guest') {
      wallet.initGuestWallet()
    }
  }

  const isGuestMode = wallet.mode === 'guest'
  const vaultExplorerUrl = !isZeroAddress(CONTRACT_ADDRESSES.casinoVault)
    ? etherscanAddressUrl(CONTRACT_ADDRESSES.casinoVault)
    : NETWORKS[ACTIVE_CHAIN_ID].explorerUrl
  const xrayCount = wallet.xrayRecords.length

  return (
    <header className="sticky top-0 z-40 h-16 border-b border-[#D4AF37]/15 bg-[#0A0D0C]/90 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        {/* Left: Brand + Center-Left Nav */}
        <div className="flex min-w-0 items-center gap-6 lg:gap-8">
          {/* Gold Circular Z Crest + Wordmark */}
          <button
            type="button"
            onClick={onGoHome}
            className="group flex shrink-0 items-center gap-3 text-left focus-visible:outline-none"
            aria-label="Return to HTTPZ Casino Lobby"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-b from-[#F6E299] via-[#D4AF37] to-[#9A741B] shadow-[0_0_20px_-4px_rgba(212,175,55,0.55),inset_0_1px_0_rgba(255,255,255,0.45)] transition-transform duration-200 group-hover:scale-105">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M6.5 6H17.5V8.6L9.8 15.4H17.5V18H6.5V15.4L14.2 8.6H6.5V6Z"
                  fill="#120E05"
                />
              </svg>
            </span>
            <span className="leading-none">
              <span
                className="block text-[17px] font-semibold tracking-[0.2em] text-[var(--gold-hi)]"
                style={{ fontFamily: 'var(--font-display), Georgia, serif' }}
              >
                HTTPZ CASINO
              </span>
              <span className="mt-1 hidden text-[9px] font-medium tracking-[0.22em] text-[var(--muted)] uppercase sm:block">
                End-to-End Encrypted Salon
              </span>
            </span>
          </button>

          {/* Center-Left Navigation */}
          <nav className="hidden items-center gap-1 md:flex" aria-label="Primary navigation">
            <button
              type="button"
              onClick={onGoHome}
              className={`rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                !activeGameKey
                  ? 'bg-white/[0.08] text-[var(--ivory)]'
                  : 'text-[var(--muted)] hover:bg-white/[0.04] hover:text-[var(--ivory)]'
              }`}
            >
              Lobby
            </button>

            {/* Games Dropdown */}
            <div className="relative" ref={dropdownRef}>
              <button
                type="button"
                onClick={() => setGamesOpen((open) => !open)}
                aria-expanded={gamesOpen}
                aria-haspopup="menu"
                className={`flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  activeGameKey || gamesOpen
                    ? 'bg-white/[0.08] text-[var(--ivory)]'
                    : 'text-[var(--muted)] hover:bg-white/[0.04] hover:text-[var(--ivory)]'
                }`}
              >
                <span>Games</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-[var(--muted)] transition-transform duration-150 ${
                    gamesOpen ? 'rotate-180 text-[var(--gold-hi)]' : ''
                  }`}
                />
              </button>

              {gamesOpen && (
                <div
                  role="menu"
                  aria-label="Casino tables"
                  className="absolute left-0 mt-2.5 max-h-[78vh] w-[460px] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border border-[#D4AF37]/25 bg-[#0D1110]/98 p-2.5 shadow-[0_24px_64px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(242,220,145,0.1)] backdrop-blur-xl"
                >
                  {/* House-Banked: Compact 6x2 Grid */}
                  <div className="px-2 pt-1 pb-1.5 text-[10px] font-semibold tracking-[0.18em] text-[var(--gold)]/85 uppercase">
                    House-Banked · {HOUSE_GAMES.length} Tables
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {HOUSE_GAMES.map((game) => {
                      const isCurrent = activeGameKey === game.key
                      return (
                        <button
                          key={game.key}
                          type="button"
                          role="menuitem"
                          onClick={() => handleSelectGame(game.key)}
                          className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                            isCurrent
                              ? 'bg-[#D4AF37]/14 text-[var(--gold-hi)]'
                              : 'text-[var(--ivory)] hover:bg-white/[0.06]'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: game.accent }}
                              aria-hidden="true"
                            />
                            <span className="truncate">{game.shortTitle}</span>
                          </span>
                          <span className="mono shrink-0 text-[10px] text-[var(--muted)]">
                            {game.payoutBadge}
                          </span>
                        </button>
                      )
                    })}
                  </div>

                  {/* Divider */}
                  <div className="my-2 h-px bg-white/8" />

                  {/* PvP & Solo */}
                  <div className="px-2 pt-0.5 pb-1.5 text-[10px] font-semibold tracking-[0.18em] text-[var(--gold)]/85 uppercase">
                    PvP &amp; Solo · {PVP_GAMES.length} Tables
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {PVP_GAMES.map((game) => {
                      const isCurrent = activeGameKey === game.key
                      return (
                        <button
                          key={game.key}
                          type="button"
                          role="menuitem"
                          onClick={() => handleSelectGame(game.key)}
                          className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left transition-colors ${
                            isCurrent
                              ? 'bg-[#D4AF37]/14 text-[var(--gold-hi)]'
                              : 'text-[var(--ivory)] hover:bg-white/[0.06]'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: game.accent }}
                              aria-hidden="true"
                            />
                            <span className="truncate">{game.shortTitle}</span>
                          </span>
                          <span className="mono shrink-0 text-[10px] text-[var(--muted)]">
                            {game.payoutBadge}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onOpenXRay}
              className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap text-[var(--muted)] transition-colors hover:bg-white/[0.04] hover:text-[var(--ivory)]"
            >
              <span>X-Ray</span>
              {xrayCount > 0 && (
                <span className="mono rounded-full bg-emerald-400/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300 tabular-nums">
                  {xrayCount}
                </span>
              )}
            </button>

            <a
              href={vaultExplorerUrl}
              target="_blank"
              rel="noreferrer"
              className="hidden items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap text-[var(--muted)] transition-colors hover:bg-white/[0.04] hover:text-[var(--ivory)] lg:inline-flex"
              title="Inspect CasinoVault on Sepolia Etherscan"
            >
              <span>Sepolia</span>
              <ExternalLink className="h-3 w-3 opacity-65" />
            </a>
          </nav>
        </div>

        {/* Right: 4 Crisp, Uncrowded Controls */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
          {/* 1. Compact Segmented Mode Pill: Live / Guest */}
          <div
            className="hidden items-center rounded-full border border-white/10 bg-[#111513] p-0.5 sm:flex"
            role="group"
            aria-label="Wallet mode"
          >
            <button
              type="button"
              onClick={handleSelectLiveMode}
              aria-pressed={!isGuestMode}
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-all ${
                !isGuestMode
                  ? 'bg-gradient-to-b from-[#F5DF98] to-[#D4AF37] text-[#151106] shadow-[0_2px_10px_-2px_rgba(212,175,55,0.6)]'
                  : 'text-[var(--muted)] hover:text-[var(--ivory)]'
              }`}
            >
              Live
            </button>
            <button
              type="button"
              onClick={handleSelectGuestMode}
              aria-pressed={isGuestMode}
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-all ${
                isGuestMode
                  ? 'bg-gradient-to-b from-[#F5DF98] to-[#D4AF37] text-[#151106] shadow-[0_2px_10px_-2px_rgba(212,175,55,0.6)]'
                  : 'text-[var(--muted)] hover:text-[var(--ivory)]'
              }`}
            >
              Guest
            </button>
          </div>

          {/* 2. Compact BALANCE Pill (Live: decrypt on-chain cUSDT; Preview: blur/reveal; + opens Chips tab) */}
          <div className="flex items-center rounded-full border border-white/10 bg-[#111513] py-1 pr-1 pl-3">
            <button
              type="button"
              onClick={() => {
                if (!wallet.isSimulationMode) {
                  void wallet.decryptLiveBalance()
                } else {
                  wallet.toggleBalanceRevealed()
                }
              }}
              disabled={wallet.isDecryptingBalance}
              className="flex items-center gap-2 text-left focus-visible:outline-none disabled:opacity-75"
              title={
                !wallet.isSimulationMode
                  ? 'Click to decrypt live on-chain cUSDT balance via EIP-712'
                  : wallet.balanceRevealed
                    ? 'Click to mask balance'
                    : 'Click to reveal balance'
              }
              aria-label={
                !wallet.isSimulationMode
                  ? 'Decrypt live on-chain cUSDT balance'
                  : wallet.balanceRevealed
                    ? 'Hide cUSDT balance'
                    : 'Reveal cUSDT balance'
              }
            >
              <span className="hidden text-[10px] font-medium tracking-[0.14em] text-[var(--muted)] uppercase xl:inline">
                Balance
              </span>
              <span
                className={`mono text-xs font-semibold text-[var(--ivory)] tabular-nums transition-all ${
                  wallet.balanceRevealed ? '' : 'blur-[4px] select-none'
                }`}
              >
                {wallet.balance.toLocaleString()}
              </span>
              <span className="mono text-[10px] font-medium text-[var(--muted)]">cUSDT</span>
              {!wallet.isSimulationMode && (
                <RefreshCw
                  className={`h-3 w-3 text-emerald-300/80 transition-transform ${
                    wallet.isDecryptingBalance ? 'animate-spin text-[var(--gold-hi)]' : ''
                  }`}
                  aria-hidden="true"
                />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setGamesOpen(false)
                onOpenCashier('chips')
              }}
              className="ml-1.5 grid h-6 w-6 place-items-center rounded-full bg-white/[0.06] text-[var(--gold-hi)] transition-colors hover:bg-[#D4AF37]/20"
              title="Mint & shield Zama cUSDT in Cashier"
              aria-label="Mint & shield Zama cUSDT in Cashier"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* 3. Sound Mute/Unmute Icon Button */}
          <button
            type="button"
            onClick={toggleMute}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-white/10 bg-[#111513] text-[var(--muted)] transition-colors hover:border-[#D4AF37]/45 hover:text-[var(--gold-hi)]"
            title={muted ? 'Unmute salon audio' : 'Mute salon audio'}
            aria-label={muted ? 'Unmute salon audio' : 'Mute salon audio'}
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>

          {/* 4. Luminous Champagne-Gold Cashier Pill */}
          <button
            type="button"
            onClick={() => {
              setGamesOpen(false)
              onOpenCashier('wallet')
            }}
            className="rounded-full bg-gradient-to-b from-[#F5DF98] via-[#D4AF37] to-[#B38E22] px-4 py-1.5 text-xs font-bold tracking-wide whitespace-nowrap text-[#151106] shadow-[0_6px_20px_-6px_rgba(212,175,55,0.7),inset_0_1px_0_rgba(255,255,255,0.5)] transition-all hover:brightness-105 active:translate-y-px sm:text-[13px]"
          >
            Cashier
          </button>
        </div>
      </div>
    </header>
  )
}
