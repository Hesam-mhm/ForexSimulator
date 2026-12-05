import type { AccountProfile, ClosedTrade, PendingOrder, Position } from '../types'
import { formatPrice } from '../symbols'
import {
  buildPeriodReport,
  buildTimePerformanceReport,
  calculateAccountPerformance,
  tradeRiskReward,
  tradeSession,
} from './accountPerformance'

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function money(value: number, signed = false): string {
  const sign = signed ? (value > 0 ? '+' : value < 0 ? '−' : '') : value < 0 ? '−' : ''
  return `${sign}$${Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function dateTime(ms: number): string {
  if (!Number.isFinite(ms)) return '—'
  return new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
}

function duration(start: number, end: number): string {
  const minutes = Math.max(0, Math.floor((end - start) / 60_000))
  if (minutes >= 1440) return `${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
  return `${minutes}m`
}

function profitFactor(value: number | null): string {
  if (value == null) return '—'
  return Number.isFinite(value) ? value.toFixed(2) : '∞'
}

function table(headers: string[], rows: string[][], emptyMessage: string): string {
  if (!rows.length) return `<p class="empty">${escapeHtml(emptyMessage)}</p>`
  return `<div class="table-wrap"><table><thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`
}

function emaPair(position: Position | ClosedTrade): string {
  const metrics = position.entryEmaMetrics
  return metrics ? `EMA ${metrics.firstEmaPeriod} / EMA ${metrics.secondEmaPeriod}` : '—'
}

function crossAge(position: Position | ClosedTrade): string {
  const metrics = position.entryEmaMetrics
  if (!metrics) return '—'
  return metrics.lastCrossBars == null
    ? `No cross in loaded history (${metrics.timeframe})`
    : `${metrics.lastCrossBars} ${metrics.timeframe} bars before entry`
}

function emaGap(position: Position | ClosedTrade): string {
  const metrics = position.entryEmaMetrics
  if (!metrics) return '—'
  const priceGap = `$${formatPrice(metrics.distancePrice, position.symbol)}`
  const atrGap = metrics.distanceAtr == null ? '— ATR' : `${metrics.distanceAtr.toFixed(2)} ATR(14)`
  return `${priceGap} / ${atrGap} · ${metrics.timeframe}`
}

function reasonLabel(trade: ClosedTrade): string {
  return ({ manual: 'Manual', sl: 'Stop loss', tp: 'Take profit', stopout: 'Stop out' })[trade.reason]
}

export function buildAccountReportHtml(account: AccountProfile, generatedAt = Date.now()): string {
  const metrics = calculateAccountPerformance(account)
  const monthly = buildPeriodReport(account, 'month')
  const weekly = buildPeriodReport(account, 'week')
  const hourly = buildTimePerformanceReport(account.history, 'hour')
  const weekdays = buildTimePerformanceReport(account.history, 'weekday')
  const sessions = new Map<string, { count: number; wins: number; net: number }>()
  for (const trade of account.history) {
    const label = tradeSession(trade.openTime)
    const bucket = sessions.get(label) ?? { count: 0, wins: 0, net: 0 }
    bucket.count += 1
    bucket.net += trade.pnl
    if (trade.pnl > 0) bucket.wins += 1
    sessions.set(label, bucket)
  }

  const reportMetrics: [string, string][] = [
    ['Starting balance', money(account.initialBalance)],
    ['Current balance', money(account.balance)],
    ['Realized net P/L', money(metrics.netPnl, true)],
    ['Return', metrics.returnPercent == null ? '—' : `${metrics.returnPercent >= 0 ? '+' : ''}${metrics.returnPercent.toFixed(2)}%`],
    ['Closed trade rows', String(metrics.tradeCount)],
    ['Win rate', metrics.winRate == null ? '—' : `${metrics.winRate.toFixed(1)}%`],
    ['Wins / losses / flat', `${metrics.wins} / ${metrics.losses} / ${metrics.breakeven}`],
    ['Profit factor', profitFactor(metrics.profitFactor)],
    ['Expectancy per close', metrics.expectancy == null ? '—' : money(metrics.expectancy, true)],
    ['Average win', metrics.averageWin == null ? '—' : money(metrics.averageWin)],
    ['Average loss', metrics.averageLoss == null ? '—' : money(metrics.averageLoss, true)],
    ['Max drawdown', `${money(metrics.maxDrawdown)} · ${metrics.maxDrawdownPercent.toFixed(2)}%`],
    ['Open positions', String(account.positions.length)],
    ['Pending orders', String(account.pendingOrders.length)],
    ['Leverage', `1:${account.leverage}`],
  ]

  const closedTrades = metrics.trades.map((trade) => [
    `#${trade.positionId ?? trade.id}`,
    dateTime(trade.openTime),
    dateTime(trade.closeTime),
    trade.symbol,
    trade.side.toUpperCase(),
    trade.lot.toFixed(2),
    `${formatPrice(trade.openPrice, trade.symbol)} → ${formatPrice(trade.closePrice, trade.symbol)}`,
    duration(trade.openTime, trade.closeTime),
    tradeRiskReward(trade)?.toFixed(2) ?? '—',
    tradeSession(trade.openTime),
    emaPair(trade),
    crossAge(trade),
    emaGap(trade),
    reasonLabel(trade),
    money(trade.pnl, true),
  ])
  const openPositions = account.positions.map((position) => [
    `#${position.id}`,
    dateTime(position.openTime),
    position.symbol,
    position.side.toUpperCase(),
    position.lot.toFixed(2),
    formatPrice(position.openPrice, position.symbol),
    position.sl == null ? '—' : formatPrice(position.sl, position.symbol),
    position.tp == null ? '—' : formatPrice(position.tp, position.symbol),
    tradeRiskReward(position)?.toFixed(2) ?? '—',
    tradeSession(position.openTime),
    emaPair(position),
    crossAge(position),
    emaGap(position),
  ])
  const pendingOrders = account.pendingOrders.map((order: PendingOrder) => [
    `#${order.id}`,
    dateTime(order.createdTime),
    order.symbol,
    `${order.side.toUpperCase()} ${order.kind.toUpperCase()}`,
    order.lot.toFixed(2),
    formatPrice(order.triggerPrice, order.symbol),
    order.sl == null ? '—' : formatPrice(order.sl, order.symbol),
    order.tp == null ? '—' : formatPrice(order.tp, order.symbol),
  ])
  const periodRows = (rows: ReturnType<typeof buildPeriodReport>) => rows.map((row) => [
    row.label,
    String(row.tradeCount),
    money(row.netPnl, true),
    row.returnPercent == null ? '—' : `${row.returnPercent >= 0 ? '+' : ''}${row.returnPercent.toFixed(2)}%`,
    row.winRate == null ? '—' : `${row.winRate.toFixed(1)}%`,
    profitFactor(row.profitFactor),
    row.maxDrawdown > 0 ? `${money(row.maxDrawdown)} · ${row.maxDrawdownPercent.toFixed(2)}%` : '—',
    row.bestPnl == null ? '—' : money(row.bestPnl, true),
    row.worstPnl == null ? '—' : money(row.worstPnl, true),
  ])
  const timeRows = (rows: ReturnType<typeof buildTimePerformanceReport>) => rows.map((row) => [
    row.label,
    String(row.tradeCount),
    money(row.netPnl, true),
    row.winRate == null ? '—' : `${row.winRate.toFixed(1)}%`,
    row.averagePnl == null ? '—' : money(row.averagePnl, true),
  ])
  const sessionRows = [...sessions.entries()].map(([label, row]) => [
    label,
    String(row.count),
    money(row.net, true),
    `${(row.wins / row.count * 100).toFixed(1)}%`,
    `${row.wins} / ${row.count - row.wins}`,
  ])
  const equityRows = metrics.equityCurve.map((point) => [
    dateTime(point.time),
    money(point.equity),
    money(point.peak),
    `${money(point.drawdown)} · ${point.drawdownPercent.toFixed(2)}%`,
  ])
  const rawAccount = escapeHtml(JSON.stringify(account, null, 2))
  const safeTitle = escapeHtml(account.name)
  const generatedLabel = dateTime(generatedAt)


  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Backtest report — ${safeTitle}</title>
<style>
:root{font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#172033;background:#f3f6fa;font-size:12px;font-variant-numeric:tabular-nums}
*{box-sizing:border-box}body{margin:0;padding:28px}main{max-width:1440px;margin:0 auto}.top{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;padding:22px 24px;background:#172033;color:#fff;border-radius:12px}.top h1{margin:0 0 5px;font-size:25px}.top p{margin:0;color:#cbd5e1}.generated{text-align:right;color:#cbd5e1;font-size:11px}.section{margin-top:18px;padding:18px;background:#fff;border:1px solid #dce3ed;border-radius:10px;break-inside:avoid}.section h2{margin:0 0 12px;font-size:16px}.metrics{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}.metric{padding:10px;border:1px solid #e4e9f0;border-radius:7px}.metric span{display:block;color:#64748b;font-size:10px}.metric b{display:block;margin-top:5px;font-size:14px}.table-wrap{overflow:auto}table{width:100%;border-collapse:collapse;font-size:10px}th,td{padding:7px 8px;text-align:left;vertical-align:top;border-bottom:1px solid #e5eaf1;white-space:nowrap}th{position:sticky;top:0;background:#f1f5f9;color:#475569;font-size:9px;text-transform:uppercase;letter-spacing:.03em}tbody tr:nth-child(even){background:#fafbfd}.positive{color:#087f5b}.negative{color:#c2413b}.empty{margin:0;color:#64748b}details{margin-top:18px;padding:14px;background:#fff;border:1px solid #dce3ed;border-radius:8px}summary{cursor:pointer;font-weight:700}pre{max-height:600px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-size:10px}.foot{margin:18px 2px;color:#64748b;font-size:10px}
@media(max-width:800px){body{padding:12px}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.top{flex-direction:column}.generated{text-align:left}}
@media print{@page{size:landscape;margin:10mm}body{padding:0;background:#fff;font-size:9px}main{max-width:none}.top,.section,details{border-radius:0;box-shadow:none}.top{padding:12px 16px}.top h1{font-size:19px}.section{margin-top:10px;padding:10px;break-inside:auto}.section h2{font-size:13px}.metrics{grid-template-columns:repeat(5,minmax(0,1fr));gap:5px}.metric{padding:6px}.metric b{font-size:11px}table{font-size:8px}th,td{padding:4px 5px}.table-wrap{overflow:visible}thead{display:table-header-group}tr{break-inside:avoid}details{break-before:page}details:not([open])>*:not(summary){display:block!important}pre{max-height:none}}
</style>
</head>
<body><main>
<header class="top"><div><h1>Backtest performance report</h1><p>${safeTitle} · all available history · timestamps in UTC</p></div><div class="generated">Generated ${escapeHtml(generatedLabel)}<br>Account ID: ${escapeHtml(account.id)}</div></header>
<section class="section"><h2>Performance overview</h2><div class="metrics">${reportMetrics.map(([label, value]) => `<div class="metric"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`).join('')}</div></section>
<section class="section"><h2>Closed trades (${metrics.tradeCount})</h2>${table(['Position', 'Opened UTC', 'Closed UTC', 'Symbol', 'Side', 'Lot', 'Entry → exit', 'Duration', 'R:R', 'Session', 'Entry EMAs', 'Last cross at entry', 'EMA gap at entry', 'Reason', 'Net P/L'], closedTrades, 'No closed trades in this account yet.')}</section>
<section class="section"><h2>Open positions (${account.positions.length})</h2>${table(['Position', 'Opened UTC', 'Symbol', 'Side', 'Lot', 'Entry', 'Stop loss', 'Take profit', 'R:R', 'Session', 'Entry EMAs', 'Last cross at entry', 'EMA gap at entry'], openPositions, 'No open positions.')}</section>
<section class="section"><h2>Pending orders (${account.pendingOrders.length})</h2>${table(['Order', 'Placed UTC', 'Symbol', 'Side / type', 'Lot', 'Trigger', 'Stop loss', 'Take profit'], pendingOrders, 'No pending orders.')}</section>
<section class="section"><h2>Performance by session</h2>${table(['Session', 'Trades', 'Net P/L', 'Win rate', 'Wins / losses'], sessionRows, 'No session data yet.')}</section>
<section class="section"><h2>Performance by UTC hour</h2>${table(['Hour', 'Trades', 'Net P/L', 'Win rate', 'Average P/L'], timeRows(hourly), 'No hourly data yet.')}</section>
<section class="section"><h2>Performance by weekday</h2>${table(['Weekday', 'Trades', 'Net P/L', 'Win rate', 'Average P/L'], timeRows(weekdays), 'No weekday data yet.')}</section>
<section class="section"><h2>Monthly performance</h2>${table(['Month', 'Trades', 'Net P/L', 'Return', 'Win rate', 'Profit factor', 'Max drawdown', 'Best trade', 'Worst trade'], periodRows(monthly), 'No monthly data yet.')}</section>
<section class="section"><h2>Weekly performance</h2>${table(['Week', 'Trades', 'Net P/L', 'Return', 'Win rate', 'Profit factor', 'Max drawdown', 'Best trade', 'Worst trade'], periodRows(weekly), 'No weekly data yet.')}</section>
<section class="section"><h2>Realized equity curve (${metrics.equityCurve.length} points)</h2>${table(['Time UTC', 'Equity', 'Peak', 'Drawdown'], equityRows, 'No equity data yet.')}</section>
<details><summary>Complete account JSON (archive)</summary><pre>${rawAccount}</pre></details>
<p class="foot">This report was generated locally from the selected account's saved backtest data. Use your browser's Print command to print or save this report as PDF.</p>
</main></body></html>`
}

export function downloadAccountReport(account: AccountProfile): void {
  const html = buildAccountReportHtml(account)
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  const date = new Date().toISOString().slice(0, 10)
  const safeName = account.name.trim().replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'account'
  anchor.href = url
  anchor.download = `${safeName}-backtest-report-${date}.html`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
