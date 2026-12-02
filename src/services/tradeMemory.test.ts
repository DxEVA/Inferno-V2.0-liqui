import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createInitialPaperJournalState,
  executeFifoPaperOrder,
  type ClosedFifoTrade,
  type GateAuditSnapshot,
} from './paperJournal';
import {
  buildMemoryTraceEntry,
  buildToolDedupeKey,
  MAX_STEPS,
  requestGeminiTutorReply,
  verifyMentorClaims,
  type TutorTelemetryContext,
} from './socraticTutorService';
import {
  auditCardToFunctionResponse,
  formatCompactVetoCode,
  radarToFunctionResponse,
  rankCraneRadarItems,
  type CraneAuditCardData,
} from '../quant/craneAuditRunner';
import { hasAxisPillCollision } from '../components/InfernoQuantCanvas';
import {
  appendAutoPostMortemsToState,
  computeConditionDistance,
  createEmptyTradeMemoryState,
  deleteDeskRuleInState,
  generateBaselinePostMortem,
  loadTradeMemoryState,
  MAX_DESK_RULES,
  MAX_POST_MORTEMS,
  queryTradeMemory,
  saveTradeMemoryState,
  upsertDeskRuleInState,
  type TradeConditionSnapshot,
} from './tradeMemory';
import { runSuiteEMemoryAndAgentGuardrails } from '../utils/systemAudit';

function makeDummyAudit(overrides?: Partial<GateAuditSnapshot>): GateAuditSnapshot {
  return {
    capturedAt: 1_700_000_000_000,
    symbol: 'BTCUSDT',
    interval: '15m',
    direction: 'LONG',
    macroRegimeLabel: 'Stage 2 · Liquidity Expansion',
    assetZScore: 1.1,
    hurstAsset: 0.62,
    hurstRegime: 'PERSISTENT_TREND',
    nearestObDistPct: 0.25,
    vpPoc: 67800,
    vpVah: 69000,
    vpVal: 66500,
    gannConfluence: 'Sq9 +90° at $68,200 (0.30%)',
    fundingRate: 0.0001,
    cvd1sUsd: 2500,
    rrRatio: 3.3,
    verdict: 'EXECUTE',
    vetoedByGate: null,
    gates: [],
    ...overrides,
  };
}

function makeClosedTrade(
  id: string,
  cond: TradeConditionSnapshot | undefined,
  opts: {
    symbol?: string;
    side?: 'LONG' | 'SHORT';
    grossPnlUsd?: number;
    netPnlUsd: number;
    grossR?: number | null;
    netR?: number | null;
    wasOverride?: boolean;
    vetoedByGate?: number | null;
    closedAt?: number;
  }
): ClosedFifoTrade {
  const closedAt = opts.closedAt ?? 1_700_000_000_000;
  return {
    id,
    lotId: `LOT-${id}`,
    symbol: opts.symbol ?? 'BTCUSDT',
    side: opts.side ?? cond?.direction ?? 'LONG',
    qty: 1,
    entryPrice: 68000,
    exitPrice: opts.netPnlUsd >= 0 ? 69000 : 67500,
    openedAt: closedAt - 60_000,
    closedAt,
    grossPnlUsd: opts.grossPnlUsd ?? opts.netPnlUsd + 12,
    feeUsd: 8,
    slippageUsd: 4,
    netPnlUsd: opts.netPnlUsd,
    initialStopLoss: 67500,
    grossR: opts.grossR !== undefined ? opts.grossR : 1.0,
    netR: opts.netR !== undefined ? opts.netR : 0.9,
    executionClass: opts.wasOverride ? 'DISCRETIONARY_OVERRIDE' : 'DISCIPLINED',
    entryOrderType: 'MARKET_TAKER',
    exitOrderType: 'MARKET_TAKER',
    auditSnapshot: makeDummyAudit({
      symbol: opts.symbol ?? 'BTCUSDT',
      direction: opts.side ?? cond?.direction ?? 'LONG',
      hurstAsset: cond?.hurst ?? 0.55,
      verdict: opts.wasOverride ? 'VETOED' : 'EXECUTE',
      vetoedByGate: opts.vetoedByGate ?? (opts.wasOverride ? 1 : null),
    }),
    conditionSnapshot: cond,
  };
}

