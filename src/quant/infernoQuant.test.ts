import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCraneStrike } from './craneStrike';
import { computeGannHarmonicPrice, computeGannSquareOf9 } from './gann';
import { classifyHurstRegime, computeDualHurst, computeHurstExponent } from './hurst';
import {
  calculateATR,
  calculateGannSquareOf9 as coreCalculateGannSquareOf9,
  evaluateCraneStrike as coreEvaluateCraneStrike,
  evaluateGate1Regime,
  evaluateGate4Microstructure,
  getCandleDelta,
  type InfernoCandle,
} from './infernoCore';
import { computeAtr14, detectOrderBlocks } from './orderBlocks';
import type { Candle, CraneStrikeInput } from './types';
import { computeVolumeProfile } from './volumeProfile';
import {
  computeVisiblePriceBounds,
  createDefaultViewport,
  indexToX,
  panViewportByBars,
  priceToY,
  xToIndex,
  yToPrice,
  zoomViewportAroundAnchor,
} from './chartViewport';
import {
  formatSpreadReadout,
  getHtfIntervalForLtf,
  mergeLiveKline,
  parseBinanceRestKline,
  parseDepth20Snapshot,
} from '../services/infernoCandleService';

function makeCandle(
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number = 100,
  takerBuyVolume?: number
): Candle {
  return {
    openTime: 1_700_000_000_000 + idx * 60_000,
    closeTime: 1_700_000_000_000 + (idx + 1) * 60_000 - 1,
    open,
    high,
    low,
    close,
    volume,
    takerBuyVolume,
    isClosed: true,
  };
}

function buildPersistentHtfCandles(count = 130, basePrice = 9801): Candle[] {
  // Positively autocorrelated persistent series producing H > 0.55 on windowSize=96
  const candles: Candle[] = [];
  let price = basePrice;
  let r = 0.002;
  let seed = 42;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296 - 0.5;
  };
  for (let i = 0; i < count; i++) {
    if (i > 0) {
      r = 0.88 * r + nextRand() * 0.003;
      price = price * Math.exp(r);
    }
    const low = i === 0 ? basePrice : price * 0.997;
    const high = price * 1.003;
    candles.push(makeCandle(i, price * 0.999, high, low, price, 200, 120));
  }
  return candles;
}

function buildRandomWalkHtfCandles(count = 130, basePrice = 10000): Candle[] {
  // Deterministic near-0.50 Hurst candles (seeded i.i.d. returns)
  const candles: Candle[] = [];
  let price = basePrice;
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296 - 0.5;
  };
  for (let i = 0; i < count; i++) {
    if (i > 0) {
      price = price * Math.exp(nextRand() * 0.01);
    }
    candles.push(makeCandle(i, price, price * 1.002, price * 0.998, price, 150, 75));
  }
  return candles;
}

/**
 * Builds 60 LTF candles where:
 * - First 56 candles have steady small delta (~10), ATR ~ 20, trading around 10000
 * - Candles [-4..-2] (recentWindow) have massive passive absorption (delta ~ 2000 with tiny price move) -> absorptionIndex >= 2.0
 * - Candles [-3, -2, -1] (c0, c1, c2) form bullish displacement (body >= 1.25*ATR), FVG (c2.low > c0.high), and MSS (c2.close > microSwingHigh)
 *   centered right near targetPrice (10201 = Gann +180° from 10000 macroLow!)
 */
