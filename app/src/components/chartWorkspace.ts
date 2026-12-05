import { useSyncExternalStore } from "react";
import type { AccountProfile, ChartDrawing, DrawingTool, PendingOrder, Position, ClosedTrade } from "../types";
import { DEFAULT_EMA_SETTINGS, defaultIndicatorState, INDICATOR_DEFS, type EmaSettings, type IndicatorState } from "../indicators/types";
import { DEFAULT_SESSION_SETTINGS, type SessionLevelsSettings } from "../indicators/sessionLevels";
import { SYMBOLS } from "../symbols";
import {
  CHART_APPEARANCE_KEY,
  DEFAULT_CHART_APPEARANCE,
  normalizeChartAppearance,
  type ChartAppearance,
} from "./chartSettings";
const DEFAULT_FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

const WORKSPACE_FORMAT = "forex-simulator-chart-workspace";
const WORKSPACE_VERSION = 1;
const ACCOUNT_FORMAT = "forex-simulator-account";
const ACCOUNT_VERSION = 1;
const ACCOUNT_FILE_PREFIX = "forex-account-";
const DRAWINGS_PREFIX = "fps_chart_drawings_v4_";
const FAVORITES_KEY = "fps_chart_favorite_tools_v1";
const FIB_LEVELS_KEY = "fps_fib_levels_v1";
const FIB_SHOW_LABELS_KEY = "fps_fib_show_labels_v1";
const FIB_LABEL_KEY = "fps_fib_label_v1";
const FIB_LEVEL_LABELS_KEY = "fps_fib_level_labels_v1";
const INDICATORS_KEY = "fps_indicator_state_v1";
const EMA_SETTINGS_KEY = "fps_ema_settings_v1";
const SESSION_SETTINGS_KEY = "fps_session_levels_settings_v1";
const GRID_COLOR_KEY = "fps_grid_color_v1";
const TIMEFRAME_KEY = "fps_chart_timeframe_v1";
const DRAWING_COLOR_KEY = "fps_drawing_color_v1";
const DRAWING_LINE_STYLE_KEY = "fps_drawing_line_style_v1";
const DRAWING_LINE_WIDTH_KEY = "fps_drawing_line_width_v1";
const HANDLE_DB_NAME = "forex-simulator-chart-workspace";
const HANDLE_STORE_NAME = "file-handles";
const HANDLE_KEY = "active-workspace";
const ACCOUNT_DIRECTORY_HANDLE_KEY = "account-directory";
const MAX_WORKSPACE_FILE_SIZE = 25 * 1024 * 1024;
const MAX_ACCOUNT_FILE_SIZE = 100 * 1024 * 1024;

const VALID_TOOL_IDS: DrawingTool[] = [
  "cursor", "trendline", "ray", "horizontal", "horizontal_ray", "horizontal_segment", "rectangle",
  "measure", "fib", "long_position", "short_position", "note",
];
const VALID_DRAWING_TYPES = new Set([
  "trendline", "ray", "horizontal", "horizontal_ray", "horizontal_segment", "rectangle",
  "measure", "fib", "long_position", "short_position", "note",
]);

type ChartWorkspaceProfile = {
  appearance: ChartAppearance;
  drawings: Record<string, ChartDrawing[]>;
  favoriteTools: DrawingTool[];
  favoriteToolsPosition: { x: number; y: number };
  sp2lPanelPosition: { x: number; y: number };
  fibLevels: number[];
  fibShowLabels: boolean;
  fibLabel: string;
  fibLevelLabels: Record<string, string>;
  indicators: IndicatorState;
  emaSettings: EmaSettings;
  sessionSettings: SessionLevelsSettings;
  gridColor: string;
  timeframe: "M1" | "M5" | "M15" | "H1" | "H4" | "D1";
  drawingColor: string;
  drawingLineStyle: NonNullable<ChartDrawing["lineStyle"]>;
  drawingLineWidth: number;
};

export type ChartWorkspaceData = ChartWorkspaceProfile & {
  accounts: AccountProfile[];
  activeAccountId: string;
  chartProfiles: Record<string, ChartWorkspaceProfile>;
};

type WorkspaceMode = "local" | "memory" | "file" | "directory";
type WorkspaceStatus = "idle" | "connecting" | "permission-required" | "saving" | "error";

type WorkspaceState = {
  mode: WorkspaceMode;
  status: WorkspaceStatus;
  data: ChartWorkspaceData | null;
  fileName: string | null;
  directoryName: string | null;
  error: string | null;
  loadId: number;
  supportsFileAccess: boolean;
  supportsDirectoryAccess: boolean;
};

type FilePermission = "granted" | "prompt" | "denied";
type WorkspaceFileHandle = {
  name: string;
  getFile: () => Promise<{ size: number; text: () => Promise<string> }>;
  createWritable: () => Promise<{
    write: (data: string) => Promise<void>;
    close: () => Promise<void>;
  }>;
  queryPermission?: (options: { mode: "readwrite" }) => Promise<FilePermission>;
  requestPermission?: (options: { mode: "readwrite" }) => Promise<FilePermission>;
};
type SavePickerWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<WorkspaceFileHandle>;
  showDirectoryPicker?: (options: { mode: "readwrite" }) => Promise<AccountDirectoryHandle>;
};
type AccountDirectoryHandle = {
  kind: "directory";
  name: string;
  entries: () => AsyncIterableIterator<[string, WorkspaceFileHandle | AccountDirectoryHandle]>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<WorkspaceFileHandle>;
  removeEntry: (name: string) => Promise<void>;
  queryPermission?: (options: { mode: "readwrite" }) => Promise<FilePermission>;
  requestPermission?: (options: { mode: "readwrite" }) => Promise<FilePermission>;
};
type AccountFile = {
  format: typeof ACCOUNT_FORMAT;
  version: typeof ACCOUNT_VERSION;
  updatedAt: string;
  active: boolean;
  account: AccountProfile;
  chartProfile: ChartWorkspaceProfile;
};

type WorkspaceFile = {
  format: typeof WORKSPACE_FORMAT;
  version: typeof WORKSPACE_VERSION;
  updatedAt: string;
  data: ChartWorkspaceData;
};

const hasFilePicker = () =>
  typeof window !== "undefined" &&
  typeof (window as SavePickerWindow).showSaveFilePicker === "function";

