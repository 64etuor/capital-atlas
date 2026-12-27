import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { getIndex } from './lib/dataClient'
import { initDataVintage, initPeriods, periodCount } from './lib/periods'
import { useViewStore } from './store/viewStore'
import { applyLocale, detectLocale } from './i18n'
import { applyUrlState, startUrlSync } from './lib/urlState'
import { FeedError } from './components/FeedError'
import { ObservationLoader } from './components/ObservationLoader'

// 로케일: URL ?lang > localStorage > en (G2) — 첫 렌더 전에 적용
applyLocale(detectLocale())

const root = createRoot(document.getElementById('root')!)

// A missing index must never silently clamp a deep link to an older quarter.
async function boot() {
  root.render(<ObservationLoader className="atlas-grain h-full" />)
  try {
    const idx = await getIndex()
    initPeriods(idx.latest_quarter)
    initDataVintage(idx.generated_at)
  } catch {
    root.render(
      <div className="grid h-full place-items-center">
        <FeedError retry={boot} />
      </div>,
    )
    return
  }
  useViewStore.setState({ periodIndex: periodCount() - 1 })
  applyUrlState(useViewStore)
  startUrlSync(useViewStore)
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void boot()
