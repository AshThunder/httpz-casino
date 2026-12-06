import gsap from 'gsap'
import { useEffect, useRef, useState } from 'react'
import { reducedMotion } from '@/lib/motion'
import { backdropClose, CloseX } from './CloseX'

export type Guide = {
  title: string
  steps: [string, string][]
  fair: string
}

const DEFAULT_GUIDES: Record<string, Guide> = {
  blackjack: {
    title: 'Confidential Blackjack',
    fair: 'Cards are drawn directly from on-chain FHE randomness (FHE.randEuint8) with encrypted hands and dealer hole card until stand.',
    steps: [
      ['Bet and deal', 'Choose your chip denomination, place your wager, and deal two cards.'],
      [
        'Play your hand',
        'Decrypt your private cards via Zama FHE, then hit, stand, or double down.',
      ],
      [
        'Dealer reveals',
        'Dealer hole card decrypts via KMS public decryption. Dealer stands on 17; Blackjack pays 3:2.',
      ],
    ],
  },
  holdem: {
    title: "Heads-up Hold'em",
    fair: 'Hole cards are encrypted on-chain with per-player FHE ACL permissions so only you can decrypt your hand until showdown.',
    steps: [
      ['Buy in', 'Match stakes with one opponent to lock chips into the confidential pot.'],
      ['Encrypted deal', 'Each player receives two FHE-encrypted hole cards; community cards open by street.'],
      ['Play the hand', 'Check, call, raise, or fold. At showdown hands decrypt and the best five cards win.'],
    ],
  },
}

const KEY = (g: string) => `zama.howto.${g}`
const seen = (g: string) => {
  try {
    return localStorage.getItem('zama.howto.seen') === 'all' || !!localStorage.getItem(KEY(g))
  } catch {
    return true
  }
}

/** How-to-play modal: opens on a table's first visit (optional) and from the ? button any time after. */
export function HowTo({
  game,
  guide,
  autoOpen = false,
  onSecondaryAction,
  secondaryLabel,
}: {
  game: string
  guide?: Guide
  autoOpen?: boolean
  onSecondaryAction?: () => void
  secondaryLabel?: string
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  const g = guide ?? DEFAULT_GUIDES[game] ?? DEFAULT_GUIDES.blackjack

  useEffect(() => {
    if (autoOpen && !seen(game)) setOpen(true)
  }, [autoOpen, game])

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      d.showModal()
      if (!reducedMotion()) {
        gsap
          .timeline()
          .fromTo(
            d,
            { opacity: 0, y: 14, scale: 0.98 },
            { opacity: 1, y: 0, scale: 1, duration: 0.35, ease: 'power3.out' },
          )
          .fromTo(
            d.querySelectorAll('.ht-step'),
            { opacity: 0, y: 8 },
            { opacity: 1, y: 0, stagger: 0.08, duration: 0.3 },
            0.12,
          )
      }
    }
    if (!open && d.open) d.close()
  }, [open])

  const close = () => {
    try {
      localStorage.setItem(KEY(game), '1')
    } catch {
      // ignore storage errors
    }
    setOpen(false)
  }

  return (
    <>
      <button
        type="button"
        className="howto-btn"
        onClick={() => setOpen(true)}
        aria-label={`How to play ${g.title}`}
        title="How to play"
      >
        ?
      </button>
      <dialog
        ref={ref}
        className="howto"
        onClose={close}
        onClick={backdropClose(close)}
        aria-labelledby={`ht-${game}`}
      >
        <CloseX onClick={close} />
        <p className="eyebrow">How to play</p>
        <h2 id={`ht-${game}`}>{g.title}</h2>
        <ol>
          {g.steps.map(([h, t], i) => (
            <li key={h} className="ht-step">
              <span className="ht-n">{i + 1}</span>
              <div>
                <b>{h}</b>
                <p>{t}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="ht-fair">
          <svg width="12" height="14" viewBox="0 0 14 16" aria-hidden="true">
            <path d="M7 0 14 3v5c0 4-3 7-7 8-4-1-7-4-7-8V3z" fill="#D4AF37" />
          </svg>
          {g.fair}
        </p>
        <div className="ht-actions">
          {onSecondaryAction && secondaryLabel && (
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                close()
                onSecondaryAction()
              }}
            >
              {secondaryLabel}
            </button>
          )}
          <button type="button" className="btn gold" onClick={close} autoFocus>
            Got it
          </button>
        </div>
      </dialog>
    </>
  )
}
