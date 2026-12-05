import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PriceEngine } from './engine/priceEngine'
import { loadSymbolBars, loadTickTape } from './data'
import type { AccountProfile, DraftOrder, DraftOrderKind, EntryEmaMetrics, OrderKind, Side, Speed } from './types'
import { DRAFT_ORDER_ID } from './types'
import { calculateRiskLot, useTradingAccount } from './hooks/useTradingAccount'
import { SYMBOL_MAP, type SymbolId } from './symbols'
import TopBar from './components/TopBar'
import PriceChart from './components/PriceChart'
import AccountPanel from './components/AccountPanel'
import OrderTicket from './components/OrderTicket'
import PositionsPanel from './components/PositionsPanel'
import Dashboard from './components/Dashboard'
import LiveTrading from './live/LiveTrading'

import { saveChartWorkspaceNow, useChartWorkspace } from './components/chartWorkspace'

const DEFAULT_BOTTOM_PANEL_HEIGHT = 260
const MIN_BOTTOM_PANEL_HEIGHT = 140
const MORE_CANDLES_MODE_KEY = 'fps_more_candles_mode_v1'
const MORE_CANDLES_PREVIOUS_PANEL_KEY = 'fps_more_candles_previous_panel_v1'
const LIVE_VIEW_KEY = 'fps_live_view_v1'

function clampBottomPanelHeight(height: number): number {
  const max = Math.max(MIN_BOTTOM_PANEL_HEIGHT, Math.round(window.innerHeight * 0.75))
  return Math.round(Math.min(Math.max(height, MIN_BOTTOM_PANEL_HEIGHT), max))
}

function isValidPendingTrigger(side: Side, kind: OrderKind, price: number, bid: number, ask: number): boolean {
  if (![price, bid, ask].every(Number.isFinite) || price <= 0 || bid <= 0 || ask <= 0) return false
  if (kind === 'stop') return side === 'buy' ? price > ask : price < bid
  return side === 'buy' ? price < ask : price > bid
}

function accountResumeTime(account: AccountProfile): number | undefined {
  const tradeTimes = [
    ...account.positions.map((position) => position.openTime),
    ...account.history.map((trade) => Math.max(trade.openTime, trade.closeTime)),
  ].filter(Number.isFinite)
  const lastTradeTime = tradeTimes.length ? Math.max(...tradeTimes) + 1 : undefined
  const savedTime = account.lastSimTime ?? account.backtestStartTime
  if (lastTradeTime == null) return savedTime
  return Math.max(savedTime ?? lastTradeTime, lastTradeTime)
}

