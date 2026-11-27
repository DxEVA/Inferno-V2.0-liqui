import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeConstantValueRebalance,
  computeLatestWilderN,
  computeRMultiple,
  computeWilderNSeries,
  runCraneStrikeBacktest,
  runTurtleSystem2Backtest,
} from './backtestEngine';
import type { Candle, OrderBookSnapshot } from './types';
import {
  armStopLimitOrder,
  cancelPendingOrder,
  computeDisciplineAnalytics,
  createInitialPaperJournalState,
  evaluatePendingStopLimits,
  executeFifoPaperOrder,
  processLiveTrailingStops,
  updateLotTrailingConfig,
  type GateAuditSnapshot,
} from '../services/paperJournal';
import {
  formatTelemetryForMentorPrompt,
  generateOfflineSocraticReply,
  type TutorTelemetryContext,
} from '../services/socraticTutorService';
import { runSuiteAInfernoCoreMath } from '../utils/systemAudit';

function makeDummyAudit(): GateAuditSnapshot {
  return {
    capturedAt: 1_700_000_000_000,
    symbol: 'BTCUSDT',
    interval: '15m',
    direction: 'LONG',
    macroRegimeLabel: 'Risk-On Expansion',
    assetZScore: 1.2,
    hurstAsset: 0.62,
    hurstRegime: 'PERSISTENT_TREND',
    nearestObDistPct: 0.15,
    vpPoc: 100,
    vpVah: 105,
    vpVal: 95,
    gannConfluence: null,
    fundingRate: 0.0001,
    cvd1sUsd: 12_000,
    rrRatio: 3.1,
    verdict: 'EXECUTE',
    vetoedByGate: null,
    gates: [],
  };
}

function makeOrderBook(mid: number, halfSpread: number = 0.05): OrderBookSnapshot {
  const bid = Number((mid - halfSpread).toFixed(4));
  const ask = Number((mid + halfSpread).toFixed(4));
  return {
    symbol: 'BTCUSDT',
    updatedAt: 1_700_000_000_000,
    bestBid: bid,
    bestAsk: ask,
    spreadUsd: halfSpread * 2,
    spreadBps: ((halfSpread * 2) / mid) * 10_000,
    bids: [{ price: bid, quantity: 10, notionalUsd: bid * 10 }],
    asks: [{ price: ask, quantity: 10, notionalUsd: ask * 10 }],
    totalBidNotionalUsd: bid * 10,
    totalAskNotionalUsd: ask * 10,
    imbalance: 0,
    largestBidWall: { price: bid, quantity: 10, notionalUsd: bid * 10 },
    largestAskWall: { price: ask, quantity: 10, notionalUsd: ask * 10 },
  };
}

test('Wilder 20-bar True Range N_t matches recursive formula (19*N_{t-1} + TR_t)/20', () => {
  const candles: Candle[] = [];
  for (let i = 0; i < 25; i++) {
    const openTime = 1_700_000_000_000 + i * 60_000;
    candles.push({
      openTime,
      closeTime: openTime + 59_999,
      isClosed: true,
      open: 100,
      high: i < 20 ? 102 : 106,
      low: 100,
      close: 101,
      volume: 100,
    });
  }
  const series = computeWilderNSeries(candles, 20);
  assert.ok(Number.isNaN(series[18]));
  // First 20 bars all have TR = 2 -> N_19 = 2.0
  assert.equal(Number(series[19].toFixed(6)), 2.0);
  // Bar 20 has TR = max(6, |106-101|=5, |100-101|=1) = 6 -> N_20 = (19*2 + 6)/20 = 2.2
  assert.equal(Number(series[20].toFixed(6)), 2.2);
  const latest = computeLatestWilderN(candles, 20);
  assert.ok(latest !== null && latest > 2.2);
});

