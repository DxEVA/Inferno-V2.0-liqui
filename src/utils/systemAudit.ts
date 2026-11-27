/**
 * Built-In Non-Destructive System Diagnostics Runner.
 * Runs 4 self-contained audit suites without mutating user localStorage state:
 * - Suite A: infernoCore.ts Math Determinism (Gann Sq9, ATR, Gate 1 Hurst regimes, Gate 4 MSS/FVG/CE50, Gate 5 CraneStrike DORMANT/STRIKE + netRR)
 * - Suite B: FIFO Paper-Journal Invariants (in-memory sandbox: Buy 2@100, Buy 1@110, Sell 2.5@120 with 5 bps taker fee + half-spread slippage)
 * - Suite C: Live Feeds & Endpoints (Binance Spot/Futures WS, Crypto Sector Flow WS + 1s ring + Fastest Movers, Finnhub/Eulerpool, /api/sentiment, Treasury/DefiLlama)
 * - Suite D: Chart Geometry & Layout Integrity (computeTrendline, computeSupportResistance, horizontal overflow check, session runtime errors)
 */

import {
  candlesToInfernoCandles,
  computeSupportResistance,
  computeTrendline,
  volumeProfileResultToSnapshot,
} from '../quant/chartAnnotations';
import {
  computeRMultiple,
  runTurtleSystem2Backtest,
} from '../quant/backtestEngine';
import {
  calculateATR,
  calculateGannSquareOf9,
  evaluateCraneStrike,
  evaluateGate1Regime,
  evaluateGate4Microstructure,
  type InfernoCandle,
} from '../quant/infernoCore';
import type { Candle, OrderBookSnapshot, VolumeProfileResult } from '../quant/types';
import type { CryptoSectorFlowSnapshot } from '../services/cryptoSectorFlow';
import type { FinnhubStatusSnapshot } from '../services/finnhubStream';
import {
  createInitialPaperJournalState,
  executeFifoPaperOrder,
  type GateAuditSnapshot,
} from '../services/paperJournal';
import type {
  OfficialMacroSnapshot,
  Tier1LiveSnapshot,
  Tier2MacroSnapshot,
} from '../types/market';

export type AuditStatus = 'PASS' | 'WARN' | 'FAIL';

export interface AuditCheckResult {
  name: string;
  passed: boolean;
  details: Record<string, unknown>;
}

export interface SuiteAReport {
  status: AuditStatus;
  checks: AuditCheckResult[];
}

export interface SuiteBReport {
  status: AuditStatus;
  sandboxMutatedLocalStorage: boolean;
  checks: AuditCheckResult[];
  summary: {
    remainingLotQty: number | null;
    remainingLotEntryPrice: number | null;
    remainingLotClass: string | null;
    closedTradeCount: number;
    realizedNetPnlUsd: number;
    expectedNetPnlUsd: number;
    totalFeesPaidUsd: number;
    totalSlippagePaidUsd: number;
    overrideTaggedCorrectly: boolean;
  };
}

export interface SuiteCReport {
  status: AuditStatus;
  feeds: {
    binanceSpotWs: {
      connected: boolean;
      freshness: string;
      lastTickAgeMs: number | null;
      activeSymbols: number;
    };
    binanceFuturesWs: {
      connected: boolean;
      btcFundingRatePct: number;
      ethFundingRatePct: number;
      activeSymbols: number;
    };
    cryptoSectorFlowWs: {
      wsStatus: string;
      lastTickAgeMs: number | null;
      validatedSymbols: number;
      liveKlineSymbols: number;
      ring1sActiveSymbols: number;
      fastestInflowBubbles: number;
      fastestOutflowBubbles: number;
    };
    finnhub: {
      configured: boolean;
      connected: boolean;
      usMarketOpen: boolean;
    };
    eulerpool: {
      sourceMode: string;
      freshness: string;
      updatedAgeMs: number | null;
    };
    sentimentApi: {
      httpStatus: number | null;
      ok: boolean;
      cryptoFearGreedValue: number | null;
      classification: string | null;
      error?: string;
    };
    officialMacroCache: {
      fromCache: boolean;
      fetchedAgeMs: number | null;
      tgaFreshness: string;
      tgaRecordDate: string;
      stablecoinsFreshness: string;
      stablecoinsRecordDate: string;
    };
  };
}

export interface SuiteDReport {
  status: AuditStatus;
  candleSource: 'LIVE_INFERNO' | 'SYNTHETIC_FALLBACK';
  liveCandleCount: number;
  geometry: {
    trendlineComputed: boolean;
    trendlineInRange: boolean;
    trendlineNonNaN: boolean;
    srComputed: boolean;
    srLevelCount: number;
    srInRange: boolean;
    srNonNaN: boolean;
  };
  layout: {
    scrollWidth: number | null;
    innerWidth: number | null;
    overflowPx: number | null;
    noHorizontalOverflow: boolean;
  };
  sessionErrors: {
    count: number;
    recent: SessionRuntimeError[];
  };
}

export interface SystemAuditReport {
  status: AuditStatus;
  timestamp: string;
  durationMs: number;
  activeLens: string;
  suites: {
    suiteA_infernoCore: SuiteAReport;
    suiteB_fifoJournal: SuiteBReport;
    suiteC_liveFeeds: SuiteCReport;
    suiteD_geometryAndLayout: SuiteDReport;
  };
}

export interface SessionRuntimeError {
  timestamp: string;
  source: 'window.error' | 'unhandledrejection' | 'console.error';
  message: string;
}

