import assert from 'node:assert/strict';
import test from 'node:test';
import { CryptoSectorFlowEngine } from '../services/cryptoSectorFlow';
import {
  runSuiteAInfernoCoreMath,
  runSuiteBFifoPaperJournal,
  runSuiteDChartGeometryAndLayout,
} from './systemAudit';

test('Suite A verifies untouched infernoCore.ts math determinism across Gann, ATR, Gate 1, Gate 4, and CraneStrike', () => {
  const report = runSuiteAInfernoCoreMath();
  assert.equal(
    report.status,
    'PASS',
    `Suite A failed: ${JSON.stringify(report.checks.filter((c) => !c.passed))}`
  );
  assert.equal(report.checks.length, 6);
  for (const check of report.checks) {
    assert.equal(check.passed, true, `Check ${check.name} failed: ${JSON.stringify(check.details)}`);
  }
});

test('Suite B verifies in-memory FIFO sandbox (Buy 2@100, Buy 1@110, Sell 2.5@120) without touching localStorage', () => {
  const report = runSuiteBFifoPaperJournal();
  assert.equal(report.status, 'PASS');
  assert.equal(report.sandboxMutatedLocalStorage, false);
  assert.equal(report.summary.remainingLotQty, 0.5);
  assert.equal(report.summary.remainingLotEntryPrice, 110.05);
  assert.equal(report.summary.remainingLotClass, 'DISCRETIONARY_OVERRIDE');
  assert.equal(report.summary.closedTradeCount, 2);
  assert.equal(report.summary.overrideTaggedCorrectly, true);
  assert.ok(Math.abs(report.summary.realizedNetPnlUsd - report.summary.expectedNetPnlUsd) < 0.005);
});

test('Suite D verifies deterministic chart geometry non-NaN and in-range invariants', () => {
  const report = runSuiteDChartGeometryAndLayout([], null);
  assert.equal(report.status, 'PASS');
  assert.equal(report.geometry.trendlineComputed, true);
  assert.equal(report.geometry.trendlineNonNaN, true);
  assert.equal(report.geometry.trendlineInRange, true);
  assert.equal(report.geometry.srComputed, true);
  assert.ok(report.geometry.srLevelCount >= 1);
  assert.equal(report.geometry.srNonNaN, true);
  assert.equal(report.geometry.srInRange, true);
});

test('CryptoSectorFlowEngine seeds 5 inflow and 5 outflow Fastest Movers immediately from 1h/1d before 1s ring fills', () => {
  const engine = new CryptoSectorFlowEngine();
  engine.seedFrom24hTickers([
    { symbol: 'BTCUSDT', price: 70_000, changePct24h: 2.5, quoteVolume24h: 1_200_000_000 },
    { symbol: 'ETHUSDT', price: 3_200, changePct24h: 1.8, quoteVolume24h: 800_000_000 },
    { symbol: 'SOLUSDT', price: 180, changePct24h: 4.1, quoteVolume24h: 500_000_000 },
    { symbol: 'BNBUSDT', price: 620, changePct24h: 0.9, quoteVolume24h: 200_000_000 },
    { symbol: 'SUIUSDT', price: 2.1, changePct24h: 5.2, quoteVolume24h: 150_000_000 },
    { symbol: 'DOGEUSDT', price: 0.2, changePct24h: -3.4, quoteVolume24h: 400_000_000 },
    { symbol: 'PEPEUSDT', price: 0.00001, changePct24h: -2.8, quoteVolume24h: 300_000_000 },
    { symbol: 'XRPUSDT', price: 2.4, changePct24h: -1.6, quoteVolume24h: 350_000_000 },
    { symbol: 'UNIUSDT', price: 10.5, changePct24h: -2.1, quoteVolume24h: 120_000_000 },
    { symbol: 'AAVEUSDT', price: 280, changePct24h: -1.4, quoteVolume24h: 100_000_000 },
  ]);

  // Even when only 1 single 1s tick has arrived on BTCUSDT, both sides must still render 5 bubbles!
  engine.ingestKline({
    symbol: 'BTCUSDT',
    interval: '1s',
    openTime: Date.now(),
    open: 70_000,
    close: 70_010,
    buyUSD: 80_000,
    sellUSD: 20_000,
    netFlowUSD: 60_000,
    tradedUSD: 100_000,
    pctChange: 0.01,
  });

  const snap = engine.buildSnapshot(Date.now(), 'LIVE');
  assert.equal(snap.ring1sActiveSymbols, 1);
  assert.equal(snap.fastestInflows.length, 5);
  assert.equal(snap.fastestOutflows.length, 5);
  assert.equal(snap.fastestInflows[0].symbol, 'BTCUSDT');
});
