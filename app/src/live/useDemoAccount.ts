// State for the biquote demo (paper) account used by the live trading section.
// The account key is the account: it is shown once by the API, so we persist it
// in localStorage and send it back as the X-Demo-Key header on every call.

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  biquote,
  isAuthError,
  type CreateAccountBody,
  type DemoAccount,
  type DemoDeal,
  type DemoOrder,
  type DemoPosition,
  type PlaceOrderBody,
} from './biquote'

export const LIVE_ACCOUNT_KEY_STORAGE = 'fps_live_account_key_v1'

function readStoredKey(): string | null {
  try {
    return localStorage.getItem(LIVE_ACCOUNT_KEY_STORAGE)
  } catch {
    return null
  }
}

function storeKey(key: string | null) {
  try {
    if (key) localStorage.setItem(LIVE_ACCOUNT_KEY_STORAGE, key)
    else localStorage.removeItem(LIVE_ACCOUNT_KEY_STORAGE)
  } catch {
    // Storage is optional — the key still lives in memory for this session.
  }
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  return 'Unexpected error'
}

export function useDemoAccount() {
  const [accountKey, setAccountKey] = useState<string | null>(readStoredKey)
  const [account, setAccount] = useState<DemoAccount | null>(null)
  const [positions, setPositions] = useState<DemoPosition[]>([])
  const [orders, setOrders] = useState<DemoOrder[]>([])
  const [history, setHistory] = useState<DemoDeal[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const keyRef = useRef<string | null>(accountKey)
  const busyRef = useRef(false)
  keyRef.current = accountKey

  const refresh = useCallback(async (options?: { silent?: boolean }) => {
    const key = keyRef.current
    if (!key) return
    if (!options?.silent) setLoading(true)
    try {
      const [acct, open, pending, deals] = await Promise.all([
        biquote.demo.account(key),
        biquote.demo.positions(key),
        biquote.demo.orders(key),
        biquote.demo.history(key, 100),
      ])
      setAccount(acct)
      setPositions(open)
      setOrders(pending)
      setHistory(deals)
      // A background refresh must not wipe an order error the user is reading.
      if (!options?.silent) setError(null)
    } catch (caught) {
      if (isAuthError(caught)) {
        // The key is unknown or the account was deleted after 30 idle days.
        storeKey(null)
        setAccountKey(null)
        setAccount(null)
        setPositions([])
        setOrders([])
        setHistory([])
        setError('Demo account not found — it may have expired (accounts unused for 30 days are deleted).')
      } else {
        setError(messageOf(caught))
      }
    } finally {
      if (!options?.silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (accountKey) refresh()
    else {
      setAccount(null)
      setPositions([])
      setOrders([])
      setHistory([])
    }
  }, [accountKey, refresh])

  /** Account snapshot pushed once a second by the SignalR hub. */
  const applyLiveAccount = useCallback((next: DemoAccount) => {
    setAccount(next)
  }, [])

  const run = useCallback(async (action: () => Promise<void>) => {
    if (busyRef.current) return false
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      await action()
      return true
    } catch (caught) {
      setError(messageOf(caught))
      return false
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }, [])

  const openAccount = useCallback(
    (body: CreateAccountBody) =>
      run(async () => {
        const created = await biquote.demo.createAccount(body)
        if (!created.accountKey) throw new Error('The API did not return an account key.')
        storeKey(created.accountKey)
        setAccountKey(created.accountKey)
        setAccount(created.account)
        setPositions([])
        setOrders([])
        setHistory([])
        setNotice('Demo account opened — the key is stored in this browser only.')
      }),
    [run],
  )

  const attachAccount = useCallback((key: string) => {
    const trimmed = key.trim()
    if (!trimmed) return
    storeKey(trimmed)
    setError(null)
    setAccountKey(trimmed)
  }, [])

  const forgetAccount = useCallback(() => {
    storeKey(null)
    setAccountKey(null)
    setNotice(null)
  }, [])

  const resetAccount = useCallback(
    (balance?: number) =>
      run(async () => {
        const key = keyRef.current
        if (!key) return
        const next = await biquote.demo.resetAccount(key, balance)
        setAccount(next)
        setPositions([])
        setOrders([])
        setHistory([])
        setNotice('Account reset — open positions, orders and history were cleared.')
      }),
    [run],
  )

  const deleteAccount = useCallback(
    () =>
      run(async () => {
        const key = keyRef.current
        if (!key) return
        await biquote.demo.deleteAccount(key)
        storeKey(null)
        setAccountKey(null)
        setAccount(null)
        setPositions([])
        setOrders([])
        setHistory([])
        setNotice(null)
      }),
    [run],
  )

  const placeOrder = useCallback(
    (body: PlaceOrderBody) =>
      run(async () => {
        const key = keyRef.current
        if (!key) return
        const result = await biquote.demo.placeOrder(key, body)
        setAccount(result.account)
        if (result.position) {
          setPositions((prev) => [...prev, result.position as DemoPosition])
          setNotice(
            `${result.position.side.toUpperCase()} ${result.position.volume} ${result.position.symbol} opened at ${result.position.openPrice}`,
          )
        } else if (result.order) {
          setOrders((prev) => [...prev, result.order as DemoOrder])
          setNotice(
            `${result.order.type.toUpperCase()} ${result.order.side} ${result.order.volume} ${result.order.symbol} placed at ${result.order.price}`,
          )
        }
        await refresh()
      }),
    [refresh, run],
  )

  const modifyPosition = useCallback(
    (id: number, stopLoss: number | null, takeProfit: number | null) =>
      run(async () => {
        const key = keyRef.current
        if (!key) return
        await biquote.demo.updatePosition(key, id, { stopLoss, takeProfit })
        setPositions((prev) =>
          prev.map((position) =>
            position.id === id ? { ...position, stopLoss, takeProfit } : position,
          ),
        )
        setNotice('Stop loss / take profit updated.')
      }),
    [run],
  )

  const closePosition = useCallback(
    (id: number, volume?: number) =>
      run(async () => {
        const key = keyRef.current
        if (!key) return
        const result = await biquote.demo.closePosition(key, id, volume)
        setAccount(result.account)
        const closed = result.deals[0]
        if (closed) {
          setHistory((prev) => [closed, ...prev])
          setNotice(`Closed ${closed.symbol} at ${closed.closePrice} — P/L ${closed.profit >= 0 ? '+' : ''}${closed.profit.toFixed(2)} USD (${closed.reason})`)
        }
        if (volume == null) {
          setPositions((prev) => prev.filter((position) => position.id !== id))
        } else {
          setPositions((prev) =>
            prev
              .map((position) =>
                position.id === id ? { ...position, volume: position.volume - volume } : position,
              )
              .filter((position) => position.volume > 0),
          )
        }
      }),
    [run],
  )

  const closeAllPositions = useCallback(
    () =>
      run(async () => {
        const key = keyRef.current
        if (!key) return
        const result = await biquote.demo.closeAll(key)
        setAccount(result.account)
        await refresh()
        setNotice('All quoting positions closed.')
      }),
    [refresh, run],
  )

  const modifyOrder = useCallback(
    (id: number, body: { price?: number; volume?: number; stopLoss?: number | null; takeProfit?: number | null }) =>
      run(async () => {
        const key = keyRef.current
        if (!key) return
        const updated = await biquote.demo.updateOrder(key, id, body)
        setOrders((prev) => prev.map((order) => (order.id === id ? updated : order)))
        setNotice('Pending order updated.')
      }),
    [run],
  )

  const cancelOrder = useCallback(
    (id: number) =>
      run(async () => {
        const key = keyRef.current
        if (!key) return
        await biquote.demo.cancelOrder(key, id)
        setOrders((prev) => prev.filter((order) => order.id !== id))
        setNotice('Pending order cancelled.')
      }),
    [run],
  )

  const clearError = useCallback(() => setError(null), [])
  const clearNotice = useCallback(() => setNotice(null), [])

  return {
    accountKey,
    account,
    positions,
    orders,
    history,
    loading,
    busy,
    error,
    notice,
    refresh,
    applyLiveAccount,
    openAccount,
    attachAccount,
    forgetAccount,
    resetAccount,
    deleteAccount,
    placeOrder,
    modifyPosition,
    closePosition,
    closeAllPositions,
    modifyOrder,
    cancelOrder,
    clearError,
    clearNotice,
  }
}

export type DemoAccountState = ReturnType<typeof useDemoAccount>