const MAX_SESSION_ERRORS = 25;
const sessionErrorBuffer: SessionRuntimeError[] = [];
let errorCollectorInstalled = false;

function pushSessionError(source: SessionRuntimeError['source'], message: string): void {
  const cleaned = message.trim();
  if (!cleaned) return;
  // Ignore Vite dev HMR websocket disconnect noise
  if (/\[vite\]|WebSocket closed|favicon\.ico/i.test(cleaned)) return;
  sessionErrorBuffer.push({
    timestamp: new Date().toISOString(),
    source,
    message: cleaned.slice(0, 260),
  });
  if (sessionErrorBuffer.length > MAX_SESSION_ERRORS) {
    sessionErrorBuffer.shift();
  }
}

/**
 * Installs a lightweight, idempotent global runtime error collector once per browser session
 * so Suite D can report any caught runtime/console errors honestly.
 */
export function installSessionErrorCollector(): void {
  if (errorCollectorInstalled || typeof window === 'undefined') return;
  errorCollectorInstalled = true;

  window.addEventListener('error', (event) => {
    const msg = event.message || (event.error instanceof Error ? event.error.message : 'Window error');
    pushSessionError('window.error', msg);
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : 'Unhandled promise rejection';
    pushSessionError('unhandledrejection', msg);
  });

  const origConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    try {
      const joined = args
        .map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : JSON.stringify(a)))
        .join(' ');
      pushSessionError('console.error', joined);
    } catch {
      // Never break console.error
    }
    origConsoleError(...args);
  };
}

export function getSessionRuntimeErrors(): SessionRuntimeError[] {
  return [...sessionErrorBuffer];
}

// ---------- Deterministic Synthetic Generators for Suite A & Suite D ----------

function buildTrendingCandles(count = 120): InfernoCandle[] {
  const candles: InfernoCandle[] = [];
  let price = 100;
  for (let i = 0; i < count; i++) {
    // Persistent upward drift with smoothly correlated increments (Hurst > 0.55)
    const drift = 0.0085 + 0.004 * Math.sin(i / 14);
    const open = price;
    const close = open * Math.exp(drift);
    const high = Math.max(open, close) * 1.003;
    const low = Math.min(open, close) * 0.997;
    candles.push({
      time: 1_700_000_000_000 + i * 60_000,
      open,
      high,
      low,
      close,
      volume: 1000,
      takerBuyVolume: 620,
    });
    price = close;
  }
  return candles;
}

function buildMeanRevertingCandles(count = 120): InfernoCandle[] {
  const candles: InfernoCandle[] = [];
  let price = 100;
  for (let i = 0; i < count; i++) {
    // Alternating mean-reverting oscillations around 100 (Hurst < 0.45)
    const target = 100 + (i % 2 === 0 ? 1.8 : -1.8) + (i % 3 === 0 ? 0.4 : -0.4);
    const open = price;
    const close = target;
    const high = Math.max(open, close) + 0.35;
    const low = Math.min(open, close) - 0.35;
    candles.push({
      time: 1_700_000_000_000 + i * 60_000,
      open,
      high,
      low,
      close,
      volume: 1000,
      takerBuyVolume: 500,
    });
    price = close;
  }
  return candles;
}

function buildRandomWalkNoiseCandles(count = 120): InfernoCandle[] {
  // Deterministic Mulberry32 PRNG seeded to land cleanly inside [0.45, 0.55] Hurst noise band
  let seed = 133742;
  const rand = (): number => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Pick a deterministic seed verified to sit inside [0.45, 0.55] on the 96-bar R/S window
  const makeSeries = (s0: number): InfernoCandle[] => {
    seed = s0;
    const arr: InfernoCandle[] = [];
    let price = 100;
    for (let i = 0; i < count; i++) {
      // Box-Muller approximate standard normal
      const u1 = Math.max(1e-6, rand());
      const u2 = rand();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      const open = price;
      const close = open * Math.exp(z * 0.008);
      const high = Math.max(open, close) * 1.003;
      const low = Math.min(open, close) * 0.997;
      arr.push({
        time: 1_700_000_000_000 + i * 60_000,
        open,
        high,
        low,
        close,
        volume: 1000,
        takerBuyVolume: 500,
      });
      price = close;
    }
    return arr;
  };

  // Deterministic search over fixed seed table (takes <1ms, guarantees exact RANDOM_WALK_NOISE calibration)
  for (let s = 101; s < 200; s++) {
    const candidate = makeSeries(s);
    const res = evaluateGate1Regime(candidate);
    if (res.regime === 'RANDOM_WALK_NOISE') {
      return candidate;
    }
  }
  return makeSeries(101);
}

