import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyExpectedMoveTargetCheck,
  computeExpectedMove,
  computeTargetEmMultiple,
  type DailyOhlcBar,
} from './expectedMove';
import type { OrderBookSnapshot } from './types';
import {
  formatCatalystsForTutor,
  parseRssXml,
  sanitizeNewsSymbol,
  scoreAndFilterCatalysts,
  validateSafeHttpUrl,
} from '../services/newsFeed';
import {
  buildLedgerReportFunctionResponse,
  computeLedgerAttribution,
  computeOpenCampaigns,
  createInitialPaperJournalState,
  executeFifoPaperOrder,
  groupClosedTradesByCampaign,
  resolveTradePlaybook,
  resolveTradeSector,
  type GateAuditSnapshot,
} from '../services/paperJournal';
import { parseOfflineLedgerReportCommand } from '../services/socraticTutorService';
import { runSuiteFAttributionEmCatalysts } from '../utils/systemAudit';

function makeZeroSpreadBook(symbol: string, mid: number): OrderBookSnapshot {
  return {
    symbol,
    updatedAt: 1_700_000_000_000,
    bestBid: mid,
    bestAsk: mid,
    spreadUsd: 0,
    spreadBps: 0,
    bids: [{ price: mid, quantity: 100, notionalUsd: mid * 100 }],
    asks: [{ price: mid, quantity: 100, notionalUsd: mid * 100 }],
    totalBidNotionalUsd: mid * 100,
    totalAskNotionalUsd: mid * 100,
    imbalance: 0,
    largestBidWall: { price: mid, quantity: 100, notionalUsd: mid * 100 },
    largestAskWall: { price: mid, quantity: 100, notionalUsd: mid * 100 },
  };
}

function makeAudit(symbol: string, direction: 'LONG' | 'SHORT', overrides?: Partial<GateAuditSnapshot>): GateAuditSnapshot {
  return {
    capturedAt: 1_700_000_000_000,
    symbol,
    interval: '15m',
    direction,
    macroRegimeLabel: 'Stage 2 · Expansion',
    assetZScore: 1.1,
    hurstAsset: 0.62,
    hurstRegime: 'PERSISTENT_TREND',
    nearestObDistPct: 0.25,
    vpPoc: 100,
    vpVah: 108,
    vpVal: 92,
    gannConfluence: null,
    fundingRate: 0.0001,
    cvd1sUsd: 4000,
    rrRatio: 3.1,
    verdict: 'EXECUTE',
    vetoedByGate: null,
    gates: [],
    ...overrides,
  };
}

test('Campaign lifecycle & Dynamic Net Break-Even: LONG Buy 2@100 + Partial Sell 1@110', () => {
  let state = createInitialPaperJournalState(100_000);
  const r1 = executeFifoPaperOrder(state, {
    symbol: 'BTCUSDT',
    side: 'LONG',
    qty: 2,
    orderType: 'MARKET_TAKER',
    referencePrice: 100,
    orderBook: makeZeroSpreadBook('BTCUSDT', 100),
    stopLoss: 94,
    takeProfit: 118,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeAudit('BTCUSDT', 'LONG'),
    timestamp: 1_700_000_001_000,
  });
  state = r1.nextState;

  const r2 = executeFifoPaperOrder(state, {
    symbol: 'BTCUSDT',
    side: 'SHORT',
    qty: 1,
    orderType: 'MARKET_TAKER',
    referencePrice: 110,
    orderBook: makeZeroSpreadBook('BTCUSDT', 110),
    stopLoss: null,
    takeProfit: null,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeAudit('BTCUSDT', 'LONG'),
    timestamp: 1_700_000_002_000,
  });
  state = r2.nextState;

  assert.equal(state.openLots.length, 1);
  assert.equal(state.closedTrades.length, 1);
  assert.equal(state.openLots[0].campaignId, state.closedTrades[0].campaignId);

  const campaigns = computeOpenCampaigns(state, 0.0005);
  assert.equal(campaigns.length, 1);
  const camp = campaigns[0];
  assert.equal(camp.direction, 'LONG');
  assert.ok(Math.abs(camp.avgEntry - 100) < 1e-4, `Expected avgEntry=100, got ${camp.avgEntry}`);
  assert.ok(camp.netBreakEvenPrice < 91 && camp.netBreakEvenPrice > 89, `Expected net BE < 91, got ${camp.netBreakEvenPrice}`);
  assert.equal(camp.isHouseMoney, false);
  assert.equal(camp.isMultiLeg, true);
});

