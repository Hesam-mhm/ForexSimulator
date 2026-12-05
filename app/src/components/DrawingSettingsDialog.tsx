import { useEffect, useState, type ReactNode } from 'react'
import './DrawingSettingsDialog.css'
import type { ChartDrawing, DrawingSettingsUpdate } from '../types'

type DrawingStyle = {
  color: string
  lineStyle: NonNullable<ChartDrawing['lineStyle']>
  lineWidth: number
}

type Draft = {
  color: string
  lineStyle: NonNullable<ChartDrawing['lineStyle']>
  lineWidth: number
  p1Time: string
  p1Price: string
  p2Time: string
  p2Price: string
  p3Time: string
  p3Price: string
  tpTime: string
  tpPrice: string
  levelsText: string
  levelLabelsText: string
  text: string
  label: string
  visible: boolean
  fillColor: string
  fillOpacity: number
  showLabels: boolean
  extendLeft: boolean
  extendRight: boolean
  riskReward: string
}

type Tab = 'style' | 'coordinates' | 'visibility'

type Props = {
  drawing: ChartDrawing | null
  defaults: DrawingStyle
  onApply: (updates: DrawingSettingsUpdate) => void
  onClose: () => void
  onDelete: () => void
  onEditNote: () => void
}

const DEFAULT_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]
const pad = (value: number) => String(value).padStart(2, '0')

function formatLevelLabels(labels: Record<string, string> | undefined) {
  return Object.entries(labels ?? {}).map(([level, label]) => `${level} = ${label}`).join('\n')
}

function parseLevelLabels(value: string): Record<string, string> | null {
  const lines = value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (lines.length > 100) return null
  const labels: Record<string, string> = {}
  for (const line of lines) {
    const separator = line.indexOf('=')
    if (separator <= 0) return null
    const level = Number(line.slice(0, separator).trim())
    const label = line.slice(separator + 1).trim()
    if (!Number.isFinite(level) || !label) return null
    labels[String(level)] = label.slice(0, 60)
  }
  return labels
}

function toLocalDateTime(time: number | undefined) {
  if (time == null || !Number.isFinite(time)) return ''
  const date = new Date(time * 1000)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function fromLocalDateTime(value: string) {
  if (!value) return null
  const time = new Date(value).getTime()
  return Number.isFinite(time) ? Math.floor(time / 1000) : null
}

function makeDraft(drawing: ChartDrawing | null, defaults: DrawingStyle): Draft {
  return {
    color: drawing?.color ?? defaults.color,
    lineStyle: drawing?.lineStyle ?? defaults.lineStyle,
    lineWidth: drawing?.lineWidth ?? defaults.lineWidth,
    p1Time: toLocalDateTime(drawing?.p1.time),
    p1Price: drawing ? String(drawing.p1.price) : '',
    p2Time: toLocalDateTime(drawing?.p2?.time),
    p2Price: drawing?.p2 ? String(drawing.p2.price) : '',
    p3Time: toLocalDateTime(drawing?.p3?.time),
    p3Price: drawing?.p3 ? String(drawing.p3.price) : '',
    tpTime: toLocalDateTime(drawing?.type === 'long_position' || drawing?.type === 'short_position' ? drawing.tp?.time : undefined),
    tpPrice: drawing?.type === 'long_position' || drawing?.type === 'short_position'
      ? (drawing.tp ? String(drawing.tp.price) : '')
      : '',
    levelsText: drawing?.levels?.length ? drawing.levels.join(', ') : DEFAULT_LEVELS.join(', '),
    levelLabelsText: formatLevelLabels(drawing?.levelLabels),
    text: drawing?.text ?? '',
    label: typeof drawing?.label === 'string' ? drawing.label : '',
    visible: drawing?.visible !== false,
    fillColor: drawing?.fillColor ?? drawing?.color ?? defaults.color,
    fillOpacity: drawing?.fillOpacity ?? 0.15,
    showLabels: drawing?.showLabels !== false,
    extendLeft: drawing?.extendLeft ?? false,
    extendRight: drawing ? drawing.extendRight ?? drawing.type === 'ray' : false,
    riskReward: String(drawing?.type === 'long_position' || drawing?.type === 'short_position' ? drawing.riskReward ?? 2 : 2),
  }
}

function parseLevels(value: string): number[] | null {
  const parts = value.split(/[\s,;]+/).map((part) => part.trim()).filter(Boolean)
  if (!parts.length || parts.length > 100) return null
  const levels = parts.map(Number)
  if (levels.some((level) => !Number.isFinite(level))) return null
  return Array.from(new Set(levels))
}

function objectTitle(drawing: ChartDrawing | null) {
  if (!drawing) return 'New drawing defaults'
  const titles: Record<ChartDrawing['type'], string> = {
    trendline: 'Trend Line',
    ray: 'Ray',
    horizontal: 'Horizontal Line',
    horizontal_ray: 'Horizontal Ray',
    horizontal_segment: 'Horizontal Segment',
    parallel_channel: 'Parallel Channel',
    rectangle: 'Rectangle',
    measure: 'Price Range',
    fib: 'Fib Retracement',
    long_position: 'Long Position',
    short_position: 'Short Position',
    note: 'Text Note',
  }
  return `${titles[drawing.type]} settings`
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="drawing-settings-field">
      <span>{label}</span>
      {children}
    </label>
  )
}