let state: WorkspaceState = {
  mode: "local",
  status: "idle",
  data: null,
  fileName: null,
  directoryName: null,
  error: null,
  loadId: 0,
  supportsFileAccess: hasFilePicker(),
  supportsDirectoryAccess: typeof window !== "undefined" && typeof (window as SavePickerWindow).showDirectoryPicker === "function",
};
let activeHandle: WorkspaceFileHandle | null = null;
let activeDirectory: AccountDirectoryHandle | null = null;
let initPromise: Promise<void> | null = null;
let writeTimer: ReturnType<typeof window.setTimeout> | null = null;
let writeChain: Promise<void> = Promise.resolve();
let revision = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function updateState(patch: Partial<WorkspaceState>) {
  state = { ...state, ...patch };
  emit();
}

export function subscribeChartWorkspace(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getChartWorkspaceState() {
  return state;
}

export function useChartWorkspace() {
  return useSyncExternalStore(subscribeChartWorkspace, getChartWorkspaceState, getChartWorkspaceState);
}

export function drawingsStorageKey(profileId: string, symbol: string) {
  return `${DRAWINGS_PREFIX}${profileId}_${symbol}`;
}

function safeParse(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function normalizeFavoriteTools(value: unknown): DrawingTool[] {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.filter((id): id is DrawingTool =>
    typeof id === "string" && VALID_TOOL_IDS.includes(id as DrawingTool),
  )));
}

function normalizeFavoriteToolsPosition(value: unknown) {
  if (!isRecord(value)) return { x: 54, y: 56 };
  const x = typeof value.x === "number" && Number.isFinite(value.x) ? value.x : 54;
  const y = typeof value.y === "number" && Number.isFinite(value.y) ? value.y : 56;
  return { x: Math.max(0, Math.min(10000, x)), y: Math.max(0, Math.min(10000, y)) };
}

function normalizeFibLevels(value: unknown): number[] {
  if (
    Array.isArray(value) && value.length > 0 && value.length <= 100 &&
    value.every((level) => typeof level === "number" && Number.isFinite(level))
  ) return Array.from(new Set(value));
  return [...DEFAULT_FIB_LEVELS];
}

function normalizeFibShowLabels(value: unknown): boolean {
  return typeof value === "boolean" ? value : true;
}

function normalizeFibLabel(value: unknown): string {
  return typeof value === "string" ? value.slice(0, 60) : "";
}

function normalizeFibLevelLabels(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const labels: Record<string, string> = {};
  for (const [rawLevel, rawLabel] of Object.entries(value).slice(0, 100)) {
    const level = Number(rawLevel);
    if (!Number.isFinite(level) || typeof rawLabel !== "string") continue;
    const label = rawLabel.trim().slice(0, 60);
    if (label) labels[String(level)] = label;
  }
  return labels;
}

function normalizeDrawingColor(value: unknown): string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : "#b8860b";
}

function normalizeDrawingLineStyle(value: unknown): NonNullable<ChartDrawing["lineStyle"]> {
  return value === "dashed" || value === "dotted" ? value : "solid";
}

function normalizeSP2LPanelPosition(value: unknown): ChartWorkspaceProfile["sp2lPanelPosition"] {
  if (!isRecord(value)) return { x: 10, y: 25 };
  return {
    x: isFiniteNumber(value.x) ? Math.max(0, Math.min(100_000, value.x)) : 10,
    y: isFiniteNumber(value.y) ? Math.max(0, Math.min(100_000, value.y)) : 25,
  };
}

function normalizeDrawingLineWidth(value: unknown): number {
  return isFiniteNumber(value) ? Math.max(1, Math.min(5, Math.round(value))) : 1;
}

function normalizeGridColor(value: unknown): string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : "#94a3b8";
}

function normalizeTimeframe(value: unknown): ChartWorkspaceData["timeframe"] {
  return ["M1", "M5", "M15", "H1", "H4", "D1"].includes(String(value))
    ? value as ChartWorkspaceData["timeframe"]
    : "M1";
}

function normalizeIndicatorState(value: unknown): IndicatorState {
  const defaults = defaultIndicatorState();
  if (!isRecord(value)) return defaults;
  for (const definition of INDICATOR_DEFS) {
    const saved = value[definition.id];
    if (!isRecord(saved)) continue;
    if (typeof saved.enabled === "boolean") defaults[definition.id].enabled = saved.enabled;

    if (isFiniteNumber(saved.period)) {
      defaults[definition.id].period = Math.max(definition.id === "grid" ? 0.01 : 1, Math.min(100_000, saved.period));
    }
  }
  return defaults;
}

function normalizeEmaSettings(value: unknown, legacyIndicators?: unknown): EmaSettings {
  const legacy = isRecord(legacyIndicators) ? legacyIndicators : {};
  const legacyEma = isRecord(legacy.ema) ? legacy.ema : {};
  const legacyEma20 = isRecord(legacy.ema20) ? legacy.ema20 : {};
  const fallback: EmaSettings = {
    ...DEFAULT_EMA_SETTINGS,
    lines: DEFAULT_EMA_SETTINGS.lines.map((line) => ({ ...line })),
    compareFirstId: DEFAULT_EMA_SETTINGS.compareFirstId,
    compareSecondId: DEFAULT_EMA_SETTINGS.compareSecondId,
  };
  if (!isRecord(value) || !Array.isArray(value.lines)) {
    if (isFiniteNumber(legacyEma.period)) fallback.lines[1].period = Math.max(1, Math.min(100_000, Math.floor(legacyEma.period)));
    if (typeof legacyEma.enabled === "boolean") fallback.lines[1].enabled = legacyEma.enabled;
    if (typeof legacyEma20.enabled === "boolean") fallback.lines[0].enabled = legacyEma20.enabled;
    return fallback;
  }
  const used = new Set<string>();
  const lines = value.lines.flatMap((rawLine, index) => {
    if (!isRecord(rawLine)) return [];
    const period = isFiniteNumber(rawLine.period) ? Math.max(1, Math.min(100_000, Math.floor(rawLine.period))) : 20;
    const color = typeof rawLine.color === "string" && /^#[0-9a-fA-F]{6}$/.test(rawLine.color) ? rawLine.color : DEFAULT_EMA_SETTINGS.lines[index % 2].color;
    let id = typeof rawLine.id === "string" ? rawLine.id.slice(0, 64) : `ema-${period}-${index}`;
    if (!id || used.has(id)) id = `ema-${period}-${index}`;
    used.add(id);
    return [{ id, period, color, enabled: typeof rawLine.enabled === "boolean" ? rawLine.enabled : true }];
  });
  const safeLines = lines.length ? lines : fallback.lines;
  const hasId = (candidate: unknown): candidate is string => typeof candidate === "string" && safeLines.some((line) => line.id === candidate);
  const firstId = hasId(value.compareFirstId) ? value.compareFirstId : safeLines[0].id;
  const secondId = hasId(value.compareSecondId) && value.compareSecondId !== firstId
    ? value.compareSecondId
    : (safeLines.find((line) => line.id !== firstId)?.id ?? firstId);
  return {
    lines: safeLines,
    compareFirstId: firstId,
    compareSecondId: secondId,
    distanceUnit: value.distanceUnit === "atr" ? "atr" : "price",
    showBarsSinceCross: typeof value.showBarsSinceCross === "boolean" ? value.showBarsSinceCross : true,
    showElapsedSinceCross: typeof value.showElapsedSinceCross === "boolean" ? value.showElapsedSinceCross : true,
  };
}

