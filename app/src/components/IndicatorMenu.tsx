import { useEffect, useRef, useState } from 'react'
import { INDICATOR_DEFS, type EmaSettings, type IndicatorState } from '../indicators/types'
import type { SessionLevelsSettings } from '../indicators/sessionLevels'

type Props = {
  state: IndicatorState
  sessionSettings: SessionLevelsSettings
  onSessionSettingsChange: (settings: Partial<SessionLevelsSettings>) => void
  onToggle: (id: (typeof INDICATOR_DEFS)[number]['id']) => void
  onPeriodChange: (id: (typeof INDICATOR_DEFS)[number]['id'], period: number) => void
  emaSettings: EmaSettings
  onEmaSettingsChange: (settings: EmaSettings) => void
  gridColor: string
  onGridColorChange: (color: string) => void
}

const SESSION_TOGGLES: { key: keyof SessionLevelsSettings; label: string }[] = [
  { key: 'showPreviousDay', label: 'Previous day high / low (PDH / PDL)' },
  { key: 'showAsia', label: 'Asia session high / low (AH / AL)' },
  { key: 'showLondon', label: 'London high / low (LH / LL)' },
  { key: 'showNYClose', label: 'Previous New York close (NYC)' },
  { key: 'showPreviousWeek', label: 'Previous week high / low (PWH / PWL)' },
  { key: 'showSessionLines', label: 'Session window boundaries' },
  { key: 'showTimePoints', label: 'Reference time lines' },
  { key: 'showBands', label: 'Session background bands' },
  { key: 'showLabels', label: 'Level labels' },
  { key: 'labelsHistory', label: 'Labels on historical days' },
]

const SESSION_COLORS: { key: keyof SessionLevelsSettings; label: string }[] = [
  { key: 'colPD', label: 'Previous day' },
  { key: 'colPW', label: 'Previous week' },
  { key: 'colNYC', label: 'NY close' },
  { key: 'colAsia', label: 'Asia session levels / band' },
  { key: 'colLondon', label: 'London levels' },
  { key: 'colBandLon1', label: 'London first 90 min' },
  { key: 'colBandLon2', label: 'London next 90 min' },
  { key: 'colBandNY1', label: 'NY first hour' },
  { key: 'colBandNY2', label: 'NY next two hours' },
]