test('Campaign lifecycle: House Money detection when realized profit exceeds remaining LONG basis', () => {
  let state = createInitialPaperJournalState(100_000);
  state = executeFifoPaperOrder(state, {
    symbol: 'SOLUSDT',
    side: 'LONG',
    qty: 2,
    orderType: 'MARKET_TAKER',
    referencePrice: 100,
    orderBook: makeZeroSpreadBook('SOLUSDT', 100),
    stopLoss: 90,
    takeProfit: 240,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeAudit('SOLUSDT', 'LONG'),
    timestamp: 1_700_000_001_000,
  }).nextState;

  // Sell 1 @ 220 => realized +120 > remaining cost 100 => House Money!
  state = executeFifoPaperOrder(state, {
    symbol: 'SOLUSDT',
    side: 'SHORT',
    qty: 1,
    orderType: 'MARKET_TAKER',
    referencePrice: 220,
    orderBook: makeZeroSpreadBook('SOLUSDT', 220),
    stopLoss: null,
    takeProfit: null,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeAudit('SOLUSDT', 'LONG'),
    timestamp: 1_700_000_002_000,
  }).nextState;

  const campaigns = computeOpenCampaigns(state, 0.0005);
  assert.equal(campaigns.length, 1);
  assert.equal(campaigns[0].isHouseMoney, true);
  assert.ok(campaigns[0].netBreakEvenPrice <= 0);
});

test('Campaign lifecycle: SHORT scale-in + partial cover + full close starts fresh campaignId', () => {
  let state = createInitialPaperJournalState(100_000);
  state = executeFifoPaperOrder(state, {
    symbol: 'ETHUSDT',
    side: 'SHORT',
    qty: 1,
    orderType: 'MARKET_TAKER',
    referencePrice: 100,
    orderBook: makeZeroSpreadBook('ETHUSDT', 100),
    stopLoss: 108,
    takeProfit: 80,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeAudit('ETHUSDT', 'SHORT'),
    timestamp: 1_700_000_001_000,
  }).nextState;

  // Scale in 1 more SHORT @ 104 => avgEntry = 102
  state = executeFifoPaperOrder(state, {
    symbol: 'ETHUSDT',
    side: 'SHORT',
    qty: 1,
    orderType: 'MARKET_TAKER',
    referencePrice: 104,
    orderBook: makeZeroSpreadBook('ETHUSDT', 104),
    stopLoss: 110,
    takeProfit: 80,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeAudit('ETHUSDT', 'SHORT'),
    timestamp: 1_700_000_002_000,
  }).nextState;

  assert.equal(state.openLots.length, 2);
  const firstCampaignId = state.openLots[0].campaignId;
  assert.equal(state.openLots[1].campaignId, firstCampaignId);

  // Partial cover 1 @ 92 => realized profit ~+8 on Lot 1 (@100), remaining Lot 2 (@104) => SHORT net BE moves UP above 104!
  state = executeFifoPaperOrder(state, {
    symbol: 'ETHUSDT',
    side: 'LONG',
    qty: 1,
    orderType: 'MARKET_TAKER',
    referencePrice: 92,
    orderBook: makeZeroSpreadBook('ETHUSDT', 92),
    stopLoss: null,
    takeProfit: null,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeAudit('ETHUSDT', 'SHORT'),
    timestamp: 1_700_000_003_000,
  }).nextState;

  const campaigns = computeOpenCampaigns(state, 0.0005);
  assert.equal(campaigns.length, 1);
  assert.equal(campaigns[0].direction, 'SHORT');
  assert.ok(Math.abs(campaigns[0].avgEntry - 104) < 1e-4);
  assert.ok(campaigns[0].netBreakEvenPrice > 111 && campaigns[0].netBreakEvenPrice < 113, `Expected SHORT net BE ~111.8, got ${campaigns[0].netBreakEvenPrice}`);

  // Close remaining 1 + reverse into LONG 1 => new campaignId
  state = executeFifoPaperOrder(state, {
    symbol: 'ETHUSDT',
    side: 'LONG',
    qty: 2,
    orderType: 'MARKET_TAKER',
    referencePrice: 95,
    orderBook: makeZeroSpreadBook('ETHUSDT', 95),
    stopLoss: 90,
    takeProfit: 115,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeAudit('ETHUSDT', 'LONG'),
    timestamp: 1_700_000_004_000,
  }).nextState;

  assert.equal(state.openLots.length, 1);
  assert.notEqual(state.openLots[0].campaignId, firstCampaignId);

  const groupedClosed = groupClosedTradesByCampaign(state.closedTrades);
  assert.equal(groupedClosed.length, 1);
  assert.equal(groupedClosed[0].trades.length, 2);
});

