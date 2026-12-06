import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { SalonHeader, Toaster } from '@/components'
import type { CashierTab } from '@/components/CashierModal'
import { GAMES_META, type GameKey } from '@/config/contracts'
import { GAME_REGISTRY } from '@/games/registry'
import { useFhevm } from '@/hooks/useFhevm'
import { Lobby } from '@/pages/Lobby'
import { SalonWalletProvider, useSalonWallet } from '@/providers/SalonWalletProvider'

const CashierModal = lazy(() =>
  import('@/components/CashierModal').then((m) => ({ default: m.CashierModal })),
)
const ChainSeesXRay = lazy(() =>
  import('@/components/ChainSeesXRay').then((m) => ({ default: m.ChainSeesXRay })),
)

const VALID_GAME_KEYS = new Set<string>(GAMES_META.map((g) => g.key))

function parseGameFromHash(): GameKey | null {
  if (typeof window === 'undefined') return null
  const raw = window.location.hash.replace(/^#\/?/, '').trim()
  if (VALID_GAME_KEYS.has(raw)) return raw as GameKey
  return null
}

function TableLoadingFallback({ gameKey }: { gameKey: GameKey }) {
  const meta = GAMES_META.find((g) => g.key === gameKey)
  return (
    <div className="felt flex min-h-[420px] flex-col items-center justify-center gap-4 text-center">
      <div className="relative flex h-14 w-14 items-center justify-center">
        <span className="absolute inset-0 animate-ping rounded-full border border-[#D4AF37]/30" />
        <span className="h-10 w-10 animate-spin rounded-full border-2 border-[#D4AF37]/25 border-t-[#D4AF37]" />
      </div>
      <div className="space-y-1">
        <p className="eyebrow !mb-0">Preparing Private Table</p>
        <p className="font-serif text-2xl text-[var(--ivory)]">
          {meta?.title ?? 'Encrypted Salon Table'}
        </p>
        <p className="mono text-xs text-[var(--muted)]">
          Loading felt &amp; FHE ciphertext circuit…
        </p>
      </div>
    </div>
  )
}

function SalonShell() {
  const wallet = useSalonWallet()
  const fhevm = useFhevm()

  const [activeGame, setActiveGame] = useState<GameKey | null>(() => parseGameFromHash())
  const [xrayOpen, setXrayOpen] = useState(false)
  const [cashierOpen, setCashierOpen] = useState(false)
  const [cashierTab, setCashierTab] = useState<CashierTab>('wallet')

  useEffect(() => {
    const onHashChange = () => setActiveGame(parseGameFromHash())
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  const navigateToGame = useCallback((game: GameKey | null) => {
    setActiveGame(game)
    if (typeof window !== 'undefined') {
      const targetHash = game ? `#/${game}` : '#/'
      if (window.location.hash !== targetHash) {
        window.history.pushState(null, '', targetHash)
      }
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }, [])

  const openCashier = useCallback((tab: CashierTab = 'wallet') => {
    setCashierTab(tab)
    setCashierOpen(true)
  }, [])

  const ActiveTableComponent = activeGame ? GAME_REGISTRY[activeGame] : null

  return (
    <div className="min-h-dvh flex flex-col">
      <Toaster />

      <SalonHeader
        activeGameKey={activeGame}
        onGoHome={() => navigateToGame(null)}
        onSelectGame={(key) => navigateToGame(key)}
        onOpenXRay={() => setXrayOpen(true)}
        onOpenCashier={openCashier}
      />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">
        {ActiveTableComponent && activeGame ? (
          <Suspense fallback={<TableLoadingFallback gameKey={activeGame} />}>
            <ActiveTableComponent
              wallet={wallet}
              fhevm={fhevm}
              onBack={() => navigateToGame(null)}
              onOpenXRay={() => setXrayOpen(true)}
            />
          </Suspense>
        ) : (
          <Lobby
            onSelectGame={(key) => navigateToGame(key)}
            onOpenXRay={() => setXrayOpen(true)}
            onOpenCashier={() => openCashier('wallet')}
          />
        )}
      </main>

      {cashierOpen && (
        <Suspense fallback={null}>
          <CashierModal
            open={cashierOpen}
            onClose={() => setCashierOpen(false)}
            initialTab={cashierTab}
          />
        </Suspense>
      )}

      {xrayOpen && (
        <Suspense fallback={null}>
          <ChainSeesXRay open={xrayOpen} onClose={() => setXrayOpen(false)} />
        </Suspense>
      )}
    </div>
  )
}

export function App() {
  return (
    <SalonWalletProvider>
      <SalonShell />
    </SalonWalletProvider>
  )
}

export default App
