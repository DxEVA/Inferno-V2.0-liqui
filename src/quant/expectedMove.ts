/**
 * Keyless 1D / 1W Crypto Expected Move Envelope.
 * - Uses strictly completed daily candles from Binance keyless Spot endpoint (limit=61, dropping the unclosed bar).
 * - Anchored to the latest UTC daily open.
 * - Blends 30-day close-to-close log-return volatility with 30-day Parkinson high-low range volatility (50/50).
 * - Scales 1W expected move for 24/7 crypto by sqrt(7).
 */

export interface DailyOhlcBar {
  openTime: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface ExpectedMoveResult {
  symbol: string;
  anchorPrice: number;
  anchorTimeMs: number;
  sampleDays: number;
  sigmaCC: number;
  sigmaParkinson: number;
  sigmaDaily: number;
  em1dPct: number;
  upper1d: number;
  lower1d: number;
  em1wPct: number;
  upper1w: number;
  lower1w: number;
  tp1Outside1dEm: boolean;
  tp1EmMultiple: number | null;
  fetchedAt: number;
}

const SQRT_7 = Math.sqrt(7);
const FOUR_LN_2 = 4 * Math.LN2;
const EXPECTED_MOVE_CACHE_TTL_MS = 15 * 60 * 1000; // 15-minute TTL per symbol

interface CachedDailyDataset {
  symbol: string;
  closedBars: DailyOhlcBar[];
  anchorPrice: number;
  anchorTimeMs: number;
  fetchedAt: number;
}

const expectedMoveCache = new Map<string, CachedDailyDataset>();

function roundPrice(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (Math.abs(v) >= 100) return Number(v.toFixed(2));
  if (Math.abs(v) >= 1) return Number(v.toFixed(4));
  return Number(v.toFixed(6));
}

/**
 * Computes how many 1D Expected Move sigmas a target price sits away from the UTC daily open anchor.
 */
export function computeTargetEmMultiple(
  anchorPrice: number,
  targetPrice: number | null | undefined,
  sigmaDaily: number
): number | null {
  if (
    !Number.isFinite(anchorPrice) ||
    anchorPrice <= 0 ||
    typeof targetPrice !== 'number' ||
    !Number.isFinite(targetPrice) ||
    targetPrice <= 0 ||
    !Number.isFinite(sigmaDaily) ||
    sigmaDaily <= 0
  ) {
    return null;
  }
  const em1dDist = anchorPrice * sigmaDaily;
  if (em1dDist <= 0) return null;
  return Number((Math.abs(targetPrice - anchorPrice) / em1dDist).toFixed(2));
}

/**
 * Pure deterministic Expected Move calculator over strictly completed daily candles.
 * Uses up to the last 30 completed daily bars to blend Close-to-Close log-return stddev
 * and Parkinson high-low range volatility equally (50/50).
 */
export function computeExpectedMove(
  closedDailyCandles: readonly Pick<DailyOhlcBar, 'open' | 'high' | 'low' | 'close'>[],
  anchorPrice: number,
  options?: {
    symbol?: string;
    anchorTimeMs?: number;
    tp1Poc?: number | null;
    fetchedAt?: number;
  }
): ExpectedMoveResult | null {
  const validBars = closedDailyCandles.filter(
    (b) =>
      Number.isFinite(b.open) &&
      Number.isFinite(b.high) &&
      Number.isFinite(b.low) &&
      Number.isFinite(b.close) &&
      b.open > 0 &&
      b.high > 0 &&
      b.low > 0 &&
      b.close > 0 &&
      b.high >= b.low
  );

  if (validBars.length < 2) return null;

  const effectiveAnchor =
    Number.isFinite(anchorPrice) && anchorPrice > 0
      ? anchorPrice
      : validBars[validBars.length - 1].close;

  // Use the last 30 completed daily bars for Parkinson and up to 30 log returns (31 bars if available)
  const parkinsonWindow = validBars.slice(-30);
  const ccWindow = validBars.slice(-(parkinsonWindow.length + 1));

  // 1. Close-to-close log-return volatility
  const logReturns: number[] = [];
  for (let i = 1; i < ccWindow.length; i++) {
    const prevClose = ccWindow[i - 1].close;
    const currClose = ccWindow[i].close;
    if (prevClose > 0 && currClose > 0) {
      logReturns.push(Math.log(currClose / prevClose));
    }
  }

  let sigmaCC = 0;
  if (logReturns.length >= 2) {
    const mean = logReturns.reduce((acc, r) => acc + r, 0) / logReturns.length;
    const sumSq = logReturns.reduce((acc, r) => acc + (r - mean) * (r - mean), 0);
    sigmaCC = Math.sqrt(sumSq / (logReturns.length - 1));
  } else if (logReturns.length === 1) {
    sigmaCC = Math.abs(logReturns[0]);
  }

  // 2. 30-day Parkinson high-low range volatility
  const nPark = parkinsonWindow.length;
  let sumLnHlSq = 0;
  for (const bar of parkinsonWindow) {
    const ratio = bar.high / bar.low;
    if (ratio > 0) {
      const lnHl = Math.log(ratio);
      sumLnHlSq += lnHl * lnHl;
    }
  }
  const sigmaParkinson = nPark > 0 ? Math.sqrt(sumLnHlSq / (FOUR_LN_2 * nPark)) : 0;

  // 3. Blended daily realized volatility (50% CC + 50% Parkinson)
  const sigmaDaily = 0.5 * sigmaCC + 0.5 * sigmaParkinson;
  if (!Number.isFinite(sigmaDaily) || sigmaDaily < 0) return null;

  const em1dPct = Number((sigmaDaily * 100).toFixed(2));
  const upper1d = roundPrice(effectiveAnchor * (1 + sigmaDaily));
  const lower1d = roundPrice(Math.max(0, effectiveAnchor * (1 - sigmaDaily)));

  const sigmaWeekly = sigmaDaily * SQRT_7;
  const em1wPct = Number((sigmaWeekly * 100).toFixed(2));
  const upper1w = roundPrice(effectiveAnchor * (1 + sigmaWeekly));
  const lower1w = roundPrice(Math.max(0, effectiveAnchor * (1 - sigmaWeekly)));

  const tp1Poc = options?.tp1Poc ?? null;
  const tp1EmMultiple = computeTargetEmMultiple(effectiveAnchor, tp1Poc, sigmaDaily);
  const tp1Outside1dEm =
    typeof tp1Poc === 'number' &&
    Number.isFinite(tp1Poc) &&
    tp1Poc > 0 &&
    (tp1Poc > upper1d || tp1Poc < lower1d);

  return {
    symbol: options?.symbol ?? 'BTCUSDT',
    anchorPrice: roundPrice(effectiveAnchor),
    anchorTimeMs: options?.anchorTimeMs ?? Date.now(),
    sampleDays: nPark,
    sigmaCC: Number(sigmaCC.toFixed(6)),
    sigmaParkinson: Number(sigmaParkinson.toFixed(6)),
    sigmaDaily: Number(sigmaDaily.toFixed(6)),
    em1dPct,
    upper1d,
    lower1d,
    em1wPct,
    upper1w,
    lower1w,
    tp1Outside1dEm,
    tp1EmMultiple,
    fetchedAt: options?.fetchedAt ?? Date.now(),
  };
}

/**
 * Re-evaluates tp1Outside1dEm and tp1EmMultiple on an already-computed ExpectedMoveResult
 * without refetching daily candles.
 */
export function applyExpectedMoveTargetCheck(
  em: ExpectedMoveResult | null,
  tp1Poc: number | null | undefined
): ExpectedMoveResult | null {
  if (!em) return null;
  const tp1EmMultiple = computeTargetEmMultiple(em.anchorPrice, tp1Poc, em.sigmaDaily);
  const tp1Outside1dEm =
    typeof tp1Poc === 'number' &&
    Number.isFinite(tp1Poc) &&
    tp1Poc > 0 &&
    (tp1Poc > em.upper1d || tp1Poc < em.lower1d);
  return {
    ...em,
    tp1Outside1dEm,
    tp1EmMultiple,
  };
}

function sanitizeBinanceSymbol(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return 'BTCUSDT';
  return cleaned.endsWith('USDT') ? cleaned : `${cleaned}USDT`;
}

/**
 * Fetches 61 daily candles from Binance keyless Spot API, drops the unclosed last bar,
 * caches per symbol for 15 minutes, and computes the 1D / 1W Expected Move envelope.
 */
export async function fetchExpectedMove(
  symbol: string,
  tp1Poc?: number | null,
  signal?: AbortSignal
): Promise<ExpectedMoveResult | null> {
  const cleanSymbol = sanitizeBinanceSymbol(symbol);
  const now = Date.now();
  const cached = expectedMoveCache.get(cleanSymbol);
  if (cached && now - cached.fetchedAt < EXPECTED_MOVE_CACHE_TTL_MS) {
    return computeExpectedMove(cached.closedBars, cached.anchorPrice, {
      symbol: cleanSymbol,
      anchorTimeMs: cached.anchorTimeMs,
      tp1Poc,
      fetchedAt: cached.fetchedAt,
    });
  }

  const url = `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(cleanSymbol)}&interval=1d&limit=61`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) {
    throw new Error(`Binance 1d klines HTTP ${res.status}`);
  }
  const rows = (await res.json()) as unknown[];
  if (!Array.isArray(rows) || rows.length < 3) {
    return null;
  }

