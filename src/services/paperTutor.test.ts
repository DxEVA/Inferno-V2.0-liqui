import assert from 'node:assert/strict';
import test from 'node:test';
import type { OrderBookSnapshot } from '../quant/types';
import {
  computeAccountSummary,
  computeAutoPositionSize,
  computeDisciplineAnalytics,
  createInitialPaperJournalState,
  estimateOrderFriction,
  executeFifoPaperOrder,
  serializeLedgerCsv,
  serializeLedgerJson,
  type GateAuditSnapshot,
} from './paperJournal';
import {
  buildTutorTelemetryContext,
  DEFAULT_TUTOR_MODEL,
  extractGeminiResponseText,
  formatTelemetryForMentorPrompt,
  generateOfflineSocraticReply,
  isTutorTelemetrySynced,
  parseTutorApiResponse,
  requestGeminiTutorReply,
  SOCRATIC_SYSTEM_INSTRUCTION,
  type TutorTelemetryContext,
} from './socraticTutorService';
import { composeDashboardSnapshot } from './snapshotComposer';
import { createInitialTier1Snapshot } from './binanceStream';
import { createBaselineTier2Snapshot } from './eulerpoolAdapter';
import { BASELINE_MACRO_SNAPSHOT } from './macroService';
import { evaluateCraneStrike } from '../quant/craneStrike';
import type {
  DualHurstResult,
  GannLevel,
  GannResult,
  OrderBlock,
  OrderBlocksResult,
  VolumeProfileResult,
} from '../quant/types';

function makeAudit(
  overrides: Partial<GateAuditSnapshot> = {}
): GateAuditSnapshot {
  return {
    capturedAt: 1_700_000_000_000,
    symbol: 'BTCUSDT',
    interval: '15m',
    direction: 'LONG',
    macroRegimeLabel: 'Stage 2 · Early Liquidity Expansion',
    assetZScore: 1.4,
    hurstAsset: 0.61,
    hurstRegime: 'PERSISTENT_TREND',
    nearestObDistPct: 0.42,
    vpPoc: 63_200,
    vpVah: 65_400,
    vpVal: 61_900,
    gannConfluence: 'Sq9 +180° (0.14%)',
    fundingRate: 0.0001,
    cvd1sUsd: 45_000,
    rrRatio: 3.1,
    verdict: 'EXECUTE',
    vetoedByGate: null,
    gates: [
      { gate: 0, name: 'Macro Liquidity & Rotation', status: 'PASS', reason: 'Aligned' },
      { gate: 1, name: 'Fractal Regime (Hurst)', status: 'PASS', reason: 'H=0.61' },
    ],
    ...overrides,
  };
}

function makeBook(bestBid: number, bestAsk: number): OrderBookSnapshot {
  const midPrice = (bestBid + bestAsk) / 2;
  const spreadUsd = bestAsk - bestBid;
  return {
    symbol: 'BTCUSDT',
    bestBid,
    bestAsk,
    spreadUsd,
    spreadBps: (spreadUsd / midPrice) * 10_000,
    totalBidNotionalUsd: 500_000,
    totalAskNotionalUsd: 420_000,
    imbalance: 0.087,
    bids: [{ price: bestBid, quantity: 3, notionalUsd: bestBid * 3 }],
    asks: [{ price: bestAsk, quantity: 2.5, notionalUsd: bestAsk * 2.5 }],
    largestBidWall: { price: bestBid, quantity: 3, notionalUsd: bestBid * 3 },
    largestAskWall: { price: bestAsk, quantity: 2.5, notionalUsd: bestAsk * 2.5 },
    updatedAt: 1_700_000_000_000,
  };
}