test('Ledger Attribution & LumosConjure function response budget (< 250 tokens / < 1000 chars)', () => {
  assert.equal(resolveTradeSector('BTCUSDT'), 'Layer 1');
  assert.equal(resolveTradeSector('UNIUSDT'), 'DeFi');
  assert.equal(resolveTradePlaybook('DISCRETIONARY_OVERRIDE', 'Crane Strike'), 'Discretionary Override');
  assert.equal(resolveTradePlaybook('DISCIPLINED'), 'Crane Strike');
  assert.equal(resolveTradePlaybook('DISCIPLINED', 'Turtle Sys 2'), 'Turtle Sys 2');

  let state = createInitialPaperJournalState(100_000);
  const executeRoundTrip = (
    symbol: string,
    entryPx: number,
    exitPx: number,
    sl: number,
    execClass: 'DISCIPLINED' | 'DISCRETIONARY_OVERRIDE',
    ts: number
  ) => {
    state = executeFifoPaperOrder(state, {
      symbol,
      side: 'LONG',
      qty: 1,
      orderType: 'MARKET_TAKER',
      referencePrice: entryPx,
      orderBook: makeZeroSpreadBook(symbol, entryPx),
      stopLoss: sl,
      takeProfit: entryPx + (entryPx - sl) * 3,
      executionClass: execClass,
      auditSnapshot: makeAudit(symbol, 'LONG', {
        verdict: execClass === 'DISCIPLINED' ? 'EXECUTE' : 'VETOED',
      }),
      timestamp: ts,
    }).nextState;
    state = executeFifoPaperOrder(state, {
      symbol,
      side: 'SHORT',
      qty: 1,
      orderType: 'MARKET_TAKER',
      referencePrice: exitPx,
      orderBook: makeZeroSpreadBook(symbol, exitPx),
      stopLoss: null,
      takeProfit: null,
      executionClass: execClass,
      auditSnapshot: makeAudit(symbol, 'LONG'),
      timestamp: ts + 3_600_000,
    }).nextState;
  };

  executeRoundTrip('BTCUSDT', 100, 115, 95, 'DISCIPLINED', Date.UTC(2026, 2, 10, 10, 0));
  executeRoundTrip('UNIUSDT', 10, 9.5, 9.5, 'DISCRETIONARY_OVERRIDE', Date.UTC(2026, 1, 11, 12, 0));
  executeRoundTrip('SOLUSDT', 100, 120, 90, 'DISCIPLINED', Date.UTC(2026, 2, 18, 14, 0));

  for (const groupBy of ['SECTOR', 'PLAYBOOK', 'SYMBOL', 'UTC_DAY', 'UTC_WEEK', 'UTC_MONTH'] as const) {
    const report = computeLedgerAttribution(state.closedTrades, groupBy, 'NET_R');
    assert.equal(report.totalTrades, 3);
    assert.ok(report.buckets.length >= 1);
    assert.ok(report.topEdge !== null);
    assert.ok(report.biggestLeak !== null);
    const fnRes = buildLedgerReportFunctionResponse(report);
    const serialized = JSON.stringify(fnRes);
    assert.ok(serialized.length < 1000, `Function response for ${groupBy} exceeded 1000 chars: ${serialized.length}`);
  }

  const pbReport = computeLedgerAttribution(state.closedTrades, 'PLAYBOOK', 'NET_R');
  assert.equal(pbReport.topEdge?.label, 'Crane Strike');
  assert.equal(pbReport.biggestLeak?.label, 'Discretionary Override');
});

test('Expected Move 1D / 1W math, sqrt(7) scaling, and TP1 outside 1D EM warning', () => {
  const bars: DailyOhlcBar[] = [];
  let px = 60_000;
  for (let i = 0; i < 60; i++) {
    const ret = (i % 2 === 0 ? 1 : -1) * (0.02 + (i % 4) * 0.004);
    const open = px;
    const close = Number((open * Math.exp(ret)).toFixed(2));
    const high = Number((Math.max(open, close) * 1.015).toFixed(2));
    const low = Number((Math.min(open, close) * 0.985).toFixed(2));
    const openTime = 1_700_000_000_000 + i * 86_400_000;
    bars.push({
      openTime,
      closeTime: openTime + 86_399_999,
      open,
      high,
      low,
      close,
    });
    px = close;
  }

  const em = computeExpectedMove(bars, 60_000, { symbol: 'BTCUSDT' });
  assert.ok(em !== null);
  assert.ok(Number.isFinite(em.em1dPct) && em.em1dPct > 0);
  assert.ok(Number.isFinite(em.em1wPct) && em.em1wPct > em.em1dPct);
  assert.ok(Math.abs(em.em1wPct - em.em1dPct * Math.sqrt(7)) < 0.05);
  assert.equal(em.tp1Outside1dEm, false);

  const farTarget = 60_000 * (1 + em.sigmaDaily * 1.8);
  const checked = applyExpectedMoveTargetCheck(em, farTarget);
  assert.ok(checked !== null);
  assert.equal(checked.tp1Outside1dEm, true);
  assert.ok(checked.tp1EmMultiple !== null && checked.tp1EmMultiple > 1.7);

  const mult = computeTargetEmMultiple(60_000, 60_000 * (1 + em.sigmaDaily), em.sigmaDaily);
  assert.ok(mult !== null && Math.abs(mult - 1.0) < 0.02);
});

