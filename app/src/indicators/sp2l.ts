import type { Candle } from "../engine/priceEngine";

export type SP2LState = "wait-pullback" | "stop" | "open" | "done";
export type SP2LOutcome = "none" | "cancel" | "tp" | "sl" | "time-stop";
export type SP2LReason = "sl" | "pullback" | "confirm" | "missed" | null;

export type SP2LSetup = {
  id: number;
  dir: 1 | -1;
  state: SP2LState;
  outcome: SP2LOutcome;
  reason: SP2LReason;
  regBar: number;
  stopBar: number;
  leg1Bar: number;
  leg2Bar: number;
  crossBars: number;
  emaDelta: number;
  leg1: boolean;
  leg2: boolean;
  leg2Pend: boolean;
  level0: number;
  sl: number;
  tp: number;
  anchorR: number;
  e1: number;
  e2: number;
  trigger: number;
  entry1: number;
  entry2: number;
  result: number;
  regTime: number;
  endTime: number;
};

export type SP2LStats = {
  valid: number;
  filled: number;
  twoLeg: number;
  wins: number;
  losses: number;
  closed: number;
  rejectedByCap: number;
  cancelledByReason: [number, number, number, number];
  netR: number;
  expectancyR: number;
  maxDrawdownR: number;
  active: number;
  windowStart: number;
  windowEnd: number;
  utcOffsetHours: number;
};

export type SP2LResultSet = { setups: SP2LSetup[]; stats: SP2LStats };

export const SP2L_DEFAULTS = {
  historyDays: 30,
  entry1PullbackPct: 0.1,
  entry2LimitPct: 0.7,
  slSwingBuffer: 0.2,
  tpAnchorMult: 2.5,
  minEmaSpreadUsd: 2.5,
  minBarsSinceCross: 30,
  maxOpenSetups: 2,
  pullbackExpiryBars: 7,
  confirmExpiryBars: 5,
  timeStopBars: 45,
  onlyTueWedThu: false,
  win1AsiaOceania: true,
  win2LondonOpen: true,
  win3PreNy: true,
  win4LateNy: true,
  riskPerLegPct: 0.5,
  minPGapUsd: 0.2,
  level0AtSpikeExtreme: true,
  drawLines: true,
  levelLabelFontSize: 7,
  resultLabelFontSize: 7,
  infoFontSize: 5,
  panelFontSize: 9,
  showCancelledSetups: false,
  atrPeriod: 14,
} as const;

const M1_SECONDS = 60;
const M5_SECONDS = 300;
const MINIMUM_M1_HISTORY = 400;
const MINIMUM_M5_HISTORY = 100;
const REASON_INDEX = { sl: 0, pullback: 1, confirm: 2, missed: 3 } as const;

type EquityTracker = { equity: number; peak: number };

function emptyStats(windowStart: number, windowEnd: number): SP2LStats {
  return {
    valid: 0,
    filled: 0,
    twoLeg: 0,
    wins: 0,
    losses: 0,
    closed: 0,
    rejectedByCap: 0,
    cancelledByReason: [0, 0, 0, 0],
    netR: 0,
    expectancyR: 0,
    maxDrawdownR: 0,
    active: 0,
    windowStart,
    windowEnd,
    utcOffsetHours: 0,
  };
}

function lowerBound(candles: Candle[], time: number): number {
  let low = 0;
  let high = candles.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (candles[mid].time < time) low = mid + 1;
    else high = mid;
  }
  return low;
}

function appendEma(candles: Candle[], values: number[], index: number, period: number) {
  if (index < period - 1) {
    values[index] = 0;
    return;
  }
  if (index === period - 1) {
    let sum = 0;
    for (let i = 0; i < period; i += 1) sum += candles[i].close;
    values[index] = sum / period;
    return;
  }
  const alpha = 2 / (period + 1);
  values[index] = candles[index].close * alpha + values[index - 1] * (1 - alpha);
}