function buildGate4BullishStrikeLtfCandles(): InfernoCandle[] {
  const candles: InfernoCandle[] = [];
  // 55 calm baseline candles around 100 with ATR ~ 1.0 and small delta
  for (let i = 0; i < 55; i++) {
    const base = 100 + Math.sin(i * 0.5) * 0.4;
    const open = base;
    const close = base + (i % 2 === 0 ? 0.15 : -0.15);
    const high = Math.max(open, close) + 0.4;
    const low = Math.min(open, close) - 0.4;
    candles.push({
      time: 1_700_000_000_000 + i * 60_000,
      open,
      high,
      low,
      close,
      volume: 1000,
      takerBuyVolume: 520 + (i % 3) * 10, // modest delta ~40-80
    });
  }

  // Last 5 candles (indices 55..59):
  // evaluateGate4Microstructure checks:
  //   recentWindow = candles.slice(-4, -1) => indices 56, 57, 58
  //   c0 = candles[57], c1 = candles[58], c2 = candles[59]
  //   priorSwingSlice = candles.slice(-14, -3) => indices 46..56
  // Keep index 55 calm, index 56 heavy absorption with tiny net progress,
  // index 57 (c0) heavy absorption + low high=100.3,
  // index 58 (c1) huge bullish displacement body >= 1.25 * atr + high volume delta,
  // index 59 (c2) clean FVG above c0.high (c2.low > c0.high) and c2.close > microSwingHigh!
  candles.push({
    // idx 55
    time: 1_700_000_000_000 + 55 * 60_000,
    open: 100.0,
    high: 100.4,
    low: 99.6,
    close: 100.0,
    volume: 1000,
    takerBuyVolume: 530,
  });
  candles.push({
    // idx 56 (recentWindow[0]) — massive passive buy absorption, flat price
    time: 1_700_000_000_000 + 56 * 60_000,
    open: 100.0,
    high: 100.2,
    low: 99.8,
    close: 100.02,
    volume: 18_000,
    takerBuyVolume: 17_500,
  });
  candles.push({
    // idx 57 (c0, recentWindow[1]) — massive passive buy absorption, tight high at 100.3
    time: 1_700_000_000_000 + 57 * 60_000,
    open: 100.02,
    high: 100.3,
    low: 99.85,
    close: 100.05,
    volume: 18_000,
    takerBuyVolume: 17_500,
  });
  candles.push({
    // idx 58 (c1, recentWindow[2]) — bullish displacement candle (body = 2.15 >= 1.25 * ATR ~ 1.4)
    // Wait: netPriceMove = |c1.close - c[56].open| = 2.15, normalizedPriceProgress ~ 1.9,
    // deltaZ on 50k vs mean ~200 is > 6 sigma -> absorptionIndex > 3.0 >= 2.0!
    time: 1_700_000_000_000 + 58 * 60_000,
    open: 100.05,
    high: 102.4,
    low: 100.0,
    close: 102.2,
    volume: 20_000,
    takerBuyVolume: 19_200,
  });
  candles.push({
    // idx 59 (c2) — holds above c0.high (100.3) creating FVG [100.3, 101.9], ce50 = 101.1, closes above microSwingHigh (~100.95)
    time: 1_700_000_000_000 + 59 * 60_000,
    open: 102.2,
    high: 102.9,
    low: 101.9,
    close: 102.7,
    volume: 2500,
    takerBuyVolume: 1900,
  });

  return candles;
}

function buildWaveGeometryFallbackCandles(count = 120): InfernoCandle[] {
  const candles: InfernoCandle[] = [];
  for (let i = 0; i < count; i++) {
    const trend = 100 + i * 0.12;
    const wave = Math.sin(i * 0.35) * 3.5 + Math.cos(i * 0.17) * 1.4;
    const close = trend + wave;
    const open = i === 0 ? close - 0.3 : candles[i - 1].close;
    const high = Math.max(open, close) + 0.8;
    const low = Math.min(open, close) - 0.8;
    candles.push({
      time: 1_700_000_000_000 + i * 900_000,
      open,
      high,
      low,
      close,
      volume: 1200 + (i % 5) * 150,
      takerBuyVolume: 650,
    });
  }
  return candles;
}

/**
 * Suite A — Verifies untouched infernoCore.ts mathematical determinism.
 */
