import type { AccountProfile, ClosedTrade } from '../types'

export type TimePerformanceBucket = {
  key: string
  label: string
  tradeCount: number
  wins: number
  losses: number
  netPnl: number
  winRate: number | null
  averagePnl: number | null
}

export function tradeRiskReward(trade: Pick<ClosedTrade, 'openPrice' | 'sl' | 'tp' | 'initialRiskDistance'>): number | null {
  if (trade.tp == null) return null
  const risk = trade.initialRiskDistance ?? (trade.sl == null ? 0 : Math.abs(trade.openPrice - trade.sl))
  if (!Number.isFinite(risk) || risk <= 0) return null
  return Math.abs(trade.tp - trade.openPrice) / risk
}

export function tradeSession(time: number): string {
  const hour = new Date(time).getUTCHours()
  if (hour >= 0 && hour < 8) return 'Tokyo'
  if (hour >= 8 && hour < 13) return 'London'
  if (hour >= 13 && hour < 22) return 'New York'
  return 'Other'
}

export function buildTimePerformanceReport(history: ClosedTrade[], group: 'hour' | 'weekday'): TimePerformanceBucket[] {
  const labels = group === 'hour'
    ? Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00–${String(hour).padStart(2, '0')}:59 UTC`)
    : ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const buckets = labels.map((label, index) => ({
    key: String(index), label, tradeCount: 0, wins: 0, losses: 0, netPnl: 0,
    winRate: null as number | null, averagePnl: null as number | null,
  }))
  for (const trade of history) {
    if (!Number.isFinite(trade.pnl) || !Number.isFinite(trade.openTime)) continue
    const date = new Date(trade.openTime)
    const index = group === 'hour' ? date.getUTCHours() : date.getUTCDay()
    const bucket = buckets[index]
    bucket.tradeCount++
    bucket.netPnl += trade.pnl
    if (trade.pnl > 0) bucket.wins++
    else if (trade.pnl < 0) bucket.losses++
  }
  return buckets
    .filter((bucket) => bucket.tradeCount > 0)
    .map((bucket) => ({
      ...bucket,
      winRate: bucket.tradeCount ? bucket.wins / bucket.tradeCount * 100 : null,
      averagePnl: bucket.tradeCount ? bucket.netPnl / bucket.tradeCount : null,
    }))
    .sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }))
}

export type EquityPoint = {
  time: number
  equity: number
  peak: number
  drawdown: number
  drawdownPercent: number
}

export type AccountPerformanceMetrics = {
  trades: ClosedTrade[]
  tradeCount: number
  wins: number
  losses: number
  breakeven: number
  winRate: number | null
  netPnl: number
  startingEquity: number
  returnPercent: number | null
  grossProfit: number
  grossLoss: number
  profitFactor: number | null
  averageWin: number | null
  averageLoss: number | null
  expectancy: number | null
  bestTrade: ClosedTrade | null
  worstTrade: ClosedTrade | null
  maxDrawdown: number
  maxDrawdownPercent: number
  currentDrawdown: number
  currentDrawdownPercent: number
  equityCurve: EquityPoint[]
}

export function calculateAccountPerformance(
  account: Pick<AccountProfile, 'balance' | 'history'>,
  opts?: { since?: number },
): AccountPerformanceMetrics {
  const since = opts?.since
  const trades = account.history
    .filter((trade) => Number.isFinite(trade.pnl) && Number.isFinite(trade.closeTime))
    .filter((trade) => since == null || trade.closeTime >= since)
    .slice()
    .sort((a, b) => a.closeTime - b.closeTime || a.id - b.id)

  let wins = 0
  let losses = 0
  let breakeven = 0
  let grossProfit = 0
  let grossLoss = 0
  let netPnl = 0
  let winningPnl = 0
  let losingPnl = 0

  for (const trade of trades) {
    netPnl += trade.pnl
    if (trade.pnl > 0) {
      wins++
      grossProfit += trade.pnl
      winningPnl += trade.pnl
    } else if (trade.pnl < 0) {
      losses++
      grossLoss += Math.abs(trade.pnl)
      losingPnl += trade.pnl
    } else {
      breakeven++
    }
  }

  const startingEquity = account.balance - netPnl
  let equity = startingEquity
  let peak = startingEquity
  let maxDrawdown = 0
  let maxDrawdownPercent = 0
  let currentDrawdown = 0
  let currentDrawdownPercent = 0
  const firstTime = since ?? trades[0]?.openTime ?? trades[0]?.closeTime ?? 0
  const equityCurve: EquityPoint[] = [{
    time: firstTime,
    equity,
    peak,
    drawdown: 0,
    drawdownPercent: 0,
  }]

  for (const trade of trades) {
    equity += trade.pnl
    peak = Math.max(peak, equity)
    const drawdown = Math.max(0, peak - equity)
    const drawdownPercent = peak > 0 ? (drawdown / peak) * 100 : 0
    maxDrawdown = Math.max(maxDrawdown, drawdown)
    maxDrawdownPercent = Math.max(maxDrawdownPercent, drawdownPercent)
    currentDrawdown = drawdown
    currentDrawdownPercent = drawdownPercent
    equityCurve.push({ time: trade.closeTime, equity, peak, drawdown, drawdownPercent })
  }

  const tradeCount = trades.length
  const bestTrade = trades.reduce<ClosedTrade | null>((best, trade) => !best || trade.pnl > best.pnl ? trade : best, null)
  const worstTrade = trades.reduce<ClosedTrade | null>((worst, trade) => !worst || trade.pnl < worst.pnl ? trade : worst, null)

  return {
    trades,
    tradeCount,
    wins,
    losses,
    breakeven,
    winRate: tradeCount ? (wins / tradeCount) * 100 : null,
    netPnl,
    startingEquity,
    returnPercent: startingEquity !== 0 ? (netPnl / startingEquity) * 100 : null,
    grossProfit,
    grossLoss,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : null,
    averageWin: wins ? winningPnl / wins : null,
    averageLoss: losses ? losingPnl / losses : null,
    expectancy: tradeCount ? netPnl / tradeCount : null,
    bestTrade,
    worstTrade,
    maxDrawdown,
    maxDrawdownPercent,
    currentDrawdown,
    currentDrawdownPercent,
    equityCurve,
  }
}

export type PeriodBucket = {
  key: string
  label: string
  tradeCount: number
  wins: number
  losses: number
  netPnl: number
  returnPercent: number | null
  winRate: number | null
  profitFactor: number | null
  maxDrawdown: number
  maxDrawdownPercent: number
  bestPnl: number | null
  worstPnl: number | null
}

export function startOfMonthUTC(ms: number): number {
  const d = new Date(ms)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)
}

export function startOfWeekUTC(ms: number): number {
  const d = new Date(ms)
  const daysSinceMonday = (d.getUTCDay() + 6) % 7
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - daysSinceMonday)
}

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function periodKey(ms: number, period: 'month' | 'week'): string {
  const d = new Date(period === 'month' ? ms : startOfWeekUTC(ms))
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(d.getUTCDate()).padStart(2, '0')
  return period === 'month'
    ? `${d.getUTCFullYear()}-${mm}`
    : `${d.getUTCFullYear()}-${mm}-${dd}`
}

function periodLabel(ms: number, period: 'month' | 'week'): string {
  if (period === 'month') {
    return new Date(ms).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
  }
  const start = new Date(startOfWeekUTC(ms))
  const end = new Date(start.getTime() + 6 * 86_400_000)
  const startMon = MONTH_ABBR[start.getUTCMonth()]
  const endMon = MONTH_ABBR[end.getUTCMonth()]
  if (start.getUTCFullYear() !== end.getUTCFullYear()) {
    return `${startMon} ${start.getUTCDate()}, ${start.getUTCFullYear()} – ${endMon} ${end.getUTCDate()}, ${end.getUTCFullYear()}`
  }
  if (start.getUTCMonth() !== end.getUTCMonth()) {
    return `${startMon} ${start.getUTCDate()} – ${endMon} ${end.getUTCDate()}, ${end.getUTCFullYear()}`
  }
  return `${startMon} ${start.getUTCDate()}–${end.getUTCDate()}, ${start.getUTCFullYear()}`
}

export function buildPeriodReport(
  account: Pick<AccountProfile, 'balance' | 'history'>,
  period: 'month' | 'week',
): PeriodBucket[] {
  const trades = account.history
    .filter((trade) => Number.isFinite(trade.pnl) && Number.isFinite(trade.closeTime))
    .slice()
    .sort((a, b) => a.closeTime - b.closeTime || a.id - b.id)
  if (!trades.length) return []

  const totalNet = trades.reduce((sum, trade) => sum + trade.pnl, 0)
  let equity = account.balance - totalNet

  const out: PeriodBucket[] = []
  let current: PeriodBucket | null = null
  let currentKey = ''
  let bucketEntryEquity = 0
  let grossProfit = 0
  let grossLoss = 0
  let peak = 0
  let maxDrawdown = 0
  let maxDrawdownPercent = 0

  const finalize = () => {
    if (!current) return
    current.winRate = current.tradeCount ? (current.wins / current.tradeCount) * 100 : null
    current.returnPercent = bucketEntryEquity !== 0 ? (current.netPnl / bucketEntryEquity) * 100 : null
    current.profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : null
    current.maxDrawdown = maxDrawdown
    current.maxDrawdownPercent = maxDrawdownPercent
    out.push(current)
    current = null
  }

  for (const trade of trades) {
    const key = periodKey(trade.closeTime, period)
    if (key !== currentKey || !current) {
      finalize()
      currentKey = key
      current = {
        key,
        label: periodLabel(trade.closeTime, period),
        tradeCount: 0,
        wins: 0,
        losses: 0,
        netPnl: 0,
        returnPercent: null,
        winRate: null,
        profitFactor: null,
        maxDrawdown: 0,
        maxDrawdownPercent: 0,
        bestPnl: null,
        worstPnl: null,
      }
      bucketEntryEquity = equity
      peak = equity
      grossProfit = 0
      grossLoss = 0
      maxDrawdown = 0
      maxDrawdownPercent = 0
    }
    const bucket = current
    equity += trade.pnl
    peak = Math.max(peak, equity)
    const drawdown = Math.max(0, peak - equity)
    maxDrawdown = Math.max(maxDrawdown, drawdown)
    if (peak > 0) maxDrawdownPercent = Math.max(maxDrawdownPercent, (drawdown / peak) * 100)
    bucket.tradeCount += 1
    bucket.netPnl += trade.pnl
    if (trade.pnl > 0) {
      bucket.wins += 1
      grossProfit += trade.pnl
    } else if (trade.pnl < 0) {
      bucket.losses += 1
      grossLoss += Math.abs(trade.pnl)
    }
    bucket.bestPnl = bucket.bestPnl == null ? trade.pnl : Math.max(bucket.bestPnl, trade.pnl)
    bucket.worstPnl = bucket.worstPnl == null ? trade.pnl : Math.min(bucket.worstPnl, trade.pnl)
  }
  finalize()

  out.reverse()
  return out
}
