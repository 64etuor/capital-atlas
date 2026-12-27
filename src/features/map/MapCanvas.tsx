import { useTranslation } from 'react-i18next'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  DeckGL,
  _GlobeView as GlobeView,
  LinearInterpolator,
  GeoJsonLayer,
  PathLayer,
  SolidPolygonLayer,
  TripsLayer,
} from 'deck.gl'
import type { GlobeViewState, Layer, PickingInfo } from 'deck.gl'
import type { FeatureCollection } from 'geojson'
import { useViewStore } from '../../store/viewStore'
import { periodFromIndex } from '../../lib/periods'
import {
  getMapRoutes,
  getCountries,
  getFlowsCountry,
  getGeometry,
  getIndex,
  getStocks,
  nearestAvailable,
  type CountriesGeo,
  type CountryFeatureProps,
} from '../../lib/dataClient'
import type {
  CountryMaster,
  PeriodIndexFile,
  PeriodKey,
} from '../../types/data'
import {
  logScale,
  summarizeFlows,
  summarizeStocks,
  type CountryReading,
} from './aggregate'
import { ARC_LOOP, buildArcs, type FlowArc, type GradeClass } from './arcs'
import { lerpRgb, pressureColor, rgbVar } from '../../lib/tokens'
import { formatUsd, formatUsdNet } from '../../lib/format'
import { FeedError } from '../../components/FeedError'
import { ObservationLoader } from '../../components/ObservationLoader'
import type { MarketRow } from './market'
import { GlobeOverview } from './GlobeOverview'
import { routeOverview } from './overview'
import { isMapSyncing } from './loading'

/**
 * BAROMETER data canvas — deck.gl globe. Pressure choropleth (stocks),
 * particle wind (bilateral flows), fog for estimates (DESIGN.md §2/§6),
 * load sequence §4. Owns everything inside the viewport; reads useViewStore,
 * reports picks via selectCountry.
 */

const GLOBE_VIEW = new GlobeView({ id: 'globe' })
const FLY = new LinearInterpolator(['longitude', 'latitude', 'zoom'])

const INITIAL_VIEW: GlobeViewState = {
  longitude: -32,
  latitude: 26,
  zoom: 1.42,
  minZoom: 0.3,
  maxZoom: 4,
}

function deskZoom() {
  const width = window.innerWidth
  const space = width < 780 ? width - 120 : width - (width <= 1000 ? 584 : 678)
  return Math.max(
    INITIAL_VIEW.minZoom ?? 0.3,
    Math.min(
      INITIAL_VIEW.zoom,
      Math.log2(Math.max(1, Math.min(space, window.innerHeight - 200)) / 155),
    ),
  )
}

const REDUCED_MOTION =
  typeof matchMedia !== 'undefined' &&
  matchMedia('(prefers-reduced-motion: reduce)').matches

/** faint observatory graticule (30° grid) */
const GRATICULE: [number, number][][] = (() => {
  const paths: [number, number][][] = []
  for (let lon = -180; lon < 180; lon += 30) {
    const p: [number, number][] = []
    for (let lat = -88; lat <= 88; lat += 4) p.push([lon, lat])
    paths.push(p)
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const p: [number, number][] = []
    for (let lon = -180; lon <= 180; lon += 5) p.push([lon, lat])
    paths.push(p)
  }
  return paths
})()

/** representative longitude for the coastline sweep reveal */
function firstLon(geometry: unknown): number {
  const g = geometry as { type?: string; coordinates?: unknown }
  try {
    if (g.type === 'Polygon') {
      return (g.coordinates as number[][][])[0][0][0]
    }
    if (g.type === 'MultiPolygon') {
      return (g.coordinates as number[][][][])[0][0][0][0]
    }
  } catch {
    /* fall through */
  }
  return 0
}

function smoothstep(t: number): number {
  const x = Math.min(Math.max(t, 0), 1)
  return x * x * (3 - 2 * x)
}

interface BaseData {
  geo: CountriesGeo
  countries: Map<string, CountryMaster>
  index: PeriodIndexFile
}