test('estimateOrderFriction models Maker 2bps zero-slip vs Taker 5bps + live depth20 half-spread', () => {
  const book = makeBook(60_000, 60_012); // $12 spread => $6 half-spread
  const maker = estimateOrderFriction({
    side: 'LONG',
    qty: 1,
    orderType: 'LIMIT_MAKER',
    referencePrice: 60_006,
    orderBook: book,
  });
  assert.equal(maker.fillPrice, 60_006);
  assert.equal(maker.slippageUsd, 0);
  assert.equal(maker.feeBps, 2);
  assert.ok(Math.abs(maker.feeUsd - 60_006 * 0.0002) < 1e-3);

  const takerLong = estimateOrderFriction({
    side: 'LONG',
    qty: 1,
    orderType: 'MARKET_TAKER',
    referencePrice: 60_006,
    orderBook: book,
  });
  assert.equal(takerLong.fillPrice, 60_012); // mid + halfSpread = bestAsk
  assert.equal(takerLong.slippageUsd, 6);
  assert.equal(takerLong.feeBps, 5);
  assert.ok(Math.abs(takerLong.feeUsd - 60_012 * 0.0005) < 1e-3);

  const takerShort = estimateOrderFriction({
    side: 'SHORT',
    qty: 1,
    orderType: 'MARKET_TAKER',
    referencePrice: 60_006,
    orderBook: book,
  });
  assert.equal(takerShort.fillPrice, 60_000); // mid - halfSpread = bestBid
  assert.equal(takerShort.slippageUsd, 6);
});

