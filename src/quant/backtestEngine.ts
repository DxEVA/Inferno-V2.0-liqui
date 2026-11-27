import { volumeProfileResultToSnapshot } from './chartAnnotations';
import {
  buildCraneConfluenceInputs,
  evaluateCraneStrike,
  type InfernoCandle,
  type OrderBlockZone,
} from './infernoCore';
import { detectOrderBlocks } from './orderBlocks';
import type { Candle, TradeDirection } from './types';
import { computeVolumeProfile } from './volumeProfile';

export type BacktestStrategyId = 'TURTLE_SYS_2' | 'CRANE_STRIKE';

export interface RMultipleBreakdown {
  grossR: number | null;
  netR: number | null;
  feeDragR: number | null;
  riskPerUnit: number | null;
  riskUsd: number | null;
}

export interface BacktestOptions {
  initialEquityUsd?: number;
  riskPctPerUnit?: number;
  takerFeeBps?: number;
  slippageBps?: number;
  pyramiding?: boolean;
  maxUnits?: number;
}

export interface BacktestTrade {
  id: string;
  strategy: BacktestStrategyId;
  side: TradeDirection;
  entryIndex: number;
  exitIndex: number;
  entryTime: number;
  exitTime: number;
  rawEntryPrice: number;
  rawExitPrice: number;
  fillEntryPrice: number;
  fillExitPrice: number;
  initialStopLoss: number;
  finalStopLoss: number;
  qty: number;
  unitsCount: number;
  riskUsd: number;
  grossPnlUsd: number;
  netPnlUsd: number;
  feeUsd: number;
  slippageUsd: number;
  grossR: number;
  netR: number;
  feeDragR: number;
  exitReason: 'CHANNEL_20' | 'STOP_LOSS' | 'TP1_POC' | 'END_OF_SERIES';
}

export interface BacktestEquityPoint {
  tradeIndex: number;
  barIndex: number;
  time: number;
  cumGrossR: number;
  cumNetR: number;
}

export interface BacktestMetrics {
  tradesCount: number;
  winRatePct: number;
  grossR: number;
  netR: number;
  feeDragR: number;
  feeDragUsd: number;
  maxDrawdownR: number;
  outlierSharePct: number;
  equityCurve: BacktestEquityPoint[];
}

export interface BacktestRunResult {
  strategy: BacktestStrategyId;
  symbol: string;
  interval: string;
  barsEvaluated: number;
  options: Required<BacktestOptions>;
  trades: BacktestTrade[];
  metrics: BacktestMetrics;
  ranAt: number;
}

export interface RebalancePlan {
  spotPrice: number;
  targetValueUsd: number;
  stepPct: number;
  stepDecimal: number;
  currentTargetQty: number;
  trimPrice: number;
  trimQty: number;
  trimFractionPct: number;
  trimProceedsUsd: number;
  addPrice: number;
  addQty: number;
  addFractionPct: number;
  addOutlayUsd: number;
  waveProfitUsd: number;
  waveProfitPct: number;
  recommendedCushion85Usd: number;
  cushionStepsFor85Drop: number;
  cushionMultipleOfTarget: number;
  customCushionSurvivesDropPct: number;
  customCushionSteps: number;
}

/**
 * Wilder-smoothed True Range N_t = (19 * N_{t-1} + TR_t) / 20 (generalized for period).
 * Strictly causal: index i only reads candles[0..i].
 */
export function computeWilderNSeries(candles: readonly Candle[], period: number = 20): number[] {
  const n = candles.length;
  const out = new Array<number>(n).fill(NaN);
  if (n === 0 || period < 1) return out;

  const trs = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    if (i === 0) {
      trs[i] = Math.max(0, c.high - c.low);
    } else {
      const prevClose = candles[i - 1].close;
      trs[i] = Math.max(
        c.high - c.low,
        Math.abs(c.high - prevClose),
        Math.abs(c.low - prevClose)
      );
    }
  }

  if (n < period) return out;

  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += trs[i];
  }
  let prevN = sum / period;
  out[period - 1] = prevN;

  for (let i = period; i < n; i++) {
    prevN = ((period - 1) * prevN + trs[i]) / period;
    out[i] = prevN;
  }

  return out;
}

export function computeLatestWilderN(
  candles: readonly Candle[],
  period: number = 20
): number | null {
  if (candles.length < period) return null;
  const series = computeWilderNSeries(candles, period);
  const last = series[series.length - 1];
  return Number.isFinite(last) && last > 0 ? last : null;
}

/**
 * Standardized R-Multiple calculator:
 *   RR_gain = (exitPrice - entryPrice) / (entryPrice - initialSL) [sign-aware for LONG/SHORT]
 * A clean stop-out equals exactly -1.00R.
 * netR subtracts fee + explicit slippage drag divided by initial risk dollars.
 */
