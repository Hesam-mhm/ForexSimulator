import { useCallback, useEffect, useRef, useState } from 'react'
import type { PriceEngine } from '../engine/priceEngine'
import type { AccountProfile, ClosedTrade, EntryEmaMetrics, OrderKind, PendingOrder, Position, Side } from '../types'
import { SYMBOL_MAP, type SymbolId } from '../symbols'
import {
  updateChartWorkspace,
  useChartWorkspace,
} from '../components/chartWorkspace'

export const STARTING_BALANCE = 10000
const STOP_OUT_LEVEL = 40 // % margin level -> forced liquidation
const STORAGE_KEY = 'fps_accounts_v1'
const ACTIVE_ACC_KEY = 'fps_active_acc_id_v1'

export type Leverage = 500 | 1000
export type PriceQuote = { bid: number; ask: number; mid?: number }

function maxEntityId(acc: AccountProfile): number {
  return Math.max(
    0,
    ...acc.positions.map((p) => p.id),
    ...acc.pendingOrders.map((o) => o.id),
    ...acc.history.map((h) => h.id),
  )
}

/** Older builds restarted the id counter at 1 on every page load, so history
 *  rows could share ids — and with `key={trade.id}` React then rendered the
 *  same trade twice (doubled boxes that drifted apart while panning). Keep the
 *  first occurrence of every id and hand later duplicates a fresh one. */
function repairAccountIds(acc: AccountProfile): AccountProfile {
  const seen = new Set<number>()
  const idMap = new Map<number, number>()
  let next = 1
  const claim = (id: number): number => {
    if (Number.isInteger(id) && id > 0 && !seen.has(id)) {
      seen.add(id)
      return id
    }
    while (seen.has(next)) next += 1
    const repaired = next++
    seen.add(repaired)
    return repaired
  }
  const positions = acc.positions.map((position) => {
    const id = claim(position.id)
    if (!idMap.has(position.id)) idMap.set(position.id, id)
    return { ...position, id }
  })
  const pendingOrders = acc.pendingOrders.map((order) => {
    const id = claim(order.id)
    if (!idMap.has(order.id)) idMap.set(order.id, id)
    return { ...order, id }
  })
  const history = acc.history.map((trade) => {
    const id = claim(trade.id)
    if (!idMap.has(trade.id)) idMap.set(trade.id, id)
    return { ...trade, id }
  }).map((trade) => trade.positionId == null
    ? trade
    : { ...trade, positionId: idMap.get(trade.positionId) ?? trade.positionId })
  return { ...acc, positions, pendingOrders, history }
}

function loadAccounts(): AccountProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const arr = JSON.parse(raw)
      if (Array.isArray(arr) && arr.length > 0) return arr.map(repairAccountIds)
    }
  } catch (e) {
    console.error('Failed to load accounts', e)
  }
  const defaultAcc: AccountProfile = {
    id: 'default',
    name: 'Account 1',
    balance: STARTING_BALANCE,
    initialBalance: STARTING_BALANCE,
    leverage: 500,
    createdAt: Date.now(),
    positions: [],
    pendingOrders: [],
    history: [],
  }
  return [defaultAcc]
}

function saveAccounts(accounts: AccountProfile[], activeAccountId: string) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(accounts))
    localStorage.setItem(ACTIVE_ACC_KEY, activeAccountId)
  } catch (e) {
    console.error('Failed to save accounts', e)
  }
}

export function positionPnl(p: Position, quote: PriceQuote) {
  const spec = SYMBOL_MAP[p.symbol]
  const closePrice = quote.mid ?? (quote.bid + quote.ask) / 2
  const dir = p.side === 'buy' ? 1 : -1
  const raw = (closePrice - p.openPrice) * dir * p.lot * spec.contractSize
  // USD-base pairs (USDJPY, USDCAD) settle P/L in the quote currency — convert
  // to the account's USD terms by dividing by the current rate.
  return spec.quoteIsUsd ? raw : raw / closePrice
}