function makeTelemetry(overrides?: Partial<TutorTelemetryContext>): TutorTelemetryContext {
  return {
    activeLens: 'inferno-desk',
    executionDeskStatus: 'SYNCED',
    synced: true,
    candleCount: 1000,
    macroRegime: 'Stage 2 · Liquidity Expansion',
    tier1ZScores: [],
    tier2ZScores: [],
    symbol: 'BTCUSDT',
    interval: '15m',
    htfInterval: '1h',
    direction: 'LONG',
    livePrice: 68000,
    hurstAsset: 0.535,
    hurstRegime: 'RANDOM_WALK_VETO',
    hurstRatio: 0.51,
    volatilityZScore: 0.8,
    absorptionIndex: 1.2,
    cvdScore: 52,
    nearestObDistPct: 0.35,
    nearestGannLevel: 'Sq9 +90° at $68,200 (0.29%)',
    vpPosition: { vah: 69000, poc: 67800, val: 66500 },
    vpDistancesPct: { pocPct: -0.29, vahPct: 1.47, valPct: -2.21 },
    spreadBps: 0.14,
    fundingRatePct: 0.01,
    cvd1sUsd: -450,
    verdict: 'VETOED',
    craneState: 'DORMANT',
    craneScore: 41,
    craneVetoReason: 'Gate 1 Random Walk Veto',
    vetoedByGate: 1,
    rrRatio: 2.1,
    stopLoss: 67400,
    targetPrice: 69260,
    riskDirection: 'LONG',
    gates: [],
    recentFills: [],
    ...overrides,
  };
}

test('tradeMemory: fixed-domain Euclidean ranking picks closest Hurst + F&G #1 with zero NaN on 0, 1, or legacy trades', () => {
  const target: TradeConditionSnapshot = {
    hurst: 0.65,
    gannDistancePct: 0.3,
    fundingRateZScore: -0.8,
    fearGreed: 30,
    gate0Stage: 2,
    craneState: 'STRIKE',
    direction: 'LONG',
    wasOverride: false,
    sector: 'Layer 1',
    interval: '15m',
  };

  // 0 trades
  const emptyRes = queryTradeMemory(target, [], createEmptyTradeMemoryState());
  assert.equal(emptyRes.nearest3.length, 0);
  assert.equal(emptyRes.nearest20Stats.sampleSize, 0);
  assert.equal(emptyRes.nearest20Stats.winRatePct, 0);
  assert.ok(Number.isFinite(emptyRes.nearest20Stats.avgNetR));

  // 1 legacy trade (no conditionSnapshot)
  const legacyTrade = makeClosedTrade('LEGACY-1', undefined, {
    netPnlUsd: 150,
    netR: 1.25,
  });
  const singleRes = queryTradeMemory(target, [legacyTrade], createEmptyTradeMemoryState());
  assert.equal(singleRes.nearest3.length, 1);
  assert.equal(singleRes.nearest3[0].id, 'LEGACY-1');
  assert.ok(Number.isFinite(singleRes.nearest3[0].similarityPct));
  assert.equal(singleRes.nearest20Stats.winRatePct, 100);
  assert.equal(singleRes.nearest20Stats.avgNetR, 1.25);

  // 5 synthetic trades
  const trades: ClosedFifoTrade[] = [
    makeClosedTrade(
      'T-FAR',
      { ...target, hurst: 0.22, fearGreed: 92, direction: 'SHORT', wasOverride: true, craneState: 'DORMANT', gate0Stage: 4 },
      { netPnlUsd: -250, netR: -1.1, wasOverride: true }
    ),
    makeClosedTrade(
      'T-CLOSEST',
      { ...target, hurst: 0.66, fearGreed: 31, gannDistancePct: 0.35 },
      { netPnlUsd: 420, netR: 2.2 }
    ),
    makeClosedTrade(
      'T-MID-WIN',
      { ...target, hurst: 0.54, fearGreed: 48, gannDistancePct: 1.2 },
      { netPnlUsd: 190, netR: 0.9 }
    ),
    makeClosedTrade(
      'T-MID-LOSS',
      { ...target, hurst: 0.45, fearGreed: 65, wasOverride: true, craneState: 'DORMANT' },
      { netPnlUsd: -140, netR: -0.7, wasOverride: true }
    ),
    makeClosedTrade(
      'T-TREND-WIN',
      { ...target, hurst: 0.74, fearGreed: 42 },
      { netPnlUsd: 310, netR: 1.7 }
    ),
  ];

  const ranked = queryTradeMemory(target, trades, createEmptyTradeMemoryState());
  assert.equal(ranked.nearest3[0].id, 'T-CLOSEST');
  assert.equal(ranked.nearest20Stats.sampleSize, 5);
  assert.equal(ranked.nearest20Stats.winRatePct, 60); // 3 wins / 5
  assert.equal(ranked.nearest20Stats.overrideLossRatePct, 100); // 2 override losses / 2 overrides
  assert.ok(ranked.nearest3[0].similarityPct >= ranked.nearest3[1].similarityPct);

  // Exact match distance is 0, similarity 100
  const exact = computeConditionDistance(target, target);
  assert.equal(exact.distance, 0);
  assert.equal(exact.similarityPct, 100);
});

