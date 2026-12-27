import type {
  BilateralRecord,
  FlowRecord,
  FxCountry,
  PeriodKey,
} from '../types/data.ts'

// Each period repeats the same lineage thousands of times. Store it once,
// retaining signed values, optional bounds and row order for tied rankings.
type RouteMeta = Omit<
  BilateralRecord,
  | 'owner_country'
  | 'issuer_country'
  | 'asset'
  | 'value_usd'
  | 'confidence_grade'
  | 'lower_bound'
  | 'upper_bound'
>

export interface PackedRoutes {
  meta: RouteMeta[]
  rows: [
    string,
    string,
    BilateralRecord['asset'],
    number,
    BilateralRecord['confidence_grade'],
    number,
    (number | null)?,
    number?,
  ][]
}

export function packRoutes(records: BilateralRecord[]): PackedRoutes {
  const ids = new Map<string, number>()
  const meta: RouteMeta[] = []
  const rows: PackedRoutes['rows'] = []
  for (const {
    owner_country,
    issuer_country,
    asset,
    value_usd,
    confidence_grade,
    lower_bound,
    upper_bound,
    ...lineage
  } of records) {
    const key = JSON.stringify(lineage)
    let id = ids.get(key)
    if (id === undefined) {
      id = meta.length
      ids.set(key, id)
      meta.push(lineage)
    }
    const row: PackedRoutes['rows'][number] = [
      owner_country,
      issuer_country,
      asset,
      value_usd,
      confidence_grade,
      id,
    ]
    if (lower_bound !== undefined) row[6] = lower_bound
    if (upper_bound !== undefined) row[7] = upper_bound
    rows.push(row)
  }
  return { meta, rows }
}

export function unpackRoutes(
  { meta, rows }: PackedRoutes,
  measure: BilateralRecord['measure'],
  period: PeriodKey,
): BilateralRecord[] {
  if (
    !rows.length ||
    meta.some((m) => m.period !== period || m.measure !== measure)
  )
    throw new Error('Unexpected route snapshot')
  return rows.map(
    ([
      owner_country,
      issuer_country,
      asset,
      value_usd,
      confidence_grade,
      id,
      lower,
      upper,
    ]) => {
      if (!meta[id]) throw new Error('Missing route lineage')
      const record: BilateralRecord = {
        ...meta[id],
        owner_country,
        issuer_country,
        asset,
        value_usd,
        confidence_grade,
      }
      if (lower != null) record.lower_bound = lower
      if (upper != null) record.upper_bound = upper
      return record
    },
  )
}

export type ReportFlow = Pick<
  FlowRecord,
  'entry' | 'value_usd' | 'confidence_grade'
>
export interface CountryData {
  fx?: FxCountry
  flows: Partial<Record<PeriodKey, ReportFlow[]>>
}