export default function App() {
  const engine = useMemo(() => new PriceEngine(), [])
  const [symbol, setSymbol] = useState<SymbolId>('XAUUSD')
  const [started, setStarted] = useState(() => {
    try { return localStorage.getItem('fps_started_v1') === 'true' } catch { return false }
  })
  const [ready, setReady] = useState(false)
  const [liveOpen, setLiveOpen] = useState(() => {
    try { return localStorage.getItem(LIVE_VIEW_KEY) === 'true' } catch { return false }
  })
  const [noData, setNoData] = useState(false)
  const [starting, setStarting] = useState(false)
  const [tickDataStatus, setTickDataStatus] = useState('')
  const [playing, setPlaying] = useState(false)
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(() => {
    try { return localStorage.getItem('fps_autosave_enabled_v1') !== 'false' } catch { return true }
  })
  const [moreCandlesMode, setMoreCandlesMode] = useState(() => {
    try { return localStorage.getItem(MORE_CANDLES_MODE_KEY) === 'true' } catch { return false }
  })
  const [speed, setSpeed] = useState<Speed>(30)
  const [range, setRange] = useState<[number, number] | null>(null)
  const [selectedStartTime, setSelectedStartTime] = useState<number | null>(null)
  const defaultStartTimeRef = useRef<number | null>(null)
  const [draft, setDraft] = useState<DraftOrder>(null)
  const [quickLot, setQuickLot] = useState(0.1)
  const [riskSizingEnabled, setRiskSizingEnabled] = useState(true)
  const [riskPercent, setRiskPercent] = useState(1)
  const quickStopDistance = 500
  const [bottomPanelCollapsed, setBottomPanelCollapsed] = useState(() => {
    try {
      return localStorage.getItem('fps_bottom_panel_collapsed') === 'true' ||
        localStorage.getItem(MORE_CANDLES_MODE_KEY) === 'true'
    } catch { return false }
  })
  const [bottomPanelHeight, setBottomPanelHeight] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('fps_bottom_panel_height'))
      if (Number.isFinite(saved) && saved > 0) return clampBottomPanelHeight(saved)
    } catch {
      // Panel preferences are optional when browser storage is unavailable.
    }
    return DEFAULT_BOTTOM_PANEL_HEIGHT
  })
  const [terminalTab, setTerminalTab] = useState<'positions' | 'account'>('positions')
  const [appTheme, setAppTheme] = useState<'light' | 'dark'>(() => {
    try { return localStorage.getItem('fps_app_theme_v1') === 'dark' ? 'dark' : 'light' } catch { return 'light' }
  })
  const [chartControlsHost, setChartControlsHost] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    document.documentElement.dataset.appTheme = appTheme
    try { localStorage.setItem('fps_app_theme_v1', appTheme) } catch { /* Theme preference is optional. */ }
  }, [appTheme])

  useEffect(() => {
    try { localStorage.setItem('fps_autosave_enabled_v1', String(autoSaveEnabled)) } catch { /* Auto-save preference is optional. */ }
  }, [autoSaveEnabled])

  useEffect(() => {
    try { localStorage.setItem(MORE_CANDLES_MODE_KEY, String(moreCandlesMode)) } catch { /* View preference is optional. */ }
  }, [moreCandlesMode])

  useEffect(() => {
    try {
      localStorage.setItem('fps_bottom_panel_collapsed', String(bottomPanelCollapsed))
    } catch {
      // Panel preferences are optional when browser storage is unavailable.
    }
  }, [bottomPanelCollapsed])

  useEffect(() => {
    try {
      localStorage.setItem('fps_bottom_panel_height', String(bottomPanelHeight))
    } catch {
      // Panel preferences are optional when browser storage is unavailable.
    }
  }, [bottomPanelHeight])

  // Remember whether the chart view was open so a refresh lands back on it.
  useEffect(() => {
    try { localStorage.setItem('fps_started_v1', String(started)) } catch { /* ignore */ }
  }, [started])

  // The live trading section is a separate view and survives a refresh too.
  useEffect(() => {
    try { localStorage.setItem(LIVE_VIEW_KEY, String(liveOpen)) } catch { /* ignore */ }
  }, [liveOpen])

  const handleToggleMoreCandlesMode = () => {
    if (moreCandlesMode) {
      let restoreCollapsed = false
      try {
        restoreCollapsed = localStorage.getItem(MORE_CANDLES_PREVIOUS_PANEL_KEY) === 'true'
        localStorage.removeItem(MORE_CANDLES_PREVIOUS_PANEL_KEY)
      } catch {
        // Restore to the expanded terminal when browser storage is unavailable.
      }
      setMoreCandlesMode(false)
      setBottomPanelCollapsed(restoreCollapsed)
      return
    }

    try { localStorage.setItem(MORE_CANDLES_PREVIOUS_PANEL_KEY, String(bottomPanelCollapsed)) } catch {
      // The compact view still works for this session without storage.
    }
    setBottomPanelCollapsed(true)
    setMoreCandlesMode(true)
  }

  const handleBottomPanelResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (bottomPanelCollapsed) return
    e.preventDefault()
    const startY = e.clientY
    const startHeight = bottomPanelHeight
    const onMove = (ev: PointerEvent) => {
      setBottomPanelHeight(clampBottomPanelHeight(startHeight + (startY - ev.clientY)))
    }
    const stop = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    document.body.style.cursor = 'row-resize'
    document.body.style.userSelect = 'none'
  }

  const entryEmaMetricsRef = useRef<EntryEmaMetrics | null>(null)
  const getEntryEmaMetrics = useCallback(() => entryEmaMetricsRef.current ?? undefined, [])
  const handleEntryEmaMetricsChange = useCallback((metrics: EntryEmaMetrics | null) => {
    entryEmaMetricsRef.current = metrics
  }, [])
  const account = useTradingAccount(engine, symbol, getEntryEmaMetrics)
  const workspace = useChartWorkspace()
  const accountPriceRef = useRef(account.price)
  accountPriceRef.current = account.price

  useEffect(() => {
    if (workspace.loadId === 0) return
    const activeAccount = account.accounts.find((item) => item.id === account.activeAccId)
    if (!activeAccount) return
    setSelectedStartTime(
      accountResumeTime(activeAccount) ?? defaultStartTimeRef.current ?? null,
    )
  }, [workspace.loadId, account.accounts, account.activeAccId, ready])

  useEffect(() => {
    let cancelled = false
    setReady(false)
    setNoData(false)
    setDraft(null)
    engine.pause()
    engine.setRealTickTape(null)
    engine.setSpread(SYMBOL_MAP[symbol].defaultSpread)
    loadSymbolBars(symbol).then(({ bars, intervalMs }) => {
      if (cancelled) return
      engine.setBars(bars, intervalMs)
      setRange(engine.getRange())
      setReady(true)
      if (bars.length) {
        // Keep a similar amount of initial context regardless of the source interval.
        const defaultContextBars = intervalMs === 60_000 ? 3_000 : 200
        const startIdx = Math.min(defaultContextBars, bars.length - 1)
        const defaultStart = bars[startIdx]?.time ?? bars[0].time
        defaultStartTimeRef.current = defaultStart
        setSelectedStartTime(defaultStart)
        engine.jumpTo(defaultStart)
      } else {
        setNoData(true)
      }
    }).catch((error: unknown) => {
      if (cancelled) return
      console.error(`Failed to load ${symbol} historical data`, error)
      setNoData(true)
      setReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [engine, symbol])

  useEffect(() => {
    let disposed = false
    const requestedDays = new Map<string, 'loading' | 'loaded' | 'missing'>()
    const ensureTape = (dayStartMs: number) => {
      if (engine.hasRealTickTape(dayStartMs)) return
      const day = new Date(dayStartMs).toISOString().slice(0, 10)
      const status = requestedDays.get(day)
      if (status === 'loading' || status === 'missing') return
      requestedDays.set(day, 'loading')
      loadTickTape(symbol, day)
        .then((tape) => {
          if (disposed) return
          if (tape) {
            engine.addRealTickTape(tape)
            requestedDays.set(day, 'loaded')
          } else {
            requestedDays.set(day, 'missing')
          }
        })
        .catch((error) => {
          if (disposed) return
          requestedDays.set(day, 'missing')
          console.error(`Failed to preload ${symbol} tick tape for ${day}`, error)
        })
    }

    const offTick = engine.onTick(({ simTime }) => {
      const dayStart = Math.floor(simTime / 86_400_000) * 86_400_000
      ensureTape(dayStart)
      let nextTradingDay = dayStart + 86_400_000
      while ([0, 6].includes(new Date(nextTradingDay).getUTCDay())) {
        nextTradingDay += 86_400_000
      }
      ensureTape(nextTradingDay)
    })
    return () => {
      disposed = true
      offTick()
    }
  }, [engine, symbol])

  useEffect(() => {
    return engine.onStateChange(() => {
      setPlaying(engine.isPlaying())
    })
  }, [engine])

  const handlePlayToggle = useCallback(() => {
    if (engine.isPlaying()) engine.pause()
    else engine.play()
  }, [engine])

  const handleAutoSaveToggle = useCallback(() => {
    setAutoSaveEnabled((enabled) => !enabled)
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!started) return
      if (e.code !== 'Space' || e.repeat) return
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (target?.isContentEditable || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return
      e.preventDefault()
      handlePlayToggle()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, started])

  const handleSpeedChange = useCallback((s: Speed) => {
    engine.setSpeed(s)
    setSpeed(s)
  }, [engine])

  const handleJump = useCallback((t: number) => {
    engine.pause()
    engine.jumpTo(t)
  }, [engine])

  // Starts a pending-order draft: a default trigger price offset from the
  // current market (away from it for a stop / toward it for a limit), shown
  // on the chart as a draggable line the user fine-tunes before confirming.
  const handleStartDraft = useCallback((
    side: Side,
    kind: DraftOrderKind,
    lot: number,
    entryOverride?: number,
    stopOverride?: number | null,
    takeProfitOverride?: number | null,
  ) => {
    const { mid } = accountPriceRef.current
    if (!mid) return
    engine.pause()
    const ref = mid
    const offset = ref * 0.001
    const goesUp = (side === 'buy') === (kind === 'stop')
    const price = entryOverride ?? (kind === 'market' ? ref : goesUp ? ref + offset : ref - offset)
    setDraft({ side, kind, lot, price, sl: stopOverride ?? null, tp: takeProfitOverride ?? null })
  }, [engine])

  const handleConfirmDraft = useCallback(() => {
    if (!draft) return
    const quote = accountPriceRef.current
    if (draft.kind !== 'market' && !isValidPendingTrigger(draft.side, draft.kind, draft.price, quote.mid, quote.mid)) return
    const lot = riskSizingEnabled
      ? calculateRiskLot(symbol, draft.side, draft.price, draft.sl ?? NaN, account.balance, riskPercent)
      : draft.lot
    if (lot == null) return
    if (draft.pendingOrderId != null) {
      const updated = account.modifyPendingOrder(draft.pendingOrderId, {
        triggerPrice: draft.price,
        lot,
        sl: draft.sl,
        tp: draft.tp,
      })
      if (!updated) return
    } else if (draft.kind === 'market') {
      account.openPosition(draft.side, lot, draft.sl, draft.tp)
    } else {
      account.placePendingOrder(draft.side, draft.kind, lot, draft.price, draft.sl, draft.tp)
    }
    setDraft(null)
  }, [account.balance, account.modifyPendingOrder, account.openPosition, account.placePendingOrder, draft, riskPercent, riskSizingEnabled, symbol])

  const handleCancelDraft = useCallback(() => setDraft(null), [])

  const draftLot = draft
    ? riskSizingEnabled
      ? calculateRiskLot(symbol, draft.side, draft.price, draft.sl ?? NaN, account.balance, riskPercent)
      : draft.lot
    : null
  const draftPriceValid = !draft || draft.kind === 'market'
    || isValidPendingTrigger(draft.side, draft.kind, draft.price, account.price.mid, account.price.mid)
  const canConfirmDraft = !!draft && draftLot != null && draftPriceValid

  const handleStartBacktest = async () => {
    if (starting) return
    const activeAccount = account.accounts.find((item) => item.id === account.activeAccId)
    const isResume = activeAccount?.backtestStartTime != null
    const startTime = isResume
      ? accountResumeTime(activeAccount) ?? activeAccount.backtestStartTime!
      : selectedStartTime
    if (startTime == null) return
    setStarting(true)
    const day = new Date(startTime).toISOString().slice(0, 10)
    try {
      const tape = await loadTickTape(symbol, day)
      engine.setRealTickTape(tape)
      setTickDataStatus(tape
        ? `${tape.count.toLocaleString()} Dukascopy ticks loaded for ${day}.`
        : `No prepared tick tape for ${day}; using the available candle data instead.`)
    } catch (error) {
      console.error(`Failed to load ${symbol} tick tape for ${day}`, error)
      engine.setRealTickTape(null)
      setTickDataStatus(`Tick data for ${day} could not be loaded; using the available candle data instead.`)
    }
    engine.jumpTo(startTime)
    if (!isResume) account.initializeBacktest(startTime)
    setSelectedStartTime(startTime)
    setStarted(true)
    setStarting(false)
  }

  // A refresh would otherwise always land on the dashboard. When the chart
  // view was open at load, replay the start flow once the bars are ready so
  // the session resumes from the progress the pagehide handler saved.
  const chartOpenOnLoadRef = useRef(started)
  const restoreDoneRef = useRef(false)
  useEffect(() => {
    if (!started || !ready || noData || !chartOpenOnLoadRef.current || restoreDoneRef.current) return
    restoreDoneRef.current = true
    void handleStartBacktest()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, ready, noData])

  const handleSelectAccount = (accountId: string) => {
    const target = account.accounts.find((item) => item.id === accountId)
    account.switchAccount(accountId)
    setSelectedStartTime(
      target
        ? accountResumeTime(target) ?? defaultStartTimeRef.current ?? null
        : defaultStartTimeRef.current,
    )
    setTickDataStatus('')
  }

  const handleCreateAccount = (name: string, balance?: number, leverage?: 500 | 1000) => {
    account.createAccount(name, balance, leverage)
    setSelectedStartTime(defaultStartTimeRef.current)
    setTickDataStatus('')
  }

  const handleSwitchAccountFromChart = (accountId: string) => {
    account.saveBacktestProgress(engine.getSimTime())
    engine.pause()
    setDraft(null)
    setStarted(false)
    handleSelectAccount(accountId)
  }

  const handleCreateAccountFromChart = (name: string, balance?: number, leverage?: 500 | 1000) => {
    account.saveBacktestProgress(engine.getSimTime())
    engine.pause()
    setDraft(null)
    setStarted(false)
    handleCreateAccount(name, balance, leverage)
  }

  const handleDeleteAccountFromChart = (accountId: string) => {
    const nextAccount = account.accounts.find((item) => item.id !== accountId)
    account.saveBacktestProgress(engine.getSimTime())
    engine.pause()
    setDraft(null)
    setStarted(false)
    if (account.activeAccId === accountId && nextAccount) {
      setSelectedStartTime(
        accountResumeTime(nextAccount) ?? defaultStartTimeRef.current,
      )
      setTickDataStatus('')
    }
    account.deleteAccount(accountId)
  }

  const handleSaveBacktestProgress = useCallback((simTime: number) => {
    account.saveBacktestProgress(simTime)
    void saveChartWorkspaceNow()
  }, [account.saveBacktestProgress])

  useEffect(() => {
    const saveProgressOnPageExit = () => {
      if (started) account.saveBacktestProgress(engine.getSimTime())
      void saveChartWorkspaceNow()
    }
    window.addEventListener('pagehide', saveProgressOnPageExit)
    return () => window.removeEventListener('pagehide', saveProgressOnPageExit)
  }, [account.saveBacktestProgress, engine, started])

  useEffect(() => {
    if (!started || !ready || !autoSaveEnabled) return
    const timer = window.setInterval(() => {
      account.saveBacktestProgress(engine.getSimTime())
    }, 5 * 60 * 1000)
    return () => window.clearInterval(timer)
  }, [account.saveBacktestProgress, autoSaveEnabled, engine, ready, started])

  const handleOpenDashboard = () => {
    account.saveBacktestProgress(engine.getSimTime())
    engine.pause()
    setDraft(null)
    setStarted(false)
  }

  // Live prices and demo-account trading run in their own view; the backtest
  // is paused and its progress saved so leaving and coming back is lossless.
  const handleOpenLive = () => {
    if (started) {
      account.saveBacktestProgress(engine.getSimTime())
      engine.pause()
      setDraft(null)
    }
    setLiveOpen(true)
  }

  // Single entry point for every draggable line on the chart (SL/TP on a
  // filled position, SL/TP on a pending order, or the draft's trigger/SL/TP).
  const handleOrderLineChange = useCallback((id: number, kind: 'sl' | 'tp' | 'trigger', price: number) => {
    if (id === DRAFT_ORDER_ID) {
      setDraft((current) => {
        if (!current) return current
        if (kind === 'trigger') return { ...current, price }
        if (kind === 'sl') return { ...current, sl: price }
        return { ...current, tp: price }
      })
      return
    }
    if (draft) return
    const pending = account.pendingOrders.find((order) => order.id === id)
    if (pending) {
      engine.pause()
      setDraft({
        side: pending.side,
        kind: pending.kind,
        lot: pending.lot,
        price: kind === 'trigger' ? price : pending.triggerPrice,
        sl: kind === 'sl' ? price : pending.sl,
        tp: kind === 'tp' ? price : pending.tp,
        pendingOrderId: pending.id,
      })
      return
    }
    if (kind === 'trigger') return
    const position = account.positions.find((item) => item.id === id)
    const newSl = kind === 'sl' ? price : (position?.sl ?? null)
    const newTp = kind === 'tp' ? price : (position?.tp ?? null)
    account.updateSlTp(id, newSl, newTp)
  }, [account.pendingOrders, account.positions, account.updateSlTp, draft, engine])

  const handleMarketOrder = useCallback((side: Side, manualLot: number, risk: { percent: number; stopDistance: number } | null) => {
    const quote = accountPriceRef.current
    const entry = quote.mid
    if (!entry) return false
    const stopDistance = risk ? risk.stopDistance * SYMBOL_MAP[symbol].pipSize : 0
    const stop = risk
      ? side === 'buy' ? entry - stopDistance : entry + stopDistance
      : null
    if (risk && (stop == null || !Number.isFinite(stop) || stop <= 0)) return false
    handleStartDraft(side, 'market', manualLot, entry, stop)
    return true
  }, [handleStartDraft, symbol])

  const handlePendingOrder = useCallback((side: Side, kind: OrderKind, manualLot: number, risk: { percent: number; stopDistance: number } | null) => {
    const quote = accountPriceRef.current
    const referencePrice = quote.mid
    if (!referencePrice) return false
    const offset = referencePrice * 0.001
    const goesUp = (side === 'buy') === (kind === 'stop')
    const price = goesUp ? referencePrice + offset : referencePrice - offset
    if (!isValidPendingTrigger(side, kind, price, quote.mid, quote.mid)) return false
    const stopDistance = risk ? risk.stopDistance * SYMBOL_MAP[symbol].pipSize : 0
    const stop = risk
      ? side === 'buy' ? price - stopDistance : price + stopDistance
      : null
    if (risk && (stop == null || !Number.isFinite(stop) || stop <= 0)) return false
    handleStartDraft(side, kind, manualLot, price, stop)
    return true
  }, [handleStartDraft, symbol])

  const activeBacktestAccount = account.accounts.find((item) => item.id === account.activeAccId)
  const hasChosenBacktestStart = activeBacktestAccount?.backtestStartTime != null
  const dashboardStartTime = hasChosenBacktestStart && activeBacktestAccount
    ? accountResumeTime(activeBacktestAccount) ?? selectedStartTime
    : selectedStartTime

  if (liveOpen) {
    return (
      <LiveTrading
        appTheme={appTheme}
        onAppThemeToggle={() => setAppTheme((theme) => (theme === 'dark' ? 'light' : 'dark'))}
        onExit={() => setLiveOpen(false)}
      />
    )
  }

  if (!started) {
    return (
      <Dashboard
        accounts={account.accounts}
        activeAccId={account.activeAccId}
        onSelectAccount={handleSelectAccount}
        onCreateAccount={handleCreateAccount}
        onDeleteAccount={account.deleteAccount}
        onOpenLive={handleOpenLive}
        symbol={symbol}
        onSymbolChange={setSymbol}
        range={range}
        startTime={dashboardStartTime}
        dateLocked={hasChosenBacktestStart}
        initialStartTime={activeBacktestAccount?.backtestStartTime ?? null}
        onStartTimeChange={(time) => {
          setSelectedStartTime(time)
          setTickDataStatus('')
        }}
        dataReady={ready && !noData}
        dataError={noData}
        starting={starting}
        tickDataStatus={tickDataStatus}
        onStart={handleStartBacktest}
        appTheme={appTheme}
        onAppThemeToggle={() => setAppTheme((theme) => theme === 'dark' ? 'light' : 'dark')}
      />
    )
  }

  return (
    <div className="app">
      <TopBar
        symbol={symbol}

        isRealData={account.price.isRealData}
        tickDataStatus={tickDataStatus}
        onSymbolChange={setSymbol}
        onOpenDashboard={handleOpenDashboard}
        onOpenLive={handleOpenLive}
        controlsHostRef={setChartControlsHost}
        appTheme={appTheme}
        onAppThemeToggle={() => setAppTheme((theme) => theme === 'dark' ? 'light' : 'dark')}
      />

      {account.stopOutAlert && (
        <div className="alert-banner">
          {account.stopOutAlert}
          <button className="btn btn-tiny btn-secondary" onClick={account.dismissStopOutAlert}>
            Close
          </button>
        </div>
      )}

      <div className="main-grid">
        <div className="chart-area">
          {!ready && <div className="loading">Loading data for {symbol}...</div>}
          {ready && noData && (
            <div className="loading">No data available for {symbol} — currently downloading, please check back later.</div>
          )}
          <PriceChart
            engine={engine}
            controlsHost={chartControlsHost}
            playing={playing}
            speed={speed}
            onPlayToggle={handlePlayToggle}
            onSpeedChange={handleSpeedChange}
            onJump={handleJump}
            onSaveProgress={handleSaveBacktestProgress}
            autoSaveEnabled={autoSaveEnabled}
            onAutoSaveToggle={handleAutoSaveToggle}
            moreCandlesMode={moreCandlesMode}
            onToggleMoreCandlesMode={handleToggleMoreCandlesMode}
            symbol={symbol}
            profileId={account.activeAccId}
            positions={account.positions}
            pendingOrders={account.pendingOrders}
            history={account.history}
            draft={draft}
            draftPriceValid={draftPriceValid}
            onCancelPending={account.cancelPendingOrder}
            onClosePosition={(id) => account.closePosition(id, 'manual')}
            onHalfClosePosition={account.closePositionHalf}
            onRiskFreePosition={account.makePositionRiskFree}
            onOrderLineChange={handleOrderLineChange}
            quickLot={quickLot}
            onQuickLotChange={setQuickLot}
            riskSizingEnabled={riskSizingEnabled}
            riskPercent={riskPercent}
            quickStopDistance={quickStopDistance}
            onRiskSizingChange={setRiskSizingEnabled}
            onRiskPercentChange={setRiskPercent}

            draftLot={draftLot}
            canConfirmDraft={canConfirmDraft}
            onConfirmDraft={handleConfirmDraft}
            onCancelDraft={handleCancelDraft}
            onMarketOrder={handleMarketOrder}
            onPendingOrder={handlePendingOrder}
            onEntryEmaMetricsChange={handleEntryEmaMetricsChange}
          />
        </div>

      </div>

      <div
        className={`bottom-panel ${bottomPanelCollapsed ? 'bottom-panel-collapsed' : ''}`}
        style={bottomPanelCollapsed ? undefined : { height: bottomPanelHeight }}
      >
        {!bottomPanelCollapsed && (
          <div
            className="bottom-panel-resize"
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize trade terminal"
            title="Drag to resize · double-click to reset"
            onPointerDown={handleBottomPanelResizeStart}
            onDoubleClick={() => setBottomPanelHeight(DEFAULT_BOTTOM_PANEL_HEIGHT)}
          />
        )}
        <div className="layout-panel-header bottom-panel-header">
          <span>Trade Terminal</span>
          <div className="terminal-summary" aria-label="Account summary">
            <span>Balance: <b>${account.balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b></span>
            <span>
              Open profit/loss:{' '}
              <b className={account.floatingPnl >= 0 ? 'pnl-pos' : 'pnl-neg'}>
                {account.floatingPnl >= 0 ? '+' : '−'}${Math.abs(account.floatingPnl).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </b>
            </span>
          </div>
          <div className="terminal-tabs" role="tablist" aria-label="Trade terminal panels">
            <button
              className={`terminal-tab-button ${terminalTab === 'positions' ? 'terminal-tab-button-active' : ''}`}
              role="tab"
              aria-selected={terminalTab === 'positions'}
              onClick={() => setTerminalTab('positions')}
            >
              Positions
            </button>
            <button
              className={`terminal-tab-button ${terminalTab === 'account' ? 'terminal-tab-button-active' : ''}`}
              role="tab"
              aria-selected={terminalTab === 'account'}
              onClick={() => setTerminalTab('account')}
            >
              Account &amp; Trading
            </button>
          </div>
          <button
            onClick={() => setBottomPanelCollapsed((collapsed) => !collapsed)}
            title={bottomPanelCollapsed ? 'Expand trade terminal' : 'Collapse trade terminal'}
            aria-label={bottomPanelCollapsed ? 'Expand trade terminal' : 'Collapse trade terminal'}
          >
            {bottomPanelCollapsed ? '⌃' : '⌄'}
          </button>
        </div>
        {!bottomPanelCollapsed && (
          <div className="bottom-panel-content">
            {terminalTab === 'positions' ? (
              <PositionsPanel
                positions={account.positions}
                pendingOrders={account.pendingOrders}
                history={account.history}
                priceBySymbol={account.priceBySymbol}
                onClose={(id) => account.closePosition(id, 'manual')}
                onHalfClose={account.closePositionHalf}
                onRiskFree={account.makePositionRiskFree}
                simTime={engine.getSimTime()}
                onCancelPending={account.cancelPendingOrder}
                onDeleteHistory={account.deleteHistoryTrade}
              />
            ) : (
              <div className="account-trading-content">
                <div className="account-trading-account">
                  <AccountPanel
                    accounts={account.accounts}
                    activeAccId={account.activeAccId}
                    onSwitchAccount={handleSwitchAccountFromChart}
                    onCreateAccount={handleCreateAccountFromChart}
                    onDeleteAccount={handleDeleteAccountFromChart}
                    balance={account.balance}
                    equity={account.equity}
                    usedMargin={account.usedMargin}
                    freeMargin={account.freeMargin}
                    marginLevel={account.marginLevel}
                    floatingPnl={account.floatingPnl}
                    onReset={account.resetAccount}
                  />
                </div>
                <div className="account-trading-order">
                  <OrderTicket
                    symbol={symbol}
                    bid={account.price.bid}
                    ask={account.price.ask}
                    balance={account.balance}
                    riskSizingEnabled={riskSizingEnabled}
                    riskPercent={riskPercent}
                    onRiskSizingChange={setRiskSizingEnabled}
                    onRiskPercentChange={setRiskPercent}
                    leverage={account.leverage}
                    freeMargin={account.freeMargin}
                    draft={draft}
                    onStartDraft={handleStartDraft}
                    onConfirmDraft={handleConfirmDraft}
                    onCancelDraft={handleCancelDraft}
                    canConfirmDraft={canConfirmDraft}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
