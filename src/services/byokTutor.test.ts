import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSystemInstructionWithContext,
  callGeminiDirect,
  clearUserGeminiKey,
  DEFAULT_TUTOR_MODEL,
  DIRECT_BYOK_FALLBACK_MODEL,
  getStoredTutorModel,
  getStoredUserGeminiKey,
  isRecoverableServerTutorError,
  requestGeminiTutorReply,
  sanitizeApiKeyFromText,
  saveTutorModel,
  saveUserGeminiKey,
  testUserGeminiKeyDirect,
  TUTOR_TOOL_DECLARATIONS,
  USER_GEMINI_KEY_STORAGE_KEY,
  type TutorTelemetryContext,
} from './socraticTutorService';

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & {
  map: Map<string, string>;
} {
  const map = new Map<string, string>();
  return {
    map,
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
    removeItem(k: string) {
      map.delete(k);
    },
  };
}

function makeTelemetry(): TutorTelemetryContext {
  return {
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
    livePrice: 68_420,
    hurstAsset: 0.625,
    hurstRegime: 'PERSISTENT_TREND',
    hurstRatio: 0.58,
    volatilityZScore: 0.9,
    absorptionIndex: 2.1,
    cvdScore: 74,
    nearestObDistPct: 0.25,
    nearestGannLevel: 'Sq9 +90° at $68,620 (0.29%)',
    vpPosition: { vah: 69_200, poc: 68_100, val: 67_400 },
    vpDistancesPct: { pocPct: -0.47, vahPct: 1.14, valPct: -1.49 },
    spreadBps: 0.08,
    fundingRatePct: 0.01,
    cvd1sUsd: 4_800,
    verdict: 'EXECUTE',
    craneState: 'STRIKE',
    craneScore: 84,
    craneVetoReason: null,
    vetoedByGate: null,
    rrRatio: 3.4,
    stopLoss: 67_600,
    targetPrice: 71_208,
    riskDirection: 'LONG',
    gates: [
      { gate: 0, name: 'Macro Liquidity', status: 'PASS', reason: 'Stage 2', metrics: {} },
      { gate: 1, name: 'Fractal Regime', status: 'PASS', reason: 'H=0.625', metrics: {} },
    ],
    recentFills: [],
    openLotsCount: 1,
    closedTradesCount: 3,
  };
}

test('shared tutorPromptSpec declares all 11 exact tools and preserves gemini-2.5-flash in storage', () => {
  const names = TUTOR_TOOL_DECLARATIONS.map((t) => t.name).sort();
  assert.deepEqual(names, [
    'clear_annotations',
    'inspect_derivatives_gravity',
    'mark_order_blocks',
    'mark_support_resistance',
    'mark_trendline',
    'mark_volume_profile',
    'query_trade_memory',
    'render_ledger_report',
    'run_crane_strike_audit',
    'save_desk_lesson',
    'scan_crane_radar',
  ]);

  const store = createMemoryStorage();
  saveTutorModel('gemini-2.5-flash', store);
  assert.equal(getStoredTutorModel(store), 'gemini-2.5-flash');

  // Retired legacy models still auto-upgrade cleanly
  saveTutorModel('gemini-2.0-flash', store);
  assert.equal(getStoredTutorModel(store), DEFAULT_TUTOR_MODEL);

  // BYOK key storage round-trip
  saveUserGeminiKey('  AIzaSyUnitTestKey1234567890abcdef  ', store);
  assert.equal(store.getItem(USER_GEMINI_KEY_STORAGE_KEY), 'AIzaSyUnitTestKey1234567890abcdef');
  assert.equal(getStoredUserGeminiKey(store), 'AIzaSyUnitTestKey1234567890abcdef');
  clearUserGeminiKey(store);
  assert.equal(getStoredUserGeminiKey(store), '');
});