  const parsed: DailyOhlcBar[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 7) continue;
    const openTime = Number(row[0]);
    const open = Number(row[1]);
    const high = Number(row[2]);
    const low = Number(row[3]);
    const close = Number(row[4]);
    const closeTime = Number(row[6]);
    if (
      Number.isFinite(openTime) &&
      Number.isFinite(open) &&
      Number.isFinite(high) &&
      Number.isFinite(low) &&
      Number.isFinite(close) &&
      open > 0 &&
      high >= low &&
      low > 0
    ) {
      parsed.push({ openTime, closeTime, open, high, low, close });
    }
  }

  if (parsed.length < 3) return null;

  // Drop the latest unclosed daily candle so vol uses strictly completed daily bars,
  // while anchoring bands to the latest UTC daily open.
  const latestBar = parsed[parsed.length - 1];
  const closedBars = parsed.slice(0, -1);
  const anchorPrice = latestBar.open > 0 ? latestBar.open : closedBars[closedBars.length - 1].close;
  const anchorTimeMs = latestBar.openTime;

  const entry: CachedDailyDataset = {
    symbol: cleanSymbol,
    closedBars,
    anchorPrice,
    anchorTimeMs,
    fetchedAt: now,
  };
  expectedMoveCache.set(cleanSymbol, entry);

  return computeExpectedMove(closedBars, anchorPrice, {
    symbol: cleanSymbol,
    anchorTimeMs,
    tp1Poc,
    fetchedAt: now,
  });
}

export function clearExpectedMoveCache(): void {
  expectedMoveCache.clear();
}