export function computeRMultiple(params: {
  side: TradeDirection;
  entryPrice: number;
  exitPrice: number;
  initialStopLoss: number | null;
  qty: number;
  feeUsd?: number;
  slippageUsd?: number;
}): RMultipleBreakdown {
  const { side, entryPrice, exitPrice, initialStopLoss, qty } = params;
  const feeUsd = Number.isFinite(params.feeUsd) ? Math.max(0, params.feeUsd!) : 0;
  const slippageUsd = Number.isFinite(params.slippageUsd)
    ? Math.max(0, params.slippageUsd!)
    : 0;

  if (
    initialStopLoss === null ||
    !Number.isFinite(initialStopLoss) ||
    !Number.isFinite(entryPrice) ||
    !Number.isFinite(exitPrice) ||
    !Number.isFinite(qty) ||
    qty <= 0
  ) {
    return {
      grossR: null,
      netR: null,
      feeDragR: null,
      riskPerUnit: null,
      riskUsd: null,
    };
  }

  const riskPerUnit = Math.abs(entryPrice - initialStopLoss);
  if (riskPerUnit <= 1e-12) {
    return {
      grossR: null,
      netR: null,
      feeDragR: null,
      riskPerUnit: null,
      riskUsd: null,
    };
  }

  const sign = side === 'LONG' ? 1 : -1;
  const riskUsd = riskPerUnit * qty;
  const grossR = ((exitPrice - entryPrice) * sign) / riskPerUnit;
  const feeDragR = (feeUsd + slippageUsd) / riskUsd;
  const netR = grossR - feeDragR;

  return {
    grossR: Number(grossR.toFixed(4)),
    netR: Number(netR.toFixed(4)),
    feeDragR: Number(feeDragR.toFixed(4)),
    riskPerUnit: Number(riskPerUnit.toFixed(6)),
    riskUsd: Number(riskUsd.toFixed(4)),
  };
}

/**
 * Computes institutional R-multiple performance & fee-cliff metrics over chronological trades.
 */
export function computeBacktestMetrics(trades: readonly BacktestTrade[]): BacktestMetrics {
  let wins = 0;
  let cumGrossR = 0;
  let cumNetR = 0;
  let feeDragUsd = 0;
  let peakNetR = 0;
  let maxDrawdownR = 0;
  let totalPositiveNetR = 0;
  let maxSingleWinNetR = 0;

  const equityCurve: BacktestEquityPoint[] = [];

  for (let idx = 0; idx < trades.length; idx++) {
    const t = trades[idx];
    cumGrossR += t.grossR;
    cumNetR += t.netR;
    feeDragUsd += t.feeUsd + t.slippageUsd;

    if (t.netR > 0) {
      wins += 1;
      totalPositiveNetR += t.netR;
      if (t.netR > maxSingleWinNetR) {
        maxSingleWinNetR = t.netR;
      }
    }

    if (cumNetR > peakNetR) {
      peakNetR = cumNetR;
    }
    const dd = peakNetR - cumNetR;
    if (dd > maxDrawdownR) {
      maxDrawdownR = dd;
    }

    equityCurve.push({
      tradeIndex: idx + 1,
      barIndex: t.exitIndex,
      time: t.exitTime,
      cumGrossR: Number(cumGrossR.toFixed(3)),
      cumNetR: Number(cumNetR.toFixed(3)),
    });
  }

  const tradesCount = trades.length;
  const winRatePct = tradesCount > 0 ? (wins / tradesCount) * 100 : 0;
  const feeDragR = cumGrossR - cumNetR;
  const outlierSharePct =
    totalPositiveNetR > 1e-9 ? (maxSingleWinNetR / totalPositiveNetR) * 100 : 0;

  return {
    tradesCount,
    winRatePct: Number(winRatePct.toFixed(1)),
    grossR: Number(cumGrossR.toFixed(2)),
    netR: Number(cumNetR.toFixed(2)),
    feeDragR: Number(feeDragR.toFixed(2)),
    feeDragUsd: Number(feeDragUsd.toFixed(2)),
    maxDrawdownR: Number(maxDrawdownR.toFixed(2)),
    outlierSharePct: Number(outlierSharePct.toFixed(1)),
    equityCurve,
  };
}

interface ActiveTurtleUnit {
  entryIndex: number;
  entryTime: number;
  rawEntryPrice: number;
  fillEntryPrice: number;
  qty: number;
  initialStopLoss: number;
  riskUsd: number;
  entryFeeUsd: number;
  entrySlippageUsd: number;
}

