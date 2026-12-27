/**
 * Safety/optimization tests for the static-dataset client: in-flight dedup,
 * success caching, failure recovery (no poisoned promises), bounded shard
 * cache (memory), pinned meta files, nearestAvailable semantics.
 *
 * dataClient holds module-level state, so every test gets a fresh module via
 * vi.resetModules() + dynamic import.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PeriodKey } from '../types/data'

type DataClient = typeof import('./dataClient')

const okJson = (data: unknown) =>
  ({ ok: true, status: 200, json: async () => data }) as Response
const httpError = (status: number) =>
  ({ ok: false, status, json: async () => ({}) }) as Response

async function freshClient(): Promise<DataClient> {
  vi.resetModules()
  return import('./dataClient')
}

const q = (s: string) => s as PeriodKey

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('fetchJson cache — dedup and recovery', () => {
  it('dedups concurrent requests for the same shard into one fetch', async () => {
    const client = await freshClient()
    const fetchMock = vi.fn().mockResolvedValue(okJson({ records: [] }))
    vi.stubGlobal('fetch', fetchMock)
    const [a, b] = await Promise.all([
      client.getBilateral(q('2024-Q4')),
      client.getBilateral(q('2024-Q4')),
    ])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(a).toBe(b) // same parsed object, not a copy
  })

  it('serves repeat requests from cache without refetching', async () => {
    const client = await freshClient()
    const fetchMock = vi.fn().mockResolvedValue(okJson({ records: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await client.getFlowsCountry(q('2024-Q1'))
    await client.getFlowsCountry(q('2024-Q1'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('allows retry after a failed shard load (no poisoned cache)', async () => {
    const client = await freshClient()
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(okJson({ records: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(client.getStocks('owner', q('2024-Q1'))).rejects.toThrow(
      'offline',
    )
    await expect(
      client.getStocks('owner', q('2024-Q1')),
    ).resolves.toMatchObject({ records: [] })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('surfaces HTTP errors with the failing path', async () => {
    const client = await freshClient()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(httpError(404)))
    await expect(client.getStocks('owner', q('2031-Q1'))).rejects.toThrow(
      /stocks_owner\/2031-Q1\.json: HTTP 404/,
    )
  })
})

describe('singleton loaders — transient failure must not poison the app', () => {
  it('getCountries recovers after a failed first load', async () => {
    const client = await freshClient()
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('blip'))
      .mockResolvedValueOnce(
        okJson([{ iso3: 'KOR', name: 'Korea', lat: 36.5, lon: 127.9 }]),
      )
    vi.stubGlobal('fetch', fetchMock)
    await expect(client.getCountries()).rejects.toThrow('blip')
    const map = await client.getCountries() // must refetch, not replay rejection
    expect(map.get('KOR')?.name).toBe('Korea')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('getSources recovers after a failed first load', async () => {
    const client = await freshClient()
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('blip'))
      .mockResolvedValueOnce(okJson([{ source_id: 'imf_iip' }]))
    vi.stubGlobal('fetch', fetchMock)
    await expect(client.getSources()).rejects.toThrow('blip')
    const map = await client.getSources()
    expect(map.has('imf_iip')).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('getCountries stays a singleton on the success path', async () => {
    const client = await freshClient()
    const fetchMock = vi.fn().mockResolvedValue(okJson([]))
    vi.stubGlobal('fetch', fetchMock)
    await client.getCountries()
    await client.getCountries()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('shard cache bound — timeline scrubbing must not grow memory forever', () => {
  it('exposes a numeric cache bound', async () => {
    const client = await freshClient()
    expect(typeof client.MAX_SHARD_CACHE).toBe('number')
    expect(client.MAX_SHARD_CACHE).toBeGreaterThanOrEqual(8)
  })

  it('evicts the least-recently-used shard beyond the bound', async () => {
    const client = await freshClient()
    const fetchMock = vi.fn().mockResolvedValue(okJson({ records: [] }))
    vi.stubGlobal('fetch', fetchMock)
    const max = client.MAX_SHARD_CACHE
    // fill the cache exactly to the bound, oldest = 2010-Q1
    for (let i = 0; i < max; i++) {
      await client.getStocks('owner', q(`${2010 + i}-Q1`))
    }
    expect(fetchMock).toHaveBeenCalledTimes(max)
    // one more shard pushes the oldest out …
    await client.getStocks('owner', q(`${2010 + max}-Q1`))
    expect(fetchMock).toHaveBeenCalledTimes(max + 1)
    // … so the oldest must refetch (evicted), while a recent one is cached
    await client.getStocks('owner', q(`${2010 + max}-Q1`))
    expect(fetchMock).toHaveBeenCalledTimes(max + 1) // recent: cache hit
    await client.getStocks('owner', q('2010-Q1'))
    expect(fetchMock).toHaveBeenCalledTimes(max + 2) // oldest: evicted → refetch
  })

  it('refreshes recency on cache hit (LRU, not FIFO)', async () => {
    const client = await freshClient()
    const fetchMock = vi.fn().mockResolvedValue(okJson({ records: [] }))
    vi.stubGlobal('fetch', fetchMock)
    const max = client.MAX_SHARD_CACHE
    for (let i = 0; i < max; i++) {
      await client.getStocks('owner', q(`${2010 + i}-Q1`))
    }
    await client.getStocks('owner', q('2010-Q1')) // touch the oldest → recent
    await client.getStocks('owner', q(`${2010 + max}-Q1`)) // evicts 2011-Q1 instead
    await client.getStocks('owner', q('2010-Q1')) // still cached
    expect(fetchMock).toHaveBeenCalledTimes(max + 1)
    await client.getStocks('owner', q('2011-Q1')) // the true LRU victim refetches
    expect(fetchMock).toHaveBeenCalledTimes(max + 2)
  })

  it('station country files join the shard LRU while station/index.json stays pinned', async () => {
    const client = await freshClient()
    const fetchMock = vi.fn().mockResolvedValue(okJson({}))
    vi.stubGlobal('fetch', fetchMock)
    await client.getStationIndex()
    const base = fetchMock.mock.calls.length
    const max = client.MAX_SHARD_CACHE
    for (let i = 0; i < max; i++) await client.getStation(`C${i}`)
    expect(fetchMock).toHaveBeenCalledTimes(base + max)
    await client.getStation('C0') // refresh recency — still cached
    expect(fetchMock).toHaveBeenCalledTimes(base + max)
    await client.getStation('EXTRA') // evicts the true LRU victim (C1)
    await client.getStationIndex() // pinned — must still be a cache hit
    expect(fetchMock).toHaveBeenCalledTimes(base + max + 1)
    await client.getStation('C1')
    expect(fetchMock).toHaveBeenCalledTimes(base + max + 2)
  })

  it('exposure and position-closure files are bounded shards while their indexes stay pinned', async () => {
    const client = await freshClient()
    const fetchMock = vi.fn().mockResolvedValue(okJson({}))
    vi.stubGlobal('fetch', fetchMock)
    await client.getExposureIndex()
    await client.getPositionClosureIndex()
    await client.getExposure('KOR')
    await client.getPositionClosure(q('2024-Q4'))
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
      '/data/exposure/index.json',
      '/data/position_closure/index.json',
      '/data/exposure/KOR.json',
      '/data/position_closure/2024-Q4.json',
    ])
    await client.getExposureIndex()
    await client.getPositionClosureIndex()
    await client.getExposure('KOR')
    await client.getPositionClosure(q('2024-Q4'))
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('never evicts pinned meta files (index/countries/geometry/sources)', async () => {
    const client = await freshClient()
    const fetchMock = vi.fn().mockResolvedValue(okJson({ periods: {} }))
    vi.stubGlobal('fetch', fetchMock)
    await client.getIndex()
    const callsAfterIndex = fetchMock.mock.calls.length
    for (let i = 0; i < client.MAX_SHARD_CACHE + 4; i++) {
      await client.getStocks('owner', q(`${2010 + i}-Q1`))
    }
    await client.getIndex() // must still be a cache hit
    expect(fetchMock).toHaveBeenCalledTimes(
      callsAfterIndex + client.MAX_SHARD_CACHE + 4,
    )
  })
})

describe('nearestAvailable — sparse shard resolution', () => {
  const available = [q('2020-Q4'), q('2021-Q4'), q('2022-Q4')]
  it('returns the exact period when present', async () => {
    const client = await freshClient()
    expect(client.nearestAvailable(available, q('2021-Q4'))).toBe('2021-Q4')
  })
  it('floors to the greatest available period ≤ target', async () => {
    const client = await freshClient()
    expect(client.nearestAvailable(available, q('2022-Q3'))).toBe('2021-Q4')
  })
  it('returns null when the target predates all data', async () => {
    const client = await freshClient()
    expect(client.nearestAvailable(available, q('2019-Q4'))).toBeNull()
  })
  it('clamps to the last available period for far-future targets', async () => {
    const client = await freshClient()
    expect(client.nearestAvailable(available, q('2030-Q1'))).toBe('2022-Q4')
  })
})

describe('latestBilateralChange', () => {
  const quarters = ['2025-Q1', '2025-Q2', '2025-Q3', '2025-Q4'].map(q)
  const stock = { measure: 'stock' }
  const change = { measure: 'flow', confidence_grade: 'D' }

  it('skips future, empty and position-only shards and returns only changes', async () => {
    const client = await freshClient()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(okJson({ records: [] }))
      .mockResolvedValueOnce(okJson({ records: [stock] }))
      .mockResolvedValueOnce(okJson({ records: [stock, change] }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await client.latestBilateralChange(quarters, quarters[2])).toEqual({
      period: quarters[0],
      records: [change],
    })
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(
      quarters
        .slice(0, 3)
        .reverse()
        .map((p) => `/data/flows_bilateral/${p}.json`),
    )
  })

  it('returns no data if only positions exist', async () => {
    const client = await freshClient()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(okJson({ records: [stock] })),
    )
    expect(await client.latestBilateralChange(quarters, quarters[1])).toBeNull()
  })
})

describe('browser projections', () => {
  const index = {
    generated_at: '2026-12-21',
    latest_quarter: q('2026-Q3'),
    periods: {
      stocks_owner: [],
      stocks_issuer: [],
      stocks_location: [],
      flows_country: [],
      flows_bilateral: [q('2025-Q4'), q('2026-Q1'), q('2026-Q2')],
    },
    browser_v1: {
      stock: [q('2026-Q2')],
      flow: [q('2025-Q4')],
      countries: ['KOR'],
      fx: ['KOR'],
    },
  }

  it('requests one prior change file and never mistakes a position for a change', async () => {
    const client = await freshClient()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        okJson({
          meta: [{ period: '2025-Q4', measure: 'flow', source_id: 'imf_pip' }],
          rows: [['KOR', 'USA', 'listed_equity', -42, 'D', 0, -52, -32]],
        }),
      )
    vi.stubGlobal('fetch', fetchMock)
    expect(
      await client.getMapRoutes(index, q('2025-Q1'), 'flow', () => true),
    ).toBeNull()
    const result = await client.getMapRoutes(
      index,
      index.latest_quarter,
      'flow',
      () => true,
    )
    expect(result).toEqual({
      period: '2025-Q4',
      records: [
        {
          owner_country: 'KOR',
          issuer_country: 'USA',
          asset: 'listed_equity',
          period: '2025-Q4',
          source_id: 'imf_pip',
          lower_bound: -52,
          upper_bound: -32,
          value_usd: -42,
          confidence_grade: 'D',
          measure: 'flow',
        },
      ],
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/data/browser-v1/flow-2025-Q4.json')
  })

  it('recovers from a missing projection via original data', async () => {
    const client = await freshClient()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(httpError(404))
      .mockResolvedValueOnce(
        okJson({ records: [{ measure: 'stock', value_usd: 99 }] }),
      )
    vi.stubGlobal('fetch', fetchMock)
    expect(
      await client.getMapRoutes(
        index,
        index.latest_quarter,
        'stock',
        () => true,
      ),
    ).toMatchObject({ period: '2026-Q2', records: [{ value_usd: 99 }] })
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/data/flows_bilateral/2026-Q2.json',
    )
  })

  it('reuses country data between currency and flow reads and preserves missing quarters', async () => {
    const client = await freshClient()
    const row = { entry: 'assets', value_usd: -1, confidence_grade: 'A' }
    const fx = { currency: 'KRW', rates: {} }
    const fetchMock = vi
      .fn()
      .mockImplementation(async (path: string) =>
        okJson(
          path === '/data/index.json'
            ? index
            : { fx, flows: { '2026-Q2': [row] } },
        ),
      )
    vi.stubGlobal('fetch', fetchMock)
    expect(await client.fxCoverage()).toEqual(['KOR'])
    expect(await client.countryFx('ZZZ')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(
      await client.getReportFlows(index, 'KOR', [q('2026-Q1'), q('2026-Q2')]),
    ).toEqual([[], [row]])
    expect((await client.countryFx('KOR'))?.countries.KOR).toEqual(fx)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

it('shares the decoded snapshot across map and report requests', async () => {
  const client = await freshClient()
  const period = q('2025-Q4')
  const index = {
    generated_at: '',
    latest_quarter: period,
    periods: {
      stocks_owner: [],
      stocks_issuer: [],
      stocks_location: [],
      flows_country: [],
      flows_bilateral: [period],
    },
    browser_v1: { stock: [period], flow: [], fx: [], countries: [] },
  }
  const fetchMock = vi.fn().mockResolvedValue(
    okJson({
      meta: [
        {
          period,
          measure: 'stock',
          position_basis: 'asset_liability',
          source_id: 'imf_pip',
          effective_date: '2025-12-31',
        },
      ],
      rows: [['KOR', 'USA', 'listed_equity', 100, 'A', 0]],
    }),
  )
  vi.stubGlobal('fetch', fetchMock)
  const [a, b] = await Promise.all([
    client.getMapRoutes(index, period, 'stock'),
    client.getMapRoutes(index, period, 'stock'),
  ])
  expect(a?.records).toHaveLength(1)
  expect(a?.records).toBe(b?.records)
  expect(fetchMock).toHaveBeenCalledTimes(1)
})
