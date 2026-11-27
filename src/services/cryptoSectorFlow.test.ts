import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_CURATED_SECTOR_SYMBOLS,
  buildCryptoSectorTutorSummary,
  CRYPTO_SECTORS,
  CryptoSectorFlowEngine,
  getSectorForSymbol,
  parseBinanceKlineFlow,
  validateSectorSymbols,
} from './cryptoSectorFlow';
import {
  buildTutorTelemetryContext,
  formatTelemetryForMentorPrompt,
} from './socraticTutorService';
import { createBaselineTier2Snapshot } from './eulerpoolAdapter';
import { createInitialTier1Snapshot } from './binanceStream';
import { BASELINE_MACRO_SNAPSHOT } from './macroService';
import { composeDashboardSnapshot } from './snapshotComposer';
import {
  computePackedBubbles,
  formatFlowUsd,
  interpolateTreemapColor,
  squarifyLayout,
} from '../utils/cryptoFlowLayout';

test('Crypto sector registry defines 9 institutional sectors and validates live symbols', () => {
  assert.equal(CRYPTO_SECTORS.length, 9);
  assert.ok(ALL_CURATED_SECTOR_SYMBOLS.length >= 54);
  assert.equal(getSectorForSymbol('BTCUSDT')?.id, 'layer-1');
  assert.equal(getSectorForSymbol('UNI')?.id, 'defi');
  assert.equal(getSectorForSymbol('TAOUSDT')?.id, 'ai-compute');
  assert.equal(getSectorForSymbol('PEPEUSDT')?.id, 'memes');
  assert.equal(getSectorForSymbol('ARBUSDT')?.id, 'layer-2');
  assert.equal(getSectorForSymbol('LINKUSDT')?.id, 'infra-oracle');
  assert.equal(getSectorForSymbol('PAXGUSDT')?.id, 'rwa-gold');
  assert.equal(getSectorForSymbol('LTCUSDT')?.id, 'payments');
  assert.equal(getSectorForSymbol('GALAUSDT')?.id, 'gaming');

  const subset = new Set(['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'UNIUSDT', 'FAKECOINUSDT']);
  const validated = validateSectorSymbols(subset);
  assert.deepEqual(validated, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'UNIUSDT']);
});

test('parseBinanceKlineFlow calculates exact buyUSD, sellUSD, netFlowUSD, tradedUSD, and pctChange', () => {
  const frame = parseBinanceKlineFlow({
    s: 'BTCUSDT',
    k: {
      t: 1_700_000_000_000,
      i: '1s',
      o: '100000',
      c: '101500',
      q: '500000', // total traded USD
      Q: '350000', // taker buy USD
    },
  });

  assert.ok(frame);
  assert.equal(frame.symbol, 'BTCUSDT');
  assert.equal(frame.interval, '1s');
  assert.equal(frame.tradedUSD, 500_000);
  assert.equal(frame.buyUSD, 350_000);
  assert.equal(frame.sellUSD, 150_000);
  assert.equal(frame.netFlowUSD, 200_000);
  assert.equal(frame.pctChange, 1.5);

  // Clamps sellUSD >= 0 even if Q slightly exceeds q due to float rounding
  const clamped = parseBinanceKlineFlow({
    s: 'ETHUSDT',
    k: {
      t: 1_700_000_000_000,
      i: '1d',
      o: '3000',
      c: '2940',
      q: '1000',
      Q: '1005',
    },
  });
  assert.ok(clamped);
  assert.equal(clamped.sellUSD, 0);
  assert.equal(clamped.buyUSD, 1000);
  assert.equal(clamped.pctChange, -2);
});

test('CryptoSectorFlowEngine tracks 900s ring buffer, 5M/15M rolling windows, 60s velocity, and Volume Surge Flag', () => {
  const engine = new CryptoSectorFlowEngine(['BTCUSDT', 'SOLUSDT', 'DOGEUSDT', 'UNIUSDT']);
  const baseSec = 1_700_000_000;

  // Baseline 60s activity for BTCUSDT: $10,000/s total ($6,000 buy, $4,000 sell -> +$2,000/s net)
  for (let s = 0; s < 50; s++) {
    engine.ingestKline({
      symbol: 'BTCUSDT',
      interval: '1s',
      openTime: (baseSec + s) * 1000,
      open: 100_000,
      close: 100_050,
      buyUSD: 6_000,
      sellUSD: 4_000,
      netFlowUSD: 2_000,
      tradedUSD: 10_000,
      pctChange: 0.05,
    });
  }

  // Last 10s surge for BTCUSDT: $40,000/s ($35,000 buy, $5,000 sell -> +$30,000/s net)
  // Trailing 60s avg 10s = (50*10k + 10*40k)/6 = 900k / 6 = 150k -> wait: 10s is 400k, ratio = 400k / 150k = 2.667 > 2.5 and >= $50k!
  for (let s = 50; s < 60; s++) {
    engine.ingestKline({
      symbol: 'BTCUSDT',
      interval: '1s',
      openTime: (baseSec + s) * 1000,
      open: 100_050,
      close: 100_400,
      buyUSD: 35_000,
      sellUSD: 5_000,
      netFlowUSD: 30_000,
      tradedUSD: 40_000,
      pctChange: 0.35,
    });
  }

  // Outflow coin DOGEUSDT in last 10s
  for (let s = 50; s < 60; s++) {
    engine.ingestKline({
      symbol: 'DOGEUSDT',
      interval: '1s',
      openTime: (baseSec + s) * 1000,
      open: 0.25,
      close: 0.24,
      buyUSD: 2_000,
      sellUSD: 12_000,
      netFlowUSD: -10_000,
      tradedUSD: 14_000,
      pctChange: -4.0,
    });
  }

  // UTC Day klines for sector rankings
  engine.ingestKline({
    symbol: 'BTCUSDT',
    interval: '1d',
    openTime: baseSec * 1000,
    open: 98_000,
    close: 100_400,
    buyUSD: 120_000_000,
    sellUSD: 80_000_000,
    netFlowUSD: 40_000_000,
    tradedUSD: 200_000_000,
    pctChange: 2.45,
  });
  engine.ingestKline({
    symbol: 'DOGEUSDT',
    interval: '1d',
    openTime: baseSec * 1000,
    open: 0.26,
    close: 0.24,
    buyUSD: 10_000_000,
    sellUSD: 35_000_000,
    netFlowUSD: -25_000_000,
    tradedUSD: 45_000_000,
    pctChange: -7.69,
  });

  const snap = engine.buildSnapshot((baseSec + 60) * 1000, 'LIVE');
  const btc = snap.coins.find((c) => c.symbol === 'BTCUSDT');
  const doge = snap.coins.find((c) => c.symbol === 'DOGEUSDT');

  assert.ok(btc);
  assert.ok(doge);
  // 5M rolling net flow = 50 * 2k + 10 * 30k = 400k
  assert.equal(Math.round(btc.windows['5M'].netFlowUSD), 400_000);
  assert.equal(Math.round(btc.windows['15M'].netFlowUSD), 400_000);
  // 60s velocity = 400k/min
  assert.equal(Math.round(btc.velocityUsdPerMin), 400_000);
  assert.equal(btc.isSurging, true);
  assert.ok(btc.intensityRatio > 2.5);

  assert.equal(snap.fastestInflows[0]?.symbol, 'BTCUSDT');
  assert.equal(snap.fastestOutflows[0]?.symbol, 'DOGEUSDT');

  const summary = buildCryptoSectorTutorSummary(snap, 'BTCUSDT');
  assert.ok(summary);
  assert.equal(summary.topInflowSectors[0]?.name, 'Layer 1');
  assert.equal(summary.topOutflowSectors[0]?.name, 'Memes');
  assert.equal(summary.fastestInflowCoin?.ticker, 'BTC');
  assert.equal(summary.fastestOutflowCoin?.ticker, 'DOGE');
  assert.equal(summary.activeCoinSector?.sectorName, 'Layer 1');
  assert.equal(summary.activeCoinSector?.isSurging, true);
});

test('squarifyLayout, computePackedBubbles, and interpolateTreemapColor maintain strict geometric invariants', () => {
  const items = [
    { id: 'BTC', value: 500, data: 'BTC' },
    { id: 'ETH', value: 280, data: 'ETH' },
    { id: 'SOL', value: 140, data: 'SOL' },
    { id: 'BNB', value: 80, data: 'BNB' },
    { id: 'XRP', value: 60, data: 'XRP' },
  ];
  const rects = squarifyLayout(items, 0, 0, 1000, 400);
  assert.equal(rects.length, items.length);

  let areaSum = 0;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    assert.ok(r.width > 0 && r.height > 0, `rect ${r.id} has positive size`);
    assert.ok(r.x >= -0.01 && r.y >= -0.01);
    assert.ok(r.x + r.width <= 1000.1 && r.y + r.height <= 400.1);
    areaSum += r.width * r.height;

    for (let j = i + 1; j < rects.length; j++) {
      const o = rects[j];
      const overlapX = Math.min(r.x + r.width, o.x + o.width) - Math.max(r.x, o.x);
      const overlapY = Math.min(r.y + r.height, o.y + o.height) - Math.max(r.y, o.y);
      assert.ok(
        overlapX <= 0.5 || overlapY <= 0.5,
        `rects ${r.id} and ${o.id} must not overlap`
      );
    }
  }
  assert.ok(Math.abs(areaSum - 400_000) < 25, `total area ${areaSum} matches container 400,000`);

  const bubbles = computePackedBubbles(
    [
      { id: 'BTC', magnitude: 500_000, data: 'BTC' },
      { id: 'ETH', magnitude: 320_000, data: 'ETH' },
      { id: 'SOL', magnitude: 210_000, data: 'SOL' },
      { id: 'LINK', magnitude: 110_000, data: 'LINK' },
      { id: 'TAO', magnitude: 80_000, data: 'TAO' },
    ],
    420,
    210
  );
  assert.equal(bubbles.length, 5);
  for (let i = 0; i < bubbles.length; i++) {
    const b = bubbles[i];
    assert.ok(b.r >= 16);
    assert.ok(b.x - b.r >= 0 && b.x + b.r <= 420);
    assert.ok(b.y - b.r >= 0 && b.y + b.r <= 210);
    for (let j = i + 1; j < bubbles.length; j++) {
      const o = bubbles[j];
      const dist = Math.hypot(b.x - o.x, b.y - o.y);
      assert.ok(
        dist >= b.r + o.r - 0.5,
        `bubbles ${b.id} and ${o.id} must not overlap (dist=${dist.toFixed(1)}, sumR=${(b.r + o.r).toFixed(1)})`
      );
    }
  }

  assert.equal(interpolateTreemapColor(0), 'rgb(24, 28, 36)');
  assert.equal(interpolateTreemapColor(4), 'rgb(16, 185, 129)');
  assert.equal(interpolateTreemapColor(-4), 'rgb(225, 29, 72)');
  assert.equal(formatFlowUsd(48_200_000), '+$48.2M');
  assert.equal(formatFlowUsd(-19_400_000), '-$19.4M');
  assert.equal(formatFlowUsd(1_240_000_000, false), '$1.24B');
});