test('Standardized RR_gain equals -1.00R on clean stop-out for LONG and SHORT and subtracts fee drag', () => {
  const longStop = computeRMultiple({
    side: 'LONG',
    entryPrice: 100,
    exitPrice: 95,
    initialStopLoss: 95,
    qty: 10,
    feeUsd: 0,
  });
  assert.equal(longStop.grossR, -1);
  assert.equal(longStop.netR, -1);

  const shortStop = computeRMultiple({
    side: 'SHORT',
    entryPrice: 100,
    exitPrice: 105,
    initialStopLoss: 105,
    qty: 10,
    feeUsd: 0,
  });
  assert.equal(shortStop.grossR, -1);
  assert.equal(shortStop.netR, -1);

  // Risk = $5 * 10 = $50. Gross profit = $10 * 10 = $100 (+2.00R). Fee = $5 (-0.10R) -> net = +1.90R.
  const longWin = computeRMultiple({
    side: 'LONG',
    entryPrice: 100,
    exitPrice: 110,
    initialStopLoss: 95,
    qty: 10,
    feeUsd: 5,
  });
  assert.equal(longWin.grossR, 2);
  assert.equal(longWin.netR, 1.9);
  assert.equal(longWin.feeDragR, 0.1);
});

test('Turtle System 2 is strictly zero-lookahead, fills at next open, and supports 4-unit pyramiding + 0.5N SL ratchet', () => {
  const buildSeries = (bar71ClosePerturb: number): Candle[] => {
    const out: Candle[] = [];
    for (let i = 0; i < 140; i++) {
      let open = 100;
      let high = 101;
      let low = 99;
      let close = 100;
      if (i === 70) {
        // 55-bar high breakout on closed bar 70
        open = 100.5;
        high = 104.5;
        low = 100.2;
        close = 104.0;
      } else if (i === 71) {
        // Entry executes strictly at bar 71 open (104.25), regardless of bar 71 close/high
        open = 104.25;
        high = Math.max(106, bar71ClosePerturb + 0.5);
        low = 103.5;
        close = bar71ClosePerturb;
      } else if (i > 71 && i < 105) {
        // Strong trend rally enabling pyramid adds every +0.5N
        const px = 105 + (i - 71) * 0.9;
        open = px - 0.3;
        high = px + 0.6;
        low = px - 0.5;
        close = px;
      } else if (i >= 105) {
        // Reversal triggering 20-bar channel exit or trailing SL
        const px = 135 - (i - 104) * 2.4;
        open = px + 0.4;
        high = px + 0.6;
        low = px - 0.8;
        close = px;
      }
      const openTime = 1_700_000_000_000 + i * 900_000;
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

  const base = runTurtleSystem2Backtest(buildSeries(105.0), {
    takerFeeBps: 5,
    slippageBps: 2,
    pyramiding: false,
  });
  const perturbed = runTurtleSystem2Backtest(buildSeries(109.0), {
    takerFeeBps: 5,
    slippageBps: 2,
    pyramiding: false,
  });

  assert.ok(base.trades.length >= 1);
  assert.equal(base.trades[0].entryIndex, 71);
  assert.equal(perturbed.trades[0].entryIndex, 71);
  assert.equal(base.trades[0].rawEntryPrice, 104.25);
  assert.equal(perturbed.trades[0].rawEntryPrice, 104.25);
  assert.ok(base.metrics.feeDragR > 0);
  assert.ok(base.metrics.grossR > base.metrics.netR);

  // Pyramiding test: up to 4 units & final stop-loss strictly higher than initial stop-loss for LONG
  const pyr = runTurtleSystem2Backtest(buildSeries(105.0), {
    takerFeeBps: 5,
    slippageBps: 2,
    pyramiding: true,
    maxUnits: 4,
  });
  assert.ok(pyr.trades.length >= 1);
  assert.equal(pyr.trades[0].unitsCount, 4);
  assert.ok(
    pyr.trades[0].finalStopLoss > pyr.trades[0].initialStopLoss,
    'Pyramiding must ratchet stop-loss favorably'
  );
});

test('Crane Strike historical replay executes cleanly on 300 bars with finite metrics', () => {
  const candles: Candle[] = [];
  let px = 65_000;
  for (let i = 0; i < 300; i++) {
    const wave = Math.sin(i * 0.17) * 450 + (i % 19 === 0 ? 600 : 0);
    const open = px;
    const close = Math.max(1000, px + wave * 0.35);
    const high = Math.max(open, close) + 180;
    const low = Math.min(open, close) - 180;
    const openTime = 1_700_000_000_000 + i * 900_000;
    candles.push({
      openTime,
      closeTime: openTime + 899_999,
      isClosed: true,
      open,
      high,
      low,
      close,
      volume: 120 + (i % 7) * 25,
      takerBuyVolume: close >= open ? 85 : 40,
    });
    px = close;
  }

  const res = runCraneStrikeBacktest(candles, { takerFeeBps: 5, slippageBps: 2 });
  assert.equal(res.strategy, 'CRANE_STRIKE');
  assert.ok(res.barsEvaluated > 150);
  assert.ok(Number.isFinite(res.metrics.netR));
  assert.ok(Number.isFinite(res.metrics.maxDrawdownR));
});

test('Constant-Value Volatility Harvester math matches exact formulas', () => {
  const plan = computeConstantValueRebalance({
    spotPrice: 100,
    targetValueUsd: 10_000,
    stepPct: 10,
  });

  // Trim up +10%: P = 110, qty to sell = 100 * (0.10 / 1.10) = 9.090909
  assert.equal(plan.trimPrice, 110);
  assert.ok(Math.abs(plan.trimQty - 100 * (0.1 / 1.1)) < 1e-5);
  assert.equal(plan.trimProceedsUsd, 1000);

  // Add down /(1 + 0.10): P = 90.909091, qty to buy = 100 * 0.10 = 10
  assert.ok(Math.abs(plan.addPrice - 100 / 1.1) < 1e-4);
  assert.equal(plan.addQty, 10);

  // Wave profit = c * k^2 / (1 + k) = 10000 * 0.01 / 1.1 = 90.91
  assert.equal(plan.waveProfitUsd, 90.91);

  // 85% drop cushion at k=10%: 19 discrete steps * $909.09 = $17,272.73 (~1.73x target)
  assert.equal(plan.cushionStepsFor85Drop, 19);
  assert.ok(plan.recommendedCushion85Usd > 15_000 && plan.recommendedCushion85Usd < 19_000);
});

test('STOP-LIMIT order arms, enforces trigger + limit guard, and cancels cleanly', () => {
  let state = createInitialPaperJournalState(100_000);
  const armed = armStopLimitOrder(state, {
    symbol: 'BTCUSDT',
    side: 'LONG',
    qty: 1,
    stopTriggerPrice: 105,
    limitPrice: 106,
    currentPrice: 100,
    stopLoss: 98,
    takeProfit: 120,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeDummyAudit(),
    timestamp: 1000,
  });
  state = armed.nextState;
  assert.equal(state.pendingOrders?.length, 1);

  // Below trigger -> must NOT fill
  const t1 = evaluatePendingStopLimits(state, {
    symbol: 'BTCUSDT',
    livePrice: 104,
    orderBook: makeOrderBook(104),
    timestamp: 2000,
  });
  assert.equal(t1.changed, false);
  assert.equal(t1.nextState.openLots.length, 0);

  // Gapped ABOVE limit price (107 > 106) -> must NOT fill!
  const t2 = evaluatePendingStopLimits(state, {
    symbol: 'BTCUSDT',
    livePrice: 107,
    orderBook: makeOrderBook(107),
    timestamp: 3000,
  });
  assert.equal(t2.changed, false);
  assert.equal(t2.nextState.openLots.length, 0);

  // Inside trigger..limit (105.5) -> FILLS cleanly!
  const t3 = evaluatePendingStopLimits(state, {
    symbol: 'BTCUSDT',
    livePrice: 105.5,
    orderBook: makeOrderBook(105.5),
    timestamp: 4000,
  });
  assert.equal(t3.changed, true);
  assert.equal(t3.filledOrderIds.length, 1);
  assert.equal(t3.nextState.openLots.length, 1);
  assert.equal(t3.nextState.pendingOrders?.length, 0);
  assert.equal(t3.nextState.openLots[0].initialStopLoss, 98);

  // Cancel test
  const armed2 = armStopLimitOrder(t3.nextState, {
    symbol: 'BTCUSDT',
    side: 'SHORT',
    qty: 1,
    stopTriggerPrice: 95,
    limitPrice: 94,
    currentPrice: 100,
    stopLoss: 102,
    takeProfit: 85,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeDummyAudit(),
    timestamp: 5000,
  });
  const cancelled = cancelPendingOrder(armed2.nextState, armed2.order.id);
  assert.equal(cancelled.pendingOrders?.length, 0);
});

test('Trailing Stop (2N VOL) ratchets strictly favorably, never widens, and auto-flattens on hit with exact R-multiples', () => {
  let state = createInitialPaperJournalState(100_000);
  const open = executeFifoPaperOrder(state, {
    symbol: 'BTCUSDT',
    side: 'LONG',
    qty: 2,
    orderType: 'LIMIT_MAKER',
    referencePrice: 100,
    orderBook: makeOrderBook(100, 0.05),
    stopLoss: 95,
    takeProfit: 120,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeDummyAudit(),
    timestamp: 1000,
  });
  state = open.nextState;
  const lotId = state.openLots[0].id;

  // Enable 2N VOL trailing with Wilder N = 2.5 => trailDist = 5.0 => initial trail SL at 95.0
  state = updateLotTrailingConfig(state, {
    lotId,
    mode: 'VOL_2N',
    currentPrice: 100,
    wilderN: 2.5,
  });
  assert.equal(state.openLots[0].trailingStopPrice, 95);

  // Price rallies to 112 => trail SL ratchets strictly up to 112 - 5 = 107
  const up = processLiveTrailingStops(state, {
    symbol: 'BTCUSDT',
    livePrice: 112,
    wilderN: 2.5,
    orderBook: makeOrderBook(112, 0.05),
    timestamp: 2000,
  });
  assert.equal(up.changed, true);
  assert.equal(up.triggeredLotIds.length, 0);
  assert.equal(up.nextState.openLots[0].trailingStopPrice, 107);

  // Price pulls back to 109 and N widens to 4.0 => stop MUST NEVER widen (stays 107!)
  const pullback = processLiveTrailingStops(up.nextState, {
    symbol: 'BTCUSDT',
    livePrice: 109,
    wilderN: 4.0,
    orderBook: makeOrderBook(109, 0.05),
    timestamp: 3000,
  });
  assert.equal(pullback.nextState.openLots[0].trailingStopPrice, 107);
  assert.equal(pullback.triggeredLotIds.length, 0);

  // Price hits 106.5 <= 107 => auto-flattens at market + half-spread slippage + taker fee!
  const hit = processLiveTrailingStops(pullback.nextState, {
    symbol: 'BTCUSDT',
    livePrice: 106.5,
    wilderN: 2.5,
    orderBook: makeOrderBook(106.5, 0.05),
    timestamp: 4000,
  });
  assert.equal(hit.triggeredLotIds.length, 1);
  assert.equal(hit.nextState.openLots.length, 0);
  assert.equal(hit.nextState.closedTrades.length, 1);
  const closed = hit.nextState.closedTrades[0];
  assert.equal(closed.initialStopLoss, 95);
  assert.ok(closed.grossR !== null && closed.grossR! > 1.2);
  assert.ok(closed.netR !== null && closed.netR! < closed.grossR!);

  const analytics = computeDisciplineAnalytics(hit.nextState.closedTrades);
  assert.equal(analytics.rScoredCount, 1);
  assert.equal(analytics.topTradeOutlierPct, 100);
  assert.ok(analytics.totalNetR > 1.2);
  assert.ok(analytics.totalFeeDragR > 0);
});

test('Tutor telemetry bridge formats ledgerStats and lastBacktestSummary in plain English and Suite A audit passes', () => {
  const ctx: TutorTelemetryContext = {
    activeLens: 'inferno-desk',
    executionDeskStatus: 'SYNCED',
    synced: true,
    candleCount: 1000,
    macroRegime: 'Risk-On Expansion',
    tier1ZScores: [],
    tier2ZScores: [],
    symbol: 'BTCUSDT',
    interval: '15m',
    htfInterval: '1h',
    direction: 'LONG',
    livePrice: 95_000,
    hurstAsset: 0.61,
    hurstRegime: 'PERSISTENT_TREND',
    hurstRatio: 0.54,
    volatilityZScore: 1.1,
    absorptionIndex: 0.8,
    cvdScore: 72,
    nearestObDistPct: 0.25,
    nearestGannLevel: null,
    vpPosition: { vah: 96_000, poc: 94_800, val: 93_500 },
    vpDistancesPct: { pocPct: -0.21, vahPct: 1.05, valPct: -1.58 },
    spreadBps: 0.12,
    fundingRatePct: 0.01,
    cvd1sUsd: 42_000,
    verdict: 'EXECUTE',
    craneState: 'ARMED',
    craneScore: 78,
    vetoedByGate: null,
    rrRatio: 3.2,
    stopLoss: 94_000,
    targetPrice: 98_200,
    gates: [],
    recentFills: [],
    ledgerStats: {
      totalClosedCount: 4,
      rScoredCount: 4,
      netR: 5.4,
      grossR: 6.2,
      maxDrawdownR: 1.4,
      topTradeOutlierPct: 62.5,
      feeDragUsd: 48.2,
      feeDragR: 0.8,
    },
    lastBacktestSummary: {
      strategy: 'TURTLE_SYS_2',
      symbol: 'BTCUSDT',
      interval: '15m',
      barsEvaluated: 939,
      tradesCount: 12,
      winRatePct: 41.7,
      grossR: 8.5,
      netR: 6.9,
      feeDragR: 1.6,
      feeDragUsd: 1620,
      maxDrawdownR: 3.1,
      outlierSharePct: 58.0,
      pyramiding: true,
    },
  };

  const formatted = formatTelemetryForMentorPrompt(ctx);
  assert.ok(formatted.includes('FIFO Ledger R-Multiple Audit'));
  assert.ok(formatted.includes('+5.40R'));
  assert.ok(formatted.includes('Latest Local Zero-Lookahead Backtest'));
  assert.ok(formatted.includes('Turtle System 2 (4-unit pyramiding)'));
  assert.ok(!formatted.includes('topTradeOutlierPct'));
  assert.ok(!formatted.includes('lastBacktestSummary'));

  const reply = generateOfflineSocraticReply('Audit my Turtle backtest outlier dependence', ctx);
  assert.ok(reply.includes('+6.90R net'));
  assert.ok(reply.includes('58%'));
  assert.ok(reply.endsWith('?'));

  // Verify Suite A System Audit passes including the new turtleSys2ZeroLookaheadAndRMultiple check
  const suiteA = runSuiteAInfernoCoreMath();
  const turtleCheck = suiteA.checks.find(
    (c) => c.name === 'turtleSys2ZeroLookaheadAndRMultiple'
  );
  assert.ok(turtleCheck, 'Suite A must contain turtleSys2ZeroLookaheadAndRMultiple check');
  assert.equal(turtleCheck.passed, true);
  assert.equal(suiteA.status, 'PASS');
});
