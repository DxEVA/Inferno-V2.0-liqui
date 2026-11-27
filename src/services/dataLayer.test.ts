import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertTier1Clock,
  assertTier2Clock,
  DEFAULT_WHALE_THRESHOLDS,
  getWhaleThresholdForPillar,
} from '../types/market';
import {
  BinanceRingBuffer,
  computeTier1Ratios,
  STALENESS_WATCHDOG_MS,
} from './binanceStream';
import {
  buildTier2Snapshot,
  createBaselineTier2Snapshot,
} from './eulerpoolAdapter';
import {
  FinnhubTradeProcessor,
  mapFinnhubSymbolToPillar,
} from './finnhubStream';
import {
  isCacheFresh,
  MACRO_SWR_TTL_MS,
  parseStablecoinCharts,
  parseTgaResponse,
  readMacroCache,
  writeMacroCache,
} from './macroService';

test('Same-Clock Rule rejects cross-clock mixing between Tier-1 LIVE_TICK and Tier-2 DELAYED_15M', () => {
  assert.throws(
    () =>
      assertTier1Clock([
        { symbol: 'BTCUSDT', freshness: 'LIVE_TICK' },
        { symbol: 'GLD', freshness: 'DELAYED_15M' },
      ]),
    /Same-Clock Rule violation/
  );

  assert.throws(
    () =>
      assertTier2Clock([
        { symbol: 'SPY', freshness: 'DELAYED_15M' },
        { symbol: 'BTCUSDT', freshness: 'LIVE_TICK' },
      ]),
    /Same-Clock Rule violation/
  );

  assert.doesNotThrow(() =>
    assertTier1Clock([
      { symbol: 'BTCUSDT', freshness: 'LIVE_TICK' },
      { symbol: 'PAXGUSDT', freshness: 'LIVE_TICK' },
    ])
  );
  assert.doesNotThrow(() =>
    assertTier2Clock([
      { symbol: 'SPY', freshness: 'DELAYED_15M' },
      { symbol: 'TLT', freshness: 'DELAYED_15M' },
    ])
  );
});

test('BinanceRingBuffer aggregates 1s trades, routes PAXG to gold, emits order prints & 100ms micro-packets', () => {
  const buf = new BinanceRingBuffer(60);
  const t0 = 1_700_000_000_000;

  // Dedicated fills (>= $2K crypto, >= $1K gold) return immediately as OrderFlowPrint
  const btcPrint = buf.ingestAggTrade({ s: 'BTCUSDT', p: '95000', q: '2.5', m: false }, t0); // +$237,500 BUY
  const ethPrint = buf.ingestAggTrade({ s: 'ETHUSDT', p: '3515', q: '4.0', m: false }, t0 + 100);
  const goldPrint = buf.ingestAggTrade({ s: 'PAXGUSDT', p: '2700', q: '10', m: true }, t0 + 200); // -$27,000 SELL

  assert.ok(btcPrint && btcPrint.pillarId === 'crypto' && btcPrint.side === 'BUY' && btcPrint.notionalUsd === 237_500);
  assert.ok(ethPrint && ethPrint.pillarId === 'crypto' && ethPrint.displayTicker === 'ETH');
  assert.ok(goldPrint && goldPrint.pillarId === 'gold' && goldPrint.side === 'SELL' && goldPrint.displayTicker === 'GOLD');

  // Sub-$2K crypto & sub-$1K gold micro-fills aggregate into 100ms pulse packets
  const micro1 = buf.ingestAggTrade({ s: 'BTCUSDT', p: '95000', q: '0.01', m: false }, t0 + 210); // $950
  const micro2 = buf.ingestAggTrade({ s: 'PAXGUSDT', p: '2700', q: '0.2', m: false }, t0 + 220); // $540
  assert.equal(micro1, null);
  assert.equal(micro2, null);

  const microPackets = buf.flushMicroPackets(t0 + 300);
  assert.equal(microPackets.length, 2);
  assert.ok(microPackets.every((p) => p.isPacket === true));

  buf.ingestMarkPrice({ s: 'BTCUSDT', p: '95010', r: '0.00018' }, t0 + 300);

  const { snapshot, bursts } = buf.flushSecond(t0 + 900, true);

  assert.equal(snapshot.freshness, 'LIVE_TICK');
  assert.equal(snapshot.btc.price, 95000);
  assert.equal(snapshot.eth.price, 3515);
  assert.equal(snapshot.paxg.price, 2700);
  assert.equal(snapshot.btcCvd1sUsd, 238450);
  assert.equal(snapshot.paxgCvd1sUsd, -26460);
  assert.equal(snapshot.ratios.btcPaxg.value, Number((95000 / 2700).toFixed(2)));
  assert.equal(snapshot.ratios.ethBtc.value, Number((3515 / 95000).toFixed(4)));
  assert.equal(snapshot.ratios.btcFundingCvd.valuePct, 0.018);

  // Should emit emerald burst on crypto and coral burst on gold
  const cryptoBurst = bursts.find((b) => b.pillarId === 'crypto');
  const goldBurst = bursts.find((b) => b.pillarId === 'gold');
  assert.ok(cryptoBurst && cryptoBurst.tone === 'inflow');
  assert.ok(goldBurst && goldBurst.tone === 'outflow');

  // Verify 10-second staleness watchdog switches freshness to DEGRADED
  const staleFlush = buf.flushSecond(t0 + 300 + STALENESS_WATCHDOG_MS + 500, true);
  assert.equal(staleFlush.snapshot.freshness, 'DEGRADED');
});