interface ActiveTurtlePosition {
  side: TradeDirection;
  entryN: number;
  activeStopLoss: number;
  units: ActiveTurtleUnit[];
}

function applyEntrySlippage(price: number, side: TradeDirection, slippageBps: number): number {
  const slip = slippageBps / 10_000;
  return side === 'LONG' ? price * (1 + slip) : Math.max(1e-8, price * (1 - slip));
}

function applyExitSlippage(price: number, side: TradeDirection, slippageBps: number): number {
  const slip = slippageBps / 10_000;
  return side === 'LONG' ? Math.max(1e-8, price * (1 - slip)) : price * (1 + slip);
}

/**
 * Zero-Lookahead Turtle System 2 Backtester:
 * - Strict bar-by-bar loop i = 60 .. candles.length - 2.
 * - Indicators (Wilder 20-bar N_t, 55-bar breakout, 20-bar channel exit) evaluated ONLY on closed bars [0..i].
 * - All market entries, pyramid adds, and channel exits execute strictly at candles[i + 1].open.
 * - Stop-loss triggers are evaluated causally on subsequent bars (strictly after entry bar open).
 */
export function runTurtleSystem2Backtest(
  candles: readonly Candle[],
  options: BacktestOptions = {},
  meta: { symbol?: string; interval?: string } = {}
): BacktestRunResult {
  const resolved: Required<BacktestOptions> = {
    initialEquityUsd:
      Number.isFinite(options.initialEquityUsd) && options.initialEquityUsd! > 0
        ? options.initialEquityUsd!
        : 100_000,
    riskPctPerUnit:
      Number.isFinite(options.riskPctPerUnit) && options.riskPctPerUnit! > 0
        ? Math.min(10, Math.max(0.1, options.riskPctPerUnit!))
        : 1.0,
    takerFeeBps:
      Number.isFinite(options.takerFeeBps) && options.takerFeeBps! >= 0
        ? options.takerFeeBps!
        : 5,
    slippageBps:
      Number.isFinite(options.slippageBps) && options.slippageBps! >= 0
        ? options.slippageBps!
        : 2,
    pyramiding: Boolean(options.pyramiding),
    maxUnits:
      Number.isFinite(options.maxUnits) && options.maxUnits! >= 1
        ? Math.min(4, Math.floor(options.maxUnits!))
        : 4,
  };

  const wilderN = computeWilderNSeries(candles, 20);
  const trades: BacktestTrade[] = [];
  let equity = resolved.initialEquityUsd;
  let position: ActiveTurtlePosition | null = null;
  let tradeSeq = 0;

  const feeRate = resolved.takerFeeBps / 10_000;

  const closePosition = (
    pos: ActiveTurtlePosition,
    exitIndex: number,
    rawExitPrice: number,
    exitReason: BacktestTrade['exitReason']
  ) => {
    const sign = pos.side === 'LONG' ? 1 : -1;
    const fillExitPrice = applyExitSlippage(rawExitPrice, pos.side, resolved.slippageBps);

    let totalQty = 0;
    let totalRiskUsd = 0;
    let totalGrossPnlUsd = 0;
    let totalNetPnlUsd = 0;
    let totalFeeUsd = 0;
    let totalSlippageUsd = 0;
    let weightedRawEntry = 0;
    let weightedFillEntry = 0;

    for (const u of pos.units) {
      const exitFeeUsd = u.qty * fillExitPrice * feeRate;
      const exitSlipUsd = Math.abs(fillExitPrice - rawExitPrice) * u.qty;
      const grossPnl = (rawExitPrice - u.rawEntryPrice) * u.qty * sign;
      const fillPnl = (fillExitPrice - u.fillEntryPrice) * u.qty * sign;
      const unitFees = u.entryFeeUsd + exitFeeUsd;
      const unitNetPnl = fillPnl - unitFees;

      totalQty += u.qty;
      totalRiskUsd += u.riskUsd;
      totalGrossPnlUsd += grossPnl;
      totalNetPnlUsd += unitNetPnl;
      totalFeeUsd += unitFees;
      totalSlippageUsd += u.entrySlippageUsd + exitSlipUsd;
      weightedRawEntry += u.rawEntryPrice * u.qty;
      weightedFillEntry += u.fillEntryPrice * u.qty;
    }

    const firstUnit = pos.units[0];
    const avgRawEntry = totalQty > 0 ? weightedRawEntry / totalQty : firstUnit.rawEntryPrice;
    const avgFillEntry = totalQty > 0 ? weightedFillEntry / totalQty : firstUnit.fillEntryPrice;
    const grossR = totalRiskUsd > 1e-9 ? totalGrossPnlUsd / totalRiskUsd : 0;
    const netR = totalRiskUsd > 1e-9 ? totalNetPnlUsd / totalRiskUsd : 0;
    const feeDragR = grossR - netR;

    equity = Math.max(100, equity + totalNetPnlUsd);
    tradeSeq += 1;

    trades.push({
      id: `T2-${tradeSeq}`,
      strategy: 'TURTLE_SYS_2',
      side: pos.side,
      entryIndex: firstUnit.entryIndex,
      exitIndex,
      entryTime: firstUnit.entryTime,
      exitTime: candles[exitIndex].openTime,
      rawEntryPrice: Number(avgRawEntry.toFixed(6)),
      rawExitPrice: Number(rawExitPrice.toFixed(6)),
      fillEntryPrice: Number(avgFillEntry.toFixed(6)),
      fillExitPrice: Number(fillExitPrice.toFixed(6)),
      initialStopLoss: Number(firstUnit.initialStopLoss.toFixed(6)),
      finalStopLoss: Number(pos.activeStopLoss.toFixed(6)),
      qty: Number(totalQty.toFixed(6)),
      unitsCount: pos.units.length,
      riskUsd: Number(totalRiskUsd.toFixed(4)),
      grossPnlUsd: Number(totalGrossPnlUsd.toFixed(4)),
      netPnlUsd: Number(totalNetPnlUsd.toFixed(4)),
      feeUsd: Number(totalFeeUsd.toFixed(4)),
      slippageUsd: Number(totalSlippageUsd.toFixed(4)),
      grossR: Number(grossR.toFixed(4)),
      netR: Number(netR.toFixed(4)),
      feeDragR: Number(feeDragR.toFixed(4)),
      exitReason,
    });
  };

  const buildUnit = (
    side: TradeDirection,
    entryIndex: number,
    rawEntryPrice: number,
    nVal: number
  ): ActiveTurtleUnit | null => {
    const stopDist = 2 * nVal;
    if (!Number.isFinite(stopDist) || stopDist <= 1e-12 || rawEntryPrice <= 0) return null;

    // 1-Unit sizing: (equity * riskPct) / (2N / entryPrice) => notional; qty = notional / entryPrice
    const riskDecimal = resolved.riskPctPerUnit / 100;
    const rawNotional = (equity * riskDecimal) / (stopDist / rawEntryPrice);
    const cappedNotional = Math.min(rawNotional, equity * 5);
    const qty = cappedNotional / rawEntryPrice;
    if (!Number.isFinite(qty) || qty <= 0) return null;

    const fillEntryPrice = applyEntrySlippage(rawEntryPrice, side, resolved.slippageBps);
    const initialStopLoss =
      side === 'LONG' ? rawEntryPrice - stopDist : rawEntryPrice + stopDist;
    const entryFeeUsd = qty * fillEntryPrice * feeRate;
    const entrySlippageUsd = Math.abs(fillEntryPrice - rawEntryPrice) * qty;

    return {
      entryIndex,
      entryTime: candles[entryIndex].openTime,
      rawEntryPrice,
      fillEntryPrice,
      qty,
      initialStopLoss,
      riskUsd: stopDist * qty,
      entryFeeUsd,
      entrySlippageUsd,
    };
  };

  const startBar = 60;
  const endBar = candles.length - 2;

  for (let i = startBar; i <= endBar; i++) {
    const bar = candles[i];
    const nextBar = candles[i + 1];
    const nVal = wilderN[i];
    if (!Number.isFinite(nVal) || nVal <= 1e-12) continue;

    // 1. Evaluate signals strictly on closed bar i (using only candles[0..i])
    let exitSignal = false;
    let pyramidSignal = false;
    let entrySignal: TradeDirection | null = null;

    if (position) {
      // 20-bar channel exit computed strictly from prior 20 closed bars [i-20 .. i-1]
      let low20 = Infinity;
      let high20 = -Infinity;
      for (let j = i - 20; j < i; j++) {
        if (candles[j].low < low20) low20 = candles[j].low;
        if (candles[j].high > high20) high20 = candles[j].high;
      }
      if (position.side === 'LONG' && bar.close < low20) {
        exitSignal = true;
      } else if (position.side === 'SHORT' && bar.close > high20) {
        exitSignal = true;
      }

      if (!exitSignal && resolved.pyramiding && position.units.length < resolved.maxUnits) {
        const lastUnit = position.units[position.units.length - 1];
        const moveThreshold = 0.5 * position.entryN;
        if (
          (position.side === 'LONG' && bar.close >= lastUnit.rawEntryPrice + moveThreshold) ||
          (position.side === 'SHORT' && bar.close <= lastUnit.rawEntryPrice - moveThreshold)
        ) {
          pyramidSignal = true;
        }
      }
    } else {
      // 55-bar breakout computed strictly from prior 55 closed bars [i-55 .. i-1]
      let high55 = -Infinity;
      let low55 = Infinity;
      for (let j = i - 55; j < i; j++) {
        if (candles[j].high > high55) high55 = candles[j].high;
        if (candles[j].low < low55) low55 = candles[j].low;
      }
      if (bar.close > high55) {
        entrySignal = 'LONG';
      } else if (bar.close < low55) {
        entrySignal = 'SHORT';
      }
    }

    // 2. Execute bar i's decided actions strictly at nextBar.open (candles[i + 1].open)
    if (position && exitSignal) {
      closePosition(position, i + 1, nextBar.open, 'CHANNEL_20');
      position = null;
      continue;
    }

    if (position && pyramidSignal) {
      const addUnit = buildUnit(position.side, i + 1, nextBar.open, position.entryN);
      if (addUnit) {
        position.units.push(addUnit);
        // Ratchet ALL open units' stop-loss favorably by +0.5N (staying 2N from newest fill, never widening)
        const desiredStop =
          position.side === 'LONG'
            ? nextBar.open - 2 * position.entryN
            : nextBar.open + 2 * position.entryN;
        const ratchetStepStop =
          position.side === 'LONG'
            ? position.activeStopLoss + 0.5 * position.entryN
            : position.activeStopLoss - 0.5 * position.entryN;
        const candidateStop =
          position.side === 'LONG'
            ? Math.max(desiredStop, ratchetStepStop)
            : Math.min(desiredStop, ratchetStepStop);
        position.activeStopLoss =
          position.side === 'LONG'
            ? Math.max(position.activeStopLoss, candidateStop)
            : Math.min(position.activeStopLoss, candidateStop);
      }
    }

    if (!position && entrySignal) {
      const firstUnit = buildUnit(entrySignal, i + 1, nextBar.open, nVal);
      if (firstUnit) {
        position = {
          side: entrySignal,
          entryN: nVal,
          activeStopLoss: firstUnit.initialStopLoss,
          units: [firstUnit],
        };
      }
    }

    // 3. Causal intrabar stop-loss check on nextBar (only after any nextBar.open fill/ratchet)
    if (position) {
      if (position.side === 'LONG' && nextBar.low <= position.activeStopLoss) {
        const stopFill = Math.min(nextBar.open, position.activeStopLoss);
        closePosition(position, i + 1, stopFill, 'STOP_LOSS');
        position = null;
      } else if (position.side === 'SHORT' && nextBar.high >= position.activeStopLoss) {
        const stopFill = Math.max(nextBar.open, position.activeStopLoss);
        closePosition(position, i + 1, stopFill, 'STOP_LOSS');
        position = null;
      }
    }
  }

  return {
    strategy: 'TURTLE_SYS_2',
    symbol: meta.symbol ?? 'ACTIVE',
    interval: meta.interval ?? '15m',
    barsEvaluated: Math.max(0, endBar - startBar + 1),
    options: resolved,
    trades,
    metrics: computeBacktestMetrics(trades),
    ranAt: Date.now(),
  };
}