test('formatTelemetryForMentorPrompt serializes Crypto Sector Flow context cleanly', () => {
  const dashboard = composeDashboardSnapshot({
    timeframe: '1D',
    tier1: createInitialTier1Snapshot(),
    tier2: createBaselineTier2Snapshot(),
    macro: BASELINE_MACRO_SNAPSHOT,
  });

  const telemetry = buildTutorTelemetryContext({
    activeLens: 'crypto-flow',
    infernoHydrated: false,
    candleCount: 0,
    snapshot: dashboard,
    symbol: 'BTCUSDT',
    interval: '15m',
    direction: 'LONG',
    livePrice: 100_000,
    dualHurst: null,
    orderBlocks: null,
    volumeProfile: null,
    gann: null,
    orderBook: null,
    fundingRate: 0.0001,
    cvd1sUsd: 12_500,
    craneStrike: null,
    fills: [],
    cryptoSectorFlow: {
      topInflowSectors: [
        { name: 'Layer 1', netFlowUSD: 42_500_000, weightedPctChange: 2.4 },
        { name: 'AI & Compute', netFlowUSD: 14_200_000, weightedPctChange: 3.1 },
      ],
      topOutflowSectors: [
        { name: 'Memes', netFlowUSD: -18_600_000, weightedPctChange: -2.9 },
        { name: 'Gaming', netFlowUSD: -4_100_000, weightedPctChange: -1.4 },
      ],
      fastestInflowCoin: { ticker: 'SOL', velocityUsdPerMin: 1_450_000, pctChange: 4.2 },
      fastestOutflowCoin: { ticker: 'PEPE', velocityUsdPerMin: -620_000, pctChange: -3.8 },
      activeCoinSector: {
        symbol: 'BTCUSDT',
        sectorName: 'Layer 1',
        sectorNetFlowUSD: 42_500_000,
        sectorPctChange: 2.4,
        coinNetFlowUSD: 28_000_000,
        isSurging: true,
      },
    },
  });

  const prompt = formatTelemetryForMentorPrompt(telemetry);
  assert.match(prompt, /Active View: Crypto Sector Flow/);
  assert.match(prompt, /Layer 1 \(\+\$42\.5M, \+2\.40%\)/);
  assert.match(prompt, /Memes \(-\$18\.6M, -2\.90%\)/);
  assert.match(prompt, /#1 fastest inflow SOL \(\+\$1\.4M\/m\)|#1 fastest inflow SOL \(\+\$1\.5M\/m\)/);
  assert.match(prompt, /Active BTCUSDT sits in Layer 1 \(tailwind \+\$42\.5M, coin \+\$28\.0M, volume surge active\)/);
});