test('RSS XML parser, XSS URL guard, catalyst ranking, and tutor prompt budget', () => {
  const now = Date.UTC(2026, 4, 1, 12, 0, 0);
  const recentDate = new Date(now - 2 * 3_600_000).toUTCString();
  const staleDate = new Date(now - 48 * 3_600_000).toUTCString();

  const mockXml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0"><channel>
    <item>
      <title><![CDATA[<b>Bitcoin</b> ETF inflows surge &amp; BTC breaks resistance]]></title>
      <link>https://www.coindesk.com/markets/btc-etf-inflows</link>
      <pubDate>${recentDate}</pubDate>
    </item>
    <item>
      <title>Fed CPI data shakes crypto derivatives funding rates</title>
      <link>https://cointelegraph.com/news/fed-cpi-crypto</link>
      <pubDate>${recentDate}</pubDate>
    </item>
    <item>
      <title>Malicious XSS headline should be rejected</title>
      <link>javascript:alert(1)</link>
      <pubDate>${recentDate}</pubDate>
    </item>
    <item>
      <title>Stale 48h old Bitcoin headline should drop</title>
      <link>https://decrypt.co/old-btc</link>
      <pubDate>${staleDate}</pubDate>
    </item>
    <item>
      <title>General DeFi TVL climbs modestly across chains</title>
      <link>https://decrypt.co/defi-tvl</link>
      <pubDate>${recentDate}</pubDate>
    </item>
  </channel></rss>`;

  const parsed = parseRssXml(mockXml, 'CoinDesk');
  assert.equal(parsed.length, 4, 'XSS javascript: URL must be dropped');
  assert.equal(validateSafeHttpUrl('javascript:alert(1)'), null);
  assert.equal(validateSafeHttpUrl('data:text/html,hi'), null);
  assert.equal(validateSafeHttpUrl('https://coindesk.com/a'), 'https://coindesk.com/a');
  assert.equal(sanitizeNewsSymbol('btc/usdt!@#'), 'BTCUSDT');

  const ranked = scoreAndFilterCatalysts(parsed, 'BTCUSDT', now);
  assert.equal(ranked.length, 3, '48h stale item must be filtered out');
  assert.equal(ranked[0].relevance, 'SYMBOL');
  assert.ok(!ranked[0].title.includes('<b>') && ranked[0].title.includes('&'));
  assert.equal(ranked[1].relevance, 'MACRO');
  assert.equal(ranked[2].relevance, 'MARKET');

  const tutorBlock = formatCatalystsForTutor(ranked);
  assert.ok(tutorBlock.length > 0 && tutorBlock.length <= 400, `Tutor block length ${tutorBlock.length} must be <= 400`);
});

test('Offline ledger command parser & Suite F deterministic verification', async () => {
  const cmd1 = parseOfflineLedgerReportCommand('Chart my ledger edge by sector');
  assert.deepEqual(cmd1, { name: 'render_ledger_report', args: { groupBy: 'SECTOR', metric: 'NET_R' } });

  const cmd2 = parseOfflineLedgerReportCommand('Show weekly PnL rollup');
  assert.deepEqual(cmd2, { name: 'render_ledger_report', args: { groupBy: 'UTC_WEEK', metric: 'NET_PNL_USD' } });

  const cmd3 = parseOfflineLedgerReportCommand('What is the Hurst exponent?');
  assert.equal(cmd3, null);

  const mockFetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      items: [{ title: 'BTC liquidity rises', source: 'CoinDesk', url: 'https://coindesk.com/1', publishedAt: new Date().toISOString(), ageLabel: '1h ago', relevance: 'SYMBOL' }],
      cached: true,
      degraded: false,
    }),
  })) as unknown as typeof fetch;

  const suiteF = await runSuiteFAttributionEmCatalysts(mockFetch);
  assert.equal(suiteF.status, 'PASS');
  assert.equal(suiteF.sandboxMutatedLocalStorage, false);
  assert.equal(suiteF.checks.length, 3);
  assert.ok(suiteF.checks.every((c) => c.passed));
});