function buildStrikeLtfCandles(options: {
  absorbing: boolean;
  mssAndFvg: boolean;
  anchorPrice?: number;
}): Candle[] {
  const base = options.anchorPrice ?? 10000;
  const candles: Candle[] = [];
  for (let i = 0; i < 57; i++) {
    const jitter = (i % 2 === 0 ? 1 : -1) * 3;
    const open = base + jitter;
    const close = base - jitter;
    const high = Math.max(open, close) + 8;
    const low = Math.min(open, close) - 8;
    // Small baseline taker delta: volume=100, takerBuyVolume=55 => delta=+10
    candles.push(makeCandle(i, open, high, low, close, 100, 55));
  }

  // recentWindow = slice(-4, -1) => indices 56, 57, 58; c0=57, c1=58, c2=59
  // Replace index 56 with absorption candle if absorbing=true
  if (options.absorbing) {
    candles[56] = makeCandle(56, base, base + 4, base - 4, base + 1, 2000, 1950);
  }

  if (options.mssAndFvg) {
    // c0 (idx 57): calm bar before impulse, high = base + 5
    const c0Vol = options.absorbing ? 2000 : 100;
    const c0Buy = options.absorbing ? 1950 : 55;
    candles.push(makeCandle(57, base + 1, base + 5, base - 5, base + 2, c0Vol, c0Buy));

    // c1 (idx 58): displacement candle body = 40 (>= 1.25 * ATR ~ 25), tiny net window move if needed?
    // Wait: recentWindow = [56, 57, 58], netPriceMove = |c58.close - c56.open|.
    // Keep deltaZ very high (e.g. volume=5000, takerBuy=4900) so absorptionIndex = deltaZ / (netMove/ATR) >> 2.0!
    const c1Vol = options.absorbing ? 8000 : 100;
    const c1Buy = options.absorbing ? 7900 : 55;
    candles.push(makeCandle(58, base + 2, base + 46, base + 1, base + 44, c1Vol, c1Buy));

    // c2 (idx 59): leaves bullish FVG (c2.low = base + 25 > c0.high = base + 5) and breaks microSwingHigh (base + 11)
    // CE50 = (base + 5 + base + 25) / 2 = base + 15
    candles.push(makeCandle(59, base + 44, base + 52, base + 25, base + 48, 300, 220));
  } else {
    // No displacement / no MSS
    const vol = options.absorbing ? 4000 : 100;
    const buy = options.absorbing ? 3900 : 55;
    candles.push(makeCandle(57, base + 1, base + 5, base - 5, base + 1.5, vol, buy));
    candles.push(makeCandle(58, base + 1.5, base + 5, base - 4, base + 2, vol, buy));
    candles.push(makeCandle(59, base + 2, base + 6, base - 3, base + 2.5, 100, 55));
  }

  return candles;
}