test('tradeMemory: Desk Rules cap at 3 replacing oldest, Post-Mortems cap at 5, baseline flags fee cliff & override losses', () => {
  let state = createEmptyTradeMemoryState();
  state = upsertDeskRuleInState(state, 'Rule 1 oldest', 1000).nextState;
  state = upsertDeskRuleInState(state, 'Rule 2 middle', 2000).nextState;
  state = upsertDeskRuleInState(state, 'Rule 3 newest', 3000).nextState;
  assert.equal(state.activeRules.length, MAX_DESK_RULES);

  const fourth = upsertDeskRuleInState(state, 'Rule 4 replaces oldest', 4000);
  assert.equal(fourth.replacedOldest, true);
  assert.equal(fourth.nextState.activeRules.length, MAX_DESK_RULES);
  assert.ok(!fourth.nextState.activeRules.some((r) => r.text === 'Rule 1 oldest'));
  assert.ok(fourth.nextState.activeRules.some((r) => r.text === 'Rule 4 replaces oldest'));

  const deleted = deleteDeskRuleInState(fourth.nextState, fourth.nextState.activeRules[0].id);
  assert.equal(deleted.activeRules.length, 2);

  // Baseline post-mortem flags
  const feeCliffTrade = makeClosedTrade('PM-FEE', undefined, {
    grossPnlUsd: 10,
    netPnlUsd: -2,
    grossR: 0.25,
    netR: -0.05,
    closedAt: 10_000,
  });
  const feePm = generateBaselinePostMortem(feeCliffTrade);
  assert.match(feePm, /fee-drag cliff/i);

  const overrideLoss = makeClosedTrade('PM-OVR', undefined, {
    grossPnlUsd: -100,
    netPnlUsd: -112,
    grossR: -0.9,
    netR: -1.0,
    wasOverride: true,
    vetoedByGate: 1,
    closedAt: 11_000,
  });
  const ovrPm = generateBaselinePostMortem(overrideLoss);
  assert.match(ovrPm, /Gate 1 override loss/i);

  // Post-mortem cap at 5
  const sixTrades = Array.from({ length: 6 }, (_, i) =>
    makeClosedTrade(`PM-${i + 1}`, undefined, {
      netPnlUsd: i % 2 === 0 ? 100 : -50,
      netR: i % 2 === 0 ? 1.0 : -0.5,
      closedAt: 20_000 + i * 1000,
    })
  );
  const withPms = appendAutoPostMortemsToState(deleted, sixTrades);
  assert.equal(withPms.recentPostMortems.length, MAX_POST_MORTEMS);
  assert.equal(withPms.recentPostMortems[0].tradeId, 'PM-6'); // newest first

  // Storage round-trip
  const memMap = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => memMap.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memMap.set(k, v);
    },
  };
  saveTradeMemoryState(withPms, mockStorage);
  const reloaded = loadTradeMemoryState(mockStorage);
  assert.equal(reloaded.activeRules.length, 2);
  assert.equal(reloaded.recentPostMortems.length, MAX_POST_MORTEMS);
});

