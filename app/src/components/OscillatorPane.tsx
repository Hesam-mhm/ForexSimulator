import { useEffect, useRef } from 'react'
import { createChart, ColorType, type IChartApi, type UTCTimestamp } from 'lightweight-charts'


export type OscillatorHandle = {
  setAll: (points: { time: number; value: number }[]) => void
  updateLast: (point: { time: number; value: number }) => void
}

type Props = {
  def: { label: string; color: string; refLines?: number[]; paneMin?: number; paneMax?: number }
  mainChart: IChartApi
  backgroundColor: string
  onReady: (handle: OscillatorHandle) => void
  onDestroy: () => void
}

export default function OscillatorPane({ def, mainChart, backgroundColor, onReady, onDestroy }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)

  useEffect(() => {
    if (!containerRef.current) return
    const chart = createChart(containerRef.current, {
      layout: { background: { type: ColorType.Solid, color: backgroundColor }, textColor: '#1f2937' },
      grid: { vertLines: { color: '#e5e7eb' }, horzLines: { color: '#e5e7eb' } },
      rightPriceScale: { borderColor: '#d1d5db' },
      timeScale: { borderColor: '#d1d5db', timeVisible: true, secondsVisible: false },
      crosshair: {
        mode: 0,
        vertLine: { color: '#9ca3af', width: 1, style: 2, labelBackgroundColor: '#6b7280' },
        horzLine: { color: '#9ca3af', width: 1, style: 2, labelBackgroundColor: '#6b7280' },
      },
      width: containerRef.current.clientWidth,
      height: containerRef.current.clientHeight,
    })
    const autoscaleInfoProvider = def.paneMin != null && def.paneMax != null
      ? () => ({ priceRange: { minValue: def.paneMin!, maxValue: def.paneMax! } })
      : undefined
    chartRef.current = chart
    const series = chart.addLineSeries({
      color: def.color,
      title: def.label,
      lineWidth: 2,
      priceLineVisible: false,
      autoscaleInfoProvider,
    })

    def.refLines?.forEach((v) => {
      series.createPriceLine({
        price: v,
        color: '#9ca3af',
        lineWidth: 1,
        lineStyle: 3,
        axisLabelVisible: true,
        title: '',
      })
    })

    const resize = () => {
      if (!containerRef.current) return
      chart.applyOptions({ width: containerRef.current.clientWidth, height: containerRef.current.clientHeight })
    }
    const ro = new ResizeObserver(resize)
    ro.observe(containerRef.current)

    // keep this pane's time axis glued to the main chart's, in both directions
    let syncing = false
    const fromMain = () => {
      if (syncing) return
      const range = mainChart.timeScale().getVisibleRange()
      if (!range) return
      syncing = true
      try {
        chart.timeScale().setVisibleRange(range)
      } catch {
        // lightweight-charts can't resolve a range against an empty/mismatched
        // series in some transient states — safe to just skip that sync tick
      }
      syncing = false
    }
    const fromThis = () => {
      if (syncing) return
      const range = chart.timeScale().getVisibleRange()
      if (!range) return
      syncing = true
      try {
        mainChart.timeScale().setVisibleRange(range)
      } catch {
        // see fromMain
      }
      syncing = false
    }
    const handle: OscillatorHandle = {
      setAll: (points) => series.setData(points.map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))),
      updateLast: (point) => series.update({ time: point.time as UTCTimestamp, value: point.value }),
    }

    // must populate this pane's series with data BEFORE the first range sync —
    // lightweight-charts can't resolve a time range against an empty series
    // and throws ("Value is null") deep inside setVisibleRange otherwise
    onReady(handle)

    mainChart.timeScale().subscribeVisibleTimeRangeChange(fromMain)
    chart.timeScale().subscribeVisibleTimeRangeChange(fromThis)
    fromMain()

    return () => {
      mainChart.timeScale().unsubscribeVisibleTimeRangeChange(fromMain)
      ro.disconnect()
      chart.remove()
      chartRef.current = null
      onDestroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    chartRef.current?.applyOptions({
      layout: { background: { type: ColorType.Solid, color: backgroundColor } },
    })
  }, [backgroundColor])

  return (
    <div className="oscillator-pane">
      <div className="oscillator-pane-label" style={{ color: def.color }}>
        {def.label}
      </div>
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
    </div>
  )
}
