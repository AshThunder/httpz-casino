import { DENOMS, type Denom } from '@/lib/chips'
import { play } from '@/lib/sfx'
import { Chip } from './Chip'

export function ChipRack({
  value,
  onChange,
  denoms = DENOMS,
  unit = 'cCHIP per chip',
}: {
  value: number
  onChange: (v: number) => void
  denoms?: Denom[]
  unit?: string
}) {
  return (
    <div className="rack-wrap">
      <div className="rack" role="radiogroup" aria-label="Chip denomination">
        {denoms.map((d) => (
          <button
            key={d.value}
            type="button"
            role="radio"
            aria-checked={value === d.value}
            className={value === d.value ? 'on' : ''}
            onClick={() => {
              onChange(d.value)
              play('handle', 0.4)
            }}
          >
            <Chip value={d.value} size={64} denoms={denoms} />
          </button>
        ))}
      </div>
      <span className="rack-unit" aria-hidden="true">
        {unit}
      </span>
    </div>
  )
}