test('paperJournal: conditionSnapshot propagates cleanly from FIFO lot entry to ClosedFifoTrade', () => {
  const snap: TradeConditionSnapshot = {
    hurst: 0.61,
    gannDistancePct: 0.45,
    fundingRateZScore: -0.5,
    fearGreed: 38,
    gate0Stage: 2,
    craneState: 'STRIKE',
    direction: 'LONG',
    wasOverride: false,
    sector: 'Layer 1',
    interval: '15m',
  };
  const s0 = createInitialPaperJournalState(100_000);
  const openRes = executeFifoPaperOrder(s0, {
    symbol: 'BTCUSDT',
    side: 'LONG',
    qty: 1,
    orderType: 'LIMIT_MAKER',
    referencePrice: 68000,
    orderBook: null,
    stopLoss: 67000,
    takeProfit: 71000,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeDummyAudit(),
    conditionSnapshot: snap,
    timestamp: 1000,
  });
  assert.equal(openRes.nextState.openLots[0].conditionSnapshot?.hurst, 0.61);

  const closeRes = executeFifoPaperOrder(openRes.nextState, {
    symbol: 'BTCUSDT',
    side: 'SHORT',
    qty: 1,
    orderType: 'MARKET_TAKER',
    referencePrice: 69000,
    orderBook: null,
    stopLoss: null,
    takeProfit: null,
    executionClass: 'DISCIPLINED',
    auditSnapshot: makeDummyAudit(),
    timestamp: 2000,
  });
  assert.equal(closeRes.nextState.closedTrades.length, 1);
  assert.equal(closeRes.nextState.closedTrades[0].conditionSnapshot?.hurst, 0.61);
  assert.equal(closeRes.nextState.closedTrades[0].conditionSnapshot?.fearGreed, 38);
});

test('socraticTutorService: Claim Guard detects Hurst drift > 0.03 and CraneState mismatch while ignoring "Crane Strike"', () => {
  const telemetry = makeTelemetry({ hurstAsset: 0.535, craneState: 'DORMANT' });

  // Clean reply mentioning engine name "Crane Strike" should PASS
  const clean = verifyMentorClaims(
    'Crane Strike audit shows Hurst is 0.535 and engine state is DORMANT. Why risk taker fees here?',
    telemetry
  );
  assert.equal(clean.verified, true);

  // Drifted Hurst > 0.03 should flag CHECK
  const badHurst = verifyMentorClaims(
    'Hurst is 0.720 in persistent trend on BTCUSDT. What confirms your breakout?',
    telemetry
  );
  assert.equal(badHurst.verified, false);
  assert.match(badHurst.note, /Hurst 0\.720/);

  // Contradicting Crane state should flag CHECK
  const badState = verifyMentorClaims(
    'With Hurst at 0.535, the engine is in STRIKE right now. Where is your stop?',
    telemetry
  );
  assert.equal(badState.verified, false);
  assert.match(badState.note, /State STRIKE contradicts live DORMANT/);
});

test('socraticTutorService: canonical Loop Guard dedupe key ignores key ordering & client never sends apiKey', async () => {
  assert.equal(
    buildToolDedupeKey('mark_support_resistance', { maxLevels: 4, lookbackBars: 240 }),
    buildToolDedupeKey('mark_support_resistance', { lookbackBars: 240, maxLevels: 4 })
  );

  const seenBodies: Array<Record<string, unknown>> = [];
  const mockFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    seenBodies.push(parsed);
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () =>
        JSON.stringify({
          type: 'text',
          model: 'gemini-4-hydrogen',
          reply: 'Hurst is 0.535 in DORMANT state. What falsifies your setup?',
          usageMetadata: { promptTokens: 210, outputTokens: 22 },
        }),
    } as unknown as Response;
  }) as unknown as typeof fetch;

  const res = await requestGeminiTutorReply({
    prompt: 'Audit setup',
    model: 'gemini-4-hydrogen',
    telemetry: makeTelemetry(),
    history: [],
    transport: mockFetch,
  });

  assert.equal(seenBodies.length, 1);
  assert.equal('apiKey' in seenBodies[0], false);
  assert.equal(res.claimAudit.verified, true);
  assert.equal(res.usage?.promptTokens, 210);
  assert.equal(res.usage?.outputTokens, 22);
  assert.equal(res.usage?.totalTokenCount, 232);
  assert.equal(res.trace.some((e) => e.kind === 'telemetry'), true);
  assert.equal(res.trace.some((e) => e.kind === 'memory'), true);
  assert.equal(res.trace.some((e) => e.kind === 'llm'), true);
  assert.equal(res.trace.some((e) => e.kind === 'claim_check' && e.status === 'VERIFIED'), true);
  assert.equal(MAX_STEPS, 4);
});