test('requestGeminiTutorReply routes directly to generativelanguage.googleapis.com with x-goog-api-key, chains tools preserving thoughtSignature, and never touches /api/tutor', async () => {
  const fakeKey = 'AIzaSyDirectBrowserTestKey0987654321xyz';
  const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
  let hop = 0;

  const mockTransport = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    calls.push({ url, headers, body });

    const stepIdx = hop++;
    if (stepIdx === 0) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                role: 'model',
                parts: [
                  { thought: true, text: 'Checking AVAXUSDT audit before drawing.' },
                  {
                    functionCall: {
                      id: 'fc-direct-1',
                      name: 'run_crane_strike_audit',
                      args: { symbol: 'AVAXUSDT', interval: '15m' },
                    },
                    thoughtSignature: 'DIRECT_THOUGHT_SIG_ALPHA',
                  },
                ],
              },
            },
          ],
          usageMetadata: {
            promptTokenCount: 310,
            candidatesTokenCount: 28,
            thoughtsTokenCount: 40,
            totalTokenCount: 378,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              role: 'model',
              parts: [
                {
                  text: 'AVAXUSDT prints Hurst 0.625 in state STRIKE across all six gates. What exact invalidation print kills your thesis before stop execution?',
                },
              ],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 410,
          candidatesTokenCount: 34,
          thoughtsTokenCount: 15,
          totalTokenCount: 459,
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const res = await requestGeminiTutorReply({
    prompt: 'Audit AVAXUSDT 15m',
    model: 'gemini-4-hydrogen',
    telemetry: makeTelemetry(),
    history: [],
    userApiKey: fakeKey,
    transport: mockTransport,
    onExecuteToolCalls: (toolCalls) => ({
      functionResponses: toolCalls.map((c) => ({
        id: c.id,
        name: c.name,
        response: { ok: true, symbol: 'AVAXUSDT', state: 'STRIKE', hurst: 0.625, score: 84 },
      })),
      summaries: ['AVAXUSDT 15m · STRIKE (84/100)'],
    }),
  });

  assert.equal(calls.length, 2);
  for (const c of calls) {
    assert.ok(
      c.url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent'),
      `Expected direct Google endpoint, got ${c.url}`
    );
    assert.equal(c.url.includes('/api/tutor'), false);
    assert.equal(c.url.includes(fakeKey), false, 'API key must NEVER be in URL query string');
    assert.equal(c.headers['x-goog-api-key'], fakeKey);
    assert.ok(Array.isArray(c.body.tools), 'Shared tools must be sent to direct Gemini REST API');
  }

  // Verify step 1 preserved exact rawModelContent including thoughtSignature and functionCall.id
  const step1Contents = calls[1].body.contents as Array<{ role?: string; parts?: Array<Record<string, unknown>> }>;
  const modelTurn = step1Contents.find((entry) => entry.role === 'model');
  const fcPart = modelTurn?.parts?.find((p) => p.thoughtSignature === 'DIRECT_THOUGHT_SIG_ALPHA') as
    | { thoughtSignature?: string; functionCall?: { id?: string } }
    | undefined;
  assert.equal(fcPart?.thoughtSignature, 'DIRECT_THOUGHT_SIG_ALPHA');
  assert.equal(fcPart?.functionCall?.id, 'fc-direct-1');

  // Verify result metadata, usage accumulation, transport tagging, and zero key leakage
  assert.equal(res.transportMode, 'DIRECT_BYOK');
  assert.equal(res.model, 'gemini-4-hydrogen');
  assert.equal(res.fallbackUsed, false);
  assert.deepEqual(res.executedTools, ['run_crane_strike_audit']);
  assert.equal(res.usage?.totalTokenCount, 837);
  assert.equal(res.claimAudit.verified, true);
  assert.ok(res.trace.some((t) => t.kind === 'llm' && t.label.includes('[DIRECT BYOK]')));
  assert.equal(JSON.stringify(res).includes(fakeKey), false, 'API key must NEVER appear in response or trace');
});

