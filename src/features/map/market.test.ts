import { expect, it } from 'vitest'
import type { FlowRecord } from '../../types/data'
import { marketBreakdown, matchedChange, changeLabel } from './market'

const row: FlowRecord = {
  country: 'GBR',
  period: '2025-Q3',
  asset: 'loans',
  entry: 'assets',
  measure: 'flow',
  value_usd: -100,
  confidence_grade: 'A',
  source_id: 'imf_bop',
  effective_date: '2025-09-30',
}

it('uses gross amounts for weights and excludes other measures and filtered estimates', () => {
  const rows: FlowRecord[] = [
    row,
    { ...row, measure: 'valuation', value_usd: 400 },
    { ...row, asset: 'deposits', value_usd: 50, confidence_grade: 'D' },
  ]
  expect(marketBreakdown(rows, 'flow', true)).toMatchObject({
    total: 150,
    observed: 100,
    assets: [
      ['loans', 100],
      ['deposits', 50],
    ],
  })
  expect(marketBreakdown(rows, 'flow', false)).toMatchObject({
    total: 100,
    observed: 100,
  })
})
it('matches by country, asset and side, including true zeroes', () => {
  const now = marketBreakdown(
    [
      row,
      { ...row, country: 'USA' },
      { ...row, entry: 'liabilities' },
      { ...row, asset: 'deposits', value_usd: 0 },
    ],
    'flow',
    true,
  )
  const prior = marketBreakdown(
    [
      { ...row, value_usd: 60 },
      { ...row, asset: 'deposits', value_usd: 20 },
      { ...row, country: 'DEU' },
    ],
    'flow',
    true,
  )
  expect(matchedChange(now.cells, prior.cells)).toEqual({
    count: 2,
    delta: 20,
    percent: 25,
  })
  expect(matchedChange(now.cells, new Map())).toEqual({
    count: 0,
    delta: 0,
    percent: null,
  })
  expect(matchedChange(now.cells, new Map([['GBR|loans|assets', 0]]))).toEqual({
    count: 1,
    delta: 100,
    percent: null,
  })
})
it('distinguishes small changes from zero and missing data', () => {
  expect(changeLabel(0.00118)).toBe('+0.0012%')
  expect(changeLabel(-2.23)).toBe('−2.23%')
  expect(changeLabel(0)).toBe('0.00%')
  expect(changeLabel(null)).toBe('—')
})

it('identifies carried balances separately from other estimates', () => {
  const carried = { ...row, confidence_grade: 'D', estimate_method: 'rollforward_last_observation' } as const
  expect(marketBreakdown([row, carried], 'flow', true).carried).toBe(100)
  expect(marketBreakdown([row, carried], 'flow', false).carried).toBe(0)
})
