
import { SYMBOLS, type SymbolId } from '../symbols'

type Props = {
  symbol: SymbolId

  isRealData: boolean
  tickDataStatus: string
  onSymbolChange: (s: SymbolId) => void

  onOpenDashboard: () => void
  onOpenLive: () => void
  controlsHostRef: (node: HTMLDivElement | null) => void
  appTheme: 'light' | 'dark'
  onAppThemeToggle: () => void
}


export default function TopBar({
  symbol,

  isRealData,
  tickDataStatus,
  onSymbolChange,

  onOpenDashboard,
  onOpenLive,
  controlsHostRef,
  appTheme,
  onAppThemeToggle,
}: Props) {
  return (
    <div className="topbar">
      <div className="topbar-left">
        <select
          className="symbol-badge symbol-select"
          value={symbol}
          onChange={(e) => onSymbolChange(e.target.value as SymbolId)}
        >
          {SYMBOLS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.id}
            </option>
          ))}
        </select>

        {isRealData && <div className="real-badge">● REAL TICKS</div>}
        {!isRealData && (tickDataStatus.startsWith('No prepared') || tickDataStatus.startsWith('Tick data')) && (
          <div className="tick-data-warning" title={tickDataStatus}>● CANDLE FALLBACK</div>
        )}
      </div>

      <div className="topbar-right">
        <div ref={controlsHostRef} className="chart-controls-host" />
        <button
          className="btn btn-secondary btn-tiny app-theme-toggle"
          onClick={onAppThemeToggle}
          title="Change application theme (chart colors are configured separately)"
          aria-label={`Switch to ${appTheme === 'dark' ? 'light' : 'dark'} app theme`}
        >
          {appTheme === 'dark' ? '☀ Light' : '☾ Dark'}
        </button>
        <button
          className="btn btn-buy btn-tiny"
          onClick={onOpenLive}
          title="Switch to live prices on a biquote.io demo account"
        >
          ● Live
        </button>
        <button
          className="btn btn-secondary btn-tiny"
          onClick={onOpenDashboard}
          title="Back to dashboard (choose account)"
        >
          ⌂ Dashboard
        </button>
      </div>
    </div>
  )
}