function normalizeSessionSettings(value: unknown): SessionLevelsSettings {
  const normalized = { ...DEFAULT_SESSION_SETTINGS };
  if (!isRecord(value)) return normalized;
  for (const [key, defaultValue] of Object.entries(DEFAULT_SESSION_SETTINGS)) {
    const saved = value[key];
    if (typeof defaultValue === "number" && typeof saved === "number" && Number.isFinite(saved)) {
      (normalized as unknown as Record<string, unknown>)[key] = Math.max(0, saved);
    } else if (typeof defaultValue === "boolean" && typeof saved === "boolean") {
      (normalized as unknown as Record<string, unknown>)[key] = saved;
    } else if (typeof defaultValue === "string" && typeof saved === "string" && saved.length <= 80) {
      (normalized as unknown as Record<string, unknown>)[key] = saved;
    }
  }
  return normalized;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPoint(value: unknown): boolean {
  return isRecord(value) &&
    typeof value.time === "number" && Number.isFinite(value.time) &&
    typeof value.price === "number" && Number.isFinite(value.price);
}

function normalizeDrawings(value: unknown): ChartDrawing[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((drawing): drawing is ChartDrawing => {
      if (!isRecord(drawing) || typeof drawing.id !== "string" || !drawing.id ||
        typeof drawing.type !== "string" || !VALID_DRAWING_TYPES.has(drawing.type) ||
        (drawing.label !== undefined && typeof drawing.label !== "string") ||
        !isPoint(drawing.p1)) return false;
      const needsSecondPoint = !["horizontal", "horizontal_ray", "note"].includes(drawing.type);
      return !needsSecondPoint || isPoint(drawing.p2);
    })
    .map((drawing) => drawing.type === "fib" && drawing.levelLabels !== undefined
      ? { ...drawing, levelLabels: normalizeFibLevelLabels(drawing.levelLabels) }
      : drawing);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value);
}

function isPosition(value: unknown): value is Position {
  return isRecord(value) && Number.isInteger(value.id) &&
    typeof value.symbol === "string" && SYMBOLS.some((symbol) => symbol.id === value.symbol) &&
    (value.side === "buy" || value.side === "sell") &&
    isFiniteNumber(value.lot) && isFiniteNumber(value.openPrice) && isFiniteNumber(value.openTime) &&
    isNullableNumber(value.sl) && isNullableNumber(value.tp);
}

function isPendingOrder(value: unknown): value is PendingOrder {
  return isRecord(value) && Number.isInteger(value.id) &&
    typeof value.symbol === "string" && SYMBOLS.some((symbol) => symbol.id === value.symbol) &&
    (value.side === "buy" || value.side === "sell") &&
    (value.kind === "stop" || value.kind === "limit") &&
    isFiniteNumber(value.lot) && isFiniteNumber(value.triggerPrice) &&
    isNullableNumber(value.sl) && isNullableNumber(value.tp) && isFiniteNumber(value.createdTime);
}

function isClosedTrade(value: unknown): value is ClosedTrade {
  return isPosition(value) && isFiniteNumber((value as ClosedTrade).closePrice) &&
    isFiniteNumber((value as ClosedTrade).closeTime) && isFiniteNumber((value as ClosedTrade).pnl) &&
    ["manual", "sl", "tp", "stopout"].includes((value as ClosedTrade).reason);
}

function normalizeAccounts(value: unknown): AccountProfile[] {
  if (!Array.isArray(value)) return [];
  return value.filter((account): account is AccountProfile =>
    isRecord(account) && typeof account.id === "string" && account.id.length > 0 &&
    typeof account.name === "string" && isFiniteNumber(account.balance) &&
    isFiniteNumber(account.initialBalance) && (account.leverage === 500 || account.leverage === 1000) &&
    isFiniteNumber(account.createdAt) && Array.isArray(account.positions) &&
    account.positions.every(isPosition) && Array.isArray(account.pendingOrders) &&
    account.pendingOrders.every(isPendingOrder) && Array.isArray(account.history) &&
    account.history.every(isClosedTrade) &&
    (account.backtestStartTime === undefined || isFiniteNumber(account.backtestStartTime)) &&
    (account.lastSimTime === undefined || isFiniteNumber(account.lastSimTime)),
  );
}

function defaultAccount(): AccountProfile {
  return {
    id: "default",
    name: "Account 1",
    balance: 10000,
    initialBalance: 10000,
    leverage: 500,
    createdAt: Date.now(),
    positions: [],
    pendingOrders: [],
    history: [],
  };
}

function legacyAccountState(storage?: Storage) {
  let accounts: AccountProfile[] = [];
  let activeAccountId: string | null = null;
  try {
    const source = storage ?? window.localStorage;
    accounts = normalizeAccounts(safeParse(source.getItem("fps_accounts_v1")));
    activeAccountId = source.getItem("fps_active_acc_id_v1");
  } catch {
    // Storage may be unavailable; the workspace still gets a fresh account.
  }
  if (accounts.length === 0) accounts = [defaultAccount()];
  if (!activeAccountId || !accounts.some((account) => account.id === activeAccountId)) {
    activeAccountId = accounts[0].id;
  }
  return { accounts, activeAccountId };
}