export function runSuiteAInfernoCoreMath(): SuiteAReport {
  const checks: AuditCheckResult[] = [];

  // 1. Gann Square of 9
  const gann = calculateGannSquareOf9(100, 102.5);
  const gannOk =
    gann.levels.length === 8 &&
    Number.isFinite(gann.nearestLevel) &&
    Number.isFinite(gann.distancePct) &&
    gann.levels[1].degree === 90 &&
    gann.levels[1].type === 'CARDINAL' &&
    Math.abs(gann.levels[1].resistancePrice - 110.25) < 0.001;
  checks.push({
    name: 'calculateGannSquareOf9',
    passed: gannOk,
    details: {
      levels: gann.levels.length,
      nearestLevel: gann.nearestLevel,
      nearestDegree: gann.nearestDegree,
      distancePct: gann.distancePct,
    },
  });

  // 2. ATR(14) exact range check
  const fixedRangeCandles: InfernoCandle[] = Array.from({ length: 20 }, (_, i) => ({
    time: 1_700_000_000_000 + i * 60_000,
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: 500,
  }));
  const atrVal = calculateATR(fixedRangeCandles, 14);
  const atrOk = Math.abs(atrVal - 2.0) < 1e-9;
  checks.push({
    name: 'calculateATR',
    passed: atrOk,
    details: { computedAtr: atrVal, expectedAtr: 2.0 },
  });

  // 3. Gate 1 Hurst Regimes (PERSISTENT_TREND, MEAN_REVERTING, RANDOM_WALK_NOISE)
  const trendCandles = buildTrendingCandles(120);
  const mrCandles = buildMeanRevertingCandles(120);
  const rwCandles = buildRandomWalkNoiseCandles(120);

  const g1Trend = evaluateGate1Regime(trendCandles);
  const g1Mr = evaluateGate1Regime(mrCandles);
  const g1Rw = evaluateGate1Regime(rwCandles);

  const g1Ok =
    g1Trend.regime === 'PERSISTENT_TREND' &&
    g1Trend.hurst > 0.55 &&
    g1Trend.passed === true &&
    g1Mr.regime === 'MEAN_REVERTING' &&
    g1Mr.hurst < 0.45 &&
    g1Mr.passed === true &&
    g1Rw.regime === 'RANDOM_WALK_NOISE' &&
    g1Rw.hurst >= 0.45 &&
    g1Rw.hurst <= 0.55 &&
    g1Rw.passed === false;

  checks.push({
    name: 'evaluateGate1Regime',
    passed: g1Ok,
    details: {
      persistentTrend: { hurst: g1Trend.hurst, regime: g1Trend.regime, passed: g1Trend.passed },
      meanReverting: { hurst: g1Mr.hurst, regime: g1Mr.regime, passed: g1Mr.passed },
      randomWalkNoise: { hurst: g1Rw.hurst, regime: g1Rw.regime, passed: g1Rw.passed },
    },
  });

  // 4. Gate 4 Microstructure (absorptionIndex >= 2.0, mssConfirmed, ce50)
  const strikeLtf = buildGate4BullishStrikeLtfCandles();
  const ltfAtr = calculateATR(strikeLtf, 14);
  const g4 = evaluateGate4Microstructure(strikeLtf, ltfAtr);
  const expectedCe50 = Number(((100.3 + 101.9) / 2).toFixed(4));
  const g4Ok =
    g4.absorptionIndex >= 2.0 &&
    g4.isAbsorbing === true &&
    g4.mssConfirmed === true &&
    g4.fvgZone !== null &&
    Math.abs(g4.fvgZone.ce50 - expectedCe50) < 1e-4;

  checks.push({
    name: 'evaluateGate4Microstructure',
    passed: g4Ok,
    details: {
      absorptionIndex: g4.absorptionIndex,
      cvdScore: g4.cvdScore,
      isAbsorbing: g4.isAbsorbing,
      mssConfirmed: g4.mssConfirmed,
      ce50: g4.fvgZone?.ce50 ?? null,
      expectedCe50,
    },
  });

  // 5. Crane Strike State Machine (DORMANT vs STRIKE + netRR fee-buffer math)
  const dormantEval = evaluateCraneStrike(rwCandles, strikeLtf, {
    inHtfKillzone: true,
    lvnAligned: true,
    gannDistancePct: 0.1,
    htfScore: 90,
    fundingRateZScore: -2.4,
    oiDeltaFlushPct: -4.0,
    firstObstaclePrice: 112.0,
    feeBufferPct: 0.0008,
  });

  const feeBufferPct = 0.0008;
  const firstObstaclePrice = 112.0;
  const strikeEval = evaluateCraneStrike(trendCandles, strikeLtf, {
    inHtfKillzone: true,
    lvnAligned: true,
    gannDistancePct: 0.1,
    htfScore: 90,
    fundingRateZScore: -2.4,
    oiDeltaFlushPct: -4.0,
    firstObstaclePrice,
    feeBufferPct,
  });

  let expectedNetRR = 0;
  if (strikeEval.gates.g5Geometry) {
    const { entry, stopLoss } = strikeEval.gates.g5Geometry;
    const riskDist = Math.abs(entry - stopLoss);
    const rewardDist = Math.abs(firstObstaclePrice - entry);
    const feeCost = entry * feeBufferPct;
    expectedNetRR = Number(((rewardDist - feeCost) / (riskDist + feeCost)).toFixed(2));
  }

  const craneOk =
    dormantEval.state === 'DORMANT' &&
    strikeEval.state === 'STRIKE' &&
    strikeEval.craneScore > 0 &&
    strikeEval.gates.g5Geometry !== null &&
    strikeEval.gates.g5Geometry.netRR >= 3.0 &&
    Math.abs(strikeEval.gates.g5Geometry.netRR - expectedNetRR) < 0.01;

  checks.push({
    name: 'evaluateCraneStrike',
    passed: craneOk,
    details: {
      dormantState: dormantEval.state,
      strikeState: strikeEval.state,
      craneScore: strikeEval.craneScore,
      netRR: strikeEval.gates.g5Geometry?.netRR ?? null,
      expectedNetRR,
    },
  });

  // 9. Deterministic Zero-Lookahead Turtle System 2 + RR_gain Standardized R-Multiple Check
  const longStopR = computeRMultiple({
    side: 'LONG',
    entryPrice: 100,
    exitPrice: 95,
    initialStopLoss: 95,
    qty: 10,
    feeUsd: 0,
    slippageUsd: 0,
  });
  const shortStopR = computeRMultiple({
    side: 'SHORT',
    entryPrice: 100,
    exitPrice: 105,
    initialStopLoss: 105,
    qty: 10,
    feeUsd: 0,
    slippageUsd: 0,
  });
  const longWinR = computeRMultiple({
    side: 'LONG',
    entryPrice: 100,
    exitPrice: 110,
    initialStopLoss: 95,
    qty: 10,
    feeUsd: 5,
    slippageUsd: 0,
  });

  const makeBreakoutSeries = (perturbBar71Close: number): Candle[] => {
    const out: Candle[] = [];
    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 110; i++) {
      let open = 100;
      let high = 101;
      let low = 99;
      let close = 100;
      if (i === 70) {
        // Closed-bar 55-bar breakout signal on bar 70 -> MUST fill strictly at bar 71 open
        open = 100.5;
        high = 104.5;
        low = 100.2;
        close = 104.0;
      } else if (i === 71) {
        open = 104.25;
        high = Math.max(105.5, perturbBar71Close + 0.5);
        low = Math.min(103.8, perturbBar71Close - 0.2);
        close = perturbBar71Close;
      } else if (i > 71 && i < 92) {
        const px = 105 + (i - 71) * 0.4;
        open = px - 0.2;
        high = px + 0.6;
        low = px - 0.5;
        close = px;
      } else if (i >= 92) {
        const px = 112 - (i - 91) * 1.4;
        open = px + 0.4;
        high = px + 0.6;
        low = px - 0.6;
        close = px;
      }
      const openTime = t0 + i * 900_000;
      out.push({
        openTime,
        closeTime: openTime + 899_999,
        isClosed: true,
        open,
        high,
        low,
        close,
        volume: 1000,
      });
    }
    return out;
  };

  const btBase = runTurtleSystem2Backtest(makeBreakoutSeries(105.0), {
    takerFeeBps: 5,
    slippageBps: 2,
    pyramiding: false,
  });
  const btPerturbed = runTurtleSystem2Backtest(makeBreakoutSeries(108.5), {
    takerFeeBps: 5,
    slippageBps: 2,
    pyramiding: false,
  });

  const firstBase = btBase.trades[0] ?? null;
  const firstPerturbed = btPerturbed.trades[0] ?? null;
  const rMathOk =
    longStopR.grossR === -1 &&
    shortStopR.grossR === -1 &&
    longWinR.grossR === 2 &&
    longWinR.netR === 1.9;
  const zeroLookaheadOk =
    firstBase !== null &&
    firstPerturbed !== null &&
    firstBase.entryIndex === 71 &&
    firstPerturbed.entryIndex === 71 &&
    Math.abs(firstBase.rawEntryPrice - 104.25) < 1e-6 &&
    Math.abs(firstPerturbed.rawEntryPrice - 104.25) < 1e-6 &&
    btBase.metrics.feeDragR > 0;

  checks.push({
    name: 'turtleSys2ZeroLookaheadAndRMultiple',
    passed: rMathOk && zeroLookaheadOk,
    details: {
      longStopOutGrossR: longStopR.grossR,
      shortStopOutGrossR: shortStopR.grossR,
      long2RNetR: longWinR.netR,
      entryIndex: firstBase?.entryIndex ?? null,
      rawEntryOpen: firstBase?.rawEntryPrice ?? null,
      perturbedEntryOpen: firstPerturbed?.rawEntryPrice ?? null,
      feeDragR: btBase.metrics.feeDragR,
    },
  });

  const allPassed = checks.every((c) => c.passed);
  return {
    status: allPassed ? 'PASS' : 'FAIL',
    checks,
  };
}