test('socraticTutorService: parses Gemini usageMetadata including thoughtsTokenCount cleanly', async () => {
  const mockFetch = (async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () =>
      JSON.stringify({
        type: 'text',
        model: 'gemini-4-hydrogen',
        reply: 'BTCUSDT Hurst is 0.535 in DORMANT regime. What proves positive expectancy?',
        usageMetadata: {
          promptTokenCount: 412,
          candidatesTokenCount: 38,
          thoughtsTokenCount: 150,
          totalTokenCount: 600,
        },
      }),
  })) as unknown as typeof fetch;

  const res = await requestGeminiTutorReply({
    prompt: 'Explain current regime',
    model: 'gemini-4-hydrogen',
    telemetry: makeTelemetry(),
    history: [],
    transport: mockFetch,
  });

  assert.equal(res.executedTools.length, 0);
  assert.equal(res.usage?.promptTokenCount, 412);
  assert.equal(res.usage?.candidatesTokenCount, 38);
  assert.equal(res.usage?.thoughtsTokenCount, 150);
  assert.equal(res.usage?.totalTokenCount, 600);
  assert.deepEqual(
    res.trace.map((e) => e.kind),
    ['telemetry', 'memory', 'llm', 'claim_check']
  );
});

test('systemAudit: Suite E golden guardrails pass all 3 checks without mutating localStorage', async () => {
  const report = await runSuiteEMemoryAndAgentGuardrails();
  assert.equal(report.status, 'PASS');
  assert.equal(report.sandboxMutatedLocalStorage, false);
  assert.equal(report.checks.length, 3);
  for (const check of report.checks) {
    assert.equal(check.passed, true, `Expected Suite E check ${check.name} to pass`);
  }
});

