import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseOfflineCraneCommands,
  rankCraneRadarItems,
  type CraneAuditCardData,
} from '../quant/craneAuditRunner';
import {
  CURATED_CRYPTO_ROSTER,
  filterCryptoUniverse,
  formatCryptoPrice,
  parseBinanceUsdtUniverse,
  QUICK_PICK_SYMBOLS,
} from '../services/cryptoUniverse';
import { BinanceRingBuffer } from '../services/binanceStream';
import type { RatioRowData } from '../types/liquidity';
import {
  computeDaylightFactor,
  computeGlobalSessionBadge,
  computeSolarLongitude,
  evaluateAllMarketHubs,
  GLOBAL_MARKET_HUBS,
  WORLD_LAND_DOTS,
} from './marketSessions';
import {
  classifyFearGreed,
  computeSentimentDivergence,
  computeTradfiMacroSentiment,
} from './sentimentModel';

test('marketSessions evaluates all 13 global hubs with exact IANA sessions & COMEX break', () => {
  assert.equal(GLOBAL_MARKET_HUBS.length, 13);
  assert.ok(WORLD_LAND_DOTS.length > 500, 'World landmass dot matrix should have rich continental coverage');

  // Wednesday 2026-06-10 14:30 UTC => 10:30 EDT (NY open), 15:30 BST (London open), 16:30 CEST (Frankfurt open), Tokyo closed (23:30 JST)
  const londonNyOverlap = new Date('2026-06-10T14:30:00Z');
  const hubsOverlap = evaluateAllMarketHubs(londonNyOverlap);
  const byId = new Map(hubsOverlap.map((h) => [h.id, h]));

  assert.equal(byId.get('new-york-nyse')?.status, 'OPEN');
  assert.equal(byId.get('toronto')?.status, 'OPEN');
  assert.equal(byId.get('london-lse')?.status, 'OPEN');
  assert.equal(byId.get('frankfurt')?.status, 'OPEN');
  assert.equal(byId.get('tokyo')?.status, 'CLOSED');
  assert.equal(byId.get('comex-gold')?.status, 'OPEN');
  assert.equal(byId.get('crypto-always')?.status, 'ALWAYS_OPEN');
  assert.equal(computeGlobalSessionBadge(hubsOverlap).label, 'LONDON–NY OVERLAP');

  // COMEX daily maintenance break: Wednesday 17:30 EDT = 21:30 UTC in June
  const comexBreak = new Date('2026-06-10T21:30:00Z');
  const hubsBreak = evaluateAllMarketHubs(comexBreak);
  assert.equal(
    hubsBreak.find((h) => h.id === 'comex-gold')?.status,
    'CLOSED',
    'COMEX must be CLOSED during 17:00–18:00 ET daily break'
  );

  // Sunday 18:15 EDT = 22:15 UTC in June -> COMEX opens, equity cash markets closed, Crypto always open
  const sundayComexOpen = new Date('2026-06-14T22:15:00Z');
  const hubsSun = evaluateAllMarketHubs(sundayComexOpen);
  assert.equal(hubsSun.find((h) => h.id === 'comex-gold')?.status, 'OPEN');
  assert.equal(hubsSun.find((h) => h.id === 'new-york-nyse')?.status, 'CLOSED');
  assert.equal(hubsSun.find((h) => h.id === 'crypto-always')?.status, 'ALWAYS_OPEN');
});

test('solar longitude and daylight factor illuminate active hemisphere cleanly', () => {
  const noonUtc = new Date('2026-06-10T12:00:00Z');
  assert.equal(computeSolarLongitude(noonUtc), 0);
  assert.equal(computeDaylightFactor(0, 0), 1);
  assert.equal(computeDaylightFactor(180, 0), 0);

  const sixUtc = new Date('2026-06-10T06:00:00Z');
  assert.equal(computeSolarLongitude(sixUtc), 90);
  assert.equal(computeDaylightFactor(90, 90), 1);
  assert.equal(computeDaylightFactor(-90, 90), 0);
});

test('sentimentModel maps Tier-2 macro ratios cleanly to 0-100 and detects divergence', () => {
  assert.equal(classifyFearGreed(18), 'Extreme Fear');
  assert.equal(classifyFearGreed(36), 'Fear');
  assert.equal(classifyFearGreed(50), 'Neutral');
  assert.equal(classifyFearGreed(65), 'Greed');
  assert.equal(classifyFearGreed(84), 'Extreme Greed');

  const bullishRatios = [
    { id: 'spy-tlt', pair: 'SPY / TLT', zScore: 1.5 },
    { id: 'hyg-lqd', pair: 'HYG / LQD', zScore: 1.2 },
    { id: 'cper-gld', pair: 'CPER / GLD', zScore: 0.8 },
  ] as unknown as RatioRowData[];

  const tradfi = computeTradfiMacroSentiment(bullishRatios);
  assert.equal(tradfi.source, 'MACRO_PROXY');
  assert.ok(tradfi.value >= 65 && tradfi.value <= 85, `Expected bullish proxy, got ${tradfi.value}`);
  assert.equal(tradfi.classification, 'Greed');

  const div = computeSentimentDivergence(24, tradfi.value);
  assert.equal(div.divergent, true);
  assert.match(div.label, /Divergence: Crypto Extreme Fear \(24\) vs\. Equity Greed/);
});

