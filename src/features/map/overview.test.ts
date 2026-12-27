import { expect, it } from 'vitest'
import type { BilateralRecord } from '../../types/data'
import { countryOverview, routeOverview } from './overview'

it('keeps gross rankings distinct from positive and negative net leaders', () => {
  const rows = [
    ['BRA', 100, 2],
    ['SGP', 80, 25],
    ['MEX', 50, -8],
  ] as const
  const summary = countryOverview(
    new Map(
      rows.map(([iso3, value, net]) => [
        iso3,
        { iso3, value, net, grade: 'A', n: 1, fog: 0 },
      ]),
    ),
  )
  expect(summary.total).toBe(230)
  expect(summary.leaders[0].iso3).toBe('BRA')
  expect(summary.inflow?.iso3).toBe('SGP')
  expect(summary.outflow?.iso3).toBe('MEX')
  expect(countryOverview(new Map()).inflow).toBeNull()
})

it('ranks signed pair totals before animation and respects filters', () => {
  const row: BilateralRecord = {
    owner_country: 'USA',
    issuer_country: 'CAN',
    asset: 'listed_equity',
    value_usd: 10,
    measure: 'flow',
    period: '2025-Q4',
    source_id: 'imf_pip',
    confidence_grade: 'D',
    effective_date: '2025-12-31',
    position_basis: 'asset_liability',
  }
  const data: BilateralRecord[] = [
    row,
    { ...row, asset: 'debt_securities', value_usd: -30 },
    { ...row, issuer_country: 'BRA', value_usd: 12 },
    { ...row, measure: 'stock', value_usd: 999, confidence_grade: 'A' },
  ]
  expect(routeOverview(data, 'flow', null, true)).toEqual([
    ['USA → CAN', -20],
    ['USA → BRA', 12],
  ])
  expect(routeOverview(data, 'flow', 'BRA', true)).toEqual([['USA → BRA', 12]])
  expect(routeOverview(data, 'flow', null, false)).toEqual([])
  expect(routeOverview(data, 'stock', null, false)).toEqual([
    ['USA → CAN', 999],
  ])
})