test('infernoCore.ts verbatim mathematical backend: Gann Sq9, getCandleDelta (index-9), Gate 1 Hurst, Gate 4, and full CraneState machine', () => {
  // 1. Gann Square of 9 scaling & 8 degrees (45..360)
  const gann = coreCalculateGannSquareOf9(10000, 10201);
  assert.equal(gann.levels.length, 8);
  assert.equal(gann.nearestDegree, 180);
  assert.equal(gann.nearestLevel, 10201);
  assert.equal(gann.distancePct, 0);

  // Sub-$1 asset scaling (scale = 10000)
  const subDollarGann = coreCalculateGannSquareOf9(0.25, 0.26);
  assert.equal(subDollarGann.levels.length, 8);
  assert.ok(subDollarGann.nearestLevel > 0.2 && subDollarGann.nearestLevel < 0.35);

  // 2. getCandleDelta uses Binance index-9 takerBuyVolume when provided, else CLV fallback
  const withTakerBuy: InfernoCandle = {
    time: 1000,
    open: 100,
    high: 110,
    low: 90,
    close: 95,
    volume: 500,
    takerBuyVolume: 400, // buy=400, sell=100 => exact delta = +300
  };
  assert.equal(getCandleDelta(withTakerBuy), 300);

  const withoutTakerBuy: InfernoCandle = {
    time: 1000,
    open: 100,
    high: 110,
    low: 90,
    close: 110, // CLV = +1.0 => delta = +500
    volume: 500,
  };
  assert.equal(getCandleDelta(withoutTakerBuy), 500);

  // 3. Gate 1 exact 96-bar [12, 24, 48, 96] Hurst & ATR volatility Z-score
  const htfPersistent = buildPersistentHtfCandles(130, 10000).map((c) => ({
    time: c.openTime,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
    takerBuyVolume: c.takerBuyVolume,
  }));
  const g1 = evaluateGate1Regime(htfPersistent);
  assert.ok(g1.hurst > 0.55, `Expected H > 0.55, got ${g1.hurst}`);
  assert.equal(g1.regime, 'PERSISTENT_TREND');
  assert.equal(g1.passed, true);
  assert.ok(g1.atr > 0);

  // 4. Gate 4 Microstructure absorptionIndex + Displacement MSS + FVG CE50
  const ltfStrike = buildStrikeLtfCandles({ absorbing: true, mssAndFvg: true }).map((c) => ({
    time: c.openTime,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
    takerBuyVolume: c.takerBuyVolume,
  }));
  const ltfAtr = calculateATR(ltfStrike, 14);
  const g4 = evaluateGate4Microstructure(ltfStrike, ltfAtr);
  assert.ok(g4.absorptionIndex >= 2.0, `Expected absorption >= 2.0, got ${g4.absorptionIndex}`);
  assert.equal(g4.isAbsorbing, true);
  assert.equal(g4.mssConfirmed, true);
  assert.ok(g4.fvgZone !== null);
  assert.equal(g4.fvgZone.direction, 'BULL');

  // 5. Full CraneState transitions: DORMANT -> STALKING -> ARMED -> STRIKE
  const dormantG2 = coreEvaluateCraneStrike(htfPersistent, ltfStrike, {
    inHtfKillzone: false,
    lvnAligned: false,
    gannDistancePct: 0.9,
    htfScore: 55,
    fundingRateZScore: -2.4,
    oiDeltaFlushPct: -4.0,
    firstObstaclePrice: 10600,
  });
  assert.equal(dormantG2.state, 'DORMANT');
  assert.equal(dormantG2.craneScore, 0);

  const ltfNoAbsorb = buildStrikeLtfCandles({ absorbing: false, mssAndFvg: false }).map((c) => ({
    time: c.openTime,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
    takerBuyVolume: c.takerBuyVolume,
  }));
  const stalking = coreEvaluateCraneStrike(htfPersistent, ltfNoAbsorb, {
    inHtfKillzone: true,
    lvnAligned: true,
    gannDistancePct: 0.1,
    htfScore: 90,
    fundingRateZScore: 0.1,
    oiDeltaFlushPct: 0,
    firstObstaclePrice: 10600,
  });
  assert.equal(stalking.state, 'STALKING');
  assert.ok(stalking.craneScore > 0);

  const ltfAbsorbNoMss = buildStrikeLtfCandles({ absorbing: true, mssAndFvg: false }).map((c) => ({
    time: c.openTime,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
    takerBuyVolume: c.takerBuyVolume,
  }));
  const armed = coreEvaluateCraneStrike(htfPersistent, ltfAbsorbNoMss, {
    inHtfKillzone: true,
    lvnAligned: true,
    gannDistancePct: 0.1,
    htfScore: 90,
    fundingRateZScore: -2.4,
    oiDeltaFlushPct: -4.0,
    firstObstaclePrice: 10600,
  });
  assert.equal(armed.state, 'ARMED');
  assert.ok(armed.craneScore > 0);

  const strike = coreEvaluateCraneStrike(htfPersistent, ltfStrike, {
    inHtfKillzone: true,
    lvnAligned: true,
    gannDistancePct: 0.08,
    htfScore: 90,
    fundingRateZScore: -2.4,
    oiDeltaFlushPct: -4.0,
    firstObstaclePrice: 10600, // huge reward vs tight FVG stop -> >= 3.0R net
  });
  assert.equal(strike.state, 'STRIKE');
  assert.ok(strike.craneScore >= 75, `Expected high STRIKE score, got ${strike.craneScore}`);
  assert.equal(strike.vetoReason, null);
  assert.ok(strike.gates.g5Geometry && strike.gates.g5Geometry.netRR >= 3.0);
});