test('FinnhubTradeProcessor infers BUY/SELL via tick-rule and maps ETFs to all 6 pillars', () => {
  assert.equal(mapFinnhubSymbolToPillar('SPY')?.pillarId, 'equities');
  assert.equal(mapFinnhubSymbolToPillar('QQQ')?.pillarId, 'equities');
  assert.equal(mapFinnhubSymbolToPillar('TLT')?.pillarId, 'sovereign-bonds');
  assert.equal(mapFinnhubSymbolToPillar('GLD')?.pillarId, 'gold');
  assert.equal(mapFinnhubSymbolToPillar('CPER')?.pillarId, 'ind-metals');
  assert.equal(mapFinnhubSymbolToPillar('SLV')?.pillarId, 'ind-metals');
  assert.equal(mapFinnhubSymbolToPillar('UUP')?.pillarId, 'usd-cash');

  const proc = new FinnhubTradeProcessor();
  const t0 = 1_700_000_000_000;

  // First tick on SPY -> BUY ($550 * 500 = $275K)
  const p1 = proc.processTrade({ s: 'SPY', p: 550.0, v: 500, t: t0 }, t0);
  assert.ok(p1 && p1.side === 'BUY' && p1.notionalUsd === 275_000 && p1.pillarId === 'equities');

  // Lower tick on SPY -> SELL via tick-rule
  const p2 = proc.processTrade({ s: 'SPY', p: 549.8, v: 100, t: t0 + 10 }, t0 + 10);
  assert.ok(p2 && p2.side === 'SELL' && Math.abs(p2.notionalUsd - 54_980) < 1e-6);

  // Equal or higher tick -> BUY
  const p3 = proc.processTrade({ s: 'SPY', p: 549.8, v: 20, t: t0 + 20 }, t0 + 20);
  assert.ok(p3 && p3.side === 'BUY');

  // Small sub-$2K CPER fill aggregates into 100ms micro-packet
  const tiny = proc.processTrade({ s: 'CPER', p: 28.5, v: 10, t: t0 + 30 }, t0 + 30);
  assert.equal(tiny, null);
  const pkts = proc.flushMicroPackets(t0 + 130);
  assert.equal(pkts.length, 1);
  assert.equal(pkts[0].pillarId, 'ind-metals');
  assert.equal(pkts[0].isPacket, true);

  // Verify default per-pillar whale thresholds
  assert.equal(getWhaleThresholdForPillar('crypto', DEFAULT_WHALE_THRESHOLDS), 100_000);
  assert.equal(getWhaleThresholdForPillar('gold', DEFAULT_WHALE_THRESHOLDS), 25_000);
  assert.equal(getWhaleThresholdForPillar('equities', DEFAULT_WHALE_THRESHOLDS), 250_000);
  assert.equal(getWhaleThresholdForPillar('sovereign-bonds', DEFAULT_WHALE_THRESHOLDS), 250_000);
  assert.equal(getWhaleThresholdForPillar('ind-metals', DEFAULT_WHALE_THRESHOLDS), 50_000);
});

test('computeTier1Ratios computes deterministic live ratios from LIVE_TICK quotes', () => {
  const now = Date.now();
  const ratios = computeTier1Ratios(
    { symbol: 'BTCUSDT', price: 94280, changePct: 3.18, updatedAt: now, freshness: 'LIVE_TICK' },
    { symbol: 'ETHUSDT', price: 3469.5, changePct: 2.36, updatedAt: now, freshness: 'LIVE_TICK' },
    { symbol: 'PAXGUSDT', price: 2684.5, changePct: 0.54, updatedAt: now, freshness: 'LIVE_TICK' },
    0.000142,
    412_600_000
  );

  assert.equal(ratios.btcPaxg.value, 35.12);
  assert.equal(ratios.ethBtc.value, 0.0368);
  assert.equal(ratios.btcFundingCvd.valuePct, 0.0142);
});