function toInfernoCandle(c: Candle): InfernoCandle {
  return {
    time: c.openTime,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
    takerBuyVolume: c.takerBuyVolume,
  };
}

function aggregateClosedHtf(ltfSlice: readonly InfernoCandle[], groupSize: number = 4): InfernoCandle[] {
  const out: InfernoCandle[] = [];
  for (let i = 0; i < ltfSlice.length; i += groupSize) {
    const chunk = ltfSlice.slice(i, i + groupSize);
    if (chunk.length === 0) continue;
    let high = -Infinity;
    let low = Infinity;
    let volume = 0;
    let takerBuy = 0;
    let hasTaker = false;
    for (const c of chunk) {
      if (c.high > high) high = c.high;
      if (c.low < low) low = c.low;
      volume += c.volume;
      if (typeof c.takerBuyVolume === 'number') {
        takerBuy += c.takerBuyVolume;
        hasTaker = true;
      }
    }
    out.push({
      time: chunk[0].time,
      open: chunk[0].open,
      high,
      low,
      close: chunk[chunk.length - 1].close,
      volume,
      takerBuyVolume: hasTaker ? takerBuy : undefined,
    });
  }
  return out;
}

interface PendingCraneLimit {
  side: TradeDirection;
  ce50: number;
  stopLoss: number;
  tp1Poc: number;
  armedAtIndex: number;
  expiresAtIndex: number;
}