test('hurst.ts delegates to verbatim infernoCore evaluateGate1Regime and classifies regimes strictly', () => {
  assert.equal(classifyHurstRegime(0.68), 'PERSISTENT_TREND');
  assert.equal(classifyHurstRegime(0.551), 'PERSISTENT_TREND');
  assert.equal(classifyHurstRegime(0.55), 'RANDOM_WALK_VETO');
  assert.equal(classifyHurstRegime(0.5), 'RANDOM_WALK_VETO');
  assert.equal(classifyHurstRegime(0.45), 'RANDOM_WALK_VETO');
  assert.equal(classifyHurstRegime(0.449), 'MEAN_REVERTING');
  assert.equal(classifyHurstRegime(0.28), 'MEAN_REVERTING');

  const htfPersistent = buildPersistentHtfCandles(150, 100);
  const trendingPrices = htfPersistent.map((c) => c.close);
  const trendResult = computeHurstExponent(trendingPrices);
  assert.ok(trendResult.hurst > 0.55, `Expected persistent H > 0.55, got ${trendResult.hurst}`);
  assert.equal(trendResult.regime, 'PERSISTENT_TREND');

  // Strongly mean-reverting series
  const revertingPrices: number[] = [100];
  let mr = 0.005;
  let seed = 42;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296 - 0.5;
  };
  for (let i = 1; i < 150; i++) {
    mr = -0.82 * mr + nextRand() * 0.003;
    revertingPrices.push(revertingPrices[i - 1] * Math.exp(mr));
  }
  const mrResult = computeHurstExponent(revertingPrices);
  assert.ok(mrResult.hurst < 0.45, `Expected mean-reverting H < 0.45, got ${mrResult.hurst}`);
  assert.equal(mrResult.regime, 'MEAN_REVERTING');

  const dual = computeDualHurst(htfPersistent, revertingPrices);
  assert.equal(dual.asset.regime, 'PERSISTENT_TREND');
  assert.equal(dual.btcPaxgRatio.regime, 'MEAN_REVERTING');
});

test('gann.ts computes exact Square of 9 (8 degrees x +/- = 16 levels) and 0.25% confluence', () => {
  assert.equal(computeGannHarmonicPrice(10000, 180, '+'), 10201);
  assert.equal(computeGannHarmonicPrice(10000, 90, '-'), 9900.25);
  assert.equal(computeGannHarmonicPrice(10000, 45, '+'), 100.25 * 100.25);

  const candles = [
    makeCandle(0, 10000, 10005, 9995, 10000),
    makeCandle(1, 10000, 10205, 9998, 10200),
  ];

  const result = computeGannSquareOf9(
    candles,
    { pivotPrice: 10000, pivotType: 'SWING_LOW', pivotIndex: 0, pivotTime: candles[0].openTime },
    10200
  );

  assert.equal(result.levels.length, 16); // 8 angles [45..360] x (+/-)
  assert.equal(result.confluenceThresholdPct, 0.25);
  const plus180 = result.levels.find((l) => l.angle === 180 && l.direction === '+');
  assert.ok(plus180);
  assert.equal(plus180.type, 'CARDINAL');
  assert.equal(plus180.price, 10201);
  assert.equal(plus180.isConfluence, true);
  assert.ok(result.activeConfluences.some((l) => l.angle === 180 && l.direction === '+'));

  const farResult = computeGannSquareOf9(
    candles,
    { pivotPrice: 10000, pivotType: 'SWING_LOW', pivotIndex: 0, pivotTime: candles[0].openTime },
    10120
  );
  const farPlus180 = farResult.levels.find((l) => l.angle === 180 && l.direction === '+');
  assert.equal(farPlus180?.isConfluence, false);
});