test('macroService parses Fiscal Data TGA and DefiLlama stablecoin charts with 4h SWR cache', () => {
  const mockTgaJson = {
    data: [
      {
        record_date: '2026-11-17',
        account_type: 'Treasury General Account (TGA) Closing Balance',
        close_today_bal: '724000',
        open_today_bal: '742000',
      },
      {
        record_date: '2026-11-16',
        account_type: 'Treasury General Account (TGA) Closing Balance',
        close_today_bal: '742000',
        open_today_bal: '748000',
      },
    ],
  };

  const tga = parseTgaResponse(mockTgaJson);
  assert.ok(tga);
  assert.equal(tga.valueBillions, 724);
  assert.equal(tga.deltaBillions, -18);
  assert.equal(tga.freshness, 'DAILY_OFFICIAL');

  const mockStables = Array.from({ length: 8 }, (_, idx) => ({
    date: String(1_760_000_000 + idx * 86400),
    totalCirculatingUSD: { peggedUSD: (212.7 + idx * 0.3) * 1_000_000_000 },
  }));
  const stables = parseStablecoinCharts(mockStables);
  assert.ok(stables);
  assert.equal(stables.valueBillions, 214.8);
  assert.equal(stables.deltaBillions, 2.1);
  assert.equal(stables.freshness, 'DAILY_OFFICIAL');

  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };
  const now = 1_700_000_000_000;
  writeMacroCache(
    {
      fedNetLiqTrillions: 6.2,
      fedNetLiqDeltaPct: 1.4,
      fedNetLiqFreshness: 'WEEKLY_OFFICIAL',
      tga,
      stablecoins: stables,
      fetchedAt: now,
      fromCache: false,
    },
    mockStorage
  );
  const readBack = readMacroCache(mockStorage);
  assert.ok(readBack);
  assert.equal(readBack.tga.valueBillions, 724);
  assert.equal(isCacheFresh(readBack, now + MACRO_SWR_TTL_MS - 1000), true);
  assert.equal(isCacheFresh(readBack, now + MACRO_SWR_TTL_MS + 1000), false);
});

test('eulerpoolAdapter maps batch TradFi quotes into split gold and ind-metals Z-scores', () => {
  const baseline = createBaselineTier2Snapshot();
  assert.equal(baseline.freshness, 'BASELINE_SIM');
  assert.equal(baseline.sourceMode, 'baseline');
  assert.equal(baseline.ratios.spyTlt.value, 6.356);
  assert.equal(baseline.ratios.cperGld.value, 0.1142);
  assert.equal(baseline.ratios.hygLqd.value, 0.734);

  const delayed = buildTier2Snapshot(
    {
      SPY: { symbol: 'SPY', price: 605.0, changePct: 1.4 },
      QQQ: { symbol: 'QQQ', price: 520.0, changePct: 1.8 },
      TLT: { symbol: 'TLT', price: 95.0, changePct: 0.7 },
      GLD: { symbol: 'GLD', price: 250.0, changePct: 0.8 },
      CPER: { symbol: 'CPER', price: 29.0, changePct: 1.5 },
      SLV: { symbol: 'SLV', price: 30.2, changePct: 1.2 },
      HYG: { symbol: 'HYG', price: 80.0, changePct: 0.6 },
      LQD: { symbol: 'LQD', price: 108.5, changePct: 0.2 },
      UUP: { symbol: 'UUP', price: 27.8, changePct: -0.6 },
      US10Y_2Y: { symbol: 'US10Y_2Y', price: 0.39, changePct: 0.05 },
    },
    'DELAYED_15M',
    'proxy'
  );

  assert.equal(delayed.freshness, 'DELAYED_15M');
  assert.equal(delayed.ratios.spyTlt.value, Number((605 / 95).toFixed(3)));
  assert.ok(delayed.pillarZScores.equities > baseline.pillarZScores.equities);
  assert.ok(delayed.pillarZScores['usd-cash'] < baseline.pillarZScores['usd-cash']);
  assert.ok(Number.isFinite(delayed.pillarZScores.gold));
  assert.ok(Number.isFinite(delayed.pillarZScores['ind-metals']));
});