interface ActiveCranePosition {
  side: TradeDirection;
  entryIndex: number;
  entryTime: number;
  rawEntryPrice: number;
  fillEntryPrice: number;
  stopLoss: number;
  tp1Poc: number;
  qty: number;
  riskUsd: number;
  entryFeeUsd: number;
  entrySlippageUsd: number;
}

/**
 * Zero-Lookahead Crane Strike Historical Replay:
 * - Replays exact evaluateCraneStrike() from infernoCore.ts strictly on closed bars candles[0..i].
 * - Arms STRIKE limit order at ce50 when evaluateCraneStrike() emits STRIKE with valid g5Geometry.
 * - Executes limit fill strictly on subsequent bars when bar range reaches ce50.
 * - Exits conservatively on stopLoss (priority if same bar hits both) or tp1Poc.
 */
export function runCraneStrikeBacktest(
  candles: readonly Candle[],
  options: BacktestOptions = {},
  meta: { symbol?: string; interval?: string } = {}
): BacktestRunResult {
  const resolved: Required<BacktestOptions> = {
    initialEquityUsd:
      Number.isFinite(options.initialEquityUsd) && options.initialEquityUsd! > 0
        ? options.initialEquityUsd!
        : 100_000,
    riskPctPerUnit:
      Number.isFinite(options.riskPctPerUnit) && options.riskPctPerUnit! > 0
        ? Math.min(10, Math.max(0.1, options.riskPctPerUnit!))
        : 1.0,
    takerFeeBps:
      Number.isFinite(options.takerFeeBps) && options.takerFeeBps! >= 0
        ? options.takerFeeBps!
        : 5,
    slippageBps:
      Number.isFinite(options.slippageBps) && options.slippageBps! >= 0
        ? options.slippageBps!
        : 2,
    pyramiding: false,
    maxUnits: 1,
  };

  const infernoCandles = candles.map(toInfernoCandle);
  const trades: BacktestTrade[] = [];
  let equity = resolved.initialEquityUsd;
  let pending: PendingCraneLimit | null = null;
  let active: ActiveCranePosition | null = null;
  let tradeSeq = 0;

  const feeRate = resolved.takerFeeBps / 10_000;
  const startBar = 120;
  const endBar = infernoCandles.length - 2;

  const closeCranePosition = (
    pos: ActiveCranePosition,
    exitIndex: number,
    rawExitPrice: number,
    exitReason: 'STOP_LOSS' | 'TP1_POC'
  ) => {
    const sign = pos.side === 'LONG' ? 1 : -1;
    // Stop-loss exits pay slippage; passive TP1 limit exits have 0 slippage
    const exitSlipBps = exitReason === 'STOP_LOSS' ? resolved.slippageBps : 0;
    const fillExitPrice = applyExitSlippage(rawExitPrice, pos.side, exitSlipBps);
    const exitFeeUsd = pos.qty * fillExitPrice * feeRate;
    const exitSlipUsd = Math.abs(fillExitPrice - rawExitPrice) * pos.qty;

    const grossPnlUsd = (rawExitPrice - pos.rawEntryPrice) * pos.qty * sign;
    const fillPnlUsd = (fillExitPrice - pos.fillEntryPrice) * pos.qty * sign;
    const totalFeeUsd = pos.entryFeeUsd + exitFeeUsd;
    const totalSlippageUsd = pos.entrySlippageUsd + exitSlipUsd;
    const netPnlUsd = fillPnlUsd - totalFeeUsd;

    const grossR = pos.riskUsd > 1e-9 ? grossPnlUsd / pos.riskUsd : 0;
    const netR = pos.riskUsd > 1e-9 ? netPnlUsd / pos.riskUsd : 0;

    equity = Math.max(100, equity + netPnlUsd);
    tradeSeq += 1;

    trades.push({
      id: `CS-${tradeSeq}`,
      strategy: 'CRANE_STRIKE',
      side: pos.side,
      entryIndex: pos.entryIndex,
      exitIndex,
      entryTime: pos.entryTime,
      exitTime: candles[exitIndex].openTime,
      rawEntryPrice: Number(pos.rawEntryPrice.toFixed(6)),
      rawExitPrice: Number(rawExitPrice.toFixed(6)),
      fillEntryPrice: Number(pos.fillEntryPrice.toFixed(6)),
      fillExitPrice: Number(fillExitPrice.toFixed(6)),
      initialStopLoss: Number(pos.stopLoss.toFixed(6)),
      finalStopLoss: Number(pos.stopLoss.toFixed(6)),
      qty: Number(pos.qty.toFixed(6)),
      unitsCount: 1,
      riskUsd: Number(pos.riskUsd.toFixed(4)),
      grossPnlUsd: Number(grossPnlUsd.toFixed(4)),
      netPnlUsd: Number(netPnlUsd.toFixed(4)),
      feeUsd: Number(totalFeeUsd.toFixed(4)),
      slippageUsd: Number(totalSlippageUsd.toFixed(4)),
      grossR: Number(grossR.toFixed(4)),
      netR: Number(netR.toFixed(4)),
      feeDragR: Number((grossR - netR).toFixed(4)),
      exitReason,
    });
  };

  // Precompute rolling window step: evaluate Crane Strike strictly on closed window [max(0, i-219) .. i]
  for (let i = startBar; i <= endBar; i++) {
    const nextBar = infernoCandles[i + 1];

    // 1. If flat and no active pending order, evaluate Crane Strike strictly on closed bars [..i]
    if (!active && !pending) {
      const winStart = Math.max(0, i - 219);
      const rawLtfWindow = candles.slice(winStart, i + 1);
      const ltfWindow = infernoCandles.slice(winStart, i + 1);
      const htfWindow = aggregateClosedHtf(ltfWindow, 4);
      if (htfWindow.length >= 25) {
        const vpResult = computeVolumeProfile(rawLtfWindow, 64);
        const vpSnap = volumeProfileResultToSnapshot(vpResult);
        const obRes = detectOrderBlocks(rawLtfWindow);
        const obs: OrderBlockZone[] = obRes.blocks.map((b) => ({
          id: b.id,
          top: b.high,
          bottom: b.low,
          type: b.direction === 'BULLISH' ? 'BULL' : 'BEAR',
          mitigated: b.status !== 'UNMITIGATED',
          isDisplacement: b.displacementAtrMultiple >= 1.5,
        }));
        const { confluence } = buildCraneConfluenceInputs({
          htfCandles: htfWindow,
          ltfCandles: ltfWindow,
          orderBlocks: obs,
          volumeProfile: vpSnap ?? undefined,
        });

        const evalRes = evaluateCraneStrike(htfWindow, ltfWindow, confluence);
        const g5 = evalRes.gates.g5Geometry;
        if (
          evalRes.state === 'STRIKE' &&
          g5 !== null &&
          Number.isFinite(g5.entry) &&
          Number.isFinite(g5.stopLoss) &&
          Number.isFinite(g5.tp1Poc) &&
          Math.abs(g5.entry - g5.stopLoss) > 1e-9
        ) {
          pending = {
            side: g5.direction,
            ce50: g5.entry,
            stopLoss: g5.stopLoss,
            tp1Poc: g5.tp1Poc,
            armedAtIndex: i,
            expiresAtIndex: i + 12,
          };
        }
      }
    }

    // 2. Check if pending CE50 limit fills on nextBar (candles[i + 1])
    if (!active && pending) {
      if (i + 1 > pending.expiresAtIndex) {
        pending = null;
      } else {
        const touchedCe50 = nextBar.low <= pending.ce50 && nextBar.high >= pending.ce50;
        if (touchedCe50) {
          const stopDist = Math.abs(pending.ce50 - pending.stopLoss);
          const riskBudgetUsd = equity * (resolved.riskPctPerUnit / 100);
          const rawQty = riskBudgetUsd / stopDist;
          const cappedQty = Math.min(rawQty, (equity * 5) / pending.ce50);
          const entryFeeUsd = cappedQty * pending.ce50 * feeRate;

          active = {
            side: pending.side,
            entryIndex: i + 1,
            entryTime: nextBar.time,
            rawEntryPrice: pending.ce50,
            fillEntryPrice: pending.ce50,
            stopLoss: pending.stopLoss,
            tp1Poc: pending.tp1Poc,
            qty: cappedQty,
            riskUsd: stopDist * cappedQty,
            entryFeeUsd,
            entrySlippageUsd: 0,
          };
          pending = null;
          // Do not exit on the exact fill bar without intrabar sequencing ambiguity unless stop hit beyond entry
          continue;
        }
      }
    }

    // 3. Manage active position strictly on subsequent nextBar (stop-loss checked conservatively before TP1)
    if (active) {
      if (active.side === 'LONG') {
        if (nextBar.low <= active.stopLoss) {
          const stopFill = Math.min(nextBar.open, active.stopLoss);
          closeCranePosition(active, i + 1, stopFill, 'STOP_LOSS');
          active = null;
        } else if (nextBar.high >= active.tp1Poc) {
          const tpFill = Math.max(nextBar.open, active.tp1Poc);
          closeCranePosition(active, i + 1, tpFill, 'TP1_POC');
          active = null;
        }
      } else {
        if (nextBar.high >= active.stopLoss) {
          const stopFill = Math.max(nextBar.open, active.stopLoss);
          closeCranePosition(active, i + 1, stopFill, 'STOP_LOSS');
          active = null;
        } else if (nextBar.low <= active.tp1Poc) {
          const tpFill = Math.min(nextBar.open, active.tp1Poc);
          closeCranePosition(active, i + 1, tpFill, 'TP1_POC');
          active = null;
        }
      }
    }
  }

  return {
    strategy: 'CRANE_STRIKE',
    symbol: meta.symbol ?? 'ACTIVE',
    interval: meta.interval ?? '15m',
    barsEvaluated: Math.max(0, endBar - startBar + 1),
    options: resolved,
    trades,
    metrics: computeBacktestMetrics(trades),
    ranAt: Date.now(),
  };
}