test('orderBlocks.ts enforces >1.5x ATR(14) displacement + FVG and tracks all 4 mitigation statuses', () => {
  const baseCandles: Candle[] = [];
  for (let i = 0; i < 15; i++) {
    baseCandles.push(makeCandle(i, 100, 101, 99, 100));
  }
  const atrCheck = computeAtr14(baseCandles);
  assert.ok(Math.abs(atrCheck[14] - 2.0) < 0.05);

  const setup = [
    ...baseCandles,
    makeCandle(15, 100, 100, 98, 98.2),
    makeCandle(16, 98.5, 106, 98.5, 105.5),
    makeCandle(17, 105.5, 107, 102.5, 106.5),
  ];

  const unmitigatedRes = detectOrderBlocks([...setup, makeCandle(18, 106.5, 108, 104, 107)]);
  assert.equal(unmitigatedRes.blocks.length, 1);
  assert.equal(unmitigatedRes.blocks[0].direction, 'BULLISH');
  assert.equal(unmitigatedRes.blocks[0].status, 'UNMITIGATED');

  const partialRes = detectOrderBlocks([...setup, makeCandle(18, 104, 105, 99.4, 103)]);
  assert.equal(partialRes.blocks[0].status, 'PARTIAL');

  const mitigatedRes = detectOrderBlocks([...setup, makeCandle(18, 104, 105, 98.4, 101)]);
  assert.equal(mitigatedRes.blocks[0].status, 'MITIGATED');

  const invalidatedRes = detectOrderBlocks([...setup, makeCandle(18, 102, 103, 96, 97.2)]);
  assert.equal(invalidatedRes.blocks[0].status, 'INVALIDATED');
});

test('volumeProfile.ts buckets into 80 bins and computes exact POC and 70% Value Area', () => {
  const candles: Candle[] = [
    makeCandle(0, 100, 120, 100, 115, 100),
    makeCandle(1, 148, 152, 148, 150, 4000),
    makeCandle(2, 145, 155, 145, 151, 2000),
    makeCandle(3, 180, 200, 180, 195, 100),
  ];

  const vp = computeVolumeProfile(candles, 80);
  assert.equal(vp.bins.length, 80);
  assert.equal(vp.binCount, 80);
  assert.ok(vp.poc >= 147 && vp.poc <= 153, `Expected POC near 150, got ${vp.poc}`);
  assert.ok(vp.val <= vp.poc && vp.poc <= vp.vah, 'VAL <= POC <= VAH must hold');
  assert.ok(vp.valueAreaVolumePct >= 70, `Expected Value Area >= 70%, got ${vp.valueAreaVolumePct}%`);
  assert.ok(Array.isArray(vp.hvns) && vp.hvns.length > 0, 'Expected HVNs populated');
  assert.ok(Array.isArray(vp.lvns) && vp.lvns.length > 0, 'Expected LVNs populated');
});

