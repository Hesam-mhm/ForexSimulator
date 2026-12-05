import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import type { ChartDrawing, DrawingSettingsUpdate, DrawingTool } from '../types'
import DrawingSettingsDialog from './DrawingSettingsDialog'
import { updateChartWorkspace, useChartWorkspace } from './chartWorkspace'
import './DrawingToolbar.css'

type Props = {
  activeTool: DrawingTool | null
  onSelectTool: (t: DrawingTool) => void
  onClearAll: () => void
  hasDrawings: boolean
  fibLevels: number[]
  onFibLevelsChange: (levels: number[]) => void
  fibShowLabels: boolean
  fibLabel: string
  fibLevelLabels: Record<string, string>
  onFibLabelsChange: (showLabels: boolean, label: string, levelLabels: Record<string, string>) => void
  selectedFibId: string | null
  selectedDrawing: ChartDrawing | null
  styleOpenRequest: number
  drawingColor: string
  drawingLineStyle: NonNullable<ChartDrawing['lineStyle']>
  drawingLineWidth: number
  onDrawingStyleChange: (style: DrawingSettingsUpdate) => void
  onDeleteSelected: () => void
  onEditSelectedNote: () => void
}

type ToolItem = {
  id: DrawingTool
  title: string
  icon: JSX.Element
}

type ToolCategory = 'cursor' | 'lines' | 'fibonacci' | 'shapes' | 'positions' | 'annotations'

const TOOL_CATEGORIES: { id: ToolCategory; label: string; icon: string }[] = [
  { id: 'cursor', label: 'Cursor', icon: '↖' },
  { id: 'lines', label: 'Lines', icon: '╱' },
  { id: 'fibonacci', label: 'Fibonacci', icon: 'Ⅲ' },
  { id: 'shapes', label: 'Shapes & zones', icon: '▱' },
  { id: 'positions', label: 'Positions', icon: '↕' },
  { id: 'annotations', label: 'Measure & notes', icon: '⌁' },
]

const TOOL_CATEGORY: Record<DrawingTool, ToolCategory> = {
  cursor: 'cursor',
  trendline: 'lines',
  ray: 'lines',
  horizontal: 'lines',
  horizontal_ray: 'lines',
  horizontal_segment: 'lines',
  parallel_channel: 'lines',
  rectangle: 'shapes',
  measure: 'annotations',
  fib: 'fibonacci',
  long_position: 'positions',
  short_position: 'positions',
  note: 'annotations',
}

const VALID_TOOL_IDS: DrawingTool[] = [
  'cursor', 'trendline', 'ray', 'horizontal', 'horizontal_ray', 'horizontal_segment', 'parallel_channel', 'rectangle',
  'measure', 'fib', 'long_position', 'short_position', 'note',
]

function loadFavoriteTools(): DrawingTool[] {
  try {
    const saved = JSON.parse(localStorage.getItem('fps_chart_favorite_tools_v1') ?? '[]')
    if (!Array.isArray(saved)) return []
    return Array.from(new Set(saved.filter((id): id is DrawingTool => VALID_TOOL_IDS.includes(id))))
  } catch {
    return []
  }
}

const DEFAULT_FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]

function parseLevels(raw: string): number[] | null {
  const parts = raw
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (!parts.length) return null
  const nums = parts.map((p) => Number(p))
  if (nums.length > 100 || nums.some((n) => !Number.isFinite(n))) return null
  // keep the editor input order (users often add extension levels above 1)
  return Array.from(new Set(nums))
}