export function marginForLot(symbol: SymbolId, lot: number, price: number, leverage: Leverage) {
  const spec = SYMBOL_MAP[symbol]
  const notionalUsd = spec.quoteIsUsd ? spec.contractSize * lot * price : spec.contractSize * lot
  return notionalUsd / leverage
}

/** Round down to the broker's 0.01-lot step so calculated risk does not exceed budget. */
export function calculateRiskLot(
  symbol: SymbolId,
  side: Side,
  entryPrice: number,
  stopPrice: number,
  balance: number,
  riskPercent: number,
): number | null {
  if (![entryPrice, stopPrice, balance, riskPercent].every(Number.isFinite) || entryPrice <= 0 || stopPrice <= 0 || balance <= 0 || riskPercent <= 0) return null
  if ((side === 'buy' && stopPrice >= entryPrice) || (side === 'sell' && stopPrice <= entryPrice)) return null

  const spec = SYMBOL_MAP[symbol]
  const stopDistancePips = Math.abs(entryPrice - stopPrice) / spec.pipSize
  const pipValuePerLot = spec.pipSize * spec.contractSize / (spec.quoteIsUsd ? 1 : stopPrice)
  const lossPerLot = stopDistancePips * pipValuePerLot
  if (!Number.isFinite(lossPerLot) || lossPerLot <= 0) return null
  const rawLot = (balance * riskPercent / 100) / lossPerLot
  const lot = Math.min(50, Math.floor((rawLot + Number.EPSILON) * 100) / 100)
  return lot >= 0.01 ? lot : null
}

/** A pending order fills once price trades through its trigger — stops chase a
 *  breakout (buy above / sell below current price), limits wait for a pullback
 *  (buy below / sell above current price). */
function pendingOrderHit(o: PendingOrder, bid: number, ask: number): boolean {
  if (o.side === 'buy') {
    return o.kind === 'stop' ? ask >= o.triggerPrice : ask <= o.triggerPrice
  }
  return o.kind === 'stop' ? bid <= o.triggerPrice : bid >= o.triggerPrice
}

