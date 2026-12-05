// Panels for the live section: account connection, account summary, positions,
// pending orders, closed-trade history and the pushed event log.

import { useState } from 'react'
import type { DemoAccount, DemoDeal, DemoOrder, DemoPosition } from './biquote'
import { fmtPrice, fmtTime, money, REASON_LABEL, signedMoney } from './format'
import type { AccountEvent } from './useBiquoteStream'

// ------------------------------------------------------------ connect panel

type ConnectProps = {
  busy: boolean
  error: string | null
  onOpen: (body: { balance: number; leverage: number; stopOutLevel: number; name?: string }) => void
  onAttach: (key: string) => void
}

export function LiveConnectPanel({ busy, error, onOpen, onAttach }: ConnectProps) {
  const [balance, setBalance] = useState('10000')
  const [leverage, setLeverage] = useState(100)
  const [stopOut, setStopOut] = useState(50)
  const [name, setName] = useState('')
  const [existingKey, setExistingKey] = useState('')

  const submitOpen = () => {
    const parsed = Number(balance)
    onOpen({
      balance: Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 10_000_000) : 10000,
      leverage,
      stopOutLevel: stopOut,
      name: name.trim() || undefined,
    })
  }

  return (
    <div className="live-connect">
      <div className="live-connect-card">
        <div className="live-connect-title">Live trading with a demo account</div>
        <p className="live-connect-text">
          Live prices stream from biquote.io and orders are filled on a virtual margin account —
          no signup, no real money. The account key is created for you and stored in this browser only.
        </p>

        {error && <div className="live-form-error">{error}</div>}

        <div className="live-connect-form">
          <label>
            Starting balance (USD)
            <input type="number" min="1" max="10000000" value={balance} onChange={(e) => setBalance(e.target.value)} />
          </label>
          <label>
            Leverage
            <select value={leverage} onChange={(e) => setLeverage(Number(e.target.value))}>
              <option value={50}>1:50</option>
              <option value={100}>1:100</option>
              <option value={200}>1:200</option>
              <option value={500}>1:500</option>
              <option value={1000}>1:1000</option>
            </select>
          </label>
          <label>
            Stop-out level (%)
            <input type="number" min="0" max="100" value={stopOut} onChange={(e) => setStopOut(Math.max(0, Math.min(100, Number(e.target.value) || 0)))} />
          </label>
          <label>
            Label (optional)
            <input type="text" maxLength={64} placeholder="e.g. Live scalping" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        </div>

        <button className="btn btn-buy live-connect-submit" disabled={busy} onClick={submitOpen}>
          {busy ? 'Opening…' : 'Open demo account'}
        </button>

        <div className="live-connect-or">or attach an account you already have</div>
        <div className="live-connect-attach">
          <input
            type="text"
            placeholder="bqd_… account key"
            value={existingKey}
            onChange={(e) => setExistingKey(e.target.value)}
          />
          <button className="btn btn-secondary" disabled={busy || !existingKey.trim()} onClick={() => onAttach(existingKey)}>
            Use key
          </button>
        </div>

        <div className="live-connect-footnote">
          Free and unlimited: 20 new accounts per IP per day; unused accounts are deleted after 30 days.
        </div>
      </div>
    </div>
  )
}

// --------------------------------------------------------------- account card

type AccountProps = {
  account: DemoAccount | null
  accountKey: string | null
  realizedPnl: number
  busy: boolean
  onRefresh: () => void
  onReset: () => void
  onForget: () => void
}