function parseLevelLabels(raw: string): Record<string, string> | null {
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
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

function formatLevelLabels(labels: Record<string, string>) {
  return Object.entries(labels).map(([level, label]) => `${level} = ${label}`).join('\n')
}

export default function DrawingToolbar({
  activeTool,
  onSelectTool,
  onClearAll,
  hasDrawings,
  fibLevels,
  onFibLevelsChange,
  fibShowLabels,
  fibLabel,
  fibLevelLabels,
  onFibLabelsChange,
  selectedFibId,
  selectedDrawing,
  styleOpenRequest,
  drawingColor,
  drawingLineStyle,
  drawingLineWidth,
  onDrawingStyleChange,
  onDeleteSelected,
  onEditSelectedNote,
}: Props) {
  const workspace = useChartWorkspace()
  const [styleOpen, setStyleOpen] = useState(false)
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false)
  const [activeCategory, setActiveCategory] = useState<ToolCategory>('lines')
  const [favoriteTools, setFavoriteTools] = useState<DrawingTool[]>(
    () => workspace.data?.favoriteTools ?? loadFavoriteTools(),
  )
  const [favoriteToolsPosition, setFavoriteToolsPosition] = useState(
    () => workspace.data?.favoriteToolsPosition ?? { x: 54, y: 56 },
  )
  const [floatingRoot, setFloatingRoot] = useState<HTMLElement | null>(null)
  const [floatingMenuDragging, setFloatingMenuDragging] = useState(false)
  const [levelsText, setLevelsText] = useState(fibLevels.join(', '))
  const [fibLabelText, setFibLabelText] = useState(fibLabel)
  const [fibLevelLabelsText, setFibLevelLabelsText] = useState(formatLevelLabels(fibLevelLabels))
  const [fibLabelsVisible, setFibLabelsVisible] = useState(fibShowLabels)
  const [levelsError, setLevelsError] = useState(false)
  const [levelLabelsError, setLevelLabelsError] = useState(false)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const floatingMenuRef = useRef<HTMLDivElement>(null)
  const floatingDragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
  } | null>(null)

  useEffect(() => {
    setLevelsText(fibLevels.join(', '))
  }, [fibLevels])

  useEffect(() => {
    setFibLabelText(fibLabel)
  }, [fibLabel])

  useEffect(() => {
    setFibLabelsVisible(fibShowLabels)
  }, [fibShowLabels])

  useEffect(() => {
    setFibLevelLabelsText(formatLevelLabels(fibLevelLabels))
  }, [fibLevelLabels])

  useEffect(() => {
    if (workspace.loadId > 0 && workspace.data) {
      setFavoriteTools(workspace.data.favoriteTools)
      setFavoriteToolsPosition(workspace.data.favoriteToolsPosition)
    }
  }, [workspace.loadId])

  useEffect(() => {
    const root = toolbarRef.current?.closest('.tv-chart-wrapper')
    setFloatingRoot(root instanceof HTMLElement ? root : null)
  }, [])

  useEffect(() => {
    if (!toolsMenuOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setToolsMenuOpen(false)
    }
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!toolbarRef.current?.contains(event.target as Node)) setToolsMenuOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    window.addEventListener('pointerdown', closeOnOutsideClick)
    return () => {
      window.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('pointerdown', closeOnOutsideClick)
    }
  }, [toolsMenuOpen])

  useEffect(() => {
    setStyleOpen(false)
  }, [selectedDrawing?.id])

  useEffect(() => {
    if (styleOpenRequest > 0) setStyleOpen(true)
  }, [styleOpenRequest])

  const applyFibSettings = () => {
    const parsed = parseLevels(levelsText)
    const parsedLabels = parseLevelLabels(fibLevelLabelsText)
    if (!parsed) {
      setLevelsError(true)
      return
    }
    if (!parsedLabels) {
      setLevelLabelsError(true)
      return
    }
    setLevelsError(false)
    setLevelLabelsError(false)
    onFibLevelsChange(parsed)
    onFibLabelsChange(fibLabelsVisible, fibLabelText.slice(0, 60), parsedLabels)
  }

  const tools: ToolItem[] = [
    {
      id: 'cursor',
      title: 'Cursor / Select (V)',
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M4 4l7 17 2.5-6.5L20 12 4 4z" />
        </svg>
      ),
    },
    {
      id: 'trendline',
      title: 'Trendline (Alt+T)',
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="5" cy="19" r="2" fill="currentColor" />
          <circle cx="19" cy="5" r="2" fill="currentColor" />
          <line x1="6.5" y1="17.5" x2="17.5" y2="6.5" />
        </svg>
      ),
    },
    {
      id: 'parallel_channel',
      title: 'Parallel Channel (3 clicks)',
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
          <path d="M4 18 18 5M7 21 21 8M4 18l3 3M18 5l3 3" />
          <path d="M8 14 14 8" strokeDasharray="2 2" />
        </svg>
      ),
    },
    {
      id: 'ray',
      title: 'Ray Line (Ray extended to infinity)',
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="5" cy="19" r="2" fill="currentColor" />
          <line x1="6.5" y1="17.5" x2="21" y2="3" />
          <polyline points="15 3 21 3 21 9" />
        </svg>
      ),
    },
    {
      id: 'horizontal',
      title: 'Horizontal Line (Alt+H)',
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <line x1="2" y1="12" x2="22" y2="12" />
          <circle cx="12" cy="12" r="2" fill="currentColor" />
        </svg>
      ),
    },
    {
      id: 'horizontal_segment',
      title: 'Horizontal Segment (Shift+C)',
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="5" cy="12" r="2" fill="currentColor" />
          <line x1="7" y1="12" x2="17" y2="12" />
          <circle cx="19" cy="12" r="2" fill="currentColor" />
        </svg>
      ),
    },
    {
      id: 'horizontal_ray',
      title: 'Horizontal Ray (Alt+J)',
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="6" cy="12" r="2" fill="currentColor" />
          <line x1="8" y1="12" x2="22" y2="12" />
          <polyline points="18 8 22 12 18 16" />
        </svg>
      ),
    },
    {
      id: 'rectangle',
      title: 'Rectangle / Zone (Supply & Demand)',
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="6" width="18" height="12" rx="2" />
        </svg>
      ),
    },
    {
      id: 'fib',
      title: 'Fibonacci Retracement (custom levels)',
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
          <line x1="3" y1="4" x2="21" y2="4" />
          <line x1="3" y1="8" x2="21" y2="8" />
          <line x1="3" y1="12" x2="21" y2="12" />
          <line x1="3" y1="16" x2="21" y2="16" />
          <line x1="3" y1="20" x2="21" y2="20" />
          <line x1="12" y1="2" x2="12" y2="22" strokeDasharray="2 2" />
        </svg>
      ),
    },
    {
      id: 'long_position',
      title: 'Long Position (entry, then stop loss; default 1:2 R:R)',
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
          <rect x="4" y="3" width="16" height="8" fill="#26a69a" fillOpacity="0.28" stroke="#26a69a" />
          <rect x="4" y="11" width="16" height="10" fill="#ef5350" fillOpacity="0.25" stroke="#ef5350" />
          <line x1="2" y1="11" x2="22" y2="11" />
        </svg>
      ),
    },
    {
      id: 'short_position',
      title: 'Short Position (entry, then stop loss; default 1:2 R:R)',
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
          <rect x="4" y="3" width="16" height="10" fill="#ef5350" fillOpacity="0.25" stroke="#ef5350" />
          <rect x="4" y="13" width="16" height="8" fill="#26a69a" fillOpacity="0.28" stroke="#26a69a" />
          <line x1="2" y1="13" x2="22" y2="13" />
        </svg>
      ),
    },
    {
      id: 'measure',
      title: 'Price Range / Measure (Shift+Click)',
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M2 12h20M7 8v8M12 9v6M17 8v8M2 5v14M22 5v14" />
        </svg>
      ),
    },
    {
      id: 'note',
      title: 'Chart note (click to add)',
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M5 3h10l4 4v14H5zM15 3v5h4M8 12h8M8 16h6" />
        </svg>
      ),
    },
  ]

  const favoriteToolItems = favoriteTools
    .map((id) => tools.find((tool) => tool.id === id))
    .filter((tool): tool is ToolItem => !!tool)
  const categoryTools = tools.filter((tool) => TOOL_CATEGORY[tool.id] === activeCategory)

  const clampFavoriteToolsPosition = (x: number, y: number) => {
    const maxX = Math.max(0, (floatingRoot?.clientWidth ?? window.innerWidth) - (floatingMenuRef.current?.offsetWidth ?? 190))
    const maxY = Math.max(0, (floatingRoot?.clientHeight ?? window.innerHeight) - (floatingMenuRef.current?.offsetHeight ?? 42))
    return {
      x: Math.round(Math.max(0, Math.min(x, maxX))),
      y: Math.round(Math.max(0, Math.min(y, maxY))),
    }
  }

  const startFloatingMenuDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    floatingDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: favoriteToolsPosition.x,
      originY: favoriteToolsPosition.y,
    }
    setFloatingMenuDragging(true)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const moveFloatingMenu = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = floatingDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    setFavoriteToolsPosition(clampFavoriteToolsPosition(
      drag.originX + event.clientX - drag.startX,
      drag.originY + event.clientY - drag.startY,
    ))
  }

  const finishFloatingMenuDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = floatingDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const position = clampFavoriteToolsPosition(
      drag.originX + event.clientX - drag.startX,
      drag.originY + event.clientY - drag.startY,
    )
    floatingDragRef.current = null
    setFloatingMenuDragging(false)
    setFavoriteToolsPosition(position)
    updateChartWorkspace({ favoriteToolsPosition: position })
  }

  useEffect(() => {
    if (!floatingRoot || favoriteToolItems.length === 0 || typeof ResizeObserver === 'undefined') return
    const clampPosition = () => {
      setFavoriteToolsPosition((current) => {
        const next = clampFavoriteToolsPosition(current.x, current.y)
        return next.x === current.x && next.y === current.y ? current : next
      })
    }
    const observer = new ResizeObserver(clampPosition)
    observer.observe(floatingRoot)
    if (floatingMenuRef.current) observer.observe(floatingMenuRef.current)
    clampPosition()
    return () => observer.disconnect()
  }, [floatingRoot, favoriteToolItems.length])

  const selectTool = (tool: DrawingTool) => {
    onSelectTool(activeTool === tool && tool !== 'cursor' ? 'cursor' : tool)
    setToolsMenuOpen(false)
    setStyleOpen(false)
  }

  const toggleFavorite = (tool: DrawingTool) => {
    const next = favoriteTools.includes(tool)
      ? favoriteTools.filter((id) => id !== tool)
      : [...favoriteTools, tool]
    setFavoriteTools(next)
    updateChartWorkspace({ favoriteTools: next })
  }

  return (
    <div className="tv-drawing-toolbar" ref={toolbarRef}>
      <button
        className={`tv-tool-btn tv-tools-menu-button ${toolsMenuOpen ? 'tv-tool-btn-active' : ''}`}
        onClick={() => {
          setToolsMenuOpen((open) => !open)
          setStyleOpen(false)
        }}
        title="Browse categorized drawing tools"
        aria-label="Browse drawing tools"
        aria-expanded={toolsMenuOpen}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="3" width="7" height="7" rx="1" />
          <rect x="14" y="3" width="7" height="7" rx="1" />
          <rect x="3" y="14" width="7" height="7" rx="1" />
          <rect x="14" y="14" width="7" height="7" rx="1" />
        </svg>
      </button>


      {toolsMenuOpen && (
        <div className="tv-tool-catalog" role="dialog" aria-label="Drawing tools">
          <div className="tv-tool-catalog-header">
            <div>
              <strong>Drawing tools</strong>
              <span>Choose a tool or add it to Most Used</span>
            </div>
            <button className="tv-tool-catalog-close" onClick={() => setToolsMenuOpen(false)} aria-label="Close tools menu">×</button>
          </div>
          <div className="tv-tool-catalog-body">
            <nav className="tv-tool-categories" aria-label="Tool categories">
              {TOOL_CATEGORIES.map((category) => (
                <button
                  key={category.id}
                  className={activeCategory === category.id ? 'active' : ''}
                  onClick={() => setActiveCategory(category.id)}
                  aria-current={activeCategory === category.id ? 'page' : undefined}
                >
                  <span aria-hidden="true">{category.icon}</span>
                  {category.label}
                  <small>{tools.filter((tool) => TOOL_CATEGORY[tool.id] === category.id).length}</small>
                </button>
              ))}
            </nav>
            <div className="tv-tool-category-list">
              <div className="tv-tool-category-title">{TOOL_CATEGORIES.find((category) => category.id === activeCategory)?.label}</div>
              {activeCategory === 'fibonacci' && (
                <section className="tv-fib-settings" aria-label="Fibonacci settings">
                  <label className="tv-fib-settings-field">
                    <span>Levels</span>
                    <input
                      className={`tv-fib-levels-input ${levelsError ? 'tv-fib-levels-invalid' : ''}`}
                      value={levelsText}
                      onChange={(event) => {
                        setLevelsText(event.target.value)
                        setLevelsError(false)
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') applyFibSettings()
                      }}
                      placeholder="0, 0.236, 0.382, 0.5, 0.618, 0.786, 1"
                    />
                  </label>
                  {levelsError && <div className="tv-fib-error">Enter up to 100 numeric ratios separated by commas.</div>}
                  <label className="tv-fib-settings-field">
                    <span>Drawing label</span>
                    <input
                      className="tv-fib-label-input"
                      type="text"
                      maxLength={60}
                      value={fibLabelText}
                      onChange={(event) => setFibLabelText(event.target.value)}
                      placeholder="e.g. Daily retracement"
                    />
                  </label>
                  <label className="tv-fib-settings-field">
                    <span>Custom level labels · one per line: ratio = label</span>
                    <textarea
                      className={`tv-fib-level-labels-input ${levelLabelsError ? 'tv-fib-level-labels-invalid' : ''}`}
                      value={fibLevelLabelsText}
                      onChange={(event) => {
                        setFibLevelLabelsText(event.target.value)
                        setLevelLabelsError(false)
                      }}
                      rows={3}
                      placeholder={'-1 = X\n0 = Y'}
                      spellCheck={false}
                    />
                  </label>
                  {levelLabelsError && <div className="tv-fib-error">Use lines like “-1 = X” with a numeric ratio and a label.</div>}
                  <label className="tv-fib-settings-toggle">
                    <input
                      type="checkbox"
                      checked={fibLabelsVisible}
                      onChange={(event) => setFibLabelsVisible(event.target.checked)}
                    />
                    Show level labels on chart
                  </label>
                  <div className="tv-fib-settings-actions">
                    <button className="btn btn-secondary btn-tiny" onClick={() => setLevelsText(DEFAULT_FIB_LEVELS.join(', '))}>
                      Defaults
                    </button>
                    <button className="btn btn-buy btn-tiny" onClick={applyFibSettings}>
                      Apply
                    </button>
                  </div>
                  <p className="tv-fib-settings-note">
                    {selectedFibId ? 'Applies to the selected Fibonacci drawing and new drawings.' : 'Applies to new Fibonacci drawings.'}
                  </p>
                </section>
              )}
              {categoryTools.map((tool) => {
                const isFavorite = favoriteTools.includes(tool.id)
                return (
                  <div className={`tv-tool-catalog-item ${activeTool === tool.id ? 'selected' : ''}`} key={tool.id}>
                    <button className="tv-tool-catalog-select" onClick={() => selectTool(tool.id)} title={tool.title}>
                      <span className="tv-tool-catalog-icon">{tool.icon}</span>
                      <span>{tool.title.replace(/\s*\([^)]*\)/, '')}</span>
                    </button>
                    <button
                      className={`tv-tool-favorite-button ${isFavorite ? 'is-favorite' : ''}`}
                      onClick={() => toggleFavorite(tool.id)}
                      title={isFavorite ? 'Remove from Most Used' : 'Add to Most Used'}
                      aria-label={isFavorite ? `Remove ${tool.title} from Most Used` : `Add ${tool.title} to Most Used`}
                      aria-pressed={isFavorite}
                    >
                      {isFavorite ? '♥' : '♡'}
                    </button>
                  </div>
                )
              })}
              <p className="tv-tool-catalog-hint">Most Used tools float over the chart. Drag the grip to reposition the bar.</p>
            </div>
          </div>
        </div>
      )}

      <div className="tv-tool-divider" />

      <button
        className={`tv-tool-btn ${styleOpen ? 'tv-tool-btn-active' : ''}`}
        onClick={() => {
          if (!selectedDrawing) setStyleOpen((v) => !v);
        }}
        disabled={!!selectedDrawing}
        title={selectedDrawing ? 'Right-click the drawing to open its settings' : 'Default drawing settings for new objects'}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M4 20l4.5-1 10.8-10.8a2.1 2.1 0 0 0-3-3L5.5 16 4 20z" />
          <path d="M14.5 6.5l3 3" />
        </svg>
      </button>

      {styleOpen && createPortal(
        <DrawingSettingsDialog
          drawing={selectedDrawing}
          defaults={{ color: drawingColor, lineStyle: drawingLineStyle, lineWidth: drawingLineWidth }}
          onApply={onDrawingStyleChange}
          onClose={() => setStyleOpen(false)}
          onDelete={onDeleteSelected}
          onEditNote={onEditSelectedNote}
        />,
        document.body,
      )}


      {hasDrawings && (
        <button className="tv-tool-btn tv-tool-trash" onClick={onClearAll} title="Remove all drawings">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <polyline points="3 6 5 6 21 6" />
            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          </svg>
        </button>
      )}


      {floatingRoot && favoriteToolItems.length > 0 && createPortal(
        <div
          ref={floatingMenuRef}
          className={`tv-floating-tools${floatingMenuDragging ? ' is-dragging' : ''}`}
          style={{ left: favoriteToolsPosition.x, top: favoriteToolsPosition.y }}
          role="toolbar"
          aria-label="Most Used drawing tools"
          title="Most Used tools — drag the grip to reposition"
        >
          <button
            type="button"
            className="tv-floating-tools-grip"
            aria-label="Drag Most Used toolbar"
            title="Drag to move Most Used tools"
            onPointerDown={startFloatingMenuDrag}
            onPointerMove={moveFloatingMenu}
            onPointerUp={finishFloatingMenuDrag}
            onPointerCancel={finishFloatingMenuDrag}
          >
            <svg width="14" height="20" viewBox="0 0 14 20" fill="currentColor" aria-hidden="true">
              <circle cx="4" cy="4" r="1.4" /><circle cx="10" cy="4" r="1.4" />
              <circle cx="4" cy="10" r="1.4" /><circle cx="10" cy="10" r="1.4" />
              <circle cx="4" cy="16" r="1.4" /><circle cx="10" cy="16" r="1.4" />
            </svg>
          </button>
          <div className="tv-floating-tools-items">
            {favoriteToolItems.map((tool) => (
              <button
                key={tool.id}
                type="button"
                className={`tv-floating-tool${activeTool === tool.id ? ' tv-tool-btn-active' : ''}`}
                onClick={() => selectTool(tool.id)}
                title={tool.title}
                aria-label={`Select ${tool.title}`}
                aria-pressed={activeTool === tool.id}
              >
                {tool.icon}
              </button>
            ))}
          </div>
        </div>,
        floatingRoot,
      )}
    </div>
  )
}

export { DEFAULT_FIB_LEVELS }
