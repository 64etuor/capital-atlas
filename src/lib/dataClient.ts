/**
 * Static-dataset client: shard fetch + in-memory cache (deliberately just a
 * Map of promises — DATA_CONTRACT.md sharding assumes lazy loads like this).
 */
import type {
  Basis,
  BilateralFile,
  BilateralRecord,
  CountryMaster,
  CountryDebtMarketFile,
  CountryExposureFile,
  ExposureIndexFile,
  DebtMarketIndexFile,
  FlowIntensityFile,
  GlobalCryptoFile,
  FlowMatrixFile,
  FlowMatrixIndexFile,
  FlowsCountryFile,
  FxRatesFile,
  PeriodIndexFile,
  PeriodKey,
  PositionClosureFile,
  PositionClosureIndexFile,
  ReconciliationShard,
  SourceRegistryEntry,
  StationFile,
  StationIndexFile,
  StocksFile,
  SynopticFile,
  VintageDigestFile,
  VintagesIndexFile,
} from '../types/data'
import {
  unpackRoutes,
  type PackedRoutes,
  type CountryData,
  type ReportFlow,
} from './browserData'
import { indexFromPeriod } from './periods'

export interface CountryFeatureProps {
  iso3: string | null
  name: string
  /** representative longitude, annotated client-side for the sweep reveal */
  lon?: number
}

export interface CountriesGeo {
  type: 'FeatureCollection'
  features: Array<{
    type: 'Feature'
    geometry: unknown
    properties: CountryFeatureProps
  }>
}

/**
 * Bounded LRU for period shards — timeline scrubbing across 65 quarters must
 * not grow memory forever. Meta files (index/countries/geometry/sources/
 * flow_intensity) are pinned: tiny, needed everywhere, never evicted.
 */
export const MAX_SHARD_CACHE = 16

const isShardPath = (path: string) =>
  /^\/data\/(stocks_|flows_)/.test(path) ||
  (/^\/data\/(browser-v1|station|flowmatrix|reconciliation|exposure|position_closure|debt_market)\//.test(
    path,
  ) &&
    !path.endsWith('/index.json'))

const inflight = new Map<string, Promise<unknown>>()

// A route file has a single decoder. Cache the decoded promise so simultaneous
// map and report requests share both the network response and the object graph.
function fetchJson<T, Raw = T>(
  path: string,
  decode?: (raw: Raw) => T,
): Promise<T> {
  const cached = inflight.get(path)
  if (cached) {
    if (isShardPath(path)) {
      // LRU refresh: re-insert as most recent (Map preserves insertion order)
      inflight.delete(path)
      inflight.set(path, cached)
    }
    return cached as Promise<T>
  }
  const p = fetch(path).then((res) => {
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
    return decode ? res.json().then(decode) : (res.json() as Promise<T>)
  })
  // allow retry after a failed load — identity-guarded so a late rejection
  // of an evicted promise cannot delete a newer entry under the same path
  p.catch(() => {
    if (inflight.get(path) === p) inflight.delete(path)
  })
  inflight.set(path, p)
  if (isShardPath(path)) {
    let excess = -MAX_SHARD_CACHE
    for (const k of inflight.keys()) if (isShardPath(k)) excess++
    for (const k of inflight.keys()) {
      if (excess <= 0) break
      if (k !== path && isShardPath(k)) {
        inflight.delete(k)
        excess--
      }
    }
  }
  return p
}

export const getIndex = () => fetchJson<PeriodIndexFile>('/data/index.json')

export const getGeometry = () =>
  fetchJson<CountriesGeo>('/data/countries_geo.json')

export const getFlowIntensity = () =>
  fetchJson<FlowIntensityFile>('/data/meta/flow_intensity.json')

export const getGlobalCrypto = () =>
  fetchJson<GlobalCryptoFile>('/data/meta/global_crypto.json')

