import { useEffect, useState, type ReactNode } from "react";
import "./ChartSettingsDialog.css";
import {
  DEFAULT_CHART_APPEARANCE,
  type ChartAppearance,
} from "./chartSettings";

type Props = {
  initialSettings: ChartAppearance;
  symbol: string;
  onApply: (settings: ChartAppearance) => void;
  onClose: () => void;
};

type TabId = "symbol" | "status" | "scales" | "canvas" | "alerts" | "events";

const TABS: { id: TabId; label: string; icon: string }[] = [
  { id: "symbol", label: "Symbol", icon: "◉" },
  { id: "status", label: "Status line", icon: "☷" },
  { id: "scales", label: "Scales and lines", icon: "⌁" },
  { id: "canvas", label: "Canvas", icon: "▧" },
  { id: "alerts", label: "Alerts", icon: "◷" },
  { id: "events", label: "Events", icon: "▦" },
];

const DARK_PALETTE = {
  background: "#111827",
  textColor: "#d1d5db",
  gridColor: "#273244",
  axisColor: "#374151",
};
const LIGHT_PALETTE = {
  background: "#ffffff",
  textColor: "#1f2937",
  gridColor: "#e5e7eb",
  axisColor: "#d1d5db",
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="chart-settings-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function CheckRow({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className={`chart-settings-check${disabled ? " is-disabled" : ""}`}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

function ColorPair({
  label,
  checked,
  up,
  down,
  onEnabledChange,
  onUpChange,
  onDownChange,
}: {
  label: string;
  checked: boolean;
  up: string;
  down: string;
  onEnabledChange: (checked: boolean) => void;
  onUpChange: (value: string) => void;
  onDownChange: (value: string) => void;
}) {
  return (
    <div className="chart-settings-color-row">
      <CheckRow label={label} checked={checked} onChange={onEnabledChange} />
      <div className="chart-settings-color-pair">
        <label title={`${label} bullish color`}>
          <span className="sr-only">Bullish {label.toLowerCase()} color</span>
          <input type="color" value={up} onChange={(event) => onUpChange(event.target.value)} />
        </label>
        <label title={`${label} bearish color`}>
          <span className="sr-only">Bearish {label.toLowerCase()} color</span>
          <input type="color" value={down} onChange={(event) => onDownChange(event.target.value)} />
        </label>
      </div>
    </div>
  );
}

function SelectRow({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="chart-settings-select-row">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </label>
  );
}

function ColorRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="chart-settings-select-row">
      <span>{label}</span>
      <input type="color" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

export default function ChartSettingsDialog({
  initialSettings,
  symbol,
  onApply,
  onClose,
}: Props) {
  const [settings, setSettings] = useState(initialSettings);
  const [activeTab, setActiveTab] = useState<TabId>("symbol");

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const update = <K extends keyof ChartAppearance>(key: K, value: ChartAppearance[K]) => {
    setSettings((current) => ({ ...current, [key]: value }));
  };
  const updateColor = <K extends keyof ChartAppearance>(key: K, value: ChartAppearance[K]) => {
    setSettings((current) => ({ ...current, theme: "custom", [key]: value }));
  };
  const priceRangeValid = Number.isFinite(settings.priceScaleMin)
    && Number.isFinite(settings.priceScaleMax)
    && settings.priceScaleMin < settings.priceScaleMax;
  const setTheme = (theme: "light" | "dark" | "custom") => {
    if (theme === "custom") {
      update("theme", theme);
      return;
    }
    setSettings((current) => ({
      ...current,
      theme,
      ...(theme === "dark" ? DARK_PALETTE : LIGHT_PALETTE),
    }));
  };

  const renderTab = () => {
    switch (activeTab) {
      case "symbol":
        return (
          <>
            <Section title="THEME">
              <SelectRow
                label="Color theme"
                value={settings.theme}
                options={[
                  { value: "light", label: "Light" },
                  { value: "dark", label: "Dark" },
                  { value: "custom", label: "Custom" },
                ]}
                onChange={(value) => setTheme(value as ChartAppearance["theme"])}
              />
              <ColorRow label="Chart background" value={settings.background} onChange={(value) => updateColor("background", value)} />
            </Section>
            <Section title="CANDLES">
              <CheckRow
                label="Color bars based on previous close"
                checked={settings.colorBarsPreviousClose}
                onChange={(value) => update("colorBarsPreviousClose", value)}
              />
              <ColorPair
                label="Body"
                checked={settings.candleBody}
                up={settings.upCandle}
                down={settings.downCandle}
                onEnabledChange={(value) => update("candleBody", value)}
                onUpChange={(value) => updateColor("upCandle", value)}
                onDownChange={(value) => updateColor("downCandle", value)}
              />
              <ColorPair
                label="Borders"
                checked={settings.candleBorders}
                up={settings.upBorder}
                down={settings.downBorder}
                onEnabledChange={(value) => update("candleBorders", value)}
                onUpChange={(value) => updateColor("upBorder", value)}
                onDownChange={(value) => updateColor("downBorder", value)}
              />
              <ColorPair
                label="Wick"
                checked={settings.candleWicks}
                up={settings.upWick}
                down={settings.downWick}
                onEnabledChange={(value) => update("candleWicks", value)}
                onUpChange={(value) => updateColor("upWick", value)}
                onDownChange={(value) => updateColor("downWick", value)}
              />
            </Section>
            <Section title="DATA MODIFICATION">
              <SelectRow
                label="Precision"
                value={settings.precision}
                options={[
                  { value: "default", label: "Default" },
                  ...[0, 1, 2, 3, 4, 5, 6].map((value) => ({ value: String(value), label: `${value} decimals` })),
                ]}
                onChange={(value) => update("precision", value as ChartAppearance["precision"])}
              />
              <SelectRow
                label="Timezone"
                value={settings.timezone}
                options={[
                  { value: "UTC", label: "UTC" },
                  { value: "Asia/Tehran", label: "(UTC+3:30) Tehran" },
                  { value: "America/New_York", label: "New York" },
                  { value: "Europe/London", label: "London" },
                  { value: "Asia/Tokyo", label: "Tokyo" },
                  { value: "local", label: "Local time" },
                ]}
                onChange={(value) => update("timezone", value)}
              />
            </Section>
          </>
        );
      case "status":
        return (
          <>
            <Section title="INSTRUMENT">
              <CheckRow label="Title" checked={settings.showTitle} onChange={(value) => update("showTitle", value)} />
              <CheckRow label="Open market status" checked={settings.showMarketStatus} onChange={(value) => update("showMarketStatus", value)} />
              <CheckRow label="Chart values (OHLC)" checked={settings.showChartValues} onChange={(value) => update("showChartValues", value)} />
              <CheckRow label="Bar change values" checked={settings.showBarChange} onChange={(value) => update("showBarChange", value)} />
              <CheckRow label="Volume" checked={settings.showVolume} onChange={(value) => update("showVolume", value)} disabled />
              <p className="chart-settings-help">Volume is unavailable for this price-only data feed.</p>
            </Section>
            <Section title="INDICATORS">
              <CheckRow label="Titles" checked={settings.showIndicatorTitles} onChange={(value) => update("showIndicatorTitles", value)} />
              <CheckRow label="Inputs" checked={settings.showIndicatorInputs} onChange={(value) => update("showIndicatorInputs", value)} />
              <CheckRow label="Values" checked={settings.showIndicatorValues} onChange={(value) => update("showIndicatorValues", value)} />
              <CheckRow label="Background" checked={settings.showIndicatorBackground} onChange={(value) => update("showIndicatorBackground", value)} />
            </Section>
          </>
        );
      case "scales":
        return (
          <>
            <Section title="PRICE SCALE AND LINES">
              <CheckRow label="No overlapping labels" checked={settings.noOverlappingLabels} onChange={(value) => update("noOverlappingLabels", value)} />
              <CheckRow label="Invert scale" checked={settings.invertScale} onChange={(value) => update("invertScale", value)} />
              <CheckRow label="Countdown to bar close" checked={settings.countdownToBarClose} onChange={(value) => update("countdownToBarClose", value)} />
              <CheckRow label="Fixed scale" checked={settings.fixedPriceScale} onChange={(value) => update("fixedPriceScale", value)} />
              <div className={`chart-settings-price-range${settings.fixedPriceScale ? " is-enabled" : ""}`}>
                <label className="chart-settings-price-field">
                  <span>Minimum</span>
                  <input
                    type="number"
                    step="0.01"
                    value={Number.isFinite(settings.priceScaleMin) ? settings.priceScaleMin : ""}
                    disabled={!settings.fixedPriceScale}
                    onChange={(event) => update("priceScaleMin", Number(event.target.value))}
                    aria-label="Minimum price scale value"
                  />
                </label>
                <label className="chart-settings-price-field">
                  <span>Maximum</span>
                  <input
                    type="number"
                    step="0.01"
                    value={Number.isFinite(settings.priceScaleMax) ? settings.priceScaleMax : ""}
                    disabled={!settings.fixedPriceScale}
                    onChange={(event) => update("priceScaleMax", Number(event.target.value))}
                    aria-label="Maximum price scale value"
                  />
                </label>
              </div>
              {settings.fixedPriceScale && !priceRangeValid && (
                <p className="chart-settings-range-error">Maximum must be greater than minimum.</p>
              )}
              <p className="chart-settings-help chart-settings-range-help">
                In fixed mode, drag the chart to move the price window without changing its scale. Candles outside the range may be hidden.
              </p>
              <SelectRow
                label="Symbol"
                value={settings.symbolLabel}
                options={[
                  { value: "name-value-line", label: "Name, value, line" },
                  { value: "name-value", label: "Name and value" },
                  { value: "value", label: "Value" },
                  { value: "hidden", label: "Hidden" },
                ]}
                onChange={(value) => update("symbolLabel", value as ChartAppearance["symbolLabel"])}
              />
              <div className="chart-settings-inline-colors">
                <span>Symbol label color</span>
                <div className="chart-settings-color-pair">
                  <input aria-label="Bullish symbol label color" type="color" value={settings.upCandle} onChange={(event) => updateColor("upCandle", event.target.value)} />
                  <input aria-label="Bearish symbol label color" type="color" value={settings.downCandle} onChange={(event) => updateColor("downCandle", event.target.value)} />
                </div>
              </div>
              <SelectRow
                label="Indicators and financials"
                value={settings.showIndicatorValues ? "value" : "hidden"}
                options={[{ value: "value", label: "Value" }, { value: "hidden", label: "Hidden" }]}
                onChange={(value) => update("showIndicatorValues", value === "value")}
              />
              <SelectRow
                label="High and low"
                value="hidden"
                options={[{ value: "hidden", label: "Hidden" }]}
                onChange={() => undefined}
              />
            </Section>
            <Section title="TIME SCALE">
              <CheckRow label="Day of week on labels" checked={settings.dayOfWeekLabels} onChange={(value) => update("dayOfWeekLabels", value)} />
              <CheckRow label="Day separators" checked={settings.daySeparators} onChange={(value) => update("daySeparators", value)} />
              <label className="chart-settings-range">
                <span className="chart-settings-range-heading">
                  <span>Candle spacing</span>
                  <output>{settings.barSpacing.toFixed(1)} px</output>
                </span>
                <input
                  type="range"
                  min="2"
                  max="12"
                  step="0.5"
                  value={settings.barSpacing}
                  onChange={(event) => update("barSpacing", Number(event.target.value))}
                  aria-label="Candle spacing"
                />
              </label>
              <p className="chart-settings-help chart-settings-range-help">
                Lower spacing displays more candles across the chart.
              </p>
            </Section>
          </>
        );
      case "canvas":
        return (
          <>
            <Section title="CANVAS COLORS">
              <ColorRow label="Text / price labels" value={settings.textColor} onChange={(value) => updateColor("textColor", value)} />
              <ColorRow label="Axis borders" value={settings.axisColor} onChange={(value) => updateColor("axisColor", value)} />
            </Section>
            <Section title="GRID">
              <ColorRow label="Grid color" value={settings.gridColor} onChange={(value) => updateColor("gridColor", value)} />
              <CheckRow label="Horizontal grid" checked={settings.horizontalGrid} onChange={(value) => update("horizontalGrid", value)} />
              <CheckRow label="Vertical grid" checked={settings.verticalGrid} onChange={(value) => update("verticalGrid", value)} />
            </Section>
          </>
        );
      case "alerts":
        return (
          <div className="chart-settings-empty">
            <span aria-hidden="true">◷</span>
            <strong>Chart alerts are not available yet</strong>
            <p>Price alerts can be added here when alert support is available in the simulator.</p>
          </div>
        );
      case "events":
        return (
          <div className="chart-settings-empty">
            <span aria-hidden="true">▦</span>
            <strong>Economic events are not shown on the chart</strong>
            <p>Event markers and their visibility settings will appear here when supported.</p>
          </div>
        );
    }
  };

  return (
    <div
      className="chart-settings-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="chart-settings-dialog" role="dialog" aria-modal="true" aria-label="Chart Settings">
        <header className="chart-settings-header">
          <h2>Chart Settings</h2>
          <span className="chart-settings-symbol">{symbol}</span>
          <button type="button" className="chart-settings-close" onClick={onClose} aria-label="Close chart settings">×</button>
        </header>
        <div className="chart-settings-body">
          <nav className="chart-settings-nav" aria-label="Chart settings sections">
            {TABS.map((tab) => (
              <button
                type="button"
                key={tab.id}
                className={activeTab === tab.id ? "active" : ""}
                onClick={() => setActiveTab(tab.id)}
                aria-current={activeTab === tab.id ? "page" : undefined}
              >
                <span aria-hidden="true">{tab.icon}</span>{tab.label}
              </button>
            ))}
          </nav>
          <div className="chart-settings-content" key={activeTab}>
            {renderTab()}
          </div>
        </div>
        <footer className="chart-settings-footer">
          <label className="chart-settings-template">
            <span>Template</span>
            <select
              value=""
              onChange={(event) => {
                if (event.target.value === "default") setSettings(DEFAULT_CHART_APPEARANCE);
                if (event.target.value === "dark") setTheme("dark");
                if (event.target.value === "light") setTheme("light");
                event.target.value = "";
              }}
              aria-label="Settings template"
            >
              <option value="" disabled>Choose…</option>
              <option value="default">Default</option>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </label>
          <div className="chart-settings-actions">
            <button type="button" className="chart-settings-cancel" onClick={onClose}>Cancel</button>
            <button type="button" className="chart-settings-ok" disabled={settings.fixedPriceScale && !priceRangeValid} onClick={() => { onApply(settings); onClose(); }}>OK</button>
          </div>
        </footer>
      </section>
    </div>
  );
}
