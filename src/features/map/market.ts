import type {
  AssetClass,
  FlowRecord,
  MeasureType,
  StockRecord,
} from '../../types/data'
import { OBSERVED_GRADES } from './aggregate'

export type MarketRow = StockRecord | FlowRecord

export function marketBreakdown(
  rows: readonly MarketRow[],
  measure: MeasureType,
  estimates: boolean,
) {
  const assets = new Map<AssetClass, number>()
  const sources = new Set<string>()
  const cells = new Map<string, number>()
  let total = 0
  let observed = 0
  let carried = 0
  for (const row of rows) {
    if (row.measure !== measure) continue
    const direct = OBSERVED_GRADES.has(row.confidence_grade)
    if (!direct && !estimates) continue
    const amount = Math.abs(row.value_usd)
    total += amount
    if (direct) observed += amount
    if (!direct && row.estimate_method === 'rollforward_last_observation')
      carried += amount
    sources.add(row.source_id)
    assets.set(row.asset, (assets.get(row.asset) ?? 0) + amount)
    const key = [
      row.country,
      row.asset,
      'entry' in row ? row.entry : 'stock',
    ].join('|')
    cells.set(key, (cells.get(key) ?? 0) + amount)
  }
  return {
    total,
    observed,
    carried,
    sources: [...sources].sort(),
    cells,
    assets: [...assets].sort((a, b) => b[1] - a[1]),
  }
}

export function matchedChange(
  current: Map<string, number>,
  previous: Map<string, number>,
) {
  let before = 0,
    after = 0,
    count = 0
  for (const [key, amount] of current) {
    const prior = previous.get(key)
    if (prior === undefined) continue
    before += prior
    after += amount
    count++
  }
  return {
    count,
    delta: after - before,
    percent: before > 0 ? ((after - before) / before) * 100 : null,
  }
}

export function changeLabel(pct: number | null | undefined) {
  if (pct == null) return '—'
  const sign = pct > 0 ? '+' : pct < 0 ? '−' : ''
  const amount = Math.abs(pct)
  if (amount > 0 && amount < 0.0001) return sign + '<0.0001%'
  return sign + amount.toFixed(amount > 0 && amount < 0.01 ? 4 : 2) + '%'
}
