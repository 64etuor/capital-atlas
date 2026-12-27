/** Check deployed representations against the source snapshot, including order,
 * grades and signed values. Also catch accidental eager visual-engine imports. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  unpackRoutes,
  type PackedRoutes,
  type CountryData,
} from '../../src/lib/browserData.ts'
import type {
  PeriodIndexFile,
  BilateralFile,
  FlowsCountryFile,
  FxRatesFile,
} from '../../src/types/data.ts'

const read = <T>(file: string): T =>
  JSON.parse(readFileSync(join('dist/data', file), 'utf8'))
const index = read<PeriodIndexFile>('index.json')
const views = index.browser_v1
assert(views, 'Browser data missing. Run pnpm build first.')
let routes = 0
for (const period of index.periods.flows_bilateral) {
  const { records } = read<BilateralFile>(`flows_bilateral/${period}.json`)
  for (const measure of ['stock', 'flow'] as const) {
    const expected = records.filter((r) => r.measure === measure)
    assert.equal(
      views[measure].includes(period),
      expected.length > 0,
      `${period} ${measure} availability`,
    )
    if (!expected.length) continue
    const rows = read<PackedRoutes>(`browser-v1/${measure}-${period}.json`)
    assert.deepEqual(
      unpackRoutes(rows, measure, period),
      expected,
      `${period} ${measure} rows`,
    )
    routes += expected.length
  }
}
const countries = new Map(
  views.countries.map((code) => [
    code,
    read<CountryData>(`browser-v1/${code}.json`),
  ]),
)
const fx = read<FxRatesFile>('meta/fx_rates.json').countries
assert.deepEqual(views.fx, Object.keys(fx).sort())
for (const code of views.fx)
  assert.deepEqual(countries.get(code)?.fx, fx[code], code)
let flows = 0
for (const period of index.periods.flows_country) {
  const { records } = read<FlowsCountryFile>(`flows_country/${period}.json`)
  const cursor = new Map<string, number>()
  for (const row of records) {
    if (row.measure !== 'flow') continue
    const i = cursor.get(row.country) ?? 0
    const found = countries.get(row.country)?.flows[period]?.[i]
    assert.deepEqual(
      found,
      {
        entry: row.entry,
        value_usd: row.value_usd,
        confidence_grade: row.confidence_grade,
      },
      `${row.country} ${period} #${i}`,
    )
    cursor.set(row.country, i + 1)
    flows++
  }
  for (const [code, data] of countries)
    assert.equal(data.flows[period]?.length ?? 0, cursor.get(code) ?? 0)
}
const html = readFileSync('dist/index.html', 'utf8')
const eager = [...html.matchAll(/(?:href|src)="(\/assets\/[^"]+\.js)"/g)].map(
  (m) => m[1],
)
assert(eager.length > 0)
const bytes = eager.reduce(
  (sum, path) => sum + readFileSync(join('dist', path)).length,
  0,
)
assert(
  bytes < 500_000,
  `Initial shared JS ${bytes} bytes exceeds 500 kB; check lazy imports`,
)
console.log(
  `Verified ${routes} routes, ${flows} transactions, ${views.fx.length} FX histories. Initial shared JS: ${bytes} bytes.`,
)