function PointFields({
  label,
  time,
  price,
  onTimeChange,
  onPriceChange,
  priceDisabled = false,
}: {
  label: string
  time: string
  price: string
  onTimeChange: (value: string) => void
  onPriceChange: (value: string) => void
  priceDisabled?: boolean
}) {
  return (
    <fieldset className="drawing-settings-point">
      <legend>{label}</legend>
      <Field label="Time">
        <input type="datetime-local" step="1" value={time} onChange={(event) => onTimeChange(event.target.value)} />
      </Field>
      <Field label="Price">
        <input type="number" step="any" value={price} disabled={priceDisabled} onChange={(event) => onPriceChange(event.target.value)} />
      </Field>
    </fieldset>
  )
}

export default function DrawingSettingsDialog({
  drawing,
  defaults,
  onApply,
  onClose,
  onDelete,
  onEditNote,
}: Props) {
  const [tab, setTab] = useState<Tab>('style')
  const [draft, setDraft] = useState(() => makeDraft(drawing, defaults))
  const [error, setError] = useState('')
  const hasTwoPoints = !!drawing?.p2
  const isPosition = drawing?.type === 'long_position' || drawing?.type === 'short_position'
  const isRectangle = drawing?.type === 'rectangle'
  const isParallelChannel = drawing?.type === 'parallel_channel'
  const isFib = drawing?.type === 'fib'
  const isExtendableLine = drawing?.type === 'trendline' || drawing?.type === 'ray'

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const update = (changes: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...changes }))
    setError('')
  }

  const apply = () => {
    const updates: DrawingSettingsUpdate = {
      color: draft.color,
      lineStyle: draft.lineStyle,
      lineWidth: draft.lineWidth,
    }

    if (drawing) {
      const p1Time = fromLocalDateTime(draft.p1Time)
      const p1Price = Number(draft.p1Price)
      if (p1Time == null || !Number.isFinite(p1Price)) {
        setTab('coordinates')
        setError('Enter a valid time and price for Point 1.')
        return
      }
      updates.p1 = { time: p1Time, price: p1Price }
      if (hasTwoPoints) {
        const p2Time = fromLocalDateTime(draft.p2Time)
        const p2Price = drawing.type === 'horizontal_segment' ? p1Price : Number(draft.p2Price)
        if (p2Time == null || !Number.isFinite(p2Price)) {
          setTab('coordinates')
          setError('Enter a valid time and price for Point 2.')
          return
        }
        updates.p2 = { time: p2Time, price: p2Price }
      }
      if (isParallelChannel) {
        const p3Time = fromLocalDateTime(draft.p3Time)
        const p3Price = Number(draft.p3Price)
        if (p3Time == null || !Number.isFinite(p3Price)) {
          setTab('coordinates')
          setError('Enter a valid time and price for Point 3.')
          return
        }
        updates.p3 = { time: p3Time, price: p3Price }
      }
      if (isPosition) {
        const tpTime = fromLocalDateTime(draft.tpTime)
        const tpPrice = draft.tpPrice.trim() ? Number(draft.tpPrice) : null
        if (draft.tpPrice.trim() && (tpTime == null || !Number.isFinite(tpPrice))) {
          setTab('coordinates')
          setError('Enter a valid time and price for the take-profit point.')
          return
        }
        updates.tp = tpPrice == null || tpTime == null ? undefined : { time: tpTime, price: tpPrice }
        const riskReward = Number(draft.riskReward)
        if (!Number.isFinite(riskReward) || riskReward <= 0) {
          setTab('style')
          setError('Risk/reward must be greater than zero.')
          return
        }
        updates.riskReward = riskReward
      }

      updates.visible = draft.visible
      if (isExtendableLine) {
        updates.extendLeft = draft.extendLeft
        updates.extendRight = draft.extendRight
      }
      if (drawing.type === 'horizontal_ray') updates.extendLeft = draft.extendLeft
      if (isRectangle || isParallelChannel) {
        updates.fillColor = draft.fillColor
        updates.fillOpacity = Math.max(0, Math.min(1, draft.fillOpacity))
      }
      if (isFib) {
        const levels = parseLevels(draft.levelsText)
        if (!levels) {
          setTab('style')
          setError('Enter one or more numeric Fibonacci levels.')
          return
        }
        const levelLabels = parseLevelLabels(draft.levelLabelsText)
        if (!levelLabels) {
          setTab('style')
          setError('Use one custom level label per line, such as “-1 = X”.')
          return
        }
        updates.levels = levels
        updates.levelLabels = levelLabels
        updates.showLabels = draft.showLabels
        updates.label = draft.label.trim()
      }
      if (drawing.type === 'note') updates.text = draft.text
    }

    onApply(updates)
    onClose()
  }

  return (
    <div
      className="drawing-settings-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="drawing-settings-dialog" role="dialog" aria-modal="true" aria-label={objectTitle(drawing)}>
        <header className="drawing-settings-header">
          <div>
            <h2>{objectTitle(drawing)}</h2>
            {drawing && <span>Changes apply to this object only</span>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close drawing settings">×</button>
        </header>

        <nav className="drawing-settings-tabs" aria-label="Object settings tabs">
          <button type="button" className={tab === 'style' ? 'active' : ''} onClick={() => setTab('style')}>Style</button>
          {drawing && <button type="button" className={tab === 'coordinates' ? 'active' : ''} onClick={() => setTab('coordinates')}>Coordinates</button>}
          {drawing && <button type="button" className={tab === 'visibility' ? 'active' : ''} onClick={() => setTab('visibility')}>Visibility</button>}
        </nav>

        <div className="drawing-settings-content">
          {tab === 'style' && (
            <div className="drawing-settings-panel">
              {!isPosition && (
                <>
                  <Field label="Color">
                    <input type="color" value={draft.color} onChange={(event) => update({ color: event.target.value })} />
                  </Field>
                  <Field label="Line style">
                    <select value={draft.lineStyle} onChange={(event) => update({ lineStyle: event.target.value as Draft['lineStyle'] })}>
                      <option value="solid">Solid</option>
                      <option value="dashed">Dashed</option>
                      <option value="dotted">Dotted</option>
                    </select>
                  </Field>
                  <Field label={`Line width · ${draft.lineWidth}px`}>
                    <input type="range" min="1" max="5" step="1" value={draft.lineWidth} onChange={(event) => update({ lineWidth: Number(event.target.value) })} />
                  </Field>
                </>
              )}
              {isExtendableLine && (
                <div className="drawing-settings-options">
                  <label className="drawing-settings-checkbox">
                    <input type="checkbox" checked={draft.extendLeft} onChange={(event) => update({ extendLeft: event.target.checked })} />
                    Extend left
                  </label>
                  <label className="drawing-settings-checkbox">
                    <input type="checkbox" checked={draft.extendRight} onChange={(event) => update({ extendRight: event.target.checked })} />
                    Extend right
                  </label>
                </div>
              )}
              {drawing?.type === 'horizontal_ray' && (
                <label className="drawing-settings-checkbox">
                  <input type="checkbox" checked={draft.extendLeft} onChange={(event) => update({ extendLeft: event.target.checked })} />
                  Extend left
                </label>
              )}
              {(isRectangle || isParallelChannel) && (
                <>
                  <Field label="Fill color">
                    <input type="color" value={draft.fillColor} onChange={(event) => update({ fillColor: event.target.value })} />
                  </Field>
                  <Field label={`Fill opacity · ${Math.round(draft.fillOpacity * 100)}%`}>
                    <input type="range" min="0" max="1" step="0.05" value={draft.fillOpacity} onChange={(event) => update({ fillOpacity: Number(event.target.value) })} />
                  </Field>
                </>
              )}
              {isFib && (
                <>
                  <Field label="Drawing label">
                    <input
                      type="text"
                      value={draft.label}
                      maxLength={60}
                      placeholder="e.g. Daily retracement"
                      onChange={(event) => update({ label: event.target.value })}
                    />
                  </Field>
                  <label className="drawing-settings-textarea">
                    <span>Fibonacci levels</span>
                    <textarea value={draft.levelsText} onChange={(event) => update({ levelsText: event.target.value })} rows={4} />
                  </label>
                  <label className="drawing-settings-textarea">
                    <span>Custom level labels · one per line: ratio = label</span>
                    <textarea
                      value={draft.levelLabelsText}
                      onChange={(event) => update({ levelLabelsText: event.target.value })}
                      rows={3}
                      placeholder={'-1 = X\n0 = Y'}
                      spellCheck={false}
                    />
                  </label>
                  <label className="drawing-settings-checkbox">
                    <input type="checkbox" checked={draft.showLabels} onChange={(event) => update({ showLabels: event.target.checked })} />
                    Show level labels
                  </label>
                </>
              )}
              {isPosition && (
                <Field label="Risk/reward ratio · 1 :">
                  <input type="number" min="0.1" max="100" step="0.1" value={draft.riskReward} onChange={(event) => update({ riskReward: event.target.value })} />
                </Field>
              )}
              {drawing?.type === 'note' && (
                <label className="drawing-settings-textarea">
                  <span>Text</span>
                  <textarea value={draft.text} onChange={(event) => update({ text: event.target.value })} rows={5} maxLength={2000} />
                </label>
              )}
              {drawing?.type === 'note' && (
                <button type="button" className="drawing-settings-secondary" onClick={() => { onClose(); onEditNote() }}>Edit note position on chart</button>
              )}
            </div>
          )}

          {tab === 'coordinates' && drawing && (
            <div className="drawing-settings-coordinates">
              <PointFields
                label="Point 1"
                time={draft.p1Time}
                price={draft.p1Price}
                onTimeChange={(value) => update({ p1Time: value })}
                onPriceChange={(value) => update({
                  p1Price: value,
                  ...(drawing?.type === 'horizontal_segment' ? { p2Price: value } : {}),
                })}
              />
              {hasTwoPoints && (
                <PointFields
                  label="Point 2"
                  time={draft.p2Time}
                  price={draft.p2Price}
                  onTimeChange={(value) => update({ p2Time: value })}
                  priceDisabled={drawing?.type === 'horizontal_segment'}
                  onPriceChange={(value) => update({ p2Price: value })}
                />
              )}
              {isParallelChannel && (
                <PointFields
                  label="Point 3 · channel offset"
                  time={draft.p3Time}
                  price={draft.p3Price}
                  onTimeChange={(value) => update({ p3Time: value })}
                  onPriceChange={(value) => update({ p3Price: value })}
                />
              )}
              {isPosition && (
                <PointFields
                  label="Take profit (optional)"
                  time={draft.tpTime}
                  price={draft.tpPrice}
                  onTimeChange={(value) => update({ tpTime: value })}
                  onPriceChange={(value) => update({ tpPrice: value })}
                />
              )}
            </div>
          )}

          {tab === 'visibility' && drawing && (
            <div className="drawing-settings-panel">
              <label className="drawing-settings-checkbox">
                <input type="checkbox" checked={draft.visible} onChange={(event) => update({ visible: event.target.checked })} />
                Show this object on the chart
              </label>
              <p className="drawing-settings-help">Hidden objects remain saved. Reopen this dialog while the object is selected to show it again.</p>
            </div>
          )}
          {error && <p className="drawing-settings-error" role="alert">{error}</p>}
        </div>

        <footer className="drawing-settings-footer">
          {drawing ? <button type="button" className="drawing-settings-delete" onClick={() => { onDelete(); onClose() }}>Delete</button> : <span className="drawing-settings-note">Applies to new drawings</span>}
          <div>
            <button type="button" className="drawing-settings-cancel" onClick={onClose}>Cancel</button>
            <button type="button" className="drawing-settings-apply" onClick={apply}>Apply</button>
          </div>
        </footer>
      </section>
    </div>
  )
}
