import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendForceOrderBuffer,
  computeLiqHeatmap,
  mapIntervalToOiPeriod,
  parseForceOrderPayload,
  projectLongLiqPrice,
  projectShortLiqPrice,
  type OpenInterestHistPoint,
} from './liqHeatmap';
import {
  computeBlack76Gamma,
  computeOptionsGex,
  parseDeribitInstrumentName,
  resolveOptionsCurrencyAndScope,
  type ParsedDeribitOption,
} from './optionsGex';
import {
  computeDerivativesForecast,
  formatGravityForTutorTool,
} from './derivativesForecast';
import { runSuiteHDerivativesGravity } from '../utils/systemAudit';
import type { Candle } from './types';

function makeSyntheticCandles(
  count: number,
  basePrice: number,
  opts?: { sweepIdx?: number; sweepLow?: number; baseTs?: number; stepMs?: number; driftPerBar?: number }
): Candle[] {
  const baseTs = opts?.baseTs ?? 1_710_000_000_000;
  const stepMs = opts?.stepMs ?? 15 * 60 * 1000;
  const drift = opts?.driftPerBar ?? 0;
  const candles: Candle[] = [];

  for (let i = 0; i < count; i++) {
    const close = basePrice + i * drift;
    const isSweep = opts?.sweepIdx === i && typeof opts?.sweepLow === 'number';
    candles.push({
      openTime: baseTs + i * stepMs,
      open: close,
      high: i === 0 ? basePrice * 1.05 : close + basePrice * 0.003,
      low: i === 0 ? basePrice * 0.89 : isSweep ? opts!.sweepLow! : close - basePrice * 0.003,
      close,
      volume: 1000,
      closeTime: baseTs + (i + 1) * stepMs - 1,
      isClosed: true,
    });
  }
  return candles;
}

describe('Liquidation Heatmap Engine (liqHeatmap.ts)', () => {
  it('maps Inferno Desk intervals cleanly to Binance Futures OI periods', () => {
    assert.equal(mapIntervalToOiPeriod('1m'), '5m');
    assert.equal(mapIntervalToOiPeriod('5m'), '5m');
    assert.equal(mapIntervalToOiPeriod('15m'), '15m');
    assert.equal(mapIntervalToOiPeriod('1h'), '1h');
    assert.equal(mapIntervalToOiPeriod('4h'), '4h');
  });

  it('computes 80 uniform buckets, projects 5 leverage tiers, and decays swept 50x pockets by >= 85% while keeping 10x intact', () => {
    const baseTs = 1_710_000_000_000;
    const stepMs = 15 * 60 * 1000;
    const entryPrice = 100_000;
    const liq50x = projectLongLiqPrice(entryPrice, 50); // 98,400
    const liq10x = projectLongLiqPrice(entryPrice, 10); // 90,400
    assert.ok(Math.abs(liq50x - 98_400) < 1e-6);
    assert.ok(Math.abs(liq10x - 90_400) < 1e-6);
    assert.ok(Math.abs(projectShortLiqPrice(entryPrice, 50) - 101_600) < 1e-6);

    const oiHist: OpenInterestHistPoint[] = [
      { timestamp: baseTs + 1 * stepMs, sumOpenInterest: 1000, sumOpenInterestValue: 100_000_000 },
      { timestamp: baseTs + 2 * stepMs, sumOpenInterest: 1600, sumOpenInterestValue: 160_000_000 },
      { timestamp: baseTs + 3 * stepMs, sumOpenInterest: 1600, sumOpenInterestValue: 160_000_000 },
    ];

    const unswept = computeLiqHeatmap({
      symbol: 'BTCUSDT',
      oiPeriod: '15m',
      candles: makeSyntheticCandles(12, entryPrice),
      oiHist,
      longShortHist: [{ timestamp: baseTs + 2 * stepMs, longShortRatio: 1.5 }],
      takerHist: [{ timestamp: baseTs + 2 * stepMs, buySellRatio: 1.4 }],
      spotPrice: entryPrice,
    });

    const swept = computeLiqHeatmap({
      symbol: 'BTCUSDT',
      oiPeriod: '15m',
      candles: makeSyntheticCandles(12, entryPrice, { sweepIdx: 7, sweepLow: liq50x - 200 }),
      oiHist,
      longShortHist: [{ timestamp: baseTs + 2 * stepMs, longShortRatio: 1.5 }],
      takerHist: [{ timestamp: baseTs + 2 * stepMs, buySellRatio: 1.4 }],
      spotPrice: entryPrice,
    });

    assert.equal(unswept.available, true);
    assert.equal(unswept.buckets.length, 80);
    assert.ok(unswept.upperMagnets.length > 0);
    assert.ok(unswept.lowerMagnets.length > 0);

    const bucketUsdAt = (map: typeof unswept, px: number) =>
      map.buckets.find((b) => px >= b.priceLow && px <= b.priceHigh)?.longLiqUsd ?? 0;

    const before50 = bucketUsdAt(unswept, liq50x);
    const after50 = bucketUsdAt(swept, liq50x);
    const before10 = bucketUsdAt(unswept, liq10x);
    const after10 = bucketUsdAt(swept, liq10x);

    assert.ok(before50 > 0);
    assert.ok(before10 > 0);
    const decayPct = ((before50 - after50) / before50) * 100;
    assert.ok(decayPct >= 85, `Expected >=85% decay on swept 50x pocket, got ${decayPct}`);
    assert.equal(after10, before10, 'Unswept 10x pocket must remain intact');
  });

  it('classifies OI quadrants and parses/caps live @forceOrder payloads at 25 entries', () => {
    const baseTs = 1_710_000_000_000;
    const stepMs = 15 * 60 * 1000;
    const risingCandles = makeSyntheticCandles(10, 100, { driftPerBar: 2 });
    const risingOi: OpenInterestHistPoint[] = [
      { timestamp: baseTs + 1 * stepMs, sumOpenInterest: 100, sumOpenInterestValue: 10_000 },
      { timestamp: baseTs + 8 * stepMs, sumOpenInterest: 140, sumOpenInterestValue: 16_000 },
    ];
    const hm = computeLiqHeatmap({
      symbol: 'SOLUSDT',
      oiPeriod: '15m',
      candles: risingCandles,
      oiHist: risingOi,
      longShortHist: [],
      takerHist: [],
    });
    assert.equal(hm.oiRegime, 'FRESH_LONGS');

    const parsed = parseForceOrderPayload({
      E: 1_710_000_005_000,
      o: { s: 'BTCUSDT', S: 'SELL', p: '91200', ap: '91195.5', q: '0.5', l: '0.5', T: 1_710_000_005_000 },
    });
    assert.ok(parsed);
    assert.equal(parsed.liquidatedSide, 'LONG');
    assert.equal(parsed.notionalUsd, Math.round(91195.5 * 0.5));

    let buf = [];
    for (let i = 0; i < 32; i++) {
      buf = appendForceOrderBuffer(buf, { ...parsed, id: `liq-${i}` }, 25);
    }
    assert.equal(buf.length, 25);
    assert.equal(buf[0].id, 'liq-7');
    assert.equal(buf[24].id, 'liq-31');
  });
});

