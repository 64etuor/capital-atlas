import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { formatUsd, formatUsdNet } from '../../lib/format'
import type {
  Basis,
  CountryMaster,
  MeasureType,
  PeriodKey,
} from '../../types/data'
import type { CountryReading } from './aggregate'
import { countryOverview } from './overview'
import { MarketDesk } from './MarketDesk'
import type { MarketRow } from './market'
import './overview.css'

interface Props {
  available: PeriodKey[]
  records: MarketRow[]
  embed: boolean
  measure: MeasureType
  basis: Basis
  period: PeriodKey
  readings: Map<string, CountryReading>
  countries: Map<string, CountryMaster>
  routes: [string, number][]
  routePeriod: PeriodKey | null
  selected: string | null
  onSelect: (country: CountryMaster | null) => void
}

export function GlobeOverview({
  records,
  available,
  embed,
  measure,
  basis,
  period,
  readings,
  countries,
  routes,
  routePeriod,
  selected,
  onSelect,
}: Props) {
  const { t, i18n } = useTranslation()
  const names = useMemo(
    () => new Intl.DisplayNames([i18n.language], { type: 'region' }),
    [i18n.language],
  )
  const { total, leaders, inflow, outflow } = useMemo(
    () => countryOverview(readings),
    [readings],
  )
  const focus = selected ? readings.get(selected) : null
  const countryName = (code: string) => {
    const c = countries.get(code)
    return c && /^[A-Z]{2}$/.test(c.iso2) ? names.of(c.iso2) : (c?.name ?? code)
  }
  const flow = measure === 'flow'
  if (!embed)
    return (
      <MarketDesk
        measure={measure}
        basis={basis}
        period={period}
        available={available}
        records={records}
        leaders={leaders}
        count={readings.size}
        name={countryName}
        choose={(iso) => onSelect(countries.get(iso) ?? null)}
        routes={routes}
        routePeriod={routePeriod}
      />
    )
  return (
    <section className="globe-stats embedded">
      <h1 className="font-display">
        Capital <i>Atlas</i>
      </h1>
      <div className="globe-total">
        <p className="stat-label">
          {t('overview.' + (measure === 'stock' ? basis : measure))}
        </p>
        <strong className="readout">
          {readings.size ? formatUsd(total) : '—'}
        </strong>
        <p className="readout">
          {period} · {t('overview.coverage', { n: readings.size })}
        </p>
      </div>
      {selected && (
        <button className="focus-country" onClick={() => onSelect(null)}>
          {countryName(selected)} · {focus ? formatUsd(focus.value, 1) : '—'}{' '}
          <span>×</span>
        </button>
      )}
      {leaders.length > 0 && (
        <div className="country-rank">
          <p className="stat-label">{t('overview.leaders')}</p>
          {leaders.map(({ iso3, value }) => {
            const country = countries.get(iso3)
            return (
              <button
                key={iso3}
                disabled={!country}
                aria-pressed={selected === iso3}
                onClick={() =>
                  onSelect(selected === iso3 ? null : (country ?? null))
                }
              >
                <span className="country-name">{countryName(iso3)}</span>
                <span className="readout">{formatUsd(value, 1)}</span>
                <span className="rank-track">
                  <span
                    style={{
                      width: (value / (leaders[0].value || 1)) * 100 + '%',
                    }}
                  />
                </span>
              </button>
            )
          })}
        </div>
      )}
      {routes.length > 0 && (
        <div className="route-rank">
          <p className="stat-label">
            {t(flow ? 'overview.changes' : 'overview.positions')}
          </p>
          <p className="readout">
            {routePeriod} · {t('overview.direction')}
          </p>
          {routes.map(([pair, amount]) => (
            <p key={pair} className="route-row readout">
              <span>{pair}</span>
              <span className={amount < 0 ? 'text-flow-out' : 'text-flow-in'}>
                {flow ? formatUsdNet(amount, 1) : formatUsd(amount, 1)}
              </span>
            </p>
          ))}
        </div>
      )}
      <div className="map-key">
        {flow && (
          <div className="net-leaders">
            {[inflow, outflow].map(
              (row, i) =>
                row && (
                  <div key={row.iso3}>
                    <p className="stat-label">
                      {t(i ? 'overview.outflow' : 'overview.inflow')} · {period}
                    </p>
                    <p className="flex justify-between">
                      <span className="country-name">
                        {countryName(row.iso3)}
                      </span>
                      <span
                        className={
                          i ? 'readout text-flow-out' : 'readout text-flow-in'
                        }
                      >
                        {formatUsdNet(row.net ?? 0)}
                      </span>
                    </p>
                  </div>
                ),
            )}
          </div>
        )}
        <p className="stat-label">{t('overview.scale')}</p>
        <div className="scale-strip" />
        <div className="flex justify-between">
          <span>{t('overview.low')}</span>
          <span>{t('overview.high')}</span>
        </div>
      </div>
    </section>
  )
}