function normalizeChartProfile(
  value: unknown,
  accountId: string,
  fallbackDrawings: Record<string, ChartDrawing[]> = {},
): ChartWorkspaceProfile {
  const raw = isRecord(value) ? value : {};
  const drawings: Record<string, ChartDrawing[]> = {};
  const sourceDrawings = isRecord(raw.drawings) ? raw.drawings : fallbackDrawings;
  const accountDrawingPrefix = `${DRAWINGS_PREFIX}${accountId}_`;
  for (const [key, drawingList] of Object.entries(sourceDrawings)) {
    if (key.startsWith(accountDrawingPrefix)) drawings[key] = normalizeDrawings(drawingList);
  }
  return {
    appearance: normalizeChartAppearance(raw.appearance),
    drawings,
    favoriteTools: normalizeFavoriteTools(raw.favoriteTools),
    favoriteToolsPosition: normalizeFavoriteToolsPosition(raw.favoriteToolsPosition),
    sp2lPanelPosition: normalizeSP2LPanelPosition(raw.sp2lPanelPosition),
    fibLevels: normalizeFibLevels(raw.fibLevels),
    fibShowLabels: normalizeFibShowLabels(raw.fibShowLabels),
    fibLabel: normalizeFibLabel(raw.fibLabel),
    fibLevelLabels: normalizeFibLevelLabels(raw.fibLevelLabels),
    indicators: normalizeIndicatorState(raw.indicators),
    emaSettings: normalizeEmaSettings(raw.emaSettings, raw.indicators),
    sessionSettings: normalizeSessionSettings(raw.sessionSettings),
    gridColor: normalizeGridColor(raw.gridColor),
    timeframe: normalizeTimeframe(raw.timeframe),
    drawingColor: normalizeDrawingColor(raw.drawingColor),
    drawingLineStyle: normalizeDrawingLineStyle(raw.drawingLineStyle),
    drawingLineWidth: normalizeDrawingLineWidth(raw.drawingLineWidth),
  };
}

function chartProfileFromData(data: Omit<ChartWorkspaceData, "chartProfiles"> | ChartWorkspaceData, accountId: string): ChartWorkspaceProfile {
  return normalizeChartProfile(data, accountId, data.drawings);
}

function addInitialChartProfiles(
  data: Omit<ChartWorkspaceData, "chartProfiles">,
): ChartWorkspaceData {
  return {
    ...data,
    chartProfiles: Object.fromEntries(
      data.accounts.map((account) => [account.id, chartProfileFromData(data, account.id)]),
    ),
  };
}

function applyChartProfile(data: ChartWorkspaceData, accountId: string, profile: ChartWorkspaceProfile): ChartWorkspaceData {
  const prefix = `${DRAWINGS_PREFIX}${accountId}_`;
  const drawings = Object.fromEntries(
    Object.entries(data.drawings).filter(([key]) => !key.startsWith(prefix)),
  );
  return {
    ...data,
    ...profile,
    drawings: { ...drawings, ...profile.drawings },
  };
}

function normalizeWorkspaceData(value: unknown): ChartWorkspaceData {
  const raw = isRecord(value) ? value : {};
  const drawings: Record<string, ChartDrawing[]> = {};
  if (isRecord(raw.drawings)) {
    for (const [key, valueForKey] of Object.entries(raw.drawings)) {
      if (key.startsWith(DRAWINGS_PREFIX)) drawings[key] = normalizeDrawings(valueForKey);
    }
  }
  const storedAccounts = normalizeAccounts(raw.accounts);
  if (
    Object.prototype.hasOwnProperty.call(raw, "accounts") &&
    (!Array.isArray(raw.accounts) || storedAccounts.length !== raw.accounts.length)
  ) {
    throw new Error("The workspace contains invalid account data; the file was not changed.");
  }
  const legacy = storedAccounts.length ? null : legacyAccountState();
  const accounts = storedAccounts.length ? storedAccounts : legacy!.accounts;
  const requestedActiveId = typeof raw.activeAccountId === "string"
    ? raw.activeAccountId
    : legacy?.activeAccountId;
  const activeAccountId = requestedActiveId && accounts.some((account) => account.id === requestedActiveId)
    ? requestedActiveId
    : accounts[0].id;
  const chartProfiles: Record<string, ChartWorkspaceProfile> = {};
  if (isRecord(raw.chartProfiles)) {
    for (const account of accounts) {
      if (Object.prototype.hasOwnProperty.call(raw.chartProfiles, account.id)) {
        chartProfiles[account.id] = normalizeChartProfile(raw.chartProfiles[account.id], account.id, drawings);
      }
    }
  }
  const legacyProfile = normalizeChartProfile({ ...raw, drawings }, activeAccountId, drawings);
  for (const account of accounts) {
    chartProfiles[account.id] ??= normalizeChartProfile(
      account.id === activeAccountId ? legacyProfile : { ...legacyProfile, drawings },
      account.id,
      drawings,
    );
  }
  const allDrawings = { ...drawings };
  for (const profile of Object.values(chartProfiles)) Object.assign(allDrawings, profile.drawings);
  return {
    ...chartProfiles[activeAccountId],
    drawings: allDrawings,
    accounts,
    activeAccountId,
    chartProfiles,
  };
}

function parseWorkspaceText(text: string): ChartWorkspaceData {
  if (text.length > MAX_WORKSPACE_FILE_SIZE) {
    throw new Error("Workspace file is too large (maximum 25 MB).");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("This is not valid JSON.");
  }
  if (!isRecord(parsed) || parsed.format !== WORKSPACE_FORMAT || parsed.version !== WORKSPACE_VERSION) {
    throw new Error("Unsupported chart workspace file or version.");
  }
  if (!isRecord(parsed.data)) throw new Error("The chart workspace is missing its data section.");
  return normalizeWorkspaceData(parsed.data);
}

