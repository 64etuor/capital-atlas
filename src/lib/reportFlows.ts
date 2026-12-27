import { OBSERVED_GRADES } from '../features/map/aggregate'
import type { PeriodKey } from '../types/data'
import type { ReportFlow } from './browserData'
import { indexFromPeriod, periodFromIndex } from './periods'

export function reportWindow(period: PeriodKey) {
  const end = indexFromPeriod(period)
  const start = Math.max(0, end - 11)
  return Array.from({ length: end - start + 1 }, (_, i) =>
    periodFromIndex(start + i),
  )
}

export function quarterFlow(
  period: PeriodKey,
  rows: readonly ReportFlow[],
  estimates: boolean,
) {
  const visible = rows.filter(
    (r) => estimates || OBSERVED_GRADES.has(r.confidence_grade),
  )
  if (!visible.length) return { period, missing: true as const }
  let inflow = 0
  let outflow = 0
  let largest = visible[0]
  for (const r of visible) {
    if (r.entry === 'liabilities') inflow += r.value_usd
    else outflow += r.value_usd
    if (Math.abs(r.value_usd) > Math.abs(largest.value_usd)) largest = r
  }
  return {
    period,
    missing: false as const,
    inflow,
    outflow,
    grade: largest.confidence_grade,
    n: visible.length,
  }
}