/** SYNOPTIC 사전 집계 — meta 경로라 핀 고정(LRU 비대상), 단일 lazy-load */
export const getSynoptic = () =>
  fetchJson<SynopticFile>('/data/meta/synoptic.json')

/**
 * 빈티지 다이제스트 (Phase N §15.5) — 도시에 REVISIONS 행 전용.
 * 파일당 ~150KB·수 개 수준이라 핀 고정 허용, 열릴 때만 lazy-load.
 */
export const getVintagesIndex = () =>
  fetchJson<VintagesIndexFile>('/data/vintages/index.json')

export const getVintage = (date: string) =>
  fetchJson<VintageDigestFile>(`/data/vintages/${date}.json`)

/** 분기 환율 (Phase L, CURR=LCU 근거) — meta 핀 고정, 단일 lazy-load */
export const getFxRates = () =>
  fetchJson<FxRatesFile>('/data/meta/fx_rates.json')

/** STATION 인덱스(가용 국가 목록) — 핀 고정 */
export const getStationIndex = () =>
  fetchJson<StationIndexFile>('/data/station/index.json')

/** STATION 국가 파일 — 샤드 취급(LRU 대상). 'WLD' = 세계 집계 */
export const getStation = (iso3: string) =>
  fetchJson<StationFile>(`/data/station/${iso3}.json`)

/** v3 direct currency/sector observations and explicitly graded derivations. */
export const getExposureIndex = () =>
  fetchJson<ExposureIndexFile>('/data/exposure/index.json')

export const getExposure = (iso3: string) =>
  fetchJson<CountryExposureFile>(`/data/exposure/${iso3}.json`)

/** BIS DSS national debt-market observations; separate from cross-border stocks. */
export const getDebtMarketIndex = () =>
  fetchJson<DebtMarketIndexFile>('/data/debt_market/index.json')

export const getDebtMarket = (iso3: string) =>
  fetchJson<CountryDebtMarketFile>(`/data/debt_market/${iso3}.json`)

export const getPositionClosureIndex = () =>
  fetchJson<PositionClosureIndexFile>('/data/position_closure/index.json')

export const getPositionClosure = (period: PeriodKey) =>
  fetchJson<PositionClosureFile>(`/data/position_closure/${period}.json`)

/** Phase O — 자산 간 재배분 행렬 인덱스(가용 분기) — 핀 고정 */
export const getFlowMatrixIndex = () =>
  fetchJson<FlowMatrixIndexFile>('/data/flowmatrix/index.json')

/** Phase P — §12-3 미러 폐합 샤드(LRU 대상). bis_lbs 양방향 관측 쌍 */
export const getReconciliation = (period: PeriodKey) =>
  fetchJson<ReconciliationShard>(`/data/reconciliation/${period}.json`)

/** Phase O — 분기 재배분 행렬 샤드(LRU 대상). 전 셀 grade E 모델 배분 */
export const getFlowMatrix = (period: PeriodKey) =>
  fetchJson<FlowMatrixFile>(`/data/flowmatrix/${period}.json`)

let countriesP: Promise<Map<string, CountryMaster>> | null = null
export function getCountries(): Promise<Map<string, CountryMaster>> {
  if (!countriesP) {
    const p = fetchJson<CountryMaster[]>('/data/countries.json').then(
      (arr) => new Map(arr.map((c) => [c.iso3, c])),
    )
    // a transient failure must not poison the singleton — clear for retry
    p.catch(() => {
      if (countriesP === p) countriesP = null
    })
    countriesP = p
  }
  return countriesP
}

let sourcesP: Promise<Map<string, SourceRegistryEntry>> | null = null
export function getSources(): Promise<Map<string, SourceRegistryEntry>> {
  if (!sourcesP) {
    const p = fetchJson<SourceRegistryEntry[]>('/data/meta/sources.json').then(
      (arr) => new Map(arr.map((s) => [s.source_id, s])),
    )
    p.catch(() => {
      if (sourcesP === p) sourcesP = null
    })
    sourcesP = p
  }
  return sourcesP
}

