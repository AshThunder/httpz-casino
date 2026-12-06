export type Denom = {
  value: number
  label: string
  base: string
  edge: string
  ink: string
}

/** Casino chip denominations following classic casino colour convention. */
export const DENOMS: Denom[] = [
  { value: 1, label: '1', base: '#F5F0E6', edge: '#2B5FA8', ink: '#1D2B44' },
  { value: 5, label: '5', base: '#B3262E', edge: '#F5F0E6', ink: '#FFF7EA' },
  { value: 10, label: '10', base: '#1F7A4D', edge: '#F5F0E6', ink: '#FFF7EA' },
  { value: 25, label: '25', base: '#141917', edge: '#D4AF37', ink: '#D4AF37' },
  { value: 100, label: '100', base: '#5B2D86', edge: '#F5F0E6', ink: '#FFF7EA' },
  { value: 500, label: '500', base: '#D4AF37', edge: '#0A0D0C', ink: '#0A0D0C' },
]

/** Extended luxury denominations used by StakePicker & custom wagers (e.g. 50, 250). */
export const EXTRA_DENOMS: Denom[] = [
  { value: 50, label: '50', base: '#1B4965', edge: '#D4AF37', ink: '#F5F0E6' },
  { value: 250, label: '250', base: '#8B1E3F', edge: '#D4AF37', ink: '#F2DC91' },
]

/** ConfidentialChip (cCHIP) ERC-7984 token decimal precision (1 cCHIP = 10^6 base units). */
export const CCHIP_DECIMALS = 6
export const CCHIP_SCALE = 1_000_000

/**
 * Convert a human-readable cCHIP amount (e.g. 25 or 12.5) into 6-decimal on-chain
 * ERC-7984 base units (`bigint`) suitable for `euint64` FHE encryption.
 */
export function toChipUnits(amount: number): bigint {
  if (!Number.isFinite(amount) || amount <= 0) return 0n
  return BigInt(Math.round(amount * CCHIP_SCALE))
}

export const denomFor = (v: number, list: Denom[] = DENOMS): Denom => {
  const direct = list.find((d) => d.value === v)
  if (direct) return direct
  const extra = EXTRA_DENOMS.find((d) => d.value === v)
  if (extra) return extra
  const fallback = list[0] ?? DENOMS[0]
  const label = Number.isInteger(v) ? String(v) : v.toFixed(v < 0.1 ? 3 : 2)
  return { ...fallback, value: v, label }
}
