import test from 'node:test';
import assert from 'node:assert/strict';
import { BinanceRingBuffer } from '../services/binanceStream';
import {
  MARKET_BAY_SYMBOLS,
  buildTradingViewCalendarConfig,
  buildTradingViewChartConfig,
  computeSymmetricCvdBounds,
  formatCvdAxisUsd,
  normalizeCvdSeries,
} from './cvdChartModel';

test('normalizeCvdSeries enforces strictly ascending Unix timestamps and deduplicates ties', () => {
  const out = normalizeCvdSeries([
    { time: 1000, btcCvdUsd: 100, paxgCvdUsd: 10 },
    { time: 1000, btcCvdUsd: 250, paxgCvdUsd: 25 },
    { time: 999, btcCvdUsd: 9999, paxgCvdUsd: 9999 },
    { time: 1001, btcCvdUsd: -50, paxgCvdUsd: 40 },
  ]);

  assert.equal(out.btc.length, 2);
  assert.deepEqual(out.btc[0], { time: 1000, value: 250 });
  assert.deepEqual(out.btc[1], { time: 1001, value: -50 });
  assert.deepEqual(out.paxg[0], { time: 1000, value: 25 });
  assert.deepEqual(out.paxg[1], { time: 1001, value: 40 });
});

test('computeSymmetricCvdBounds centers 0 vertically with minimum floor and padding', () => {
  const floorBounds = computeSymmetricCvdBounds([100, -200], 15_000);
  assert.equal(floorBounds.minValue, -floorBounds.maxValue);
  assert.ok(floorBounds.maxValue > 15_000);

  const scaledBounds = computeSymmetricCvdBounds([50_000, -120_000], 15_000);
  assert.equal(scaledBounds.minValue, -scaledBounds.maxValue);
  assert.equal(scaledBounds.maxValue, 120_000 * 1.18);
});

test('formatCvdAxisUsd formats compact signed USD labels cleanly', () => {
  assert.equal(formatCvdAxisUsd(0), '$0');
  assert.equal(formatCvdAxisUsd(450), '+$450');
  assert.equal(formatCvdAxisUsd(-12_500), '-$12.5K');
  assert.equal(formatCvdAxisUsd(2_450_000), '+$2.45M');
});

test('TradingView widget configs enforce obsidian theme, 4 macro symbols, and high-impact currencies', () => {
  assert.deepEqual(
    MARKET_BAY_SYMBOLS.map((s) => s.id),
    ['TVC:DXY', 'TVC:US10Y', 'OANDA:XAUUSD', 'SP:SPX']
  );

  const chartCfg = buildTradingViewChartConfig('TVC:DXY');
  assert.equal(chartCfg.symbol, 'TVC:DXY');
  assert.equal(chartCfg.theme, 'dark');
  assert.equal(chartCfg.backgroundColor, '#090A0D');

  const calCfg = buildTradingViewCalendarConfig();
  assert.equal(calCfg.colorTheme, 'dark');
  assert.equal(calCfg.importanceFilter, '1');
  assert.equal(calCfg.currencyFilter, 'USD,EUR,JPY,GBP');
});

test('BinanceRingBuffer emits strictly ascending 1-second cvdHistory points on each flush', () => {
  const buf = new BinanceRingBuffer(60);
  const t0 = 1_700_000_000_000;

  buf.ingestAggTrade({ s: 'BTCUSDT', p: '64000', q: '1.0', m: false }, t0); // +$64,000
  buf.ingestAggTrade({ s: 'PAXGUSDT', p: '3700', q: '2.0', m: true }, t0 + 100); // -$7,400
  const f1 = buf.flushSecond(t0 + 900, true);

  assert.ok(f1.snapshot.cvdHistory.length >= 21);
  const last1 = f1.snapshot.cvdHistory[f1.snapshot.cvdHistory.length - 1];
  assert.equal(last1.btcCvdUsd, 64_000);
  assert.equal(last1.paxgCvdUsd, -7_400);

  buf.ingestAggTrade({ s: 'BTCUSDT', p: '64000', q: '0.5', m: true }, t0 + 1200); // -$32,000 => net +$32,000
  const f2 = buf.flushSecond(t0 + 1900, true);
  const last2 = f2.snapshot.cvdHistory[f2.snapshot.cvdHistory.length - 1];
  assert.ok(last2.time > last1.time);
  assert.equal(last2.btcCvdUsd, 32_000);
  assert.equal(last2.paxgCvdUsd, -7_400);
});