describe('Black-76 Options GEX & Max Pain Engine (optionsGex.ts)', () => {
  it('parses Deribit option instrument names accurately and resolves spillover scope for altcoins', () => {
    const parsed = parseDeribitInstrumentName('BTC-27DEC26-95000-C');
    assert.ok(parsed);
    assert.equal(parsed.currency, 'BTC');
    assert.equal(parsed.strike, 95_000);
    assert.equal(parsed.type, 'C');
    assert.equal(parsed.expiryMs, Date.UTC(2026, 11, 27, 8, 0, 0, 0));

    assert.equal(parseDeribitInstrumentName('INVALID-FOO'), null);

    assert.deepEqual(resolveOptionsCurrencyAndScope('BTCUSDT'), {
      currency: 'BTC',
      scope: 'DIRECT',
    });
    assert.deepEqual(resolveOptionsCurrencyAndScope('ETHUSDT'), {
      currency: 'ETH',
      scope: 'DIRECT',
    });
    assert.deepEqual(resolveOptionsCurrencyAndScope('SOLUSDT'), {
      currency: 'BTC',
      scope: 'BTC_MACRO_SPILLOVER',
    });
  });

  it('computes finite positive Black-76 Gamma, exact Max Pain, Call/Put Walls, and interpolated Gamma Flip', () => {
    const nowMs = 1_710_000_000_000;
    const exp14d = nowMs + 14 * 86400 * 1000;
    const spot = 90_000;

    const gamma = computeBlack76Gamma(spot, 90_000, 14 / 365, 0.55);
    assert.ok(Number.isFinite(gamma) && gamma > 0);
    assert.equal(computeBlack76Gamma(spot, 90_000, 0.0005, 0.55), 0);

    const chain: ParsedDeribitOption[] = [
      { instrumentName: 'BTC-28MAR26-80000-P', currency: 'BTC', expiryMs: exp14d, expiryLabel: '28MAR26', strike: 80_000, type: 'P', openInterest: 200, markIv: 60, underlyingPrice: spot },
      { instrumentName: 'BTC-28MAR26-85000-P', currency: 'BTC', expiryMs: exp14d, expiryLabel: '28MAR26', strike: 85_000, type: 'P', openInterest: 1800, markIv: 58, underlyingPrice: spot },
      { instrumentName: 'BTC-28MAR26-90000-P', currency: 'BTC', expiryMs: exp14d, expiryLabel: '28MAR26', strike: 90_000, type: 'P', openInterest: 1000, markIv: 55, underlyingPrice: spot },
      { instrumentName: 'BTC-28MAR26-90000-C', currency: 'BTC', expiryMs: exp14d, expiryLabel: '28MAR26', strike: 90_000, type: 'C', openInterest: 1000, markIv: 55, underlyingPrice: spot },
      { instrumentName: 'BTC-28MAR26-95000-C', currency: 'BTC', expiryMs: exp14d, expiryLabel: '28MAR26', strike: 95_000, type: 'C', openInterest: 2200, markIv: 56, underlyingPrice: spot },
      { instrumentName: 'BTC-28MAR26-100000-C', currency: 'BTC', expiryMs: exp14d, expiryLabel: '28MAR26', strike: 100_000, type: 'C', openInterest: 300, markIv: 62, underlyingPrice: spot },
    ];

    const res = computeOptionsGex(chain, spot, nowMs, { currency: 'BTC', scope: 'DIRECT' });
    assert.equal(res.available, true);
    assert.equal(res.maxPain, 90_000);
    assert.equal(res.callWall, 95_000);
    assert.equal(res.putWall, 85_000);
    assert.ok(res.gammaFlip !== null && res.gammaFlip > 85_000 && res.gammaFlip < 100_000);
    assert.ok(res.note.includes('8h'));
  });
});