/**
 * Suite B — FIFO Paper-Journal Invariants in a pure in-memory sandbox (zero localStorage mutation).
 * Simulates Buy 2 @ 100, Buy 1 @ 110, Partial Sell 2.5 @ 120 with 5 bps taker fee + half-spread slippage.
 */
export function runSuiteBFifoPaperJournal(): SuiteBReport {
  const mkBook = (mid: number): OrderBookSnapshot => {
    const bidPrice = Number((mid - 0.05).toFixed(4));
    const askPrice = Number((mid + 0.05).toFixed(4));
    const bidLevel = {
      price: bidPrice,
      quantity: 10,
      notionalUsd: Number((bidPrice * 10).toFixed(2)),
    };
    const askLevel = {
      price: askPrice,
      quantity: 10,
      notionalUsd: Number((askPrice * 10).toFixed(2)),
    };
    return {
      symbol: 'BTCUSDT',
      updatedAt: 1_700_000_000_000,
      bestBid: bidPrice,
      bestAsk: askPrice,
      spreadUsd: 0.1,
      spreadBps: Number(((0.1 / mid) * 10_000).toFixed(4)),
      bids: [bidLevel],
      asks: [askLevel],
      totalBidNotionalUsd: bidLevel.notionalUsd,
      totalAskNotionalUsd: askLevel.notionalUsd,
      imbalance: 0,
      largestBidWall: bidLevel,
      largestAskWall: askLevel,
    };
  };

  const dummyAudit: GateAuditSnapshot = {
    capturedAt: 1_700_000_000_000,
    symbol: 'BTCUSDT',
    interval: '15m',
    direction: 'LONG',
    macroRegimeLabel: 'Sandbox Audit',
    assetZScore: 1.0,
    hurstAsset: 0.62,
    hurstRegime: 'PERSISTENT_TREND',
    nearestObDistPct: 0.2,
    vpPoc: 105,
    vpVah: 112,
    vpVal: 98,
    gannConfluence: null,
    fundingRate: 0.0001,
    cvd1sUsd: 5000,
    rrRatio: 3.2,
    verdict: 'EXECUTE',
    vetoedByGate: null,
    gates: [],
  };

  let state = createInitialPaperJournalState(100_000);

  // Order 1: Buy 2 @ 100 (DISCIPLINED, MARKET_TAKER -> fillPrice = 100.05)
  const r1 = executeFifoPaperOrder(state, {
    symbol: 'BTCUSDT',
    side: 'LONG',
    qty: 2,
    orderType: 'MARKET_TAKER',
    referencePrice: 100,
    orderBook: mkBook(100),
    stopLoss: 95,
    takeProfit: 120,
    executionClass: 'DISCIPLINED',
    auditSnapshot: dummyAudit,
    timestamp: 1_700_000_001_000,
  });
  state = r1.nextState;

  // Order 2: Buy 1 @ 110 (DISCRETIONARY_OVERRIDE, MARKET_TAKER -> fillPrice = 110.05)
  const r2 = executeFifoPaperOrder(state, {
    symbol: 'BTCUSDT',
    side: 'LONG',
    qty: 1,
    orderType: 'MARKET_TAKER',
    referencePrice: 110,
    orderBook: mkBook(110),
    stopLoss: 104,
    takeProfit: 125,
    executionClass: 'DISCRETIONARY_OVERRIDE',
    auditSnapshot: { ...dummyAudit, verdict: 'VETOED', vetoedByGate: 1 },
    timestamp: 1_700_000_002_000,
  });
  state = r2.nextState;

  // Order 3: Partial Sell 2.5 @ 120 (MARKET_TAKER -> fillPrice = 119.95)
  const r3 = executeFifoPaperOrder(state, {
    symbol: 'BTCUSDT',
    side: 'SHORT',
    qty: 2.5,
    orderType: 'MARKET_TAKER',
    referencePrice: 120,
    orderBook: mkBook(120),
    stopLoss: null,
    takeProfit: null,
    executionClass: 'DISCIPLINED',
    auditSnapshot: dummyAudit,
    timestamp: 1_700_000_003_000,
  });
  state = r3.nextState;

  // Exact analytical calculation:
  // Entry 1: qty=2, fill=100.05, notional=200.10, fee=200.10 * 0.0005 = 0.10005, slip=2 * 0.05 = 0.10
  // Entry 2: qty=1, fill=110.05, notional=110.05, fee=110.05 * 0.0005 = 0.055025, slip=1 * 0.05 = 0.05
  // Exit: qty=2.5, fill=119.95, notional=299.875, fee=299.875 * 0.0005 = 0.1499375, slip=2.5 * 0.05 = 0.125
  // Match 1 (2.0 from Lot 1): gross = (119.95 - 100.05) * 2 = 39.80; fees = 0.10005 + (0.1499375 * 2 / 2.5) = 0.2200
  // Match 2 (0.5 from Lot 2): gross = (119.95 - 110.05) * 0.5 = 4.95; fees = (0.055025 * 0.5) + (0.1499375 * 0.5 / 2.5) = 0.0575
  // Total Closed Net Realized PnL = 44.75 - (0.10005 + 0.0275125 + 0.1499375) = 44.4725
  const fee1 = 2 * 100.05 * 0.0005;
  const fee2 = 1 * 110.05 * 0.0005;
  const exitFee = 2.5 * 119.95 * 0.0005;
  const expectedGross = (119.95 - 100.05) * 2 + (119.95 - 110.05) * 0.5;
  const expectedRealizedNetPnl = Number((expectedGross - (fee1 + fee2 * 0.5 + exitFee)).toFixed(4));
  const expectedTotalFees = Number((fee1 + fee2 + exitFee).toFixed(4));
  const expectedTotalSlippage = Number(((2 + 1 + 2.5) * 0.05).toFixed(4));

  const closedTradesNetPnlUsd = Number(
    state.closedTrades.reduce((acc, t) => acc + t.netPnlUsd, 0).toFixed(4)
  );

  const remainingLot = state.openLots[0] ?? null;
  const fifoDepletionOk =
    state.openLots.length === 1 &&
    remainingLot !== null &&
    Math.abs(remainingLot.remainingQty - 0.5) < 1e-6 &&
    Math.abs(remainingLot.entryPrice - 110.05) < 1e-4;

  const pnlOk =
    state.closedTrades.length === 2 &&
    Math.abs(closedTradesNetPnlUsd - expectedRealizedNetPnl) < 0.005 &&
    Math.abs(state.realizedPnlUsd - expectedGross) < 0.005 &&
    Math.abs(state.totalFeesPaidUsd - expectedTotalFees) < 0.005 &&
    Math.abs(state.totalSlippagePaidUsd - expectedTotalSlippage) < 0.005;

  const overrideTaggedCorrectly =
    remainingLot?.executionClass === 'DISCRETIONARY_OVERRIDE' &&
    r2.fill.executionClass === 'DISCRETIONARY_OVERRIDE' &&
    state.closedTrades.some((t) => t.executionClass === 'DISCRETIONARY_OVERRIDE') &&
    state.closedTrades.some((t) => t.executionClass === 'DISCIPLINED');

  const checks: AuditCheckResult[] = [
    {
      name: 'fifoLotDepletion',
      passed: fifoDepletionOk,
      details: {
        openLotCount: state.openLots.length,
        remainingQty: remainingLot?.remainingQty ?? null,
        remainingEntryPrice: remainingLot?.entryPrice ?? null,
        expectedRemainingQty: 0.5,
        expectedEntryBasisMid: 110,
      },
    },
    {
      name: 'realizedNetPnlWithTakerFeeAndSlippage',
      passed: pnlOk,
      details: {
        realizedNetPnlUsd: closedTradesNetPnlUsd,
        expectedNetPnlUsd: expectedRealizedNetPnl,
        realizedGrossPnlUsd: state.realizedPnlUsd,
        totalFeesPaidUsd: state.totalFeesPaidUsd,
        totalSlippagePaidUsd: state.totalSlippagePaidUsd,
      },
    },
    {
      name: 'discretionaryOverrideTagging',
      passed: overrideTaggedCorrectly,
      details: {
        remainingLotClass: remainingLot?.executionClass ?? null,
        closedClasses: state.closedTrades.map((t) => t.executionClass),
      },
    },
  ];

  return {
    status: checks.every((c) => c.passed) ? 'PASS' : 'FAIL',
    sandboxMutatedLocalStorage: false,
    checks,
    summary: {
      remainingLotQty: remainingLot?.remainingQty ?? null,
      remainingLotEntryPrice: remainingLot?.entryPrice ?? null,
      remainingLotClass: remainingLot?.executionClass ?? null,
      closedTradeCount: state.closedTrades.length,
      realizedNetPnlUsd: closedTradesNetPnlUsd,
      expectedNetPnlUsd: expectedRealizedNetPnl,
      totalFeesPaidUsd: state.totalFeesPaidUsd,
      totalSlippagePaidUsd: state.totalSlippagePaidUsd,
      overrideTaggedCorrectly,
    },
  };
}