export function createLocalChartWorkspace(): ChartWorkspaceData {
  const drawings: Record<string, ChartDrawing[]> = {};
  try {
    const storage = window.localStorage;
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (!key?.startsWith(DRAWINGS_PREFIX)) continue;
      const parsed = safeParse(storage.getItem(key));
      drawings[key] = normalizeDrawings(parsed);
    }
    return addInitialChartProfiles({
      appearance: normalizeChartAppearance(safeParse(storage.getItem(CHART_APPEARANCE_KEY))),
      drawings,
      favoriteTools: normalizeFavoriteTools(safeParse(storage.getItem(FAVORITES_KEY))),
      favoriteToolsPosition: { x: 54, y: 56 },
      sp2lPanelPosition: { x: 10, y: 25 },
      fibLevels: normalizeFibLevels(safeParse(storage.getItem(FIB_LEVELS_KEY))),
      fibShowLabels: normalizeFibShowLabels(safeParse(storage.getItem(FIB_SHOW_LABELS_KEY))),
      fibLabel: normalizeFibLabel(safeParse(storage.getItem(FIB_LABEL_KEY))),
      fibLevelLabels: normalizeFibLevelLabels(safeParse(storage.getItem(FIB_LEVEL_LABELS_KEY))),
      indicators: normalizeIndicatorState(safeParse(storage.getItem(INDICATORS_KEY))),
      emaSettings: normalizeEmaSettings(safeParse(storage.getItem(EMA_SETTINGS_KEY)), safeParse(storage.getItem(INDICATORS_KEY))),
      sessionSettings: normalizeSessionSettings(safeParse(storage.getItem(SESSION_SETTINGS_KEY))),
      gridColor: normalizeGridColor(storage.getItem(GRID_COLOR_KEY)),
      timeframe: normalizeTimeframe(storage.getItem(TIMEFRAME_KEY)),
      drawingColor: normalizeDrawingColor(storage.getItem(DRAWING_COLOR_KEY)),
      drawingLineStyle: normalizeDrawingLineStyle(storage.getItem(DRAWING_LINE_STYLE_KEY)),
      drawingLineWidth: normalizeDrawingLineWidth(Number(storage.getItem(DRAWING_LINE_WIDTH_KEY))),
      ...legacyAccountState(storage),
    });
  } catch {
    return addInitialChartProfiles({
      appearance: { ...DEFAULT_CHART_APPEARANCE },
      drawings,
      favoriteTools: [],
      favoriteToolsPosition: { x: 54, y: 56 },
      sp2lPanelPosition: { x: 10, y: 25 },
      fibLevels: [...DEFAULT_FIB_LEVELS],
      fibShowLabels: true,
      fibLabel: "",
      fibLevelLabels: {},
      indicators: defaultIndicatorState(),
      emaSettings: { ...DEFAULT_EMA_SETTINGS, lines: DEFAULT_EMA_SETTINGS.lines.map((line) => ({ ...line })) },
      sessionSettings: { ...DEFAULT_SESSION_SETTINGS },
      gridColor: "#94a3b8",
      timeframe: "M1",
      drawingColor: "#b8860b",
      drawingLineStyle: "solid",
      drawingLineWidth: 1,
      ...legacyAccountState(),
    });
  }
}