function appendAtr(candles: Candle[], values: number[], index: number, period: number) {
  if (index < period) {
    values[index] = 0;
    return;
  }
  if (index === period) {
    let sum = 0;
    for (let i = 1; i <= period; i += 1) {
      const previousClose = candles[i - 1].close;
      sum += Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - previousClose),
        Math.abs(candles[i].low - previousClose),
      );
    }
    values[index] = sum / period;
    return;
  }
  const previousClose = candles[index - 1].close;
  const tr = Math.max(
    candles[index].high - candles[index].low,
    Math.abs(candles[index].high - previousClose),
    Math.abs(candles[index].low - previousClose),
  );
  values[index] = (values[index - 1] * (period - 1) + tr) / period;
}

function inAllowedWindow(time: number): boolean {
  const date = new Date(time * 1000);
  const day = date.getUTCDay();
  const minute = date.getUTCHours() * 60 + date.getUTCMinutes();
  if (SP2L_DEFAULTS.onlyTueWedThu && (day < 2 || day > 4)) return false;
  if (SP2L_DEFAULTS.win1AsiaOceania && (minute >= 21 * 60 || minute < 60)) return true;
  if (SP2L_DEFAULTS.win2LondonOpen && minute >= 5 * 60 && minute < 8 * 60) return true;
  if (SP2L_DEFAULTS.win3PreNy && minute >= 12 * 60 + 30 && minute < 13 * 60) return true;
  if (SP2L_DEFAULTS.win4LateNy && minute >= 18 * 60 && minute < 20 * 60) return true;
  return false;
}

function isDirectional(candle: Candle, dir: 1 | -1): boolean {
  return dir > 0 ? candle.close > candle.open : candle.close < candle.open;
}

function trendAligned(
  index: number,
  dir: 1 | -1,
  m1: Candle[],
  ema20: number[],
  ema60: number[],
  m5: Candle[],
  ema20M5: number[],
  ema60M5: number[],
): boolean {
  const close = m1[index].close;
  if (dir > 0) {
    if (!(close > ema20[index] && ema20[index] > ema60[index])) return false;
  } else if (!(close < ema20[index] && ema20[index] < ema60[index])) return false;

  const lastClosedM5Time = Math.floor((m1[index].time + M1_SECONDS) / M5_SECONDS) * M5_SECONDS - M5_SECONDS;
  const m5Index = lowerBound(m5, lastClosedM5Time + 1) - 1;
  if (m5Index < 0) return false;
  const closeM5 = m5[m5Index].close;
  if (dir > 0) {
    if (!(closeM5 > ema20M5[m5Index] && ema20M5[m5Index] > ema60M5[m5Index])) return false;
  } else if (!(closeM5 < ema20M5[m5Index] && ema20M5[m5Index] < ema60M5[m5Index])) return false;

  if (Math.abs(ema20[index] - ema60[index]) < SP2L_DEFAULTS.minEmaSpreadUsd) return false;
  const barsSinceCross = SP2L_DEFAULTS.minBarsSinceCross;
  if (index - barsSinceCross < 0) return false;
  const sign = ema20[index] > ema60[index] ? 1 : -1;
  for (let offset = 1; offset <= barsSinceCross; offset += 1) {
    const priorSign = ema20[index - offset] - ema60[index - offset] > 0 ? 1 : -1;
    if (priorSign !== sign) return false;
  }
  return true;
}

function detectSpike(candles: Candle[], index: number, dir: 1 | -1): { lastLeg: number; start: number } | null {
  const lastLeg = index - 1;
  if (lastLeg < 3) return null;
  const corrective = dir > 0
    ? candles[index].close < candles[index].open
    : candles[index].close > candles[index].open;
  if (!corrective || !isDirectional(candles[lastLeg], dir)) return null;

  let count = 1;
  let cursor = lastLeg;
  while (count < 5 && cursor - 1 >= 0 && isDirectional(candles[cursor - 1], dir)) {
    const extendsLeg = dir > 0
      ? candles[cursor].low > candles[cursor - 1].low
      : candles[cursor].high < candles[cursor - 1].high;
    if (!extendsLeg) break;
    count += 1;
    cursor -= 1;
  }
  if (count < 2 || count > 4) return null;
  const start = lastLeg - count + 1;
  if (start - 2 < 0) return null;

  for (let j = start + 1; j <= lastLeg; j += 1) {
    const gap = dir > 0
      ? candles[j].low - candles[j - 2].high
      : candles[j - 2].low - candles[j].high;
    if (gap > 0 && gap >= SP2L_DEFAULTS.minPGapUsd) return { lastLeg, start };
  }
  return null;
}