export function useTradingAccount(
  engine: PriceEngine,
  activeSymbol: SymbolId,
  getEntryEmaMetrics: () => EntryEmaMetrics | undefined = () => undefined,
) {
  const workspace = useChartWorkspace()
  const [accounts, setAccounts] = useState<AccountProfile[]>(loadAccounts)
  const [activeAccId, setActiveAccId] = useState<string>(() => {
    const saved = localStorage.getItem(ACTIVE_ACC_KEY)
    const initial = loadAccounts()
    if (saved && initial.some((a) => a.id === saved)) return saved
    return initial[0]?.id || 'default'
  })
  const accountsRef = useRef(accounts)
  const activeAccIdRef = useRef(activeAccId)
  const handledWorkspaceLoadId = useRef(0)

  const persistAccounts = useCallback((next: AccountProfile[], nextActiveId = activeAccIdRef.current) => {
    accountsRef.current = next
    activeAccIdRef.current = nextActiveId
    saveAccounts(next, nextActiveId)
    updateChartWorkspace({ accounts: next, activeAccountId: nextActiveId })
  }, [])

  const commitAccounts = useCallback((next: AccountProfile[], nextActiveId = activeAccIdRef.current) => {
    persistAccounts(next, nextActiveId)
    setAccounts(next)
    setActiveAccId(nextActiveId)
  }, [persistAccounts])

  const currentAcc = accounts.find((a) => a.id === activeAccId) || accounts[0]

  const [balance, setBalance] = useState(currentAcc.balance)
  const [leverage, setLeverageState] = useState<Leverage>(currentAcc.leverage)
  const [positions, setPositions] = useState<Position[]>(currentAcc.positions)
  const [pendingOrders, setPendingOrders] = useState<PendingOrder[]>(currentAcc.pendingOrders)
  const [history, setHistory] = useState<ClosedTrade[]>(currentAcc.history)
  const [price, setPrice] = useState({ bid: 0, ask: 0, mid: 0, newsSpike: false, isRealData: false })
  const [stopOutAlert, setStopOutAlert] = useState<string | null>(null)

  const positionsRef = useRef<Position[]>(currentAcc.positions)
  const pendingOrdersRef = useRef<PendingOrder[]>(currentAcc.pendingOrders)
  const historyRef = useRef<ClosedTrade[]>(currentAcc.history)
  const priceBySymbolRef = useRef<Partial<Record<SymbolId, PriceQuote>>>({})
  const activeSymbolRef = useRef(activeSymbol)
  const balanceRef = useRef(currentAcc.balance)
  const leverageRef = useRef<Leverage>(currentAcc.leverage)
  // Seed above every id already stored for this account — starting at 1 on
  // each load made the first closed trade collide with older history rows.
  const nextId = useRef(maxEntityId(currentAcc) + 1)
  const lastUiUpdate = useRef(0)
  const lastSimTimeRef = useRef<number | null>(null)

  const applyAccountState = useCallback((target: AccountProfile) => {
    setBalance(target.balance)
    balanceRef.current = target.balance
    setLeverageState(target.leverage)
    leverageRef.current = target.leverage
    setPositions(target.positions)
    positionsRef.current = target.positions
    setPendingOrders(target.pendingOrders)
    pendingOrdersRef.current = target.pendingOrders
    setHistory(target.history)
    historyRef.current = target.history
    nextId.current = maxEntityId(target) + 1
    lastSimTimeRef.current = target.lastSimTime ?? null
    setStopOutAlert(null)
  }, [])

  useEffect(() => {
    if (workspace.loadId === 0 || !workspace.data || handledWorkspaceLoadId.current === workspace.loadId) return
    handledWorkspaceLoadId.current = workspace.loadId
    const loadedAccounts = workspace.data.accounts.map(repairAccountIds)
    if (!loadedAccounts.length) return
    const requestedActiveId = workspace.data.activeAccountId
    const loadedActiveId = loadedAccounts.some((account) => account.id === requestedActiveId)
      ? requestedActiveId
      : loadedAccounts[0].id
    const target = loadedAccounts.find((account) => account.id === loadedActiveId) ?? loadedAccounts[0]
    accountsRef.current = loadedAccounts
    activeAccIdRef.current = target.id
    setAccounts(loadedAccounts)
    setActiveAccId(target.id)
    applyAccountState(target)
    persistAccounts(loadedAccounts, target.id)
  }, [workspace.loadId, workspace.data, applyAccountState, persistAccounts])

  // Switch active account
  const switchAccount = useCallback((accId: string) => {
    const target = accountsRef.current.find((a) => a.id === accId)
    if (!target) return
    activeAccIdRef.current = accId
    setActiveAccId(accId)
    persistAccounts(accountsRef.current, accId)
    applyAccountState(target)
  }, [applyAccountState, persistAccounts])

  // Save current account state whenever it changes
  const persistCurrentAccount = useCallback(() => {
    const activeId = activeAccIdRef.current
    const updated = accountsRef.current.map((acc) => acc.id === activeId
      ? {
          ...acc,
          balance: balanceRef.current,
          leverage: leverageRef.current,
          positions: positionsRef.current,
          pendingOrders: pendingOrdersRef.current,
          history: historyRef.current,
        }
      : acc,
    )
    commitAccounts(updated, activeId)
  }, [commitAccounts])

  const createAccount = useCallback((name: string, initialBalance = STARTING_BALANCE, accLeverage: Leverage = 500) => {
    const existingAccounts = accountsRef.current
    const newId = 'acc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)
    const newProfile: AccountProfile = {
      id: newId,
      name: name.trim() || `Account ${existingAccounts.length + 1}`,
      balance: initialBalance,
      initialBalance: initialBalance,
      leverage: accLeverage,
      createdAt: Date.now(),
      positions: [],
      pendingOrders: [],
      history: [],
    }
    commitAccounts([...existingAccounts, newProfile], newId)
    applyAccountState(newProfile)
  }, [applyAccountState, commitAccounts])

  const deleteAccount = useCallback((accId: string) => {
    const existingAccounts = accountsRef.current
    if (existingAccounts.length <= 1) return // Keep at least one account
    const filtered = existingAccounts.filter((account) => account.id !== accId)
    if (filtered.length === existingAccounts.length) return
    const wasActive = activeAccIdRef.current === accId
    const nextActiveId = wasActive ? filtered[0].id : activeAccIdRef.current
    commitAccounts(filtered, nextActiveId)
    if (wasActive) {
      const target = filtered.find((account) => account.id === nextActiveId) ?? filtered[0]
      applyAccountState(target)
    }
  }, [applyAccountState, commitAccounts])


  useEffect(() => {
    activeSymbolRef.current = activeSymbol
    setPrice({ bid: 0, ask: 0, mid: 0, newsSpike: false, isRealData: false })
  }, [activeSymbol])

  useEffect(() => {
    positionsRef.current = positions
  }, [positions])
  useEffect(() => {
    pendingOrdersRef.current = pendingOrders
  }, [pendingOrders])
  useEffect(() => {
    historyRef.current = history
  }, [history])
  useEffect(() => {
    balanceRef.current = balance
  }, [balance])

  const quoteFor = (symbol: SymbolId): PriceQuote => priceBySymbolRef.current[symbol] ?? { bid: 0, ask: 0, mid: 0 }

  const closePosition = useCallback(
    (id: number, reason: ClosedTrade['reason']) => {
      const pos = positionsRef.current.find((p) => p.id === id)
      if (!pos) return
      const quote = quoteFor(pos.symbol)
      const closePrice = quote.mid ?? (quote.bid + quote.ask) / 2
      const pnl = positionPnl(pos, quote)
      const trade: ClosedTrade = {
        ...pos,
        closePrice,
        closeTime: engine.getSimTime(),
        pnl,
        reason,
      }
      positionsRef.current = positionsRef.current.filter((p) => p.id !== id)
      setPositions(positionsRef.current)
      historyRef.current = [trade, ...historyRef.current]
      setHistory(historyRef.current)
      balanceRef.current += pnl
      setBalance(balanceRef.current)
      persistCurrentAccount()
    },
    [engine, persistCurrentAccount],
  )

  const closePositionHalf = useCallback((id: number) => {
    const pos = positionsRef.current.find((item) => item.id === id)
    if (!pos) return false
    const closeLot = Math.floor((pos.lot / 2 + Number.EPSILON) * 100) / 100
    const remainingLot = Math.round((pos.lot - closeLot) * 100) / 100
    if (closeLot < 0.01 || remainingLot < 0.01) return false

    const quote = quoteFor(pos.symbol)
    const closePrice = quote.mid ?? (quote.bid + quote.ask) / 2
    const partialPosition = { ...pos, lot: closeLot }
    const trade: ClosedTrade = {
      ...partialPosition,
      id: nextId.current++,
      positionId: pos.id,
      closePrice,
      closeTime: engine.getSimTime(),
      pnl: positionPnl(partialPosition, quote),
      reason: 'manual',
    }
    positionsRef.current = positionsRef.current.map((item) =>
      item.id === id ? { ...item, lot: remainingLot } : item,
    )
    setPositions(positionsRef.current)
    historyRef.current = [trade, ...historyRef.current]
    setHistory(historyRef.current)
    balanceRef.current += trade.pnl
    setBalance(balanceRef.current)
    persistCurrentAccount()
    return true
  }, [engine, persistCurrentAccount])

  const makePositionRiskFree = useCallback((id: number) => {
    const pos = positionsRef.current.find((item) => item.id === id)
    if (!pos) return false
    positionsRef.current = positionsRef.current.map((item) =>
      item.id === id ? { ...item, sl: item.openPrice, initialRiskDistance: item.initialRiskDistance ?? (item.sl == null ? undefined : Math.abs(item.openPrice - item.sl)) } : item,
    )
    setPositions(positionsRef.current)
    persistCurrentAccount()
    return true
  }, [persistCurrentAccount])

  const openPosition = useCallback(
    (side: Side, lot: number, sl: number | null, tp: number | null) => {
      const symbol = activeSymbolRef.current
      const quote = quoteFor(symbol)
      const openPrice = quote.mid ?? (quote.bid + quote.ask) / 2
      if (!Number.isFinite(openPrice) || openPrice <= 0) return
      const pos: Position = {
        id: nextId.current++,
        symbol,
        side,
        lot,
        openPrice,
        openTime: engine.getSimTime(),
        sl,
        tp,
        initialRiskDistance: sl == null ? undefined : Math.abs(openPrice - sl),
        entryEmaMetrics: getEntryEmaMetrics(),
      }
      positionsRef.current = [...positionsRef.current, pos]
      setPositions(positionsRef.current)
      persistCurrentAccount()
    },
    [engine, getEntryEmaMetrics, persistCurrentAccount],
  )

  const placePendingOrder = useCallback(
    (side: Side, kind: OrderKind, lot: number, triggerPrice: number, sl: number | null, tp: number | null) => {
      const order: PendingOrder = {
        id: nextId.current++,
        symbol: activeSymbolRef.current,
        side,
        kind,
        lot,
        triggerPrice,
        sl,
        tp,
        createdTime: engine.getSimTime(),
      }
      pendingOrdersRef.current = [...pendingOrdersRef.current, order]
      setPendingOrders(pendingOrdersRef.current)
      persistCurrentAccount()
    },
    [engine, persistCurrentAccount],
  )

  const cancelPendingOrder = useCallback((id: number) => {
    pendingOrdersRef.current = pendingOrdersRef.current.filter((o) => o.id !== id)
    setPendingOrders(pendingOrdersRef.current)
    persistCurrentAccount()
  }, [persistCurrentAccount])

  // Removing a closed trade must also undo its realized P/L on the balance,
  // otherwise every derived number (equity, starting equity, return %, equity
  // curve, drawdown) would shift as if the trade never counted.
  const deleteHistoryTrade = useCallback((id: number) => {
    const trade = historyRef.current.find((t) => t.id === id)
    if (!trade) return
    historyRef.current = historyRef.current.filter((t) => t.id !== id)
    setHistory(historyRef.current)
    balanceRef.current -= trade.pnl
    setBalance(balanceRef.current)
    persistCurrentAccount()
  }, [persistCurrentAccount])

  const updatePendingTrigger = useCallback((id: number, triggerPrice: number) => {
    pendingOrdersRef.current = pendingOrdersRef.current.map((o) =>
      o.id === id ? { ...o, triggerPrice } : o,
    )
    setPendingOrders(pendingOrdersRef.current)
    persistCurrentAccount()
  }, [persistCurrentAccount])

  const modifyPendingOrder = useCallback((
    id: number,
    changes: Pick<PendingOrder, 'triggerPrice' | 'lot' | 'sl' | 'tp'>,
  ) => {
    if (!pendingOrdersRef.current.some((order) => order.id === id)) return false
    pendingOrdersRef.current = pendingOrdersRef.current.map((order) =>
      order.id === id ? { ...order, ...changes } : order,
    )
    setPendingOrders(pendingOrdersRef.current)
    persistCurrentAccount()
    return true
  }, [persistCurrentAccount])

  // shared by both open positions and pending orders — the id namespace is a
  // single counter, so looking in one list then the other is unambiguous
  const updateSlTp = useCallback((id: number, sl: number | null, tp: number | null) => {
    if (positionsRef.current.some((p) => p.id === id)) {
      positionsRef.current = positionsRef.current.map((p) => (p.id === id ? {
        ...p,
        sl,
        tp,
        initialRiskDistance: p.initialRiskDistance ?? (p.sl == null ? (sl == null ? undefined : Math.abs(p.openPrice - sl)) : Math.abs(p.openPrice - p.sl)),
      } : p))
      setPositions(positionsRef.current)
      persistCurrentAccount()
      return
    }
    if (pendingOrdersRef.current.some((o) => o.id === id)) {
      pendingOrdersRef.current = pendingOrdersRef.current.map((o) => (o.id === id ? { ...o, sl, tp } : o))
      setPendingOrders(pendingOrdersRef.current)
      persistCurrentAccount()
    }
  }, [persistCurrentAccount])

  useEffect(() => {
    const off = engine.onTick(({ simTime, bid, ask, mid, newsSpike, isRealData }) => {
      const symbol = activeSymbolRef.current
      priceBySymbolRef.current[symbol] = { bid, ask, mid }

      const previousSimTime = lastSimTimeRef.current
      lastSimTimeRef.current = simTime
      // Engine rewinds emit only the destination tick, so reverse realized trades after this time.
      if (previousSimTime != null && simTime < previousSimTime) {
        const closedAfterTarget = historyRef.current.filter((trade) => trade.closeTime > simTime)
        const restoredByPosition = new Map<number, Position>()
        for (const position of positionsRef.current) {
          if (position.openTime <= simTime) restoredByPosition.set(position.id, { ...position })
        }
        for (const trade of closedAfterTarget) {
          if (trade.openTime > simTime) continue
          const positionId = trade.positionId ?? trade.id
          const { closePrice: _closePrice, closeTime: _closeTime, pnl: _pnl, reason: _reason, positionId: _positionId, ...closedPosition } = trade
          const existing = restoredByPosition.get(positionId)
          restoredByPosition.set(positionId, existing
            ? { ...existing, lot: Math.round((existing.lot + trade.lot) * 100) / 100 }
            : { ...closedPosition, id: positionId })
        }
        positionsRef.current = [...restoredByPosition.values()]
        pendingOrdersRef.current = pendingOrdersRef.current.filter((order) => order.createdTime <= simTime)
        historyRef.current = historyRef.current.filter((trade) => trade.closeTime <= simTime)
        balanceRef.current -= closedAfterTarget.reduce((total, trade) => total + trade.pnl, 0)

        setPositions(positionsRef.current)
        setPendingOrders(pendingOrdersRef.current)
        setHistory(historyRef.current)
        setBalance(balanceRef.current)
        setPrice({ bid, ask, mid, newsSpike, isRealData })
        setStopOutAlert(null)
        persistCurrentAccount()
        return
      }

      // pending orders for the live symbol — fill at the trigger price (no
      // slippage modeled) and hand the id straight to the new position
      let pendingChanged = false
      let positionsChanged = false
      for (const o of pendingOrdersRef.current) {
        if (o.symbol !== symbol) continue
        if (!pendingOrderHit(o, mid, mid)) continue
        const pos: Position = {
          id: o.id,
          symbol: o.symbol,
          side: o.side,
          lot: o.lot,
          openPrice: o.triggerPrice,
          openTime: engine.getSimTime(),
          sl: o.sl,
          tp: o.tp,
          initialRiskDistance: o.sl == null ? undefined : Math.abs(o.triggerPrice - o.sl),
          entryEmaMetrics: getEntryEmaMetrics(),
        }
        positionsRef.current = [...positionsRef.current, pos]
        pendingOrdersRef.current = pendingOrdersRef.current.filter((p) => p.id !== o.id)
        positionsChanged = true
        pendingChanged = true
      }
      if (pendingChanged) setPendingOrders(pendingOrdersRef.current)
      if (positionsChanged) setPositions(positionsRef.current)
      if (pendingChanged) persistCurrentAccount()

      // SL/TP checks every tick — only meaningful for positions in the symbol
      // that's actually receiving live ticks right now
      for (const p of positionsRef.current) {
        if (p.symbol !== symbol) continue
        const curClose = mid
        if (p.side === 'buy') {
          if (p.sl != null && curClose <= p.sl) {
            closePosition(p.id, 'sl')
            continue
          }
          if (p.tp != null && curClose >= p.tp) {
            closePosition(p.id, 'tp')
            continue
          }
        } else {
          if (p.sl != null && curClose >= p.sl) {
            closePosition(p.id, 'sl')
            continue
          }
          if (p.tp != null && curClose <= p.tp) {
            closePosition(p.id, 'tp')
            continue
          }
        }
      }

      // margin / stop-out check across all open positions, using each one's
      // own last-known price (only `symbol`'s is fresh this tick)
      if (positionsRef.current.length) {
        let usedMargin = 0
        let floatingPnl = 0
        for (const p of positionsRef.current) {
          usedMargin += marginForLot(p.symbol, p.lot, p.openPrice, leverage)
          floatingPnl += positionPnl(p, quoteFor(p.symbol))
        }
        const equity = balanceRef.current + floatingPnl
        const marginLevel = usedMargin > 0 ? (equity / usedMargin) * 100 : Infinity
        if (marginLevel < STOP_OUT_LEVEL) {
          const ids = positionsRef.current.map((p) => p.id)
          ids.forEach((id) => closePosition(id, 'stopout'))
          setStopOutAlert(
            `Stop out: margin level below ${STOP_OUT_LEVEL}% — all positions were automatically closed.`,
          )
        }
      }

      const now = performance.now()
      if (now - lastUiUpdate.current > 100) {
        lastUiUpdate.current = now
        setPrice({ bid, ask, mid, newsSpike, isRealData })
      }
    })
    return off
  }, [engine, leverage, closePosition, getEntryEmaMetrics, persistCurrentAccount])

  const usedMargin = positions.reduce((s, p) => s + marginForLot(p.symbol, p.lot, p.openPrice, leverage), 0)
  const floatingPnl = positions.reduce((s, p) => s + positionPnl(p, quoteFor(p.symbol)), 0)
  const equity = balance + floatingPnl
  const freeMargin = equity - usedMargin
  const marginLevel = usedMargin > 0 ? (equity / usedMargin) * 100 : null

  const initializeBacktest = useCallback((startTime: number) => {
    if (!Number.isFinite(startTime)) return
    const activeId = activeAccIdRef.current
    let changed = false
    const next = accountsRef.current.map((acc) => {
      if (acc.id !== activeId || acc.backtestStartTime != null) return acc
      changed = true
      return { ...acc, backtestStartTime: startTime, lastSimTime: startTime }
    })
    if (!changed) return
    lastSimTimeRef.current = startTime
    commitAccounts(next, activeId)
  }, [commitAccounts])

  const saveBacktestProgress = useCallback((simTime: number) => {
    if (!Number.isFinite(simTime)) return
    const activeId = activeAccIdRef.current
    let changed = false
    const next = accountsRef.current.map((acc) => {
      if (acc.id !== activeId) return acc
      changed = true
      return {
        ...acc,
        backtestStartTime: acc.backtestStartTime ?? simTime,
        lastSimTime: simTime,
      }
    })
    if (!changed) return
    lastSimTimeRef.current = simTime
    commitAccounts(next, activeId)
  }, [commitAccounts])

  const resetAccount = useCallback((newBalance = STARTING_BALANCE) => {
    balanceRef.current = newBalance
    setBalance(newBalance)
    positionsRef.current = []
    setPositions([])
    pendingOrdersRef.current = []
    setPendingOrders([])
    historyRef.current = []
    setHistory([])
    setStopOutAlert(null)
    persistCurrentAccount()
  }, [persistCurrentAccount])

  return {
    accounts,
    activeAccId,
    createAccount,
    switchAccount,
    deleteAccount,
    balance,
    equity,
    usedMargin,
    freeMargin,
    marginLevel,
    floatingPnl,
    leverage,
    positions,
    pendingOrders,
    history,
    price,
    priceBySymbol: priceBySymbolRef.current,
    openPosition,
    closePosition,
    closePositionHalf,
    makePositionRiskFree,
    deleteHistoryTrade,
    placePendingOrder,
    cancelPendingOrder,
    updatePendingTrigger,
    modifyPendingOrder,
    updateSlTp,
    resetAccount,
    initializeBacktest,
    saveBacktestProgress,
    stopOutAlert,
    dismissStopOutAlert: () => setStopOutAlert(null),
  }
}
