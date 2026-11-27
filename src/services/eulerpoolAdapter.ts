import {
  assertTier2Clock,
  computeVolNormalizedZScore,
  type ClockedQuote,
  type Tier2AllowedFreshness,
  type Tier2MacroSnapshot,
  type Tier2SymbolSet,
} from '../types/market';

export const EULERPOOL_TOKEN_STORAGE_KEY = 'liquidity_radar_eulerpool_token';
export const EULERPOOL_PROXY_ENDPOINT = '/api/eulerpool';
export const EULERPOOL_SYMBOLS = [
  'SPY',
  'QQQ',
  'TLT',
  'GLD',
  'CPER',
  'SLV',
  'HYG',
  'LQD',
  'UUP',
  'US10Y_2Y',
] as const;

export type EulerpoolSymbol = (typeof EULERPOOL_SYMBOLS)[number];

interface SymbolStats {
  baselinePrice: number;
  baselineChangePct: number;
  mean20d: number;
  std20d: number;
}

// 20-day volatility calibration anchors for deterministic Z-score normalization
const SYMBOL_CALIBRATION: Record<EulerpoolSymbol | 'DXY', SymbolStats> = {
  SPY: { baselinePrice: 598.4, baselineChangePct: 0.92, mean20d: 583.55, std20d: 11.0 },
  QQQ: { baselinePrice: 514.2, baselineChangePct: 1.18, mean20d: 501.4, std20d: 9.8 },
  TLT: { baselinePrice: 94.15, baselineChangePct: 0.54, mean20d: 92.85, std20d: 2.1 },
  GLD: { baselinePrice: 247.8, baselineChangePct: 0.42, mean20d: 241.5, std20d: 6.4 },
  CPER: { baselinePrice: 28.3, baselineChangePct: 1.03, mean20d: 27.22, std20d: 1.15 },
  SLV: { baselinePrice: 29.45, baselineChangePct: 0.88, mean20d: 28.5, std20d: 1.05 },
  HYG: { baselinePrice: 79.42, baselineChangePct: 0.41, mean20d: 78.65, std20d: 1.05 },
  LQD: { baselinePrice: 108.2, baselineChangePct: 0.03, mean20d: 108.15, std20d: 1.2 },
  UUP: { baselinePrice: 28.06, baselineChangePct: -0.41, mean20d: 28.48, std20d: 0.5 },
  DXY: { baselinePrice: 103.42, baselineChangePct: -0.41, mean20d: 104.68, std20d: 1.5 },
  US10Y_2Y: { baselinePrice: 0.34, baselineChangePct: 0.03, mean20d: 0.28, std20d: 0.14 },
};

const RATIO_CALIBRATION = {
  spyTlt: { mean: 6.138, std: 0.17 },
  cperGld: { mean: 0.1108, std: 0.00395 },
  hygLqd: { mean: 0.7285, std: 0.0074 },
};

export interface RawEulerpoolQuote {
  symbol: string;
  price: number;
  changePct?: number;
}