function cancelSetup(setup: SP2LSetup, reason: Exclude<SP2LReason, null>, index: number, candles: Candle[], stats: SP2LStats) {
  setup.state = "done";
  setup.outcome = "cancel";
  setup.reason = reason;
  setup.endTime = candles[index].time;
  stats.cancelledByReason[REASON_INDEX[reason]] += 1;
}

function closeTrade(
  setup: SP2LSetup,
  outcome: Exclude<SP2LOutcome, "none" | "cancel">,
  index: number,
  exitPrice: number,
  candles: Candle[],
  stats: SP2LStats,
  equity: EquityTracker,
) {
  const dir = setup.dir;
  const risk1 = Math.max(dir > 0 ? setup.entry1 - setup.sl : setup.sl - setup.entry1, 0.01);
  const result1 = (dir > 0 ? exitPrice - setup.entry1 : setup.entry1 - exitPrice) / risk1;
  let result2 = 0;
  if (setup.leg2) {
    const risk2 = Math.max(dir > 0 ? setup.entry2 - setup.sl : setup.sl - setup.entry2, 0.01);
    result2 = (dir > 0 ? exitPrice - setup.entry2 : setup.entry2 - exitPrice) / risk2;
  }
  setup.result = 0.5 * result1 + 0.5 * result2;
  setup.state = "done";
  setup.outcome = outcome;
  setup.endTime = candles[index].time;
  stats.closed += 1;
  stats.netR += setup.result;
  if (setup.result > 0) stats.wins += 1;
  else stats.losses += 1;
  equity.equity += setup.result;
  equity.peak = Math.max(equity.peak, equity.equity);
  stats.maxDrawdownR = Math.max(stats.maxDrawdownR, equity.peak - equity.equity);
}

function stepSetup(
  setup: SP2LSetup,
  index: number,
  candles: Candle[],
  spreads: number[],
  stats: SP2LStats,
  point: number,
  equity: EquityTracker,
) {
  const dir = setup.dir;
  const candle = candles[index];
  const spread = spreads[index] ?? 0;
  const lowExit = dir > 0 ? candle.low : candle.low + spread;
  const highExit = dir > 0 ? candle.high : candle.high + spread;
  const openExit = dir > 0 ? candle.open : candle.open + spread;
  const slHit = dir > 0 ? lowExit <= setup.sl : highExit >= setup.sl;
  const tpHit = dir > 0 ? highExit >= setup.tp : lowExit <= setup.tp;

  if (setup.state === "wait-pullback") {
    if (slHit) { cancelSetup(setup, "sl", index, candles, stats); return; }
    if (tpHit) { cancelSetup(setup, "missed", index, candles, stats); return; }
    const touched = dir > 0 ? candle.low <= setup.e1 : candle.high >= setup.e1;
    if (touched) {
      setup.state = "stop";
      setup.stopBar = index;
      setup.trigger = dir > 0
        ? Math.round((candle.high + point) / point) * point
        : Math.round((candle.low - point) / point) * point;
      return;
    }
    if (index - setup.regBar >= SP2L_DEFAULTS.pullbackExpiryBars) cancelSetup(setup, "pullback", index, candles, stats);
    return;
  }

  if (setup.state === "stop") {
    const filled = dir > 0 ? candle.high + spread >= setup.trigger : candle.low <= setup.trigger;
    const fillPrice = dir > 0 ? Math.max(setup.trigger, candle.open + spread) : Math.min(setup.trigger, candle.open);
    if (filled) {
      setup.state = "open";
      setup.leg1 = true;
      setup.leg1Bar = index;
      setup.entry1 = fillPrice;
      setup.leg2Pend = true;
      stats.filled += 1;
      if (slHit) {
        closeTrade(setup, "sl", index, setup.sl, candles, stats, equity);
        return;
      }
      if (index - setup.leg1Bar >= SP2L_DEFAULTS.timeStopBars) {
        closeTrade(setup, "time-stop", index, dir > 0 ? candle.close : candle.close + spread, candles, stats, equity);
      }
      return;
    }
    if (slHit) { cancelSetup(setup, "sl", index, candles, stats); return; }
    if (tpHit) { cancelSetup(setup, "missed", index, candles, stats); return; }
    const corrective = dir > 0 ? candle.close < candle.open : candle.close > candle.open;
    if (corrective) {
      const nextTrigger = dir > 0
        ? Math.round((candle.high + point) / point) * point
        : Math.round((candle.low - point) / point) * point;
      if ((dir > 0 && nextTrigger < setup.trigger) || (dir < 0 && nextTrigger > setup.trigger)) setup.trigger = nextTrigger;
    }
    if (index - setup.stopBar >= SP2L_DEFAULTS.confirmExpiryBars) cancelSetup(setup, "confirm", index, candles, stats);
    return;
  }

  if (setup.state === "open") {
    let newFill = false;
    if (setup.leg2Pend && !setup.leg2 && index > setup.leg1Bar) {
      const secondFilled = dir > 0 ? candle.low + spread <= setup.e2 : candle.high >= setup.e2;
      if (secondFilled) {
        setup.leg2 = true;
        setup.leg2Bar = index;
        setup.entry2 = dir > 0 ? Math.min(setup.e2, candle.open + spread) : Math.max(setup.e2, candle.open);
        newFill = true;
        stats.twoLeg += 1;
      }
    }
    if (slHit) {
      const exit = newFill ? setup.sl : dir > 0 ? Math.min(setup.sl, openExit) : Math.max(setup.sl, openExit);
      closeTrade(setup, "sl", index, exit, candles, stats, equity);
      return;
    }
    if (tpHit && !newFill) {
      const exit = dir > 0 ? Math.max(setup.tp, openExit) : Math.min(setup.tp, openExit);
      closeTrade(setup, "tp", index, exit, candles, stats, equity);
      return;
    }
    if (index - setup.leg1Bar >= SP2L_DEFAULTS.timeStopBars) {
      closeTrade(setup, "time-stop", index, dir > 0 ? candle.close : candle.close + spread, candles, stats, equity);
    }
  }
}

