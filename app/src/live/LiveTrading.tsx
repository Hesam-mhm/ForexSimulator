// The live trading section: real-time biquote quotes on a virtual demo account.
// Layout: header (instrument + timeframe + feed status), chart, trade terminal
// tabs underneath, account summary and order ticket on the right.

import { useCallback, useEffect, useMemo, useState } from 'react'
import './live.css'
import LiveChart from './LiveChart'
import LiveOrderTicket from './LiveOrderTicket'
import {
  LiveAccountCard,
  LiveConnectPanel,
  LiveEventsList,
  LiveHistoryTable,
  LiveOrdersTable,
  LivePositionsTable,
} from './LivePanels'
import { useDemoAccount } from './useDemoAccount'
import { useBiquoteStream, type AccountEvent } from './useBiquoteStream'
import { biquote, type ActiveSymbol, type DemoInstrument, type LiveInterval, type PlaceOrderBody } from './biquote'
import { money, signedMoney } from './format'

type Props = {
  appTheme: 'light' | 'dark'
  onAppThemeToggle: () => void
  onExit: () => void
}

const SYMBOL_STORAGE = 'fps_live_symbol_v1'
const INTERVAL_STORAGE = 'fps_live_interval_v1'
const DEFAULT_SYMBOL = 'XAUUSD'
const INTERVALS: LiveInterval[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d']
const POSITION_POLL_MS = 5000
const CRITICAL_EVENTS = new Set(['stop_out', 'margin_call', 'negative_balance_reset'])

function readStored(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}

function decimalsFromPrice(price: number | undefined): number {
  if (!price || !Number.isFinite(price) || price <= 0) return 2
  const text = price.toFixed(8).replace(/0+$/, '')
  const dot = text.indexOf('.')
  return dot === -1 ? 0 : text.length - dot - 1
}

export default function LiveTrading({ appTheme, onAppThemeToggle, onExit }: Props) {
  const [symbol, setSymbol] = useState(() => readStored(SYMBOL_STORAGE, DEFAULT_SYMBOL))
  const [interval, setInterval_] = useState<LiveInterval>(() =>
    readStored(INTERVAL_STORAGE, '1m') as LiveInterval,
  )
  const [symbolQuery, setSymbolQuery] = useState('')
  const [activeSymbols, setActiveSymbols] = useState<ActiveSymbol[]>([])
  const [symbolsError, setSymbolsError] = useState('')
  const [instruments, setInstruments] = useState<Record<string, DemoInstrument>>({})
  const [tab, setTab] = useState<'positions' | 'orders' | 'history' | 'events'>('positions')
  const [events, setEvents] = useState<AccountEvent[]>([])
  const [critical, setCritical] = useState<string | null>(null)

  const account = useDemoAccount()
  const accountKey = account.accountKey

  // Quote everything the chart and the open exposure need.
  const streamSymbols = useMemo(() => {
    const names = [symbol, ...account.positions.map((p) => p.symbol), ...account.orders.map((o) => o.symbol)]
    return Array.from(new Set(names)).filter(Boolean)
  }, [symbol, account.positions, account.orders])

  const handleAccountEvent = useCallback(
    (event: AccountEvent) => {
      setEvents((prev) => [event, ...prev].slice(0, 50))
      if (CRITICAL_EVENTS.has(event.type)) {
        setCritical(event.message || event.type.replace(/_/g, ' '))
      }
      void account.refresh({ silent: true })
    },
    [account.refresh],
  )

  const stream = useBiquoteStream({
    symbols: streamSymbols,
    accountKey,
    onAccountEvent: handleAccountEvent,
    onAccountUpdate: account.applyLiveAccount,
  })

  const tick = stream.ticks[symbol]
  const bid = tick?.bid ?? 0
  const ask = tick?.ask ?? 0
  const marketOpen = tick ? tick.marketState !== 'closed' && !tick.stale : false

  // --- symbol catalogue -------------------------------------------------------
  useEffect(() => {
    let cancelled = false
    biquote
      .activeSymbols()
      .then((list) => {
        if (!cancelled) setActiveSymbols(list)
      })
      .catch((error: unknown) => {
        if (!cancelled) setSymbolsError(error instanceof Error ? error.message : 'Symbol list unavailable')
      })
    return () => {
      cancelled = true
    }
  }, [])

  // --- contract terms for every symbol we show prices or exposure for ---------
  useEffect(() => {
    const wanted = streamSymbols.filter((name) => !instruments[name])
    if (!wanted.length) return
    let cancelled = false
    wanted.forEach((name) => {
      biquote
        .demo.instrument(name)
        .then((instrument) => {
          if (cancelled) return
          setInstruments((prev) => ({ ...prev, [name]: instrument }))
        })
        .catch(() => undefined) // instruments are optional; the API falls back to defaults
    })
    return () => {
      cancelled = true
    }
  }, [streamSymbols.join('|'), instruments])

  // --- keep exposure marked to market even when account events are flowing ----
  useEffect(() => {
    if (!accountKey) return
    const timer = setInterval(() => {
      void account.refresh({ silent: true })
    }, POSITION_POLL_MS)
    return () => clearInterval(timer)
  }, [accountKey, account.refresh])

  const digitsFor = useCallback(
    (name: string): number => {
      const instrument = instruments[name]
      if (instrument?.digits != null) return instrument.digits
      const price = name === symbol ? (tick?.mid ?? tick?.bid) : undefined
      return decimalsFromPrice(price)
    },
    [instruments, symbol, tick],
  )

  const selectSymbol = (next: string) => {
    setSymbol(next)
    try {
      localStorage.setItem(SYMBOL_STORAGE, next)
    } catch {
      // Preference is optional.
    }
  }

  const selectInterval = (next: LiveInterval) => {
    setInterval_(next)
    try {
      localStorage.setItem(INTERVAL_STORAGE, next)
    } catch {
      // Preference is optional.
    }
  }

  const handleOpenAccount = (body: { balance: number; leverage: number; stopOutLevel: number; name?: string }) => {
    void account.openAccount(body)
  }

  const handleOrder = (body: PlaceOrderBody) => {
    void account.placeOrder(body)
  }

  const visibleSymbols = useMemo(() => {
    const query = symbolQuery.trim().toLowerCase()
    if (!query) return activeSymbols
    return activeSymbols.filter(
      (item) =>
        item.name.toLowerCase().includes(query) ||
        (item.description ?? '').toLowerCase().includes(query),
    )
  }, [activeSymbols, symbolQuery])

  const groupedSymbols = useMemo(() => {
    const groups = new Map<string, ActiveSymbol[]>()
    for (const item of visibleSymbols) {
      const key = item.type ?? 'Other'
      const bucket = groups.get(key)
      if (bucket) bucket.push(item)
      else groups.set(key, [item])
    }
    const preferred = ['Forex', 'Commodity', 'Index', 'Crypto', 'Stock']
    return Array.from(groups.entries()).sort(
      (a, b) => (preferred.indexOf(a[0]) + 1 || 99) - (preferred.indexOf(b[0]) + 1 || 99),
    )
  }, [visibleSymbols])

  const selectedStillListed = visibleSymbols.some((item) => item.name === symbol)
  const digits = digitsFor(symbol)
  const realizedPnl = account.history.reduce((sum, deal) => sum + deal.profit, 0)
  const streamLabel =
    stream.status === 'connected'
      ? 'Streaming'
      : stream.status === 'reconnecting'
        ? 'Reconnecting…'
        : stream.status === 'connecting'
          ? 'Connecting…'
          : 'Offline · polling'

  return (
    <div className="live-app">
      <header className="live-topbar">
        <button className="btn btn-secondary btn-tiny" onClick={onExit} title="Back to the backtest dashboard">
          ‹ Dashboard
        </button>
        <div className="live-brand">
          Live Trading
          <span className="live-brand-sub">biquote.io · demo account</span>
        </div>

        <div className="live-symbol-picker">
          <input
            className="live-symbol-search"
            type="search"
            placeholder="Search instrument…"
            value={symbolQuery}
            onChange={(e) => setSymbolQuery(e.target.value)}
            aria-label="Search instruments"
          />
          <select
            className="live-symbol-select"
            value={symbol}
            onChange={(e) => selectSymbol(e.target.value)}
            aria-label="Instrument"
          >
            {!selectedStillListed && <option value={symbol}>{symbol}</option>}
            {groupedSymbols.map(([group, items]) => (
              <optgroup key={group} label={group}>
                {items.map((item) => (
                  <option key={item.name} value={item.name}>
                    {item.name} — {item.description ?? item.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {symbolsError && <span className="live-inline-warn" title={symbolsError}>list unavailable</span>}
        </div>

        <div className="live-intervals" role="group" aria-label="Chart timeframe">
          {INTERVALS.map((item) => (
            <button
              key={item}
              className={`chip ${interval === item ? 'chip-active' : ''}`}
              onClick={() => selectInterval(item)}
            >
              {item.toUpperCase()}
            </button>
          ))}
        </div>

        <div className="live-topbar-right">
          <span className={`live-feed live-feed-${stream.status}`} title="biquote SignalR feed status">
            <i /> {streamLabel}
          </span>
          <span className={`live-market live-market-${marketOpen ? 'open' : 'closed'}`}>
            {marketOpen ? 'MARKET OPEN' : 'MARKET CLOSED · LAST PRICE'}
          </span>
          <button
            className="btn btn-secondary btn-tiny"
            onClick={onAppThemeToggle}
            title="Change application theme"
          >
            {appTheme === 'dark' ? '☀ Light' : '☾ Dark'}
          </button>
        </div>
      </header>

      {critical && (
        <div className="alert-banner live-alert">
          <b>ACCOUNT EVENT:</b> {critical}
          <button className="btn btn-tiny btn-secondary" onClick={() => setCritical(null)}>Close</button>
        </div>
      )}

      {accountKey && account.error && (
        <div className="alert-banner live-alert live-alert-error">
          {account.error}
          <button className="btn btn-tiny btn-secondary" onClick={account.clearError}>Close</button>
        </div>
      )}

      {!accountKey ? (
        <LiveConnectPanel
          busy={account.busy || account.loading}
          error={account.error}
          onOpen={handleOpenAccount}
          onAttach={account.attachAccount}
        />
      ) : (
        <div className="live-body">
          <div className="live-main">
            <div className="live-chart-area">
              <LiveChart
                symbol={symbol}
                interval={interval}
                tick={tick}
                digits={digits}
                appTheme={appTheme}
              />
              <div className="live-quote-strip">
                <span className="live-quote-symbol">{symbol}</span>
                <span className="live-quote-item">
                  BID <b>{bid ? bid.toFixed(digits) : '—'}</b>
                </span>
                <span className="live-quote-item">
                  ASK <b>{ask ? ask.toFixed(digits) : '—'}</b>
                </span>
                <span className="live-quote-item">
                  SPREAD <b>{tick && tick.spread ? tick.spread.toFixed(digits) : '—'}</b>
                </span>
                {tick?.dayDiffPercent != null && (
                  <span className={`live-quote-item ${tick.dayDiffPercent >= 0 ? 'pnl-pos' : 'pnl-neg'}`}>
                    DAY {tick.dayDiffPercent >= 0 ? '+' : ''}
                    {tick.dayDiffPercent.toFixed(2)}%
                  </span>
                )}
                {tick?.source && <span className="live-quote-source">{tick.source}</span>}
              </div>
            </div>

            <div className="live-bottom">
              <div className="layout-panel-header live-bottom-header">
                <span>Trade terminal</span>
                <div className="terminal-summary">
                  <span>
                    Balance: <b>${money(account.account?.balance ?? 0)}</b>
                  </span>
                  <span>
                    Equity: <b>${money(account.account?.equity ?? 0)}</b>
                  </span>
                  <span>
                    Floating:{' '}
                    <b className={(account.account?.floatingProfit ?? 0) >= 0 ? 'pnl-pos' : 'pnl-neg'}>
                      {signedMoney(account.account?.floatingProfit ?? 0)}
                    </b>
                  </span>
                </div>
                <div className="terminal-tabs" role="tablist" aria-label="Live trade terminal panels">
                  {([
                    ['positions', `Positions (${account.positions.length})`],
                    ['orders', `Orders (${account.orders.length})`],
                    ['history', `History (${account.history.length})`],
                    ['events', `Events (${events.length})`],
                  ] as const).map(([value, label]) => (
                    <button
                      key={value}
                      className={`terminal-tab-button ${tab === value ? 'terminal-tab-button-active' : ''}`}
                      role="tab"
                      aria-selected={tab === value}
                      onClick={() => setTab(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="live-bottom-content">
                {tab === 'positions' && (
                  <LivePositionsTable
                    positions={account.positions}
                    digitsFor={digitsFor}
                    minVolumeFor={(name) => instruments[name]?.minVolume ?? 0.01}
                    busy={account.busy}
                    onClose={(id) => void account.closePosition(id)}
                    onHalfClose={(id) => {
                      const position = account.positions.find((item) => item.id === id)
                      if (!position) return
                      void account.closePosition(id, Number((position.volume / 2).toFixed(4)))
                    }}
                    onModify={(id, stopLoss, takeProfit) => void account.modifyPosition(id, stopLoss, takeProfit)}
                  />
                )}
                {tab === 'orders' && (
                  <LiveOrdersTable
                    orders={account.orders}
                    digitsFor={digitsFor}
                    busy={account.busy}
                    onCancel={(id) => void account.cancelOrder(id)}
                    onModify={(id, body) => void account.modifyOrder(id, body)}
                  />
                )}
                {tab === 'history' && <LiveHistoryTable history={account.history} digitsFor={digitsFor} />}
                {tab === 'events' && <LiveEventsList events={events} />}
              </div>
            </div>
          </div>

          <aside className="live-side">
            <LiveAccountCard
              account={account.account}
              accountKey={accountKey}
              realizedPnl={realizedPnl}
              busy={account.busy || account.loading}
              onRefresh={() => void account.refresh()}
              onReset={() => {
                if (confirm('Reset the demo account? Open positions, pending orders and history will be cleared.')) {
                  void account.resetAccount()
                }
              }}
              onForget={() => {
                if (confirm('Sign out of this demo account in this browser? The account itself stays on the server.')) {
                  account.forgetAccount()
                }
              }}
            />

            <LiveOrderTicket
              symbol={symbol}
              bid={bid}
              ask={ask}
              instrument={instruments[symbol] ?? null}
              account={account.account}
              busy={account.busy}
              marketOpen={marketOpen}
              onSubmit={handleOrder}
            />

            {account.positions.length > 1 && (
              <button
                className="btn btn-sell live-close-all"
                disabled={account.busy}
                onClick={() => {
                  if (confirm(`Close all ${account.positions.length} open positions?`)) {
                    void account.closeAllPositions()
                  }
                }}
              >
                Close all positions
              </button>
            )}

            <div className="live-side-footnote">
              Prices are indicative and orders fill without slippage, commission or swap — a simulator,
              not a broker. Keys and preferences are stored in this browser only.
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