export const getStocks = (basis: Basis, period: PeriodKey) =>
  fetchJson<StocksFile>(`/data/stocks_${basis}/${period}.json`)

export const getFlowsCountry = (period: PeriodKey) =>
  fetchJson<FlowsCountryFile>(`/data/flows_country/${period}.json`)

export const getBilateral = (period: PeriodKey) =>
  fetchJson<BilateralFile>(`/data/flows_bilateral/${period}.json`)

/**
 * Greatest available period ≤ target (shards are sparse for some families:
 * bilateral = annual Q4, location = annual). Null if target predates data.
 */
export function nearestAvailable(
  available: readonly PeriodKey[],
  target: PeriodKey,
): PeriodKey | null {
  const t = indexFromPeriod(target)
  let best: PeriodKey | null = null
  for (const p of available) {
    if (indexFromPeriod(p) <= t) best = p
    else break
  }
  return best
}

/** Bilateral shards may contain only positions. The flow tag denotes an
 * estimated change in positions, never a transaction or a stock level. */
export async function latestBilateralChange(
  available: readonly PeriodKey[],
  target: PeriodKey,
  active: () => boolean = () => true,
) {
  for (let i = available.length - 1; i >= 0 && active(); i--) {
    const period = available[i]
    if (period > target) continue
    const { records } = await getBilateral(period)
    const changes = records.filter((r) => r.measure === 'flow')
    if (changes.length) return { period, records: changes }
  }
  return null
}

/** A single request for the chosen measure. Old/dev indexes keep the raw path. */
export async function getMapRoutes(
  index: PeriodIndexFile,
  target: PeriodKey,
  measure: 'stock' | 'flow',
  active: () => boolean = () => true,
): Promise<{ period: PeriodKey; records: BilateralRecord[] } | null> {
  const views = index.browser_v1
  if (views) {
    const period = nearestAvailable(views[measure], target)
    if (!period) return null
    try {
      const records = await fetchJson<BilateralRecord[], PackedRoutes>(
        `/data/browser-v1/${measure}-${period}.json`,
        (rows) => unpackRoutes(rows, measure, period),
      )
      return { period, records }
    } catch {
      if (!active()) return null
      // A CDN may serve a newer index before the matching derivative is available.
    }
  }
  const periods = index.periods.flows_bilateral
  if (measure === 'flow') return latestBilateralChange(periods, target, active)
  const period = nearestAvailable(periods, target)
  return period ? { period, ...(await getBilateral(period)) } : null
}

function countryData(code: string) {
  return fetchJson<CountryData>(`/data/browser-v1/${code}.json`)
}

export async function getReportFlows(
  index: PeriodIndexFile,
  code: string,
  periods: PeriodKey[],
): Promise<ReportFlow[][]> {
  if (index.browser_v1?.countries.includes(code)) {
    try {
      const { flows } = await countryData(code)
      return periods.map((period) => flows[period] ?? [])
    } catch {
      // Use canonical period files if the country derivative is missing.
    }
  }
  return Promise.all(
    periods.map(async (period) => {
      if (!index.periods.flows_country.includes(period)) return []
      return (await getFlowsCountry(period)).records.filter(
        (row) => row.country === code && row.measure === 'flow',
      )
    }),
  )
}

export async function fxCoverage(): Promise<string[]> {
  const { browser_v1 } = await getIndex()
  return browser_v1
    ? browser_v1.fx
    : Object.keys((await getFxRates()).countries)
}

export async function countryFx(code: string): Promise<FxRatesFile | null> {
  const { browser_v1 } = await getIndex()
  if (browser_v1) {
    if (!browser_v1.fx.includes(code)) return null
    const data = await countryData(code).catch(() => null)
    if (data?.fx)
      return { base: 'USD', countries: { [code]: data.fx }, currencies: {} }
  }
  return getFxRates()
}