test('executeFifoPaperOrder enforces strict FIFO matching on scale-ins, partial closes, and full reversals', () => {
  let state = createInitialPaperJournalState(100_000);

  // Lot 1: Buy 1 BTC @ 60,000 (DISCIPLINED, LIMIT_MAKER)
  const r1 = executeFifoPaperOrder(state, {
    symbol: 'BTCUSDT',
    side: 'LONG',
    qty: 1,
    orderType: 'LIMIT_MAKER',
    referencePrice: 60_000,
    orderBook: makeBook(59_999, 60_001),
    stopLoss: 59_000,
    takeProfit: 63_000,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeAudit(),
    timestamp: 1000,
  });
  state = r1.nextState;
  assert.equal(r1.fill.action, 'OPEN');
  assert.equal(state.openLots.length, 1);

  // Lot 2: Scale-in +1 BTC @ 62,000 (DISCRETIONARY_OVERRIDE, LIMIT_MAKER)
  const r2 = executeFifoPaperOrder(state, {
    symbol: 'BTCUSDT',
    side: 'LONG',
    qty: 1,
    orderType: 'LIMIT_MAKER',
    referencePrice: 62_000,
    orderBook: makeBook(61_999, 62_001),
    stopLoss: 61_000,
    takeProfit: 65_000,
    executionClass: 'DISCRETIONARY_OVERRIDE',
    auditSnapshot: makeAudit({ verdict: 'VETOED', vetoedByGate: 1 }),
    timestamp: 2000,
  });
  state = r2.nextState;
  assert.equal(r2.fill.action, 'SCALE_IN');
  assert.equal(state.openLots.length, 2);

  // Partial close: Sell 1.5 BTC @ 64,000 -> MUST close ALL 1.0 of Lot 1 (60k) + 0.5 of Lot 2 (62k)
  const r3 = executeFifoPaperOrder(state, {
    symbol: 'BTCUSDT',
    side: 'SHORT',
    qty: 1.5,
    orderType: 'LIMIT_MAKER',
    referencePrice: 64_000,
    orderBook: makeBook(63_999, 64_001),
    stopLoss: null,
    takeProfit: null,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeAudit(),
    timestamp: 3000,
  });
  state = r3.nextState;
  assert.equal(r3.fill.action, 'PARTIAL_CLOSE');
  assert.equal(r3.newlyClosed.length, 2);
  // First matched trade must be Lot 1 (entry 60k, qty 1.0, gross +4000, DISCIPLINED)
  assert.equal(r3.newlyClosed[0].entryPrice, 60_000);
  assert.equal(r3.newlyClosed[0].qty, 1);
  assert.equal(r3.newlyClosed[0].grossPnlUsd, 4_000);
  assert.equal(r3.newlyClosed[0].executionClass, 'DISCIPLINED');
  // Second matched trade must be half of Lot 2 (entry 62k, qty 0.5, gross +1000, OVERRIDE)
  assert.equal(r3.newlyClosed[1].entryPrice, 62_000);
  assert.equal(r3.newlyClosed[1].qty, 0.5);
  assert.equal(r3.newlyClosed[1].grossPnlUsd, 1_000);
  assert.equal(r3.newlyClosed[1].executionClass, 'DISCRETIONARY_OVERRIDE');
  // Remaining open lot must be 0.5 BTC of Lot 2
  assert.equal(state.openLots.length, 1);
  assert.equal(state.openLots[0].remainingQty, 0.5);
  assert.equal(state.openLots[0].entryPrice, 62_000);

  // Reversal: Sell 1.0 BTC @ 61,000 -> closes remaining 0.5 LONG (-500 gross) AND opens 0.5 SHORT @ 61,000
  const r4 = executeFifoPaperOrder(state, {
    symbol: 'BTCUSDT',
    side: 'SHORT',
    qty: 1.0,
    orderType: 'LIMIT_MAKER',
    referencePrice: 61_000,
    orderBook: makeBook(60_999, 61_001),
    stopLoss: 62_500,
    takeProfit: 58_000,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeAudit({ direction: 'SHORT' }),
    timestamp: 4000,
  });
  state = r4.nextState;
  assert.equal(r4.fill.action, 'REVERSAL');
  assert.equal(r4.newlyClosed.length, 1);
  assert.equal(r4.newlyClosed[0].grossPnlUsd, -500);
  assert.equal(state.openLots.length, 1);
  assert.equal(state.openLots[0].side, 'SHORT');
  assert.equal(state.openLots[0].remainingQty, 0.5);
  assert.equal(state.openLots[0].entryPrice, 61_000);

  // Analytics & Exports
  const analytics = computeDisciplineAnalytics(state.closedTrades);
  assert.equal(analytics.disciplinedCount, 1);
  assert.equal(analytics.overrideCount, 2);
  assert.ok(analytics.disciplinedPnlUsd > 3900);
  assert.ok(analytics.totalFeeUsd > 0);

  const summary = computeAccountSummary(state, { BTCUSDT: 60_000 });
  assert.equal(summary.unrealizedPnlUsd, 500); // 0.5 SHORT from 61k -> 60k = +500

  const csv = serializeLedgerCsv(state.closedTrades);
  assert.ok(csv.includes('DISCRETIONARY_OVERRIDE'));
  assert.ok(csv.includes('DISCIPLINED'));
  const json = JSON.parse(serializeLedgerJson(state));
  assert.equal(json.closedTrades.length, 3);
});

test('computeAutoPositionSize scales strictly by equity, riskPct, and Gate 0 multiplier', () => {
  const full = computeAutoPositionSize({
    equityUsd: 100_000,
    riskPct: 1,
    gate0Multiplier: 1.0,
    entryPrice: 60_000,
    stopLoss: 59_400, // 1% stop => $600 risk/BTC => $1,000 budget / 600 = 1.6667 BTC ($100k notional)
  });
  const half = computeAutoPositionSize({
    equityUsd: 100_000,
    riskPct: 1,
    gate0Multiplier: 0.5,
    entryPrice: 60_000,
    stopLoss: 59_400,
  });
  assert.equal(full.riskBudgetUsd, 1000);
  assert.equal(half.riskBudgetUsd, 500);
  assert.ok(Math.abs(full.baseQty / half.baseQty - 2) < 0.01);
});