export function LiveAccountCard({ account, accountKey, realizedPnl, busy, onRefresh, onReset, onForget }: AccountProps) {
  const [copied, setCopied] = useState(false)

  const marginLevel = account?.marginLevel ?? null
  const marginClass =
    marginLevel == null ? '' : marginLevel < (account?.stopOutLevel ?? 50) ? 'pnl-neg' : marginLevel < (account?.marginCallLevel ?? 100) ? 'live-margin-warn' : 'pnl-pos'

  const copyKey = async () => {
    if (!accountKey) return
    try {
      await navigator.clipboard.writeText(accountKey)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  if (!account) {
    return (
      <div className="panel live-account-panel">
        <div className="panel-title">Account</div>
        <div className="empty">Loading account…</div>
      </div>
    )
  }

  return (
    <div className="panel live-account-panel">
      <div className="panel-title">Account</div>

      <div className="live-account-grid">
        <div className="live-account-cell">
          <span>Balance</span>
          <b>${money(account.balance)}</b>
        </div>
        <div className="live-account-cell">
          <span>Equity</span>
          <b>${money(account.equity)}</b>
        </div>
        <div className="live-account-cell">
          <span>Floating</span>
          <b className={account.floatingProfit >= 0 ? 'pnl-pos' : 'pnl-neg'}>{signedMoney(account.floatingProfit)}</b>
        </div>
        <div className="live-account-cell">
          <span>Realized</span>
          <b className={realizedPnl >= 0 ? 'pnl-pos' : 'pnl-neg'}>{signedMoney(realizedPnl)}</b>
        </div>
        <div className="live-account-cell">
          <span>Free margin</span>
          <b>${money(account.freeMargin)}</b>
        </div>
        <div className="live-account-cell">
          <span>Margin level</span>
          <b className={marginClass}>{marginLevel == null ? '—' : `${money(marginLevel)}%`}</b>
        </div>
      </div>

      <div className="live-account-meta">
        <span>Leverage 1:{account.leverage}</span>
        <span>{account.openPositions} open</span>
        <span>{account.pendingOrders} pending</span>
        <span title={`Stop-out ${account.stopOutLevel}% · margin call ${account.marginCallLevel}%`}>
          Stop-out {account.stopOutLevel}%
        </span>
      </div>

      <div className="live-account-actions">
        <button className="btn btn-secondary btn-tiny" disabled={busy} onClick={onRefresh} title="Reload account, positions and history">
          ↻ Refresh
        </button>
        <button className="btn btn-secondary btn-tiny" disabled={busy} onClick={onReset} title="Close everything and restore the starting balance">
          Reset
        </button>
        <button className="btn btn-secondary btn-tiny" onClick={onForget} title="Forget this key in this browser (the account itself stays on the server)">
          Sign out
        </button>
      </div>

      {accountKey && (
        <div className="live-account-key" title={accountKey}>
          <code>{`${accountKey.slice(0, 9)}…${accountKey.slice(-4)}`}</code>
          <button className="btn btn-secondary btn-tiny" onClick={copyKey}>
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      )}
    </div>
  )
}

// ----------------------------------------------------------------- positions

type PositionsProps = {
  positions: DemoPosition[]
  digitsFor: (symbol: string) => number
  minVolumeFor: (symbol: string) => number
  busy: boolean
  onClose: (id: number) => void
  onHalfClose: (id: number) => void
  onModify: (id: number, stopLoss: number | null, takeProfit: number | null) => void
}

export function LivePositionsTable({ positions, digitsFor, minVolumeFor, busy, onClose, onHalfClose, onModify }: PositionsProps) {
  const [editing, setEditing] = useState<number | null>(null)
  const [sl, setSl] = useState('')
  const [tp, setTp] = useState('')

  if (!positions.length) {
    return <div className="empty">No open positions.</div>
  }

  const startEdit = (position: DemoPosition) => {
    setEditing(position.id)
    setSl(position.stopLoss != null ? String(position.stopLoss) : '')
    setTp(position.takeProfit != null ? String(position.takeProfit) : '')
  }

  const parse = (value: string): number | null => {
    if (!value.trim()) return null
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  }

  const save = (id: number) => {
    onModify(id, parse(sl), parse(tp))
    setEditing(null)
  }

  return (
    <table className="live-table">
      <thead>
        <tr>
          <th>Symbol</th>
          <th>Side</th>
          <th>Volume</th>
          <th>Open</th>
          <th>Current</th>
          <th>P/L</th>
          <th>Margin</th>
          <th>Stop loss</th>
          <th>Take profit</th>
          <th className="live-actions-col">Actions</th>
        </tr>
      </thead>
      <tbody>
        {positions.map((position) => (
          <tr key={position.id}>
            <td><b>{position.symbol}</b></td>
            <td className={position.side === 'buy' ? 'pnl-pos' : 'pnl-neg'}>{position.side.toUpperCase()}</td>
            <td>{position.volume}</td>
            <td>{fmtPrice(position.openPrice, digitsFor(position.symbol))}</td>
            <td>{fmtPrice(position.currentPrice, digitsFor(position.symbol))}</td>
            <td className={position.profit >= 0 ? 'pnl-pos' : 'pnl-neg'}>{signedMoney(position.profit)}</td>
            <td>${money(position.margin)}</td>
            <td>
              {editing === position.id ? (
                <input className="live-cell-input" type="number" value={sl} placeholder="none" onChange={(e) => setSl(e.target.value)} />
              ) : (
                fmtPrice(position.stopLoss, digitsFor(position.symbol))
              )}
            </td>
            <td>
              {editing === position.id ? (
                <input className="live-cell-input" type="number" value={tp} placeholder="none" onChange={(e) => setTp(e.target.value)} />
              ) : (
                fmtPrice(position.takeProfit, digitsFor(position.symbol))
              )}
            </td>
            <td className="live-actions-col">
              {editing === position.id ? (
                <>
                  <button className="btn btn-buy btn-tiny" disabled={busy} onClick={() => save(position.id)}>Save</button>
                  <button className="btn btn-secondary btn-tiny" onClick={() => setEditing(null)}>Cancel</button>
                </>
              ) : (
                <>
                  <button className="btn btn-secondary btn-tiny" disabled={busy} onClick={() => startEdit(position)} title="Edit stop loss / take profit">
                    SL/TP
                  </button>
                  <button
                    className="btn btn-secondary btn-tiny"
                    disabled={busy || position.volume / 2 < minVolumeFor(position.symbol)}
                    onClick={() => onHalfClose(position.id)}
                    title="Close half of the volume"
                  >
                    ½
                  </button>
                  <button className="btn btn-sell btn-tiny" disabled={busy} onClick={() => onClose(position.id)} title="Close position">
                    ✕
                  </button>
                </>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// ------------------------------------------------------------ pending orders

type OrdersProps = {
  orders: DemoOrder[]
  digitsFor: (symbol: string) => number
  busy: boolean
  onCancel: (id: number) => void
  onModify: (id: number, body: { price?: number; volume?: number; stopLoss?: number | null; takeProfit?: number | null }) => void
}

export function LiveOrdersTable({ orders, digitsFor, busy, onCancel, onModify }: OrdersProps) {
  const [editing, setEditing] = useState<number | null>(null)
  const [price, setPrice] = useState('')
  const [volume, setVolume] = useState('')
  const [sl, setSl] = useState('')
  const [tp, setTp] = useState('')

  if (!orders.length) {
    return <div className="empty">No pending orders.</div>
  }

  const parse = (value: string): number | null => {
    if (!value.trim()) return null
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  }

  const startEdit = (order: DemoOrder) => {
    setEditing(order.id)
    setPrice(String(order.price))
    setVolume(String(order.volume))
    setSl(order.stopLoss != null ? String(order.stopLoss) : '')
    setTp(order.takeProfit != null ? String(order.takeProfit) : '')
  }

  const save = (id: number) => {
    const nextPrice = parse(price)
    const nextVolume = parse(volume)
    if (nextPrice == null || nextVolume == null) return
    onModify(id, { price: nextPrice, volume: nextVolume, stopLoss: parse(sl), takeProfit: parse(tp) })
    setEditing(null)
  }

  return (
    <table className="live-table">
      <thead>
        <tr>
          <th>Symbol</th>
          <th>Side</th>
          <th>Type</th>
          <th>Volume</th>
          <th>Price</th>
          <th>Stop loss</th>
          <th>Take profit</th>
          <th>Created</th>
          <th className="live-actions-col">Actions</th>
        </tr>
      </thead>
      <tbody>
        {orders.map((order) => (
          <tr key={order.id}>
            <td><b>{order.symbol}</b></td>
            <td className={order.side === 'buy' ? 'pnl-pos' : 'pnl-neg'}>{order.side.toUpperCase()}</td>
            <td>{order.type.toUpperCase()}</td>
            <td>
              {editing === order.id ? (
                <input className="live-cell-input" type="number" value={volume} onChange={(e) => setVolume(e.target.value)} />
              ) : order.volume}
            </td>
            <td>
              {editing === order.id ? (
                <input className="live-cell-input" type="number" value={price} onChange={(e) => setPrice(e.target.value)} />
              ) : fmtPrice(order.price, digitsFor(order.symbol))}
            </td>
            <td>
              {editing === order.id ? (
                <input className="live-cell-input" type="number" value={sl} placeholder="none" onChange={(e) => setSl(e.target.value)} />
              ) : fmtPrice(order.stopLoss, digitsFor(order.symbol))}
            </td>
            <td>
              {editing === order.id ? (
                <input className="live-cell-input" type="number" value={tp} placeholder="none" onChange={(e) => setTp(e.target.value)} />
              ) : fmtPrice(order.takeProfit, digitsFor(order.symbol))}
            </td>
            <td>{fmtTime(order.createdAt)}</td>
            <td className="live-actions-col">
              {editing === order.id ? (
                <>
                  <button className="btn btn-buy btn-tiny" disabled={busy} onClick={() => save(order.id)}>Save</button>
                  <button className="btn btn-secondary btn-tiny" onClick={() => setEditing(null)}>Cancel</button>
                </>
              ) : (
                <>
                  <button className="btn btn-secondary btn-tiny" disabled={busy} onClick={() => startEdit(order)} title="Modify order">
                    Edit
                  </button>
                  <button className="btn btn-sell btn-tiny" disabled={busy} onClick={() => onCancel(order.id)} title="Cancel order">
                    ✕
                  </button>
                </>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// ------------------------------------------------------------------- history

export function LiveHistoryTable({ history, digitsFor }: { history: DemoDeal[]; digitsFor: (symbol: string) => number }) {
  if (!history.length) {
    return <div className="empty">No closed trades yet.</div>
  }
  return (
    <table className="live-table">
      <thead>
        <tr>
          <th>Closed</th>
          <th>Symbol</th>
          <th>Side</th>
          <th>Volume</th>
          <th>Open</th>
          <th>Close</th>
          <th>P/L</th>
          <th>Reason</th>
        </tr>
      </thead>
      <tbody>
        {history.map((deal) => (
          <tr key={deal.id}>
            <td>{fmtTime(deal.closeTime)}</td>
            <td><b>{deal.symbol}</b></td>
            <td className={deal.side === 'buy' ? 'pnl-pos' : 'pnl-neg'}>{deal.side.toUpperCase()}</td>
            <td>{deal.volume}</td>
            <td>{fmtPrice(deal.openPrice, digitsFor(deal.symbol))}</td>
            <td>{fmtPrice(deal.closePrice, digitsFor(deal.symbol))}</td>
            <td className={deal.profit >= 0 ? 'pnl-pos' : 'pnl-neg'}>{signedMoney(deal.profit)}</td>
            <td>
              <span className={`live-reason live-reason-${deal.reason}`}>{REASON_LABEL[deal.reason] ?? deal.reason}</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// -------------------------------------------------------------------- events

export function LiveEventsList({ events }: { events: AccountEvent[] }) {
  if (!events.length) {
    return <div className="empty">Account events (fills, stops, stop-outs) will appear here as they happen.</div>
  }
  return (
    <div className="live-events">
      {events.map((event, index) => (
        <div key={`${event.at}-${index}`} className={`live-event live-event-${event.type}`}>
          <span className="live-event-time">{fmtTime(new Date(event.at).toISOString())}</span>
          <span className="live-event-type">{event.type.replace(/_/g, ' ')}</span>
          <span className="live-event-message">{event.message ?? ''}</span>
        </div>
      ))}
    </div>
  )
}
