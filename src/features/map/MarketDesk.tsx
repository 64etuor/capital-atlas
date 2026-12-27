import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getFlowsCountry, getStocks } from '../../lib/dataClient'
import { indexFromPeriod, periodFromIndex } from '../../lib/periods'
import { formatUsd, formatUsdNet } from '../../lib/format'
import { useViewStore } from '../../store/viewStore'
import type {
  Basis,
  MeasureType,
  PeriodKey,
} from '../../types/data'
import type { CountryReading } from './aggregate'
import {
  changeLabel,
  marketBreakdown,
  matchedChange,
  type MarketRow,
} from './market'
import './market.css'

const palette = [
  'var(--flow-out)',
  'var(--pressure-3)',
  'var(--pressure-4)',
  'var(--flow-in)',
  'var(--pressure-2)',
  'var(--atlas-paper-dim)',
]
const share = (n: number, total: number) =>
  total ? ((100 * n) / total).toFixed(1) + '%' : '—'

interface Props {
  basis: Basis
  measure: MeasureType
  period: PeriodKey
  available: PeriodKey[]
  records: MarketRow[]
  count: number
  leaders: CountryReading[]
  name: (iso: string) => string | undefined
  choose: (iso: string) => void
  routes: [string, number][]
  routePeriod: PeriodKey | null
}