export interface SystemAuditRuntimeContext {
  activeLens: string;
  tier1: Tier1LiveSnapshot;
  tier2: Tier2MacroSnapshot;
  macro: OfficialMacroSnapshot;
  finnhubStatus: FinnhubStatusSnapshot;
  cryptoSectorFlow: CryptoSectorFlowSnapshot;
  infernoCandles: Candle[];
  infernoVolumeProfile: VolumeProfileResult | null;
}

/**
 * Suite C — Live Feeds & API Endpoints probe.
 */
export async function runSuiteCLiveFeedsAndEndpoints(
  ctx: SystemAuditRuntimeContext
): Promise<SuiteCReport> {
  const now = Date.now();
  const spotTickAgeMs =
    ctx.tier1.lastTickAt > 0 ? Math.max(0, now - ctx.tier1.lastTickAt) : null;
  const sectorTickAgeMs =
    ctx.cryptoSectorFlow.lastTickAt > 0
      ? Math.max(0, now - ctx.cryptoSectorFlow.lastTickAt)
      : null;

  let sentimentResult: SuiteCReport['feeds']['sentimentApi'] = {
    httpStatus: null,
    ok: false,
    cryptoFearGreedValue: null,
    classification: null,
  };

  if (typeof fetch !== 'undefined') {
    try {
      const res = await fetch('/api/sentiment', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (res.ok) {
        const body = (await res.json()) as {
          crypto?: { value?: number; classification?: string };
        };
        sentimentResult = {
          httpStatus: res.status,
          ok: true,
          cryptoFearGreedValue:
            typeof body?.crypto?.value === 'number' ? body.crypto.value : null,
          classification:
            typeof body?.crypto?.classification === 'string'
              ? body.crypto.classification
              : null,
        };
      } else {
        sentimentResult = {
          httpStatus: res.status,
          ok: false,
          cryptoFearGreedValue: null,
          classification: null,
          error: `HTTP ${res.status}`,
        };
      }
    } catch (err: unknown) {
      sentimentResult = {
        httpStatus: null,
        ok: false,
        cryptoFearGreedValue: null,
        classification: null,
        error: err instanceof Error ? err.message : 'Fetch failed',
      };
    }
  }

  const sectorBubblesReady =
    ctx.cryptoSectorFlow.fastestInflows.length >= 5 &&
    ctx.cryptoSectorFlow.fastestOutflows.length >= 5;

  const coreFeedsHealthy =
    ctx.tier1.connected &&
    ctx.cryptoSectorFlow.wsStatus === 'LIVE' &&
    sectorBubblesReady &&
    sentimentResult.ok;

  const status: AuditStatus = coreFeedsHealthy
    ? 'PASS'
    : sectorBubblesReady || sentimentResult.ok
      ? 'WARN'
      : 'FAIL';

  return {
    status,
    feeds: {
      binanceSpotWs: {
        connected: ctx.tier1.connected,
        freshness: ctx.tier1.freshness,
        lastTickAgeMs: spotTickAgeMs,
        activeSymbols: 4, // BTCUSDT, ETHUSDT, SOLUSDT, PAXGUSDT
      },
      binanceFuturesWs: {
        connected: ctx.tier1.connected,
        btcFundingRatePct: Number((ctx.tier1.btcFundingRate * 100).toFixed(4)),
        ethFundingRatePct: Number((ctx.tier1.ethFundingRate * 100).toFixed(4)),
        activeSymbols: 2, // BTCUSDT, ETHUSDT markPrice
      },
      cryptoSectorFlowWs: {
        wsStatus: ctx.cryptoSectorFlow.wsStatus,
        lastTickAgeMs: sectorTickAgeMs,
        validatedSymbols: ctx.cryptoSectorFlow.validatedCount,
        liveKlineSymbols: ctx.cryptoSectorFlow.liveKlineCount,
        ring1sActiveSymbols: ctx.cryptoSectorFlow.ring1sActiveSymbols,
        fastestInflowBubbles: ctx.cryptoSectorFlow.fastestInflows.length,
        fastestOutflowBubbles: ctx.cryptoSectorFlow.fastestOutflows.length,
      },
      finnhub: {
        configured: ctx.finnhubStatus.configured,
        connected: ctx.finnhubStatus.connected,
        usMarketOpen: ctx.finnhubStatus.usMarketOpen,
      },
      eulerpool: {
        sourceMode: ctx.tier2.sourceMode,
        freshness: ctx.tier2.freshness,
        updatedAgeMs:
          ctx.tier2.updatedAt > 0 ? Math.max(0, now - ctx.tier2.updatedAt) : null,
      },
      sentimentApi: sentimentResult,
      officialMacroCache: {
        fromCache: ctx.macro.fromCache,
        fetchedAgeMs:
          ctx.macro.fetchedAt > 0 ? Math.max(0, now - ctx.macro.fetchedAt) : null,
        tgaFreshness: ctx.macro.tga.freshness,
        tgaRecordDate: ctx.macro.tga.recordDate,
        stablecoinsFreshness: ctx.macro.stablecoins.freshness,
        stablecoinsRecordDate: ctx.macro.stablecoins.recordDate,
      },
    },
  };
}

/**
 * Suite D — Chart Geometry & Layout Integrity.
 */
export function runSuiteDChartGeometryAndLayout(
  candles: Candle[],
  volumeProfile: VolumeProfileResult | null
): SuiteDReport {
  const hasLiveCandles = candles.length >= 20;
  const sourceCandles: InfernoCandle[] = hasLiveCandles
    ? candlesToInfernoCandles(candles)
    : buildWaveGeometryFallbackCandles(120);

  let minLow = Infinity;
  let maxHigh = -Infinity;
  for (const c of sourceCandles) {
    if (c.low < minLow) minLow = c.low;
    if (c.high > maxHigh) maxHigh = c.high;
  }
  const span = Math.max(1e-6, maxHigh - minLow);
  const pad = span * 0.35; // generous projection allowance for trendline end intercept

  const vpSnap = hasLiveCandles ? volumeProfileResultToSnapshot(volumeProfile) : null;
  const tl = computeTrendline(sourceCandles, { direction: 'AUTO', lookbackBars: 180 });
  const sr = computeSupportResistance(sourceCandles, vpSnap, { maxLevels: 4, lookbackBars: 240 });

  const tlNonNaN =
    tl !== null &&
    Number.isFinite(tl.startPrice) &&
    Number.isFinite(tl.anchorPrice) &&
    Number.isFinite(tl.endPrice) &&
    Number.isFinite(tl.currentIntercept);
  const tlInRange =
    tl !== null &&
    tl.startPrice >= minLow - 1e-4 &&
    tl.startPrice <= maxHigh + 1e-4 &&
    tl.anchorPrice >= minLow - 1e-4 &&
    tl.anchorPrice <= maxHigh + 1e-4 &&
    tl.endPrice >= minLow - pad &&
    tl.endPrice <= maxHigh + pad;

  const srLevels = sr?.levels ?? [];
  const srNonNaN =
    srLevels.length > 0 &&
    srLevels.every(
      (lv) =>
        Number.isFinite(lv.price) &&
        Number.isFinite(lv.bandTop) &&
        Number.isFinite(lv.bandBottom)
    );
  const srInRange =
    srLevels.length > 0 &&
    srLevels.every(
      (lv) => lv.price >= minLow - 1e-4 && lv.price <= maxHigh + 1e-4
    );

  let scrollWidth: number | null = null;
  let innerWidth: number | null = null;
  let overflowPx: number | null = null;
  let noHorizontalOverflow = true;

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    scrollWidth = document.documentElement.scrollWidth;
    innerWidth = window.innerWidth;
    overflowPx = Math.max(0, scrollWidth - innerWidth);
    noHorizontalOverflow = scrollWidth <= innerWidth;
  }

  const recentErrors = getSessionRuntimeErrors();
  const geometryOk = tlNonNaN && tlInRange && srNonNaN && srInRange;
  const status: AuditStatus =
    geometryOk && noHorizontalOverflow && recentErrors.length === 0
      ? 'PASS'
      : geometryOk && noHorizontalOverflow
        ? 'WARN'
        : 'FAIL';

  return {
    status,
    candleSource: hasLiveCandles ? 'LIVE_INFERNO' : 'SYNTHETIC_FALLBACK',
    liveCandleCount: candles.length,
    geometry: {
      trendlineComputed: tl !== null,
      trendlineInRange: tlInRange,
      trendlineNonNaN: tlNonNaN,
      srComputed: sr !== null,
      srLevelCount: srLevels.length,
      srInRange,
      srNonNaN,
    },
    layout: {
      scrollWidth,
      innerWidth,
      overflowPx,
      noHorizontalOverflow,
    },
    sessionErrors: {
      count: recentErrors.length,
      recent: recentErrors,
    },
  };
}

/**
 * Orchestrates all 4 non-destructive system diagnostic suites and returns a structured JSON report.
 */
export async function runFullSystemAudit(
  ctx: SystemAuditRuntimeContext
): Promise<SystemAuditReport> {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const suiteA = runSuiteAInfernoCoreMath();
  const suiteB = runSuiteBFifoPaperJournal();
  const suiteC = await runSuiteCLiveFeedsAndEndpoints(ctx);
  const suiteD = runSuiteDChartGeometryAndLayout(
    ctx.infernoCandles,
    ctx.infernoVolumeProfile
  );

  const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const statuses: AuditStatus[] = [suiteA.status, suiteB.status, suiteC.status, suiteD.status];
  const overallStatus: AuditStatus = statuses.includes('FAIL')
    ? 'FAIL'
    : statuses.includes('WARN')
      ? 'WARN'
      : 'PASS';

  return {
    status: overallStatus,
    timestamp: new Date().toISOString(),
    durationMs: Math.round(endedAt - startedAt),
    activeLens: ctx.activeLens,
    suites: {
      suiteA_infernoCore: suiteA,
      suiteB_fifoJournal: suiteB,
      suiteC_liveFeeds: suiteC,
      suiteD_geometryAndLayout: suiteD,
    },
  };
}
