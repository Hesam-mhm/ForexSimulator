import { useState } from 'react'
import type { ClosedTrade, PendingOrder, Position } from '../types'
import { positionPnl, type PriceQuote } from '../hooks/useTradingAccount'
import { formatPrice, type SymbolId } from '../symbols'
import { formatUtcShort } from '../utils/time'
import { tradeRiskReward, tradeSession } from '../utils/accountPerformance'

type Props = {
  positions: Position[]
  pendingOrders: PendingOrder[]
  history: ClosedTrade[]
  priceBySymbol: Partial<Record<SymbolId, PriceQuote>>
  onClose: (id: number) => void
  onHalfClose: (id: number) => void
  onRiskFree: (id: number) => void
  simTime: number
  onCancelPending: (id: number) => void
  onDeleteHistory: (id: number) => void
}

type Tab = 'positions' | 'pending' | 'history'

const fmtTime = formatUtcShort

const REASON_LABEL: Record<ClosedTrade['reason'], string> = {
  manual: 'Manual Close',
  sl: 'SL',
  tp: 'TP',
  stopout: 'Stop out',
}

function tradeDateTime(ms: number) {
  const d = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

function tradeDuration(openTime: number, closeTime: number) {
  const minutes = Math.max(0, Math.floor((closeTime - openTime) / 60_000))
  if (minutes >= 1440) return `${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
  return `${minutes}m`
}

export default function PositionsPanel({
  positions,
  pendingOrders,
  history,
  priceBySymbol,
  onClose,
  onHalfClose,
  onRiskFree,
  simTime,
  onCancelPending,
  onDeleteHistory,
}: Props) {
  const [tab, setTab] = useState<Tab>('positions')

  const confirmDelete = (t: ClosedTrade) => {
    const pnlText = `${t.pnl >= 0 ? '+' : ''}${t.pnl.toFixed(2)}`
    const ok = window.confirm(
      `Delete this ${t.symbol} ${t.side.toUpperCase()} ${t.lot.toFixed(2)} lot trade (P/L ${pnlText}) from history?\n\n` +
        'Its P/L will be removed from the balance and all stats will be recalculated.',
    )
    if (ok) onDeleteHistory(t.id)
  }

  return (
    <div className="panel positions-panel">
      <div className="pos-tabs">
        <button className={`pos-tab ${tab === 'positions' ? 'pos-tab-active' : ''}`} onClick={() => setTab('positions')}>
          Open Positions ({positions.length})
        </button>
        <button className={`pos-tab ${tab === 'pending' ? 'pos-tab-active' : ''}`} onClick={() => setTab('pending')}>
          Pending Orders ({pendingOrders.length})
        </button>
        <button className={`pos-tab ${tab === 'history' ? 'pos-tab-active' : ''}`} onClick={() => setTab('history')}>
          History
        </button>
      </div>

      {tab === 'positions' && (
        <div className="table-wrap-full">
          <table className="pos-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Symbol</th>
                <th>Type</th>
                <th>Lot</th>
                <th>Open Price</th>
                <th>SL/TP</th>
                <th>R:R</th>
                <th>Session</th>
                <th>Duration</th>
                <th>Time</th>
                <th>P/L</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {positions.map((p) => {
                const quote = priceBySymbol[p.symbol] ?? { bid: 0, ask: 0 }
                const pnl = positionPnl(p, quote)
                return (
                  <tr key={p.id}>
                    <td>#{p.id}</td>
                    <td>{p.symbol}</td>
                    <td className={p.side === 'buy' ? 'side-buy' : 'side-sell'}>
                      {p.side === 'buy' ? 'BUY' : 'SELL'}
                    </td>
                    <td>{p.lot.toFixed(2)}</td>
                    <td>{formatPrice(p.openPrice, p.symbol)}</td>
                    <td className="small">
                      {p.sl ? formatPrice(p.sl, p.symbol) : '—'} / {p.tp ? formatPrice(p.tp, p.symbol) : '—'}
                    </td>
                    <td>{tradeRiskReward(p)?.toFixed(2) ?? '—'}</td>
                    <td>{tradeSession(p.openTime)}</td>
                    <td className="small">{tradeDuration(p.openTime, simTime)}</td>
                    <td className="small">{fmtTime(p.openTime)}</td>
                    <td className={pnl >= 0 ? 'pnl-pos' : 'pnl-neg'}>
                      {pnl >= 0 ? '+' : ''}
                      {pnl.toFixed(2)}
                    </td>
                    <td>
                      <div className="position-row-actions">
                        <button className="btn btn-secondary btn-tiny" onClick={() => onHalfClose(p.id)} disabled={p.lot < 0.02} title="Close approximately half the position">
                          Half
                        </button>
                        <button className="btn btn-secondary btn-tiny" onClick={() => onRiskFree(p.id)} title="Move stop loss to entry">
                          Risk free
                        </button>
                        <button className="btn btn-secondary btn-tiny" onClick={() => onClose(p.id)}>
                          Close
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
              {!positions.length && (
                <tr>
                  <td colSpan={12} className="empty">
                    No open positions
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'pending' && (
        <div className="table-wrap-full">
          <table className="pos-table">
            <thead>
              <tr>
                <th>Symbol</th>
                <th>Type</th>
                <th>Lot</th>
                <th>Order Price</th>
                <th>SL/TP</th>
                <th>Time</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {pendingOrders.map((o) => (
                <tr key={o.id}>
                  <td>{o.symbol}</td>
                  <td className={o.side === 'buy' ? 'side-buy' : 'side-sell'}>
                    {o.side === 'buy' ? 'BUY' : 'SELL'} {o.kind.toUpperCase()}
                  </td>
                  <td>{o.lot.toFixed(2)}</td>
                  <td>{formatPrice(o.triggerPrice, o.symbol)}</td>
                  <td className="small">
                    {o.sl ? formatPrice(o.sl, o.symbol) : '—'} / {o.tp ? formatPrice(o.tp, o.symbol) : '—'}
                  </td>
                  <td className="small">{fmtTime(o.createdTime)}</td>
                  <td>
                    <button className="btn btn-secondary btn-tiny" onClick={() => onCancelPending(o.id)}>
                      Cancel
                    </button>
                  </td>
                </tr>
              ))}
              {!pendingOrders.length && (
                <tr>
                  <td colSpan={7} className="empty">
                    No pending orders
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'history' && (
        <div className="table-wrap-full">
          <table className="pos-table">
            <thead>
              <tr>
                <th>Closed (UTC)</th>
                <th>Symbol</th>
                <th>Type</th>
                <th>Lot</th>
                <th>Entry</th>
                <th>Exit</th>
                <th>Duration</th>
                <th>R:R</th>
                <th>Session</th>
                <th>Reason</th>
                <th>P/L</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {history.map((t) => (
                <tr key={t.id}>
                  <td className="small">{tradeDateTime(t.closeTime)}</td>
                  <td>{t.symbol}</td>
                  <td className={t.side === 'buy' ? 'side-buy' : 'side-sell'}>
                    {t.side === 'buy' ? 'BUY' : 'SELL'}
                  </td>
                  <td>{t.lot.toFixed(2)}</td>
                  <td>{formatPrice(t.openPrice, t.symbol)}</td>
                  <td>{formatPrice(t.closePrice, t.symbol)}</td>
                  <td className="small">{tradeDuration(t.openTime, t.closeTime)}</td>
                  <td>{tradeRiskReward(t)?.toFixed(2) ?? '—'}</td>
                  <td>{tradeSession(t.openTime)}</td>
                  <td className="small">{REASON_LABEL[t.reason]}</td>
                  <td className={t.pnl >= 0 ? 'pnl-pos' : 'pnl-neg'}>
                    {t.pnl >= 0 ? '+' : ''}
                    {t.pnl.toFixed(2)}
                  </td>
                  <td>
                    <button className="btn btn-secondary btn-tiny" onClick={() => confirmDelete(t)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {!history.length && (
                <tr>
                  <td colSpan={12} className="empty">
                    No trade history
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