test('buildTutorTelemetryContext reports EXECUTION DESK NOT OPENED YET before hydration and full non-null SYNCED telemetry once candles load', () => {
  const snapshot = composeDashboardSnapshot({
    timeframe: '1D',
    tier1: createInitialTier1Snapshot(),
    tier2: createBaselineTier2Snapshot(),
    macro: BASELINE_MACRO_SNAPSHOT,
  });

  // 1. Before Inferno Desk has ever been opened (0 candles)
  const unhydrated = buildTutorTelemetryContext({
    activeLens: 'global-flow',
    infernoHydrated: false,
    candleCount: 0,
    snapshot,
    symbol: 'BTCUSDT',
    interval: '15m',
    direction: 'LONG',
    livePrice: 68_420,
    dualHurst: null,
    orderBlocks: null,
    volumeProfile: null,
    gann: null,
    orderBook: null,
    fundingRate: 0.0001,
    cvd1sUsd: -493,
    craneStrike: null,
    fills: [],
  });
  assert.equal(unhydrated.executionDeskStatus, 'EXECUTION DESK NOT OPENED YET');
  assert.equal(unhydrated.synced, false);
  assert.equal(isTutorTelemetrySynced(unhydrated), false);
  assert.equal(unhydrated.gates.length, 0);

  // 2. Hydrated with 1,000 candles (even after switching back to GLOBAL FLOW)
  const dualHurst: DualHurstResult = {
    asset: {
      hurst: 0.535,
      regime: 'RANDOM_WALK_VETO',
      rSquared: 0.91,
      sampleSize: 1000,
      lagPoints: [],
    },
    btcPaxgRatio: {
      hurst: 0.582,
      regime: 'PERSISTENT_TREND',
      rSquared: 0.88,
      sampleSize: 300,
      lagPoints: [],
    },
  };
  const obFixture: OrderBlock = {
    id: 'ob-1',
    direction: 'BULLISH',
    candleIndex: 950,
    openTime: 1000,
    high: 68_150,
    low: 67_900,
    midpoint: 68_025,
    fvgHigh: 68_280,
    fvgLow: 68_150,
    displacementRange: 456,
    atrAtFormation: 240,
    displacementAtrMultiple: 1.9,
    status: 'UNMITIGATED',
    mitigationPct: 0,
    statusChangedAtIndex: null,
  };
  const orderBlocks: OrderBlocksResult = {
    atr14: 240,
    atrSeries: [240],
    blocks: [obFixture],
    activeUnmitigated: [obFixture],
  };
  const volumeProfile: VolumeProfileResult = {
    poc: 68_100,
    vah: 69_200,
    val: 67_400,
    totalVolume: 12_000,
    valueAreaVolumePct: 70.2,
    minPrice: 66_800,
    maxPrice: 70_100,
    binCount: 80,
    binSize: 41.25,
    pocBinIndex: 31,
    bins: [],
  };
  const gannLvl: GannLevel = {
    angle: 90,
    direction: '+',
    type: 'CARDINAL',
    price: 68_620,
    distancePct: 0.29,
    isConfluence: true,
  };
  const gann: GannResult = {
    pivotPrice: 67_500,
    pivotType: 'SWING_LOW',
    pivotIndex: 920,
    pivotTime: 1000,
    currentPrice: 68_420,
    confluenceThresholdPct: 0.35,
    levels: [gannLvl],
    activeConfluences: [gannLvl],
  };
  const book = makeBook(68_419.99, 68_420.01);
  const crane = evaluateCraneStrike({
    symbol: 'BTCUSDT',
    interval: '15m',
    direction: 'LONG',
    currentPrice: 68_420,
    macroRegimeLabel: snapshot.regimeLabel,
    fedNetLiqDeltaPct: 1.4,
    assetZScore: 1.3,
    dualHurst,
    orderBlocks,
    volumeProfile,
    gann,
    fundingRate: 0.0001,
    markSpotBasisPct: 0.04,
    cvd1sUsd: -493,
    orderBook: book,
  });

  const hydrated = buildTutorTelemetryContext({
    activeLens: 'global-flow',
    infernoHydrated: true,
    candleCount: 1000,
    snapshot,
    symbol: 'BTCUSDT',
    interval: '15m',
    direction: 'LONG',
    livePrice: 68_420,
    dualHurst,
    orderBlocks,
    volumeProfile,
    gann,
    orderBook: book,
    fundingRate: 0.0001,
    cvd1sUsd: -493,
    craneStrike: crane,
    fills: [],
  });

  assert.equal(hydrated.executionDeskStatus, 'SYNCED');
  assert.equal(hydrated.synced, true);
  assert.equal(isTutorTelemetrySynced(hydrated), true);
  assert.equal(hydrated.candleCount, 1000);
  assert.equal(hydrated.verdict, 'VETOED');
  assert.equal(hydrated.vetoedByGate, 1);
  assert.equal(hydrated.hurstAsset, 0.535);
  assert.equal(hydrated.hurstRegime, 'RANDOM_WALK_VETO');
  assert.ok(hydrated.spreadBps !== null && hydrated.spreadBps > 0);
  assert.ok(hydrated.nearestObDistPct !== null && hydrated.nearestObDistPct >= 0);
  assert.ok(hydrated.nearestGannLevel !== null);
  assert.equal(hydrated.vpPosition.poc, 68_100);
  assert.equal(hydrated.vpPosition.vah, 69_200);
  assert.equal(hydrated.vpPosition.val, 67_400);
  assert.ok(hydrated.rrRatio !== null && hydrated.rrRatio > 0);
  assert.ok(hydrated.stopLoss !== null && hydrated.stopLoss > 0);
  assert.ok(hydrated.targetPrice !== null && hydrated.targetPrice > 0);
  assert.equal(hydrated.gates.length, 6);
  for (const g of hydrated.gates) {
    assert.ok(g.metrics && Object.keys(g.metrics).length > 0, `Gate ${g.gate} must include underlying metrics`);
  }

  // Verify institutional English mentor briefing strips raw camelCase JSON keys
  const briefing = formatTelemetryForMentorPrompt(hydrated);
  assert.ok(briefing.includes('0.535'));
  assert.ok(briefing.includes('68,100'));
  assert.ok(!briefing.includes('hurstRegime'));
  assert.ok(!briefing.includes('cvd1sUsd'));
  assert.ok(!briefing.includes('spreadBps'));
  assert.ok(!briefing.includes('rrRatio'));
  assert.ok(!briefing.includes('nearestObDistPct'));

  // Verify system instruction explicitly forbids raw JSON keys / backticks
  assert.ok(SOCRATIC_SYSTEM_INSTRUCTION.includes('NEVER quote raw JSON property names'));
  assert.ok(SOCRATIC_SYSTEM_INSTRUCTION.includes('2 to 3'));
});