function crossBarsAt(index: number, ema20: number[], ema60: number[]): number {
  const sign = ema20[index] > ema60[index] ? 1 : -1;
  let bars = 0;
  while (index - bars - 1 >= 0 && bars < 5000) {
    const previousSign = ema20[index - bars - 1] - ema60[index - bars - 1] > 0 ? 1 : -1;
    if (previousSign !== sign) break;
    bars += 1;
  }
  return bars;
}

function createSetup(
  index: number,
  dir: 1 | -1,
  candles: Candle[],
  ema20: number[],
  ema60: number[],
  atrValues: number[],
  stats: SP2LStats,
  id: number,
  precision: number,
): SP2LSetup | null {
  const spike = detectSpike(candles, index, dir);
  if (!spike) return null;
  const lastLeg = spike.lastLeg;
  let level0 = dir > 0
    ? (SP2L_DEFAULTS.level0AtSpikeExtreme ? candles[lastLeg].high : candles[lastLeg].low)
    : (SP2L_DEFAULTS.level0AtSpikeExtreme ? candles[lastLeg].low : candles[lastLeg].high);
  const swing = dir > 0
    ? Math.min(candles[spike.start].low, candles[spike.start - 1].low, candles[spike.start - 2].low)
    : Math.max(candles[spike.start].high, candles[spike.start - 1].high, candles[spike.start - 2].high);
  const sl = dir > 0 ? swing - SP2L_DEFAULTS.slSwingBuffer : swing + SP2L_DEFAULTS.slSwingBuffer;
  const anchorR = Math.abs(level0 - sl);
  if (anchorR < 1 || !(atrValues[index] > 0) || anchorR > 4.5 * atrValues[index]) return null;

  const round = (value: number) => Number(value.toFixed(precision));
  level0 = round(level0);
  const fixedSl = round(sl);
  stats.valid += 1;
  return {
    id,
    dir,
    state: "wait-pullback",
    outcome: "none",
    reason: null,
    regBar: index,
    stopBar: 0,
    leg1Bar: 0,
    leg2Bar: 0,
    crossBars: crossBarsAt(index, ema20, ema60),
    emaDelta: Math.abs(ema20[index] - ema60[index]),
    leg1: false,
    leg2: false,
    leg2Pend: false,
    level0,
    sl: fixedSl,
    tp: round(level0 + dir * SP2L_DEFAULTS.tpAnchorMult * anchorR),
    anchorR,
    e1: round(level0 - dir * SP2L_DEFAULTS.entry1PullbackPct * anchorR),
    e2: round(level0 - dir * SP2L_DEFAULTS.entry2LimitPct * anchorR),
    trigger: 0,
    entry1: 0,
    entry2: 0,
    result: 0,
    regTime: candles[index].time,
    endTime: candles[index].time,
  };
}

