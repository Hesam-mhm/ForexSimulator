// Live candlestick chart for the trading section: bars come from the biquote OHLC
// endpoint, and the still-open bar is updated in real time from streamed ticks.

import { useEffect, useRef, useState } from 'react'
import {
  ColorType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type IPriceLine,
  type UTCTimestamp,
} from 'lightweight-charts'
import { biquote, INTERVAL_SECONDS, type LiveInterval, type OhlcBar, type Tick } from './biquote'

type Props = {
  symbol: string
  interval: LiveInterval
  tick?: Tick
  digits?: number
  appTheme: 'light' | 'dark'
}

type ChartBar = {
  time: UTCTimestamp
  open: number
  high: number
  low: number
  close: number
}

function decimalsOf(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 2
  const text = price.toFixed(8).replace(/0+$/, '')
  const dot = text.indexOf('.')
  return dot === -1 ? 0 : text.length - dot - 1
}

export default function LiveChart({ symbol, interval, tick, digits, appTheme }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const bidLineRef = useRef<IPriceLine | null>(null)
  const askLineRef = useRef<IPriceLine | null>(null)
  const lastBarRef = useRef<ChartBar | null>(null)
  const lastIndexRef = useRef(0)
  const stickToLiveRef = useRef(true)
  const tickRef = useRef<Tick | undefined>(tick)
  const digitsRef = useRef<number | undefined>(digits)
  tickRef.current = tick
  digitsRef.current = digits

  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadError, setLoadError] = useState('')

  // --- chart lifecycle --------------------------------------------------------
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const dark = appTheme === 'dark'
    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: dark ? '#111827' : '#ffffff' },
        textColor: dark ? '#9ca3af' : '#4b5563',
      },
      grid: { vertLines: { visible: false }, horzLines: { visible: false } },
      rightPriceScale: { borderColor: dark ? '#374151' : '#d1d5db', autoScale: true },
      timeScale: {
        borderColor: dark ? '#374151' : '#d1d5db',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
        barSpacing: 8,
      },
      crosshair: {
        mode: 0,
        vertLine: { color: '#9ca3af', width: 1, style: 2, labelBackgroundColor: '#6b7280' },
        horzLine: { color: '#9ca3af', width: 1, style: 2, labelBackgroundColor: '#6b7280' },
      },
      width: container.clientWidth,
      height: container.clientHeight,
    })

    const series = chart.addCandlestickSeries({
      upColor: '#26a69a',
      downColor: '#ef5350',
      borderVisible: false,
      wickUpColor: '#26a69a',
      wickDownColor: '#ef5350',
      priceLineVisible: false,
      lastValueVisible: false,
    })

    chartRef.current = chart
    seriesRef.current = series

    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range) return
      stickToLiveRef.current = range.to >= lastIndexRef.current - 1
    })

    const observer = new ResizeObserver(() => {
      if (!containerRef.current) return
      chart.applyOptions({
        width: containerRef.current.clientWidth,
        height: containerRef.current.clientHeight,
      })
    })
    observer.observe(container)

    return () => {
      observer.disconnect()
      chartRef.current = null
      seriesRef.current = null
      bidLineRef.current = null
      askLineRef.current = null
      chart.remove()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // --- theme ------------------------------------------------------------------
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const dark = appTheme === 'dark'
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: dark ? '#111827' : '#ffffff' },
        textColor: dark ? '#9ca3af' : '#4b5563',
      },
      rightPriceScale: { borderColor: dark ? '#374151' : '#d1d5db' },
      timeScale: { borderColor: dark ? '#374151' : '#d1d5db' },
    })
  }, [appTheme])

  // --- bar history -------------------------------------------------------------
  useEffect(() => {
    let cancelled = false
    const series = seriesRef.current
    const chart = chartRef.current
    if (!series || !chart) return

    setLoadState('loading')
    setLoadError('')
    lastBarRef.current = null
    lastIndexRef.current = 0
    stickToLiveRef.current = true

    biquote.ohlc(symbol, interval, 400)
      .then((response) => {
        if (cancelled) return
        const bars = [...response.bars]
          .filter((bar: OhlcBar) => Number.isFinite(bar.open) && Number.isFinite(bar.close))
          .sort((a: OhlcBar, b: OhlcBar) => Date.parse(a.openTime) - Date.parse(b.openTime))
          .map((bar: OhlcBar) => ({
            time: Math.floor(Date.parse(bar.openTime) / 1000) as UTCTimestamp,
            open: bar.open,
            high: bar.high,
            low: bar.low,
            close: bar.close,
          }))
        if (!bars.length) throw new Error(`No candle data returned for ${symbol} (${interval})`)

        series.setData(bars)
        lastBarRef.current = { ...bars[bars.length - 1] }
        lastIndexRef.current = bars.length - 1

        const precision = digitsRef.current ?? decimalsOf(bars[bars.length - 1].close)
        series.applyOptions({
          priceFormat: { type: 'price', precision, minMove: Math.pow(10, -precision) },
          lastValueVisible: true,
          priceLineVisible: true,
        })

        if (bidLineRef.current) {
          series.removePriceLine(bidLineRef.current)
          bidLineRef.current = null
        }
        if (askLineRef.current) {
          series.removePriceLine(askLineRef.current)
          askLineRef.current = null
        }
        bidLineRef.current = series.createPriceLine({
          price: bars[bars.length - 1].close,
          color: '#4a90e2',
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: 'BID',
        })
        askLineRef.current = series.createPriceLine({
          price: bars[bars.length - 1].close,
          color: '#b8860b',
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: 'ASK',
        })

        chart.timeScale().scrollToRealTime()
        setLoadState('ready')
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setLoadState('error')
        setLoadError(error instanceof Error ? error.message : 'Failed to load candles')
      })

    return () => {
      cancelled = true
    }
  }, [symbol, interval])

  // --- live updates -----------------------------------------------------------
  useEffect(() => {
    const series = seriesRef.current
    const chart = chartRef.current
    const current = tickRef.current
    if (!series || !chart || !current || current.symbol !== symbol) return

    const price = Number.isFinite(current.mid) && current.mid > 0 ? current.mid : current.bid
    const bid = Number.isFinite(current.bid) && current.bid > 0 ? current.bid : price
    const ask = Number.isFinite(current.ask) && current.ask > 0 ? current.ask : price
    if (!Number.isFinite(price) || price <= 0) return

    if (bidLineRef.current) bidLineRef.current.applyOptions({ price: bid })
    if (askLineRef.current) askLineRef.current.applyOptions({ price: ask })

    const last = lastBarRef.current
    if (!last) return

    const quoteAt = current.timestamp ? Date.parse(current.timestamp) : Date.now()
    const intervalMs = INTERVAL_SECONDS[interval] * 1000
    const quoteTime = Number.isFinite(quoteAt) ? quoteAt : Date.now()
    const windowStart = Math.floor(quoteTime / intervalMs) * intervalMs

    if (windowStart < last.time * 1000) return // stale quote for an older window

    let next: ChartBar
    if (windowStart === last.time * 1000) {
      next = {
        ...last,
        high: Math.max(last.high, price),
        low: Math.min(last.low, price),
        close: price,
      }
    } else {
      next = {
        time: Math.floor(windowStart / 1000) as UTCTimestamp,
        open: price,
        high: Math.max(price, bid, ask),
        low: Math.min(price, bid, ask),
        close: price,
      }
    }

    if (windowStart > last.time * 1000) lastIndexRef.current += 1
    lastBarRef.current = next
    series.update(next)
    if (stickToLiveRef.current) chart.timeScale().scrollToRealTime()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, interval, symbol])

  return (
    <div className="live-chart">
      <div className="live-chart-canvas" ref={containerRef} />
      {loadState === 'loading' && <div className="live-chart-overlay">Loading {symbol} candles…</div>}
      {loadState === 'error' && <div className="live-chart-overlay live-chart-error">{loadError}</div>}
    </div>
  )
}