test('generateOfflineSocraticReply enforces clean institutional English ending in one pointed question', () => {
  const ctx: TutorTelemetryContext = {
    activeLens: 'inferno-desk',
    executionDeskStatus: 'SYNCED',
    synced: true,
    candleCount: 1000,
    macroRegime: 'Stage 2 · Early Liquidity Expansion',
    tier1ZScores: [{ pair: 'BTC / PAXG', value: '24.8', zScore: 1.4 }],
    tier2ZScores: [{ pair: 'SPY / TLT', value: '6.35', zScore: 1.28 }],
    symbol: 'BTCUSDT',
    interval: '15m',
    htfInterval: '1h',
    direction: 'LONG',
    livePrice: 62_625,
    hurstAsset: 0.512,
    hurstRegime: 'RANDOM_WALK_VETO',
    hurstRatio: 0.56,
    volatilityZScore: -0.15,
    absorptionIndex: 0.84,
    cvdScore: 24,
    nearestObDistPct: 0.48,
    nearestGannLevel: 'Sq9 +180° at $62,744 (0.19%)',
    vpPosition: { vah: 69_075, poc: 64_940, val: 62_185 },
    vpDistancesPct: { pocPct: 3.7, vahPct: 10.3, valPct: -0.7 },
    spreadBps: 0.002,
    fundingRatePct: 0.01,
    cvd1sUsd: -14_200,
    verdict: 'VETOED',
    craneState: 'DORMANT',
    craneScore: 0,
    vetoedByGate: 1,
    rrRatio: 13.04,
    stopLoss: 62_150,
    targetPrice: 68_820,
    gates: [
      { gate: 0, name: 'Macro Liquidity & Rotation', status: 'WARN', reason: 'Half size', metrics: { sizeMultiplier: 0.5 } },
      { gate: 1, name: 'Fractal Regime (Hurst)', status: 'VETO', reason: 'Noise zone H=0.512', metrics: { assetHurst: 0.512 } },
      { gate: 2, name: 'Structural Confluence', status: 'BLOCKED', reason: 'Blocked', metrics: { nearestObDistPct: 0.48 } },
      { gate: 3, name: 'Derivatives Positioning', status: 'BLOCKED', reason: 'Blocked', metrics: { fundingPct8h: 0.01 } },
      { gate: 4, name: 'Micro-Absorption (CVD + MSS)', status: 'BLOCKED', reason: 'Blocked', metrics: { spreadBps: 0.002 } },
      { gate: 5, name: 'Risk Geometry (>= 3.0R Net)', status: 'BLOCKED', reason: 'Blocked', metrics: { rrRatio: 13.04 } },
    ],
    recentFills: [
      {
        symbol: 'BTCUSDT',
        side: 'LONG',
        action: 'OPEN',
        qty: 0.25,
        fillPrice: 62_625,
        feeUsd: 7.83,
        slippageUsd: 0.12,
        realizedPnlUsd: 0,
        executionClass: 'DISCRETIONARY_OVERRIDE',
        verdictAtFill: 'VETOED',
        vetoedByGate: 1,
      },
    ],
  };

  for (const prompt of ['Audit Current Setup', 'Explain Active Veto', 'Challenge My Last Fill']) {
    const reply = generateOfflineSocraticReply(prompt, ctx);
    assert.ok(reply.trim().endsWith('?'), `Expected reply to end with a question: ${reply}`);
    assert.ok(reply.includes('0.512'), `Expected live Hurst in reply: ${reply}`);
    assert.ok(!reply.includes('`'), `Expected zero backticks in reply: ${reply}`);
    assert.ok(!reply.includes('RANDOM_WALK_VETO'), `Expected plain English instead of enum token: ${reply}`);
    assert.ok(!reply.includes('DISCRETIONARY_OVERRIDE'), `Expected plain English instead of enum token: ${reply}`);
  }

  const fillChallenge = generateOfflineSocraticReply('Challenge My Last Fill', ctx);
  assert.ok(fillChallenge.toLowerCase().includes('discretionary override'));
});