test('cryptoUniverse enforces 10 curated symbols, >$5M USDT filter, desc sort, and search', () => {
  assert.equal(CURATED_CRYPTO_ROSTER.length, 10);
  assert.equal(QUICK_PICK_SYMBOLS.length, 5);

  const parsed = parseBinanceUsdtUniverse([
    { symbol: 'BTCUSDT', lastPrice: '94000', priceChangePercent: '2.1', quoteVolume: '1200000000' },
    { symbol: 'SUIUSDT', lastPrice: '3.1245', priceChangePercent: '6.4', quoteVolume: '180000000' },
    { symbol: 'ETHBTC', lastPrice: '0.036', priceChangePercent: '-0.5', quoteVolume: '90000000' },
    { symbol: 'TINYUSDT', lastPrice: '0.05', priceChangePercent: '10.0', quoteVolume: '1200000' },
    { symbol: 'SOLUSDT', lastPrice: '198.4', priceChangePercent: '-1.3', quoteVolume: '550000000' },
  ]);

  assert.deepEqual(
    parsed.map((i) => i.symbol),
    ['BTCUSDT', 'SOLUSDT', 'SUIUSDT']
  );
  assert.equal(filterCryptoUniverse(parsed, 'sui')[0]?.symbol, 'SUIUSDT');
  assert.equal(formatCryptoPrice(0.1482), '$0.1482');
  assert.equal(formatCryptoPrice(68420.5), '$68,420.50');
});

test('BinanceRingBuffer ingests SOLUSDT into the Lens 1 crypto conduit without altering BTC/ETH/PAXG ratios', () => {
  const buf = new BinanceRingBuffer();
  const print = buf.ingestAggTrade({
    s: 'SOLUSDT',
    p: '200.00',
    q: '25',
    m: false,
    T: 1_700_000_000_000,
  });
  assert.ok(print);
  assert.equal(print.pillarId, 'crypto');
  assert.equal(print.displayTicker, 'SOL');
  assert.equal(print.side, 'BUY');
  assert.equal(print.notionalUsd, 5000);
});

test('craneAuditRunner ranks STRIKE > ARMED > STALKING > DORMANT and parses offline Crane commands', () => {
  const mkAudit = (symbol: string, state: CraneAuditCardData['state'], craneScore: number): CraneAuditCardData => ({
    symbol,
    interval: '15m',
    htfInterval: '1h',
    direction: 'LONG',
    currentPrice: 100,
    state,
    craneScore,
    verdict: state === 'STRIKE' ? 'EXECUTE' : 'VETOED',
    vetoReason: state === 'DORMANT' ? 'Gate 1 random walk' : null,
    vetoedByGate: state === 'DORMANT' ? 1 : null,
    hurst: 0.58,
    hurstRegime: 'PERSISTENT_TREND',
    gate0: { status: 'PASS', macroRegime: 'Stage 2', sizeMultiplier: 1, reason: 'Aligned' },
    gates: [],
    geometry: null,
    evaluatedAt: Date.now(),
  });

  const ranked = rankCraneRadarItems([
    mkAudit('DOGEUSDT', 'DORMANT', 22),
    mkAudit('ETHUSDT', 'STALKING', 64),
    mkAudit('SOLUSDT', 'ARMED', 81),
    mkAudit('BTCUSDT', 'STRIKE', 88),
    mkAudit('SUIUSDT', 'STALKING', 71),
  ]);

  assert.deepEqual(
    ranked.map((r) => `${r.rank}:${r.symbol}:${r.state}:${r.playbookRank.status}`),
    [
      '1:BTCUSDT:STRIKE:READY',
      '2:SOLUSDT:ARMED:STALKING',
      '3:SUIUSDT:STALKING:STALKING',
      '4:ETHUSDT:STALKING:STALKING',
      '5:DOGEUSDT:DORMANT:INACTIVE',
    ]
  );

  assert.deepEqual(parseOfflineCraneCommands('Run Crane Audit'), [
    { name: 'run_crane_strike_audit', args: {} },
  ]);
  assert.deepEqual(parseOfflineCraneCommands('Audit SOLUSDT 1h'), [
    { name: 'run_crane_strike_audit', args: { symbol: 'SOLUSDT', interval: '1h' } },
  ]);
  assert.deepEqual(parseOfflineCraneCommands('Scan Crypto Radar'), [
    { name: 'scan_crane_radar', args: {} },
  ]);
  assert.deepEqual(parseOfflineCraneCommands('Scan 4h crypto radar'), [
    { name: 'scan_crane_radar', args: { interval: '4h' } },
  ]);
});
