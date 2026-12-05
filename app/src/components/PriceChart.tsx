import { createPortal } from "react-dom";
import {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  createChart,
  ColorType,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
  type Time,
  type Logical,
  type LineWidth,
  TickMarkType,
} from "lightweight-charts";
import type { PriceEngine, Candle } from "../engine/priceEngine";

import type {
  ChartDrawing,
  ClosedTrade,
  EntryEmaMetrics,
  DraftOrder,
  DrawingSettingsUpdate,
  DrawingTool,
  OrderKind,
  PendingOrder,
  Position,
  Side,
  Speed,
} from "../types";
import { DRAFT_ORDER_ID } from "../types";
import type { IndicatorPoint } from "../indicators/compute";
import {
  buildIndicatorCache,
  updateLastIndicator,
  type IncrementalIndicatorCache,
} from "../indicators/incremental";
import {
  INDICATOR_DEFS,
  type EmaSettings,
  type IndicatorId,
  type IndicatorState,
} from "../indicators/types";

import {
  calculateSessionLevels,
  londonOpenTimestamp,
  nyOpenTimestamp,
  tokyoOpenTimestamp,
  type SessionLevelsSettings,
} from "../indicators/sessionLevels";

import DrawingToolbar, { DEFAULT_FIB_LEVELS } from "./DrawingToolbar";
import IndicatorMenu from "./IndicatorMenu";
import { SYMBOL_MAP, type SymbolId } from "../symbols";

import ChartSettingsDialog from "./ChartSettingsDialog";
import ChartWorkspaceControl from "./ChartWorkspaceControl";
import {
  createLocalChartWorkspace,
  drawingsStorageKey,
  getChartWorkspaceState,
  updateChartWorkspace,
  useChartWorkspace,
  type ChartWorkspaceData,
} from "./chartWorkspace";
import {
  CHART_APPEARANCE_KEY,
  normalizeChartAppearance,
  type ChartAppearance,
} from "./chartSettings";


type Props = {
  engine: PriceEngine;
  controlsHost: HTMLDivElement | null;
  playing: boolean;
  speed: Speed;
  onPlayToggle: () => void;
  onSpeedChange: (speed: Speed) => void;
  onJump: (time: number) => void;
  onSaveProgress: (simTime: number) => void;
  autoSaveEnabled: boolean;
  onAutoSaveToggle: () => void;
  moreCandlesMode: boolean;
  onToggleMoreCandlesMode: () => void;
  symbol: SymbolId;
  /** Active account profile — drawings are scoped to it. */
  profileId: string;
  positions: Position[];
  pendingOrders: PendingOrder[];
  /** Closed trades of the active profile — rendered as risk/reward boxes. */
  history: ClosedTrade[];
  draft: DraftOrder;
  draftPriceValid: boolean;
  onCancelPending: (id: number) => void;
  onClosePosition: (id: number) => void;
  onHalfClosePosition: (id: number) => void;
  onRiskFreePosition: (id: number) => void;
  onOrderLineChange: (
    id: number,
    kind: "sl" | "tp" | "trigger",
    price: number,
  ) => void;
  quickLot: number;
  onQuickLotChange: (lot: number) => void;
  riskSizingEnabled: boolean;
  riskPercent: number;
  quickStopDistance: number;
  onRiskSizingChange: (enabled: boolean) => void;
  onRiskPercentChange: (percent: number) => void;
  draftLot: number | null;
  canConfirmDraft: boolean;
  onConfirmDraft: () => void;
  onCancelDraft: () => void;
  onEntryEmaMetricsChange: (metrics: EntryEmaMetrics | null) => void;
  onMarketOrder: (
    side: Side,
    lot: number,
    risk: { percent: number; stopDistance: number } | null,
  ) => boolean;
  onPendingOrder: (
    side: Side,
    kind: OrderKind,
    lot: number,
    risk: { percent: number; stopDistance: number } | null,
  ) => boolean;
};

type OrderLineKind = "sl" | "tp" | "trigger";
type ChartPoint = { time: number; price: number };

type NoteEditorState = {
  drawingId: string | null;
  point: ChartPoint;
  left: number;
  top: number;
  text: string;
};
type OverlayRendererHandle = { refresh: () => void };
type OverlayRendererProps = { render: () => ReactNode };

const OverlayRenderer = memo(
  forwardRef<OverlayRendererHandle, OverlayRendererProps>(
    function OverlayRenderer({ render }, ref) {
      const [, setRevision] = useState(0);
      useImperativeHandle(
        ref,
        () => ({
          refresh: () => setRevision((revision) => revision + 1),
        }),
        [],
      );
      return <>{render()}</>;
    },
  ),
);

/** Unifies filled positions, pending stop/limit orders, and the in-progress
 *  draft into one shape so the SL/TP (and, for pending/draft, trigger) drag
 *  handles can be rendered/updated with a single code path. */
type OrderLineTarget = {
  id: number;
  side: Side;
  anchorPrice: number; // position entry, or pending/draft trigger price
  sl: number | null;
  tp: number | null;
  initialRiskDistance?: number;
  orderKind?: OrderKind; // present only for pending/draft — used to label the trigger handle
  pending?: boolean; // real pending order (not draft/position) — gets a chart-side cancel button
  position?: boolean;
};

const formatRiskReward = (
  side: Side,
  entry: number,
  sl: number | null,
  tp: number | null,
  initialRiskDistance?: number,
): string | null => {
  if (tp == null) return null;
  const risk = initialRiskDistance ?? (sl == null ? 0 : Math.abs(entry - sl));
  const reward = side === "buy" ? tp - entry : entry - tp;
  if (risk <= 0 || reward <= 0) return null;
  return `1:${(reward / risk).toFixed(2)}`;
};

type Timeframe = "M1" | "M5" | "M15" | "H1" | "H4" | "D1";

const TF_SECONDS: Record<Timeframe, number> = {
  M1: 60,
  M5: 5 * 60,
  M15: 15 * 60,
  H1: 60 * 60,
  H4: 4 * 60 * 60,
  D1: 24 * 60 * 60,
};
const TIMEFRAMES: Timeframe[] = ["M1", "M5", "M15", "H1", "H4", "D1"];

const PLAYBACK_STEPS = [
  { id: "M1", label: "1 min", candles: 1 },
  { id: "M5", label: "5 min", candles: 5 },
  { id: "M15", label: "15 min", candles: 15 },
  { id: "M30", label: "30 min", candles: 30 },
  { id: "H1", label: "1 hour", candles: 60 },
  { id: "H4", label: "4 hours", candles: 4 * 60 },
  { id: "D1", label: "1 day", candles: 24 * 60 },
  { id: "W1", label: "1 week", candles: 7 * 24 * 60 },
];

const SPEED_OPTIONS: { value: Speed; label: string }[] = [
  { value: 1, label: "1x" },
  { value: 2, label: "2x" },
  { value: 5, label: "5x" },
  { value: 10, label: "10x" },
  { value: 15, label: "15x" },
  { value: 20, label: "20x" },
  { value: 30, label: "30x" },
  { value: 60, label: "60x" },
  { value: 300, label: "300x" },
  { value: 900, label: "900x" },
  { value: 3600, label: "3600x" },
];

function bucketStart(timeSec: number, tfSec: number) {
  if (tfSec === 7 * 24 * 60 * 60) {
    // Unix epoch 1970-01-01 was a Thursday (+4 days).
    // Week start on Monday 00:00:00 UTC:
    // Day index = Math.floor(timeSec / 86400)
    // Monday epoch day index mod 7 is 4
    const day = Math.floor(timeSec / 86400);
    const monday = day - ((day + 3) % 7);
    return monday * 86400;
  }
  return Math.floor(timeSec / tfSec) * tfSec;
}