export function getStoredEulerpoolToken(
  storage?: Pick<Storage, 'getItem'> | null
): string {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return '';
    return (store.getItem(EULERPOOL_TOKEN_STORAGE_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function saveEulerpoolToken(
  token: string,
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null
): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return;
    const trimmed = token.trim();
    if (!trimmed) {
      store.removeItem(EULERPOOL_TOKEN_STORAGE_KEY);
    } else {
      store.setItem(EULERPOOL_TOKEN_STORAGE_KEY, trimmed);
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Strictly clock-isolated Tier-2 ratio & pillar Z-score batch mapper.
 * Accepts ONLY DELAYED_15M, BASELINE_SIM, or DEGRADED quotes (never LIVE_TICK).
 */
export function buildTier2Snapshot(
  rawQuotes: Partial<Record<EulerpoolSymbol | 'DXY', RawEulerpoolQuote>>,
  freshness: Tier2AllowedFreshness,
  sourceMode: 'proxy' | 'token' | 'baseline',
  nowMs: number = Date.now()
): Tier2MacroSnapshot {
  const makeQuote = (sym: EulerpoolSymbol | 'DXY'): ClockedQuote<Tier2AllowedFreshness> => {
    const cal = SYMBOL_CALIBRATION[sym];
    const incoming = rawQuotes[sym];
    const price =
      incoming && Number.isFinite(incoming.price) && (sym === 'US10Y_2Y' || incoming.price > 0)
        ? incoming.price
        : cal.baselinePrice;
    const changePct =
      incoming && Number.isFinite(incoming.changePct)
        ? Number(incoming.changePct!.toFixed(2))
        : cal.baselineChangePct;

    return {
      symbol: sym,
      price,
      changePct,
      updatedAt: nowMs,
      freshness,
    };
  };

  const uupQuote = makeQuote('UUP');
  const incomingDxy = rawQuotes.DXY;
  // Derive DXY consistently from UUP when only UUP is supplied in batch
  const derivedDxyPrice =
    incomingDxy && Number.isFinite(incomingDxy.price) && incomingDxy.price > 0
      ? incomingDxy.price
      : Number((uupQuote.price * (103.42 / 28.06)).toFixed(2));

  const quotes: Tier2SymbolSet = {
    SPY: makeQuote('SPY'),
    QQQ: makeQuote('QQQ'),
    TLT: makeQuote('TLT'),
    GLD: makeQuote('GLD'),
    CPER: makeQuote('CPER'),
    SLV: makeQuote('SLV'),
    HYG: makeQuote('HYG'),
    LQD: makeQuote('LQD'),
    UUP: uupQuote,
    DXY: {
      symbol: 'DXY',
      price: derivedDxyPrice,
      changePct: uupQuote.changePct,
      updatedAt: nowMs,
      freshness,
    },
    US10Y_2Y: makeQuote('US10Y_2Y'),
  };

  // Enforce Same-Clock Rule across all Tier-2 participants
  assertTier2Clock(Object.values(quotes));

  const spyTltVal = quotes.SPY.price / quotes.TLT.price;
  const cperGldVal = quotes.CPER.price / quotes.GLD.price;
  const hygLqdVal = quotes.HYG.price / quotes.LQD.price;

  const spyTltZ = computeVolNormalizedZScore(
    spyTltVal,
    RATIO_CALIBRATION.spyTlt.mean,
    RATIO_CALIBRATION.spyTlt.std
  );
  const cperGldZ = computeVolNormalizedZScore(
    cperGldVal,
    RATIO_CALIBRATION.cperGld.mean,
    RATIO_CALIBRATION.cperGld.std
  );
  const hygLqdZ = computeVolNormalizedZScore(
    hygLqdVal,
    RATIO_CALIBRATION.hygLqd.mean,
    RATIO_CALIBRATION.hygLqd.std
  );

  const usdZ = computeVolNormalizedZScore(
    quotes.DXY.price,
    SYMBOL_CALIBRATION.DXY.mean20d,
    SYMBOL_CALIBRATION.DXY.std20d
  );
  const bondsZ = computeVolNormalizedZScore(
    quotes.TLT.price,
    SYMBOL_CALIBRATION.TLT.mean20d,
    SYMBOL_CALIBRATION.TLT.std20d
  );
  const equitiesZ = computeVolNormalizedZScore(
    quotes.SPY.price,
    SYMBOL_CALIBRATION.SPY.mean20d,
    SYMBOL_CALIBRATION.SPY.std20d
  );

  const gldZ = computeVolNormalizedZScore(
    quotes.GLD.price,
    SYMBOL_CALIBRATION.GLD.mean20d,
    SYMBOL_CALIBRATION.GLD.std20d
  );
  const cperZ = computeVolNormalizedZScore(
    quotes.CPER.price,
    SYMBOL_CALIBRATION.CPER.mean20d,
    SYMBOL_CALIBRATION.CPER.std20d
  );
  const slvZ = computeVolNormalizedZScore(
    quotes.SLV.price,
    SYMBOL_CALIBRATION.SLV.mean20d,
    SYMBOL_CALIBRATION.SLV.std20d
  );
  const indMetalsZ = Number((cperZ * 0.65 + slvZ * 0.35).toFixed(2));

  return {
    freshness,
    sourceMode,
    updatedAt: nowMs,
    quotes,
    pillarZScores: {
      'usd-cash': usdZ,
      'sovereign-bonds': bondsZ,
      equities: equitiesZ,
      gold: gldZ,
      'ind-metals': indMetalsZ,
    },
    ratios: {
      spyTlt: {
        value: Number(spyTltVal.toFixed(3)),
        zScore: spyTltZ,
        deltaPct: Number((quotes.SPY.changePct - quotes.TLT.changePct).toFixed(2)),
      },
      cperGld: {
        value: Number(cperGldVal.toFixed(4)),
        zScore: cperGldZ,
        deltaPct: Number((quotes.CPER.changePct - quotes.GLD.changePct).toFixed(2)),
      },
      hygLqd: {
        value: Number(hygLqdVal.toFixed(4)),
        zScore: hygLqdZ,
        deltaPct: Number((quotes.HYG.changePct - quotes.LQD.changePct).toFixed(2)),
      },
    },
  };
}

export function createBaselineTier2Snapshot(): Tier2MacroSnapshot {
  return buildTier2Snapshot({}, 'BASELINE_SIM', 'baseline', Date.now());
}

function normalizeBatchPayload(
  payload: unknown
): Partial<Record<EulerpoolSymbol | 'DXY', RawEulerpoolQuote>> | null {
  if (!payload || typeof payload !== 'object') return null;
  const out: Partial<Record<EulerpoolSymbol | 'DXY', RawEulerpoolQuote>> = {};

  const record = payload as Record<string, unknown>;
  const items = Array.isArray(payload)
    ? payload
    : Array.isArray(record.quotes)
      ? record.quotes
      : Array.isArray(record.data)
        ? record.data
        : null;

  if (items) {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const sym = String(obj.symbol ?? obj.ticker ?? '').toUpperCase() as EulerpoolSymbol | 'DXY';
      const price = Number(obj.price ?? obj.last ?? obj.close ?? obj.value);
      const changePct = Number(obj.changePct ?? obj.changePercent ?? obj.change_pct ?? 0);
      if (sym && Number.isFinite(price)) {
        out[sym] = { symbol: sym, price, changePct };
      }
    }
  } else {
    for (const sym of [...EULERPOOL_SYMBOLS, 'DXY'] as const) {
      const entry = record[sym];
      if (typeof entry === 'number' && Number.isFinite(entry)) {
        out[sym] = { symbol: sym, price: entry };
      } else if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        const price = Number(obj.price ?? obj.last ?? obj.value);
        const changePct = Number(obj.changePct ?? obj.changePercent ?? 0);
        if (Number.isFinite(price)) {
          out[sym] = { symbol: sym, price, changePct };
        }
      }
    }
  }

  return Object.keys(out).length > 0 ? out : null;
}

export interface EulerpoolFetchOptions {
  token?: string;
  useProxy?: boolean;
  proxyEndpoint?: string;
}

function isValidProxyUrl(candidate: string): boolean {
  return (
    candidate.startsWith('/') ||
    candidate.startsWith('http://') ||
    candidate.startsWith('https://')
  );
}

function resolveConfiguredProxyUrl(explicit?: string): string {
  if (explicit && isValidProxyUrl(explicit.trim())) return explicit.trim();
  const envUrl =
    typeof import.meta !== 'undefined'
      ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env
          ?.VITE_EULERPOOL_PROXY_URL
      : undefined;
  const cleaned = (envUrl ?? '').trim();
  return isValidProxyUrl(cleaned) ? cleaned : '';
}

async function fetchProxyQuotes(
  endpoint: string
): Promise<Partial<Record<EulerpoolSymbol | 'DXY', RawEulerpoolQuote>> | null> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 5000);
  try {
    const query = EULERPOOL_SYMBOLS.join(',');
    const res = await fetch(`${endpoint}?symbols=${encodeURIComponent(query)}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    const contentType = res.headers.get('content-type') ?? '';
    if (!res.ok || !contentType.includes('application/json')) {
      return null;
    }
    const json = await res.json();
    return normalizeBatchPayload(json);
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function fetchDirectEulerpoolWithToken(
  token: string
): Promise<Partial<Record<EulerpoolSymbol | 'DXY', RawEulerpoolQuote>> | null> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 7000);
  try {
    const query = EULERPOOL_SYMBOLS.join(',');
    const url = `https://api.eulerpool.com/api/1/quotes/batch?symbols=${encodeURIComponent(query)}&token=${encodeURIComponent(token)}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    const contentType = res.headers.get('content-type') ?? '';
    if (!res.ok || !contentType.includes('application/json')) {
      return null;
    }
    const json = await res.json();
    return normalizeBatchPayload(json);
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/**
 * Loads Tier-2 15-minute macro proxy data via:
 * 1) Serverless proxy (`/api/eulerpool` or `VITE_EULERPOOL_PROXY_URL`) when configured
 * 2) Optional user-provided Eulerpool token stored in localStorage
 * 3) Clean baseline 15m data explicitly tagged BASELINE_SIM out of the box
 */
export async function fetchEulerpoolMacroSnapshot(
  optionsOrToken?: string | EulerpoolFetchOptions
): Promise<Tier2MacroSnapshot> {
  const opts: EulerpoolFetchOptions =
    typeof optionsOrToken === 'string'
      ? { token: optionsOrToken }
      : (optionsOrToken ?? {});

  const token = (opts.token ?? getStoredEulerpoolToken()).trim();
  const configuredProxyUrl = resolveConfiguredProxyUrl(opts.proxyEndpoint);
  const shouldUseProxy = opts.useProxy ?? configuredProxyUrl.length > 0;

  // 1. Query serverless proxy when configured
  if (shouldUseProxy) {
    const proxyQuotes = await fetchProxyQuotes(configuredProxyUrl || EULERPOOL_PROXY_ENDPOINT);
    if (proxyQuotes) {
      return buildTier2Snapshot(proxyQuotes, 'DELAYED_15M', 'proxy', Date.now());
    }
  }

  // 2. If user supplied an Eulerpool token in Settings, query direct adapter
  if (token) {
    const directQuotes = await fetchDirectEulerpoolWithToken(token);
    if (directQuotes) {
      return buildTier2Snapshot(directQuotes, 'DELAYED_15M', 'token', Date.now());
    }
    // Token configured but request failed/CORS -> degrade cleanly while preserving baseline values
    return buildTier2Snapshot({}, 'DEGRADED', 'token', Date.now());
  }

  // 3. Default out-of-the-box clean baseline explicitly tagged BASELINE_SIM
  return createBaselineTier2Snapshot();
}
