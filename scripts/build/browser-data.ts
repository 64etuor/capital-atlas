/** Derive small read models from exactly the files shipped in this build.
 * Never change public/data, source metadata, or the historical release files. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  BilateralFile,
  FlowsCountryFile,
  FxRatesFile,
  PeriodIndexFile,
} from '../../src/types/data.ts'
import { packRoutes, type CountryData } from '../../src/lib/browserData.ts'

export function buildBrowserData(root: string) {
  const read = <T>(file: string): T =>
    JSON.parse(readFileSync(join(root, file), 'utf8'))
  const write = (file: string, value: unknown) =>
    writeFileSync(join(root, file), JSON.stringify(value))
  const index = read<PeriodIndexFile>('index.json')
  const fx = read<FxRatesFile>('meta/fx_rates.json').countries
  const views: NonNullable<PeriodIndexFile['browser_v1']> = {
    stock: [],
    flow: [],
    countries: [],
    fx: Object.keys(fx).sort(),
  }
  mkdirSync(join(root, 'browser-v1'), { recursive: true })
  for (const period of index.periods.flows_bilateral) {
    const { records } = read<BilateralFile>(`flows_bilateral/${period}.json`)
    for (const measure of ['stock', 'flow'] as const) {
      const rows = records.filter((r) => r.measure === measure)
      if (!rows.length) continue
      views[measure].push(period)
      write(`browser-v1/${measure}-${period}.json`, packRoutes(rows))
    }
  }
  const countries = new Map<string, CountryData>()
  for (const code of views.fx) countries.set(code, { fx: fx[code], flows: {} })
  for (const period of index.periods.flows_country) {
    const { records } = read<FlowsCountryFile>(`flows_country/${period}.json`)
    for (const r of records) {
      if (r.measure !== 'flow') continue
      let data = countries.get(r.country)
      if (!data) {
        data = { flows: {} }
        countries.set(r.country, data)
      }
      const rows = (data.flows[period] ??= [])
      rows.push({
        entry: r.entry,
        value_usd: r.value_usd,
        confidence_grade: r.confidence_grade,
      })
    }
  }
  views.countries = [...countries.keys()].sort()
  for (const code of views.countries) {
    if (!/^[A-Z]{3}$/.test(code))
      throw new Error(`Invalid country code ${code}`)
    write(`browser-v1/${code}.json`, countries.get(code))
  }
  index.browser_v1 = views
  write('index.json', index)
  return views
}

if (process.argv[1]?.endsWith('browser-data.ts')) {
  const views = buildBrowserData('dist/data')
  console.log(
    `Browser data: ${views.stock.length} stock, ${views.flow.length} change periods, ${views.countries.length} countries`,
  )
}
