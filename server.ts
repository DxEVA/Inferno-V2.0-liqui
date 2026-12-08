import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FunctionCallingConfigMode,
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
import {
  formatTradeMemoryForMentorPrompt,
  type TradeMemoryContext,
} from './src/services/tradeMemory';
import {
  CRYPTO_RSS_FEEDS,
  NEWS_CACHE_TTL_MS,
  parseRssXml,
  sanitizeNewsSymbol,
  scoreAndFilterCatalysts,
  type RawRssCatalystItem,
} from './src/services/newsFeed';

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
        symbol: {
          type: Type.STRING,
          description:
            'Optional Binance Spot USDT pair (e.g. AVAXUSDT, SOLUSDT). If different from the active chart, automatically switches Inferno Desk and hydrates candles before marking.',
        },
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
        symbol: {
          type: Type.STRING,
          description:
            'Optional Binance Spot USDT pair (e.g. AVAXUSDT, SOLUSDT). If different from the active chart, automatically switches Inferno Desk and hydrates candles before marking.',
        },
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
        symbol: {
          type: Type.STRING,
          description:
            'Optional Binance Spot USDT pair (e.g. AVAXUSDT, SOLUSDT). If different from the active chart, automatically switches Inferno Desk and hydrates candles before marking.',
        },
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
        symbol: {
          type: Type.STRING,
          description:
            'Optional Binance Spot USDT pair (e.g. AVAXUSDT, SOLUSDT). If different from the active chart, automatically switches Inferno Desk and hydrates candles before marking.',
        },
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
  {
    name: 'query_trade_memory',
    description:
      'Queries the trader’s local condition-ranked FIFO trade memory matcher for the nearest historical setups, win rate, average Net R, override loss rate, active Desk Rules, and recent post-mortems.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: {
          type: Type.STRING,
          description: 'Optional Binance USDT symbol filter (e.g. BTCUSDT, ETHUSDT). Omit to match across all symbols.',
        },
        overridesOnly: {
          type: Type.BOOLEAN,
          description: 'If true, restrict memory matching strictly to historical discretionary override trades.',
        },
      },
    },
  },
  {
    name: 'save_desk_lesson',
    description:
      'Saves a concise, falsifiable Desk Rule (strictly capped at 3 active rules, replacing oldest when full) and/or updates a specific closed trade’s post-mortem lesson (capped at 5 recent post-mortems).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        rule: {
          type: Type.STRING,
          description: 'Concise 1-sentence operational Desk Rule distilled from closed-trade evidence.',
        },
        tradeId: {
          type: Type.STRING,
          description: 'Optional closed trade ID (e.g. TRD-...) whose post-mortem lesson should be saved or refined.',
        },
        postMortem: {
          type: Type.STRING,
          description: 'Concise 1-sentence post-mortem lesson for the specified tradeId.',
        },
      },
    },
  },
  {
    name: 'render_ledger_report',
    description:
      'Computes deterministic FIFO ledger attribution grouped by SECTOR, PLAYBOOK, SYMBOL, UTC_DAY, or UTC_WEEK and renders an inline diverging horizontal bar chart inside the Mentor stream.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        groupBy: {
          type: Type.STRING,
          enum: ['SECTOR', 'PLAYBOOK', 'SYMBOL', 'UTC_DAY', 'UTC_WEEK'],
          description: 'Grouping dimension for closed FIFO trade attribution.',
        },
        metric: {
          type: Type.STRING,
          enum: ['NET_R', 'WIN_RATE', 'NET_PNL_USD'],
          description: 'Primary ranking and bar metric (default NET_R).',
        },
      },
      required: ['groupBy'],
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
  tradeMemory?: unknown;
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

  const memoryBriefing =
    params.tradeMemory &&
    typeof params.tradeMemory === 'object' &&
    'nearest20Stats' in params.tradeMemory
      ? formatTradeMemoryForMentorPrompt(params.tradeMemory as TradeMemoryContext)
      : '';

  return [
    'LIVE DESK TELEMETRY BRIEFING:',
    telemetryBriefing,
    memoryBriefing ? `\n${memoryBriefing}` : '',
    historyLines ? `\nRECENT DIALOGUE:\n${historyLines}` : '',
    `\nTRADER MESSAGE:\n${params.prompt}`,
    '\nIf the trader asks to draw, mark, pin, highlight, or clear chart levels, invoke the matching chart tool(s). If the trader asks for a Crane Strike audit or multi-asset radar scan, invoke run_crane_strike_audit or scan_crane_radar. If the trader asks to chart or compare ledger performance by sector, playbook, override vs crane, symbol, or UTC rollup, invoke render_ledger_report. If the trader asks to reflect on trade history, post-mortems, or update Desk Rules, invoke query_trade_memory and/or save_desk_lesson. Otherwise respond in 2 to 3 terse, plain-English sentences using exact numbers from the briefing above (zero raw JSON keys, zero backticks, zero bullet lists) and end with ONE sharp Socratic question.',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildSystemInstructionWithContext(params: {
  telemetry?: unknown;
  tradeMemory?: unknown;
  step?: number;
}): string {
  // Steps 2–4 (step >= 1): keep system instruction lean without re-injecting the full telemetry & memory blob
  if (typeof params.step === 'number' && params.step >= 1) {
    if (
      params.telemetry &&
      typeof params.telemetry === 'object' &&
      'symbol' in params.telemetry
    ) {
      const t = params.telemetry as Partial<TutorTelemetryContext>;
      const hurstTxt =
        typeof t.hurstAsset === 'number' && Number.isFinite(t.hurstAsset)
          ? `H=${t.hurstAsset.toFixed(3)}`
          : 'H=n/a';
      const priceTxt =
        typeof t.livePrice === 'number' && Number.isFinite(t.livePrice)
          ? `$${Number(t.livePrice.toFixed(2))}`
          : '';
      return `${SOCRATIC_SYSTEM_INSTRUCTION}\n\nACTIVE DESK ANCHOR: ${t.symbol ?? 'BTCUSDT'} ${t.interval ?? '15m'} ${priceTxt} (${hurstTxt}, ${t.craneState ?? 'SYNCED'}). Use the compact tool outputs already in the thread; do not re-call identical tools.`;
    }
    return SOCRATIC_SYSTEM_INSTRUCTION;
  }

  const telemetryBriefing =
    params.telemetry &&
    typeof params.telemetry === 'object' &&
    'symbol' in params.telemetry &&
    'activeLens' in params.telemetry
      ? formatTelemetryForMentorPrompt(params.telemetry as TutorTelemetryContext)
      : '';

  const memoryBriefing =
    params.tradeMemory &&
    typeof params.tradeMemory === 'object' &&
    'nearest20Stats' in params.tradeMemory
      ? formatTradeMemoryForMentorPrompt(params.tradeMemory as TradeMemoryContext)
      : '';

  if (!telemetryBriefing && !memoryBriefing) {
    return SOCRATIC_SYSTEM_INSTRUCTION;
  }

  return [
    SOCRATIC_SYSTEM_INSTRUCTION,
    telemetryBriefing ? `\nLIVE DESK TELEMETRY SNAPSHOT:\n${telemetryBriefing}` : '',
    memoryBriefing ? `\n${memoryBriefing}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function extractUsageSummary(response: {
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
}):
  | {
      promptTokenCount: number;
      candidatesTokenCount: number;
      thoughtsTokenCount: number;
      totalTokenCount: number;
      promptTokens: number;
      outputTokens: number;
    }
  | undefined {
  const u = response.usageMetadata;
  if (!u) return undefined;
  const promptTokenCount =
    typeof u.promptTokenCount === 'number' && Number.isFinite(u.promptTokenCount)
      ? u.promptTokenCount
      : 0;
  const candidatesTokenCount =
    typeof u.candidatesTokenCount === 'number' && Number.isFinite(u.candidatesTokenCount)
      ? u.candidatesTokenCount
      : 0;
  const thoughtsTokenCount =
    typeof u.thoughtsTokenCount === 'number' && Number.isFinite(u.thoughtsTokenCount)
      ? u.thoughtsTokenCount
      : 0;
  const totalTokenCount =
    typeof u.totalTokenCount === 'number' && Number.isFinite(u.totalTokenCount)
      ? u.totalTokenCount
      : promptTokenCount + candidatesTokenCount + thoughtsTokenCount;
  if (totalTokenCount === 0 && promptTokenCount === 0 && candidatesTokenCount === 0) {
    return undefined;
  }
  return {
    promptTokenCount,
    candidatesTokenCount,
    thoughtsTokenCount,
    totalTokenCount,
    promptTokens: promptTokenCount,
    outputTokens: candidatesTokenCount,
  };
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
  contents: Content[] | string,
  options: {
    systemInstruction?: string;
    forceFinalText?: boolean;
  } = {}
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
          systemInstruction: options.systemInstruction ?? SOCRATIC_SYSTEM_INSTRUCTION,
          tools: [{ functionDeclarations: TUTOR_CHART_TOOLS }],
          ...(options.forceFinalText
            ? {
                toolConfig: {
                  functionCallingConfig: {
                    mode: FunctionCallingConfigMode.NONE,
                  },
                },
              }
            : {}),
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

  // Budget-Capped Live Crypto RSS Catalyst Feed (3 hardcoded feeds, 4500ms timeout each, 10-min SWR cache)
  let rssRawCache: {
    fetchedAt: number;
    items: RawRssCatalystItem[];
  } | null = null;
  let rssRefreshInFlight: Promise<RawRssCatalystItem[]> | null = null;

  const fetchAllRssFeeds = async (): Promise<RawRssCatalystItem[]> => {
    const settled = await Promise.allSettled(
      CRYPTO_RSS_FEEDS.map(async (feed) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4500);
        try {
          const r = await fetch(feed.url, {
            method: 'GET',
            signal: controller.signal,
            headers: {
              Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.1',
              'User-Agent': 'LiquidityRadarBot/1.0',
            },
          });
          if (!r.ok) return [] as RawRssCatalystItem[];
          const xml = await r.text();
          return parseRssXml(xml, feed.source);
        } finally {
          clearTimeout(timer);
        }
      })
    );

    const combined: RawRssCatalystItem[] = [];
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled' && Array.isArray(outcome.value)) {
        combined.push(...outcome.value);
      }
    }
    return combined;
  };

  const triggerRssRefresh = (): Promise<RawRssCatalystItem[]> => {
    if (!rssRefreshInFlight) {
      rssRefreshInFlight = fetchAllRssFeeds()
        .then((items) => {
          if (items.length > 0 || !rssRawCache) {
            rssRawCache = { fetchedAt: Date.now(), items };
          }
          return rssRawCache ? rssRawCache.items : items;
        })
        .catch(() => (rssRawCache ? rssRawCache.items : []))
        .finally(() => {
          rssRefreshInFlight = null;
        });
    }
    return rssRefreshInFlight;
  };

  app.get('/api/news', async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=120');

    const symbol = sanitizeNewsSymbol(req.query.symbol);
    const now = Date.now();

    if (rssRawCache && now - rssRawCache.fetchedAt < NEWS_CACHE_TTL_MS) {
      const items = scoreAndFilterCatalysts(rssRawCache.items, symbol, now, 8);
      res.status(200).json({
        items,
        updatedAt: new Date(rssRawCache.fetchedAt).toISOString(),
        cached: true,
      });
      return;
    }

    // Stale-While-Revalidate: serve cached items immediately while refreshing in background
    if (rssRawCache && rssRawCache.items.length > 0) {
      void triggerRssRefresh();
      const items = scoreAndFilterCatalysts(rssRawCache.items, symbol, now, 8);
      res.status(200).json({
        items,
        updatedAt: new Date(rssRawCache.fetchedAt).toISOString(),
        cached: true,
      });
      return;
    }

    const rawItems = await triggerRssRefresh();
    const updatedMs = rssRawCache?.fetchedAt ?? Date.now();
    const items = scoreAndFilterCatalysts(rawItems, symbol, Date.now(), 8);
    res.status(200).json({
      items,
      updatedAt: new Date(updatedMs).toISOString(),
      cached: false,
    });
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
      tradeMemory?: unknown;
      history?: unknown;
      contents?: unknown;
      step?: unknown;
      forceFinalText?: unknown;
      modelParts?: unknown;
      functionResponses?: unknown;
    };

    const hasStatelessContents = Array.isArray(body.contents) && body.contents.length > 0;
    const forceFinalText = body.forceFinalText === true;
    const stepNum =
      typeof body.step === 'number' && Number.isFinite(body.step)
        ? Math.max(0, Math.min(8, Math.floor(body.step)))
        : 0;
    const mode: 'chat' | 'tool_result' =
      body.mode === 'tool_result' ? 'tool_result' : 'chat';

    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!hasStatelessContents && !prompt) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.status(400).json({ error: 'Prompt or contents array is required.', code: 'INVALID_REQUEST' });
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

    try {
      const ai = createGeminiClient(apiKey);

      // Stateless multi-step agent protocol (Gemini 3.x / 4 wire-faithful rawModelContent & thoughtSignature preservation)
      if (hasStatelessContents) {
        const wireContents = body.contents as Content[];
        const systemInstruction = buildSystemInstructionWithContext({
          telemetry: body.telemetry,
          tradeMemory: body.tradeMemory,
          step: stepNum,
        });

        const { response, usedModel } = await callGeminiWithRetry(ai, requestedModel, wireContents, {
          systemInstruction,
          forceFinalText,
        });
        const usageMetadata = extractUsageSummary(response);
        const firstCandidate = response.candidates?.[0];
        const finishReason =
          typeof firstCandidate?.finishReason === 'string' ? firstCandidate.finishReason : null;
        const functionCalls = response.functionCalls;
        const fallbackUsed = usedModel !== requestedModel;

        if (!forceFinalText && Array.isArray(functionCalls) && functionCalls.length > 0) {
          // Preserve EXACT untouched raw candidate.content (thought parts, thoughtSignature, functionCall.id)
          const rawModelContent = firstCandidate?.content ?? { role: 'model', parts: [] };
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.status(200).json({
            type: 'tool_calls',
            functionCalls: functionCalls.map((fc) => ({
              ...(typeof fc.id === 'string' && fc.id ? { id: fc.id } : {}),
              name: fc.name ?? '',
              args: (fc.args ?? {}) as Record<string, unknown>,
            })),
            rawModelContent,
            modelParts: Array.isArray(rawModelContent.parts) ? rawModelContent.parts : [],
            usageMetadata,
            finishReason,
            step: stepNum,
            requestedModel,
            model: usedModel,
            fallbackUsed,
            engine: 'GEMINI',
          });
          return;
        }

        const { text: reply, finishReason: textFinishReason } = extractGeminiResponseText(response);
        if (!reply) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.status(502).json({
            error: textFinishReason
              ? `Gemini returned no visible reply (finishReason: ${textFinishReason}). Retry or run the Offline Quant Audit below.`
              : 'Gemini returned an empty response. Try again or run the Offline Quant Audit below.',
            code: 'EMPTY_RESPONSE',
            finishReason: textFinishReason,
          });
          return;
        }

        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          type: 'text',
          text: reply,
          reply,
          finishReason: textFinishReason,
          usageMetadata,
          step: stepNum,
          requestedModel,
          model: usedModel,
          fallbackUsed,
          engine: 'GEMINI',
        });
        return;
      }

      // Legacy 2-phase fallback (mode === 'chat' | 'tool_result')
      const fullPrompt = buildDeskPromptText({
        prompt,
        telemetry: body.telemetry,
        tradeMemory: body.tradeMemory,
        history: body.history,
      });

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

        const { response, usedModel } = await callGeminiWithRetry(ai, requestedModel, contents, {
          forceFinalText,
        });
        const usageMetadata = extractUsageSummary(response);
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
          usageMetadata,
          requestedModel,
          model: usedModel,
          fallbackUsed: usedModel !== requestedModel,
          engine: 'GEMINI',
        });
        return;
      }

      const { response, usedModel } = await callGeminiWithRetry(
        ai,
        requestedModel,
        [{ role: 'user', parts: [{ text: fullPrompt }] }],
        { forceFinalText }
      );
      const usageMetadata = extractUsageSummary(response);
      const firstCandidate = response.candidates?.[0];
      const finishReason =
        typeof firstCandidate?.finishReason === 'string' ? firstCandidate.finishReason : null;
      const fallbackUsed = usedModel !== requestedModel;

      const functionCalls = response.functionCalls;
      if (!forceFinalText && Array.isArray(functionCalls) && functionCalls.length > 0) {
        const rawModelContent = firstCandidate?.content ?? { role: 'model', parts: [] };
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          type: 'tool_calls',
          functionCalls: functionCalls.map((fc) => ({
            ...(typeof fc.id === 'string' && fc.id ? { id: fc.id } : {}),
            name: fc.name ?? '',
            args: (fc.args ?? {}) as Record<string, unknown>,
          })),
          rawModelContent,
          modelParts: Array.isArray(rawModelContent.parts) ? rawModelContent.parts : [],
          usageMetadata,
          finishReason,
          requestedModel,
          model: usedModel,
          fallbackUsed,
          engine: 'GEMINI',
        });
        return;
      }

      const { text: reply, finishReason: textFinishReason } = extractGeminiResponseText(response);
      if (!reply) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.status(502).json({
          error: textFinishReason
            ? `Gemini returned no visible reply (finishReason: ${textFinishReason}). Retry or run the Offline Quant Audit below.`
            : 'Gemini returned an empty response. Try again or run the Offline Quant Audit below.',
          code: 'EMPTY_RESPONSE',
          finishReason: textFinishReason,
        });
        return;
      }

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        type: 'text',
        text: reply,
        reply,
        finishReason: textFinishReason,
        usageMetadata,
        requestedModel,
        model: usedModel,
        fallbackUsed,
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

  // Serve PWA static assets with explicit MIME headers before Vite/SPA catch-all
  const pwaStaticDir =
    process.env.NODE_ENV === 'production'
      ? path.resolve(__dirname, 'dist')
      : path.resolve(__dirname, 'public');

  app.get('/manifest.webmanifest', (_req, res) => {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(pwaStaticDir, 'manifest.webmanifest'), (err) => {
      if (err && !res.headersSent) {
        res.status(404).end();
      }
    });
  });

  app.get('/sw.js', (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Service-Worker-Allowed', '/');
    res.sendFile(path.join(pwaStaticDir, 'sw.js'), (err) => {
      if (err && !res.headersSent) {
        res.status(404).end();
      }
    });
  });

  app.use(
    '/icons',
    express.static(path.join(pwaStaticDir, 'icons'), {
      fallthrough: false,
      maxAge: process.env.NODE_ENV === 'production' ? '7d' : 0,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.png')) {
          res.setHeader('Content-Type', 'image/png');
        }
      },
    })
  );

  // Never allow missing icon requests to fall through to SPA HTML
  app.use('/icons', (_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (!res.headersSent) {
      res.status(404).end();
    }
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
