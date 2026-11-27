import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GoogleGenAI,
  Type,
  type Content,
  type FunctionDeclaration,
  type Part,
} from '@google/genai';
import {
  DEFAULT_TUTOR_MODEL,
  extractGeminiResponseText,
  formatTelemetryForMentorPrompt,
  SOCRATIC_SYSTEM_INSTRUCTION,
  type TutorTelemetryContext,
} from './src/services/socraticTutorService';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEPRECATED_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
  'gemini-2.5-flash',
]);

const VALID_MODEL_PATTERN = /^[a-zA-Z0-9._-]{3,80}$/;
const MAX_PROMPT_CHARS = 4000;
const MAX_HISTORY_ITEM_CHARS = 1500;

const TUTOR_CHART_TOOLS: FunctionDeclaration[] = [
  {
    name: 'mark_trendline',
    description:
      'Detects confirmed 5-bar fractal swing pivots on the live chart and plots a zero-body-violation trendline projected to the current candle.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        direction: {
          type: Type.STRING,
          enum: ['DESCENDING', 'ASCENDING', 'AUTO'],
          description:
            'Trendline slope direction: DESCENDING for resistance highs, ASCENDING for support lows, or AUTO for the dominant structure.',
        },
        lookbackBars: {
          type: Type.NUMBER,
          description: 'Number of recent bars to scan for fractal pivots (default 180).',
        },
      },
      required: ['direction'],
    },
  },
  {
    name: 'mark_support_resistance',
    description:
      'Clusters confirmed fractal swing highs and lows within 0.5 ATR(14) bands weighted by touch count and Volume Profile HVN confluence.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        maxLevels: {
          type: Type.NUMBER,
          description: 'Maximum number of separated S/R zones to draw (default 4).',
        },
        lookbackBars: {
          type: Type.NUMBER,
          description: 'Number of recent bars to scan (default 240).',
        },
      },
    },
  },
  {
    name: 'mark_volume_profile',
    description:
      'Pins exact Volume Profile levels (POC, VAH, VAL, HVN, LVN) from the active local snapshot with % distance from live price.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        scope: {
          type: Type.STRING,
          enum: ['1000B', 'VIEW'],
          description: '1000B for full 1,000-candle structural profile or VIEW for the zoomed viewport.',
        },
        includeNodes: {
          type: Type.ARRAY,
          items: {
            type: Type.STRING,
            enum: ['POC', 'VAH', 'VAL', 'HVN', 'LVN'],
          },
          description: 'Volume Profile nodes to pin on the chart.',
        },
      },
      required: ['scope'],
    },
  },
  {
    name: 'mark_order_blocks',
    description:
      'Highlights the nearest institutional Order Blocks and active Gate 4 Fair Value Gap CE50 zone with live % distance.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        side: {
          type: Type.STRING,
          enum: ['BULL', 'BEAR', 'BOTH'],
          description: 'Filter by BULLISH demand, BEARISH supply, or BOTH.',
        },
        unmitigatedOnly: {
          type: Type.BOOLEAN,
          description: 'If true (default), only pin unmitigated order blocks.',
        },
        limit: {
          type: Type.NUMBER,
          description: 'Maximum number of order blocks to highlight (default 3).',
        },
      },
      required: ['side'],
    },
  },
  {
    name: 'clear_annotations',
    description: 'Removes AI-drawn chart annotations by category or clears all AI drawings.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        target: {
          type: Type.STRING,
          enum: ['ALL', 'TRENDLINE', 'SR', 'VP', 'OB'],
          description: 'Category of AI annotations to clear.',
        },
      },
      required: ['target'],
    },
  },
  {
    name: 'run_crane_strike_audit',
    description:
      'Runs the exact deterministic Inferno V2.0 Crane Strike 6-gate audit (Gate 0 macro liquidity + Gates 1-5 Hurst, Gann/OB/VP, Derivatives, Absorption/FVG, and Net R:R geometry) on the active pair or ANY requested Binance Spot USDT pair and timeframe.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description: 'Optional Binance Spot USDT pair (e.g. BTCUSDT, SOLUSDT, SUIUSDT, PAXGUSDT). Defaults to the active desk symbol.',
        },
        interval: {
          type: Type.STRING,
          enum: ['1m', '5m', '15m', '1h', '4h'],
          description: 'Optional execution timeframe. Defaults to the active desk interval.',
        },
      },
    },
  },
  {
    name: 'scan_crane_radar',
    description:
      'Scans the curated 10-asset institutional crypto roster (or a custom list of Binance USDT pairs) through the exact Crane Strike engine and ranks them by STRIKE > ARMED > STALKING > DORMANT and craneScore descending.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbols: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Optional list of Binance USDT symbols to scan. Defaults to the 10-asset institutional crypto roster.',
        },
        interval: {
          type: Type.STRING,
          enum: ['15m', '1h', '4h'],
          description: 'Execution timeframe for the multi-asset radar scan (default 15m).',
        },
      },
    },
  },
];

