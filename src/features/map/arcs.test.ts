import { expect, it } from 'vitest'
import type { BilateralRecord, CountryMaster } from '../../types/data'
import { buildArcs } from './arcs'

it('shares geometry across assets, keeping reversed changes and timestamps separate', () => {
  const countries = new Map<string, CountryMaster>([
    [
      'USA',
      {
        iso3: 'USA',
        iso2: 'US',
        region: 'Americas',
        name: 'United States',
        centroid: [-100, 40],
      },
    ],
    [
      'KOR',
      {
        iso3: 'KOR',
        iso2: 'KR',
        region: 'Asia',
        name: 'Korea',
        centroid: [128, 36],
      },
    ],
  ])
  const row: BilateralRecord = {
    owner_country: 'USA',
    issuer_country: 'KOR',
    measure: 'flow',
    asset: 'listed_equity',
    period: '2025-Q4',
    value_usd: 500,
    confidence_grade: 'D',
    source_id: 'imf_pip',
    position_basis: 'asset_liability',
    effective_date: '2025-12-31',
  }
  const [a, b, c] = buildArcs(
    [
      row,
      { ...row, asset: 'loans', value_usd: 200 },
      { ...row, value_usd: -100 },
    ],
    countries,
    { selected: 'KOR', includeEstimates: true, useStockMeasure: false },
  )
  expect(a.path).toBe(b.path)
  expect(a.timestamps).not.toEqual(b.timestamps)
  expect(a.path).not.toBe(c.path)
  expect(a.inbound).toBe(true)
  expect(c.inbound).toBe(false)
})
