import { ChartBoundary } from './components/ChartBoundary'
import { StationPlate } from './components/StationPlate'
import { InstrumentCluster } from './components/InstrumentCluster'
import { BarographTimeline } from './components/BarographTimeline'
import { ObservationReport } from './components/ObservationReport'
import { LineageDossier } from './components/LineageDossier'
import { CommandPalette } from './components/CommandPalette'
import { TutorialOverlay } from './components/TutorialOverlay'
import { SynopticView } from './features/synoptic/SynopticView'
import { lazy, Suspense, useState } from 'react'
import { useViewStore } from './store/viewStore'
import { ObservationLoader } from './components/ObservationLoader'
import { dataVintageDate } from './lib/periods'
import { NowcastStrip } from './components/NowcastStrip'
import { entryOptions } from './lib/urlState'

const loadGlobe = () => import('./features/map/MapCanvas')
const MapCanvas = lazy(async () => ({ default: (await loadGlobe()).MapCanvas }))

// Start the engine alongside the index for direct globe visits.
const entry = new URLSearchParams(window.location.search)
if (
  entry.get('embed') === '1' ||
  !['station', 'synoptic'].includes(entry.get('view') ?? '')
) {
  void loadGlobe().catch(() => {})
}

const StationView = lazy(async () => ({
  default: (await import('./features/station/StationView')).StationView,
}))

function App() {
  const view = useViewStore((s) => s.appView)
  // Keep camera and reveal state across visits without loading WebGL on other deep links.
  const [visited, setVisited] = useState(view === 'globe')
  if (!visited && view === 'globe') setVisited(true)
  const { embed, autoplay, skipTutorial } = entryOptions(window.location.search)
  const globe = visited && (
    <ChartBoundary>
      <Suspense fallback={<ObservationLoader className="absolute inset-0" />}>
        <MapCanvas embed={embed} autoplay={autoplay} />
      </Suspense>
    </ChartBoundary>
  )
  if (embed)
    return (
      <div className="atlas-grain relative h-full overflow-hidden">{globe}</div>
    )

  return (
    <div className="atlas-grain relative h-full overflow-hidden">
      {globe}
      <SynopticView />
      {view === 'station' && (
        <ChartBoundary>
          <Suspense
            fallback={
              <ObservationLoader className="absolute inset-0 z-[7] bg-ink-1" />
            }
          >
            <StationView />
          </Suspense>
        </ChartBoundary>
      )}
      <NowcastStrip />
      {/* "현재 추정 기준" = 데이터 스냅샷 빈티지(index.generated_at). 월클럭
          금지 — 정적 스냅샷에 오늘 날짜를 붙이면 허위 신선도 주장(감사 F1). */}
      <StationPlate estimatedAsOf={dataVintageDate()} />
      <InstrumentCluster />
      <BarographTimeline />
      <ObservationReport />
      <LineageDossier />
      <TutorialOverlay skipAuto={skipTutorial} />
      <CommandPalette />
    </div>
  )
}

export default App