interface ChoroState {
  records: MarketRow[]
  key: string
  readings: Map<string, CountryReading>
  scale: (v: number) => number
  effPeriod: PeriodKey | null
  noData: boolean
}

interface ArcState {
  key: string
  routes: [string, number][]
  arcs: FlowArc[]
  effPeriod: PeriodKey | null
}

interface HoverState {
  x: number
  y: number
  name: string
  lines: string[]
}

const TRIP_CLASSES: Record<
  GradeClass,
  { trail: number; alpha: number; widthMul: number; dim: number }
> = {
  obs: { trail: 0.5 * ARC_LOOP, alpha: 235, widthMul: 1, dim: 0.95 },
  derived: { trail: 0.17 * ARC_LOOP, alpha: 205, widthMul: 0.9, dim: 0.85 },
  model: { trail: 0.075 * ARC_LOOP, alpha: 150, widthMul: 0.8, dim: 0.6 },
}

export function MapCanvas({
  embed,
  autoplay,
}: {
  embed: boolean
  autoplay: boolean
}) {
  const { t } = useTranslation()
  const still = REDUCED_MOTION && !autoplay
  const appView = useViewStore((s) => s.appView)
  const basis = useViewStore((s) => s.basis)
  const measure = useViewStore((s) => s.measure)
  const includeEstimates = useViewStore((s) => s.includeEstimates)
  const periodIndex = useViewStore((s) => s.periodIndex)
  const selectedCountry = useViewStore((s) => s.selectedCountry)
  const selectCountry = useViewStore((s) => s.selectCountry)

  const [viewState, setViewState] = useState<GlobeViewState>(() =>
    embed
      ? {
          ...INITIAL_VIEW,
          minZoom: -2,
          zoom: Math.min(
            2.5,
            Math.log2(Math.min(window.innerWidth, window.innerHeight) / 205),
          ),
        }
      : { ...INITIAL_VIEW, zoom: deskZoom() },
  )
  const [clockMs, setClockMs] = useState(0)
  const [base, setBase] = useState<BaseData | null>(null)
  const [choro, setChoro] = useState<ChoroState | null>(null)
  const [arcState, setArcState] = useState<ArcState | null>(null)
  const [hover, setHover] = useState<HoverState | null>(null)
  const active = appView === 'globe'
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState<string | null>(null)
  const particles = useMemo(() => {
    const groups: Record<GradeClass, FlowArc[]> = {
      obs: [],
      derived: [],
      model: [],
    }
    for (const arc of arcState?.arcs ?? []) groups[arc.gradeClass].push(arc)
    return groups
  }, [arcState])

  const viewport = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(!document.hidden)
  useEffect(() => {
    const node = viewport.current
    if (!node) return
    let inFrame = true
    const update = () => setVisible(inFrame && !document.hidden)
    const observer = new IntersectionObserver(([entry]) => {
      inFrame = entry.isIntersecting
      update()
    })
    observer.observe(node)
    document.addEventListener('visibilitychange', update)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  const interactedRef = useRef(false)
  useEffect(() => {
    if (embed) return
    const resize = () => {
      if (interactedRef.current || useViewStore.getState().selectedCountry)
        return
      const zoom = deskZoom()
      setViewState((v) => ({ ...v, zoom }))
    }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [embed])
  const clockRef = useRef(0)
  const [seqStart, setSeqStart] = useState<number | null>(null)

  const period = periodFromIndex(periodIndex)
  const choroKey = `${basis}|${measure}|${period}|${includeEstimates}`
  // Timeline changes often map to the same bilateral snapshot. Keep its paths
  // and GPU buffers stable while the country readings change independently.
  const routePeriods =
    measure === 'stock' || measure === 'flow'
      ? base?.index.browser_v1?.[measure]
      : undefined
  const routePeriod = routePeriods
    ? nearestAvailable(routePeriods, period)
    : period
  const arcKey = `${routePeriod}|${selectedCountry ?? '*'}|${measure}|${includeEstimates}`

  const loadError =
    (!base && failed === 'base') ||
    (failed === choroKey && choro?.key !== choroKey) ||
    (failed === arcKey && arcState?.key !== arcKey)

  // ── base datasets (geometry + country master + period index) ─────────────
  useEffect(() => {
    if (!active || base) return
    let alive = true
    Promise.all([getGeometry(), getCountries(), getIndex()])
      .then(([geo, countries, index]) => {
        if (!alive) return
        // annotate representative longitude once for the sweep reveal
        for (const f of geo.features) {
          f.properties.lon = firstLon(f.geometry)
        }
        setBase({ geo, countries, index })
      })
      .catch(() => {
        if (alive) setFailed('base')
      })
    return () => {
      alive = false
    }
  }, [active, base, attempt])

  // ── choropleth readings for the current instrument state ────────────────
  useEffect(() => {
    if (!active || !base || choro?.key === choroKey) return
    let alive = true
    const { index } = base
    const commit = (s: Omit<ChoroState, 'key'>) => {
      if (alive) setChoro({ key: choroKey, ...s })
    }
    const empty = {
      records: [],
      readings: new Map<string, CountryReading>(),
      scale: () => 0,
    }
    async function load() {
      if (measure === 'turnover') {
        // v1 has no turnover observations — honest empty canvas, no fake fill
        commit({ ...empty, effPeriod: null, noData: true })
        return
      }
      if (measure === 'stock') {
        const eff = nearestAvailable(index.periods[`stocks_${basis}`], period)
        if (!eff) {
          commit({ ...empty, effPeriod: null, noData: false })
          return
        }
        const file = await getStocks(basis, eff)
        const readings = summarizeStocks(file.records, includeEstimates)
        commit({
          records: file.records,
          readings,
          scale: logScale([...readings.values()].map((r) => r.value)),
          effPeriod: eff,
          noData: false,
        })
        return
      }
      const eff = nearestAvailable(index.periods.flows_country, period)
      if (!eff) {
        commit({ ...empty, effPeriod: null, noData: false })
        return
      }
      const file = await getFlowsCountry(eff)
      const readings = summarizeFlows(file.records, measure, includeEstimates)
      commit({
        records: file.records,
        readings,
        scale: logScale([...readings.values()].map((r) => r.value)),
        effPeriod: eff,
        noData: false,
      })
    }
    load().catch(() => {
      if (alive) setFailed(choroKey)
    })
    return () => {
      alive = false
    }
  }, [
    active,
    attempt,
    choro?.key,
    base,
    basis,
    measure,
    period,
    includeEstimates,
    choroKey,
  ])

  // ── bilateral arcs (particle wind) ───────────────────────────────────────
  useEffect(() => {
    if (!active || !base || arcState?.key === arcKey) return
    let alive = true
    const data = base
    async function load() {
      // Valuation and turnover have no bilateral transaction layer.
      const file =
        routePeriod &&
        (measure === 'stock' || (measure === 'flow' && includeEstimates))
          ? await getMapRoutes(data.index, routePeriod, measure, () => alive)
          : null
      if (!file) {
        if (alive)
          setArcState({ key: arcKey, routes: [], arcs: [], effPeriod: null })
        return
      }
      if (!alive) return
      const arcs = buildArcs(file.records, data.countries, {
        selected: selectedCountry,
        useStockMeasure: measure === 'stock',
        continuous: autoplay,
        includeEstimates,
      })
      const routes =
        measure === 'flow' || measure === 'stock'
          ? routeOverview(
              file.records,
              measure,
              selectedCountry,
              includeEstimates,
            )
          : []
      setArcState({ key: arcKey, routes, arcs, effPeriod: file.period })
    }
    load().catch(() => {
      if (alive) setFailed(arcKey)
    })
    return () => {
      alive = false
    }
  }, [
    active,
    attempt,
    arcState?.key,
    base,
    routePeriod,
    selectedCountry,
    measure,
    includeEstimates,
    arcKey,
    autoplay,
  ])

  // ── clock: particles + idle rotation (§1.3 — the map never freezes) ─────
  useEffect(() => {
    if (still || !active || !visible) return
    const stopRotation = () => {
      interactedRef.current = true
    }
    const inputs = ['pointerdown', 'wheel', 'keydown']
    if (autoplay) {
      for (const event of inputs)
        window.addEventListener(event, stopRotation, {
          capture: true,
          passive: true,
        })
    }
    let raf = 0
    const t0 = performance.now() - clockRef.current
    const tick = (now: number) => {
      const t = now - t0
      const elapsed = Math.max(0, Math.min(100, t - clockRef.current))
      const step = elapsed * (autoplay ? 0.0015 : 0.00069)
      clockRef.current = t
      setClockMs(t)
      if (
        !interactedRef.current &&
        (autoplay || !useViewStore.getState().selectedCountry)
      ) {
        setViewState((vs) => ({
          ...vs,
          longitude: ((vs.longitude + step + 540) % 360) - 180,
          transitionDuration: 0,
          transitionInterpolator: undefined,
        }))
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      for (const event of inputs)
        window.removeEventListener(event, stopRotation, true)
    }
  }, [active, autoplay, still, visible])

  // camera glide to a picked country (called from the click handler)
  const flyTo = (c: CountryMaster) => {
    setViewState((vs) => ({
      ...vs,
      longitude: c.centroid[0],
      latitude: c.centroid[1],
      zoom: Math.max(vs.zoom ?? 0.9, 1.35),
      transitionDuration: 1100,
      transitionInterpolator: FLY,
    }))
  }

  const ready = base !== null && choro !== null

  // anchor the load sequence to the first ready frame
  useEffect(() => {
    if (ready) {
      setSeqStart((prev) => (prev === null ? clockRef.current : prev))
    }
  }, [ready])

  const seqElapsed = ready && seqStart !== null ? clockMs - seqStart : 0
  const stage = (from: number, to: number) =>
    still ? 1 : smoothstep((seqElapsed - from) / (to - from))
  const coastP = stage(150, 900)
  const fillP = stage(750, 1450)
  const particleP = stage(1350, 1750)

  const layers: Layer[] = []
  if (ready) {
    const { readings, scale, noData } = choro
    const inkRgb = rgbVar('--color-ink-1')
    const sphere = lerpRgb(
      rgbVar('--color-ink-1'),
      rgbVar('--color-ink-2'),
      0.55,
    )
    const landBase = lerpRgb(
      rgbVar('--color-ink-2'),
      rgbVar('--color-pressure-1'),
      0.4,
    )
    const coast = rgbVar('--color-pressure-2')
    const grat = rgbVar('--color-pressure-1')
    const amber = rgbVar('--color-flow-in')
    const cyan = rgbVar('--color-flow-out')
    const coastBucket = Math.round(coastP * 24)

    layers.push(
      new SolidPolygonLayer({
        id: 'globe-base',
        data: [
          [
            [-180, 90],
            [0, 90],
            [180, 90],
            [180, -90],
            [0, -90],
            [-180, -90],
          ] as [number, number][],
        ],
        getPolygon: (d: [number, number][]) => d,
        filled: true,
        stroked: false,
        getFillColor: [sphere[0], sphere[1], sphere[2], 255],
        pickable: false,
      }),
      new PathLayer({
        id: 'graticule',
        data: GRATICULE,
        getPath: (d: [number, number][]) => d,
        getColor: [grat[0], grat[1], grat[2], 66],
        widthMinPixels: 1,
        widthMaxPixels: 1,
        opacity: 0.5,
        pickable: false,
      }),
      new GeoJsonLayer<CountryFeatureProps>({
        id: 'countries-fill',
        data: base.geo as unknown as FeatureCollection,
        stroked: false,
        filled: true,
        opacity: 0.92 * fillP,
        getFillColor: (f) => {
          const iso3 = f.properties.iso3
          const r = iso3 ? readings.get(iso3) : undefined
          if (!r || noData) {
            return [landBase[0], landBase[1], landBase[2], 58]
          }
          const t = scale(r.value)
          const fogMix = Math.min(r.fog * 1.7, 0.75)
          const c = lerpRgb(pressureColor(t), inkRgb, fogMix)
          return [c[0], c[1], c[2], Math.round(232 * (1 - r.fog * 0.85))]
        },
        pickable: true,
        autoHighlight: true,
        highlightColor: [...rgbVar('--atlas-paper'), 26],
        onHover: (info: PickingInfo) => {
          const obj = info.object as {
            properties: CountryFeatureProps
          } | null
          if (!obj?.properties.iso3) {
            setHover(null)
            return
          }
          const iso3 = obj.properties.iso3
          const master = base.countries.get(iso3)
          const r = readings.get(iso3)
          const lines: string[] = []
          if (noData) {
            lines.push('NO TURNOVER OBSERVATIONS (V1)')
          } else if (!r) {
            lines.push(
              includeEstimates ? 'NO OBSERVATION' : 'NO OBSERVATION · OBS MODE',
            )
          } else if (measure === 'stock') {
            lines.push(`${formatUsd(r.value)} · GRADE ${r.grade}`)
          } else {
            lines.push(`GROSS ${formatUsd(r.value)} · GRADE ${r.grade}`)
            lines.push(`NET ${formatUsdNet(r.net ?? 0)}`)
          }
          if (choro.effPeriod && choro.effPeriod !== period) {
            lines.push(`OBS ${choro.effPeriod} (NEAREST)`)
          }
          setHover({
            x: info.x,
            y: info.y,
            name: master?.name ?? obj.properties.name,
            lines,
          })
        },
        onClick: (info: PickingInfo) => {
          const obj = info.object as {
            properties: CountryFeatureProps
          } | null
          const iso3 = obj?.properties.iso3
          if (!iso3) return
          selectCountry(iso3)
          const master = base.countries.get(iso3)
          if (master) flyTo(master)
        },
        updateTriggers: { getFillColor: [choro.key] },
      }),
      new GeoJsonLayer<CountryFeatureProps>({
        id: 'countries-coast',
        data: base.geo as unknown as FeatureCollection,
        stroked: true,
        filled: false,
        opacity: 0.85,
        lineWidthMinPixels: 0.7,
        lineWidthMaxPixels: 1.2,
        getLineColor: (f) => {
          const reveal =
            coastP >= 1
              ? 1
              : (f.properties.lon ?? 0) < -180 + 360 * coastP
                ? 1
                : 0
          return [coast[0], coast[1], coast[2], Math.round(190 * reveal)]
        },
        pickable: false,
        updateTriggers: { getLineColor: [coastBucket] },
      }),
    )

    if (arcState?.key === arcKey && arcState.arcs.length > 0) {
      layers.push(
        new PathLayer<FlowArc>({
          id: 'flow-routes',
          data: arcState.arcs,
          getPath: (a) => a.path,
          getColor: (a) => {
            const alpha =
              a.gradeClass === 'model'
                ? 13
                : a.gradeClass === 'derived'
                  ? 21
                  : 30
            return [cyan[0], cyan[1], cyan[2], alpha]
          },
          widthMinPixels: 1,
          widthMaxPixels: 1.5,
          opacity: particleP,
          pickable: false,
        }),
      )
      const currentTime = still
        ? ARC_LOOP * 0.37
        : ((clockMs / 1000) * 4.0) % ARC_LOOP
      for (const cls of ['obs', 'derived', 'model'] as const) {
        const list = particles[cls]
        if (list.length === 0) continue
        const cfg = TRIP_CLASSES[cls]
        layers.push(
          new TripsLayer<FlowArc>({
            id: `flow-particles-${cls}`,
            data: list,
            getPath: (a) => a.path,
            getTimestamps: (a) => a.timestamps,
            currentTime,
            trailLength: still ? ARC_LOOP : cfg.trail,
            getColor: (a) => {
              const c = a.inbound ? amber : cyan
              return [c[0], c[1], c[2], cfg.alpha]
            },
            getWidth: (a) => (1.4 + a.intensity * 4.6) * cfg.widthMul,
            widthUnits: 'pixels',
            capRounded: true,
            jointRounded: true,
            fadeTrail: true,
            opacity: particleP * cfg.dim,
            pickable: false,
          }),
        )
      }
    }
  }

  const syncing = isMapSyncing({
    ready,
    requestedChoroKey: choroKey,
    loadedChoroKey: choro?.key ?? null,
    requestedArcKey: arcKey,
    loadedArcKey: arcState?.key ?? null,
  })
  const nearestNote =
    ready && choro.effPeriod && choro.effPeriod !== period
      ? choro.effPeriod
      : null

  return (
    <div
      ref={viewport}
      aria-hidden={!active}
      inert={!active}
      className="absolute inset-0 overflow-hidden isolate"
    >
      {/* horizon glow — the atmosphere breathes even before data arrives */}
      <div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-1/2"
        style={{
          background:
            'radial-gradient(120% 90% at 50% 115%, color-mix(in srgb, var(--pressure-2) 26%, transparent) 0%, transparent 65%)',
        }}
      />

      {ready ? (
        <DeckGL
          views={GLOBE_VIEW}
          viewState={viewState}
          onViewStateChange={({ viewState: vs }) =>
            setViewState(vs as GlobeViewState)
          }
          onInteractionStateChange={(s) => {
            if (s.isDragging || s.isZooming || s.isPanning) {
              interactedRef.current = true
            }
          }}
          controller={{ inertia: 260 }}
          layers={layers}
          getCursor={({ isHovering, isDragging }) =>
            isDragging ? 'grabbing' : isHovering ? 'pointer' : 'grab'
          }
          onClick={(info: PickingInfo) => {
            if (!info.picked) selectCountry(null)
          }}
        />
      ) : (
        !loadError && <ObservationLoader className="absolute inset-0" />
      )}

      {loadError && (
        <div className="absolute inset-0 z-30 grid place-items-center bg-ink-0/80">
          <FeedError
            retry={() => {
              setFailed(null)
              setAttempt((n) => n + 1)
            }}
          />
        </div>
      )}

      {syncing && !loadError && (
        <ObservationLoader className="pointer-events-none absolute inset-0 z-10 bg-ink-0/45" />
      )}

      {appView === 'globe' &&
        (embed || !selectedCountry) &&
        ready &&
        choro.key === choroKey &&
        choro.effPeriod && (
          <GlobeOverview
            embed={embed}
            measure={measure}
            basis={basis}
            period={choro.effPeriod}
            records={choro.records}
            available={
              measure === 'stock'
                ? base.index.periods[`stocks_${basis}`]
                : base.index.periods.flows_country
            }
            readings={choro.readings}
            countries={base.countries}
            selected={selectedCountry}
            routes={arcState?.key === arcKey ? arcState.routes : []}
            routePeriod={arcState?.effPeriod ?? null}
            onSelect={(country) => {
              selectCountry(country?.iso3 ?? null)
              if (country) flyTo(country)
            }}
          />
        )}

      {/* honesty chips — nearest-shard + sync state (instrument language) */}
      <div
        className={`pointer-events-none absolute z-10 space-y-1 ${embed ? 'bottom-3 inset-x-3 text-center' : 'bottom-24 left-6 right-6'}`}
      >
        {measure === 'flow' && arcState?.key === arcKey && (
          <p className="readout inline-block bg-ink-0/85 px-2 py-1 text-[11px] text-paper">
            {t('map.bilateral')} · {period}
            {arcState.effPeriod &&
              arcState.effPeriod !== period &&
              ` → ${arcState.effPeriod}`}
            {' · '}
            {arcState.arcs.length
              ? t('map.estimatedChange')
              : t('map.noChange')}
            {!includeEstimates && ' · OBS'}
          </p>
        )}
        {nearestNote && (
          <p className="readout text-[10px] tracking-[0.12em] text-paper-dim/80">
            NEAREST OBS {nearestNote}
          </p>
        )}
      </div>

      {/* hover tooltip — mono readout, grade before beauty */}
      {hover && (
        <div
          className="pointer-events-none absolute z-20 border border-paper/15 bg-ink-0/90 px-2.5 py-1.5"
          style={{ left: hover.x + 14, top: hover.y + 10 }}
        >
          <p className="font-sans text-[12px] leading-tight text-paper">
            {hover.name}
          </p>
          {hover.lines.map((l) => (
            <p
              key={l}
              className="readout text-[10px] leading-snug tracking-[0.1em] text-paper-dim"
            >
              {l}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}