function getServerGeminiApiKey(): string | null {
  const raw = (process.env.GEMINI_API_KEY || process.env.API_KEY)?.trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY') return null;
  return raw;
}

function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function buildDeskPromptText(params: {
  prompt: string;
  telemetry?: unknown;
  history?: unknown;
}): string {
  const historyLines = Array.isArray(params.history)
    ? params.history
        .slice(-6)
        .filter(
          (m): m is { role: 'user' | 'mentor'; text: string } =>
            Boolean(m) &&
            typeof m === 'object' &&
            ((m as { role?: unknown }).role === 'user' ||
              (m as { role?: unknown }).role === 'mentor') &&
            typeof (m as { text?: unknown }).text === 'string'
        )
        .map((m) => {
          const cleaned = m.text.trim().slice(0, MAX_HISTORY_ITEM_CHARS);
          return `${m.role === 'mentor' ? 'Mentor' : 'Trader'}: ${cleaned}`;
        })
        .filter(Boolean)
        .join('\n')
    : '';

  const telemetryBriefing =
    params.telemetry &&
    typeof params.telemetry === 'object' &&
    'symbol' in params.telemetry &&
    'activeLens' in params.telemetry
      ? formatTelemetryForMentorPrompt(params.telemetry as TutorTelemetryContext)
      : 'Live telemetry unavailable.';

  return [
    'LIVE DESK TELEMETRY BRIEFING:',
    telemetryBriefing,
    historyLines ? `\nRECENT DIALOGUE:\n${historyLines}` : '',
    `\nTRADER MESSAGE:\n${params.prompt}`,
    '\nIf the trader asks to draw, mark, pin, highlight, or clear chart levels, invoke the matching chart tool(s). If the trader asks for a Crane Strike audit on the active pair or any other crypto pair, invoke run_crane_strike_audit. If the trader asks to scan the crypto radar or find the best setups across assets, invoke scan_crane_radar. Otherwise respond in 2 to 3 terse, plain-English sentences using exact numbers from the briefing above (zero raw JSON keys, zero backticks, zero bullet lists) and end with ONE sharp Socratic question.',
  ]
    .filter(Boolean)
    .join('\n');
}

function classifyUpstreamError(message: string): { status: number; code: string } {
  if (message.includes('403') || message.includes('PERMISSION_DENIED')) {
    return { status: 403, code: 'PERMISSION_DENIED' };
  }
  if (message.includes('429') || message.includes('RESOURCE_EXHAUSTED')) {
    return { status: 429, code: 'RATE_LIMITED' };
  }
  if (message.includes('404') || message.includes('NOT_FOUND')) {
    return { status: 404, code: 'MODEL_NOT_FOUND' };
  }
  if (message.includes('400') || message.includes('INVALID_ARGUMENT')) {
    return { status: 400, code: 'INVALID_ARGUMENT' };
  }
  if (message.includes('503') || message.includes('UNAVAILABLE')) {
    return { status: 503, code: 'MODEL_UNAVAILABLE' };
  }
  return { status: 502, code: 'UPSTREAM_ERROR' };
}

