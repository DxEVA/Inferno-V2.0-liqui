import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FunctionCallingConfigMode,
  GoogleGenAI,
  type Content,
  type FunctionDeclaration,
  type Part,
} from '@google/genai';
import { extractGeminiResponseText } from './src/services/socraticTutorService';
import {
  buildDeskPromptText,
  buildSystemInstructionWithContext,
  DEFAULT_TUTOR_MODEL,
  SOCRATIC_SYSTEM_INSTRUCTION,
  TUTOR_TOOL_DECLARATIONS,
  VALID_MODEL_PATTERN,
} from './src/services/tutorPromptSpec';
import {
  CRYPTO_RSS_FEEDS,
  NEWS_CACHE_TTL_MS,
  parseRssXml,
  sanitizeNewsSymbol,
  scoreAndFilterCatalysts,
  type RawRssCatalystItem,
} from './src/services/newsFeed';
import {
  parseDeribitInstrumentName,
  type DeribitCurrency,
  type ParsedDeribitOption,
} from './src/quant/optionsGex';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEPRECATED_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
]);

const MAX_PROMPT_CHARS = 4000;

const TUTOR_CHART_TOOLS: FunctionDeclaration[] =
  TUTOR_TOOL_DECLARATIONS as unknown as FunctionDeclaration[];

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

  // Keyless Deribit public options chain proxy with strict BTC/ETH allowlist & 5-minute SWR cache
  const OPTIONS_CACHE_TTL_MS = 5 * 60 * 1000;
  interface CachedOptionsPayload {
    currency: DeribitCurrency;
    fetchedAt: number;
    activeContractsCount: number;
    activeStrikesCount: number;
    contracts: ParsedDeribitOption[];
  }
  const optionsCache = new Map<DeribitCurrency, CachedOptionsPayload>();
  const optionsInFlight = new Map<DeribitCurrency, Promise<CachedOptionsPayload>>();

  async function refreshDeribitOptions(currency: DeribitCurrency): Promise<CachedOptionsPayload> {
    const existing = optionsInFlight.get(currency);
    if (existing) return existing;

    const task = (async (): Promise<CachedOptionsPayload> => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const upstreamUrl = `https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=${currency}&kind=option`;
        const upstreamRes = await fetch(upstreamUrl, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });
        if (!upstreamRes.ok) {
          throw new Error(`Deribit HTTP ${upstreamRes.status}`);
        }
        const json = (await upstreamRes.json()) as {
          result?: Array<{
            instrument_name?: unknown;
            open_interest?: unknown;
            mark_iv?: unknown;
            underlying_price?: unknown;
          }>;
        };

        const rawList = Array.isArray(json?.result) ? json.result : [];
        const nowMs = Date.now();
        const contracts: ParsedDeribitOption[] = [];
        const strikesSet = new Set<number>();

        for (const item of rawList) {
          if (typeof item?.instrument_name !== 'string') continue;
          const openInterest = Number(item.open_interest);
          if (!Number.isFinite(openInterest) || openInterest <= 0) continue;

          const parsedName = parseDeribitInstrumentName(item.instrument_name);
          if (!parsedName || parsedName.currency !== currency) continue;
          if (parsedName.expiryMs <= nowMs) continue;

          const markIv = Number(item.mark_iv);
          const underlyingPrice = Number(item.underlying_price);
          if (!Number.isFinite(markIv) || markIv <= 1) continue;

          strikesSet.add(parsedName.strike);
          contracts.push({
            instrumentName: item.instrument_name,
            currency,
            expiryMs: parsedName.expiryMs,
            expiryLabel: parsedName.expiryLabel,
            strike: parsedName.strike,
            type: parsedName.type,
            openInterest,
            markIv,
            underlyingPrice: Number.isFinite(underlyingPrice) && underlyingPrice > 0 ? underlyingPrice : 0,
          });
        }

        const payload: CachedOptionsPayload = {
          currency,
          fetchedAt: nowMs,
          activeContractsCount: contracts.length,
          activeStrikesCount: strikesSet.size,
          contracts,
        };
        optionsCache.set(currency, payload);
        return payload;
      } finally {
        clearTimeout(timeout);
        optionsInFlight.delete(currency);
      }
    })();

    optionsInFlight.set(currency, task);
    return task;
  }

  app.get('/api/options', async (req, res) => {
    const rawCurrency =
      typeof req.query.currency === 'string' ? req.query.currency.trim().toUpperCase() : 'BTC';
    if (rawCurrency !== 'BTC' && rawCurrency !== 'ETH') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).json({
        ok: false,
        error: 'Unsupported currency. Only BTC and ETH options are supported.',
      });
      return;
    }

    const currency: DeribitCurrency = rawCurrency;
    const now = Date.now();
    const cached = optionsCache.get(currency);

    if (cached && now - cached.fetchedAt < OPTIONS_CACHE_TTL_MS) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.status(200).json({
        ok: true,
        ...cached,
        cached: true,
        stale: false,
      });
      return;
    }

    // Stale-while-revalidate: serve stale cache immediately and refresh in background
    if (cached) {
      void refreshDeribitOptions(currency).catch(() => {});
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=30');
      res.status(200).json({
        ok: true,
        ...cached,
        cached: true,
        stale: true,
      });
      return;
    }

    try {
      const fresh = await refreshDeribitOptions(currency);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.status(200).json({
        ok: true,
        ...fresh,
        cached: false,
        stale: false,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Deribit options fetch failed';
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.status(502).json({
        ok: false,
        currency,
        error: `Deribit public options unavailable: ${message}`,
        activeContractsCount: 0,
        activeStrikesCount: 0,
        contracts: [],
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
