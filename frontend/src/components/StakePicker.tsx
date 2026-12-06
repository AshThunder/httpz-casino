import { DENOMS, type Denom } from '@/lib/chips'
import { play } from '@/lib/sfx'
import { Chip } from './Chip'

/** One matched stake, picked before the match: you are only paired with someone at the same stake. */
export function StakePicker({
  options,
  value,
  onChange,
  disabled,
  symbol = 'cUSDT',
  denoms = DENOMS,
}: {
  options: number[]
  value: number
  onChange: (v: number) => void
  disabled?: boolean
  symbol?: string
  denoms?: Denom[]
}) {
  return (
    <div className="stake-pick gap-1" role="radiogroup" aria-label="Stake for this match">
      <small>Stake · matched</small>
      <div className="sp-row gap-1.5">
        {options.map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            className={`${value === v ? 'on' : ''} !py-0.5 !pl-1 !pr-2.5 !text-xs`}
            disabled={disabled}
            onClick={() => {
              onChange(v)
              play('handle', 0.35)
            }}
          >
            <Chip value={v} size={24} denoms={denoms} />
            <span className="mono whitespace-nowrap">
              {Number.isInteger(v) ? v : v.toFixed(v < 0.1 ? 3 : 2)} {symbol}
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