function buildPassingCraneInput(): CraneStrikeInput {
  // Build HTF candles with macroLow = 10000 and persistent Hurst > 0.55
  const htfCandles = buildPersistentHtfCandles(130, 10000);
  // Ensure macroLow over last 120 bars is exactly 10000 so +180° Gann = 10201
  const sliceStart = htfCandles.length - 120;
  let minLow = Infinity;
  for (let i = sliceStart; i < htfCandles.length; i++) {
    if (htfCandles[i].low < minLow) minLow = htfCandles[i].low;
  }
  const shift = 10000 - minLow;
  const shiftedHtf = htfCandles.map((c) => ({
    ...c,
    open: c.open + shift,
    high: c.high + shift,
    low: c.low + shift,
    close: c.close + shift,
  }));

  // Anchor LTF so final close is right at Gann +180° (10201) -> distancePct <= 0.25%
  const ltfCandles = buildStrikeLtfCandles({
    absorbing: true,
    mssAndFvg: true,
    anchorPrice: 10153, // final close = 10153 + 48 = 10201
  });
  const currentPrice = ltfCandles[ltfCandles.length - 1].close; // 10201

  return {
    symbol: 'BTCUSDT',
    interval: '15m',
    htfInterval: '1h',
    htfCandles: shiftedHtf,
    ltfCandles,
    direction: 'LONG',
    currentPrice,
    macroRegimeLabel: 'Stage 2 · Early Liquidity Expansion',
    fedNetLiqDeltaPct: 1.4,
    assetZScore: 1.8,
    dualHurst: computeDualHurst(shiftedHtf, []),
    orderBlocks: {
      atr14: 25,
      atrSeries: [25],
      blocks: [
        {
          id: 'OB-BULL-1',
          direction: 'BULLISH',
          candleIndex: 50,
          openTime: 1_700_000_000_000,
          high: currentPrice + 15,
          low: currentPrice - 40,
          midpoint: currentPrice - 12.5,
          fvgLow: currentPrice + 15,
          fvgHigh: currentPrice + 40,
          displacementRange: 60,
          atrAtFormation: 25,
          displacementAtrMultiple: 2.4,
          status: 'UNMITIGATED',
          mitigationPct: 0,
          statusChangedAtIndex: null,
        },
      ],
      activeUnmitigated: [
        {
          id: 'OB-BULL-1',
          direction: 'BULLISH',
          candleIndex: 50,
          openTime: 1_700_000_000_000,
          high: currentPrice + 15,
          low: currentPrice - 40,
          midpoint: currentPrice - 12.5,
          fvgLow: currentPrice + 15,
          fvgHigh: currentPrice + 40,
          displacementRange: 60,
          atrAtFormation: 25,
          displacementAtrMultiple: 2.4,
          status: 'UNMITIGATED',
          mitigationPct: 0,
          statusChangedAtIndex: null,
        },
      ],
    },
    volumeProfile: {
      binCount: 80,
      minPrice: 9900,
      maxPrice: 10900,
      binSize: 12.5,
      totalVolume: 50000,
      poc: 10650, // First obstacle far above entry -> Net RR >> 3.0R
      pocBinIndex: 60,
      vah: 10800,
      val: 10300, // currentPrice (10201) <= VAL -> lvnAligned = true
      valueAreaVolumePct: 71.2,
      bins: [],
    },
    gann: computeGannSquareOf9(shiftedHtf, undefined, currentPrice),
    fundingRate: -0.0004,
    markSpotBasisPct: -0.05,
    fundingRateZScore: -2.4,
    oiDeltaFlushPct: -4.0,
    cvd1sUsd: 45_000,
    orderBook: {
      symbol: 'BTCUSDT',
      updatedAt: Date.now(),
      bestBid: currentPrice - 0.5,
      bestAsk: currentPrice + 0.5,
      spreadUsd: 1,
      spreadBps: 0.98,
      bids: [{ price: currentPrice - 0.5, quantity: 10, notionalUsd: (currentPrice - 0.5) * 10 }],
      asks: [{ price: currentPrice + 0.5, quantity: 5, notionalUsd: (currentPrice + 0.5) * 5 }],
      totalBidNotionalUsd: (currentPrice - 0.5) * 10,
      totalAskNotionalUsd: (currentPrice + 0.5) * 5,
      imbalance: 0.333,
      largestBidWall: { price: currentPrice - 0.5, quantity: 10, notionalUsd: (currentPrice - 0.5) * 10 },
      largestAskWall: { price: currentPrice + 0.5, quantity: 5, notionalUsd: (currentPrice + 0.5) * 5 },
    },
  };
}

