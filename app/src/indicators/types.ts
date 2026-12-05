export type IndicatorId = 'sessions' | 'grid'
export type IndicatorKind = 'overlay'

export type IndicatorDef = {
  id: IndicatorId
  label: string
  kind: IndicatorKind
  color: string
  hasPeriod: boolean
  defaultPeriod?: number
}

export const INDICATOR_DEFS: IndicatorDef[] = [
  { id: 'sessions', label: 'Sessions & Key Levels', kind: 'overlay', color: '#b8860b', hasPeriod: false },
  { id: 'grid', label: 'Grid ($ interval)', kind: 'overlay', color: '#94a3b8', hasPeriod: true, defaultPeriod: 10 },
]

export type IndicatorState = Record<IndicatorId, { enabled: boolean; period: number }>

export type EmaLineConfig = {
  id: string
  period: number
  color: string
  enabled: boolean
}

export type EmaSettings = {
  lines: EmaLineConfig[]
  compareFirstId: string
  compareSecondId: string
  distanceUnit: 'price' | 'atr'
  showBarsSinceCross: boolean
  showElapsedSinceCross: boolean
}

export const DEFAULT_EMA_SETTINGS: EmaSettings = {
  lines: [
    { id: 'ema-20', period: 20, color: '#42a5f5', enabled: true },
    { id: 'ema-60', period: 60, color: '#ff7043', enabled: true },
  ],
  compareFirstId: 'ema-20',
  compareSecondId: 'ema-60',
  distanceUnit: 'price',
  showBarsSinceCross: true,
  showElapsedSinceCross: true,
}

export function defaultIndicatorState(): IndicatorState {
  return {
    sessions: { enabled: true, period: 14 },
    grid: { enabled: false, period: 10 },
  }
}
