// Live price + account streaming over the biquote SignalR hub (https://biquote.io/hubs/tick).
// One connection serves the whole live section: ticks for charted symbols, plus the
// demo-account push events (fills, closes, stop-outs, margin calls, equity snapshots).
// When the hub is unreachable the hook falls back to REST polling so prices keep moving.

import * as signalR from '@microsoft/signalr'
import { useEffect, useRef, useState } from 'react'
import { biquote, type DemoAccount, type Tick } from './biquote'

export type StreamStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline'

export type AccountEvent = {
  type: string
  message?: string | null
  position?: unknown
  order?: unknown
  deal?: unknown
  at: number
}

type Options = {
  symbols: string[]
  accountKey: string | null
  /** Fires for every fill/close/stop-out/margin-call pushed for the demo account. */
  onAccountEvent?: (event: AccountEvent) => void
  /** Fires about once a second with the account balance sheet. */
  onAccountUpdate?: (account: DemoAccount) => void
}

const FLUSH_MS = 200
const FALLBACK_POLL_MS = 4000

export function useBiquoteStream({ symbols, accountKey, onAccountEvent, onAccountUpdate }: Options) {
  const [status, setStatus] = useState<StreamStatus>('connecting')
  const [ticks, setTicks] = useState<Record<string, Tick>>({})

  const connectionRef = useRef<signalR.HubConnection | null>(null)
  const symbolsRef = useRef<string[]>(symbols)
  const accountKeyRef = useRef<string | null>(accountKey)
  const pendingTicksRef = useRef<Map<string, Tick>>(new Map())
  const onAccountEventRef = useRef(onAccountEvent)
  const onAccountUpdateRef = useRef(onAccountUpdate)

  symbolsRef.current = symbols
  accountKeyRef.current = accountKey
  onAccountEventRef.current = onAccountEvent
  onAccountUpdateRef.current = onAccountUpdate

  // --- one hub connection for the lifetime of the live section -----------------
  useEffect(() => {
    let disposed = false
    let restartTimer: ReturnType<typeof setTimeout> | null = null

    const connection = new signalR.HubConnectionBuilder()
      // The feed serves any origin but explicitly rejects credentialed
      // requests, so the SignalR client must run without cookies.
      .withUrl('https://biquote.io/hubs/tick', { withCredentials: false })
      .withAutomaticReconnect([0, 1000, 2000, 5000, 10000])
      .configureLogging(signalR.LogLevel.Warning)
      .build()
    connectionRef.current = connection

    const subscribeAll = async () => {
      const current = symbolsRef.current
      if (current.length) {
        await connection.invoke('Subscribe', current)
      }
      if (accountKeyRef.current) {
        await connection.invoke('SubscribeAccount', accountKeyRef.current)
      }
    }

    connection.on('ReceiveTick', (tick: Tick) => {
      if (!tick?.symbol) return
      pendingTicksRef.current.set(tick.symbol, tick)
    })

    connection.on('ReceiveTrade', (event: AccountEvent) => {
      onAccountEventRef.current?.({ ...event, at: Date.now() })
    })

    connection.on('ReceiveAccount', (account: DemoAccount) => {
      if (account) onAccountUpdateRef.current?.(account)
    })

    connection.onreconnecting(() => {
      if (!disposed) setStatus('reconnecting')
    })

    connection.onreconnected(async () => {
      if (disposed) return
      setStatus('connected')
      try {
        await subscribeAll()
      } catch {
        // A failed re-subscribe is recovered by the next reconnect or manual refresh.
      }
    })

    connection.onclose(() => {
      if (disposed) return
      setStatus('offline')
      const attemptRestart = () => {
        if (disposed) return
        connection
          .start()
          .then(() => {
            if (disposed) return
            setStatus('connected')
            return subscribeAll()
          })
          .catch(() => {
            if (disposed) return
            restartTimer = setTimeout(attemptRestart, 5000)
          })
      }
      restartTimer = setTimeout(attemptRestart, 3000)
    })

    connection
      .start()
      .then(() => {
        if (disposed) return
        setStatus('connected')
        return subscribeAll()
      })
      .catch(() => {
        if (disposed) return
        setStatus('offline')
        restartTimer = setTimeout(() => {
          if (disposed) return
          connection.start().then(() => {
            if (disposed) return
            setStatus('connected')
            subscribeAll().catch(() => undefined)
          }).catch(() => undefined)
        }, 5000)
      })

    return () => {
      disposed = true
      if (restartTimer) clearTimeout(restartTimer)
      connectionRef.current = null
      connection.stop().catch(() => undefined)
    }
  }, [])

  // --- batch tick updates so the chart re-renders a few times a second ----------
  useEffect(() => {
    const flush = () => {
      const pending = pendingTicksRef.current
      if (!pending.size) return
      const batch = Array.from(pending.values())
      pending.clear()
      setTicks((prev) => {
        const next = { ...prev }
        for (const tick of batch) next[tick.symbol] = tick
        return next
      })
    }
    const flushTimer = setInterval(flush, FLUSH_MS)
    return () => {
      clearInterval(flushTimer)
      flush()
    }
  }, [])

  // --- subscription drift: add/remove symbols as the chart selection changes ---
  useEffect(() => {
    const connection = connectionRef.current
    if (!connection || connection.state !== signalR.HubConnectionState.Connected) return
    connection.invoke('Subscribe', symbols).catch(() => undefined)
  }, [symbols.join('|')])

  useEffect(() => {
    const connection = connectionRef.current
    if (!connection || connection.state !== signalR.HubConnectionState.Connected) return
    connection.invoke('SubscribeAccount', accountKey ?? '').catch(() => undefined)
  }, [accountKey, status])

  // --- REST fallback while the hub is down -------------------------------------
  useEffect(() => {
    if (status === 'connected') return
    const poll = setInterval(() => {
      const current = symbolsRef.current
      if (!current.length) return
      if (connectionRef.current?.state === signalR.HubConnectionState.Connected) return
      biquote
        .latest(current)
        .then((fresh) => {
          if (!fresh.length) return
          setTicks((prev) => {
            const next = { ...prev }
            for (const tick of fresh) next[tick.symbol] = tick
            return next
          })
        })
        .catch(() => undefined)
    }, FALLBACK_POLL_MS)
    return () => clearInterval(poll)
  }, [status])

  return { status, ticks }
}