function serializeWorkspace(data: ChartWorkspaceData) {
  const file: WorkspaceFile = {
    format: WORKSPACE_FORMAT,
    version: WORKSPACE_VERSION,
    updatedAt: new Date().toISOString(),
    data,
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

function accountFileName(accountId: string) {
  return `${ACCOUNT_FILE_PREFIX}${encodeURIComponent(accountId)}.json`;
}

function parseAccountFile(text: string): AccountFile {
  if (text.length > MAX_ACCOUNT_FILE_SIZE) throw new Error("An account JSON file is too large (maximum 100 MB).");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("An account JSON file is not valid JSON.");
  }
  if (!isRecord(parsed) || parsed.format !== ACCOUNT_FORMAT || parsed.version !== ACCOUNT_VERSION) {
    throw new Error("Unsupported account JSON file or version.");
  }
  const accounts = normalizeAccounts([parsed.account]);
  if (accounts.length !== 1) throw new Error("An account JSON file contains invalid account data.");
  const rawProfile = isRecord(parsed.chartProfile) ? parsed.chartProfile : {};
  const drawings: Record<string, ChartDrawing[]> = {};
  if (isRecord(rawProfile.drawings)) {
    const accountDrawingPrefix = `${DRAWINGS_PREFIX}${accounts[0].id}_`;
    for (const [key, value] of Object.entries(rawProfile.drawings)) {
      if (key.startsWith(accountDrawingPrefix)) drawings[key] = normalizeDrawings(value);
    }
  }
  return {
    format: ACCOUNT_FORMAT,
    version: ACCOUNT_VERSION,
    updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date(0).toISOString(),
    active: parsed.active === true,
    account: accounts[0],
    chartProfile: {
      appearance: normalizeChartAppearance(rawProfile.appearance),
      drawings,
      favoriteTools: normalizeFavoriteTools(rawProfile.favoriteTools),
      favoriteToolsPosition: normalizeFavoriteToolsPosition(rawProfile.favoriteToolsPosition),
      sp2lPanelPosition: normalizeSP2LPanelPosition(rawProfile.sp2lPanelPosition),
      fibLevels: normalizeFibLevels(rawProfile.fibLevels),
      fibShowLabels: normalizeFibShowLabels(rawProfile.fibShowLabels),
      fibLabel: normalizeFibLabel(rawProfile.fibLabel),
      fibLevelLabels: normalizeFibLevelLabels(rawProfile.fibLevelLabels),
      indicators: normalizeIndicatorState(rawProfile.indicators),
      emaSettings: normalizeEmaSettings(rawProfile.emaSettings, rawProfile.indicators),
      sessionSettings: normalizeSessionSettings(rawProfile.sessionSettings),
      gridColor: normalizeGridColor(rawProfile.gridColor),
      timeframe: normalizeTimeframe(rawProfile.timeframe),
      drawingColor: normalizeDrawingColor(rawProfile.drawingColor),
      drawingLineStyle: normalizeDrawingLineStyle(rawProfile.drawingLineStyle),
      drawingLineWidth: normalizeDrawingLineWidth(rawProfile.drawingLineWidth),
    },
  };
}

function serializeAccountFile(account: AccountProfile, data: ChartWorkspaceData): string {
  const chartProfile = data.chartProfiles[account.id] ?? chartProfileFromData(data, account.id);
  const file: AccountFile = {
    format: ACCOUNT_FORMAT,
    version: ACCOUNT_VERSION,
    updatedAt: new Date().toISOString(),
    active: account.id === data.activeAccountId,
    account,
    chartProfile,
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

async function writeAccountDirectory(directory: AccountDirectoryHandle, data: ChartWorkspaceData) {
  const expectedFiles = new Set<string>();
  for (const account of data.accounts) {
    const fileName = accountFileName(account.id);
    expectedFiles.add(fileName);
    const handle = await directory.getFileHandle(fileName, { create: true });
    await writeTextHandle(handle, serializeAccountFile(account, data));
  }
  for await (const [name, entry] of directory.entries()) {
    if (name.startsWith(ACCOUNT_FILE_PREFIX) && name.endsWith(".json") && !expectedFiles.has(name) && "getFile" in entry) {
      await directory.removeEntry(name);
    }
  }
}

async function readAccountDirectory(directory: AccountDirectoryHandle, fallback: ChartWorkspaceData): Promise<ChartWorkspaceData | null> {
  const accountFiles: AccountFile[] = [];
  let legacyWorkspace: ChartWorkspaceData | null = null;
  for await (const [name, entry] of directory.entries()) {
    if (!("getFile" in entry) || !name.toLowerCase().endsWith(".json")) continue;
    const file = await entry.getFile();
    if (file.size > MAX_ACCOUNT_FILE_SIZE) throw new Error(`${name} is too large (maximum 100 MB).`);
    const text = await file.text();
    if (name.startsWith(ACCOUNT_FILE_PREFIX)) {
      accountFiles.push(parseAccountFile(text));
      continue;
    }
    const raw = safeParse(text);
    if (!isRecord(raw)) continue;
    if (raw.format === ACCOUNT_FORMAT) {
      accountFiles.push(parseAccountFile(text));
    } else if (raw.format === WORKSPACE_FORMAT && raw.version === WORKSPACE_VERSION) {
      legacyWorkspace = parseWorkspaceText(text);
    }
  }

  if (!accountFiles.length) return legacyWorkspace;
  const accountsById = new Map<string, AccountProfile>(
    (legacyWorkspace?.accounts ?? []).map((account) => [account.id, account]),
  );
  const drawings: Record<string, ChartDrawing[]> = { ...(legacyWorkspace?.drawings ?? {}) };
  for (const file of accountFiles) {
    accountsById.set(file.account.id, file.account);
    Object.assign(drawings, file.chartProfile.drawings);
  }
  const accounts = [...accountsById.values()];
  const chartProfiles: Record<string, ChartWorkspaceProfile> = {
    ...(legacyWorkspace?.chartProfiles ?? {}),
  };
  for (const file of accountFiles) chartProfiles[file.account.id] = file.chartProfile;
  const storedActiveId = (() => {
    try { return localStorage.getItem("fps_active_acc_id_v1"); } catch { return null; }
  })();
  const activeAccountId = accountFiles.find((file) => file.active)?.account.id ??
    (storedActiveId && accountsById.has(storedActiveId) ? storedActiveId : accounts[0].id);
  const activeProfile = chartProfiles[activeAccountId] ??
    accountFiles.find((file) => file.account.id === activeAccountId)?.chartProfile;
  const base = legacyWorkspace ?? fallback;
  for (const account of accounts) {
    chartProfiles[account.id] ??= chartProfileFromData(base, account.id);
  }
  return {
    ...base,
    ...(activeProfile ?? {}),
    drawings,
    accounts,
    activeAccountId,
    chartProfiles,
  };
}

function openHandleDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser cannot remember the selected file. You can still import and export JSON manually."));
      return;
    }
    const request = indexedDB.open(HANDLE_DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(HANDLE_STORE_NAME)) {
        request.result.createObjectStore(HANDLE_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open browser file-handle storage."));
  });
}

async function storeHandle(handle: WorkspaceFileHandle | null) {
  const db = await openHandleDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(HANDLE_STORE_NAME, "readwrite");
    const store = transaction.objectStore(HANDLE_STORE_NAME);
    if (handle) store.put(handle, HANDLE_KEY);
    else store.delete(HANDLE_KEY);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not save the file connection."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Could not save the file connection."));
  }).finally(() => db.close());
}

async function getStoredHandle(): Promise<WorkspaceFileHandle | null> {
  const db = await openHandleDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(HANDLE_STORE_NAME, "readonly");
    const request = transaction.objectStore(HANDLE_STORE_NAME).get(HANDLE_KEY);
    request.onsuccess = () => resolve((request.result as WorkspaceFileHandle | undefined) ?? null);
    request.onerror = () => reject(request.error ?? new Error("Could not restore the selected file."));
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => db.close();
  });
}

async function storeAccountDirectory(directory: AccountDirectoryHandle | null) {
  const db = await openHandleDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(HANDLE_STORE_NAME, "readwrite");
    const store = transaction.objectStore(HANDLE_STORE_NAME);
    if (directory) store.put(directory, ACCOUNT_DIRECTORY_HANDLE_KEY);
    else store.delete(ACCOUNT_DIRECTORY_HANDLE_KEY);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not save the account-folder connection."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Could not save the account-folder connection."));
  }).finally(() => db.close());
}

async function getStoredAccountDirectory(): Promise<AccountDirectoryHandle | null> {
  const db = await openHandleDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(HANDLE_STORE_NAME, "readonly");
    const request = transaction.objectStore(HANDLE_STORE_NAME).get(ACCOUNT_DIRECTORY_HANDLE_KEY);
    request.onsuccess = () => resolve((request.result as AccountDirectoryHandle | undefined) ?? null);
    request.onerror = () => reject(request.error ?? new Error("Could not restore the account-folder connection."));
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => db.close();
  });
}

async function readHandle(handle: WorkspaceFileHandle) {
  const file = await handle.getFile();
  if (file.size > MAX_WORKSPACE_FILE_SIZE) {
    throw new Error("Workspace file is too large (maximum 25 MB).");
  }
  const text = await file.text();
  if (!text.trim()) return null;
  const data = parseWorkspaceText(text);
  const parsed = JSON.parse(text) as unknown;
  const source = isRecord(parsed) && isRecord(parsed.data) ? parsed.data : null;
  const hasAccountData = !!source && normalizeAccounts(source.accounts).length > 0 &&
    typeof source.activeAccountId === "string";
  return { data, needsAccountMigration: !hasAccountData };
}

