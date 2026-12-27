import { expect, it } from 'vitest'
import { quarterFlow, reportWindow } from './reportFlows'

it('keeps a contiguous 12-quarter axis including the selected quarter', () => {
  const window = reportWindow('2026-Q3')
  expect(window).toHaveLength(12)
  expect(window[0]).toBe('2023-Q4')
  expect(window[11]).toBe('2026-Q3')
  expect(reportWindow('2010-Q2')).toEqual(['2010-Q1', '2010-Q2'])
})
it('distinguishes empty, filtered and observed zero amounts', () => {
  const period = '2026-Q3'
  const row = { entry: 'assets', value_usd: 0, confidence_grade: 'A' } as const
  expect(quarterFlow(period, [], true)).toEqual({ period, missing: true })
  expect(
    quarterFlow(period, [{ ...row, confidence_grade: 'D' }], false).missing,
  ).toBe(true)
  expect(quarterFlow(period, [row], false)).toMatchObject({
    missing: false,
    outflow: 0,
    n: 1,
  })
  expect(
    quarterFlow(
      period,
      [row, { entry: 'liabilities', value_usd: -10, confidence_grade: 'C' }],
      true,
    ),
  ).toMatchObject({ missing: false, inflow: -10, grade: 'C', n: 2 })
})