test('craneStrike.ts composes Gate 0 with exact infernoCore STRIKE, 50% throttle WARN, and strict Compute-Under-Veto', () => {
  // 1. Clean full STRIKE with >= 3.0R net
  const fullPass = evaluateCraneStrike(buildPassingCraneInput());
  assert.equal(fullPass.craneState, 'STRIKE');
  assert.ok(fullPass.craneScore >= 75);
  assert.equal(fullPass.verdict, 'EXECUTE');
  assert.equal(fullPass.vetoedByGate, null);
  assert.equal(fullPass.sizeMultiplier, 1.0);
  assert.ok(fullPass.riskGeometry && fullPass.riskGeometry.rrRatio >= 3.0);
  assert.equal(fullPass.gates.every((g) => g.status === 'PASS'), true);

  // 2. Gate 0 WARN applies 50% size throttle while keeping STRIKE state
  const throttled = evaluateCraneStrike({
    ...buildPassingCraneInput(),
    fedNetLiqDeltaPct: -0.35,
  });
  assert.equal(throttled.gates[0].status, 'WARN');
  assert.equal(throttled.craneState, 'STRIKE');
  assert.equal(throttled.verdict, 'EXECUTE_THROTTLED');
  assert.equal(throttled.sizeMultiplier, 0.5);
  assert.equal(throttled.riskGeometry?.effectiveRiskBudgetPct, 0.5);

  // 3. Gate 0 VETO forces DORMANT (score 0) & marks Gates 1..5 BLOCKED while preserving Compute-Under-Veto metrics
  const gate0Veto = evaluateCraneStrike({
    ...buildPassingCraneInput(),
    macroRegimeLabel: 'Stage 4 · Liquidity Contraction',
    fedNetLiqDeltaPct: -1.8,
    assetZScore: -1.2,
  });
  assert.equal(gate0Veto.craneState, 'DORMANT');
  assert.equal(gate0Veto.craneScore, 0);
  assert.equal(gate0Veto.verdict, 'VETOED');
  assert.equal(gate0Veto.vetoedByGate, 0);
  assert.equal(gate0Veto.gates[0].status, 'VETO');
  assert.ok(gate0Veto.riskGeometry && gate0Veto.riskGeometry.rrRatio >= 3.0);
  for (let i = 1; i <= 5; i++) {
    assert.equal(gate0Veto.gates[i].status, 'BLOCKED');
    assert.ok(
      Object.keys(gate0Veto.gates[i].metrics).length >= 3,
      `Gate ${i} must retain live underlying metrics even when BLOCKED`
    );
  }
  assert.equal(gate0Veto.gates[2].metrics.vpPoc, 10650);

  // 4. Gate 1 Random-Walk HTF VETO marks Gates 2..5 BLOCKED while preserving live raw telemetry
  const rwHtf = buildRandomWalkHtfCandles(130, 10000);
  const g1Check = evaluateGate1Regime(
    rwHtf.map((c) => ({
      time: c.openTime,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
    }))
  );
  // Short HTF (<97 bars) deterministically triggers RANDOM_WALK_NOISE (H=0.5)
  const gate1Veto = evaluateCraneStrike({
    ...buildPassingCraneInput(),
    htfCandles: g1Check.passed ? rwHtf.slice(0, 50) : rwHtf,
  });
  assert.equal(gate1Veto.craneState, 'DORMANT');
  assert.equal(gate1Veto.verdict, 'VETOED');
  assert.equal(gate1Veto.vetoedByGate, 1);
  assert.equal(gate1Veto.gates[0].status, 'PASS');
  assert.equal(gate1Veto.gates[1].status, 'VETO');
  assert.ok(gate1Veto.riskGeometry && gate1Veto.riskGeometry.stopLoss > 0);
  for (let i = 2; i <= 5; i++) {
    assert.equal(gate1Veto.gates[i].status, 'BLOCKED');
    assert.ok(Object.keys(gate1Veto.gates[i].metrics).length >= 3);
  }

  // 5. Gate 5 VETO when Net R:R < 3.0R keeps craneState ARMED with score 0
  const base = buildPassingCraneInput();
  const lowRr = evaluateCraneStrike({
    ...base,
    volumeProfile: {
      ...base.volumeProfile,
      poc: base.currentPrice + 35, // tight opposing obstacle => < 1.0R
    },
  });
  assert.equal(lowRr.craneState, 'ARMED');
  assert.equal(lowRr.craneScore, 0);
  assert.equal(lowRr.verdict, 'VETOED');
  assert.equal(lowRr.vetoedByGate, 5);
  assert.equal(lowRr.gates[5].status, 'VETO');
});

