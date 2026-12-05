import type { SymbolId } from "./symbols";

export type Bar = {
  time: number; // ms epoch, bar open time
  open: number;
  high: number;
  low: number;
  close: number;
  ticks: number;
};

export type MonthIndexEntry = {
  month: string;
  from: number;
  to: number;
  bars: number;
};

export type DataIndex = {
  symbols: Record<string, { months: MonthIndexEntry[] }>;
};

export type Side = "buy" | "sell";

export type EntryEmaMetrics = {
  firstEmaPeriod: number;
  secondEmaPeriod: number;
  timeframe: "M1" | "M5" | "M15" | "H1" | "H4" | "D1";
  lastCrossBars: number | null;
  distancePrice: number;
  distanceAtr: number | null;
};

export type Position = {
  id: number;
  symbol: SymbolId;
  side: Side;
  lot: number;
  openPrice: number;
  openTime: number;
  sl: number | null;
  tp: number | null;
  /** Risk distance at entry; retained when SL is moved to break-even. */
  initialRiskDistance?: number;
  /** EMA comparison snapshot captured at the moment this position was opened. */
  entryEmaMetrics?: EntryEmaMetrics;
};

export type ClosedTrade = Position & {
  /** Original position id for partial-close history rows. */
  positionId?: number;
  closePrice: number;
  closeTime: number;
  pnl: number;
  reason: "manual" | "sl" | "tp" | "stopout";
};

export type AccountProfile = {
  id: string;
  name: string;
  balance: number;
  initialBalance: number;
  leverage: 500 | 1000;
  createdAt: number;
  backtestStartTime?: number;
  lastSimTime?: number;
  positions: Position[];
  pendingOrders: PendingOrder[];
  history: ClosedTrade[];
};

export type DrawingTool =
  | "cursor"
  | "trendline"
  | "ray"
  | "horizontal"
  | "horizontal_ray"
  | "horizontal_segment"
  | "parallel_channel"
  | "rectangle"
  | "measure"
  | "fib"
  | "long_position"
  | "short_position"
  | "note";

export type DrawingType =
  | "trendline"
  | "ray"
  | "horizontal"
  | "horizontal_ray"
  | "horizontal_segment"
  | "parallel_channel"
  | "rectangle"
  | "measure"
  | "fib"
  | "long_position"
  | "short_position"
  | "note";

export type DrawingPoint = {
  time: number; // unix seconds; independent of chart pixels and display timeframe
  price: number; // absolute instrument price
};

type ChartDrawingBase = {
  id: string;
  p1: DrawingPoint;
  p3?: DrawingPoint;
  color: string;
  lineWidth?: number;
  lineStyle?: "solid" | "dashed" | "dotted";
  /** Fibonacci target ratios measured from entry (p1) away from the stop (p2). */
  levels?: number[];
  /** Custom text to show beside individual Fibonacci ratios, keyed by ratio. */
  levelLabels?: Record<string, string>;
  text?: string;
  label?: string;
  visible?: boolean;
  fillColor?: string;
  fillOpacity?: number;
  showLabels?: boolean;
  extendLeft?: boolean;
  extendRight?: boolean;
};

export type DrawingSettingsUpdate = {
  color?: string;
  lineWidth?: number;
  lineStyle?: "solid" | "dashed" | "dotted";
  levels?: number[];
  levelLabels?: Record<string, string>;
  text?: string;
  label?: string;
  p1?: DrawingPoint;
  p2?: DrawingPoint;
  p3?: DrawingPoint;
  tp?: DrawingPoint;
  riskReward?: number;
  visible?: boolean;
  fillColor?: string;
  fillOpacity?: number;
  showLabels?: boolean;
  extendLeft?: boolean;
  extendRight?: boolean;
};

export type ChartDrawing =
  | (ChartDrawingBase & {
      type: "horizontal" | "horizontal_ray" | "note";
      p2?: never;
    })
  | (ChartDrawingBase & {
      type: "parallel_channel";
      p2: DrawingPoint;
      p3: DrawingPoint;
    })
  | (ChartDrawingBase & {
      type: "trendline" | "ray" | "horizontal_segment" | "rectangle" | "measure" | "fib";
      p2: DrawingPoint;
    })
  | (ChartDrawingBase & {
      type: "long_position" | "short_position";
      p2: DrawingPoint;
      tp?: DrawingPoint;
      riskReward?: number;
    });

export type OrderKind = "stop" | "limit";

export type PendingOrder = {
  id: number;
  symbol: SymbolId;
  side: Side;
  kind: OrderKind;
  lot: number;
  triggerPrice: number;
  sl: number | null;
  tp: number | null;
  createdTime: number;
};

// sentinel id for an order that's being placed but not yet confirmed — lives
// only as local UI state (see App.tsx's `draft`), never in useTradingAccount
export const DRAFT_ORDER_ID = -1;

export type DraftOrderKind = "market" | OrderKind;

export type DraftOrder = {
  side: Side;
  kind: DraftOrderKind;
  lot: number;
  price: number;
  sl: number | null;
  tp: number | null;
  /** Set when this draft is editing an existing pending order. */
  pendingOrderId?: number;
} | null;

export type Speed = 1 | 2 | 5 | 10 | 15 | 20 | 30 | 60 | 300 | 900 | 3600;

export type EngineSnapshot = {
  simTime: number;
  bid: number;
  ask: number;
  playing: boolean;
  speed: Speed;
  ready: boolean;
};