test('cross-symbol chaining: run_crane_strike_audit on AVAXUSDT auto-propagates symbol to mark_trendline, trims step 2 payload, and surfaces model fallback', async () => {
  const postedBodies: Array<Record<string, unknown>> = [];
  const executedCalls: Array<{ name: string; args?: Record<string, unknown> }> = [];
  let callIdx = 0;

  const mockFetch = (async (_url: string, init?: RequestInit) => {
    postedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
    callIdx += 1;

    if (callIdx === 1) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () =>
          JSON.stringify({
            type: 'tool_calls',
            requestedModel: 'gemini-4-hydrogen',
            model: 'gemini-3.1-flash-lite',
            fallbackUsed: true,
            functionCalls: [{ id: 'c1', name: 'run_crane_strike_audit', args: { symbol: 'AVAXUSDT' } }],
            rawModelContent: {
              role: 'model',
              parts: [{ functionCall: { id: 'c1', name: 'run_crane_strike_audit', args: { symbol: 'AVAXUSDT' } } }],
            },
            modelParts: [],
          }),
      };
    }

    if (callIdx === 2) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () =>
          JSON.stringify({
            type: 'tool_calls',
            requestedModel: 'gemini-3.1-flash-lite',
            model: 'gemini-3.1-flash-lite',
            fallbackUsed: false,
            // Gemini omits symbol on mark_trendline — client must propagate AVAXUSDT!
            functionCalls: [{ id: 'c2', name: 'mark_trendline', args: { direction: 'DESCENDING' } }],
            rawModelContent: {
              role: 'model',
              parts: [{ functionCall: { id: 'c2', name: 'mark_trendline', args: { direction: 'DESCENDING' } } }],
            },
            modelParts: [],
          }),
      };
    }

    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () =>
        JSON.stringify({
          type: 'text',
          requestedModel: 'gemini-3.1-flash-lite',
          model: 'gemini-3.1-flash-lite',
          fallbackUsed: false,
          reply: 'AVAXUSDT shows Hurst 0.562 with a descending trendline marked—what invalidation holds?',
        }),
    };
  }) as unknown as typeof fetch;

  const res = await requestGeminiTutorReply({
    prompt: 'Audit AVAX and mark descending trendline',
    model: 'gemini-4-hydrogen',
    telemetry: { ...makeTelemetry(), symbol: 'BTCUSDT', openLotsCount: 2, closedTradesCount: 0 },
    history: [{ role: 'user', text: 'earlier context' }],
    tradeMemory: null,
    onExecuteToolCalls: async (calls) => {
      executedCalls.push(calls[0]);
      if (calls[0].name === 'run_crane_strike_audit') {
        return {
          functionResponses: [
            { id: calls[0].id, name: calls[0].name, response: { ok: true, symbol: 'AVAXUSDT', state: 'STALKING', hurst: 0.562 } },
          ],
          summaries: ['Audited AVAXUSDT 15m/1h: STALKING'],
        };
      }
      return {
        functionResponses: [
          { id: calls[0].id, name: calls[0].name, response: { ok: true, symbol: calls[0].args?.symbol } },
        ],
        summaries: ['AVAXUSDT: Marked descending trendline'],
      };
    },
    transport: mockFetch,
  });

  // Auto-propagated AVAXUSDT onto mark_trendline
  assert.equal(executedCalls[1].name, 'mark_trendline');
  assert.equal(executedCalls[1].args?.symbol, 'AVAXUSDT');

  // Tool trace entry records AVAXUSDT
  const trendTrace = res.trace.find((t) => t.toolName === 'mark_trendline');
  assert.equal(trendTrace?.symbol, 'AVAXUSDT');

  // Step 0 sends full telemetry + history; Step 1 & 2 omit history and tradeMemory bloat
  assert.ok(Array.isArray(postedBodies[0].history));
  assert.equal(postedBodies[1].history, undefined);
  assert.equal(postedBodies[1].tradeMemory, undefined);
  assert.equal(postedBodies[2].history, undefined);
  assert.equal((postedBodies[1].telemetry as Record<string, unknown>).gates, undefined);

  // Model fallback surfaced cleanly
  assert.equal(res.requestedModel, 'gemini-4-hydrogen');
  assert.equal(res.model, 'gemini-3.1-flash-lite');
  assert.equal(res.fallbackUsed, true);

  // Memory trace notes open lots when 0 closed trades exist
  const memTrace = res.trace.find((t) => t.kind === 'memory');
  assert.match(memTrace?.label ?? '', /0 closed · 2 open lots/);
});