/**
 * Constant-Value Volatility Harvester (Shannon's Demon / Constant-Value Rebalancing):
 * Keeps spot notional anchored to Target Value c ($):
 * - Next Trim (+k): price P * (1 + k), sell k / (1 + k) of position.
 * - Next Add (/(1 + k)): price P / (1 + k), buy k of position.
 * - Deterministic Wave Profit per cycle: gain = c * k^2 / (1 + k).
 * - Max Drawdown Cushion: exact discrete USD reserve to fund every down-grid add through an 85% cycle drop.
 */
export function computeConstantValueRebalance(params: {
  spotPrice: number;
  targetValueUsd: number;
  stepPct: number;
  customCushionUsd?: number | null;
}): RebalancePlan {
  const safeSpot = Number.isFinite(params.spotPrice) && params.spotPrice > 0 ? params.spotPrice : 1;
  const c =
    Number.isFinite(params.targetValueUsd) && params.targetValueUsd > 0
      ? params.targetValueUsd
      : 10_000;
  const stepPct =
    Number.isFinite(params.stepPct) && params.stepPct > 0
      ? Math.min(50, Math.max(0.5, params.stepPct))
      : 10;
  const k = stepPct / 100;

  const currentTargetQty = c / safeSpot;

  const trimPrice = safeSpot * (1 + k);
  const trimFraction = k / (1 + k);
  const trimQty = currentTargetQty * trimFraction;
  const trimProceedsUsd = c * k;

  const addPrice = safeSpot / (1 + k);
  const addQty = currentTargetQty * k;
  const addOutlayUsd = (c * k) / (1 + k);

  const waveProfitUsd = (c * k * k) / (1 + k);
  const waveProfitPct = ((k * k) / (1 + k)) * 100;

  // Exact constant-value reserve required to survive an 85% cycle drop (P -> 0.15 * P):
  // Each multiplicative down-step divides price by (1 + k) and costs c * k / (1 + k) in USD.
  // Number of discrete steps to reach 0.15 * P: floor(ln(1 / 0.15) / ln(1 + k))
  const exactSteps85 = Math.log(1 / 0.15) / Math.log(1 + k);
  const discreteSteps85 = Math.max(1, Math.floor(exactSteps85));
  const recommendedCushion85Usd = discreteSteps85 * addOutlayUsd;
  const cushionMultipleOfTarget = recommendedCushion85Usd / c;

  const activeCushionUsd =
    typeof params.customCushionUsd === 'number' &&
    Number.isFinite(params.customCushionUsd) &&
    params.customCushionUsd >= 0
      ? params.customCushionUsd
      : recommendedCushion85Usd;

  const customCushionSteps = addOutlayUsd > 0 ? Math.floor(activeCushionUsd / addOutlayUsd) : 0;
  const survivedPriceRatio = Math.pow(1 / (1 + k), customCushionSteps);
  const customCushionSurvivesDropPct = (1 - survivedPriceRatio) * 100;

  return {
    spotPrice: safeSpot,
    targetValueUsd: Number(c.toFixed(2)),
    stepPct: Number(stepPct.toFixed(2)),
    stepDecimal: k,
    currentTargetQty: Number(currentTargetQty.toFixed(6)),
    trimPrice: Number(trimPrice.toFixed(6)),
    trimQty: Number(trimQty.toFixed(6)),
    trimFractionPct: Number((trimFraction * 100).toFixed(2)),
    trimProceedsUsd: Number(trimProceedsUsd.toFixed(2)),
    addPrice: Number(addPrice.toFixed(6)),
    addQty: Number(addQty.toFixed(6)),
    addFractionPct: Number((k * 100).toFixed(2)),
    addOutlayUsd: Number(addOutlayUsd.toFixed(2)),
    waveProfitUsd: Number(waveProfitUsd.toFixed(2)),
    waveProfitPct: Number(waveProfitPct.toFixed(3)),
    recommendedCushion85Usd: Number(recommendedCushion85Usd.toFixed(2)),
    cushionStepsFor85Drop: discreteSteps85,
    cushionMultipleOfTarget: Number(cushionMultipleOfTarget.toFixed(2)),
    customCushionSurvivesDropPct: Number(customCushionSurvivesDropPct.toFixed(1)),
    customCushionSteps,
  };
}
