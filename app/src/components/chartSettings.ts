export type ChartAppearance = {
  theme: "light" | "dark" | "custom";
  background: string;
  textColor: string;
  gridColor: string;
  horizontalGrid: boolean;
  verticalGrid: boolean;
  axisColor: string;
  upCandle: string;
  downCandle: string;
  upBorder: string;
  downBorder: string;
  upWick: string;
  downWick: string;
  colorBarsPreviousClose: boolean;
  candleBody: boolean;
  candleBorders: boolean;
  candleWicks: boolean;
  precision: "default" | "0" | "1" | "2" | "3" | "4" | "5" | "6";
  timezone: string;
  showTitle: boolean;
  showMarketStatus: boolean;
  showChartValues: boolean;
  showBarChange: boolean;
  showVolume: boolean;
  showIndicatorTitles: boolean;
  showIndicatorInputs: boolean;
  showIndicatorValues: boolean;
  showIndicatorBackground: boolean;
  noOverlappingLabels: boolean;
  invertScale: boolean;
  countdownToBarClose: boolean;
  symbolLabel: "name-value-line" | "name-value" | "value" | "hidden";
  dayOfWeekLabels: boolean;
  daySeparators: boolean;
  barSpacing: number;
  fixedPriceScale: boolean;
  priceScaleMin: number;
  priceScaleMax: number;
};

export const CHART_APPEARANCE_KEY = "fps_chart_appearance_v2";

export const DEFAULT_CHART_APPEARANCE: ChartAppearance = {
  theme: "light",
  background: "#ffffff",
  textColor: "#1f2937",
  gridColor: "#e5e7eb",
  horizontalGrid: false,
  verticalGrid: false,
  axisColor: "#d1d5db",
  upCandle: "#26a69a",
  downCandle: "#ef5350",
  upBorder: "#26a69a",
  downBorder: "#ef5350",
  upWick: "#26a69a",
  downWick: "#ef5350",
  colorBarsPreviousClose: false,
  candleBody: true,
  candleBorders: true,
  candleWicks: true,
  precision: "default",
  timezone: "UTC",
  showTitle: false,
  showMarketStatus: false,
  showChartValues: false,
  showBarChange: false,
  showVolume: false,
  showIndicatorTitles: true,
  showIndicatorInputs: false,
  showIndicatorValues: false,
  showIndicatorBackground: false,
  noOverlappingLabels: true,
  invertScale: false,
  countdownToBarClose: true,
  symbolLabel: "name-value-line",
  dayOfWeekLabels: true,
  daySeparators: true,
  barSpacing: 4,
  fixedPriceScale: false,
  priceScaleMin: 2000,
  priceScaleMax: 7000,
};

const isColor = (value: unknown): value is string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

export function normalizeChartAppearance(value: unknown): ChartAppearance {
  const saved = value && typeof value === "object"
    ? value as Partial<ChartAppearance>
    : null;
  if (!saved) return DEFAULT_CHART_APPEARANCE;

  const next = { ...DEFAULT_CHART_APPEARANCE, ...saved };
  for (const key of [
    "background",
    "textColor",
    "gridColor",
    "axisColor",
    "upCandle",
    "downCandle",
    "upBorder",
    "downBorder",
    "upWick",
    "downWick",
  ] as const) {
    if (!isColor(saved[key])) next[key] = DEFAULT_CHART_APPEARANCE[key];
  }
  for (const key of [
    "horizontalGrid",
    "verticalGrid",
    "colorBarsPreviousClose",
    "candleBody",
    "candleBorders",
    "candleWicks",
    "showTitle",
    "showMarketStatus",
    "showChartValues",
    "showBarChange",
    "showVolume",
    "showIndicatorTitles",
    "showIndicatorInputs",
    "showIndicatorValues",
    "showIndicatorBackground",
    "noOverlappingLabels",
    "invertScale",
    "countdownToBarClose",
    "dayOfWeekLabels",
    "daySeparators",
    "fixedPriceScale",
  ] as const) {
    if (typeof saved[key] !== "boolean") next[key] = DEFAULT_CHART_APPEARANCE[key];
  }
  if (!["light", "dark", "custom"].includes(next.theme))
    next.theme = DEFAULT_CHART_APPEARANCE.theme;
  if (
    next.precision !== "default" &&
    !["0", "1", "2", "3", "4", "5", "6"].includes(next.precision)
  ) next.precision = DEFAULT_CHART_APPEARANCE.precision;
  if (typeof next.timezone !== "string")
    next.timezone = DEFAULT_CHART_APPEARANCE.timezone;
  if (!Number.isFinite(next.barSpacing))
    next.barSpacing = DEFAULT_CHART_APPEARANCE.barSpacing;
  next.barSpacing = Math.min(12, Math.max(2, next.barSpacing));
  if (!Number.isFinite(next.priceScaleMin))
    next.priceScaleMin = DEFAULT_CHART_APPEARANCE.priceScaleMin;
  if (!Number.isFinite(next.priceScaleMax))
    next.priceScaleMax = DEFAULT_CHART_APPEARANCE.priceScaleMax;
  if (next.priceScaleMin >= next.priceScaleMax) {
    next.priceScaleMin = DEFAULT_CHART_APPEARANCE.priceScaleMin;
    next.priceScaleMax = DEFAULT_CHART_APPEARANCE.priceScaleMax;
  }
  if (
    !["name-value-line", "name-value", "value", "hidden"].includes(next.symbolLabel)
  ) next.symbolLabel = DEFAULT_CHART_APPEARANCE.symbolLabel;
  return next;
}

export function loadChartAppearance(): ChartAppearance {
  try {
    return normalizeChartAppearance(
      JSON.parse(localStorage.getItem(CHART_APPEARANCE_KEY) ?? "null"),
    );
  } catch {
    return DEFAULT_CHART_APPEARANCE;
  }
}