test('compact functionResponse & veto codes: auditCardToFunctionResponse and radarToFunctionResponse strip bloat and cap radar to top 5', () => {
  const makeCard = (symbol: string, score: number, gate: number | null, state: CraneAuditCardData['state']): CraneAuditCardData => ({
    symbol,
    interval: '15m',
    htfInterval: '1h',
    direction: 'LONG',
    currentPrice: 123.456789,
    state,
    craneScore: score,
    verdict: state === 'ARMED' ? 'EXECUTE' : 'VETOED',
    vetoReason: gate === 1 ? 'Hurst H=0.491 inside random-walk dead zone (0.45-0.55) requiring stand down immediately' : null,
    vetoedByGate: gate,
    hurst: 0.491234,
    hurstRegime: 'RANDOM_WALK_VETO',
    gate0: { status: 'PASS', macroRegime: 'LIQUIDITY_EXPANSION', sizeMultiplier: 1, reason: 'Macro ok' },
    gates: [
      { gate: 0, name: 'Macro', status: 'PASS', reason: 'ok' },
      { gate: 1, name: 'Hurst', status: 'VETO', reason: 'noise' },
      { gate: 2, name: 'Gann', status: 'PASS', reason: 'ok' },
      { gate: 3, name: 'Liq', status: 'PASS', reason: 'ok' },
      { gate: 4, name: 'MSS', status: 'PASS', reason: 'ok' },
      { gate: 5, name: 'RR', status: 'PASS', reason: 'ok' },
    ],
    geometry: state === 'ARMED' ? { entry: 120.123, stopLoss: 118.456, tp1Poc: 126.789, netRR: 3.456, direction: 'LONG', isCoreG5: true } : null,
    evaluatedAt: Date.now(),
  });

  const compactAudit = auditCardToFunctionResponse(makeCard('SOLUSDT', 62, 1, 'DORMANT'));
  assert.equal(compactAudit.price, 123.46);
  assert.equal(compactAudit.hurst, 0.491);
  assert.equal(compactAudit.vetoCode, 'G1: Hurst Noise');
  assert.equal(compactAudit.gates, undefined);
  assert.equal(compactAudit.gate0, undefined);

  const cards = [
    makeCard('BTCUSDT', 88, null, 'ARMED'),
    makeCard('ETHUSDT', 74, 2, 'STALKING'),
    makeCard('SOLUSDT', 68, 3, 'DORMANT'),
    makeCard('AVAXUSDT', 64, 4, 'DORMANT'),
    makeCard('SUIUSDT', 59, 5, 'DORMANT'),
    makeCard('LINKUSDT', 51, 1, 'DORMANT'),
    makeCard('DOGEUSDT', 44, 0, 'DORMANT'),
  ];
  const rows = rankCraneRadarItems(cards);
  const compactRadar = radarToFunctionResponse({
    interval: '15m',
    htfInterval: '1h',
    scannedCount: rows.length,
    rows,
    evaluatedAt: Date.now(),
  });
  const top5 = compactRadar.top5 as Array<Record<string, unknown>>;
  assert.equal(top5.length, 5);
  assert.deepEqual(Object.keys(top5[0]).sort(), ['hurst', 'rank', 'score', 'state', 'symbol', 'vetoCode']);
  assert.equal(top5[0].vetoCode, 'LONG 3.5R');
  assert.equal(formatCompactVetoCode({ state: 'DORMANT', vetoedByGate: 1 }), 'G1: Hurst Noise');
  assert.equal(formatCompactVetoCode({ state: 'DORMANT', vetoedByGate: 2 }), 'G2: Killzone/Gann');
  assert.equal(formatCompactVetoCode({ state: 'DORMANT', vetoedByGate: 3 }), 'G3: Low Liq');
  assert.equal(formatCompactVetoCode({ state: 'DORMANT', vetoedByGate: 4 }), 'G4: No MSS');
  assert.equal(formatCompactVetoCode({ state: 'DORMANT', vetoedByGate: 5 }), 'G5: R:R < 3R');
});

test('hasAxisPillCollision enforces strict >= 20px vertical separation on right price axis', () => {
  assert.equal(hasAxisPillCollision(200, [200], 20), true);
  assert.equal(hasAxisPillCollision(219, [200], 20), true);
  assert.equal(hasAxisPillCollision(181, [200], 20), true);
  assert.equal(hasAxisPillCollision(220, [200], 20), false);
  assert.equal(hasAxisPillCollision(180, [200], 20), false);
  assert.equal(hasAxisPillCollision(250, [200, 265], 20), true);
  assert.equal(hasAxisPillCollision(250, [200, 270], 20), false);
});

test('buildMemoryTraceEntry clearly reports (0 closed · N open lots) when positions are still open', () => {
  const zeroClosedWithOpen = buildMemoryTraceEntry(
    {
      totalClosedTrades: 0,
      nearest20Stats: { sampleSize: 0, winRatePct: 0, avgNetR: 0, totalNetR: 0, overrideLossRatePct: 0 },
      nearest3: [],
      activeRules: [],
      recentPostMortems: [],
    },
    1
  );
  assert.match(zeroClosedWithOpen.label, /\(0 closed · 1 open lot\)/);
  assert.equal(zeroClosedWithOpen.output?.openLotsCount, 1);
});