export class SP2LCalculator {
  private initialized = false;
  private simulationReady = false;
  private processedM1 = 0;
  private contextSpread = 0;
  private contextPoint = 0;
  private windowStart = 0;
  private windowEnd = 0;
  private m1: Candle[] = [];
  private m5: Candle[] = [];
  private ema20: number[] = [];
  private ema60: number[] = [];
  private atrValues: number[] = [];
  private ema20M5: number[] = [];
  private ema60M5: number[] = [];
  private spreads: number[] = [];
  private setups: SP2LSetup[] = [];
  private active: SP2LSetup[] = [];
  private stats = emptyStats(0, 0);
  private equity: EquityTracker = { equity: 0, peak: 0 };
  private result: SP2LResultSet = { setups: [], stats: this.stats };

  reset() {
    this.initialized = false;
    this.simulationReady = false;
    this.processedM1 = 0;
    this.m1 = [];
    this.m5 = [];
    this.ema20 = [];
    this.ema60 = [];
    this.atrValues = [];
    this.ema20M5 = [];
    this.ema60M5 = [];
    this.spreads = [];
    this.setups = [];
    this.active = [];
    this.stats = emptyStats(0, 0);
    this.equity = { equity: 0, peak: 0 };
    this.result = { setups: [], stats: this.stats };
  }

  update(m1Source: Candle[], m5Source: Candle[], spread = 0, point = 0.01): SP2LResultSet {
    const safeSpread = Math.max(0, spread);
    const safePoint = point > 0 ? point : 0.01;
    const halfSpread = safeSpread / 2;
    const asBid = (candle: Candle): Candle => ({
      ...candle,
      open: candle.open - halfSpread,
      high: candle.high - halfSpread,
      low: candle.low - halfSpread,
      close: candle.close - halfSpread,
    });
    const m1 = m1Source.slice(0, -1).map(asBid);
    const m5 = m5Source.slice(0, -1).map(asBid);
    const end = m1[m1.length - 1]?.time ?? 0;
    const start = end > 0
      ? Math.floor(end / 86400) * 86400 - (SP2L_DEFAULTS.historyDays - 1) * 86400
      : 0;
    const mustReset = !this.initialized ||
      m1.length < this.m1.length ||
      m5.length < this.m5.length ||
      start !== this.windowStart ||
      safeSpread !== this.contextSpread ||
      safePoint !== this.contextPoint ||
      (this.m1.length > 0 && m1[0]?.time !== this.m1[0]?.time) ||
      (this.m5.length > 0 && m5[0]?.time !== this.m5[0]?.time);

    if (mustReset) {
      this.initialize(m1, m5, start, end, safeSpread, safePoint);
      return this.result;
    }
    if (m1.length === this.m1.length && m5.length === this.m5.length) return this.result;

    for (let i = this.m5.length; i < m5.length; i += 1) {
      this.m5.push(m5[i]);
      appendEma(this.m5, this.ema20M5, i, 20);
      appendEma(this.m5, this.ema60M5, i, 60);
    }
    for (let i = this.m1.length; i < m1.length; i += 1) {
      this.m1.push(m1[i]);
      appendEma(this.m1, this.ema20, i, 20);
      appendEma(this.m1, this.ema60, i, 60);
      appendAtr(this.m1, this.atrValues, i, SP2L_DEFAULTS.atrPeriod);
      this.spreads.push(safeSpread);
    }

    if (!this.simulationReady && this.m1.length >= MINIMUM_M1_HISTORY && this.m5.length >= MINIMUM_M5_HISTORY) {
      this.processedM1 = Math.max(lowerBound(this.m1, start), SP2L_DEFAULTS.minBarsSinceCross + 10);
      this.simulationReady = true;
    }
    if (this.simulationReady) {
      for (let index = this.processedM1; index < this.m1.length; index += 1) this.processBar(index);
      this.processedM1 = this.m1.length;
    }
    this.windowEnd = end;
    this.stats.active = this.active.length;
    this.stats.expectancyR = this.stats.closed > 0 ? this.stats.netR / this.stats.closed : 0;
    this.result = this.snapshot();
    return this.result;
  }