export function MarketDesk({
  basis,
  measure,
  period,
  available,
  records,
  leaders,
  count,
  name,
  choose,
  routes,
  routePeriod,
}: Props) {
  const { t } = useTranslation()
  const estimates = useViewStore((s) => s.includeEstimates)
  const toggle = useViewStore((s) => s.toggleEstimates)
  const [lag, setLag] = useState(1)
  const [expanded, setExpanded] = useState(false)
  const [prior, setPrior] = useState<{
    key: string
    rows: MarketRow[] | null
  }>()
  const annual = measure === 'stock' && basis === 'location'
  const offset = annual ? 4 : lag
  const idx = indexFromPeriod(period) - offset
  const prev = idx >= 0 ? periodFromIndex(idx) : null
  const key = [basis, measure, prev].join('|')
  const hasPrev = prev !== null && available.includes(prev)
  useEffect(() => {
    if (!hasPrev || !prev) return
    let active = true
    const request =
      measure === 'stock' ? getStocks(basis, prev) : getFlowsCountry(prev)
    request
      .then((file) => {
        if (active) setPrior({ key, rows: file.records })
      })
      .catch(() => {
        if (active) setPrior({ key, rows: null })
      })
    return () => {
      active = false
    }
  }, [hasPrev, prev, key, basis, measure])
  const { total, observed, carried, assets, cells, sources } = useMemo(
    () => marketBreakdown(records, measure, estimates),
    [records, measure, estimates],
  )
  const compare = useMemo(
    () =>
      hasPrev && prior?.key === key && prior.rows
        ? matchedChange(
            cells,
            marketBreakdown(prior.rows, measure, estimates).cells,
          )
        : null,
    [cells, hasPrev, key, prior, estimates, measure],
  )
  const pct = compare?.percent
  const flow = measure === 'flow'
  const metric = t('overview.' + (measure === 'stock' ? basis : measure))
  return (
    <section
      className={'market-desk' + (expanded ? ' is-open' : '')}
      aria-label={metric}
    >
      <button
        className="market-compact"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {metric} · {cells.size ? formatUsd(total) : '—'} {expanded ? '−' : '+'}
        {!expanded && (
          <span className="compact-summary">
            {period} · {offset === 1 ? 'QoQ' : 'YoY'} {changeLabel(pct)} ·{' '}
            {t('desk.estimated')} {share(total - observed, total)}
          </span>
        )}
      </button>
      <div className="market-left">
        <header className="market-header">
          <span>{metric}</span>
          <b>{period}</b>
        </header>
        <div className="market-value readout">
          {cells.size ? formatUsd(total) : '—'}
        </div>
        <div className="market-comparison readout">
          <strong className={(pct ?? 0) < 0 ? 'text-flow-out' : 'text-flow-in'}>
            {changeLabel(pct)}
          </strong>
          <span>{compare?.count ? formatUsdNet(compare.delta, 2) : '—'}</span>
          <div>
            {[1, 4].map((n) => (
              <button
                key={n}
                disabled={annual && n === 1}
                aria-pressed={offset === n}
                onClick={() => setLag(n)}
              >
                {n === 1 ? 'QoQ' : 'YoY'}
              </button>
            ))}
          </div>
        </div>
        <p className="market-meta">
          {hasPrev && prior?.key !== key
            ? '…'
            : compare?.count
              ? t('desk.matched', {
                  period: prev,
                  n: compare.count,
                  all: cells.size,
                })
              : t('desk.noMatch')}
        </p>
        <div className="market-block">
          <header className="market-header">
            <span>{t('overview.coverage', { n: count })}</span>
            <b>{t('desk.weight')}</b>
          </header>
          {leaders.map(({ iso3, value }) => (
            <button
              key={iso3}
              onClick={() => choose(iso3)}
              className="market-row"
            >
              <span>
                <small>{iso3}</small>
                {name(iso3)}
              </span>
              <span>{formatUsd(value, 1)}</span>
              <span>{share(value, total)}</span>
            </button>
          ))}
          {!leaders.length && (
            <p className="market-meta">{t('common.noObservation')}</p>
          )}
        </div>
        <div className="market-quality market-block">
          <header className="market-header">
            <span>{t('desk.coverage')}</span>
            <button onClick={toggle}>
              {estimates ? t('desk.obsOnly') : t('desk.showAll')} ↗
            </button>
          </header>
          <div className="market-stack" style={{ opacity: total ? 1 : 0 }}>
            <span
              style={{
                width: total ? share(observed, total) : 0,
                background: 'var(--flow-out)',
              }}
            />
          </div>
          <p className="market-spread">
            {t('desk.observed')} <b>{share(observed, total)}</b>
            <span>{t('desk.estimated')}</span>
            <b>{share(total - observed, total)}</b>
          </p>
          {carried > 0 && (
            <p className="market-meta">
              {t('desk.carried', { share: share(carried, total) })}
            </p>
          )}
          <p className="market-meta">
            {sources
              .map((s) => s.replaceAll('_', ' ').toUpperCase())
              .join(' · ')}
          </p>
        </div>
      </div>
      <div className="market-right">
        <header className="market-header">
          <span>{t('desk.mix')}</span>
          <b>USD · %</b>
        </header>
        <div className="market-stack">
          {assets.map(([asset, value], i) => (
            <span
              key={asset}
              style={{
                width: total ? share(value, total) : 0,
                background: palette[i % palette.length],
              }}
            />
          ))}
        </div>
        {assets.map(([asset, value], i) => (
          <div key={asset} className="market-row">
            <span title={t('deskAssets.' + asset)}>
              <i style={{ background: palette[i % palette.length] }} />
              {t('deskAssets.' + asset)}
            </span>
            <span>{formatUsd(value, 1)}</span>
            <span>{share(value, total)}</span>
          </div>
        ))}
        {routes.length > 0 && (
          <div className="market-block">
            <header className="market-header">
              <span>{t(flow ? 'overview.changes' : 'overview.positions')}</span>
              <b>{routePeriod}</b>
            </header>
            <p className="market-meta">{t('overview.direction')} · USD</p>
            {routes.map(([pair, value]) => (
              <div key={pair} className="market-spread readout">
                <span>{pair}</span>
                <b>{flow ? formatUsdNet(value) : formatUsd(value)}</b>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="market-legend">
        <span>{t('overview.low')}</span>
        <div className="scale-strip" />
        <span>{t('overview.high')}</span>
        <span>{t('overview.scale')}</span>
      </div>
    </section>
  )
}