async function writeTextHandle(handle: WorkspaceFileHandle, text: string) {
  const writable = await handle.createWritable();
  try {
    await writable.write(text);
    await writable.close();
  } catch (error) {
    try { await writable.close(); } catch { /* Preserve the original write error. */ }
    throw error;
  }
}

async function writeHandle(handle: WorkspaceFileHandle, data: ChartWorkspaceData) {
  await writeTextHandle(handle, serializeWorkspace(data));
}

async function restoreHandle(handle: WorkspaceFileHandle) {
  if (writeTimer != null) await saveChartWorkspaceNow();
  await writeChain;
  const fallbackData = state.data;
  activeDirectory = null;
  void storeAccountDirectory(null).catch(() => undefined);
  activeHandle = handle;
  updateState({
    mode: "file",
    status: "connecting",
    data: null,
    fileName: handle.name,
    error: null,
  });
  try {
    const loaded = await readHandle(handle);
    if (!loaded) {
      const initialData = fallbackData ?? createLocalChartWorkspace();
      updateState({ data: initialData, loadId: state.loadId + 1, status: "saving" });
      revision += 1;
      await writeHandle(handle, initialData);
      await storeHandle(handle).catch(() => undefined);
      updateState({ status: "idle", error: null });
      return;
    }
    const { data, needsAccountMigration } = loaded;
    updateState({
      data,
      loadId: state.loadId + 1,
      status: needsAccountMigration ? "saving" : "idle",
      error: null,
    });
    if (needsAccountMigration) {
      revision += 1;
      await writeHandle(handle, data);
    }
    await storeHandle(handle).catch(() => undefined);
    updateState({ status: "idle", error: null });
  } catch (error) {
    updateState({
      status: "error",
      error: error instanceof Error ? error.message : "Could not read the chart workspace file.",
    });
  }
}

async function restoreAccountDirectory(directory: AccountDirectoryHandle) {
  if (writeTimer != null) await saveChartWorkspaceNow();
  await writeChain;
  const fallbackData = state.data ?? createLocalChartWorkspace();
  activeDirectory = directory;
  activeHandle = null;
  updateState({
    mode: "directory",
    status: "connecting",
    data: null,
    fileName: null,
    directoryName: directory.name,
    error: null,
  });
  try {
    const loaded = await readAccountDirectory(directory, fallbackData);
    const data = loaded ?? fallbackData;
    updateState({ data, loadId: state.loadId + 1, status: "saving" });
    revision += 1;
    const initialWrite = writeChain.then(() => writeAccountDirectory(directory, data));
    writeChain = initialWrite.catch(() => undefined);
    await initialWrite;
    await storeAccountDirectory(directory).catch(() => undefined);
    await storeHandle(null).catch(() => undefined);
    updateState({ status: "idle", error: null });
  } catch (error) {
    updateState({
      mode: "directory",
      status: "error",
      error: error instanceof Error ? error.message : "Could not read the account JSON folder.",
    });
  }
}

export function initializeChartWorkspace() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    updateState({
      supportsFileAccess: hasFilePicker(),
      supportsDirectoryAccess: typeof window !== "undefined" && typeof (window as SavePickerWindow).showDirectoryPicker === "function",
    });
    try {
      const directory = await getStoredAccountDirectory();
      if (directory) {
        activeDirectory = directory;
        const permission = await directory.queryPermission?.({ mode: "readwrite" });
        if (permission === "granted") {
          await restoreAccountDirectory(directory);
        } else {
          updateState({
            mode: "directory",
            data: state.data ?? createLocalChartWorkspace(),
            directoryName: directory.name,
            status: "permission-required",
            error: "Allow access to your account JSON folder to load and save accounts.",
          });
        }
        return;
      }
      const handle = await getStoredHandle();
      if (!handle) return;
      activeHandle = handle;
      const permission = await handle.queryPermission?.({ mode: "readwrite" });
      if (permission === "granted") {
        await restoreHandle(handle);
      } else {
        updateState({
          mode: "file",
          fileName: handle.name,
          status: "permission-required",
          error: "Allow access to your selected workspace file to resume automatic saving.",
        });
      }
    } catch {
      // IndexedDB may be unavailable or have been cleared; manual import/export remains available.
    }
  })();
  return initPromise;
}

export async function chooseAccountDirectory() {
  const picker = (window as SavePickerWindow).showDirectoryPicker;
  if (!picker) {
    updateState({ error: "Folder-based JSON saving is not supported in this browser. Use workspace import/export instead." });
    return;
  }
  updateState({ status: "connecting", error: null });
  try {
    const directory = await picker({ mode: "readwrite" });
    await restoreAccountDirectory(directory);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      updateState({ status: "idle", error: null });
      return;
    }
    updateState({
      status: "error",
      error: error instanceof Error ? error.message : "Could not connect the account JSON folder.",
    });
  }
}

export async function requestAccountDirectoryPermission() {
  const directory = activeDirectory;
  if (!directory) return chooseAccountDirectory();
  try {
    const permission = await directory.requestPermission?.({ mode: "readwrite" }) ??
      await directory.queryPermission?.({ mode: "readwrite" });
    if (permission !== "granted") {
      updateState({ status: "permission-required", error: "Folder access was not granted. Reconnect the account folder." });
      return;
    }
    await restoreAccountDirectory(directory);
  } catch (error) {
    updateState({ status: "error", error: error instanceof Error ? error.message : "Could not access the account JSON folder." });
  }
}

function scheduleWrite() {
  if ((state.mode !== "file" || !activeHandle) && (state.mode !== "directory" || !activeDirectory)) return;
  if (!state.data) return;
  if (writeTimer != null) window.clearTimeout(writeTimer);
  updateState({ status: "saving", error: null });
  writeTimer = window.setTimeout(() => {
    writeTimer = null;
    void saveChartWorkspaceNow();
  }, 350);
}

