import type { BilateralRecord } from '../../types/data'
import { OBSERVED_GRADES, type CountryReading } from './aggregate'

export function countryOverview(readings: ReadonlyMap<string, CountryReading>) {
  const ranked = [...readings.values()].sort((a, b) => b.value - a.value)
  const net = ranked
    .filter((r) => r.net)
    .sort((a, b) => (b.net ?? 0) - (a.net ?? 0))
  const first = net[0]
  const last = net.at(-1)
  return {
    inflow: (first?.net ?? 0) > 0 ? first : null,
    outflow: (last?.net ?? 0) < 0 ? last : null,
    total: ranked.reduce((sum, row) => sum + row.value, 0),
    leaders: ranked.slice(0, 5),
  }
}

// Aggregate before the drawing cap, trail copies and negative-path reversal.
// Keep the holder → issuer convention even for a reduction in holdings.
export function routeOverview(
  records: readonly BilateralRecord[],
  measure: BilateralRecord['measure'],
  selected: string | null,
  includeEstimates: boolean,
) {
  const pairs = new Map<string, number>()
  for (const r of records) {
    if (r.measure !== measure) continue
    if (!includeEstimates && !OBSERVED_GRADES.has(r.confidence_grade)) continue
    if (
      selected &&
      selected !== r.owner_country &&
      selected !== r.issuer_country
    )
      continue
    const key = r.owner_country + ' → ' + r.issuer_country
    pairs.set(key, (pairs.get(key) ?? 0) + r.value_usd)
  }
  return [...pairs].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3)
}