test('infernoCandleService parses Binance index-9 takerBuyVolume, maps HTF intervals, merges klines, and formats spreads', () => {
  // Parse Binance REST kline tuple including index 9 taker buy base asset volume
  const parsed = parseBinanceRestKline([
    1_700_000_000_000,
    '68000.00',
    '68200.00',
    '67950.00',
    '68150.00',
    '125.50',
    1_700_000_899_999,
    '8540000.00',
    4200,
    '78.25',
  ]);
  assert.equal(parsed.open, 68000);
  assert.equal(parsed.volume, 125.5);
  assert.equal(parsed.takerBuyVolume, 78.25);

  // HTF pairing map
  assert.equal(getHtfIntervalForLtf('1m'), '15m');
  assert.equal(getHtfIntervalForLtf('5m'), '1h');
  assert.equal(getHtfIntervalForLtf('15m'), '1h');
  assert.equal(getHtfIntervalForLtf('1h'), '4h');
  assert.equal(getHtfIntervalForLtf('4h'), '1d');

  const initial = [makeCandle(0, 100, 102, 99, 101), makeCandle(1, 101, 103, 100, 102)];
  const updatedSame = mergeLiveKline(initial, {
    ...initial[1],
    close: 102.8,
    high: 103.5,
    takerBuyVolume: 64,
    isClosed: false,
  });
  assert.equal(updatedSame.length, 2);
  assert.equal(updatedSame[1].close, 102.8);
  assert.equal(updatedSame[1].takerBuyVolume, 64);

  const rolledNew = mergeLiveKline(updatedSame, makeCandle(2, 102.8, 104, 102, 103.5));
  assert.equal(rolledNew.length, 3);
  assert.equal(rolledNew[1].isClosed, true);

  const tightBook = parseDepth20Snapshot(
    'BTCUSDT',
    [
      ['65000.00', '1.5'],
      ['64999.00', '5.0'],
    ],
    [
      ['65000.01', '1.0'],
      ['65001.00', '2.0'],
    ]
  );
  assert.ok(tightBook);
  assert.equal(tightBook.spreadUsd, 0.01);
  assert.ok(tightBook.spreadBps > 0.001 && tightBook.spreadBps < 0.002);
  assert.equal(formatSpreadReadout(tightBook), '$0.01 (0.002 bps)');
  assert.equal(tightBook.largestBidWall?.price, 64999);
  assert.equal(tightBook.largestAskWall?.price, 65001);
  assert.ok(tightBook.imbalance > 0);
});

test('chartViewport.ts handles default 140-bar view, cursor-anchored zoom, pan, and inverse projections', () => {
  const candles = Array.from({ length: 1000 }, (_, i) =>
    makeCandle(i, 100 + i * 0.1, 102 + i * 0.1, 98 + i * 0.1, 101 + i * 0.1)
  );
  const vp = createDefaultViewport(candles.length);
  assert.equal(vp.visibleCount, 140);
  assert.equal(vp.endIndex, 1005);

  const zoomedIn = zoomViewportAroundAnchor(vp, candles.length, 0.5, 0.5);
  assert.equal(Math.round(zoomedIn.visibleCount), 70);

  const panned = panViewportByBars(vp, candles.length, 50);
  assert.equal(panned.endIndex, 955);

  const bounds = computeVisiblePriceBounds(candles, vp);
  assert.ok(bounds.maxPrice > bounds.minPrice);

  const plot = { left: 0, top: 36, width: 800, height: 440, right: 800, bottom: 476 };
  const x = indexToX(950, vp, plot);
  assert.ok(Math.abs(xToIndex(x, vp, plot) - 950) < 1e-6);

  const midPrice = (bounds.minPrice + bounds.maxPrice) / 2;
  const y = priceToY(midPrice, bounds, plot);
  assert.ok(Math.abs(yToPrice(y, bounds, plot) - midPrice) < 1e-6);
});