  private initialize(m1: Candle[], m5: Candle[], start: number, end: number, spread: number, point: number) {
    this.initialized = true;
    this.simulationReady = false;
    this.processedM1 = 0;
    this.contextSpread = spread;
    this.contextPoint = point;
    this.windowStart = start;
    this.windowEnd = end;
    this.m1 = m1.map((candle) => ({ ...candle }));
    this.m5 = m5.map((candle) => ({ ...candle }));
    this.ema20 = [];
    this.ema60 = [];
    this.atrValues = [];
    this.ema20M5 = [];
    this.ema60M5 = [];
    this.spreads = new Array<number>(this.m1.length).fill(spread);
    this.setups = [];
    this.active = [];
    this.stats = emptyStats(start, end);
    this.equity = { equity: 0, peak: 0 };

    for (let i = 0; i < this.m1.length; i += 1) {
      appendEma(this.m1, this.ema20, i, 20);
      appendEma(this.m1, this.ema60, i, 60);
      appendAtr(this.m1, this.atrValues, i, SP2L_DEFAULTS.atrPeriod);
    }
    for (let i = 0; i < this.m5.length; i += 1) {
      appendEma(this.m5, this.ema20M5, i, 20);
      appendEma(this.m5, this.ema60M5, i, 60);
    }

    if (this.m1.length >= MINIMUM_M1_HISTORY && this.m5.length >= MINIMUM_M5_HISTORY) {
      this.processedM1 = Math.max(lowerBound(this.m1, start), SP2L_DEFAULTS.minBarsSinceCross + 10);
      this.simulationReady = true;
      for (let index = this.processedM1; index < this.m1.length; index += 1) this.processBar(index);
      this.processedM1 = this.m1.length;
    }
    this.stats.active = this.active.length;
    this.stats.expectancyR = this.stats.closed > 0 ? this.stats.netR / this.stats.closed : 0;
    this.result = this.snapshot();
  }

  private processBar(index: number) {
    for (let a = this.active.length - 1; a >= 0; a -= 1) {
      const setup = this.active[a];
      stepSetup(setup, index, this.m1, this.spreads, this.stats, this.contextPoint, this.equity);
      setup.endTime = this.m1[index].time;
      if (setup.state === "done") {
        this.active[a] = this.active[this.active.length - 1];
        this.active.pop();
      }
    }

    if (!inAllowedWindow(this.m1[index].time)) return;
    for (const dir of [1, -1] as const) {
      const spike = detectSpike(this.m1, index, dir);
      if (!spike) continue;
      if (!trendAligned(index, dir, this.m1, this.ema20, this.ema60, this.m5, this.ema20M5, this.ema60M5)) continue;
      if (this.active.length >= SP2L_DEFAULTS.maxOpenSetups) {
        this.stats.rejectedByCap += 1;
        continue;
      }
      const setup = createSetup(
        index,
        dir,
        this.m1,
        this.ema20,
        this.ema60,
        this.atrValues,
        this.stats,
        this.setups.length + 1,
        Math.max(0, Math.round(-Math.log10(this.contextPoint))),
      );
      if (!setup) continue;
      stepSetup(setup, index, this.m1, this.spreads, this.stats, this.contextPoint, this.equity);
      setup.endTime = this.m1[index].time;
      this.setups.push(setup);
      if (setup.state !== "done") this.active.push(setup);
    }
  }

  private snapshot(): SP2LResultSet {
    return {
      setups: this.setups,
      stats: { ...this.stats, cancelledByReason: [...this.stats.cancelledByReason] as [number, number, number, number] },
    };
  }
}

export function calculateSP2L(m1Candles: Candle[], m5Candles: Candle[], spread = 0, point = 0.01): SP2LResultSet {
  return new SP2LCalculator().update(m1Candles, m5Candles, spread, point);
}

export function formatSP2L(value: number, digits = 2): string {
  return Number.isFinite(value) ? value.toFixed(digits) : "0.00";
}