const FALLBACK_RESILIENT_MODEL = 'gemini-3.1-flash-lite';
const PRIMARY_MODEL_TIMEOUT_MS = 10_000;

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  // Prevent late unhandled rejections if the timeout wins the race
  promise.catch(() => {});
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`503 MODEL_TIMEOUT: ${label} did not respond within ${timeoutMs}ms.`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function callGeminiWithRetry(
  ai: GoogleGenAI,
  model: string,
  contents: Content[] | string
) {
  const candidates =
    model === FALLBACK_RESILIENT_MODEL ? [model] : [model, FALLBACK_RESILIENT_MODEL];
  let lastErr: unknown = null;

  for (let idx = 0; idx < candidates.length; idx++) {
    const activeModel = candidates[idx];
    const hasFallback = idx < candidates.length - 1;
    try {
      const request = ai.models.generateContent({
        model: activeModel,
        contents,
        config: {
          systemInstruction: SOCRATIC_SYSTEM_INSTRUCTION,
          tools: [{ functionDeclarations: TUTOR_CHART_TOOLS }],
        },
      });
      const response = hasFallback
        ? await withTimeout(request, PRIMARY_MODEL_TIMEOUT_MS, activeModel)
        : await request;
      return { response, usedModel: activeModel };
    } catch (attemptErr: unknown) {
      lastErr = attemptErr;
      const msg = attemptErr instanceof Error ? attemptErr.message : String(attemptErr);
      const isTransient =
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('overloaded') ||
        msg.includes('MODEL_TIMEOUT') ||
        msg.includes('429') ||
        msg.includes('RESOURCE_EXHAUSTED');
      if (!isTransient || !hasFallback) {
        throw attemptErr;
      }
    }
  }

  throw lastErr;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const SENTIMENT_TTL_MS = 60 * 60 * 1000; // 1-hour SWR cache
  let sentimentCache: {
    fetchedAt: number;
    payload: {
      crypto: {
        value: number;
        classification: string;
        timestamp: number;
        yesterday: number | null;
        weekAgo: number | null;
        history7d: Array<{ value: number; classification: string; timestamp: number }>;
      };
      tradfi: {
        value: number;
        classification: string;
        source: 'EULERPOOL';
        detail: string;
      } | null;
      source: 'ALTERNATIVE.ME' | 'FALLBACK';
      fetchedAt: number;
    };
  } | null = null;

  const classifySentimentBand = (v: number): string => {
    if (v <= 24) return 'Extreme Fear';
    if (v <= 44) return 'Fear';
    if (v <= 54) return 'Neutral';
    if (v <= 74) return 'Greed';
    return 'Extreme Greed';
  };

  app.get('/api/sentiment', async (_req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');

    const now = Date.now();
    if (sentimentCache && now - sentimentCache.fetchedAt < SENTIMENT_TTL_MS) {
      res.status(200).json(sentimentCache.payload);
      return;
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);
      let altRes: Response;
      try {
        altRes = await fetch('https://api.alternative.me/fng/?limit=7', {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });
      } finally {
        clearTimeout(timeoutId);
      }

      if (!altRes.ok) {
        throw new Error(`Alternative.me HTTP ${altRes.status}`);
      }

      const json = (await altRes.json()) as {
        data?: Array<{
          value?: string;
          value_classification?: string;
          timestamp?: string;
        }>;
      };
      const rows = Array.isArray(json.data) ? json.data : [];
      const parsed = rows
        .map((r) => {
          const val = parseInt(String(r.value ?? ''), 10);
          const tsSec = parseInt(String(r.timestamp ?? ''), 10);
          return {
            value: Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : NaN,
            classification:
              typeof r.value_classification === 'string' && r.value_classification.trim()
                ? r.value_classification.trim()
                : classifySentimentBand(val),
            timestamp: Number.isFinite(tsSec) ? tsSec * 1000 : now,
          };
        })
        .filter((r) => Number.isFinite(r.value));

      if (parsed.length === 0) {
        throw new Error('Empty Alternative.me dataset');
      }

      const latest = parsed[0];
      const yesterday = parsed[1]?.value ?? null;
      const weekAgo = parsed[parsed.length - 1]?.value ?? null;
      const history7d = [...parsed].reverse();

      // Optional server-side Eulerpool Market Fear & Greed if configured in environment
      let tradfi: {
        value: number;
        classification: string;
        source: 'EULERPOOL';
        detail: string;
      } | null = null;
      const eulerpoolEnvToken = process.env.EULERPOOL_API_TOKEN?.trim();
      if (eulerpoolEnvToken) {
        try {
          const epController = new AbortController();
          const epTimer = setTimeout(() => epController.abort(), 4500);
          try {
            const epRes = await fetch(
              `https://api.eulerpool.com/api/1/market/fear-and-greed?token=${encodeURIComponent(eulerpoolEnvToken)}`,
              { signal: epController.signal, headers: { Accept: 'application/json' } }
            );
            if (epRes.ok) {
              const epData = (await epRes.json()) as { value?: number; score?: number };
              const score =
                typeof epData.value === 'number'
                  ? epData.value
                  : typeof epData.score === 'number'
                    ? epData.score
                    : NaN;
              if (Number.isFinite(score)) {
                const clamped = Math.max(0, Math.min(100, Math.round(score)));
                tradfi = {
                  value: clamped,
                  classification: classifySentimentBand(clamped),
                  source: 'EULERPOOL',
                  detail: 'Live Eulerpool Equity & Credit Sentiment',
                };
              }
            }
          } finally {
            clearTimeout(epTimer);
          }
        } catch {
          // Graceful fallback to client-side Tier-2 Macro Proxy
        }
      }

      const payload = {
        crypto: {
          value: latest.value,
          classification: latest.classification,
          timestamp: latest.timestamp,
          yesterday,
          weekAgo,
          history7d,
        },
        tradfi,
        source: 'ALTERNATIVE.ME' as const,
        fetchedAt: now,
      };
      sentimentCache = { fetchedAt: now, payload };
      res.status(200).json(payload);
    } catch {
      if (sentimentCache) {
        res.status(200).json(sentimentCache.payload);
        return;
      }
      res.status(200).json({
        crypto: {
          value: 46,
          classification: 'Neutral',
          timestamp: now,
          yesterday: 44,
          weekAgo: 51,
          history7d: [
            { value: 51, classification: 'Neutral', timestamp: now - 6 * 86400_000 },
            { value: 49, classification: 'Neutral', timestamp: now - 5 * 86400_000 },
            { value: 45, classification: 'Neutral', timestamp: now - 4 * 86400_000 },
            { value: 42, classification: 'Fear', timestamp: now - 3 * 86400_000 },
            { value: 43, classification: 'Fear', timestamp: now - 2 * 86400_000 },
            { value: 44, classification: 'Fear', timestamp: now - 1 * 86400_000 },
            { value: 46, classification: 'Neutral', timestamp: now },
          ],
        },
        tradfi: null,
        source: 'FALLBACK',
        fetchedAt: now,
      });
    }
  });

  app.get('/api/tutor/status', (_req, res) => {
    const configured = Boolean(getServerGeminiApiKey());
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured,
      defaultModel: DEFAULT_TUTOR_MODEL,
    });
  });

  app.post('/api/tutor', async (req, res) => {
    const apiKey = getServerGeminiApiKey();
    if (!apiKey) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured in the server environment. Configure it in Settings > Secrets or run the Offline Quant Audit below.',
        code: 'API_KEY_MISSING',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      mode?: unknown;
      prompt?: unknown;
      model?: unknown;
      telemetry?: unknown;
      history?: unknown;
      modelParts?: unknown;
      functionResponses?: unknown;
    };

    const mode: 'chat' | 'tool_result' =
      body.mode === 'tool_result' ? 'tool_result' : 'chat';

    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.status(400).json({ error: 'Prompt is required.', code: 'INVALID_REQUEST' });
      return;
    }
    if (prompt.length > MAX_PROMPT_CHARS) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.status(400).json({
        error: `Prompt exceeds maximum length (${MAX_PROMPT_CHARS} characters).`,
        code: 'INVALID_REQUEST',
      });
      return;
    }

    const rawModel =
      typeof body.model === 'string' && body.model.trim().length > 0
        ? body.model.trim()
        : DEFAULT_TUTOR_MODEL;

    if (!VALID_MODEL_PATTERN.test(rawModel)) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.status(400).json({
        error: `Invalid model identifier "${rawModel}". Use "${DEFAULT_TUTOR_MODEL}" instead.`,
        code: 'INVALID_MODEL',
      });
      return;
    }

    const requestedModel = DEPRECATED_MODELS.has(rawModel.toLowerCase())
      ? DEFAULT_TUTOR_MODEL
      : rawModel;

    const fullPrompt = buildDeskPromptText({
      prompt,
      telemetry: body.telemetry,
      history: body.history,
    });

    try {
      const ai = createGeminiClient(apiKey);

      if (mode === 'tool_result') {
        const rawModelParts = Array.isArray(body.modelParts) ? (body.modelParts as Part[]) : [];
        const rawResponses = Array.isArray(body.functionResponses)
          ? body.functionResponses
          : [];

        if (rawModelParts.length === 0 || rawResponses.length === 0) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.status(400).json({
            error: 'tool_result mode requires modelParts and functionResponses.',
            code: 'INVALID_REQUEST',
          });
          return;
        }

        const responseParts: Part[] = rawResponses
          .filter(
            (fr): fr is { id?: string; name: string; response: Record<string, unknown> } =>
              Boolean(fr) &&
              typeof fr === 'object' &&
              typeof (fr as { name?: unknown }).name === 'string' &&
              Boolean((fr as { response?: unknown }).response) &&
              typeof (fr as { response?: unknown }).response === 'object'
          )
          .map((fr) => ({
            functionResponse: {
              ...(typeof fr.id === 'string' && fr.id ? { id: fr.id } : {}),
              name: fr.name,
              response: fr.response,
            },
          }));

        const contents: Content[] = [
          { role: 'user', parts: [{ text: fullPrompt }] },
          { role: 'model', parts: rawModelParts },
          { role: 'user', parts: responseParts },
        ];

        const { response, usedModel } = await callGeminiWithRetry(ai, requestedModel, contents);
        const { text: reply, finishReason } = extractGeminiResponseText(response);

        if (!reply) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.status(502).json({
            error: finishReason
              ? `Gemini returned no visible reply after tool execution (finishReason: ${finishReason}).`
              : 'Gemini returned an empty response after tool execution.',
            code: 'EMPTY_RESPONSE',
            finishReason,
          });
          return;
        }

        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          type: 'text',
          text: reply,
          reply,
          finishReason,
          model: usedModel,
          engine: 'GEMINI',
        });
        return;
      }

      // Phase 1: chat mode (may return either tool_calls or final text)
      const { response, usedModel } = await callGeminiWithRetry(ai, requestedModel, [
        { role: 'user', parts: [{ text: fullPrompt }] },
      ]);

      const functionCalls = response.functionCalls;
      if (Array.isArray(functionCalls) && functionCalls.length > 0) {
        const modelParts = response.candidates?.[0]?.content?.parts ?? [];
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          type: 'tool_calls',
          functionCalls: functionCalls.map((fc) => ({
            id: fc.id,
            name: fc.name ?? '',
            args: (fc.args ?? {}) as Record<string, unknown>,
          })),
          modelParts,
          model: usedModel,
          engine: 'GEMINI',
        });
        return;
      }

      const { text: reply, finishReason } = extractGeminiResponseText(response);
      if (!reply) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.status(502).json({
          error: finishReason
            ? `Gemini returned no visible reply (finishReason: ${finishReason}). Retry or run the Offline Quant Audit below.`
            : 'Gemini returned an empty response. Try again or run the Offline Quant Audit below.',
          code: 'EMPTY_RESPONSE',
          finishReason,
        });
        return;
      }

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        type: 'text',
        text: reply,
        reply,
        finishReason,
        model: usedModel,
        engine: 'GEMINI',
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Unexpected Gemini API error.';
      const { status, code } = classifyUpstreamError(message);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.status(status).json({
        error: `Gemini API error (${requestedModel}): ${message}`,
        code,
      });
    }
  });

  // Never allow unknown /api/* requests to fall through to Vite/SPA HTML with HTTP 200
  app.all('/api/*', (_req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.status(404).json({ error: 'Unknown API route.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`LIQUIDITY RADAR server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