export default function IndicatorMenu({
  state,
  sessionSettings,
  onSessionSettingsChange,
  onToggle,
  onPeriodChange,
  emaSettings,
  onEmaSettingsChange,
  gridColor,
  onGridColorChange,
}: Props) {
  const [open, setOpen] = useState(false)
  const [sessionSettingsOpen, setSessionSettingsOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) {
        setOpen(false)
        setSessionSettingsOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer, true)
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer, true)
  }, [open])

  return (
    <div className="indicator-menu" ref={menuRef}>
      <button className="chart-tf-btn indicator-menu-btn" onClick={() => setOpen((o) => !o)}>
        📊 Indicators
      </button>
      {open && (
        <div className="indicator-dropdown">
          <section className="ema-settings-section">
            <div className="ema-settings-heading">
              <strong>EMA Lines</strong>
              <button type="button" className="indicator-settings-toggle" onClick={() => {
                const period = Math.min(100_000, Math.max(emaSettings.lines.reduce((max, line) => Math.max(max, line.period), 0) + 20, 1));
                const id = `ema-${Date.now()}-${emaSettings.lines.length}`;
                const line = { id, period, color: ['#22c55e', '#eab308', '#ec4899', '#a78bfa'][emaSettings.lines.length % 4], enabled: true };
                const lines = [...emaSettings.lines, line];
                onEmaSettingsChange({
                  ...emaSettings,
                  lines,
                  ...(emaSettings.lines.length === 1 ? { compareFirstId: emaSettings.lines[0].id, compareSecondId: id } : {}),
                });
              }}>+ Add EMA</button>
            </div>
            {emaSettings.lines.map((line) => (
              <div className="ema-line-config" key={line.id}>
                <label className="ema-line-enable" title={`Show EMA ${line.period}`}>
                  <input type="checkbox" checked={line.enabled} onChange={(event) => onEmaSettingsChange({ ...emaSettings, lines: emaSettings.lines.map((item) => item.id === line.id ? { ...item, enabled: event.target.checked } : item) })} />
                </label>
                <span>EMA</span>
                <input className="indicator-period-input" type="number" min={1} max={100000} value={line.period} aria-label="EMA period" onChange={(event) => {
                  const period = Math.max(1, Math.min(100000, Math.floor(Number(event.target.value) || 1)));
                  onEmaSettingsChange({ ...emaSettings, lines: emaSettings.lines.map((item) => item.id === line.id ? { ...item, period } : item) });
                }} />
                <input className="indicator-color-input" type="color" value={line.color} aria-label={`EMA ${line.period} color`} onChange={(event) => onEmaSettingsChange({ ...emaSettings, lines: emaSettings.lines.map((item) => item.id === line.id ? { ...item, color: event.target.value } : item) })} />
                <button type="button" className="ema-line-remove" aria-label={`Remove EMA ${line.period}`} disabled={emaSettings.lines.length <= 1} onClick={() => {
                  const lines = emaSettings.lines.filter((item) => item.id !== line.id);
                  const firstId = lines.some((item) => item.id === emaSettings.compareFirstId) ? emaSettings.compareFirstId : lines[0].id;
                  const secondId = lines.some((item) => item.id === emaSettings.compareSecondId) && emaSettings.compareSecondId !== firstId
                    ? emaSettings.compareSecondId
                    : (lines.find((item) => item.id !== firstId)?.id ?? firstId);
                  onEmaSettingsChange({ ...emaSettings, lines, compareFirstId: firstId, compareSecondId: secondId });
                }}>×</button>
              </div>
            ))}
            <div className="ema-analysis-settings">
              <label>Compare
                <select value={emaSettings.compareFirstId} onChange={(event) => onEmaSettingsChange({ ...emaSettings, compareFirstId: event.target.value })}>
                  {emaSettings.lines.map((line) => <option key={line.id} value={line.id}>EMA {line.period}</option>)}
                </select>
              </label>
              <span>vs</span>
              <label>
                <select value={emaSettings.compareSecondId} onChange={(event) => onEmaSettingsChange({ ...emaSettings, compareSecondId: event.target.value })}>
                  {emaSettings.lines.map((line) => <option key={line.id} value={line.id}>EMA {line.period}</option>)}
                </select>
              </label>
              <label>Distance
                <select value={emaSettings.distanceUnit} onChange={(event) => onEmaSettingsChange({ ...emaSettings, distanceUnit: event.target.value === 'atr' ? 'atr' : 'price' })}>
                  <option value="price">Price / $</option>
                  <option value="atr">ATR multiples</option>
                </select>
              </label>
            </div>
            <div className="ema-analysis-toggles">
              <label><input type="checkbox" checked={emaSettings.showBarsSinceCross} onChange={(event) => onEmaSettingsChange({ ...emaSettings, showBarsSinceCross: event.target.checked })} /> Bars since cross</label>
              <label><input type="checkbox" checked={emaSettings.showElapsedSinceCross} onChange={(event) => onEmaSettingsChange({ ...emaSettings, showElapsedSinceCross: event.target.checked })} /> Elapsed time</label>
            </div>
          </section>
          {INDICATOR_DEFS.map((def) => {
            const s = state[def.id]
            const isSessions = def.id === 'sessions'
            return (
              <div key={def.id} className="indicator-row-wrap">
                <div className="indicator-row">
                  <label className="indicator-row-label">
                    <input type="checkbox" checked={s.enabled} onChange={() => onToggle(def.id)} />
                    <span style={{ color: def.color }}>{def.label}</span>
                  </label>
                  {def.hasPeriod && (
                    <input
                      className="indicator-period-input"
                      type="number"
                      min={def.id === 'grid' ? 0.01 : 1}
                      step={def.id === 'grid' ? 0.1 : 1}
                      value={s.period}
                      title={def.id === 'grid' ? 'Distance between horizontal grid lines in price units' : undefined}
                      onChange={(e) => onPeriodChange(def.id, Math.max(def.id === 'grid' ? 0.01 : 1, Number(e.target.value) || (def.id === 'grid' ? 0.01 : 1)))}
                    />
                  )}

                  {def.id === 'grid' && (
                    <input
                      className="indicator-color-input"
                      type="color"
                      aria-label="Grid indicator color"
                      title="Grid line color"
                      value={gridColor}
                      onChange={(e) => onGridColorChange(e.target.value)}
                    />
                  )}
                  {isSessions && (
                    <button
                      className={`indicator-settings-toggle ${sessionSettingsOpen ? 'active' : ''}`}
                      onClick={() => setSessionSettingsOpen((value) => !value)}
                      title="Session indicator settings"
                      aria-label="Session indicator settings"
                    >⚙</button>
                  )}
                </div>
                {isSessions && sessionSettingsOpen && (
                  <div className="session-indicator-settings">
                    <div className="session-settings-title">Sessions &amp; Key Levels</div>
                    <div className="session-settings-grid">
                      <label>
                        History days
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={sessionSettings.historyDays}
                          onChange={(e) => onSessionSettingsChange({ historyDays: Math.max(1, Math.min(100, Number(e.target.value) || 1)) })}
                        />
                      </label>
                      <label>
                        Level projection (hours)
                        <input
                          type="number"
                          min={0.25}
                          max={8}
                          step={0.25}
                          value={sessionSettings.windowHours}
                          onChange={(e) => onSessionSettingsChange({ windowHours: Math.max(0.25, Math.min(8, Number(e.target.value) || 0.25)) })}
                        />
                      </label>
                      <label>Tokyo open (Tokyo)
                        <input type="time" value={sessionSettings.tokyoOpen} onChange={(e) => onSessionSettingsChange({ tokyoOpen: e.target.value })} />
                      </label>
                      <label>London open (London)
                        <input type="time" value={sessionSettings.londonOpen} onChange={(e) => onSessionSettingsChange({ londonOpen: e.target.value })} />
                      </label>
                      <label>New York open (New York)
                        <input type="time" value={sessionSettings.nyOpen} onChange={(e) => onSessionSettingsChange({ nyOpen: e.target.value })} />
                      </label>
                      <label>New York close (New York)
                        <input type="time" value={sessionSettings.nyClose} onChange={(e) => onSessionSettingsChange({ nyClose: e.target.value })} />
                      </label>
                    </div>
                    <p className="session-settings-note">Asia range: Tokyo open to 2 hours before London open.</p>

                    <div className="session-settings-subtitle">Display</div>
                    <div className="session-settings-toggles">
                      {SESSION_TOGGLES.map(({ key, label }) => (
                        <label key={key}>
                          <input
                            type="checkbox"
                            checked={Boolean(sessionSettings[key])}
                            onChange={(e) => onSessionSettingsChange({ [key]: e.target.checked })}
                          />
                          {label}
                        </label>
                      ))}
                    </div>

                    <div className="session-settings-grid session-style-numbers">
                      <label>Line width
                        <input type="number" min={1} max={5} value={sessionSettings.lineWidth} onChange={(e) => onSessionSettingsChange({ lineWidth: Math.max(1, Math.min(5, Number(e.target.value) || 1)) })} />
                      </label>
                      <label>Label font size
                        <input type="number" min={6} max={40} value={sessionSettings.labelFontSize} onChange={(e) => onSessionSettingsChange({ labelFontSize: Math.max(6, Math.min(40, Number(e.target.value) || 6)) })} />
                      </label>
                    </div>

                    <div className="session-settings-subtitle">Band opacity (0–100%)</div>
                    <div className="session-settings-grid">
                      <label>Asia session
                        <input type="number" min={0} max={100} value={sessionSettings.bandAsiaOpacity} onChange={(e) => onSessionSettingsChange({ bandAsiaOpacity: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} />
                      </label>
                      <label>London first half
                        <input type="number" min={0} max={100} value={sessionSettings.bandLon1Opacity} onChange={(e) => onSessionSettingsChange({ bandLon1Opacity: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} />
                      </label>
                      <label>London second half
                        <input type="number" min={0} max={100} value={sessionSettings.bandLon2Opacity} onChange={(e) => onSessionSettingsChange({ bandLon2Opacity: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} />
                      </label>
                      <label>NY first half
                        <input type="number" min={0} max={100} value={sessionSettings.bandNY1Opacity} onChange={(e) => onSessionSettingsChange({ bandNY1Opacity: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} />
                      </label>
                      <label>NY second half
                        <input type="number" min={0} max={100} value={sessionSettings.bandNY2Opacity} onChange={(e) => onSessionSettingsChange({ bandNY2Opacity: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} />
                      </label>
                    </div>

                    <div className="session-settings-subtitle">Colors</div>
                    <div className="session-color-grid">
                      {SESSION_COLORS.map(({ key, label }) => (
                        <label key={key}>
                          <span>{label}</span>
                          <input
                            type="color"
                            value={String(sessionSettings[key])}
                            onChange={(e) => onSessionSettingsChange({ [key]: e.target.value })}
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