test('callGeminiDirect automatically falls back to gemini-2.5-flash on 404 or 400 location/model errors and scrubs keys from errors', async () => {
  const fakeKey = 'AIzaSyFallbackSecretKey1122334455667788';
  const hitUrls: string[] = [];

  const transport404 = (async (input: RequestInfo | URL) => {
    const url = String(input);
    hitUrls.push(url);
    if (url.includes('gemini-4-hydrogen')) {
      return new Response(
        JSON.stringify({
          error: {
            code: 404,
            status: 'NOT_FOUND',
            message: `Model gemini-4-hydrogen not found for key ${fakeKey}`,
          },
        }),
        { status: 404, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              role: 'model',
              parts: [{ text: 'Fallback succeeded cleanly. What invalidates your stop?' }],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 18, totalTokenCount: 138 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const fallbackRes = await callGeminiDirect({
    apiKey: fakeKey,
    model: 'gemini-4-hydrogen',
    contents: [{ role: 'user', parts: [{ text: 'Audit BTCUSDT' }] }],
    systemInstruction: buildSystemInstructionWithContext({ step: 1, telemetry: makeTelemetry() }),
    transport: transport404,
  });

  assert.equal(hitUrls.length, 2);
  assert.ok(hitUrls[0].includes('gemini-4-hydrogen'));
  assert.ok(hitUrls[1].includes(DIRECT_BYOK_FALLBACK_MODEL));
  assert.equal(fallbackRes.payload.type, 'text');
  assert.equal(fallbackRes.payload.model, DIRECT_BYOK_FALLBACK_MODEL);
  assert.equal(fallbackRes.payload.fallbackUsed, true);
  assert.ok(fallbackRes.fallbackNote?.includes('404'));
  assert.equal(fallbackRes.fallbackNote?.includes(fakeKey), false, 'Key must be scrubbed from fallbackNote');

  // Verify 400 error scrubbing when both primary and fallback fail
  const transport400 = (async () =>
    new Response(
      JSON.stringify({
        error: {
          code: 400,
          status: 'FAILED_PRECONDITION',
          message: `User location is not supported for API key ${fakeKey}`,
        },
      }),
      { status: 400, headers: { 'content-type': 'application/json' } }
    )) as unknown as typeof fetch;

  await assert.rejects(
    () =>
      callGeminiDirect({
        apiKey: fakeKey,
        model: 'gemini-4-hydrogen',
        contents: [{ role: 'user', parts: [{ text: 'Hello' }] }],
        systemInstruction: 'Test',
        transport: transport400,
      }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.ok(err.message.includes('User location is not supported'));
      assert.equal(err.message.includes(fakeKey), false);
      assert.ok(err.message.includes('[REDACTED_KEY]'));
      return true;
    }
  );
});

test('requestGeminiTutorReply routes cleanly to /api/tutor with SERVER_PROXY transport when userApiKey is empty', async () => {
  const urls: string[] = [];
  const serverTransport = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    return new Response(
      JSON.stringify({
        type: 'text',
        reply: 'Hurst is 0.625 in state STRIKE. Where does your thesis break?',
        model: 'gemini-4-hydrogen',
        usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 20, totalTokenCount: 220 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const res = await requestGeminiTutorReply({
    prompt: 'Audit setup',
    model: 'gemini-4-hydrogen',
    telemetry: makeTelemetry(),
    history: [],
    userApiKey: '',
    transport: serverTransport,
  });

  assert.deepEqual(urls, ['/api/tutor']);
  assert.equal(res.transportMode, 'SERVER_PROXY');
  assert.ok(res.trace.some((t) => t.kind === 'llm' && t.label.includes('[SERVER PROXY]')));
});

test('testUserGeminiKeyDirect verifies 1-token direct check, fallback, and error sanitization', async () => {
  const fakeKey = 'AIzaSyTestPingKey1234567890abcdef';
  const okTransport = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    assert.equal(headers['x-goog-api-key'], fakeKey);
    if (url.includes('gemini-4-hydrogen')) {
      return new Response(
        JSON.stringify({ error: { code: 404, message: 'Not found' } }),
        { status: 404, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  const pingOk = await testUserGeminiKeyDirect(fakeKey, 'gemini-4-hydrogen', okTransport);
  assert.equal(pingOk.ok, true);
  assert.equal(pingOk.model, DIRECT_BYOK_FALLBACK_MODEL);
  assert.equal(pingOk.fallbackUsed, true);
  assert.ok(pingOk.label.includes('Connected (Direct Browser'));

  assert.equal(isRecoverableServerTutorError('400 FAILED_PRECONDITION: User location is not supported'), true);
  assert.equal(isRecoverableServerTutorError('HTTP 429 RESOURCE_EXHAUSTED'), true);
  assert.equal(isRecoverableServerTutorError('GEMINI_API_KEY is not configured in the server environment.'), true);
  assert.equal(isRecoverableServerTutorError('Random syntax failure'), false);

  assert.equal(
    sanitizeApiKeyFromText(`Failed with key ${fakeKey} and AIzaSyAnotherFakeKey0987654321`, fakeKey),
    'Failed with key [REDACTED_KEY] and [REDACTED_KEY]'
  );
});