/** Resample the engine's native M1 candles up into a coarser timeframe. */
function aggregate(m1: Candle[], tfSec: number): Candle[] {
  if (tfSec <= 60) return m1;
  const out: Candle[] = [];
  let cur: Candle | null = null;
  for (const c of m1) {
    const bStart = bucketStart(c.time, tfSec);
    if (!cur || cur.time !== bStart) {
      if (cur) out.push(cur);
      cur = {
        time: bStart,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      };
    } else {
      cur.high = Math.max(cur.high, c.high);
      cur.low = Math.min(cur.low, c.low);
      cur.close = c.close;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** First index whose time is >= t; data.length when every bar is older. */
function indexAtOrAfter(data: Candle[], t: number): number {
  let lo = 0;
  let hi = data.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (data[mid].time < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** A viewport stored as bar times instead of logical indices: indices shift
 *  whenever a reset trims or prepends history, times never do. */
type ViewportTimes = { fromTime: number; toTime: number };

// Remembered per symbol so returning to the chart (dashboard round-trip,
// remount) restores the window the user had instead of fitting everything.
const savedViewports = new Map<SymbolId, ViewportTimes>();

/** Re-derive a logical range from times, keeping the old window width when the
 *  data no longer reaches one of its edges. */
function rangeFromTimes(
  data: Candle[],
  vp: ViewportTimes,
  fallbackWidth: number,
): { from: number; to: number } | null {
  if (!data.length) return null;
  const last = data.length - 1;
  const width = Math.max(1, fallbackWidth);
  const rawFrom = indexAtOrAfter(data, vp.fromTime);
  const rawTo = indexAtOrAfter(data, vp.toTime);
  let from: number;
  let to: number;
  if (rawTo > last) {
    // Window ends past the newest bar (history was trimmed) — keep the zoom
    // level and stay pinned against the available edge.
    to = last;
    from = Math.max(0, to - width);
  } else if (rawFrom > last) {
    from = last;
    to = last;
  } else {
    from = rawFrom;
    to = rawTo;
    if (to - from < 1) {
      from = Math.max(0, Math.min(last, from));
      to = Math.min(last, from + width);
    }
  }
  return { from, to };
}

function viewportOf(chart: IChartApi, data: Candle[]): ViewportTimes | null {
  const range = chart.timeScale().getVisibleLogicalRange();
  if (!range || !data.length) return null;
  const last = data.length - 1;
  const a = data[Math.max(0, Math.min(last, Math.floor(range.from)))];
  const b = data[Math.max(0, Math.min(last, Math.ceil(range.to)))];
  if (!a || !b) return null;
  return { fromTime: a.time, toTime: b.time };
}

function wrapNoteText(text: string, maxChars = 26): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of words) {
      if (line && `${line} ${word}`.length > maxChars) {
        lines.push(line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    lines.push(line);
  }
  return lines.length ? lines : [""];
}

function toLwc(points: IndicatorPoint[]) {
  return points.map((p) => ({ time: p.time as UTCTimestamp, value: p.value }));
}

function formatFibLevel(level: number) {
  return Number(level.toPrecision(6)).toString();
}

function clipRayToBounds(
  x: number,
  y: number,
  dx: number,
  dy: number,
  width: number,
  height: number,
): [number, number, number, number] | null {
  let minT = 0;
  let maxT = Number.POSITIVE_INFINITY;
  for (const [origin, direction, limit] of [
    [x, dx, width],
    [y, dy, height],
  ]) {
    if (Math.abs(direction) < 1e-8) {
      if (origin < 0 || origin > limit) return null;
      continue;
    }
    const a = -origin / direction;
    const b = (limit - origin) / direction;
    minT = Math.max(minT, Math.min(a, b));
    maxT = Math.min(maxT, Math.max(a, b));
  }
  if (maxT < minT || maxT < 0 || !Number.isFinite(maxT)) return null;
  const startT = Math.max(0, minT);
  return [x + dx * startT, y + dy * startT, x + dx * maxT, y + dy * maxT];
}

function formatCountdown(remainingSec: number) {
  const s = Math.max(0, Math.ceil(remainingSec));
  const pad = (n: number) => String(n).padStart(2, "0");
  if (s >= 3600) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${h}:${pad(m)}:${pad(s % 60)}`;
  }
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
}

function formatChartTime(time: unknown, timezone: string, includeSeconds = false, includeDate = false) {
  let date: Date;
  if (typeof time === "number") {
    date = new Date(time * 1000);
  } else if (time && typeof time === "object" && "year" in time) {
    const businessDay = time as { year: number; month: number; day: number };
    date = new Date(Date.UTC(businessDay.year, businessDay.month - 1, businessDay.day));
  } else {
    return "";
  }
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone === "local" ? undefined : timezone,
    ...(includeDate ? { weekday: "short", day: "2-digit", month: "short", year: "numeric" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    ...(includeSeconds ? { second: "2-digit" } : {}),
  }).format(date);
}

function toChartCandles(candles: Candle[], settings: ChartAppearance) {
  return candles.map((candle, index) => {
    const previousClose = candles[index - 1]?.close;
    const rising = settings.colorBarsPreviousClose && previousClose != null
      ? candle.close >= previousClose
      : candle.close >= candle.open;
    const bodyColor = rising ? settings.upCandle : settings.downCandle;
    return {
      ...candle,
      time: candle.time as UTCTimestamp,
      color: settings.candleBody ? bodyColor : settings.background,
      borderColor: rising ? settings.upBorder : settings.downBorder,
      wickColor: rising ? settings.upWick : settings.downWick,
    };
  });
}

function toChartCandle(candle: Candle, previousClose: number | undefined, settings: ChartAppearance) {
  const rising = settings.colorBarsPreviousClose && previousClose != null
    ? candle.close >= previousClose
    : candle.close >= candle.open;
  return {
    ...candle,
    time: candle.time as UTCTimestamp,
    color: settings.candleBody
      ? (rising ? settings.upCandle : settings.downCandle)
      : settings.background,
    borderColor: rising ? settings.upBorder : settings.downBorder,
    wickColor: rising ? settings.upWick : settings.downWick,
  };
}


function contrastTextColor(background: string) {
  const channels = background.match(/[\da-f]{2}/gi)?.map((channel) => parseInt(channel, 16) / 255);
  if (!channels || channels.length < 3) return "#f9fafb";
  const luminance = channels.slice(0, 3).reduce((total, channel, index) => {
    const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    return total + linear * [0.2126, 0.7152, 0.0722][index];
  }, 0);
  return luminance > 0.42 ? "#111827" : "#f9fafb";
}

let drawingIdSequence = 0;

function createDrawingId(existing: readonly ChartDrawing[] = []) {
  const usedIds = new Set(existing.map((drawing) => drawing.id));
  let id = "";
  do {
    drawingIdSequence += 1;
    id = `draw_${Date.now().toString(36)}_${drawingIdSequence.toString(36)}`;
  } while (usedIds.has(id));
  return id;
}

function normalizeDrawingIds(drawings: ChartDrawing[]) {
  const usedIds = new Set<string>();
  return drawings.map((drawing) => {
    let id = drawing.id;
    if (!id || usedIds.has(id)) {
      id = createDrawingId();
      while (usedIds.has(id)) id = createDrawingId();
      drawing = { ...drawing, id };
    }
    usedIds.add(id);
    return drawing;
  });
}

// Drawings belong to a profile: drawing in one account must never leak into
// another one, so the profile id is part of the storage key.
function loadDrawings(
  profileId: string,
  symbol: SymbolId,
  workspaceData: ChartWorkspaceData | null = getChartWorkspaceState().data,
): ChartDrawing[] {
  const key = drawingsStorageKey(profileId, symbol);
  if (workspaceData) return normalizeDrawingIds(workspaceData.drawings[key] ?? []);
  try {
    let raw = localStorage.getItem(key);
    if (!raw) {
      // Drawings saved before profiles existed live under a global key. Claim
      // them for the profile that loads first and remove the global copy so
      // every other profile starts empty.
      const legacyKeys = [`fps_chart_drawings_v3_${symbol}`];
      if (symbol === "XAUUSD") legacyKeys.push("fps_chart_drawings_v2");
      for (const legacyKey of legacyKeys) {
        const legacyRaw = localStorage.getItem(legacyKey);
        if (legacyRaw == null) continue;
        raw = legacyRaw;
        try {
          localStorage.setItem(key, legacyRaw);
          localStorage.removeItem(legacyKey);
        } catch {
          // Keep the global copy when storage is unavailable — nothing is lost.
        }
        break;
      }
    }
    if (!raw) return [];

    const parsed = JSON.parse(raw) as ChartDrawing[];
    const normalized = normalizeDrawingIds(parsed);
    const changed = normalized.some(
      (drawing, index) => drawing.id !== parsed[index]?.id,
    );
    if (changed) {
      try {
        localStorage.setItem(key, JSON.stringify(normalized));
      } catch {
        // Keep the normalized IDs in memory if storage is unavailable.
      }
    }
    return normalized;
  } catch {
    // Ignore invalid persisted drawings and start with an empty set.
  }
  return [];
}

function PriceChart({
  engine,
  controlsHost,
  playing,
  speed,
  onPlayToggle,
  onSpeedChange,
  onJump,
  onSaveProgress,
  autoSaveEnabled,
  onAutoSaveToggle,
  moreCandlesMode,
  onToggleMoreCandlesMode,
  symbol,
  profileId,
  positions,
  pendingOrders,
  history,
  draft,
  draftPriceValid,
  onCancelPending,
  onClosePosition,
  onHalfClosePosition,
  onRiskFreePosition,
  onOrderLineChange,
  quickLot,
  onQuickLotChange,
  riskSizingEnabled,
  riskPercent,
  quickStopDistance,
  onRiskSizingChange,
  onRiskPercentChange,
  draftLot,
  canConfirmDraft,
  onConfirmDraft,
  onCancelDraft,
  onMarketOrder,
  onPendingOrder,
  onEntryEmaMetricsChange,
}: Props) {
  const workspace = useChartWorkspace();
  const initialWorkspace = useState(
    () => workspace.data ?? createLocalChartWorkspace(),
  )[0];
  const symbolPricePrecision = SYMBOL_MAP[symbol].pricePrecision;
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);

  const emaSeriesRefs = useRef<Map<string, ISeriesApi<"Line">>>(new Map());

  const priceLinesRef = useRef<
    Map<number, ReturnType<ISeriesApi<"Candlestick">["createPriceLine"]>>
  >(new Map());
  const bidPriceLineRef = useRef<
    ReturnType<ISeriesApi<"Candlestick">["createPriceLine"]> | null
  >(null);
  const askPriceLineRef = useRef<
    ReturnType<ISeriesApi<"Candlestick">["createPriceLine"]> | null
  >(null);
  const priceLabelRef = useRef<HTMLDivElement>(null);
  const priceLabelNameRef = useRef<HTMLDivElement>(null);
  const priceLabelPriceRef = useRef<HTMLDivElement>(null);
  const priceLabelTimeRef = useRef<HTMLDivElement>(null);
  const priceLineRef = useRef<HTMLDivElement>(null);
  const chartStatusLineRef = useRef<HTMLDivElement>(null);
  const emaAnalysisPanelRef = useRef<HTMLDivElement>(null);
  const onEntryEmaMetricsChangeRef = useRef(onEntryEmaMetricsChange);
  onEntryEmaMetricsChangeRef.current = onEntryEmaMetricsChange;
  const lastBarCloseSecRef = useRef(0);
  const orderLineRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const orderHandleRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const orderLineTargets: OrderLineTarget[] = [
    ...positions
      .filter((p) => p.symbol === symbol)
      .map((p) => ({
        id: p.id,
        side: p.side,
        anchorPrice: p.openPrice,
        sl: p.sl,
        tp: p.tp,
        initialRiskDistance: p.initialRiskDistance,
        position: true,
      })),
    ...pendingOrders
      .filter((o) => o.symbol === symbol && !draft)
      .map((o) => ({
        id: o.id,
        side: o.side,
        anchorPrice: o.triggerPrice,
        sl: o.sl,
        tp: o.tp,
        orderKind: o.kind,
        pending: true,
      })),
    ...(draft
      ? [
          {
            id: DRAFT_ORDER_ID,
            side: draft.side,
            anchorPrice: draft.price,
            sl: draft.sl,
            tp: draft.tp,
            orderKind: draft.kind === "market" ? undefined : draft.kind,
          },
        ]
      : []),
  ];
  const orderLineTargetsRef = useRef<OrderLineTarget[]>(orderLineTargets);
  orderLineTargetsRef.current = orderLineTargets;

  const draggingRef = useRef<{
    id: number;
    kind: OrderLineKind;
    price: number;
  } | null>(null);
  const [playbackStepTf, setPlaybackStepTf] = useState("M1");
  const playbackStepCandles =
    PLAYBACK_STEPS.find((step) => step.id === playbackStepTf)?.candles ?? 1;
  const [timeframe, setTimeframe] = useState<Timeframe>(() => initialWorkspace.timeframe);
  const timeframeRef = useRef(timeframe);
  timeframeRef.current = timeframe;
  const symbolRef = useRef(symbol);
  symbolRef.current = symbol;


  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        target?.isContentEditable ||
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.closest("button, a, [role='button'], [role='menuitem']")
      ) {
        return;
      }
      e.preventDefault();
      engine.stepCandles(
        e.key === "ArrowRight" ? playbackStepCandles : -playbackStepCandles,
      );
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [engine, playbackStepCandles]);

  const lastM1HistoryRef = useRef<Candle[]>([]);
  const displayedRef = useRef<Candle[]>([]);
  const tradeTouchCacheRef = useRef<{
    candles: Candle[] | null;
    timeframe: Timeframe;
    touches: Map<number, { signature: string; time: number | null; nextIndex: number }>;
  }>({ candles: null, timeframe: "M1", touches: new Map() });

  const [chartReady, setChartReady] = useState(false);
  const [chartAppearance, setChartAppearance] = useState<ChartAppearance>(
    () => initialWorkspace.appearance,
  );
  const chartAppearanceRef = useRef(chartAppearance);
  chartAppearanceRef.current = chartAppearance;
  const persistChartAppearance = (appearance: ChartAppearance) => {
    const next = normalizeChartAppearance(appearance);
    chartAppearanceRef.current = next;
    setChartAppearance(next);
    updateChartWorkspace({ appearance: next });
    try {
      localStorage.setItem(CHART_APPEARANCE_KEY, JSON.stringify(next));
    } catch {
      // The active workspace still keeps the setting when local storage is unavailable.
    }
    return next;
  };
  const daySeparatorDateFormatter = useMemo(() => new Intl.DateTimeFormat("en-CA", {
    ...(chartAppearance.timezone === "local" ? {} : { timeZone: chartAppearance.timezone }),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }), [chartAppearance.timezone]);
  const pricePrecision = chartAppearance.precision === "default"
    ? symbolPricePrecision
    : Number(chartAppearance.precision);
  const currentPricePrecision = () => {
    const precision = chartAppearanceRef.current.precision;
    return precision === "default"
      ? SYMBOL_MAP[symbolRef.current].pricePrecision
      : Number(precision);
  };
  const applyPriceScaleRange = (range?: { min: number; max: number }) => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return;
    const settings = chartAppearanceRef.current;
    const activeRange = range ?? (settings.fixedPriceScale
      ? { min: settings.priceScaleMin, max: settings.priceScaleMax }
      : null);
    const autoscaleInfoProvider = activeRange
      ? () => ({
          priceRange: {
            minValue: activeRange.min,
            maxValue: activeRange.max,
          },
        })
      : undefined;
    series.applyOptions({ autoscaleInfoProvider });

    emaSeriesRefs.current.forEach((emaSeries) => emaSeries.applyOptions({ autoscaleInfoProvider }));
    series.priceScale().applyOptions({
      autoScale: true,
      scaleMargins: activeRange ? { top: 0, bottom: 0 } : { top: 0.2, bottom: 0.1 },
    });
    chart.applyOptions({
      handleScale: {
        axisPressedMouseMove: { price: true, time: false },
        axisDoubleClickReset: { price: !activeRange, time: true },
      },
    });
  };
  const zoomFixedScaleToVisibleBars = () => {
    const chart = chartRef.current;
    const container = containerRef.current;
    const settings = chartAppearanceRef.current;
    const candles = displayedRef.current;
    const visible = chart?.timeScale().getVisibleLogicalRange();
    if (!chart || !container || !visible || !candles.length) return;

    const from = Math.max(0, Math.floor(visible.from));
    const to = Math.min(candles.length - 1, Math.ceil(visible.to));
    if (from > to) return;

    let low = Infinity;
    let high = -Infinity;
    for (let index = from; index <= to; index++) {
      low = Math.min(low, candles[index].low);
      high = Math.max(high, candles[index].high);
    }
    if (!Number.isFinite(low) || !Number.isFinite(high)) return;

    const plotHeight = Math.max(1, container.clientHeight);
    const targetHeight = Math.min(
      plotHeight * 0.85,
      Math.max(plotHeight / 3, window.innerHeight / 3),
    );
    const currentSpan = Math.max(settings.priceScaleMax - settings.priceScaleMin, Math.abs((high + low) / 2) * 1e-6);
    const candlesSpan = high > low ? high - low : currentSpan * 0.25;
    const rangeSpan = candlesSpan * plotHeight / (targetHeight * 1.05);
    const safeSpan = Math.max(rangeSpan, Math.abs((high + low) / 2) * 1e-10, 1e-10);
    const center = (high + low) / 2;
    const next = normalizeChartAppearance({
      ...settings,
      fixedPriceScale: true,
      priceScaleMin: center - safeSpan / 2,
      priceScaleMax: center + safeSpan / 2,
    });

    persistChartAppearance(next);
    const visiblePriceRange = { min: next.priceScaleMin, max: next.priceScaleMax };
    applyPriceScaleRange(visiblePriceRange);
    requestAnimationFrame(() => {
      if (chartRef.current === chart && chartAppearanceRef.current.fixedPriceScale) {
        applyPriceScaleRange({
          min: chartAppearanceRef.current.priceScaleMin,
          max: chartAppearanceRef.current.priceScaleMax,
        });
      }
    });
    overlayRendererRef.current?.refresh();
    updatePriceIndicator(lastBarCloseSecRef.current);
    updateOrderLines();
  };

  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [progressSaved, setProgressSaved] = useState(false);
  const progressSaveTimerRef = useRef<ReturnType<typeof window.setTimeout> | null>(null);
  const [limitPlacementError, setLimitPlacementError] = useState("");

  const [drawingTool, setDrawingTool] = useState<DrawingTool>("cursor");
  const lastDrawingToolRef = useRef<DrawingTool | null>(null);
  const [drawingColor, setDrawingColor] = useState(() => initialWorkspace.drawingColor);
  const [drawingLineStyle, setDrawingLineStyle] =
    useState<NonNullable<ChartDrawing["lineStyle"]>>(() => initialWorkspace.drawingLineStyle);
  const [drawingLineWidth, setDrawingLineWidth] = useState(() => initialWorkspace.drawingLineWidth);

  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(
    null,
  );
  const [drawingContextMenu, setDrawingContextMenu] = useState<{
    drawingId: string;
    x: number;
    y: number;
  } | null>(null);
  const [positionContextMenu, setPositionContextMenu] = useState<{ id: number; x: number; y: number } | null>(null);
  const drawingContextMenuRef = useRef<HTMLDivElement>(null);
  const [styleOpenRequest, setStyleOpenRequest] = useState(0);
  const [drawings, setDrawings] = useState<ChartDrawing[]>(() =>
    loadDrawings(profileId, symbol, initialWorkspace),
  );
  const drawingsRef = useRef<ChartDrawing[]>(drawings);
  drawingsRef.current = drawings;

  useEffect(() => {
    const next = loadDrawings(profileId, symbol, workspace.data);
    drawingsRef.current = next;
    setDrawings(next);
    setSelectedDrawingId(null);
  }, [profileId, symbol, workspace.loadId]);

  useEffect(() => {
    if (!workspace.data || workspace.loadId === 0) return;
    const appearance = normalizeChartAppearance(workspace.data.appearance);
    setChartAppearance(appearance);
    setFibLevels(workspace.data.fibLevels);
    fibLevelsRef.current = workspace.data.fibLevels;
    setFibShowLabels(workspace.data.fibShowLabels);
    fibShowLabelsRef.current = workspace.data.fibShowLabels;
    setFibLabel(workspace.data.fibLabel);
    fibLabelRef.current = workspace.data.fibLabel;
    setFibLevelLabels(workspace.data.fibLevelLabels);
    fibLevelLabelsRef.current = workspace.data.fibLevelLabels;
    setIndicatorState(workspace.data.indicators);
    setEmaSettings(workspace.data.emaSettings);
    setSessionSettings(workspace.data.sessionSettings);
    setGridColor(workspace.data.gridColor);
    setTimeframe(workspace.data.timeframe);
    timeframeRef.current = workspace.data.timeframe;
    setDrawingColor(workspace.data.drawingColor);
    setDrawingLineStyle(workspace.data.drawingLineStyle);
    setDrawingLineWidth(workspace.data.drawingLineWidth);

  }, [workspace.loadId]);
  const [fibLevels, setFibLevels] = useState<number[]>(() => initialWorkspace.fibLevels);
  const fibLevelsRef = useRef(fibLevels);
  fibLevelsRef.current = fibLevels;
  const [fibShowLabels, setFibShowLabels] = useState(() => initialWorkspace.fibShowLabels);
  const fibShowLabelsRef = useRef(fibShowLabels);
  fibShowLabelsRef.current = fibShowLabels;
  const [fibLabel, setFibLabel] = useState(() => initialWorkspace.fibLabel);
  const fibLabelRef = useRef(fibLabel);
  fibLabelRef.current = fibLabel;
  const [fibLevelLabels, setFibLevelLabels] = useState<Record<string, string>>(
    () => initialWorkspace.fibLevelLabels,
  );
  const fibLevelLabelsRef = useRef(fibLevelLabels);
  fibLevelLabelsRef.current = fibLevelLabels;
  const activeDrawingStartRef = useRef<{ time: number; price: number } | null>(
    null,
  );
  const activeDrawingSecondRef = useRef<ChartPoint | null>(null);
  const [previewPoint, setPreviewPoint] = useState<{
    time: number;
    price: number;
  } | null>(null);
  const [noteEditor, setNoteEditor] = useState<NoteEditorState | null>(null);
  const svgOverlayRef = useRef<SVGSVGElement>(null);
  const overlayRendererRef = useRef<OverlayRendererHandle | null>(null);
  const overlayScaleProbeRef = useRef<[number, number] | null>(null);
  const overlayScalePixelsRef = useRef<[number, number] | null>(null);

  const saveDrawings = (next: ChartDrawing[]) => {
    setDrawings(next);
    drawingsRef.current = next;
    try {
      updateChartWorkspace({
        drawings: { [drawingsStorageKey(profileId, symbol)]: next },
      });
    } catch (e) {
      console.error(e);
    }
  };

  const deleteDrawing = (id: string) => {
    saveDrawings(drawingsRef.current.filter((d) => d.id !== id));
    setSelectedDrawingId(null);
  };

  const clearAllDrawings = () => {
    saveDrawings([]);
    activeDrawingStartRef.current = null;
    activeDrawingSecondRef.current = null;
    clearDrawingPreview();
    setDrawingTool("cursor");
    setSelectedDrawingId(null);
  };

  const [sessionRevision, setSessionRevision] = useState(0);

  const [sessionSettings, setSessionSettings] = useState<SessionLevelsSettings>(
    () => initialWorkspace.sessionSettings,
  );
  const lastSessionSourceTimeRef = useRef(-1);

  const updateSessionRevision = (timeSec: number) => {
    if (
      !Number.isFinite(timeSec) ||
      timeSec === lastSessionSourceTimeRef.current
    )
      return;
    lastSessionSourceTimeRef.current = timeSec;
    setSessionRevision((revision) => revision + 1);
  };

  const clearDrawingPreview = () => {
    pendingPreviewRef.current = null;
    if (previewFrameRef.current != null) {
      cancelAnimationFrame(previewFrameRef.current);
      previewFrameRef.current = null;
    }
    setPreviewPoint(null);
  };

  useEffect(
    () => () => {
      if (anchorDragFrameRef.current != null)
        cancelAnimationFrame(anchorDragFrameRef.current);
      if (drawingDragFrameRef.current != null)
        cancelAnimationFrame(drawingDragFrameRef.current);
      if (previewFrameRef.current != null)
        cancelAnimationFrame(previewFrameRef.current);
      if (progressSaveTimerRef.current != null)
        window.clearTimeout(progressSaveTimerRef.current);
    },
    [],
  );

  // Keyboard shortcut to delete selected drawing
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const editing =
        target?.isContentEditable ||
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT";
      if (editing) return;

      if ((e.key === "Delete" || e.key === "Backspace") && selectedDrawingId) {
        deleteDrawing(selectedDrawingId);
      } else if (e.key === "Escape") {
        activeDrawingStartRef.current = null;
        activeDrawingSecondRef.current = null;
        clearDrawingPreview();
        setDrawingTool("cursor");
        setSelectedDrawingId(null);
      } else if (
        !e.repeat &&
        (e.key.toLowerCase() === "v" ||
          (e.altKey && ["t", "h", "j"].includes(e.key.toLowerCase())) ||
          (e.shiftKey && e.key.toLowerCase() === "c"))
      ) {
        const key = e.key.toLowerCase();
        const tool: DrawingTool =
          key === "v"
            ? "cursor"
            : key === "c"
              ? "horizontal_segment"
              : key === "t"
                ? "trendline"
                : key === "h"
                  ? "horizontal"
                  : "horizontal_ray";
        activeDrawingStartRef.current = null;
        activeDrawingSecondRef.current = null;
        setPreviewPoint(null);
        setSelectedDrawingId(null);
        setDrawingTool(tool);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedDrawingId]);

  useEffect(() => {
    if (!drawingContextMenu) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!drawingContextMenuRef.current?.contains(event.target as Node)) {
        setDrawingContextMenu(null);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawingContextMenu(null);
    };
    window.addEventListener("pointerdown", closeOnOutsidePointer);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", closeOnOutsidePointer);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [drawingContextMenu]);

  const [draggingHandle, setDraggingHandle] = useState<{
    drawingId: string;
    pointIndex: "p1" | "p2" | "p3" | "tp" | "rect-tl" | "rect-tr" | "rect-bl" | "rect-br";
  } | null>(null);
  const draggingHandleRef = useRef<{
    drawingId: string;
    pointIndex: "p1" | "p2" | "p3" | "tp" | "rect-tl" | "rect-tr" | "rect-bl" | "rect-br";
  } | null>(null);
  draggingHandleRef.current = draggingHandle;
  const pendingAnchorDragRef = useRef<{
    drawingId: string;
    pointIndex: "p1" | "p2" | "p3" | "tp" | "rect-tl" | "rect-tr" | "rect-bl" | "rect-br";
    point: { time: number; price: number };
  } | null>(null);
  const anchorDragFrameRef = useRef<number | null>(null);
  const pendingPreviewRef = useRef<{ time: number; price: number } | null>(
    null,
  );
  const previewFrameRef = useRef<number | null>(null);
  const requestOverlayRefreshRef = useRef<() => void>(() => {});
  const panDragRef = useRef<{
    startX: number;
    from: number;
    to: number;
    barSpacing: number;
    mode?: "diagonal";
    startY?: number;
    startPriceMin?: number;
    startPriceMax?: number;
    priceShiftPerPixel?: number;
    currentPriceMin?: number;
    currentPriceMax?: number;
    didMove?: boolean;
  } | null>(null);

  const drawingDragRef = useRef<{
    drawing: ChartDrawing;
    start: ChartPoint;
  } | null>(null);
  const pendingDrawingDragRef = useRef<ChartDrawing[] | null>(null);
  const drawingDragFrameRef = useRef<number | null>(null);

  const updateDrawingStyle = (id: string, updates: DrawingSettingsUpdate) => {
    saveDrawings(
      drawingsRef.current.map((drawing) =>
        drawing.id === id ? ({ ...drawing, ...updates } as ChartDrawing) : drawing,
      ),
    );
  };

  const applyAnchorPoint = (
    current: ChartDrawing[],
    drag: NonNullable<typeof pendingAnchorDragRef.current>,
  ) =>
    current.map((drawing) => {
      if (drawing.id !== drag.drawingId) return drawing;
      if (drag.pointIndex === "p1") {
        return drawing.type === "horizontal_segment"
          ? { ...drawing, p1: drag.point, p2: { ...drawing.p2, price: drag.point.price } }
          : { ...drawing, p1: drag.point };
      }
      if (drag.pointIndex === "tp") {
        return drawing.type === "long_position" || drawing.type === "short_position"
          ? { ...drawing, tp: drag.point }
          : drawing;
      }
      if (drag.pointIndex === "p3") {
        return drawing.type === "parallel_channel"
          ? { ...drawing, p3: drag.point }
          : drawing;
      }
      if (drag.pointIndex.startsWith("rect-") && drawing.type === "rectangle") {
        const wantsLeft = drag.pointIndex === "rect-tl" || drag.pointIndex === "rect-bl"
        const wantsTop = drag.pointIndex === "rect-tl" || drag.pointIndex === "rect-tr"
        const p1OwnsTime = (drawing.p1.time <= drawing.p2.time) === wantsLeft
        const p1OwnsPrice = (drawing.p1.price >= drawing.p2.price) === wantsTop
        return {
          ...drawing,
          p1: {
            time: p1OwnsTime ? drag.point.time : drawing.p1.time,
            price: p1OwnsPrice ? drag.point.price : drawing.p1.price,
          },
          p2: {
            time: p1OwnsTime ? drawing.p2.time : drag.point.time,
            price: p1OwnsPrice ? drawing.p2.price : drag.point.price,
          },
        }
      }
      switch (drawing.type) {
        case "trendline":
        case "ray":
        case "rectangle":
        case "measure":
        case "fib":
        case "parallel_channel":
          return { ...drawing, p2: drag.point };
        case "horizontal_segment":
          return { ...drawing, p2: { ...drag.point, price: drawing.p1.price } };
        case "long_position":
        case "short_position":
          return {
            ...drawing,
            p2: drag.point,
            ...(drawing.tp ? { tp: { ...drawing.tp, time: drag.point.time } } : {}),
          };
        default:
          return drawing;
      }
    });

  const finishAnchorDrag = () => {

    if (panDragRef.current) {
      const pan = panDragRef.current;
      panDragRef.current = null;
      if (
        pan.mode === "diagonal" &&
        pan.didMove &&
        pan.currentPriceMin != null &&
        pan.currentPriceMax != null
      ) {
        const next = normalizeChartAppearance({
          ...chartAppearanceRef.current,
          fixedPriceScale: true,
          priceScaleMin: pan.currentPriceMin,
          priceScaleMax: pan.currentPriceMax,
        });
        persistChartAppearance(next);
      }
      return;
    }
    if (drawingDragRef.current) {
      if (drawingDragFrameRef.current != null) {
        cancelAnimationFrame(drawingDragFrameRef.current);
        drawingDragFrameRef.current = null;
      }
      if (pendingDrawingDragRef.current)
        saveDrawings(pendingDrawingDragRef.current);
      drawingDragRef.current = null;
      pendingDrawingDragRef.current = null;
      return;
    }
    if (anchorDragFrameRef.current != null) {
      cancelAnimationFrame(anchorDragFrameRef.current);
      anchorDragFrameRef.current = null;
    }
    const pending = pendingAnchorDragRef.current;
    if (pending) saveDrawings(applyAnchorPoint(drawingsRef.current, pending));
    pendingAnchorDragRef.current = null;
    draggingHandleRef.current = null;
    setDraggingHandle(null);
  };

  const updateSessionSettings = (updates: Partial<SessionLevelsSettings>) => {
    setSessionSettings((current) => {
      const next = { ...current, ...updates };
      updateChartWorkspace({ sessionSettings: next });
      try {
        localStorage.setItem(
          "fps_session_levels_settings_v1",
          JSON.stringify(next),
        );
      } catch {
        // Keep the current session settings for this chart if storage is unavailable.
      }
      return next;
    });
  };

  const updateFibLevels = (levels: number[]) => {
    setFibLevels(levels);
    fibLevelsRef.current = levels;
    updateChartWorkspace({ fibLevels: levels });
    try {
      localStorage.setItem("fps_fib_levels_v1", JSON.stringify(levels));
    } catch {
      // Workspace persistence remains available when local storage is unavailable.
    }
    if (
      selectedDrawingId &&
      drawingsRef.current.some(
        (d) => d.id === selectedDrawingId && d.type === "fib",
      )
    ) {
      updateDrawingStyle(selectedDrawingId, { levels });
    }
  };

  const updateFibLabels = (
    showLabels: boolean,
    label: string,
    levelLabels: Record<string, string>,
  ) => {
    const safeLabel = label.slice(0, 60);
    const safeLevelLabels: Record<string, string> = {};
    for (const [rawLevel, rawLabel] of Object.entries(levelLabels).slice(0, 100)) {
      const level = Number(rawLevel);
      if (!Number.isFinite(level) || typeof rawLabel !== "string") continue;
      const text = rawLabel.trim().slice(0, 60);
      if (text) safeLevelLabels[String(level)] = text;
    }
    setFibShowLabels(showLabels);
    fibShowLabelsRef.current = showLabels;
    setFibLabel(safeLabel);
    fibLabelRef.current = safeLabel;
    setFibLevelLabels(safeLevelLabels);
    fibLevelLabelsRef.current = safeLevelLabels;
    updateChartWorkspace({
      fibShowLabels: showLabels,
      fibLabel: safeLabel,
      fibLevelLabels: safeLevelLabels,
    });
    try {
      localStorage.setItem("fps_fib_show_labels_v1", JSON.stringify(showLabels));
      localStorage.setItem("fps_fib_label_v1", JSON.stringify(safeLabel));
      localStorage.setItem("fps_fib_level_labels_v1", JSON.stringify(safeLevelLabels));
    } catch {
      // Workspace persistence remains available when local storage is unavailable.
    }
    if (
      selectedDrawingId &&
      drawingsRef.current.some(
        (d) => d.id === selectedDrawingId && d.type === "fib",
      )
    ) {
      updateDrawingStyle(selectedDrawingId, {
        showLabels,
        label: safeLabel,
        levelLabels: safeLevelLabels,
      });
    }
  };

  /** Snap an absolute timestamp to the candle containing it on this timeframe.
   * Drawings keep their original timestamp, so returning to a finer timeframe
   * restores the original anchor instead of permanently rounding the model. */
  const timeToX = (timeSec: number): number | null => {
    const chart = chartRef.current;
    const candles = displayedRef.current;
    if (!chart || !candles.length) return null;
    const ts = chart.timeScale();
    const tfSec = TF_SECONDS[timeframeRef.current];
    const first = candles[0];
    const last = candles[candles.length - 1];
    if (timeSec < first.time) return null;

    const exact = ts.timeToCoordinate(timeSec as UTCTimestamp);
    if (exact != null) return exact;

    const bucket = bucketStart(timeSec, tfSec);
    const bucketCoordinate = ts.timeToCoordinate(bucket as UTCTimestamp);
    if (bucketCoordinate != null) return bucketCoordinate;

    if (timeSec >= last.time + tfSec) {
      const lastCoordinate = ts.timeToCoordinate(last.time as UTCTimestamp);
      if (lastCoordinate != null) {
        return (
          lastCoordinate +
          ((timeSec - last.time) / tfSec) * ts.options().barSpacing
        );
      }
    }

    let lo = 0;
    let hi = candles.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (candles[mid].time < bucket) lo = mid + 1;
      else hi = mid;
    }
    const after = candles[lo];
    const before = candles[lo - 1];
    const nearest = !before
      ? after
      : !after
        ? before
        : bucket - before.time <= after.time - bucket
          ? before
          : after;
    return nearest ? ts.timeToCoordinate(nearest.time as UTCTimestamp) : null;
  };

  const sessionTimeToX = (timeSec: number): number | null => {
    const chart = chartRef.current;
    const candles = displayedRef.current;
    if (!chart || !candles.length || timeSec < candles[0].time) return null;

    const timeScale = chart.timeScale();
    const tfSec = TF_SECONDS[timeframeRef.current];
    const barSpacing = timeScale.options().barSpacing;
    const bucket = bucketStart(timeSec, tfSec);
    let lo = 0;
    let hi = candles.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (candles[mid].time < bucket) lo = mid + 1;
      else hi = mid;
    }

    if (lo < candles.length && candles[lo].time === bucket) {
      const candleX = timeScale.timeToCoordinate(bucket as UTCTimestamp);
      if (candleX != null)
        return candleX + ((timeSec - bucket) / tfSec) * barSpacing;
    }

    const last = candles[candles.length - 1];
    if (timeSec >= last.time + tfSec) {
      const lastX = timeScale.timeToCoordinate(last.time as UTCTimestamp);
      if (lastX != null)
        return lastX + ((timeSec - last.time) / tfSec) * barSpacing;
    }

    // Session timestamps can land in a market gap; fall back to the nearest
    // real candle coordinate only when there is no candle bucket to interpolate.
    return timeToX(timeSec);
  };

  const pointAtClient = (
    clientX: number,
    clientY: number,
    clamp = false,
  ): ChartPoint | null => {
    const overlay = svgOverlayRef.current;
    const container = containerRef.current;
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!overlay || !container || !chart || !series) return null;
    const rect = overlay.getBoundingClientRect();
    const plotWidth = container.clientWidth - chart.priceScale("right").width();
    let x = clientX - rect.left;
    let y = clientY - rect.top;
    if (clamp) {
      x = Math.max(0, Math.min(plotWidth - 1, x));
      y = Math.max(0, Math.min(container.clientHeight - 1, y));
    } else if (
      x < 0 ||
      x >= plotWidth ||
      y < 0 ||
      y >= container.clientHeight
    ) {
      return null;
    }
    const price = series.coordinateToPrice(y);
    const timeScale = chart.timeScale();
    const coordinateTime = timeScale.coordinateToTime(x);
    let time: number | null =
      typeof coordinateTime === "number" ? coordinateTime : null;
    const candles = displayedRef.current;
    const logical = timeScale.coordinateToLogical(x);
    if (
      candles.length &&
      typeof logical === "number" &&
      logical > candles.length - 1
    ) {
      const tfSec = TF_SECONDS[timeframeRef.current];
      time =
        candles[candles.length - 1].time +
        (logical - (candles.length - 1)) * tfSec;
    }
    return price == null || typeof time !== "number" ? null : { time, price };
  };

  const parallelChannelOffset = (
    p1: ChartPoint,
    p2: ChartPoint,
    p3: ChartPoint,
  ): number | null => {
    const timeSpan = p2.time - p1.time;
    if (!timeSpan) return null;
    const baselinePrice = p1.price + ((p3.time - p1.time) / timeSpan) * (p2.price - p1.price);
    return p3.price - baselinePrice;
  };

  const snapTrendlinePoint = (start: ChartPoint, end: ChartPoint): ChartPoint => {
    const overlay = svgOverlayRef.current;
    const series = seriesRef.current;
    if (!overlay || !series) return end;
    const startX = timeToX(start.time);
    const endX = timeToX(end.time);
    const startY = series.priceToCoordinate(start.price);
    const endY = series.priceToCoordinate(end.price);
    if (startX == null || endX == null || startY == null || endY == null) return end;

    const dx = endX - startX;
    const dy = endY - startY;
    const distance = Math.hypot(dx, dy);
    const angleStep = Math.PI / 4;
    const snappedAngle = Math.round(Math.atan2(dy, dx) / angleStep) * angleStep;
    const rect = overlay.getBoundingClientRect();
    return pointAtClient(
      rect.left + startX + Math.cos(snappedAngle) * distance,
      rect.top + startY + Math.sin(snappedAngle) * distance,
      true,
    ) ?? end;
  };

  const beginDrawingBodyDrag = (
    e: ReactPointerEvent<SVGSVGElement>,
    drawing: ChartDrawing,
  ) => {
    if (
      drawingTool !== "cursor" ||
      e.button !== 0 ||
      selectedDrawingId !== drawing.id
    )
      return;
    const point = pointAtClient(e.clientX, e.clientY);
    if (!point) return;
    e.stopPropagation();
    drawingDragRef.current = { drawing, start: point };
    try {
      svgOverlayRef.current?.setPointerCapture(e.pointerId);
    } catch {
      drawingDragRef.current = null;
    }
  };

  const beginDrawingAnchorDrag = (
    e: ReactPointerEvent<SVGCircleElement>,
    drawingId: string,
    pointIndex: "p1" | "p2" | "p3" | "tp" | "rect-tl" | "rect-tr" | "rect-bl" | "rect-br",
  ) => {
    e.stopPropagation();
    const drag = { drawingId, pointIndex };
    draggingHandleRef.current = drag;
    setDraggingHandle(drag);
    setSelectedDrawingId(drawingId);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      try {
        svgOverlayRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Keep the active drag state; pointer events may still reach the chart overlay.
      }
    }
  };

  const selectedDrawing = drawings.find((d) => d.id === selectedDrawingId);

  const openNoteEditor = (
    point: ChartPoint,
    clientX: number,
    clientY: number,
    drawingId: string | null = null,
    text = "",
  ) => {
    const rect = svgOverlayRef.current?.getBoundingClientRect();
    if (!rect) return;
    setNoteEditor({
      drawingId,
      point,
      left: Math.max(8, Math.min(rect.width - 260, clientX - rect.left)),
      top: Math.max(8, Math.min(rect.height - 190, clientY - rect.top)),
      text,
    });
  };

  const editSelectedNote = () => {
    if (selectedDrawing?.type !== "note") return;
    const x = timeToX(selectedDrawing.p1.time);
    const y = seriesRef.current?.priceToCoordinate(selectedDrawing.p1.price);
    const rect = svgOverlayRef.current?.getBoundingClientRect();
    if (x == null || y == null || !rect) return;
    openNoteEditor(
      selectedDrawing.p1,
      rect.left + x,
      rect.top + y,
      selectedDrawing.id,
      selectedDrawing.text ?? "",
    );
  };

  const cancelNoteEditor = () => {
    if (!noteEditor?.drawingId) setDrawingTool("cursor");
    setNoteEditor(null);
  };

  const saveNote = () => {
    if (!noteEditor) return;
    const text = noteEditor.text.trim();
    if (!text) {
      cancelNoteEditor();
      return;
    }
    if (noteEditor.drawingId) {
      updateDrawingStyle(noteEditor.drawingId, { text });
      setSelectedDrawingId(noteEditor.drawingId);
    } else {
      const drawing: ChartDrawing = {
        id: createDrawingId(drawingsRef.current),
        type: "note",
        p1: noteEditor.point,
        color: drawingColor,
        text,
        lineStyle: drawingLineStyle,
        lineWidth: drawingLineWidth,
      };
      saveDrawings([...drawingsRef.current, drawing]);
      setSelectedDrawingId(null);
    }
    setNoteEditor(null);
    setDrawingTool("cursor");
  };

  const [indicatorState, setIndicatorState] = useState<IndicatorState>(
    () => initialWorkspace.indicators,
  );
  const [emaSettings, setEmaSettings] = useState<EmaSettings>(() => initialWorkspace.emaSettings);
  const [gridColor, setGridColor] = useState(() => initialWorkspace.gridColor);
  const indicatorStateRef = useRef(indicatorState);
  const emaSettingsRef = useRef(emaSettings);
  emaSettingsRef.current = emaSettings;
  useEffect(() => {
    try { localStorage.setItem("fps_grid_color_v1", gridColor); } catch { /* Grid color preference is optional. */ }
  }, [gridColor]);
  const indicatorCachesRef = useRef<Partial<Record<IndicatorId, IncrementalIndicatorCache>>>({});
  const emaCachesRef = useRef<Map<string, IncrementalIndicatorCache>>(new Map());
  const atrCacheRef = useRef<IncrementalIndicatorCache | null>(null);
  const emaCrossInfoRef = useRef<{
    firstId: string;
    secondId: string;
    firstCache: IncrementalIndicatorCache;
    secondCache: IncrementalIndicatorCache;
    scannedThrough: number;
    crossIndex: number;
  } | null>(null);
  const sessionLevels = useMemo(() => {
    if (!indicatorState.sessions.enabled) return null;
    return calculateSessionLevels(
      engine.getBars(),
      engine.getBarIntervalMs(),
      engine.getSimTime(),
      sessionSettings,
      chartAppearance.timezone,
    );
  }, [
    engine,
    indicatorState.sessions.enabled,
    sessionRevision,
    sessionSettings,
    chartAppearance.timezone,
  ]);
  indicatorStateRef.current = indicatorState;

  const resetOverlayScaleProbe = (candles: Candle[]) => {
    const close = candles[candles.length - 1]?.close;
    if (!Number.isFinite(close)) {
      overlayScaleProbeRef.current = null;
      overlayScalePixelsRef.current = null;
      return;
    }
    const step = Math.max(Math.abs(close!) * 0.01, 1e-6);
    overlayScaleProbeRef.current = [close!, close! + step];
    overlayScalePixelsRef.current = null;
  };

  const overlayScaleChanged = () => {
    const series = seriesRef.current;
    const probe = overlayScaleProbeRef.current;
    if (!series || !probe) return true;
    const y1 = series.priceToCoordinate(probe[0]);
    const y2 = series.priceToCoordinate(probe[1]);
    if (y1 == null || y2 == null) return true;
    const previous = overlayScalePixelsRef.current;
    overlayScalePixelsRef.current = [y1, y2];
    return (
      !previous ||
      Math.abs(y1 - previous[0]) > 0.25 ||
      Math.abs(y2 - previous[1]) > 0.25
    );
  };


  const recomputeIndicators = (full: boolean) => {
    const candles = displayedRef.current;
    const settings = emaSettingsRef.current;
    const chart = chartRef.current;
    if (!chart) return;

    const activeIds = new Set(settings.lines.map((line) => line.id));
    for (const [id, series] of emaSeriesRefs.current) {
      if (activeIds.has(id)) continue;
      chart.removeSeries(series);
      emaSeriesRefs.current.delete(id);
      emaCachesRef.current.delete(id);
    }

    for (const line of settings.lines) {
      let series = emaSeriesRefs.current.get(line.id);
      const created = !series;
      if (!series) {
        series = chart.addLineSeries({
          color: line.color,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
          visible: line.enabled,
          autoscaleInfoProvider: chartAppearanceRef.current.fixedPriceScale
            ? () => ({ priceRange: { minValue: chartAppearanceRef.current.priceScaleMin, maxValue: chartAppearanceRef.current.priceScaleMax } })
            : undefined,
        });
        emaSeriesRefs.current.set(line.id, series);
      }
      series.applyOptions({ color: line.color, visible: line.enabled });

      let cache = emaCachesRef.current.get(line.id);
      if (
        full ||
        !cache ||
        cache.kind !== "ema" ||
        cache.period !== line.period ||
        cache.inputLength < candles.length - 1
      ) {
        cache = buildIndicatorCache("ema", candles, line.period);
        emaCachesRef.current.set(line.id, cache);
        series.setData(toLwc(cache.points));
      } else {
        const point = updateLastIndicator(cache, candles);
        if (point) series.update(toLwc([point])[0]);
        else if (created) series.setData(toLwc(cache.points));
      }
    }

    const atrCache = atrCacheRef.current;
    if (full || !atrCache || atrCache.inputLength < candles.length - 1) {
      atrCacheRef.current = buildIndicatorCache("atr", candles, 14);
    } else {
      updateLastIndicator(atrCache, candles);
    }
  };

  const updateEmaAnalysisPanel = () => {
    const panel = emaAnalysisPanelRef.current;
    const settings = emaSettingsRef.current;
    const first = settings.lines.find((line) => line.id === settings.compareFirstId);
    const second = settings.lines.find((line) => line.id === settings.compareSecondId);
    const candles = displayedRef.current;
    let closedIndex = candles.length - 1;
    const interval = TF_SECONDS[timeframeRef.current];
    const simTimeSec = engine.getSimTime() / 1000;
    while (closedIndex >= 0 && candles[closedIndex].time + interval > simTimeSec) closedIndex--;
    const distanceIndex = candles.length - 1;

    if (!panel) return;
    if (!first || !second || distanceIndex < 0) {
      panel.style.display = "none";
      if (chartStatusLineRef.current) chartStatusLineRef.current.style.top = "8px";
      onEntryEmaMetricsChangeRef.current(null);
      return;
    }
    const firstCache = emaCachesRef.current.get(first.id);
    const secondCache = emaCachesRef.current.get(second.id);
    if (!firstCache || !secondCache || firstCache.stateA[distanceIndex] == null || secondCache.stateA[distanceIndex] == null) {
      panel.style.display = "none";
      if (chartStatusLineRef.current) chartStatusLineRef.current.style.top = "8px";
      onEntryEmaMetricsChangeRef.current(null);
      return;
    }

    const gap = Math.abs(firstCache.stateA[distanceIndex] - secondCache.stateA[distanceIndex]);
    const atrValue = atrCacheRef.current?.stateA[distanceIndex] ?? 0;
    const distanceAtr = atrValue > 0 ? gap / atrValue : null;
    let distance = `${gap.toFixed(currentPricePrecision())}`;
    if (settings.distanceUnit === "atr") {
      distance = distanceAtr != null ? `${distanceAtr.toFixed(2)} ATR` : "— ATR";
    } else {
      distance = `$${distance}`;
    }

    let crossInfo = emaCrossInfoRef.current;
    if (
      !crossInfo ||
      crossInfo.firstId !== first.id ||
      crossInfo.secondId !== second.id ||
      crossInfo.firstCache !== firstCache ||
      crossInfo.secondCache !== secondCache ||
      closedIndex < crossInfo.scannedThrough
    ) {
      crossInfo = {
        firstId: first.id,
        secondId: second.id,
        firstCache,
        secondCache,
        scannedThrough: 0,
        crossIndex: -1,
      };
    }
    for (let index = Math.max(1, crossInfo.scannedThrough + 1); index <= closedIndex; index++) {
      const previousDiff = firstCache.stateA[index - 1] - secondCache.stateA[index - 1];
      const currentDiff = firstCache.stateA[index] - secondCache.stateA[index];
      if ((previousDiff <= 0 && currentDiff > 0) || (previousDiff >= 0 && currentDiff < 0)) {
        crossInfo.crossIndex = index;
      }
    }
    crossInfo.scannedThrough = closedIndex;
    emaCrossInfoRef.current = crossInfo;
    onEntryEmaMetricsChangeRef.current({
      firstEmaPeriod: first.period,
      secondEmaPeriod: second.period,
      timeframe: timeframeRef.current,
      lastCrossBars: crossInfo.crossIndex >= 0 ? closedIndex - crossInfo.crossIndex : null,
      distancePrice: gap,
      distanceAtr,
    });

    const ageParts: string[] = [];
    if (crossInfo.crossIndex >= 0) {
      if (settings.showBarsSinceCross) ageParts.push(`${closedIndex - crossInfo.crossIndex} bars`);
      if (settings.showElapsedSinceCross) {
        const elapsed = Math.max(0, candles[closedIndex].time - candles[crossInfo.crossIndex].time);
        const hours = Math.floor(elapsed / 3600);
        const minutes = Math.floor((elapsed % 3600) / 60);
        const days = Math.floor(hours / 24);
        ageParts.push(days > 0 ? `${days}d ${hours % 24}h` : hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`);
      }
    } else if (settings.showBarsSinceCross || settings.showElapsedSinceCross) {
      ageParts.push("No cross in loaded history");
    }

    panel.textContent = `${first.period} EMA ↔ ${second.period} EMA  |  Gap: ${distance}${ageParts.length ? `  |  Last cross: ${ageParts.join(" · ")}` : ""}`;
    panel.title = `Live absolute distance between EMA ${first.period} and EMA ${second.period}; last cross age is measured in closed candles`;
    panel.style.display = "block";
    if (chartStatusLineRef.current) {
      chartStatusLineRef.current.style.top = `${panel.offsetTop + panel.offsetHeight + 6}px`;
    }
  };



  const saveProgress = () => {
    onSaveProgress(engine.getSimTime());
    setProgressSaved(true);
    if (progressSaveTimerRef.current != null) window.clearTimeout(progressSaveTimerRef.current);
    progressSaveTimerRef.current = window.setTimeout(() => {
      progressSaveTimerRef.current = null;
      setProgressSaved(false);
    }, 1400);
  };

  const jumpToCurrent = () => {
    chartRef.current?.timeScale().scrollToRealTime();
  };

  const jumpToNearestSession = (
    sessionOpenAt: (now: number, dayOffset: number) => number,
  ) => {
    const bars = engine.getBars();
    if (!bars.length) return;
    const now = engine.getSimTime();
    let nearestOpen = 0;
    let nearestOpenDistance = Number.POSITIVE_INFINITY;
    for (let offset = -7; offset <= 7; offset++) {
      const candidate = sessionOpenAt(now, offset);
      const distance = Math.abs(candidate - now);
      if (distance < nearestOpenDistance) {
        nearestOpen = candidate;
        nearestOpenDistance = distance;
      }
    }

    let low = 0;
    let high = bars.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (bars[mid].time < nearestOpen) low = mid + 1;
      else high = mid;
    }
    const before = bars[low - 1];
    const after = bars[low];
    const target = !before
      ? after
      : !after
        ? before
        : nearestOpen - before.time <= after.time - nearestOpen
          ? before
          : after;
    if (target) onJump(target.time);
  };

  const jumpToLondon = () =>
    jumpToNearestSession((time, offset) => londonOpenTimestamp(time, offset, sessionSettings.londonOpen));

  const jumpToTokyo = () =>
    jumpToNearestSession((time, offset) => tokyoOpenTimestamp(time, offset, sessionSettings.tokyoOpen));

  const jumpToNewYork = () =>
    jumpToNearestSession((time, offset) => nyOpenTimestamp(time, offset, sessionSettings.nyOpen));

  // Custom current-price line + label (price on top, countdown to this bar's
  // close below) — replaces lightweight-charts' own last-price label, which
  // has no way to show a second line of text.
  const updatePriceIndicator = (barCloseSec: number) => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const bar = displayedRef.current[displayedRef.current.length - 1];
    if (!chart || !series || !bar) return;
    if (
      !priceLabelRef.current ||
      !priceLineRef.current ||
      !priceLabelPriceRef.current ||
      !priceLabelTimeRef.current
    )
      return;

    const y = series.priceToCoordinate(bar.close);
    if (y == null) return;
    const axisWidth = chart.priceScale("right").width();
    const remainingSec = barCloseSec - engine.getSimTime() / 1000;
    const settings = chartAppearanceRef.current;
    const previousClose = displayedRef.current[displayedRef.current.length - 2]?.close;
    const bullish = settings.colorBarsPreviousClose && previousClose != null
      ? bar.close >= previousClose
      : bar.close >= bar.open;
    const labelColor = bullish ? settings.upCandle : settings.downCandle;
    const symbolLabelVisible = settings.symbolLabel !== "hidden";

    priceLineRef.current.style.display = settings.symbolLabel === "name-value-line" ? "block" : "none";
    priceLineRef.current.style.top = `${y}px`;
    priceLineRef.current.style.right = `${axisWidth}px`;
    priceLineRef.current.style.borderTopColor = labelColor;

    priceLabelRef.current.style.display = symbolLabelVisible ? "flex" : "none";
    priceLabelRef.current.style.top = `${y}px`;
    priceLabelRef.current.style.width = `${Math.max(axisWidth, 1)}px`;
    priceLabelRef.current.style.background = labelColor;
    priceLabelNameRef.current!.textContent = symbolRef.current;
    priceLabelNameRef.current!.style.display = settings.symbolLabel.startsWith("name-") ? "block" : "none";
    priceLabelPriceRef.current.textContent = bar.close.toFixed(currentPricePrecision());
    priceLabelTimeRef.current.style.display = settings.countdownToBarClose ? "block" : "none";
    priceLabelTimeRef.current.textContent = formatCountdown(remainingSec);

    if (chartStatusLineRef.current) {
      const statusParts: string[] = [];
      if (settings.showTitle) statusParts.push(symbolRef.current);
      if (settings.showMarketStatus) statusParts.push("Market status: Simulated");
      if (settings.showChartValues) {
        const precision = currentPricePrecision();
        statusParts.push(`O ${bar.open.toFixed(precision)}  H ${bar.high.toFixed(precision)}  L ${bar.low.toFixed(precision)}  C ${bar.close.toFixed(precision)}`);
      }
      if (settings.showBarChange) {
        const baseline = previousClose ?? bar.open;
        const change = bar.close - baseline;
        const percent = baseline === 0 ? 0 : (change / baseline) * 100;
        statusParts.push(`${change >= 0 ? "+" : ""}${change.toFixed(currentPricePrecision())} (${percent >= 0 ? "+" : ""}${percent.toFixed(2)}%)`);
      }
      const indicatorState = indicatorStateRef.current;
      updateEmaAnalysisPanel();

      const activeIndicators = Object.entries(indicatorState)
        .filter(([, indicator]) => indicator.enabled)
        .map(([id, indicator]) => {
          const definition = INDICATOR_DEFS.find((item) => item.id === id);
          const title = settings.showIndicatorTitles ? (definition?.label ?? id) : "";
          const input = settings.showIndicatorInputs && definition?.hasPeriod
            ? ` (${indicator.period})`
            : "";
          const cache = indicatorCachesRef.current[
            id as keyof typeof indicatorCachesRef.current
          ];
          const value = settings.showIndicatorValues && cache?.points.length
            ? ` ${cache.points[cache.points.length - 1].value.toFixed(currentPricePrecision())}`
            : "";
          return `${title}${input}${value}`;
        })
        .filter(Boolean);
      if (activeIndicators.length) statusParts.push(activeIndicators.join(" · "));
      chartStatusLineRef.current.textContent = statusParts.join("   ·   ");
      chartStatusLineRef.current.style.display = statusParts.length ? "block" : "none";
      chartStatusLineRef.current.style.color = settings.textColor;
      chartStatusLineRef.current.style.background = settings.showIndicatorBackground
        ? `${settings.background}e8`
        : "transparent";
    }
  };

  // Draggable SL/TP/trigger lines, rendered as DOM overlays (like the price label
  // above) rather than lightweight-charts' native price lines, which have no drag
  // support. Every position/pending-order/draft always gets SL+TP handles, even
  // before set — an unset one shows as a dim "+ SL"/"+ TP" ghost sitting just off
  // the anchor price, ready to be dragged out. Pending orders and the draft also
  // get a "trigger" handle (always solid, since it always has a real price).
  const GHOST_OFFSET_PX = 26;

  const updateOrderLines = () => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    const dragging = draggingRef.current;
    orderLineTargetsRef.current.forEach((t) => {
      const riskReward = formatRiskReward(t.side, t.anchorPrice, t.sl, t.tp, t.initialRiskDistance);
      const anchorY = series.priceToCoordinate(t.anchorPrice);
      const dir = t.side === "buy" ? 1 : -1;
      const kinds: OrderLineKind[] = t.orderKind
        ? ["sl", "tp", "trigger"]
        : ["sl", "tp"];
      kinds.forEach((kind) => {
        const key = `${t.id}-${kind}`;
        const el = orderLineRefs.current.get(key);
        const label = orderHandleRefs.current.get(key);
        if (!el || !label) return;
        // don't fight the user's own in-progress drag with a stale reposition
        if (dragging && dragging.id === t.id && dragging.kind === kind) return;

        let price: number | null;
        let isSet: boolean;
        if (kind === "trigger") {
          price = t.anchorPrice;
          isSet = true;
        } else {
          price = kind === "sl" ? t.sl : t.tp;
          isSet = price != null;
        }

        let y: number | null;
        if (isSet && price != null) {
          y = series.priceToCoordinate(price);
        } else if (anchorY != null) {
          const offset =
            kind === "sl" ? dir * GHOST_OFFSET_PX : -dir * GHOST_OFFSET_PX;
          y = anchorY + offset;
        } else {
          y = null;
        }
        if (y == null) {
          el.style.display = "none";
          return;
        }
        el.style.display = "block";
        el.style.top = `${y}px`;
        el.classList.toggle("sltp-drag-ghost", !isSet);
        if (kind === "trigger") {
          const sideLabel = t.side === "buy" ? "BUY" : "SELL";
          const text = `ENTRY ${sideLabel} ${t.orderKind!.toUpperCase()} ${t.anchorPrice.toFixed(currentPricePrecision())}`;
          label.textContent = text;
        } else {
          const idSuffix = t.position ? ` #${t.id}` : "";
          const text = isSet
            ? `${kind.toUpperCase()}${idSuffix} ${price!.toFixed(currentPricePrecision())}`
            : `+ ${kind.toUpperCase()}${idSuffix}`;
          label.textContent =
            kind === "tp" && riskReward
              ? `${text} · R:R ${riskReward}`
              : text;
        }
      });
    });
  };

  const startOrderLineDrag = (
    e: ReactPointerEvent<HTMLDivElement>,
    id: number,
    kind: OrderLineKind,
    initialPrice: number,
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const container = containerRef.current;
    const series = seriesRef.current;
    if (!container || !series) return;
    if (orderLineTargetsRef.current.some((target) => target.id === id && target.pending)) engine.pause();
    draggingRef.current = { id, kind, price: initialPrice };

    const onMove = (ev: PointerEvent) => {
      const drag = draggingRef.current;
      if (!drag) return;
      const rect = container.getBoundingClientRect();
      const y = ev.clientY - rect.top;
      const price = series.coordinateToPrice(y);
      if (price == null) return;
      drag.price = price;
      const key = `${drag.id}-${drag.kind}`;
      const el = orderLineRefs.current.get(key);
      const label = orderHandleRefs.current.get(key);
      const target = orderLineTargetsRef.current.find(
        (item) => item.id === drag.id,
      );
      if (el) {
        el.style.display = "block";
        el.style.top = `${y}px`;
        el.classList.remove("sltp-drag-ghost");
      }
      if (label) {
        if (drag.kind === "trigger" && target?.orderKind) {
          const sideLabel = target.side === "buy" ? "BUY" : "SELL";
          label.textContent = `ENTRY ${sideLabel} ${target.orderKind.toUpperCase()} ${price.toFixed(currentPricePrecision())}`;
        } else {
          label.textContent = `${drag.kind.toUpperCase()} ${price.toFixed(currentPricePrecision())}`;
        }
      }
      if (target) {
        const entry = drag.kind === "trigger" ? price : target.anchorPrice;
        const sl = drag.kind === "sl" ? price : target.sl;
        const tp = drag.kind === "tp" ? price : target.tp;
        const riskReward = formatRiskReward(target.side, entry, sl, tp);
        const tpKey = `${drag.id}-tp`;
        const tpLabel = orderHandleRefs.current.get(tpKey);
        if (tp != null) {
          const tpText = `TP ${tp.toFixed(currentPricePrecision())}`;
          if (tpLabel) {
            tpLabel.textContent = riskReward
              ? `${tpText} · R:R ${riskReward}`
              : tpText;
          }
        }
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const drag = draggingRef.current;
      draggingRef.current = null;
      if (!drag) return;
      onOrderLineChange(drag.id, drag.kind, drag.price);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  useEffect(() => {
    if (!containerRef.current) return;
    const initialAppearance = chartAppearanceRef.current;
    const initialPriceRangeProvider = initialAppearance.fixedPriceScale
      ? () => ({
          priceRange: {
            minValue: initialAppearance.priceScaleMin,
            maxValue: initialAppearance.priceScaleMax,
          },
        })
      : undefined;
    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: initialAppearance.background },
        textColor: initialAppearance.textColor,
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { visible: false },
      },
      rightPriceScale: {
        borderColor: "#d1d5db",
        autoScale: true,
        scaleMargins: initialAppearance.fixedPriceScale
          ? { top: 0, bottom: 0 }
          : { top: 0.2, bottom: 0.1 },
      },
      timeScale: {
        borderColor: "#d1d5db",
        timeVisible: true,
        secondsVisible: true,
        rightOffset: 8,
        barSpacing: chartAppearanceRef.current.barSpacing,
      },
      handleScale: {
        axisPressedMouseMove: { price: true, time: false },
        axisDoubleClickReset: { price: !initialAppearance.fixedPriceScale, time: true },
      },
      crosshair: {
        mode: 0,
        vertLine: {
          color: "#9ca3af",
          width: 1,
          style: 2,
          labelBackgroundColor: "#6b7280",
        },
        horzLine: {
          color: "#9ca3af",
          width: 1,
          style: 2,
          labelBackgroundColor: "#6b7280",
        },
      },
      width: containerRef.current.clientWidth,
      height: containerRef.current.clientHeight,
    });
    // Add configured EMAs first so Lightweight Charts keeps them beneath candles.
    emaSeriesRefs.current.clear();
    for (const line of emaSettingsRef.current.lines) {
      const emaSeries = chart.addLineSeries({
        color: line.color,
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        visible: line.enabled,
        autoscaleInfoProvider: initialPriceRangeProvider,
      });
      emaSeriesRefs.current.set(line.id, emaSeries);
    }
    const series = chart.addCandlestickSeries({
      upColor: "#26a69a",
      downColor: "#ef5350",
      borderVisible: false,
      wickUpColor: "#26a69a",
      wickDownColor: "#ef5350",
      // replaced by our own price+countdown-to-close label below
      priceLineVisible: false,
      lastValueVisible: false,
      autoscaleInfoProvider: initialPriceRangeProvider,
    });

    chartRef.current = chart;
    seriesRef.current = series;
    bidPriceLineRef.current = null;
    askPriceLineRef.current = null;
    const offTick = engine.onTick(({ bid, ask }) => {
      if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask <= 0) return;
      const currentSeries = seriesRef.current;
      if (!currentSeries) return;

      if (bidPriceLineRef.current) {
        bidPriceLineRef.current.applyOptions({ price: bid });
      } else {
        bidPriceLineRef.current = currentSeries.createPriceLine({
          price: bid,
          color: "#2962ff",
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: "BID",
        });
      }
      if (askPriceLineRef.current) {
        askPriceLineRef.current.applyOptions({ price: ask });
      } else {
        askPriceLineRef.current = currentSeries.createPriceLine({
          price: ask,
          color: "#ef5350",
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: "ASK",
        });
      }
    });
    const chartContainer = containerRef.current;
    let draggingPriceScale = false;
    const handlePriceScalePointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !chartContainer) return;
      const rect = chartContainer.getBoundingClientRect();
      const axisLeft = rect.right - Math.max(chart.priceScale("right").width(), 48);
      draggingPriceScale = event.clientX >= axisLeft;
    };
    const commitDraggedPriceScale = () => {
      if (!draggingPriceScale) return;
      draggingPriceScale = false;
      requestAnimationFrame(() => {
        const current = chartAppearanceRef.current;
        if (!current.fixedPriceScale) return;
        const paneHeight = chart.paneSize().height;
        const top = series.coordinateToPrice(0);
        const bottom = series.coordinateToPrice(Math.max(0, paneHeight - 1));
        if (top == null || bottom == null || !Number.isFinite(top) || !Number.isFinite(bottom)) return;
        const min = Math.min(top, bottom);
        const max = Math.max(top, bottom);
        if (!(min < max)) return;
        const epsilon = Math.max(Math.abs(current.priceScaleMin), Math.abs(current.priceScaleMax), 1) * 1e-12;
        if (
          Math.abs(min - current.priceScaleMin) <= epsilon &&
          Math.abs(max - current.priceScaleMax) <= epsilon
        ) return;
        const next = normalizeChartAppearance({
          ...current,
          priceScaleMin: min,
          priceScaleMax: max,
        });
        persistChartAppearance(next);
        applyPriceScaleRange({ min: next.priceScaleMin, max: next.priceScaleMax });
        overlayRendererRef.current?.refresh();
        updatePriceIndicator(lastBarCloseSecRef.current);
        updateOrderLines();
      });
    };
    const handlePriceScaleWheel = (event: WheelEvent) => {
      const current = chartAppearanceRef.current;
      if (!current.fixedPriceScale || !chartContainer) return;
      const rect = chartContainer.getBoundingClientRect();
      const axisLeft = rect.right - Math.max(chart.priceScale("right").width(), 48);
      if (event.clientX < axisLeft) return;

      event.preventDefault();
      event.stopPropagation();
      const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? event.deltaY * 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? event.deltaY * chartContainer.clientHeight
          : event.deltaY;
      const factor = Math.exp(Math.max(-0.3, Math.min(0.3, delta * 0.0015)));
      const y = Math.max(0, Math.min(chartContainer.clientHeight, event.clientY - rect.top));
      const anchor = series.coordinateToPrice(y) ?? (current.priceScaleMin + current.priceScaleMax) / 2;
      let min = anchor + (current.priceScaleMin - anchor) * factor;
      let max = anchor + (current.priceScaleMax - anchor) * factor;
      const minimumSpan = Math.max(Math.abs(anchor) * 1e-10, 1e-10);
      if (max - min < minimumSpan) {
        min = anchor - minimumSpan / 2;
        max = anchor + minimumSpan / 2;
      }
      const next = normalizeChartAppearance({
        ...current,
        priceScaleMin: min,
        priceScaleMax: max,
      });
      persistChartAppearance(next);
      applyPriceScaleRange({ min: next.priceScaleMin, max: next.priceScaleMax });
      overlayRendererRef.current?.refresh();
      updatePriceIndicator(lastBarCloseSecRef.current);
      updateOrderLines();
    };
    chartContainer?.addEventListener("pointerdown", handlePriceScalePointerDown, true);
    window.addEventListener("pointerup", commitDraggedPriceScale, true);
    window.addEventListener("pointercancel", commitDraggedPriceScale, true);
    chartContainer?.addEventListener("wheel", handlePriceScaleWheel, {
      capture: true,
      passive: false,
    });
    setChartReady(true);
    setHistoryLoading(true);

    // Keep chart overlays on a single frame budget while the chart is being dragged.
    let drawingFrame: number | null = null;
    let historyTimer: ReturnType<typeof window.setTimeout> | null = null;
    const refreshDrawings = () => {
      if (drawingFrame != null) return;
      drawingFrame = requestAnimationFrame(() => {
        drawingFrame = null;
        overlayScaleChanged();
        overlayRendererRef.current?.refresh();

        // panning/zooming changes which candles are visible, so the price
        // axis autoscales and priceToCoordinate shifts — the DOM line
        // overlays (current price, SL/TP/entry handles) must follow too,
        // not only the SVG session/drawing layer.
        updatePriceIndicator(lastBarCloseSecRef.current);
        updateOrderLines();
      });
    };
    requestOverlayRefreshRef.current = refreshDrawings;
    const syncRefreshDrawings = () => refreshDrawings();
    chart.timeScale().subscribeVisibleLogicalRangeChange(syncRefreshDrawings);
    const syncOverlays = (event: PointerEvent) => {
      const container = containerRef.current;
      const currentChart = chartRef.current;
      if (!container || !currentChart) return;
      if (event.type === "pointermove" && (!draggingPriceScale || event.buttons === 0)) return;
      const rect = container.getBoundingClientRect();
      const priceAxisLeft = rect.right - currentChart.priceScale("right").width();
      if (event.type === "pointermove" && event.clientX < priceAxisLeft) return;
      refreshDrawings();
    };
    window.addEventListener("pointermove", syncOverlays, {
      passive: true,
      capture: true,
    });
    window.addEventListener("pointerup", syncOverlays, {
      passive: true,
      capture: true,
    });

    const resize = () => {
      if (!containerRef.current) return;
      chart.applyOptions({
        width: containerRef.current.clientWidth,
        height: containerRef.current.clientHeight,
      });
      updatePriceIndicator(lastBarCloseSecRef.current);
      updateOrderLines();
      refreshDrawings();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(containerRef.current);

    // Safety net: if a pan drag's pointerup never reaches the overlay (pointer
    // released outside the window, overlay pointer-events toggled mid-drag…)
    // the chart would otherwise keep panning on plain mouse movement.
    const clearStuckPan = () => {
      panDragRef.current = null;
    };
    window.addEventListener("pointerup", clearStuckPan);
    window.addEventListener("blur", clearStuckPan);

    const applyReset = (candles: Candle[]) => {
      const previousRange = chart.timeScale().getVisibleLogicalRange();
      const previousData = displayedRef.current;
      const previousLength = previousData.length;
      const hadChartData = previousLength > 0;
      // Anchor the window to bar times before the data is replaced — logical
      // indices shift whenever a reset trims the tail or prepends history.
      const previousViewport =
        hadChartData && previousRange ? viewportOf(chart, previousData) : null;
      const previousM1Length = lastM1HistoryRef.current.length;
      lastM1HistoryRef.current = candles;
      lastSessionSourceTimeRef.current =
        candles[candles.length - 1]?.time ?? -1;
      setSessionRevision((revision) => revision + 1);
      const tfSec = TF_SECONDS[timeframeRef.current];
      const agg = aggregate(candles, tfSec);
      displayedRef.current = agg;
      series.setData(toChartCandles(agg, chartAppearanceRef.current));
      resetOverlayScaleProbe(agg);
      overlayScaleChanged();
      // Re-enable autoscale only when the history moved by a lot (time jumps of
      // hours/days) — otherwise the y-range can be pinned somewhere the new
      // candles no longer reach. Small step-backs keep the viewport's y-zoom as-is;
      // an active autoscale still follows the visible candles on its own.
      if (Math.abs(candles.length - previousM1Length) > 120) {
        series.priceScale().applyOptions({ autoScale: true });
      }
      if (hadChartData && previousRange && agg.length) {
        const previousLastIndex = previousLength - 1;
        const newLastIndex = agg.length - 1;
        const wasAtRightEdge = previousRange.to >= previousLastIndex + 3;
        if (wasAtRightEdge) {
          // A view glued to the right edge keeps following the latest bar —
          // slide it by the tail delta (same rule as the forward bulk-step path).
          const shift = newLastIndex - previousLastIndex;
          chart.timeScale().setVisibleLogicalRange({
            from: previousRange.from + shift,
            to: previousRange.to + shift,
          });
        } else if (previousViewport) {
          const width = previousRange.to - previousRange.from;
          const next = rangeFromTimes(agg, previousViewport, width);
          if (next) chart.timeScale().setVisibleLogicalRange(next);
          else chart.timeScale().fitContent();
        } else {
          chart.timeScale().fitContent();
        }
      } else {
        // Fresh mount (returning from the dashboard, first load): bring back
        // the window the user had, otherwise fall back to fitting everything.
        const remembered = savedViewports.get(symbolRef.current);
        const restored = remembered ? rangeFromTimes(agg, remembered, 80) : null;
        if (restored) chart.timeScale().setVisibleLogicalRange(restored);
        else chart.timeScale().fitContent();
      }
      recomputeIndicators(true);
      const lastBar = agg[agg.length - 1];
      if (lastBar) {
        lastBarCloseSecRef.current = lastBar.time + tfSec;
        updatePriceIndicator(lastBarCloseSecRef.current);
        updateOrderLines();
      }
      refreshDrawings();
    };

    const offReset = engine.onReset(applyReset);

    // Fold one new M1 candle into the currently displayed (possibly aggregated)
    // series, returning the bar that changed. Shared by live playback and bulk
    // playback steps.
    const pushCandle = (candle: Candle): { bar: Candle; isNew: boolean } => {
      const tfSec = TF_SECONDS[timeframeRef.current];
      const bStart = bucketStart(candle.time, tfSec);
      const arr = displayedRef.current;
      const last = arr[arr.length - 1];
      if (!last || last.time !== bStart) {
        const bar: Candle = {
          time: bStart,
          open: candle.open,
          high: candle.high,
          low: candle.low,
          close: candle.close,
        };
        arr.push(bar);
        return { bar, isNew: true };
      }
      last.high = Math.max(last.high, candle.high);
      last.low = Math.min(last.low, candle.low);
      last.close = candle.close;
      return { bar: last, isNew: false };
    };

    const finishCandleUpdate = (lastBar: Candle, full = false) => {
      recomputeIndicators(full);
      const tfSec = TF_SECONDS[timeframeRef.current];
      lastBarCloseSecRef.current = lastBar.time + tfSec;
      updatePriceIndicator(lastBarCloseSecRef.current);
      updateOrderLines();
      if (overlayScaleChanged()) overlayRendererRef.current?.refresh();
    };

    const offCandle = engine.onCandle((candle: Candle) => {
      updateSessionRevision(candle.time);
      const { bar } = pushCandle(candle);
      series.update(
        toChartCandle(
          bar,
          displayedRef.current[displayedRef.current.length - 2]?.close,
          chartAppearanceRef.current,
        ),
      );
      finishCandleUpdate(bar);
    });

    // A playback step (Next/Previous) skips many M1 candles at once — append
    // them all, then update the chart in one pass instead of flooding the
    // lightweight-charts instance with thousands of individual updates.
    const offBulk = engine.onCandlesBulk((candles: Candle[]) => {
      const previousRange = chart.timeScale().getVisibleLogicalRange();
      const previousLastIndex = displayedRef.current.length - 1;
      const wasAtRightEdge =
        previousRange != null && previousRange.to >= previousLastIndex + 3;
      if (candles.length)
        updateSessionRevision(candles[candles.length - 1].time);
      const newBars: Candle[] = [];
      let touched: Candle | null = null;
      for (const candle of candles) {
        const res = pushCandle(candle);
        touched = res.bar;
        if (res.isNew) newBars.push(res.bar);
      }
      if (!touched) return;
      if (newBars.length > 80) {
        series.setData(toChartCandles(displayedRef.current, chartAppearanceRef.current));
        const newLastIndex = displayedRef.current.length - 1;
        const shift = wasAtRightEdge ? newLastIndex - previousLastIndex : 0;
        if (previousRange) {
          chart.timeScale().setVisibleLogicalRange({
            from: previousRange.from + shift,
            to: previousRange.to + shift,
          });
        }
      } else {
        const current = displayedRef.current;
        const toChartUpdate = (bar: Candle) => {
          const index = indexAtOrAfter(current, bar.time);
          return toChartCandle(bar, index > 0 ? current[index - 1]?.close : undefined, chartAppearanceRef.current);
        };
        newBars.forEach((bar) => series.update(toChartUpdate(bar)));
        if (newBars[newBars.length - 1] !== touched) {
          series.update(toChartUpdate(touched));
        }
      }
      finishCandleUpdate(touched, true);
    });

    // Give the loading overlay a paint before replaying potentially large
    // history into the chart on slower devices.
    historyTimer = window.setTimeout(() => {
      historyTimer = null;
      try {
        engine.replay();
      } finally {
        setHistoryLoading(false);
      }
    }, 32);

    return () => {
      offTick();
      bidPriceLineRef.current = null;
      askPriceLineRef.current = null;
      offReset();
      offCandle();
      offBulk();
      ro.disconnect();
      if (drawingFrame != null) cancelAnimationFrame(drawingFrame);
      if (historyTimer != null) window.clearTimeout(historyTimer);
      requestOverlayRefreshRef.current = () => {};
      window.removeEventListener("pointermove", syncOverlays, true);
      window.removeEventListener("pointerup", syncOverlays, true);
      chartContainer?.removeEventListener("pointerdown", handlePriceScalePointerDown, true);
      window.removeEventListener("pointerup", commitDraggedPriceScale, true);
      window.removeEventListener("pointercancel", commitDraggedPriceScale, true);
      chartContainer?.removeEventListener("wheel", handlePriceScaleWheel, true);
      window.removeEventListener("pointerup", clearStuckPan);
      window.removeEventListener("blur", clearStuckPan);
      // Remember where the user was looking so the next mount can restore it
      // instead of fitting the whole history.
      const leaving = viewportOf(chart, displayedRef.current);
      if (leaving) savedViewports.set(symbolRef.current, leaving);
      chart.remove();
      emaSeriesRefs.current.clear();
      emaCachesRef.current.clear();
      atrCacheRef.current = null;
      emaCrossInfoRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);



  useEffect(() => {
    if (!chartRef.current || !seriesRef.current || !chartReady) return;
    applyPriceScaleRange();
    overlayRendererRef.current?.refresh();
    updatePriceIndicator(lastBarCloseSecRef.current);
    updateOrderLines();
  }, [
    chartAppearance.fixedPriceScale,
    chartAppearance.priceScaleMin,
    chartAppearance.priceScaleMax,
    chartReady,
  ]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !chartReady) return;
    chart.timeScale().applyOptions({
      barSpacing: moreCandlesMode ? 2 : chartAppearance.barSpacing,
    });
  }, [chartAppearance.barSpacing, chartReady, moreCandlesMode]);

  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return;
    const precision = chartAppearance.precision === "default"
      ? SYMBOL_MAP[symbol].pricePrecision
      : Number(chartAppearance.precision);
    const timezone = chartAppearance.timezone === "local"
      ? undefined
      : chartAppearance.timezone;
    const timeZoneFormat = (time: number, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat("en-GB", { timeZone: timezone, ...options }).format(new Date(time * 1000));

    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: chartAppearance.background },
        textColor: chartAppearance.textColor,
      },
      grid: {
        vertLines: {
          visible: chartAppearance.verticalGrid,
          color: chartAppearance.gridColor,
        },
        horzLines: {
          visible: chartAppearance.horizontalGrid,
          color: chartAppearance.gridColor,
        },
      },
      rightPriceScale: {
        borderColor: chartAppearance.axisColor,
        alignLabels: chartAppearance.noOverlappingLabels,
        invertScale: chartAppearance.invertScale,
      },
      timeScale: {
        borderColor: chartAppearance.axisColor,
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) => {
          const timestamp = Number(time);
          if (tickMarkType === TickMarkType.Year)
            return timeZoneFormat(timestamp, { year: "numeric" });
          if (tickMarkType === TickMarkType.Month)
            return timeZoneFormat(timestamp, { year: "numeric", month: "short" });
          if (tickMarkType === TickMarkType.DayOfMonth)
            return timeZoneFormat(timestamp, {
              day: "2-digit",
              month: "short",
              year: "numeric",
              ...(chartAppearance.dayOfWeekLabels ? { weekday: "short" as const } : {}),
            });
          return formatChartTime(
            time,
            chartAppearance.timezone,
            tickMarkType === TickMarkType.TimeWithSeconds,
          );
        },
      },
      localization: {
        timeFormatter: (time: Time) => formatChartTime(time, chartAppearance.timezone, true, true),
      },
    });
    series.applyOptions({
      upColor: chartAppearance.candleBody ? chartAppearance.upCandle : chartAppearance.background,
      borderUpColor: chartAppearance.upBorder,
      wickUpColor: chartAppearance.upWick,
      downColor: chartAppearance.candleBody ? chartAppearance.downCandle : chartAppearance.background,
      borderDownColor: chartAppearance.downBorder,
      wickDownColor: chartAppearance.downWick,
      borderVisible: chartAppearance.candleBorders,
      wickVisible: chartAppearance.candleWicks,
      priceFormat: {
        type: "price",
        precision,
        minMove: 1 / 10 ** precision,
      },
    });
    series.setData(toChartCandles(displayedRef.current, chartAppearance));
    updatePriceIndicator(lastBarCloseSecRef.current);
    updateOrderLines();
  }, [
    chartAppearance.background,
    chartAppearance.textColor,
    chartAppearance.verticalGrid,
    chartAppearance.horizontalGrid,
    chartAppearance.gridColor,
    chartAppearance.axisColor,
    chartAppearance.noOverlappingLabels,
    chartAppearance.invertScale,
    chartAppearance.timezone,
    chartAppearance.dayOfWeekLabels,
    chartAppearance.precision,
    chartAppearance.candleBody,
    chartAppearance.colorBarsPreviousClose,
    chartAppearance.upCandle,
    chartAppearance.upBorder,
    chartAppearance.upWick,
    chartAppearance.downCandle,
    chartAppearance.downBorder,
    chartAppearance.downWick,
    chartAppearance.candleBorders,
    chartAppearance.candleWicks,
    chartReady,
    symbol,
  ]);

  // re-render the already-loaded history at the newly selected timeframe
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    const tfSec = TF_SECONDS[timeframe];
    // Keep the same time window (and therefore the same zoom) instead of
    // fitting the entire history on every timeframe switch.
    const previousViewport = viewportOf(chart, displayedRef.current);
    const previousRange = chart.timeScale().getVisibleLogicalRange();
    const previousWidth =
      previousRange != null ? previousRange.to - previousRange.from : 80;
    const agg = aggregate(lastM1HistoryRef.current, tfSec);
    displayedRef.current = agg;
    series.setData(toChartCandles(agg, chartAppearanceRef.current));
    resetOverlayScaleProbe(agg);
    overlayScaleChanged();
    const currentAppearance = chartAppearanceRef.current;
    if (currentAppearance.fixedPriceScale) {
      applyPriceScaleRange({
        min: currentAppearance.priceScaleMin,
        max: currentAppearance.priceScaleMax,
      });
    } else {
      series.priceScale().applyOptions({ autoScale: true });
    }
    const restored = previousViewport
      ? rangeFromTimes(agg, previousViewport, Math.max(1, previousWidth))
      : null;
    if (restored) chart.timeScale().setVisibleLogicalRange(restored);
    else chart.timeScale().fitContent();
    recomputeIndicators(true);
    overlayRendererRef.current?.refresh();
    const lastBar = agg[agg.length - 1];
    if (lastBar) {
      lastBarCloseSecRef.current = lastBar.time + tfSec;
      updatePriceIndicator(lastBarCloseSecRef.current);
      updateOrderLines();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeframe]);


  useEffect(() => {
    if (!chartReady) return;
    recomputeIndicators(false);
    updateEmaAnalysisPanel();
    applyPriceScaleRange();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emaSettings, chartReady]);


  // draw open-position entry lines (native price lines — just a marker, not draggable)
  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    priceLinesRef.current.forEach((line) => series.removePriceLine(line));
    priceLinesRef.current.clear();

    // positions belonging to a different symbol have prices on a totally different
    // scale (e.g. an EURUSD entry at 1.08 drawn on the XAUUSD chart) — only the
    // current chart's own symbol gets price lines
    positions
      .filter((p) => p.symbol === symbol)
      .forEach((p) => {
        const entryLine = series.createPriceLine({
          price: p.openPrice,
          color: p.side === "buy" ? "#26a69a" : "#ef5350",
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: `${p.side.toUpperCase()} ${p.lot}`,
        });
        priceLinesRef.current.set(p.id, entryLine);
      });
  }, [positions, symbol]);

  // reposition the draggable SL/TP/trigger DOM overlays whenever the underlying
  // orders change (dragging itself keeps them in sync during the drag, and the
  // tick-driven update sites above keep them in sync with price/zoom)
  useEffect(() => {
    updateOrderLines();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positions, pendingOrders, draft, symbol]);


  const renderOverlayItems = () => (
    <>
      {indicatorState.grid.enabled && (() => {
        const series = seriesRef.current;
        const container = containerRef.current;
        if (!series || !container) return null;
        const interval = Math.max(0.01, indicatorState.grid.period);
        const topPrice = series.coordinateToPrice(0);
        const bottomPrice = series.coordinateToPrice(container.clientHeight);
        if (topPrice == null || bottomPrice == null) return null;
        const low = Math.min(topPrice, bottomPrice);
        const high = Math.max(topPrice, bottomPrice);
        const first = Math.ceil(low / interval) * interval;
        const count = Math.min(300, Math.floor((high - first) / interval) + 1);
        return (
          <g className="price-grid-indicator" pointerEvents="none">
            {Array.from({ length: Math.max(0, count) }, (_, index) => {
              const price = first + index * interval;
              const y = series.priceToCoordinate(price);
              return y == null ? null : (
                <line
                  key={`grid-${price}`}
                  x1="0"
                  y1={y}
                  x2={Math.max(0, container.clientWidth - (chartRef.current?.priceScale("right").width() ?? 0))}
                  y2={y}
                  stroke={gridColor}
                  strokeWidth="1"
                  strokeOpacity="0.45"
                />
              );
            })}
          </g>
        );
      })()}
      {chartAppearance.daySeparators && (() => {
        const chart = chartRef.current;
        const container = containerRef.current;
        const candles = displayedRef.current;
        const visible = chart?.timeScale().getVisibleLogicalRange();
        if (!chart || !container || !visible || candles.length < 2) return null;
        const from = Math.max(1, Math.min(candles.length - 1, Math.floor(visible.from)));
        const to = Math.min(candles.length - 1, Math.ceil(visible.to));
        if (from > to) return null;
        const plotWidth = Math.max(0, container.clientWidth - chart.priceScale("right").width());
        const halfBar = chart.timeScale().options().barSpacing / 2;
        const dateKey = (time: number) => daySeparatorDateFormatter.format(new Date(time * 1000));
        const separators: { index: number; x: number }[] = [];
        let previousDate = dateKey(candles[from - 1].time);
        for (let index = from; index <= to; index++) {
          const currentDate = dateKey(candles[index].time);
          if (currentDate !== previousDate) {
            const center = chart.timeScale().timeToCoordinate(candles[index].time as UTCTimestamp);
            if (center != null) {
              const x = center - halfBar;
              if (x >= 0 && x <= plotWidth) separators.push({ index, x });
            }
          }
          previousDate = currentDate;
        }
        return (
          <g className="day-separator-layer" pointerEvents="none">
            {separators.map(({ index, x }) => (
              <line
                key={`day-separator-${index}`}
                x1={x}
                y1="0"
                x2={x}
                y2={container.clientHeight}
                stroke={chartAppearance.gridColor}
                strokeWidth="1"
                strokeOpacity="0.75"
              />
            ))}
          </g>
        );
      })()}
      {sessionLevels &&
        (() => {
          const series = seriesRef.current;
          const chart = chartRef.current;
          const container = containerRef.current;
          const candles = displayedRef.current;
          if (!series || !chart || !container || !candles.length) return null;
          const firstTime = candles[0].time;
          const last = candles[candles.length - 1];
          const tfSec = TF_SECONDS[timeframeRef.current];
          const plotWidth = Math.max(
            0,
            container.clientWidth - chart.priceScale("right").width(),
          );
          const height = container.clientHeight;
          const clipId = `session-level-clip-${symbol}`;
          const clipTime = (from: number, to: number) => {
            const clippedFrom = Math.max(from, firstTime);
            if (to <= clippedFrom) return null;
            const x1 = sessionTimeToX(clippedFrom / 1000);
            const x2 = sessionTimeToX((to - 1) / 1000);
            return x1 == null || x2 == null ? null : { x1, x2 };
          };
          return (
            <g className="session-level-layer" pointerEvents="none">
              <defs>
                <clipPath id={clipId}>
                  <rect x="0" y="0" width={plotWidth} height={height} />
                </clipPath>
              </defs>
              <g clipPath={`url(#${clipId})`}>
                {sessionLevels.bands.map((band) => {
                  const span = clipTime(band.from, band.to);
                  if (!span) return null;
                  return (
                    <rect
                      key={band.id}
                      x={span.x1}
                      y="0"
                      width={Math.max(0, span.x2 - span.x1)}
                      height={height}
                      fill={band.color}
                      fillOpacity={band.opacity}
                    />
                  );
                })}
                {sessionLevels.verticals.map((line) => {
                  if (line.time < firstTime) return null;
                  const x = sessionTimeToX(line.time / 1000);
                  if (x == null) return null;
                  return (
                    <line
                      key={line.id}
                      x1={x}
                      y1="0"
                      x2={x}
                      y2={height}
                      stroke={line.color}
                      strokeWidth="1"
                      strokeDasharray="4 4"
                      opacity="0.75"
                    />
                  );
                })}
                {sessionLevels.segments.map((segment) => {
                  const span = clipTime(segment.from, segment.to);
                  if (!span) return null;
                  const y = series.priceToCoordinate(segment.price);
                  if (y == null) return null;
                  const labelX =
                    segment.labelAt == null
                      ? null
                      : Math.min(span.x2 - 4, plotWidth - 4);
                  return (
                    <g key={segment.id}>
                      <line
                        x1={span.x1}
                        y1={y}
                        x2={span.x2}
                        y2={y}
                        stroke={segment.color}
                        strokeWidth={segment.width}
                        strokeDasharray={segment.dashed ? "6 4" : undefined}
                      />
                      {labelX != null && labelX >= Math.max(0, span.x1 + 16) && (
                        <text
                          x={labelX - 4}
                          y={Math.max(15, y - 3)}
                          fill={contrastTextColor(chartAppearance.background)}
                          textAnchor="end"
                          fontSize={Math.max(10, sessionLevels.labelFontSize)}
                          fontWeight="700"
                        >
                          {segment.name}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
            </g>
          );
        })()}
      {/* Closed trades of the active profile: two-part risk/reward boxes —
          green up to the real TP (mirrored across the entry from the SL when
          the trade has no TP, so the profit part always shows), red down to
          the real SL (or the actual exit when no SL was set). White entry
          line spans the rectangle; a dashed EXIT line marks closes that
          hit neither level. Manually closed trades keep stretching past
          their close until price touches the TP/SL (or the latest candle
          when neither level is ever reached). A ✓/✗ badge centered at the
          box top marks winning/losing closes automatically. */}
      {(() => {
        const series = seriesRef.current;
        const chart = chartRef.current;
        const container = containerRef.current;
        if (!series || !chart || !container || !history.length) return null;
        const nowSec = Math.floor(engine.getSimTime() / 1000);
        const candles = displayedRef.current;
        const tfSec = TF_SECONDS[timeframeRef.current];
        let touchCache = tradeTouchCacheRef.current;
        if (touchCache.candles !== candles || touchCache.timeframe !== timeframeRef.current) {
          touchCache = {
            candles,
            timeframe: timeframeRef.current,
            touches: new Map(),
          };
          tradeTouchCacheRef.current = touchCache;
        }
        const visible = chart.timeScale().getVisibleLogicalRange();
        const visibleFromIndex = visible && candles.length
          ? Math.max(0, Math.min(candles.length - 1, Math.floor(visible.from)))
          : 0;
        const visibleToIndex = visible && candles.length
          ? Math.max(visibleFromIndex, Math.min(candles.length - 1, Math.ceil(visible.to)))
          : Math.max(0, candles.length - 1);
        const visibleFromSec = candles[visibleFromIndex]?.time ?? 0;
        const visibleToSec = (candles[visibleToIndex]?.time ?? visibleFromSec) + tfSec;
        const plotWidth = Math.max(
          0,
          container.clientWidth - chart.priceScale("right").width(),
        );
        const height = container.clientHeight;
        const boxes = history.map((trade): ReactNode => {
          if (trade.symbol !== symbol) return null;
          const openSec = Math.floor(trade.openTime / 1000);
          const closeSec = Math.floor(trade.closeTime / 1000);
          // Trades from a stepped-back future must not show yet.
          if (closeSec > nowSec) return null;
          if (openSec > visibleToSec) return null;
          if (trade.reason !== "manual" && closeSec < visibleFromSec) return null;
          const x1 = timeToX(openSec);
          if (x1 == null) return null;

          const isLong = trade.side === "buy";
          const entry = trade.openPrice;
          const close = trade.closePrice;
          const yEntry = series.priceToCoordinate(entry);
          if (yEntry == null) return null;

          const onRewardSide = isLong ? close > entry : close < entry;
          const onRiskSide = isLong ? close < entry : close > entry;
          const redPrice = trade.sl ?? (onRiskSide ? close : null);
          // Quick SELL/BUY orders carry no TP — mirror the SL across the
          // entry so the box still shows a green profit part (R:R 1:1)
          // instead of a red-only rectangle.
          const mirrorTp = trade.sl != null ? 2 * entry - trade.sl : null;
          const greenPrice =
            trade.tp ??
            (mirrorTp != null && (isLong ? mirrorTp > entry : mirrorTp < entry)
              ? mirrorTp
              : onRewardSide
                ? close
                : null);
          const yGreen =
            greenPrice == null ? null : series.priceToCoordinate(greenPrice);
          const yRed =
            redPrice == null ? null : series.priceToCoordinate(redPrice);

          // A manual close usually exits before either level is hit, so the
          // box keeps running until the chart data shows price touching the
          // TP or SL; when neither is ever reached it stretches to the
          // latest available candle instead. Real SL/TP closes already end
          // at their touch time, so only manual trades are rescanned.
          let rightSec = Math.max(openSec, closeSec);
          const touchTargets: number[] = [];
          if (greenPrice != null && greenPrice !== close)
            touchTargets.push(greenPrice);
          if (redPrice != null && redPrice !== close)
            touchTargets.push(redPrice);
          if (trade.reason === "manual" && touchTargets.length) {
            const signature = `${openSec}:${greenPrice ?? ""}:${redPrice ?? ""}`;
            let cachedTouch = touchCache.touches.get(trade.id);
            if (!cachedTouch || cachedTouch.signature !== signature) {
              let lo = 0;
              let hi = candles.length;
              while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (candles[mid].time + tfSec <= openSec) lo = mid + 1;
                else hi = mid;
              }
              cachedTouch = { signature, time: null, nextIndex: lo };
            }
            if (cachedTouch.time == null) {
              const startIndex = Math.min(cachedTouch.nextIndex, Math.max(0, candles.length - 1));
              let nextIndex = startIndex;
              for (; nextIndex < candles.length; nextIndex++) {
                const candle = candles[nextIndex];
                if (touchTargets.some((price) => candle.low <= price && price <= candle.high)) {
                  cachedTouch.time = candle.time;
                  break;
                }
              }
              cachedTouch.nextIndex = Math.max(startIndex, candles.length - 1);
            }
            touchCache.touches.set(trade.id, cachedTouch);
            rightSec =
              cachedTouch.time != null
                ? Math.max(rightSec, cachedTouch.time)
                : candles.length
                  ? Math.max(rightSec, candles[candles.length - 1].time)
                  : rightSec;
          }
          if (rightSec < visibleFromSec || openSec > visibleToSec) return null;
          const x2 = timeToX(rightSec) ?? x1;
          const boxLeft = Math.min(x1, x2);
          const boxRight = Math.max(x1, x2, boxLeft + 8);
          const boxWidth = boxRight - boxLeft;

          const yClose = series.priceToCoordinate(close);
          const showExitLine =
            yClose != null &&
            close !== entry &&
            close !== greenPrice &&
            close !== redPrice;
          // Win/loss badge at the top of the box: tick for a positive P/L,
          // cross for a negative one, nothing for a flat close.
          const yTop = Math.min(yEntry, yGreen ?? yEntry, yRed ?? yEntry);
          const badge =
            trade.pnl > 0 ? "✓" : trade.pnl < 0 ? "✗" : null;

          return (
            <g key={`trade-${trade.id}`}>
              {yGreen != null && (
                <rect
                  x={boxLeft}
                  y={Math.min(yEntry, yGreen)}
                  width={boxWidth}
                  height={Math.abs(yEntry - yGreen)}
                  fill="#26a69a"
                  fillOpacity="0.18"
                />
              )}
              {yRed != null && (
                <rect
                  x={boxLeft}
                  y={Math.min(yEntry, yRed)}
                  width={boxWidth}
                  height={Math.abs(yEntry - yRed)}
                  fill="#ef5350"
                  fillOpacity="0.2"
                />
              )}
              <line
                x1={boxLeft}
                y1={yEntry}
                x2={boxRight}
                y2={yEntry}
                stroke="rgba(17,24,39,0.6)"
                strokeWidth="3.5"
              />
              <line
                x1={boxLeft}
                y1={yEntry}
                x2={boxRight}
                y2={yEntry}
                stroke="#ffffff"
                strokeWidth="2"
              />
              {yGreen != null && (
                <line
                  x1={boxLeft}
                  y1={yGreen}
                  x2={boxRight}
                  y2={yGreen}
                  stroke="#26a69a"
                  strokeWidth="1"
                  strokeDasharray="5 4"
                />
              )}
              {yRed != null && (
                <line
                  x1={boxLeft}
                  y1={yRed}
                  x2={boxRight}
                  y2={yRed}
                  stroke="#ef5350"
                  strokeWidth="1"
                  strokeDasharray="5 4"
                />
              )}
              {showExitLine && yClose != null && (
                <line
                  x1={boxLeft}
                  y1={yClose}
                  x2={boxRight}
                  y2={yClose}
                  stroke="#6b7280"
                  strokeWidth="1"
                  strokeDasharray="5 4"
                />
              )}
              {badge && (
                <text
                  x={(boxLeft + boxRight) / 2}
                  y={yTop + 14}
                  textAnchor="middle"
                  fontSize="13"
                  fontWeight="700"
                  fill={trade.pnl > 0 ? "#26a69a" : "#ef5350"}
                  style={{
                    paintOrder: "stroke",
                    stroke: "rgba(255,255,255,0.9)",
                    strokeWidth: 3,
                  }}
                >
                  {badge}
                </text>
              )}
            </g>
          );
        });
        if (!boxes.some(Boolean)) return null;
        return (
          <g className="trade-box-layer" pointerEvents="none">
            <defs>
              <clipPath id={`trade-box-clip-${symbol}`}>
                <rect x="0" y="0" width={plotWidth} height={height} />
              </clipPath>
            </defs>
            <g clipPath={`url(#trade-box-clip-${symbol})`}>{boxes}</g>
          </g>
        );
      })()}
      {/* Render completed drawings */}
      {drawings.map((d) => {
        if (d.visible === false) return null;
        const series = seriesRef.current;
        const chart = chartRef.current;
        if (!series || !chart) return null;

        const y1 = series.priceToCoordinate(d.p1.price);
        const isSelected = selectedDrawingId === d.id;
        if (y1 == null) return null;

        if (d.type === "horizontal") {
          return (
            <g
              key={d.id}
              data-drawing-id={d.id}
              style={{ cursor: "pointer", pointerEvents: "auto" }}
            >
              <line
                x1="0"
                y1={y1}
                x2="100%"
                y2={y1}
                stroke="transparent"
                strokeWidth="14"
                pointerEvents="stroke"
              />
              <line
                x1="0"
                y1={y1}
                x2="100%"
                y2={y1}
                stroke={d.color}
                strokeWidth={d.lineWidth || (isSelected ? 2.5 : 1.5)}
                strokeDasharray={
                  d.lineStyle === "dashed"
                    ? "6 4"
                    : d.lineStyle === "dotted"
                      ? "2 2"
                      : undefined
                }
              />
              {isSelected && (
                <circle
                  cx="60"
                  cy={y1}
                  r="6"
                  fill="#fff"
                  stroke={d.color}
                  strokeWidth="2"
                  style={{ cursor: "ns-resize", pointerEvents: "auto" }}
                  onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "p1")}
                />
              )}
            </g>
          );
        }

        if (d.type === "horizontal_ray") {
          const x1 = timeToX(d.p1.time);
          if (x1 == null) return null;
          return (
            <g
              key={d.id}
              data-drawing-id={d.id}
              style={{ cursor: "pointer", pointerEvents: "auto" }}
            >
              <line
                x1={d.extendLeft ? 0 : x1}
                y1={y1}
                x2="100%"
                y2={y1}
                stroke="transparent"
                strokeWidth="14"
                pointerEvents="stroke"
              />
              <line
                x1={d.extendLeft ? 0 : x1}
                y1={y1}
                x2="100%"
                y2={y1}
                stroke={d.color}
                strokeWidth={d.lineWidth || (isSelected ? 2.5 : 1.5)}
                strokeDasharray={
                  d.lineStyle === "dashed"
                    ? "6 4"
                    : d.lineStyle === "dotted"
                      ? "2 2"
                      : undefined
                }
              />
              <circle
                cx={x1}
                cy={y1}
                r={isSelected ? 6 : 0}
                opacity={isSelected ? 1 : 0}
                fill={isSelected ? "#fff" : d.color}
                stroke={d.color}
                strokeWidth="2"
                style={{
                  cursor: "move",
                  pointerEvents: isSelected ? "auto" : "none",
                }}
                onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "p1")}
              />
            </g>
          );
        }

        if (d.type === "horizontal_segment") {
          const x1 = timeToX(d.p1.time);
          const x2 = timeToX(d.p2.time);
          if (x1 == null || x2 == null) return null;
          const left = Math.min(x1, x2);
          const right = Math.max(x1, x2);
          return (
            <g
              key={d.id}
              data-drawing-id={d.id}
              style={{ cursor: "pointer", pointerEvents: "auto" }}
            >
              <line
                x1={left}
                y1={y1}
                x2={right}
                y2={y1}
                stroke="transparent"
                strokeWidth="14"
                pointerEvents="stroke"
              />
              <line
                x1={left}
                y1={y1}
                x2={right}
                y2={y1}
                stroke={d.color}
                strokeWidth={d.lineWidth || (isSelected ? 2.5 : 1.5)}
                strokeDasharray={
                  d.lineStyle === "dashed"
                    ? "6 4"
                    : d.lineStyle === "dotted"
                      ? "2 2"
                      : undefined
                }
              />
              {isSelected && (
                <>
                  <circle
                    cx={x1}
                    cy={y1}
                    r="5"
                    fill="#fff"
                    stroke={d.color}
                    strokeWidth="2"
                    style={{ cursor: "ew-resize", pointerEvents: "auto" }}
                    onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "p1")}
                  />
                  <circle
                    cx={x2}
                    cy={y1}
                    r="5"
                    fill="#fff"
                    stroke={d.color}
                    strokeWidth="2"
                    style={{ cursor: "ew-resize", pointerEvents: "auto" }}
                    onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "p2")}
                  />
                </>
              )}
            </g>
          );
        }

        if (d.type === "note") {
          const x1 = timeToX(d.p1.time);
          if (x1 == null) return null;
          const lines = wrapNoteText(d.text ?? "");
          const boxWidth = 220;
          const boxHeight = Math.max(42, lines.length * 16 + 20);
          const overlay = svgOverlayRef.current;
          const overlayWidth = overlay?.clientWidth ?? 0;
          const overlayHeight = overlay?.clientHeight ?? 0;
          const placeRight = x1 + boxWidth + 30 <= overlayWidth;
          const boxX = placeRight
            ? Math.min(overlayWidth - boxWidth - 8, x1 + 24)
            : Math.max(8, x1 - boxWidth - 24);
          const boxY = Math.max(
            8,
            Math.min(overlayHeight - boxHeight - 8, y1 - boxHeight / 2),
          );
          const attachY = Math.max(
            boxY + 10,
            Math.min(boxY + boxHeight - 10, y1),
          );
          const tipPath = placeRight
            ? `M ${boxX} ${attachY - 8} L ${x1} ${y1} L ${boxX} ${attachY + 8} Z`
            : `M ${boxX + boxWidth} ${attachY - 8} L ${x1} ${y1} L ${boxX + boxWidth} ${attachY + 8} Z`;
          return (
            <g
              key={d.id}
              data-drawing-id={d.id}
              style={{ cursor: "move", pointerEvents: "auto" }}
            >
              <path
                d={tipPath}
                fill="#ffffff"
                stroke={d.color}
                strokeWidth={isSelected ? 2 : 1}
              />
              <rect
                x={boxX}
                y={boxY}
                width={boxWidth}
                height={boxHeight}
                rx="6"
                fill="#ffffff"
                stroke={d.color}
                strokeWidth={isSelected ? 2 : 1}
              />
              <circle cx={x1} cy={y1} r="3" fill={d.color} />
              <text
                x={boxX + 10}
                y={boxY + 20}
                fill="#1f2937"
                fontSize="12"
                pointerEvents="none"
              >
                {lines.map((line, index) => (
                  <tspan
                    key={`${d.id}-note-${index}`}
                    x={boxX + 10}
                    dy={index === 0 ? 0 : 16}
                  >
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          );
        }

        if (d.p2) {
          const x1 = timeToX(d.p1.time);
          const y2 = series.priceToCoordinate(d.p2.price);
          const x2 = timeToX(d.p2.time);
          if (x1 == null || x2 == null || y2 == null) return null;

          const strokeDasharray =
            d.lineStyle === "dashed"
              ? "6 4"
              : d.lineStyle === "dotted"
                ? "2 2"
                : undefined;

          if (d.type === "parallel_channel") {
            const offset = d.p3
              ? parallelChannelOffset(d.p1, d.p2, d.p3)
              : null;
            const p3X = d.p3 ? timeToX(d.p3.time) : null;
            const p3Y = d.p3 ? series.priceToCoordinate(d.p3.price) : null;
            const parallelY1 = offset == null ? null : series.priceToCoordinate(d.p1.price + offset);
            const parallelY2 = offset == null ? null : series.priceToCoordinate(d.p2.price + offset);
            if (offset == null || p3X == null || p3Y == null || parallelY1 == null || parallelY2 == null) return null;
            const points = `${x1},${y1} ${x2},${y2} ${x2},${parallelY2} ${x1},${parallelY1}`;
            return (
              <g
                key={d.id}
                data-drawing-id={d.id}
                style={{ cursor: "pointer", pointerEvents: "auto" }}
              >
                <polygon points={points} fill="transparent" stroke="transparent" strokeWidth="12" pointerEvents="all" />
                <polygon points={points} fill={d.fillColor ?? d.color} fillOpacity={d.fillOpacity ?? 0.15} />
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth="14" pointerEvents="stroke" />
                <line x1={x1} y1={parallelY1} x2={x2} y2={parallelY2} stroke="transparent" strokeWidth="14" pointerEvents="stroke" />
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={d.color} strokeWidth={d.lineWidth ?? (isSelected ? 2.5 : 1.5)} strokeDasharray={strokeDasharray} />
                <line x1={x1} y1={parallelY1} x2={x2} y2={parallelY2} stroke={d.color} strokeWidth={d.lineWidth ?? (isSelected ? 2.5 : 1.5)} strokeDasharray={strokeDasharray} />
                <line x1={x1} y1={y1} x2={x1} y2={parallelY1} stroke={d.color} strokeOpacity="0.45" strokeDasharray={strokeDasharray} />
                <line x1={x2} y1={y2} x2={x2} y2={parallelY2} stroke={d.color} strokeOpacity="0.45" strokeDasharray={strokeDasharray} />
                {isSelected && (
                  <>
                    <circle cx={x1} cy={y1} r="5" fill="#fff" stroke={d.color} strokeWidth="2" onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "p1")} />
                    <circle cx={x2} cy={y2} r="5" fill="#fff" stroke={d.color} strokeWidth="2" onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "p2")} />
                    <circle cx={p3X} cy={p3Y} r="5" fill="#fff" stroke={d.color} strokeWidth="2" onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "p3")} />
                  </>
                )}
              </g>
            );
          }

          if (d.type === "trendline") {
            const container = containerRef.current;
            const width = container
              ? container.clientWidth - chart.priceScale("right").width()
              : 0;
            const height = container?.clientHeight ?? 0;
            const leftRay = d.extendLeft
              ? clipRayToBounds(x1, y1, x1 - x2, y1 - y2, width, height)
              : null;
            const rightRay = d.extendRight
              ? clipRayToBounds(x2, y2, x2 - x1, y2 - y1, width, height)
              : null;
            const lineX1 = leftRay?.[2] ?? x1;
            const lineY1 = leftRay?.[3] ?? y1;
            const lineX2 = rightRay?.[2] ?? x2;
            const lineY2 = rightRay?.[3] ?? y2;
            return (
              <g
                key={d.id}
                data-drawing-id={d.id}
                style={{ cursor: "pointer", pointerEvents: "auto" }}
              >
                <line
                  x1={lineX1}
                  y1={lineY1}
                  x2={lineX2}
                  y2={lineY2}
                  stroke="transparent"
                  strokeWidth="14"
                  pointerEvents="stroke"
                />
                <line
                  x1={lineX1}
                  y1={lineY1}
                  x2={lineX2}
                  y2={lineY2}
                  stroke={d.color}
                  strokeWidth={d.lineWidth || (isSelected ? 3 : 2)}
                  strokeDasharray={strokeDasharray}
                />
                <circle
                  cx={x1}
                  cy={y1}
                  r={isSelected ? 6 : 0}
                  opacity={isSelected ? 1 : 0}
                  fill="#fff"
                  stroke={d.color}
                  strokeWidth="2"
                  style={{
                    cursor: "move",
                    pointerEvents: isSelected ? "auto" : "none",
                  }}
                  onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "p1")}
                />
                <circle
                  cx={x2}
                  cy={y2}
                  r={isSelected ? 6 : 0}
                  opacity={isSelected ? 1 : 0}
                  fill="#fff"
                  stroke={d.color}
                  strokeWidth="2"
                  style={{
                    cursor: "move",
                    pointerEvents: isSelected ? "auto" : "none",
                  }}
                  onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "p2")}
                />
              </g>
            );
          }

          if (d.type === "ray") {
            const container = containerRef.current;
            const width = container
              ? container.clientWidth - chart.priceScale("right").width()
              : 0;
            const height = container?.clientHeight ?? 0;
            const clipped = clipRayToBounds(
              x1,
              y1,
              x2 - x1,
              y2 - y1,
              width,
              height,
            );
            if (!clipped) return null;
            const leftRay = d.extendLeft
              ? clipRayToBounds(x1, y1, x1 - x2, y1 - y2, width, height)
              : null;
            const rayX1 = leftRay?.[2] ?? clipped[0];
            const rayY1 = leftRay?.[3] ?? clipped[1];
            const rayX2 = d.extendRight === false ? x2 : clipped[2];
            const rayY2 = d.extendRight === false ? y2 : clipped[3];
            return (
              <g
                key={d.id}
                data-drawing-id={d.id}
                style={{ cursor: "pointer", pointerEvents: "auto" }}
              >
                <line
                  x1={rayX1}
                  y1={rayY1}
                  x2={rayX2}
                  y2={rayY2}
                  stroke="transparent"
                  strokeWidth="14"
                  pointerEvents="stroke"
                />
                <line
                  x1={rayX1}
                  y1={rayY1}
                  x2={rayX2}
                  y2={rayY2}
                  stroke={d.color}
                  strokeWidth={d.lineWidth || (isSelected ? 3 : 2)}
                  strokeDasharray={strokeDasharray}
                />
                <circle
                  cx={x1}
                  cy={y1}
                  r={isSelected ? 6 : 0}
                  opacity={isSelected ? 1 : 0}
                  fill="#fff"
                  stroke={d.color}
                  strokeWidth="2"
                  style={{
                    cursor: "move",
                    pointerEvents: isSelected ? "auto" : "none",
                  }}
                  onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "p1")}
                />
                <circle
                  cx={x2}
                  cy={y2}
                  r={isSelected ? 6 : 0}
                  opacity={isSelected ? 1 : 0}
                  fill="#fff"
                  stroke={d.color}
                  strokeWidth="2"
                  style={{
                    cursor: "move",
                    pointerEvents: isSelected ? "auto" : "none",
                  }}
                  onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "p2")}
                />
              </g>
            );
          }

          if (d.type === "rectangle") {
            const rx = Math.min(x1, x2);
            const ry = Math.min(y1, y2);
            const rw = Math.abs(x2 - x1);
            const rh = Math.abs(y2 - y1);
            return (
              <g
                key={d.id}
                data-drawing-id={d.id}
                style={{ cursor: "pointer", pointerEvents: "auto" }}
              >
                <rect
                  x={rx}
                  y={ry}
                  width={rw}
                  height={rh}
                  fill={d.fillColor ?? d.color}
                  fillOpacity={d.fillOpacity ?? 0.15}
                  stroke={d.color}
                  strokeWidth={d.lineWidth || (isSelected ? 2 : 1)}
                  strokeDasharray={strokeDasharray}
                />
                {isSelected && (
                  <>
                    <circle cx={rx} cy={ry} r="5" fill="#fff" stroke={d.color} strokeWidth="2" style={{ cursor: "nwse-resize", pointerEvents: "auto" }} onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "rect-tl")} />
                    <circle cx={rx + rw} cy={ry} r="5" fill="#fff" stroke={d.color} strokeWidth="2" style={{ cursor: "nesw-resize", pointerEvents: "auto" }} onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "rect-tr")} />
                    <circle cx={rx} cy={ry + rh} r="5" fill="#fff" stroke={d.color} strokeWidth="2" style={{ cursor: "nesw-resize", pointerEvents: "auto" }} onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "rect-bl")} />
                    <circle cx={rx + rw} cy={ry + rh} r="5" fill="#fff" stroke={d.color} strokeWidth="2" style={{ cursor: "nwse-resize", pointerEvents: "auto" }} onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "rect-br")} />
                  </>
                )}
              </g>
            );
          }

          if (d.type === "long_position" || d.type === "short_position") {
            const boxLeft = Math.min(x1, x2);
            const boxRight = Math.max(x1, x2);
            const boxWidth = boxRight - boxLeft;
            const isLong = d.type === "long_position";
            const risk = isLong
              ? d.p1.price - d.p2.price
              : d.p2.price - d.p1.price;
            const defaultRiskReward = d.riskReward ?? 2;
            if (risk <= 0) return null;
            const targetPrice =
              d.tp?.price ??
              d.p1.price + (isLong ? risk : -risk) * defaultRiskReward;
            const targetX = timeToX(d.tp?.time ?? d.p2.time);
            const targetY = series.priceToCoordinate(targetPrice);
            if (targetX == null || targetY == null) return null;
            const riskReward =
              ((targetPrice - d.p1.price) * (isLong ? 1 : -1)) / risk;
            const labelX = Math.min(boxRight - 4, boxLeft + 8);
            return (
              <g
                key={d.id}
                data-drawing-id={d.id}
                style={{ cursor: "pointer", pointerEvents: "auto" }}
              >
                <rect
                  x={boxLeft}
                  y={Math.min(y1, targetY)}
                  width={boxWidth}
                  height={Math.abs(y1 - targetY)}
                  fill="#26a69a"
                  fillOpacity="0.18"
                />
                <rect
                  x={boxLeft}
                  y={Math.min(y1, y2)}
                  width={boxWidth}
                  height={Math.abs(y1 - y2)}
                  fill="#ef5350"
                  fillOpacity="0.2"
                />
                <line x1={x1} y1={y1} x2={x2} y2={y1} stroke="#b8860b" strokeWidth="1.5" />
                <line x1={x1} y1={targetY} x2={targetX} y2={targetY} stroke="#26a69a" strokeWidth="1" strokeDasharray="5 4" />
                <line x1={x1} y1={y2} x2={x2} y2={y2} stroke="#ef5350" strokeWidth="1" strokeDasharray="5 4" />
                <text
                  x={labelX}
                  y={y1 - 7}
                  fill="#1f2937"
                  fontSize="11"
                  fontWeight="700"
                  style={{ paintOrder: "stroke", stroke: "rgba(255,255,255,0.9)", strokeWidth: 3 }}
                >
                  {isLong ? "LONG" : "SHORT"} · R:R 1:{riskReward.toFixed(1)}
                </text>
                <text x={targetX - 5} y={targetY - 4} fill="#26a69a" textAnchor="end" fontSize="10" fontWeight="700">TP · {targetPrice.toFixed(pricePrecision)}</text>
                <text x={boxRight - 5} y={y2 - 4} fill="#ef5350" textAnchor="end" fontSize="10" fontWeight="700">SL · {d.p2.price.toFixed(pricePrecision)}</text>
                {isSelected && (
                  <>
                    <circle cx={x1} cy={y1} r="5" fill="#fff" stroke="#b8860b" strokeWidth="2" onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "p1")} />
                    <circle cx={x2} cy={y2} r="5" fill="#fff" stroke="#ef5350" strokeWidth="2" onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "p2")} />
                    <circle cx={targetX} cy={targetY} r="5" fill="#fff" stroke="#26a69a" strokeWidth="2" style={{ cursor: "ns-resize" }} onPointerDown={(e) => beginDrawingAnchorDrag(e, d.id, "tp")} />
                  </>
                )}
              </g>
            );
          }

          if (d.type === "fib") {
            const levels =
              d.levels && d.levels.length ? d.levels : DEFAULT_FIB_LEVELS;
            const left = Math.min(x1, x2);
            const right = Math.max(x1, x2);
            const diff = d.p2.price - d.p1.price;
            return (
              <g
                key={d.id}
                data-drawing-id={d.id}
                style={{ cursor: "pointer", pointerEvents: "auto" }}
              >
                <title>Fibonacci — double-click a level to select</title>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="transparent"
                  strokeWidth="14"
                  pointerEvents="stroke"
                />
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={d.color}
                  strokeWidth={d.lineWidth ?? 1}
                  strokeOpacity="0.55"
                  strokeDasharray={
                    d.lineStyle === "dashed"
                      ? "6 4"
                      : d.lineStyle === "dotted"
                        ? "2 2"
                        : "4 3"
                  }
                />
                {levels.map((level, i) => {
                  const price = d.p1.price - diff * level;
                  const y = series.priceToCoordinate(price);
                  if (y == null) return null;
                  const customLabel = d.levelLabels?.[String(level)];
                  const labelText = typeof customLabel === "string" && customLabel.trim()
                    ? customLabel.trim()
                    : formatFibLevel(level);
                  const isAnchor = level === 0 || level === 1;
                  return (
                    <g key={`${d.id}-fib-${i}`}>
                      <line
                        x1={left}
                        y1={y}
                        x2={right}
                        y2={y}
                        stroke="transparent"
                        strokeWidth="14"
                        pointerEvents="stroke"
                      />
                      <line
                        x1={left}
                        y1={y}
                        x2={right}
                        y2={y}
                        stroke={d.color}
                        strokeWidth={d.lineWidth ?? (isAnchor ? 2 : 1.25)}
                        strokeOpacity={isAnchor ? 0.95 : 0.75}
                        strokeDasharray={
                          d.lineStyle === "dashed"
                            ? "6 4"
                            : d.lineStyle === "dotted"
                              ? "2 2"
                              : undefined
                        }
                      />
                      {d.showLabels !== false && (
                        <text
                          x={right - 4}
                          y={y - 3}
                          fill={d.color}
                          fontSize="10.5"
                          fontWeight="700"
                          textAnchor="end"
                          style={{
                            pointerEvents: "none",
                            paintOrder: "stroke",
                            stroke: "rgba(255,255,255,0.9)",
                            strokeWidth: 3,
                          }}
                        >
                          {labelText}
                        </text>
                      )}
                    </g>
                  );
                })}
                {typeof d.label === "string" && d.label.trim() && (
                  <text
                    x={left + 4}
                    y={Math.min(y1, y2) - 8}
                    fill={d.color}
                    fontSize="11"
                    fontWeight="700"
                    style={{
                      pointerEvents: "none",
                      paintOrder: "stroke",
                      stroke: "rgba(255,255,255,0.95)",
                      strokeWidth: 3,
                    }}
                  >
                    {d.label.trim()}
                  </text>
                )}
                {isSelected && (
                  <>
                    <circle
                      cx={x1}
                      cy={y1}
                      r="5"
                      fill="#fff"
                      stroke={d.color}
                      strokeWidth="2"
                      style={{
                        cursor: "move",
                        pointerEvents: isSelected ? "auto" : "none",
                      }}
                      onPointerDown={(e) =>
                        beginDrawingAnchorDrag(e, d.id, "p1")
                      }
                    />
                    <circle
                      cx={x2}
                      cy={y2}
                      r="5"
                      fill="#fff"
                      stroke={d.color}
                      strokeWidth="2"
                      style={{
                        cursor: "move",
                        pointerEvents: isSelected ? "auto" : "none",
                      }}
                      onPointerDown={(e) =>
                        beginDrawingAnchorDrag(e, d.id, "p2")
                      }
                    />
                  </>
                )}
              </g>
            );
          }

          if (d.type === "measure") {
            const rx = Math.min(x1, x2);
            const ry = Math.min(y1, y2);
            const rw = Math.abs(x2 - x1);
            const rh = Math.abs(y2 - y1);
            const diffPrice = d.p2.price - d.p1.price;
            const pips = (diffPrice / SYMBOL_MAP[symbol].pipSize).toFixed(1)
            const pct = ((diffPrice / d.p1.price) * 100).toFixed(2);
            return (
              <g
                key={d.id}
                data-drawing-id={d.id}
                style={{ cursor: "pointer", pointerEvents: "auto" }}
              >
                <rect
                  x={rx}
                  y={ry}
                  width={rw}
                  height={rh}
                  fill={`${d.color}33`}
                  stroke={d.color}
                  strokeWidth={d.lineWidth ?? 1}
                  strokeDasharray={strokeDasharray ?? "3 3"}
                />
                <text
                  x={rx + rw / 2}
                  y={ry + rh / 2}
                  fill="#1f2937"
                  fontSize="11"
                  textAnchor="middle"
                  fontWeight="bold"
                  pointerEvents="none"
                >
                  {diffPrice >= 0 ? "+" : ""}
                  {diffPrice.toFixed(2)} ({pips} pips, {pct}%)
                </text>
                {isSelected && (
                  <>
                    <circle
                      cx={x1}
                      cy={y1}
                      r="5"
                      fill="#fff"
                      stroke={d.color}
                      strokeWidth="2"
                      style={{ cursor: "move", pointerEvents: "auto" }}
                      onPointerDown={(e) =>
                        beginDrawingAnchorDrag(e, d.id, "p1")
                      }
                    />
                    <circle
                      cx={x2}
                      cy={y2}
                      r="5"
                      fill="#fff"
                      stroke={d.color}
                      strokeWidth="2"
                      style={{ cursor: "move", pointerEvents: "auto" }}
                      onPointerDown={(e) =>
                        beginDrawingAnchorDrag(e, d.id, "p2")
                      }
                    />
                  </>
                )}
              </g>
            );
          }
        }
        return null;
      })}

      {/* Dynamic Live Preview while drawing */}
      {activeDrawingStartRef.current &&
        previewPoint &&
        (() => {
          const series = seriesRef.current;
          const chart = chartRef.current;
          if (!series || !chart) return null;
          const p1 = activeDrawingStartRef.current;
          const x1 = timeToX(p1.time);
          const y1 = series.priceToCoordinate(p1.price);
          const x2 = timeToX(previewPoint.time);
          const y2 = series.priceToCoordinate(previewPoint.price);
          if (x1 == null || y1 == null || x2 == null || y2 == null) return null;

          if (drawingTool === "parallel_channel") {
            const p2 = activeDrawingSecondRef.current;
            if (!p2) {
              return (
                <g pointerEvents="none">
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={drawingColor} strokeWidth={drawingLineWidth} strokeDasharray={drawingLineStyle === "dashed" ? "6 4" : drawingLineStyle === "dotted" ? "2 2" : undefined} />
                  <circle cx={x1} cy={y1} r="4" fill={drawingColor} />
                  <circle cx={x2} cy={y2} r="4" fill={drawingColor} />
                </g>
              );
            }
            const offset = parallelChannelOffset(p1, p2, previewPoint);
            const p2X = timeToX(p2.time);
            const p2Y = series.priceToCoordinate(p2.price);
            const parallelY1 = offset == null ? null : series.priceToCoordinate(p1.price + offset);
            const parallelY2 = offset == null ? null : series.priceToCoordinate(p2.price + offset);
            if (offset == null || p2X == null || p2Y == null || parallelY1 == null || parallelY2 == null) return null;
            const points = `${x1},${y1} ${p2X},${p2Y} ${p2X},${parallelY2} ${x1},${parallelY1}`;
            return (
              <g pointerEvents="none">
                <polygon points={points} fill={drawingColor} fillOpacity="0.15" />
                <line x1={x1} y1={y1} x2={p2X} y2={p2Y} stroke={drawingColor} strokeWidth={drawingLineWidth} strokeDasharray={drawingLineStyle === "dashed" ? "6 4" : drawingLineStyle === "dotted" ? "2 2" : undefined} />
                <line x1={x1} y1={parallelY1} x2={p2X} y2={parallelY2} stroke={drawingColor} strokeWidth={drawingLineWidth} strokeDasharray={drawingLineStyle === "dashed" ? "6 4" : drawingLineStyle === "dotted" ? "2 2" : undefined} />
                <line x1={x1} y1={y1} x2={x1} y2={parallelY1} stroke={drawingColor} strokeOpacity="0.45" />
                <line x1={p2X} y1={p2Y} x2={p2X} y2={parallelY2} stroke={drawingColor} strokeOpacity="0.45" />
                <circle cx={x1} cy={y1} r="4" fill={drawingColor} />
                <circle cx={p2X} cy={p2Y} r="4" fill={drawingColor} />
                <circle cx={x2} cy={y2} r="4" fill={drawingColor} />
              </g>
            );
          }
          if (drawingTool === "horizontal_segment") {
            return (
              <g pointerEvents="none">
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y1}
                  stroke={drawingColor}
                  strokeWidth={drawingLineWidth}
                  strokeDasharray={
                    drawingLineStyle === "dashed"
                      ? "6 4"
                      : drawingLineStyle === "dotted"
                        ? "2 2"
                        : undefined
                  }
                />
                <circle cx={x1} cy={y1} r="4" fill={drawingColor} />
                <circle cx={x2} cy={y1} r="4" fill={drawingColor} />
              </g>
            );
          }
          if (drawingTool === "trendline" || drawingTool === "ray") {
            return (
              <g>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={drawingColor}
                  strokeWidth={drawingLineWidth}
                  strokeDasharray={
                    drawingLineStyle === "dashed"
                      ? "6 4"
                      : drawingLineStyle === "dotted"
                        ? "2 2"
                        : undefined
                  }
                />
                <circle cx={x1} cy={y1} r="4" fill={drawingColor} />
                <circle cx={x2} cy={y2} r="4" fill={drawingColor} />
              </g>
            );
          }
          if (
            drawingTool === "long_position" ||
            drawingTool === "short_position"
          ) {
            const boxLeft = Math.min(x1, x2);
            const boxRight = Math.max(x1, x2);
            const boxWidth = boxRight - boxLeft;
            const labelX = Math.max(4, Math.min(boxRight - 4, boxLeft + 8));
            const isLong = drawingTool === "long_position";
            const risk = isLong
              ? p1.price - previewPoint.price
              : previewPoint.price - p1.price;
            if (risk <= 0) return null;
            const targetPrice = p1.price + (isLong ? risk : -risk) * 2;
            const targetY = series.priceToCoordinate(targetPrice);
            if (targetY == null) return null;
            return (
              <g pointerEvents="none">
                <rect x={boxLeft} y={Math.min(y1, targetY)} width={boxWidth} height={Math.abs(y1 - targetY)} fill="#26a69a" fillOpacity="0.18" />
                <rect x={boxLeft} y={Math.min(y1, y2)} width={boxWidth} height={Math.abs(y1 - y2)} fill="#ef5350" fillOpacity="0.2" />
                <line x1={x1} y1={y1} x2={x2} y2={y1} stroke="#b8860b" strokeWidth="1.5" />
                <line x1={x1} y1={targetY} x2={x2} y2={targetY} stroke="#26a69a" strokeDasharray="5 4" />
                <line x1={x1} y1={y2} x2={x2} y2={y2} stroke="#ef5350" strokeDasharray="5 4" />
                <text x={labelX} y={y1 - 7} fill="#1f2937" fontSize="11" fontWeight="700" style={{ paintOrder: "stroke", stroke: "rgba(255,255,255,0.9)", strokeWidth: 3 }}>
                  {isLong ? "LONG" : "SHORT"} · R:R 1:2.0
                </text>
              </g>
            );
          }
          if (drawingTool === "fib") {
            const levels = fibLevelsRef.current;
            const left = Math.min(x1, x2);
            const right = Math.max(x1, x2);
            const diff = previewPoint.price - p1.price;
            return (
              <g>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={drawingColor}
                  strokeWidth={drawingLineWidth}
                  strokeDasharray={
                    drawingLineStyle === "dashed"
                      ? "6 4"
                      : drawingLineStyle === "dotted"
                        ? "2 2"
                        : undefined
                  }
                />
                {levels.map((level, i) => {
                  const y = series.priceToCoordinate(p1.price - diff * level);
                  if (y == null) return null;
                  const customLabel = fibLevelLabelsRef.current[String(level)];
                  const labelText = typeof customLabel === "string" && customLabel.trim()
                    ? customLabel.trim()
                    : formatFibLevel(level);
                  return (
                    <g key={`fib-preview-${i}`}>
                      <line
                        x1={left}
                        y1={y}
                        x2={right}
                        y2={y}
                        stroke={drawingColor}
                        strokeWidth={drawingLineWidth}
                        strokeOpacity="0.8"
                        strokeDasharray={
                          drawingLineStyle === "dashed"
                            ? "6 4"
                            : drawingLineStyle === "dotted"
                              ? "2 2"
                              : undefined
                        }
                      />
                      {fibShowLabelsRef.current && (
                        <text
                          x={right - 4}
                          y={y - 3}
                          fill={drawingColor}
                          fontSize="10.5"
                          fontWeight="700"
                          textAnchor="end"
                          style={{
                            pointerEvents: "none",
                            paintOrder: "stroke",
                            stroke: "rgba(255,255,255,0.9)",
                            strokeWidth: 3,
                          }}
                        >
                          {labelText}
                        </text>
                      )}
                    </g>
                  );
                })}
                <circle cx={x1} cy={y1} r="4" fill={drawingColor} />
                <circle cx={x2} cy={y2} r="4" fill={drawingColor} />
              </g>
            );
          }
          if (drawingTool === "rectangle") {
            return (
              <rect
                x={Math.min(x1, x2)}
                y={Math.min(y1, y2)}
                width={Math.abs(x2 - x1)}
                height={Math.abs(y2 - y1)}
                fill={`${drawingColor}33`}
                stroke={drawingColor}
                strokeWidth={drawingLineWidth}
                strokeDasharray={
                  drawingLineStyle === "dashed"
                    ? "6 4"
                    : drawingLineStyle === "dotted"
                      ? "2 2"
                      : undefined
                }
              />
            );
          }
          if (drawingTool === "measure") {
            return (
              <rect
                x={Math.min(x1, x2)}
                y={Math.min(y1, y2)}
                width={Math.abs(x2 - x1)}
                height={Math.abs(y2 - y1)}
                fill={`${drawingColor}33`}
                stroke={drawingColor}
                strokeWidth={drawingLineWidth}
                strokeDasharray={
                  drawingLineStyle === "dashed"
                    ? "6 4"
                    : drawingLineStyle === "dotted"
                      ? "2 2"
                      : undefined
                }
              />
            );
          }
          return null;
        })()}
    </>
  );


  return (
    <div className="tv-chart-wrapper">
      <DrawingToolbar
        activeTool={drawingTool === "cursor" ? null : drawingTool}
        onSelectTool={(tool) => {
          if (tool !== "cursor") lastDrawingToolRef.current = tool;
          activeDrawingStartRef.current = null;
          activeDrawingSecondRef.current = null;
          clearDrawingPreview();
          setSelectedDrawingId(null);
          setDrawingTool(tool);
        }}
        onClearAll={clearAllDrawings}
        hasDrawings={drawings.length > 0}
        fibLevels={
          selectedDrawing?.type === "fib" && selectedDrawing.levels?.length
            ? selectedDrawing.levels
            : fibLevels
        }
        onFibLevelsChange={updateFibLevels}
        fibShowLabels={
          selectedDrawing?.type === "fib"
            ? selectedDrawing.showLabels !== false
            : fibShowLabels
        }
        fibLabel={
          selectedDrawing?.type === "fib"
            ? selectedDrawing.label ?? ""
            : fibLabel
        }
        fibLevelLabels={
          selectedDrawing?.type === "fib"
            ? selectedDrawing.levelLabels ?? {}
            : fibLevelLabels
        }
        onFibLabelsChange={updateFibLabels}
        selectedFibId={
          selectedDrawing && selectedDrawing.type === "fib"
            ? selectedDrawing.id
            : null
        }
        selectedDrawing={selectedDrawing ?? null}
        styleOpenRequest={styleOpenRequest}
        drawingColor={selectedDrawing?.color ?? drawingColor}
        drawingLineStyle={selectedDrawing?.lineStyle ?? drawingLineStyle}
        drawingLineWidth={selectedDrawing?.lineWidth ?? drawingLineWidth}
        onDrawingStyleChange={(style) => {
          if (style.color !== undefined) setDrawingColor(style.color);
          if (style.lineStyle !== undefined) setDrawingLineStyle(style.lineStyle);
          if (style.lineWidth !== undefined) setDrawingLineWidth(style.lineWidth);
          updateChartWorkspace({
            ...(style.color !== undefined ? { drawingColor: style.color } : {}),
            ...(style.lineStyle !== undefined ? { drawingLineStyle: style.lineStyle } : {}),
            ...(style.lineWidth !== undefined ? { drawingLineWidth: style.lineWidth } : {}),
          });
          try {
            if (style.color !== undefined) localStorage.setItem("fps_drawing_color_v1", style.color);
            if (style.lineStyle !== undefined) localStorage.setItem("fps_drawing_line_style_v1", style.lineStyle);
            if (style.lineWidth !== undefined) localStorage.setItem("fps_drawing_line_width_v1", String(style.lineWidth));
          } catch { /* Keep drawing style in the account JSON profile. */ }
          if (selectedDrawingId) updateDrawingStyle(selectedDrawingId, style);
        }}
        onDeleteSelected={() =>
          selectedDrawingId && deleteDrawing(selectedDrawingId)
        }
        onEditSelectedNote={editSelectedNote}
      />

      <div className="tv-chart-main">
        <div
          className="chart-plot-area"
          style={{
            position: "relative",
            flex: "1 1 auto",
            minWidth: 0,
            minHeight: 0,
          }}

          onContextMenuCapture={(event) => {
            const target = event.target as Element;
            const positionMarker = target.closest?.("[data-position-id]");
            const positionId = Number(positionMarker?.getAttribute("data-position-id"));
            if (positionMarker && Number.isInteger(positionId)) {
              event.preventDefault();
              event.stopPropagation();
              const bounds = event.currentTarget.getBoundingClientRect();
              setPositionContextMenu({
                id: positionId,
                x: Math.max(8, Math.min(event.clientX - bounds.left, bounds.width - 180)),
                y: Math.max(8, Math.min(event.clientY - bounds.top, bounds.height - 120)),
              });
              return;
            }
            const drawingId = target.closest?.("[data-drawing-id]")?.getAttribute("data-drawing-id");
            if (!drawingId) return;
            event.preventDefault();
            event.stopPropagation();
            setSelectedDrawingId(drawingId);
            setDrawingContextMenu({
              drawingId,
              x: Math.max(8, Math.min(event.clientX, window.innerWidth - 180)),
              y: Math.max(8, Math.min(event.clientY, window.innerHeight - 56)),
            });
          }}
          onDoubleClickCapture={(event) => {
            const chart = chartRef.current;
            const container = containerRef.current;
            if (!chart || !container || !chartAppearanceRef.current.fixedPriceScale) return;
            const rect = container.getBoundingClientRect();
            const axisWidth = Math.max(chart.priceScale("right").width(), 48);
            if (event.clientX < rect.right - axisWidth) return;
            event.preventDefault();
            event.stopPropagation();
            zoomFixedScaleToVisibleBars();
          }}
          onPointerDownCapture={(e) => {
            const target = e.target as Element;
            if (target.closest('.position-context-menu')) return;
            setPositionContextMenu(null);

            if (e.button === 1) {
              e.preventDefault();
              e.stopPropagation();
              if (drawingTool === "cursor") {
                const lastTool = lastDrawingToolRef.current;
                if (lastTool) {
                  activeDrawingStartRef.current = null;
                  activeDrawingSecondRef.current = null;
                  clearDrawingPreview();
                  setSelectedDrawingId(null);
                  setDrawingTool(lastTool);
                }
              } else {
                lastDrawingToolRef.current = drawingTool;
                activeDrawingStartRef.current = null;
                activeDrawingSecondRef.current = null;
                clearDrawingPreview();
                setSelectedDrawingId(null);
                setDrawingTool("cursor");
              }
              return;
            }
            if (
              e.button === 0 &&
              (chartAppearanceRef.current.fixedPriceScale || e.shiftKey) &&
              drawingTool === "cursor"
            ) {
              const chart = chartRef.current;
              const series = seriesRef.current;
              const container = containerRef.current;
              const visible = chart?.timeScale().getVisibleLogicalRange();
              if (!chart || !series || !container || !visible) return;
              if (!container.contains(e.target as Node)) return;
              const containerRect = container.getBoundingClientRect();
              const plotWidth = container.clientWidth - chart.priceScale("right").width();
              const pointerX = e.clientX - containerRect.left;
              if (pointerX < 0 || pointerX >= plotWidth) return;
              const topPrice = series.coordinateToPrice(0);
              const bottomPrice = series.coordinateToPrice(container.clientHeight);
              if (topPrice == null || bottomPrice == null || container.clientHeight <= 0) return;
              const currentSettings = chartAppearanceRef.current;
              const startPriceMin = currentSettings.fixedPriceScale
                ? currentSettings.priceScaleMin
                : Math.min(topPrice, bottomPrice);
              const startPriceMax = currentSettings.fixedPriceScale
                ? currentSettings.priceScaleMax
                : Math.max(topPrice, bottomPrice);
              e.preventDefault();
              e.stopPropagation();
              panDragRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                from: visible.from,
                to: visible.to,
                barSpacing: chart.timeScale().options().barSpacing,
                mode: "diagonal",
                startPriceMin,
                startPriceMax,
                priceShiftPerPixel: -(bottomPrice - topPrice) / container.clientHeight,
                currentPriceMin: startPriceMin,
                currentPriceMax: startPriceMax,
                didMove: false,
              };
              try {
                svgOverlayRef.current?.setPointerCapture(e.pointerId);
              } catch {
                panDragRef.current = null;
              }
              return;
            }
            if (drawingTool !== "cursor") return;
            const drawingEventTarget = e.target as Element;
            const drawingTarget = drawingEventTarget.closest("[data-drawing-id]");
            if (!drawingTarget) setSelectedDrawingId(null);
          }}
          onClickCapture={(e) => {
            const target = e.target as Element;
            if (target.closest("[data-drawing-id]")) e.stopPropagation();
          }}
        >
          <div ref={containerRef} style={{ width: "100%", height: "100%" }} />

          <div
            ref={chartStatusLineRef}
            className="chart-status-line"
            style={{ display: "none" }}
            aria-live="off"
          />
          <div
            ref={emaAnalysisPanelRef}
            className="ema-analysis-panel"
            style={{ display: "none" }}
            aria-live="off"
          />
          {historyLoading && (
            <div
              className="chart-history-loading"
              role="status"
              aria-live="polite"
            >
              <span className="chart-history-spinner" aria-hidden="true" />
              <span>Loading full chart history…</span>
            </div>
          )}

          {/* SVG Drawing Layer */}
          <svg
            ref={svgOverlayRef}
            className="chart-drawing-overlay"
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              pointerEvents: drawingTool !== "cursor" ? "auto" : "none",
              cursor: drawingTool !== "cursor" ? "crosshair" : "default",
              zIndex: 5,
            }}
            onContextMenu={(e) => {
              if (drawingTool !== "cursor") e.preventDefault();
            }}
            onDoubleClickCapture={(e) => {
              if (drawingTool !== "cursor") return;
              const target = e.target as Element;
              const drawingId = target
                .closest("[data-drawing-id]")
                ?.getAttribute("data-drawing-id");
              if (!drawingId) return;
              e.stopPropagation();
              setSelectedDrawingId((current) => current === drawingId ? null : drawingId);
            }}
            onPointerDownCapture={(e) => {
              const target = e.target as Element;

              const drawingId = target
                .closest("[data-drawing-id]")
                ?.getAttribute("data-drawing-id");
              if (!drawingId || target.tagName.toLowerCase() === "circle") return;
              const drawing = drawingsRef.current.find(
                (item) => item.id === drawingId,
              );
              if (!drawing) return;
              if (
                (e.metaKey || e.ctrlKey) &&
                e.button === 0 &&
                drawingTool === "cursor"
              ) {
                const point = pointAtClient(e.clientX, e.clientY);
                if (!point) return;
                e.stopPropagation();
                const duplicate = {
                  ...drawing,
                  id: createDrawingId(drawingsRef.current),
                };
                const next = [...drawingsRef.current, duplicate];
                drawingsRef.current = next;
                setDrawings(next);
                setSelectedDrawingId(duplicate.id);
                pendingDrawingDragRef.current = next;
                drawingDragRef.current = { drawing: duplicate, start: point };
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  drawingDragRef.current = null;
                  pendingDrawingDragRef.current = null;
                }
                return;
              }
              beginDrawingBodyDrag(e, drawing);
            }}
            onPointerMove={(e) => {

              const pan = panDragRef.current;
              const chart = chartRef.current;
              if (pan && chart) {
                // Only pan while a button is actually held — otherwise a drag
                // whose pointerup got lost would keep moving the chart on
                // plain mouse movement.
                if (!e.buttons) {
                  panDragRef.current = null;
                  return;
                }

                const deltaX = e.clientX - pan.startX;
                const deltaBars = deltaX / pan.barSpacing;
                chart
                  .timeScale()
                  .setVisibleLogicalRange({
                    from: pan.from - deltaBars,
                    to: pan.to - deltaBars,
                  });
                if (
                  pan.mode === "diagonal" &&
                  pan.startY != null &&
                  pan.startPriceMin != null &&
                  pan.startPriceMax != null &&
                  pan.priceShiftPerPixel != null
                ) {
                  const deltaY = e.clientY - pan.startY;
                  pan.didMove = Math.abs(deltaX) > 3 || Math.abs(deltaY) > 3;
                  const priceShift = deltaY * pan.priceShiftPerPixel;
                  pan.currentPriceMin = pan.startPriceMin + priceShift;
                  pan.currentPriceMax = pan.startPriceMax + priceShift;
                  applyPriceScaleRange({
                    min: pan.currentPriceMin,
                    max: pan.currentPriceMax,
                  });
                  requestOverlayRefreshRef.current();
                }
                return;
              }
              const drag = draggingHandleRef.current;
              const point = pointAtClient(
                e.clientX,
                e.clientY,
                !!drag || !!drawingDragRef.current,
              );
              if (!point) return;
              const { time, price } = point;
              if (timeToX(time) == null && !drag && !drawingDragRef.current)
                return;

              if (drag) {
                const drawing = drawingsRef.current.find(
                  (item) => item.id === drag.drawingId,
                );
                const anchorTime =
                  drag.pointIndex === "tp" &&
                  drawing &&
                  (drawing.type === "long_position" ||
                    drawing.type === "short_position")
                    ? drawing.p2.time
                    : time;
                const pending = {
                  ...drag,
                  point: { time: anchorTime, price },
                };
                pendingAnchorDragRef.current = pending;
                if (anchorDragFrameRef.current == null) {
                  anchorDragFrameRef.current = requestAnimationFrame(() => {
                    anchorDragFrameRef.current = null;
                    const latest = pendingAnchorDragRef.current;
                    if (!latest) return;
                    const next = applyAnchorPoint(drawingsRef.current, latest);
                    drawingsRef.current = next;
                    setDrawings(next);
                  });
                }
                return;
              }

              const drawingDrag = drawingDragRef.current;
              if (drawingDrag) {
                const deltaTime = time - drawingDrag.start.time;
                const deltaPrice = price - drawingDrag.start.price;
                const movePoint = (anchor: ChartPoint): ChartPoint => ({
                  time: anchor.time + deltaTime,
                  price: anchor.price + deltaPrice,
                });
                const source = drawingDrag.drawing;
                const moved: ChartDrawing =
                  source.type === "long_position" ||
                  source.type === "short_position"
                    ? {
                        ...source,
                        p1: movePoint(source.p1),
                        p2: movePoint(source.p2),
                        ...(source.tp ? { tp: movePoint(source.tp) } : {}),
                      }
                    : source.p2
                      ? {
                          ...source,
                          p1: movePoint(source.p1),
                          p2: movePoint(source.p2),
                          ...(source.p3 ? { p3: movePoint(source.p3) } : {}),
                        }
                      : { ...source, p1: movePoint(source.p1) };
                pendingDrawingDragRef.current = drawingsRef.current.map((d) =>
                  d.id === moved.id ? moved : d,
                );
                if (drawingDragFrameRef.current == null) {
                  drawingDragFrameRef.current = requestAnimationFrame(() => {
                    drawingDragFrameRef.current = null;
                    const latest = pendingDrawingDragRef.current;
                    if (!latest) return;
                    drawingsRef.current = latest;
                    setDrawings(latest);
                  });
                }
                return;
              }

              if (drawingTool !== "cursor" && activeDrawingStartRef.current) {
                const endpoint = { time, price };
                pendingPreviewRef.current =
                  drawingTool === "horizontal_segment"
                    ? { time: endpoint.time, price: activeDrawingStartRef.current.price }
                    : drawingTool === "trendline" && e.shiftKey
                      ? snapTrendlinePoint(activeDrawingStartRef.current, endpoint)
                      : endpoint;
                if (previewFrameRef.current == null) {
                  previewFrameRef.current = requestAnimationFrame(() => {
                    previewFrameRef.current = null;
                    if (pendingPreviewRef.current)
                      setPreviewPoint(pendingPreviewRef.current);
                  });
                }
              }
            }}
            onPointerUp={finishAnchorDrag}
            onPointerCancel={finishAnchorDrag}
            onPointerDown={(e) => {
              if (drawingTool === "cursor") return;
              if (e.button !== 0 || (e.shiftKey && drawingTool !== "trendline")) {
                const chart = chartRef.current;
                const visible = chart?.timeScale().getVisibleLogicalRange();
                if (!chart || !visible) return;
                e.preventDefault();
                panDragRef.current = {
                  startX: e.clientX,
                  from: visible.from,
                  to: visible.to,
                  barSpacing: chart.timeScale().options().barSpacing,
                };
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  panDragRef.current = null;
                }
                return;
              }
              const rect = svgOverlayRef.current?.getBoundingClientRect();
              if (!rect) return;
              const x = e.clientX - rect.left;
              const y = e.clientY - rect.top;
              const series = seriesRef.current;
              const chart = chartRef.current;
              const container = containerRef.current;
              if (!series || !chart || !container) return;

              const plotWidth =
                container.clientWidth - chart.priceScale("right").width();
              if (
                x < 0 ||
                x >= plotWidth ||
                y < 0 ||
                y >= container.clientHeight
              )
                return;
              const rawPoint = pointAtClient(e.clientX, e.clientY);
              if (!rawPoint) return;
              const point =
                drawingTool === "horizontal_segment" && activeDrawingStartRef.current
                  ? { time: rawPoint.time, price: activeDrawingStartRef.current.price }
                  : drawingTool === "trendline" && e.shiftKey && activeDrawingStartRef.current
                    ? snapTrendlinePoint(activeDrawingStartRef.current, rawPoint)
                    : rawPoint;
              const { time: pointTime, price } = point;

              if (drawingTool === "horizontal") {
                const newDrawing: ChartDrawing = {
                  id: createDrawingId(drawingsRef.current),
                  type: "horizontal",
                  p1: { time: pointTime, price },
                  color: drawingColor,
                  lineStyle: drawingLineStyle,
                  lineWidth: drawingLineWidth,
                };
                saveDrawings([...drawingsRef.current, newDrawing]);
                setSelectedDrawingId(null);
                setDrawingTool("cursor");
                setPreviewPoint(null);
              } else if (drawingTool === "horizontal_ray") {
                const newDrawing: ChartDrawing = {
                  id: createDrawingId(drawingsRef.current),
                  type: "horizontal_ray",
                  p1: { time: pointTime, price },
                  color: drawingColor,
                  lineStyle: drawingLineStyle,
                  lineWidth: drawingLineWidth,
                };
                saveDrawings([...drawingsRef.current, newDrawing]);
                setSelectedDrawingId(null);
                setDrawingTool("cursor");
                setPreviewPoint(null);
              } else if (drawingTool === "note") {
                openNoteEditor(
                  { time: pointTime, price },
                  e.clientX,
                  e.clientY,
                );
              } else if (
                drawingTool === "trendline" ||
                drawingTool === "ray" ||
                drawingTool === "horizontal_segment" ||
                drawingTool === "parallel_channel" ||
                drawingTool === "rectangle" ||
                drawingTool === "measure" ||
                drawingTool === "fib" ||
                drawingTool === "long_position" ||
                drawingTool === "short_position"
              ) {
                if (!activeDrawingStartRef.current) {
                  activeDrawingStartRef.current = { time: pointTime, price };
                  activeDrawingSecondRef.current = null;
                } else if (
                  drawingTool === "parallel_channel" &&
                  !activeDrawingSecondRef.current
                ) {
                  if (pointTime === activeDrawingStartRef.current.time) return;
                  activeDrawingSecondRef.current = { time: pointTime, price };
                  setPreviewPoint({ time: pointTime, price });
                  return;
                } else {
                  if (
                    drawingTool === "horizontal_segment" &&
                    pointTime === activeDrawingStartRef.current.time
                  ) return;
                  if (
                    (drawingTool === "long_position" &&
                      price >= activeDrawingStartRef.current.price) ||
                    (drawingTool === "short_position" &&
                      price <= activeDrawingStartRef.current.price)
                  ) {
                    return;
                  }
                  const isPositionDrawing =
                    drawingTool === "long_position" ||
                    drawingTool === "short_position";
                  const isLongPosition = drawingTool === "long_position";
                  const stopDistance = isLongPosition
                    ? activeDrawingStartRef.current.price - price
                    : price - activeDrawingStartRef.current.price;
                  const initialTp = isPositionDrawing
                    ? {
                        time: pointTime,
                        price:
                          activeDrawingStartRef.current.price +
                          (isLongPosition ? 1 : -1) * stopDistance * 2,
                      }
                    : undefined;
                  let newDrawing: ChartDrawing;
                  if (drawingTool === "parallel_channel") {
                    const p2 = activeDrawingSecondRef.current;
                    const p3 = { time: pointTime, price };
                    const offset = p2
                      ? parallelChannelOffset(activeDrawingStartRef.current, p2, p3)
                      : null;
                    if (!p2 || offset == null || offset === 0) return;
                    newDrawing = {
                      id: createDrawingId(drawingsRef.current),
                      type: "parallel_channel",
                      p1: activeDrawingStartRef.current,
                      p2,
                      p3,
                      color: drawingColor,
                      lineStyle: drawingLineStyle,
                      lineWidth: drawingLineWidth,
                      fillColor: drawingColor,
                      fillOpacity: 0.15,
                    };
                  } else {
                    newDrawing = {
                      id: createDrawingId(drawingsRef.current),
                      type: drawingTool,
                      p1: activeDrawingStartRef.current,
                      p2: { time: pointTime, price },
                      color: drawingColor,
                      lineStyle: drawingLineStyle,
                      lineWidth: drawingLineWidth,
                      ...(drawingTool === "fib"
                        ? {
                            levels: [...fibLevelsRef.current],
                            showLabels: fibShowLabelsRef.current,
                            label: fibLabelRef.current,
                            levelLabels: { ...fibLevelLabelsRef.current },
                          }
                        : {}),
                      ...(initialTp
                        ? { tp: initialTp, riskReward: 2 }
                        : {}),
                    };
                  }
                  saveDrawings([...drawingsRef.current, newDrawing]);
                  setSelectedDrawingId(null);
                  activeDrawingStartRef.current = null;
                  activeDrawingSecondRef.current = null;
                  clearDrawingPreview();
                  setDrawingTool("cursor");
                }
              }
            }}
          >
            <OverlayRenderer
              ref={overlayRendererRef}
              render={renderOverlayItems}
            />
          </svg>

          {noteEditor && (
            <div
              className="chart-note-editor"
              style={{ left: noteEditor.left, top: noteEditor.top }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div className="chart-note-editor-header">
                <strong>
                  {noteEditor.drawingId ? "Edit chart note" : "Add chart note"}
                </strong>
                <button
                  className="chart-note-close"
                  onClick={cancelNoteEditor}
                  aria-label="Close note editor"
                >
                  ×
                </button>
              </div>
              <textarea
                autoFocus
                value={noteEditor.text}
                onChange={(e) =>
                  setNoteEditor({ ...noteEditor, text: e.target.value })
                }
                onKeyDown={(e) => {
                  if (e.key === "Escape") cancelNoteEditor();
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) saveNote();
                }}
                placeholder="Write a note about this price action…"
                maxLength={2000}
              />
              <div className="chart-note-editor-actions">
                <button
                  className="btn btn-secondary btn-tiny"
                  onClick={cancelNoteEditor}
                >
                  Cancel
                </button>
                <button className="btn btn-buy btn-tiny" onClick={saveNote}>
                  Save note
                </button>
              </div>
            </div>
          )}

          <div
            ref={priceLineRef}
            className="current-price-line"
            style={{ display: "none" }}
          />
          <div
            ref={priceLabelRef}
            className="current-price-label"
            style={{ display: "none" }}
          >
            <div ref={priceLabelNameRef} className="current-price-symbol" />
            <div ref={priceLabelPriceRef} className="current-price-value" />
            <div ref={priceLabelTimeRef} className="current-price-countdown" />
          </div>
          {orderLineTargets.flatMap((t) => {
            const kinds: OrderLineKind[] = t.orderKind
              ? ["sl", "tp", "trigger"]
              : ["sl", "tp"];
            return kinds.map((kind) => {
              const key = `${t.id}-${kind}`;
              const initialPrice =
                kind === "trigger"
                  ? t.anchorPrice
                  : ((kind === "sl" ? t.sl : t.tp) ?? t.anchorPrice);
              return (
                <div
                  key={key}
                  ref={(el) => {
                    if (el) orderLineRefs.current.set(key, el);
                    else orderLineRefs.current.delete(key);
                  }}
                  className={`sltp-drag-line sltp-drag-${kind}${
                    t.pending && kind === "trigger" ? " sltp-cancelable" : ""
                  }`}
                  data-position-id={t.position ? t.id : undefined}
                  style={{ display: "none" }}
                >
                  {t.pending && kind === "trigger" && (
                    <button
                      type="button"
                      className="sltp-cancel"
                      title="Cancel pending order"
                      aria-label="Cancel pending order"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onCancelPending(t.id);
                      }}
                    >
                      ×
                    </button>
                  )}
                  <div
                    className="sltp-drag-handle"
                    ref={(el) => {
                      if (el) orderHandleRefs.current.set(key, el);
                      else orderHandleRefs.current.delete(key);
                    }}
                    onPointerDown={(e) =>
                      startOrderLineDrag(e, t.id, kind, initialPrice)
                    }

                  />
                </div>
              );
            });
          })}
          {positionContextMenu && (
            <div
              className="position-context-menu"
              style={{ left: positionContextMenu.x, top: positionContextMenu.y }}
              onPointerDown={(event) => event.stopPropagation()}
              onContextMenu={(event) => event.preventDefault()}
            >
              <strong>Position #{positionContextMenu.id}</strong>
              <button type="button" onClick={() => { onHalfClosePosition(positionContextMenu.id); setPositionContextMenu(null); }}>Half Close</button>
              <button type="button" onClick={() => { onClosePosition(positionContextMenu.id); setPositionContextMenu(null); }}>Full Close</button>
              <button type="button" onClick={() => { onRiskFreePosition(positionContextMenu.id); setPositionContextMenu(null); }}>Risk Free</button>
            </div>
          )}
        </div>
        {controlsHost && createPortal(<div className="chart-header">
          <div className="chart-tf-controls">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                className={`chart-tf-btn ${tf === timeframe ? "chart-tf-btn-active" : ""}`}
                onClick={() => {
                  setTimeframe(tf);
                  timeframeRef.current = tf;
                  updateChartWorkspace({ timeframe: tf });
                  try { localStorage.setItem("fps_chart_timeframe_v1", tf); } catch { /* Keep the chart setting in the workspace file. */ }
                }}
              >
                {tf}
              </button>
            ))}
          </div>
          <div
            className="chart-order-controls"
            onPointerDown={(e) => e.stopPropagation()}
          >
            {draft ? (
              <div className="chart-confirm-controls">
                <span className="chart-confirm-status">
                  {draft.pendingOrderId != null ? "MODIFY · " : ""}
                  {draft.side.toUpperCase()} {draft.kind.toUpperCase()} ·{" "}
                  {draftLot == null
                    ? "Set valid SL"
                    : !draftPriceValid
                      ? "Invalid trigger price"
                      : `${draftLot.toFixed(2)} lot`}
                  {draft && (
                    <>
                      {" "}· Entry {draft.price.toFixed(pricePrecision)} · R:R{" "}
                      {formatRiskReward(
                        draft.side,
                        draft.price,
                        draft.sl,
                        draft.tp,
                      ) ?? "—"}
                    </>
                  )}
                </span>
                <button
                  className="btn btn-secondary btn-tiny"
                  onClick={onCancelDraft}
                >
                  Cancel
                </button>
                <button
                  className="btn btn-buy btn-tiny"
                  disabled={!canConfirmDraft}
                  onClick={onConfirmDraft}
                >
                  {draft.pendingOrderId != null
                    ? "Confirm Changes"
                    : `Confirm ${draft.kind === "market" ? "Trade" : "Order"}`}
                </button>
              </div>
            ) : (
              <>
                {!riskSizingEnabled && (
                  <label
                    className="chart-lot-control"
                    title="Quick-trade volume in lots"
                  >
                    <span>Lot</span>
                    <input
                      type="number"
                      min="0.01"
                      max="50"
                      step="0.01"
                      value={quickLot}
                      onChange={(e) =>
                        onQuickLotChange(
                          Math.max(
                            0.01,
                            Math.min(
                              50,
                              Math.round(
                                (Number(e.target.value) || 0.01) * 100,
                              ) / 100,
                            ),
                          ),
                        )
                      }
                    />
                  </label>
                )}
                <label
                  className="chart-risk-toggle"
                  title="Size the order from account balance risk"
                >
                  <input
                    type="checkbox"
                    checked={riskSizingEnabled}
                    onChange={(e) => onRiskSizingChange(e.target.checked)}
                  />{" "}
                  Risk
                </label>
                {riskSizingEnabled && (
                  <div className="chart-risk-options" role="radiogroup" aria-label="Risk percent per trade">
                    {[2, 1, 0.5, 0.25].map((percent) => (
                      <label key={percent} title={`${percent}% of account balance risk`}>
                        <input
                          type="radio"
                          name="one-click-risk-percent"
                          value={percent}
                          checked={riskPercent === percent}
                          onChange={() => onRiskPercentChange(percent)}
                        />
                        <span>{percent}%</span>
                      </label>
                    ))}
                  </div>
                )}
                <button
                  className="btn btn-sell btn-tiny"
                  onClick={() => {
                    const risk = riskSizingEnabled
                      ? {
                          percent: riskPercent,
                          stopDistance: quickStopDistance,
                        }
                      : null;
                    if (!onMarketOrder("sell", quickLot, risk))
                      setLimitPlacementError("Set a valid stop distance");
                    else setLimitPlacementError("");
                  }}
                >
                  SELL
                </button>
                <button
                  className="btn btn-buy btn-tiny"
                  onClick={() => {
                    const risk = riskSizingEnabled
                      ? {
                          percent: riskPercent,
                          stopDistance: quickStopDistance,
                        }
                      : null;
                    if (!onMarketOrder("buy", quickLot, risk))
                      setLimitPlacementError("Set a valid stop distance");
                    else setLimitPlacementError("");
                  }}
                >
                  BUY
                </button>
                {([
                  { side: "sell", kind: "limit", label: "Sell Limit" },
                  { side: "buy", kind: "limit", label: "Buy Limit" },
                  { side: "sell", kind: "stop", label: "Sell Stop" },
                  { side: "buy", kind: "stop", label: "Buy Stop" },
                ] as const).map(({ side, kind, label }) => (
                  <button
                    key={`${side}-${kind}`}
                    className="btn btn-secondary btn-tiny"
                    onClick={() => {
                      const risk = riskSizingEnabled
                        ? { percent: riskPercent, stopDistance: quickStopDistance }
                        : null;
                      const started = onPendingOrder(side, kind, quickLot, risk);
                      setLimitPlacementError(
                        started ? "" : `Could not create ${label} draft. Check the price and stop distance.`,
                      );
                    }}
                    title={`Create a ${label} preview at a default offset from the current market`}
                  >
                    {label}
                  </button>
                ))}
              </>
            )}
            {limitPlacementError && (
              <span className="chart-limit-error">{limitPlacementError}</span>
            )}
          </div>
          <div className="chart-top-right-controls">
            <div
              className="playback-topbar"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div className="playback-group">
                <button
                  className="btn btn-secondary playback-btn"
                  onClick={() => engine.stepCandles(-playbackStepCandles)}
                  title={`Previous ${playbackStepTf} step (←)`}
                  aria-label="Previous candles"
                >
                  ⏮
                </button>
                <button
                  className={`btn ${playing ? "btn-pause" : "btn-play"} playback-btn`}
                  onClick={onPlayToggle}
                  title="Play / pause (Space)"
                  aria-label={playing ? "Pause replay" : "Play replay"}
                >
                  {playing ? "⏸" : "▶"}
                </button>
                <button
                  className="btn btn-secondary playback-btn"
                  onClick={() => engine.stepCandles(playbackStepCandles)}
                  title={`Next ${playbackStepTf} step (→)`}
                  aria-label="Next candles"
                >
                  ⏭
                </button>
                <select
                  className="speed-select step-select"
                  value={playbackStepTf}
                  onChange={(e) => setPlaybackStepTf(e.target.value)}
                  title="Number of candles moved by Next / Previous"
                  aria-label="Playback step size"
                >
                  {PLAYBACK_STEPS.map((step) => (
                    <option key={step.id} value={step.id}>
                      step {step.label}
                    </option>
                  ))}
                </select>
              </div>
              <select
                className="speed-select playback-speed-select"
                value={speed}
                onChange={(e) => onSpeedChange(Number(e.target.value) as Speed)}
                title="Replay speed"
                aria-label="Replay speed"
              >
                {SPEED_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <button
                className="btn btn-secondary playback-save-btn"
                onClick={saveProgress}
                title="Save this account's backtest position"
                aria-label="Save backtest progress"
              >
                {progressSaved ? "Saved ✓" : "Save"}
              </button>
              <button
                className="btn btn-secondary playback-jump-btn"
                onClick={jumpToCurrent}
                title="Jump to the latest candle"
                aria-label="Jump to latest candle"
              >
                Current ⤓
              </button>
              <button
                className={`btn ${moreCandlesMode ? "btn-buy" : "btn-secondary"} playback-jump-btn playback-density-btn`}
                onClick={onToggleMoreCandlesMode}
                title={moreCandlesMode ? "Return to normal chart spacing and restore the trade terminal" : "Show more candles: use compact spacing and collapse the trade terminal"}
                aria-label={moreCandlesMode ? "Return to normal chart view" : "Show more candles"}
                aria-pressed={moreCandlesMode}
              >
                {moreCandlesMode ? "More candles ✓" : "More candles"}
              </button>
              <button
                className={`btn ${autoSaveEnabled ? "btn-buy" : "btn-secondary"} playback-jump-btn`}
                onClick={onAutoSaveToggle}
                title={autoSaveEnabled ? "Auto-save is on: saves progress every 5 minutes" : "Auto-save is off"}
                aria-label={autoSaveEnabled ? "Disable auto-save" : "Enable auto-save"}
                aria-pressed={autoSaveEnabled}
              >
                Auto 5m {autoSaveEnabled ? "✓" : "Off"}
              </button>
              <button
                className="btn btn-secondary playback-jump-btn"
                onClick={jumpToLondon}
                title="Jump to the nearest London session window"
                aria-label="Jump to nearest London session window"
              >
                London ↗
              </button>
              <button
                className="btn btn-secondary playback-jump-btn"
                onClick={jumpToTokyo}
                title="Jump to the nearest Tokyo session window"
                aria-label="Jump to nearest Tokyo session window"
              >
                Tokyo ↗
              </button>
              <button
                className="btn btn-secondary playback-jump-btn"
                onClick={jumpToNewYork}
                title="Jump to the nearest New York session window"
                aria-label="Jump to nearest New York session window"
              >
                New York ↗
              </button>
            </div>
          <div
            className="chart-appearance-control"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              className="chart-zoom-btn chart-appearance-toggle"
              onClick={() => setAppearanceOpen(true)}
              title="Chart settings"
              aria-label="Chart settings"
            >
              ⚙ Settings
            </button>
            <ChartWorkspaceControl />
          </div>
            <IndicatorMenu
              state={indicatorState}
              gridColor={gridColor}
              onGridColorChange={(color) => {
                setGridColor(color);
                updateChartWorkspace({ gridColor: color });
              }}
              sessionSettings={sessionSettings}
              onSessionSettingsChange={updateSessionSettings}
              onToggle={(id) => {
                const next = { ...indicatorState, [id]: { ...indicatorState[id], enabled: !indicatorState[id].enabled } };
                setIndicatorState(next);
                updateChartWorkspace({ indicators: next });
                try { localStorage.setItem("fps_indicator_state_v1", JSON.stringify(next)); } catch { /* Keep indicator settings in the workspace file. */ }
              }}
              onPeriodChange={(id, period) => {
                const next = { ...indicatorState, [id]: { ...indicatorState[id], period } };
                setIndicatorState(next);
                updateChartWorkspace({ indicators: next });
                try { localStorage.setItem("fps_indicator_state_v1", JSON.stringify(next)); } catch { /* Keep indicator settings in the workspace file. */ }
              }}
              emaSettings={emaSettings}
              onEmaSettingsChange={(next) => {
                setEmaSettings(next);
                updateChartWorkspace({ emaSettings: next });
                try { localStorage.setItem("fps_ema_settings_v1", JSON.stringify(next)); } catch { /* Keep EMA settings in the workspace file. */ }
              }}
            />


          </div>
        </div>, controlsHost)}

        {drawingContextMenu && createPortal(
          <div
            ref={drawingContextMenuRef}
            className="drawing-context-menu"
            role="menu"
            aria-label="Drawing actions"
            style={{ left: drawingContextMenu.x, top: drawingContextMenu.y }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setSelectedDrawingId(drawingContextMenu.drawingId);
                setStyleOpenRequest((request) => request + 1);
                setDrawingContextMenu(null);
              }}
            >
              <span aria-hidden="true">⚙</span> Settings
            </button>
          </div>,
          document.body,
        )}

        {appearanceOpen && createPortal(
          <ChartSettingsDialog
            initialSettings={chartAppearance}
            symbol={symbol}
            onApply={(appearance) => {
              persistChartAppearance(appearance);
            }}
            onClose={() => setAppearanceOpen(false)}
          />,
          document.body,
        )}


      </div>
    </div>
  );
}

export default memo(PriceChart);