test('server-side tutor client parses /api/tutor responses cleanly, extracts non-thought parts, and never sends client API keys', async () => {
  assert.equal(DEFAULT_TUTOR_MODEL, 'gemini-4-hydrogen');

  // 1. Non-thought candidate part extraction ignores internal reasoning thoughts
  const extracted = extractGeminiResponseText({
    candidates: [
      {
        finishReason: 'STOP',
        content: {
          parts: [
            { text: 'internal reasoning...', thought: true },
            { text: 'Hurst is 0.512—dead inside the random-walk band. ' },
            { text: 'Why pay 5 bps taker fees for a coin flip?' },
          ],
        },
      },
    ],
    text: undefined,
  });
  assert.equal(
    extracted.text,
    'Hurst is 0.512—dead inside the random-walk band. Why pay 5 bps taker fees for a coin flip?'
  );
  assert.equal(extracted.finishReason, 'STOP');

  // 2. Thought-only response surfaces empty text + exact finishReason
  const emptyExtracted = extractGeminiResponseText({
    candidates: [
      {
        finishReason: 'MAX_TOKENS',
        content: {
          parts: [{ text: 'thought only', thought: true }],
        },
      },
    ],
    text: '',
  });
  assert.equal(emptyExtracted.text, '');
  assert.equal(emptyExtracted.finishReason, 'MAX_TOKENS');

  // 3. parseTutorApiResponse handles valid JSON, error JSON, HTML fallback, and empty replies
  const okParsed = parseTutorApiResponse({
    rawText: JSON.stringify({
      reply: 'Gate 1 vetoed this setup at H 0.512. What confirms persistence?',
      model: 'gemini-4-hydrogen',
    }),
    status: 200,
    ok: true,
    contentType: 'application/json; charset=utf-8',
    fallbackModel: DEFAULT_TUTOR_MODEL,
  });
  assert.equal(okParsed.reply, 'Gate 1 vetoed this setup at H 0.512. What confirms persistence?');
  assert.equal(okParsed.model, 'gemini-4-hydrogen');

  assert.throws(
    () =>
      parseTutorApiResponse({
        rawText: JSON.stringify({ error: 'GEMINI_API_KEY is not configured in the server environment.' }),
        status: 503,
        ok: false,
        contentType: 'application/json',
        fallbackModel: DEFAULT_TUTOR_MODEL,
      }),
    /GEMINI_API_KEY is not configured/
  );

  assert.throws(
    () =>
      parseTutorApiResponse({
        rawText: '<!doctype html><html><body>SPA</body></html>',
        status: 200,
        ok: true,
        contentType: 'text/html',
        fallbackModel: DEFAULT_TUTOR_MODEL,
      }),
    /HTML instead of JSON/
  );

  assert.throws(
    () =>
      parseTutorApiResponse({
        rawText: JSON.stringify({ reply: '' }),
        status: 200,
        ok: true,
        contentType: 'application/json',
        fallbackModel: DEFAULT_TUTOR_MODEL,
      }),
    /empty response/
  );

  // 4. requestGeminiTutorReply posts strictly to /api/tutor without any client API key
  const originalFetch = globalThis.fetch;
  const capturedRequests: Array<{ url: string; body: Record<string, unknown> | null }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedRequests.push({
      url: String(input),
      body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null,
    });
    return new Response(
      JSON.stringify({
        reply: 'Hurst is 0.535 in the random-walk band. Why pay 5 bps taker drag here?',
        model: 'gemini-4-hydrogen',
      }),
      {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      }
    );
  }) as typeof fetch;

  try {
    const result = await requestGeminiTutorReply({
      prompt: 'Audit Current Setup',
      model: 'gemini-2.0-flash', // retired model should auto-upgrade to DEFAULT_TUTOR_MODEL
      telemetry: {
        activeLens: 'global-flow',
        executionDeskStatus: 'EXECUTION DESK NOT OPENED YET',
        synced: false,
        candleCount: 0,
        macroRegime: 'Stage 2',
        tier1ZScores: [],
        tier2ZScores: [],
        symbol: 'BTCUSDT',
        interval: '15m',
        htfInterval: null,
        direction: 'LONG',
        livePrice: 68_000,
        hurstAsset: null,
        hurstRegime: 'EXECUTION DESK NOT OPENED YET',
        hurstRatio: null,
        volatilityZScore: null,
        absorptionIndex: null,
        cvdScore: null,
        nearestObDistPct: null,
        nearestGannLevel: null,
        vpPosition: { vah: null, poc: null, val: null },
        vpDistancesPct: { pocPct: null, vahPct: null, valPct: null },
        spreadBps: null,
        fundingRatePct: 0.01,
        cvd1sUsd: 0,
        verdict: 'EXECUTION DESK NOT OPENED YET',
        craneState: 'EXECUTION DESK NOT OPENED YET',
        craneScore: null,
        vetoedByGate: null,
        rrRatio: null,
        stopLoss: null,
        targetPrice: null,
        gates: [],
        recentFills: [],
      },
      history: [],
    });

    assert.equal(capturedRequests.length, 1);
    const req = capturedRequests[0];
    assert.equal(req.url, '/api/tutor');
    assert.ok(req.body !== null);
    assert.equal(req.body.model, DEFAULT_TUTOR_MODEL);
    assert.equal('apiKey' in req.body, false);
    assert.equal(result.model, DEFAULT_TUTOR_MODEL);
    assert.ok(result.reply.includes('0.535'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('requestGeminiTutorReply completes 2-phase chat -> tool_calls -> tool_result loop with local coordinates', async () => {
  const originalFetch = globalThis.fetch;
  const capturedBodies: Array<Record<string, unknown>> = [];

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    capturedBodies.push(body);

    if (body.mode === 'chat') {
      return new Response(
        JSON.stringify({
          type: 'tool_calls',
          model: 'gemini-4-hydrogen',
          functionCalls: [
            { id: 'fc-1', name: 'mark_trendline', args: { direction: 'DESCENDING' } },
            { id: 'fc-2', name: 'mark_support_resistance', args: { maxLevels: 4 } },
          ],
          modelParts: [
            { functionCall: { id: 'fc-1', name: 'mark_trendline', args: { direction: 'DESCENDING' } } },
            { functionCall: { id: 'fc-2', name: 'mark_support_resistance', args: { maxLevels: 4 } } },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({
        type: 'text',
        text: 'Marked descending resistance at $68,940 (3 touches) and 4 S/R bands. With Gate 1 vetoed at H 0.512, why expect trendline rejection to hold?',
        reply: 'Marked descending resistance at $68,940 (3 touches) and 4 S/R bands. With Gate 1 vetoed at H 0.512, why expect trendline rejection to hold?',
        model: 'gemini-4-hydrogen',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const res = await requestGeminiTutorReply({
      prompt: 'Mark Trendline & S/R',
      model: 'gemini-4-hydrogen',
      telemetry: {
        activeLens: 'inferno-desk',
        executionDeskStatus: 'SYNCED',
        synced: true,
        candleCount: 1000,
        macroRegime: 'Stage 2',
        tier1ZScores: [],
        tier2ZScores: [],
        symbol: 'BTCUSDT',
        interval: '15m',
        htfInterval: '1h',
        direction: 'LONG',
        livePrice: 68_420,
        hurstAsset: 0.512,
        hurstRegime: 'RANDOM_WALK_VETO',
        hurstRatio: 0.54,
        volatilityZScore: -0.1,
        absorptionIndex: 0.9,
        cvdScore: 30,
        nearestObDistPct: 0.4,
        nearestGannLevel: null,
        vpPosition: { vah: 69_000, poc: 68_100, val: 67_500 },
        vpDistancesPct: { pocPct: -0.47, vahPct: 0.85, valPct: -1.34 },
        spreadBps: 0.002,
        fundingRatePct: 0.01,
        cvd1sUsd: 1200,
        verdict: 'VETOED',
        craneState: 'DORMANT',
        craneScore: 0,
        vetoedByGate: 1,
        rrRatio: 3.2,
        stopLoss: 67_800,
        targetPrice: 69_900,
        gates: [],
        recentFills: [],
      },
      history: [],
      onExecuteToolCalls: (calls) => ({
        functionResponses: calls.map((c) => ({
          id: c.id,
          name: c.name,
          response: { ok: true, snapped: true },
        })),
        summaries: ['Marked descending resistance at $68,940.'],
      }),
    });

    assert.equal(capturedBodies.length, 2);
    assert.equal(capturedBodies[0].mode, 'chat');
    assert.equal(capturedBodies[1].mode, 'tool_result');
    assert.ok(Array.isArray(capturedBodies[1].modelParts));
    assert.ok(Array.isArray(capturedBodies[1].functionResponses));
    assert.deepEqual(res.executedTools, ['mark_trendline', 'mark_support_resistance']);
    assert.ok(res.reply.includes('$68,940'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