describe('Probabilistic Derivatives Gravity Forecast & Suite H Audit', () => {
  it('sums upside + downside pull to 100, clamps confidence strictly to 35..82, and keeps Tutor payload compact (<220 tokens)', () => {
    const nowMs = 1_710_000_000_000;
    const stepMs = 15 * 60 * 1000;
    const spot = 90_000;
    const liqMap = computeLiqHeatmap({
      symbol: 'BTCUSDT',
      oiPeriod: '15m',
      candles: makeSyntheticCandles(12, spot),
      oiHist: [
        { timestamp: nowMs + 1 * stepMs, sumOpenInterest: 1000, sumOpenInterestValue: 90_000_000 },
        { timestamp: nowMs + 2 * stepMs, sumOpenInterest: 1500, sumOpenInterestValue: 135_000_000 },
      ],
      longShortHist: [{ timestamp: nowMs + 2 * stepMs, longShortRatio: 0.7 }],
      takerHist: [{ timestamp: nowMs + 2 * stepMs, buySellRatio: 0.75 }],
      spotPrice: spot,
    });

    const exp14d = nowMs + 14 * 86400 * 1000;
    const gex = computeOptionsGex(
      [
        { instrumentName: 'BTC-28MAR26-85000-P', currency: 'BTC', expiryMs: exp14d, expiryLabel: '28MAR26', strike: 85_000, type: 'P', openInterest: 1500, markIv: 58, underlyingPrice: spot },
        { instrumentName: 'BTC-28MAR26-90000-C', currency: 'BTC', expiryMs: exp14d, expiryLabel: '28MAR26', strike: 90_000, type: 'C', openInterest: 1200, markIv: 55, underlyingPrice: spot },
        { instrumentName: 'BTC-28MAR26-95000-C', currency: 'BTC', expiryMs: exp14d, expiryLabel: '28MAR26', strike: 95_000, type: 'C', openInterest: 2400, markIv: 56, underlyingPrice: spot },
      ],
      spot,
      nowMs,
      { currency: 'BTC', scope: 'DIRECT' }
    );

    const forecast = computeDerivativesForecast({
      symbol: 'BTCUSDT',
      spotPrice: spot,
      liqHeatmap: liqMap,
      optionsGex: gex,
      fundingRate: -0.00025, // Negative funding -> crowded shorts -> upside squeeze pull
      expectedMove: null,
    });

    assert.equal(forecast.upsidePullPct + forecast.downsidePullPct, 100);
    assert.ok(forecast.confidencePct >= 35 && forecast.confidencePct <= 82);
    assert.ok(forecast.upsidePullPct > 50, 'Negative funding + short-liq buildup should lean upside');

    const tutorPayload = formatGravityForTutorTool(forecast, -0.00025);
    const jsonChars = JSON.stringify(tutorPayload).length;
    // Rough upper bound: 220 tokens ~ 880 chars; keep well under 750 chars
    assert.ok(jsonChars < 750, `Expected compact Tutor payload <750 chars (~190 tokens), got ${jsonChars}`);
  });

  it('passes Suite H (Liquidation Sweep Decay, Black-76 Gamma/Max Pain, and /api/options check)', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          ok: true,
          currency: 'BTC',
          activeContractsCount: 42,
          activeStrikesCount: 18,
          contracts: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as unknown as typeof fetch;

    const suiteH = await runSuiteHDerivativesGravity(mockFetch);
    assert.equal(suiteH.status, 'PASS');
    assert.equal(suiteH.sandboxMutatedLocalStorage, false);
    assert.equal(suiteH.checks.length, 3);
    assert.ok(suiteH.checks.every((c) => c.passed));
  });
});