export function updateChartWorkspace(patch: Partial<ChartWorkspaceData>) {
  if ((state.mode === "file" || state.mode === "directory") && !state.data) return;
  const current = state.data ?? createLocalChartWorkspace();
  let data: ChartWorkspaceData = {
    ...current,
    ...patch,
    drawings: patch.drawings ? { ...current.drawings, ...patch.drawings } : current.drawings,
    chartProfiles: patch.chartProfiles
      ? { ...current.chartProfiles, ...patch.chartProfiles }
      : current.chartProfiles,
  };
  const accountIds = new Set(data.accounts.map((account) => account.id));
  data.chartProfiles = Object.fromEntries(
    Object.entries(data.chartProfiles).filter(([accountId]) => accountIds.has(accountId)),
  );
  const profileFields = [
    "appearance", "drawings", "favoriteTools", "favoriteToolsPosition", "sp2lPanelPosition", "fibLevels",
    "fibShowLabels", "fibLabel", "fibLevelLabels", "indicators", "sessionSettings",
    "gridColor", "timeframe", "drawingColor", "drawingLineStyle", "drawingLineWidth",
  ] as const;
  if (profileFields.some((field) => Object.prototype.hasOwnProperty.call(patch, field))) {
    data.chartProfiles = {
      ...data.chartProfiles,
      [current.activeAccountId]: chartProfileFromData(data, current.activeAccountId),
    };
  }
  const accountChanged = data.activeAccountId !== current.activeAccountId;
  if (accountChanged) {
    const profile = data.chartProfiles[data.activeAccountId] ?? chartProfileFromData(data, data.activeAccountId);
    data.chartProfiles = { ...data.chartProfiles, [data.activeAccountId]: profile };
    data = applyChartProfile(data, data.activeAccountId, profile);
  }
  updateState({ data, ...(accountChanged ? { loadId: state.loadId + 1 } : {}) });
  revision += 1;
  scheduleWrite();
}

export async function chooseChartWorkspaceFile() {
  const picker = (window as SavePickerWindow).showSaveFilePicker;
  if (!picker) {
    updateState({
      error: "Direct file saving is not supported in this browser. Use Import JSON and Export JSON instead.",
    });
    return;
  }
  updateState({ status: "connecting", error: null });
  try {
    const handle = await picker({
      suggestedName: "forex-simulator-chart-workspace.json",
      types: [{ description: "Chart workspace JSON", accept: { "application/json": [".json"] } }],
    });
    await restoreHandle(handle);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      updateState({ status: "idle", error: null });
      return;
    }
    updateState({
      mode: activeHandle ? "file" : state.mode,
      status: "error",
      error: error instanceof Error ? error.message : "Could not connect to the chart workspace file.",
    });
  }
}

export async function requestChartWorkspacePermission() {
  const handle = activeHandle;
  if (!handle) return chooseChartWorkspaceFile();
  try {
    const permission = await handle.requestPermission?.({ mode: "readwrite" }) ??
      await handle.queryPermission?.({ mode: "readwrite" });
    if (permission !== "granted") {
      updateState({ status: "permission-required", error: "File access was not granted. Choose the file again to reconnect." });
      return;
    }
    await restoreHandle(handle);
  } catch (error) {
    updateState({ status: "error", error: error instanceof Error ? error.message : "Could not access the workspace file." });
  }
}

export async function saveChartWorkspaceNow() {
  if (writeTimer != null) {
    window.clearTimeout(writeTimer);
    writeTimer = null;
  }
  const data = state.data;
  const handle = state.mode === "file" ? activeHandle : null;
  const directory = state.mode === "directory" ? activeDirectory : null;
  if (!data || (!handle && !directory)) return;
  const currentRevision = revision;
  updateState({ status: "saving", error: null });
  writeChain = writeChain.then(async () => {
    try {
      if (directory) await writeAccountDirectory(directory, data);
      else if (handle) await writeHandle(handle, data);
      if (currentRevision === revision) updateState({ status: "idle", error: null });
      else scheduleWrite();
    } catch (error) {
      updateState({
        status: "error",
        error: error instanceof Error ? error.message : "Could not save the account JSON files.",
      });
    }
  });
  await writeChain;
}

export function exportChartWorkspaceText() {
  const data = state.data ?? createLocalChartWorkspace();
  return serializeWorkspace(data);
}

export function downloadChartWorkspace() {
  const blob = new Blob([exportChartWorkspaceText()], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "forex-simulator-chart-workspace.json";
  link.click();
  URL.revokeObjectURL(url);
}

export function downloadActiveAccountJson() {
  const data = state.data ?? createLocalChartWorkspace();
  const account = data.accounts.find((item) => item.id === data.activeAccountId) ?? data.accounts[0];
  if (!account) return;
  const blob = new Blob([serializeAccountFile(account, data)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = accountFileName(account.id);
  link.click();
  URL.revokeObjectURL(url);
}

function parseImportText(text: string): ChartWorkspaceData {
  const parsed = safeParse(text);
  if (isRecord(parsed) && parsed.format === ACCOUNT_FORMAT) {
    const accountFile = parseAccountFile(text);
    const current = state.data ?? createLocalChartWorkspace();
    const accounts = new Map(current.accounts.map((account) => [account.id, account]));
    accounts.set(accountFile.account.id, accountFile.account);
    const drawingPrefix = `${DRAWINGS_PREFIX}${accountFile.account.id}_`;
    const drawings = Object.fromEntries(Object.entries(current.drawings).filter(([key]) => !key.startsWith(drawingPrefix)));
    return {
      ...current,
      ...accountFile.chartProfile,
      drawings: { ...drawings, ...accountFile.chartProfile.drawings },
      accounts: [...accounts.values()],
      activeAccountId: accountFile.account.id,
      chartProfiles: {
        ...current.chartProfiles,
        [accountFile.account.id]: accountFile.chartProfile,
      },
    };
  }
  return parseWorkspaceText(text);
}

export async function importChartWorkspaceText(text: string) {
  await initializeChartWorkspace();
  const data = parseImportText(text);
  if (writeTimer != null) {
    window.clearTimeout(writeTimer);
    writeTimer = null;
  }
  revision += 1;
  if (activeDirectory) {
    updateState({
      mode: "directory",
      status: "saving",
      data,
      fileName: null,
      error: null,
      loadId: state.loadId + 1,
    });
    scheduleWrite();
    return;
  }
  activeHandle = null;
  await storeHandle(null).catch(() => undefined);
  updateState({
    mode: "memory",
    status: "idle",
    data,
    fileName: null,
    directoryName: null,
    error: null,
    loadId: state.loadId + 1,
  });
}
