/**
 * Keyless CoinGlass-Style Derivatives Liquidation Heatmap Engine.
 *
 * Uses Binance USDT-M Futures public endpoints (zero API keys):
 *  - /futures/data/openInterestHist
 *  - /futures/data/globalLongShortAccountRatio
 *  - /futures/data/takerlongshortRatio
 *  - wss://fstream.binance.com/ws/<symbol>@forceOrder
 *
 * Pure deterministic calculation (`computeLiqHeatmap`) + cached client fetcher
 * and live liquidation stream subscriber.
 */

import type { Candle, InfernoInterval } from './types';

export type OiPeriod = '5m' | '15m' | '1h' | '4h';

export type OiRegime =
  | 'FRESH_LONGS'
  | 'SHORT_COVERING'
  | 'FRESH_SHORTS'
  | 'LONG_FLUSH'
  | 'NEUTRAL';

export interface OpenInterestHistPoint {
  timestamp: number;
  sumOpenInterest: number;
  sumOpenInterestValue: number; // USD notional
}

export interface LongShortRatioPoint {
  timestamp: number;
  longShortRatio: number;
  longAccount?: number;
  shortAccount?: number;
}

export interface TakerRatioPoint {
  timestamp: number;
  buySellRatio: number;
  buyVol?: number;
  sellVol?: number;
}

export interface LiqBucket {
  index: number;
  priceLow: number;
  priceHigh: number;
  priceMid: number;
  /** Normalized resting liquidity intensity in [0, 1] */
  intensity: number;
  /** Estimated untapped liquidation notional in USD */
  estUsd: number;
  longLiqUsd: number;
  shortLiqUsd: number;
  side: 'LONG_LIQ' | 'SHORT_LIQ';
}

export interface LiqMagnet {
  price: number;
  priceLow: number;
  priceHigh: number;
  estUsd: number;
  intensity: number;
  distancePct: number;
  side: 'LONG_LIQ' | 'SHORT_LIQ';
}

export interface ForceOrderEvent {
  id: string;
  symbol: string;
  /** Side of liquidated position (SELL order => LONG liquidated, BUY order => SHORT liquidated) */
  liquidatedSide: 'LONG' | 'SHORT';
  orderSide: 'BUY' | 'SELL';
  price: number;
  quantity: number;
  notionalUsd: number;
  timestamp: number;
}

export interface LiqHeatmapResult {
  available: boolean;
  symbol: string;
  oiPeriod: OiPeriod;
  spotPrice: number;
  minPrice: number;
  maxPrice: number;
  bucketCount: number;
  buckets: LiqBucket[];
  upperMagnets: LiqMagnet[];
  lowerMagnets: LiqMagnet[];
  totalUpperUsd: number;
  totalLowerUsd: number;
  oiRegime: OiRegime;
  oiDeltaPct: number;
  latestOiUsd: number;
  latestLongShortRatio: number | null;
  latestTakerBuySellRatio: number | null;
  updatedAt: number;
  reason?: string;
}

export interface ComputeLiqHeatmapInput {
  symbol: string;
  oiPeriod: OiPeriod;
  candles: readonly Candle[];
  oiHist: readonly OpenInterestHistPoint[];
  longShortHist: readonly LongShortRatioPoint[];
  takerHist: readonly TakerRatioPoint[];
  spotPrice?: number;
  bucketCount?: number;
  updatedAt?: number;
}

export interface LeverageTier {
  leverage: number;
  weight: number;
}

export const LEVERAGE_TIERS: readonly LeverageTier[] = [
  { leverage: 100, weight: 0.10 },
  { leverage: 50, weight: 0.22 },
  { leverage: 25, weight: 0.30 },
  { leverage: 10, weight: 0.25 },
  { leverage: 5, weight: 0.13 },
];

export const MAINTENANCE_MARGIN_BUFFER = 0.004; // 0.4%
export const SWEEP_DECAY_FACTOR = 0.10; // Decay remaining pocket intensity by 90% on sweep
export const DEFAULT_LIQ_BUCKET_COUNT = 80;

const LIQ_CACHE_TTL_MS = 60 * 1000; // 60s per-symbol cache
const FAPI_BASE = 'https://fapi.binance.com';
const FSTREAM_WS_BASE = 'wss://fstream.binance.com/ws';

interface CachedRawFuturesData {
  available: boolean;
  oiHist: OpenInterestHistPoint[];
  longShortHist: LongShortRatioPoint[];
  takerHist: TakerRatioPoint[];
  fetchedAt: number;
  reason?: string;
}

const rawFuturesCache = new Map<string, CachedRawFuturesData>();

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function roundPrice(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (Math.abs(v) >= 100) return Number(v.toFixed(2));
  if (Math.abs(v) >= 1) return Number(v.toFixed(4));
  return Number(v.toFixed(6));
}

/**
 * Maps Inferno Desk chart interval to Binance Futures OI history period.
 * 1m / 5m -> 5m, 15m -> 15m, 1h -> 1h, 4h -> 4h.
 */
export function mapIntervalToOiPeriod(interval: InfernoInterval | string): OiPeriod {
  if (interval === '15m') return '15m';
  if (interval === '1h') return '1h';
  if (interval === '4h') return '4h';
  return '5m';
}

/**
 * Computes long liquidation price with maintenance margin buffer:
 * entryPrice * (1 - (1 / L) + 0.004)
 */
export function projectLongLiqPrice(entryPrice: number, leverage: number): number {
  return entryPrice * (1 - 1 / leverage + MAINTENANCE_MARGIN_BUFFER);
}

/**
 * Computes short liquidation price with maintenance margin buffer:
 * entryPrice * (1 + (1 / L) - 0.004)
 */
export function projectShortLiqPrice(entryPrice: number, leverage: number): number {
  return entryPrice * (1 + 1 / leverage - MAINTENANCE_MARGIN_BUFFER);
}

function findNearestByTimestamp<T extends { timestamp: number }>(
  sorted: readonly T[],
  ts: number
): T | null {
  if (sorted.length === 0) return null;
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid].timestamp < ts) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const candA = sorted[lo];
  const candB = lo > 0 ? sorted[lo - 1] : null;
  if (!candB) return candA;
  return Math.abs(candA.timestamp - ts) <= Math.abs(candB.timestamp - ts) ? candA : candB;
}

function findNearestCandleIndex(candles: readonly Candle[], ts: number): number {
  if (candles.length === 0) return -1;
  let lo = 0;
  let hi = candles.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].openTime < ts) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo > 0) {
    const dCurr = Math.abs(candles[lo].openTime - ts);
    const dPrev = Math.abs(candles[lo - 1].openTime - ts);
    if (dPrev < dCurr) return lo - 1;
  }
  return lo;
}

function classifyOiRegime(priceDeltaPct: number, oiDeltaPct: number): OiRegime {
  if (!Number.isFinite(priceDeltaPct) || !Number.isFinite(oiDeltaPct)) return 'NEUTRAL';
  if (Math.abs(priceDeltaPct) < 0.05 && Math.abs(oiDeltaPct) < 0.05) return 'NEUTRAL';
  if (priceDeltaPct >= 0 && oiDeltaPct >= 0) return 'FRESH_LONGS';
  if (priceDeltaPct >= 0 && oiDeltaPct < 0) return 'SHORT_COVERING';
  if (priceDeltaPct < 0 && oiDeltaPct >= 0) return 'FRESH_SHORTS';
  return 'LONG_FLUSH';
}

export function buildUnavailableLiqHeatmap(
  symbol: string,
  oiPeriod: OiPeriod,
  spotPrice = 0,
  reason = 'No USDT-M perpetual futures feed for this symbol'
): LiqHeatmapResult {
  return {
    available: false,
    symbol,
    oiPeriod,
    spotPrice,
    minPrice: 0,
    maxPrice: 0,
    bucketCount: DEFAULT_LIQ_BUCKET_COUNT,
    buckets: [],
    upperMagnets: [],
    lowerMagnets: [],
    totalUpperUsd: 0,
    totalLowerUsd: 0,
    oiRegime: 'NEUTRAL',
    oiDeltaPct: 0,
    latestOiUsd: 0,
    latestLongShortRatio: null,
    latestTakerBuySellRatio: null,
    updatedAt: Date.now(),
    reason,
  };
}

/**
 * Pure deterministic CoinGlass-style resting liquidation heatmap model.
 * - Builds 80 uniform buckets spanning [minVisibleLow * 0.94, maxVisibleHigh * 1.06].
 * - Projects positive delta-OI expansions across 5 leverage tiers with 0.4% MM buffer.
 * - Walks forward through subsequent candles to prune swept pockets (*= 0.10).
 * - Extracts top 3 upper (short liq) & top 3 lower (long liq) magnets + OI regime.
 */
export function computeLiqHeatmap(input: ComputeLiqHeatmapInput): LiqHeatmapResult {
  const {
    symbol,
    oiPeriod,
    candles,
    oiHist,
    longShortHist,
    takerHist,
    bucketCount = DEFAULT_LIQ_BUCKET_COUNT,
    updatedAt = Date.now(),
  } = input;

  if (candles.length < 2 || oiHist.length < 2) {
    const fallbackSpot =
      input.spotPrice && input.spotPrice > 0
        ? input.spotPrice
        : candles.length > 0
          ? candles[candles.length - 1].close
          : 0;
    return buildUnavailableLiqHeatmap(
      symbol,
      oiPeriod,
      fallbackSpot,
      'Insufficient candle or Open Interest history'
    );
  }

  const sortedCandles = [...candles].sort((a, b) => a.openTime - b.openTime);
  const sortedOi = [...oiHist]
    .filter((p) => Number.isFinite(p.sumOpenInterestValue) && p.sumOpenInterestValue > 0)
    .sort((a, b) => a.timestamp - b.timestamp);
  const sortedLs = [...longShortHist]
    .filter((p) => Number.isFinite(p.longShortRatio) && p.longShortRatio > 0)
    .sort((a, b) => a.timestamp - b.timestamp);
  const sortedTaker = [...takerHist]
    .filter((p) => Number.isFinite(p.buySellRatio) && p.buySellRatio > 0)
    .sort((a, b) => a.timestamp - b.timestamp);

  if (sortedOi.length < 2) {
    return buildUnavailableLiqHeatmap(
      symbol,
      oiPeriod,
      input.spotPrice ?? sortedCandles[sortedCandles.length - 1].close,
      'Insufficient Open Interest records'
    );
  }

  const latestCandle = sortedCandles[sortedCandles.length - 1];
  const spotPrice =
    typeof input.spotPrice === 'number' && Number.isFinite(input.spotPrice) && input.spotPrice > 0
      ? input.spotPrice
      : latestCandle.close;

  // Determine visible range over recent window (up to last 160 candles)
  const visibleSlice = sortedCandles.slice(-160);
  let minVisibleLow = Infinity;
  let maxVisibleHigh = -Infinity;
  for (const c of visibleSlice) {
    if (c.low > 0 && c.low < minVisibleLow) minVisibleLow = c.low;
    if (c.high > maxVisibleHigh) maxVisibleHigh = c.high;
  }
  if (!Number.isFinite(minVisibleLow) || !Number.isFinite(maxVisibleHigh) || maxVisibleHigh <= 0) {
    minVisibleLow = spotPrice * 0.96;
    maxVisibleHigh = spotPrice * 1.04;
  }
  if (minVisibleLow >= maxVisibleHigh) {
    minVisibleLow = spotPrice * 0.97;
    maxVisibleHigh = spotPrice * 1.03;
  }

  const minPrice = minVisibleLow * 0.94;
  const maxPrice = maxVisibleHigh * 1.06;
  const span = maxPrice - minPrice;
  const safeCount = Math.max(20, Math.min(200, Math.round(bucketCount)));
  const step = span / safeCount;

  const longUsdBuckets = new Float64Array(safeCount);
  const shortUsdBuckets = new Float64Array(safeCount);

  // Suffix min-low and max-high arrays for O(1) sweep checks after candle index idx!
  const nCandles = sortedCandles.length;
  const suffixMinLow = new Float64Array(nCandles);
  const suffixMaxHigh = new Float64Array(nCandles);
  // suffixMinLow[i] = min(candles[i+1 .. n-1].low), suffixMaxHigh[i] = max(candles[i+1 .. n-1].high)
  let runMin = Infinity;
  let runMax = -Infinity;
  for (let i = nCandles - 1; i >= 0; i--) {
    suffixMinLow[i] = runMin;
    suffixMaxHigh[i] = runMax;
    if (sortedCandles[i].low < runMin) runMin = sortedCandles[i].low;
    if (sortedCandles[i].high > runMax) runMax = sortedCandles[i].high;
  }

  // Project positive OI expansion bars across 5 leverage tiers with sweep pruning
  for (let i = 1; i < sortedOi.length; i++) {
    const prev = sortedOi[i - 1];
    const curr = sortedOi[i];
    const deltaOiUsd = curr.sumOpenInterestValue - prev.sumOpenInterestValue;
    if (!(deltaOiUsd > 0)) continue;

    const candleIdx = findNearestCandleIndex(sortedCandles, curr.timestamp);
    if (candleIdx < 0) continue;
    const entryCandle = sortedCandles[candleIdx];
    const entryPrice =
      entryCandle.close > 0 ? entryCandle.close : (entryCandle.high + entryCandle.low) / 2;
    if (!(entryPrice > 0)) continue;

    // Split long vs. short entry weight via that period's L/S ratio & taker buy/sell skew
    const lsPoint = findNearestByTimestamp(sortedLs, curr.timestamp);
    const takerPoint = findNearestByTimestamp(sortedTaker, curr.timestamp);

    let longShareLs = 0.5;
    if (lsPoint) {
      if (
        typeof lsPoint.longAccount === 'number' &&
        lsPoint.longAccount > 0 &&
        lsPoint.longAccount < 1
      ) {
        longShareLs = lsPoint.longAccount;
      } else {
        longShareLs = lsPoint.longShortRatio / (1 + lsPoint.longShortRatio);
      }
    }

    const longShareTaker = takerPoint
      ? takerPoint.buySellRatio / (1 + takerPoint.buySellRatio)
      : entryCandle.close >= entryCandle.open
        ? 0.54
        : 0.46;

    const longWeight = clamp(0.55 * longShareLs + 0.45 * longShareTaker, 0.15, 0.85);
    const shortWeight = 1 - longWeight;

    const futureMinLow = suffixMinLow[candleIdx];
    const futureMaxHigh = suffixMaxHigh[candleIdx];

    for (const tier of LEVERAGE_TIERS) {
      const tierUsd = deltaOiUsd * tier.weight;

      // Long liquidation pocket (below entry)
      const longLiqPrice = projectLongLiqPrice(entryPrice, tier.leverage);
      if (longLiqPrice >= minPrice && longLiqPrice <= maxPrice) {
        let pocketUsd = tierUsd * longWeight;
        if (futureMinLow <= longLiqPrice) {
          pocketUsd *= SWEEP_DECAY_FACTOR;
        }
        const bIdx = clamp(Math.floor((longLiqPrice - minPrice) / step), 0, safeCount - 1);
        longUsdBuckets[bIdx] += pocketUsd;
      }

      // Short liquidation pocket (above entry)
      const shortLiqPrice = projectShortLiqPrice(entryPrice, tier.leverage);
      if (shortLiqPrice >= minPrice && shortLiqPrice <= maxPrice) {
        let pocketUsd = tierUsd * shortWeight;
        if (futureMaxHigh >= shortLiqPrice) {
          pocketUsd *= SWEEP_DECAY_FACTOR;
        }
        const bIdx = clamp(Math.floor((shortLiqPrice - minPrice) / step), 0, safeCount - 1);
        shortUsdBuckets[bIdx] += pocketUsd;
      }
    }
  }

  let maxBucketUsd = 0;
  for (let i = 0; i < safeCount; i++) {
    const total = longUsdBuckets[i] + shortUsdBuckets[i];
    if (total > maxBucketUsd) maxBucketUsd = total;
  }

  const buckets: LiqBucket[] = [];
  let totalUpperUsd = 0;
  let totalLowerUsd = 0;

  for (let i = 0; i < safeCount; i++) {
    const priceLow = minPrice + i * step;
    const priceHigh = priceLow + step;
    const priceMid = (priceLow + priceHigh) / 2;
    const longLiqUsd = longUsdBuckets[i];
    const shortLiqUsd = shortUsdBuckets[i];
    const estUsd = longLiqUsd + shortLiqUsd;
    const intensity = maxBucketUsd > 0 ? clamp(estUsd / maxBucketUsd, 0, 1) : 0;

    // Above spot is dominantly short-liq fuel; below spot is long-liq fuel
    const side: 'LONG_LIQ' | 'SHORT_LIQ' =
      shortLiqUsd > longLiqUsd
        ? 'SHORT_LIQ'
        : longLiqUsd > shortLiqUsd
          ? 'LONG_LIQ'
          : priceMid >= spotPrice
            ? 'SHORT_LIQ'
            : 'LONG_LIQ';

    if (priceMid > spotPrice) {
      totalUpperUsd += estUsd;
    } else if (priceMid < spotPrice) {
      totalLowerUsd += estUsd;
    }

    buckets.push({
      index: i,
      priceLow: roundPrice(priceLow),
      priceHigh: roundPrice(priceHigh),
      priceMid: roundPrice(priceMid),
      intensity: Number(intensity.toFixed(4)),
      estUsd: Math.round(estUsd),
      longLiqUsd: Math.round(longLiqUsd),
      shortLiqUsd: Math.round(shortLiqUsd),
      side,
    });
  }

  // Extract top 3 upper magnets (short liq pockets above spot) & top 3 lower magnets (long liq below spot)
  const extractTopMagnets = (
    candidates: LiqBucket[],
    side: 'SHORT_LIQ' | 'LONG_LIQ'
  ): LiqMagnet[] => {
    const sorted = [...candidates]
      .filter((b) => b.estUsd > 0)
      .sort((a, b) => b.estUsd - a.estUsd);
    const chosen: LiqBucket[] = [];
    const minSeparation = spotPrice * 0.004; // Avoid clustering 2 magnets on adjacent 0.1% ticks

    for (const b of sorted) {
      if (chosen.length >= 3) break;
      const tooClose = chosen.some((c) => Math.abs(c.priceMid - b.priceMid) < minSeparation);
      if (!tooClose) {
        chosen.push(b);
      }
    }
    // Backfill if strict separation left fewer than 3
    if (chosen.length < 3) {
      for (const b of sorted) {
        if (chosen.length >= 3) break;
        if (!chosen.includes(b)) chosen.push(b);
      }
    }

    return chosen.map((b) => ({
      price: b.priceMid,
      priceLow: b.priceLow,
      priceHigh: b.priceHigh,
      estUsd: b.estUsd,
      intensity: b.intensity,
      distancePct: spotPrice > 0 ? Number((((b.priceMid - spotPrice) / spotPrice) * 100).toFixed(2)) : 0,
      side,
    }));
  };

  const upperCandidates = buckets.filter((b) => b.priceMid > spotPrice * 1.001);
  const lowerCandidates = buckets.filter((b) => b.priceMid < spotPrice * 0.999);

  const upperMagnets = extractTopMagnets(upperCandidates, 'SHORT_LIQ');
  const lowerMagnets = extractTopMagnets(lowerCandidates, 'LONG_LIQ');

  // Classify OI quadrant over recent lookback (~12 periods or available span)
  const lookback = Math.min(12, sortedOi.length - 1);
  const oiStart = sortedOi[sortedOi.length - 1 - lookback];
  const oiEnd = sortedOi[sortedOi.length - 1];
  const oiDeltaPct =
    oiStart.sumOpenInterestValue > 0
      ? ((oiEnd.sumOpenInterestValue - oiStart.sumOpenInterestValue) /
          oiStart.sumOpenInterestValue) *
        100
      : 0;

  const startCandleIdx = findNearestCandleIndex(sortedCandles, oiStart.timestamp);
  const startPrice =
    startCandleIdx >= 0 ? sortedCandles[startCandleIdx].close : sortedCandles[0].close;
  const priceDeltaPct = startPrice > 0 ? ((spotPrice - startPrice) / startPrice) * 100 : 0;
  const oiRegime = classifyOiRegime(priceDeltaPct, oiDeltaPct);

  const latestLs = sortedLs.length > 0 ? sortedLs[sortedLs.length - 1].longShortRatio : null;
  const latestTaker =
    sortedTaker.length > 0 ? sortedTaker[sortedTaker.length - 1].buySellRatio : null;

  return {
    available: true,
    symbol,
    oiPeriod,
    spotPrice: roundPrice(spotPrice),
    minPrice: roundPrice(minPrice),
    maxPrice: roundPrice(maxPrice),
    bucketCount: safeCount,
    buckets,
    upperMagnets,
    lowerMagnets,
    totalUpperUsd: Math.round(totalUpperUsd),
    totalLowerUsd: Math.round(totalLowerUsd),
    oiRegime,
    oiDeltaPct: Number(oiDeltaPct.toFixed(2)),
    latestOiUsd: Math.round(oiEnd.sumOpenInterestValue),
    latestLongShortRatio: latestLs !== null ? Number(latestLs.toFixed(3)) : null,
    latestTakerBuySellRatio: latestTaker !== null ? Number(latestTaker.toFixed(3)) : null,
    updatedAt,
  };
}

function normalizeSymbolForFutures(symbol: string): string {
  return symbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

async function fetchJsonQuiet<T>(url: string, signal?: AbortSignal): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Fetches keyless Binance USDT-M Futures OI & positioning history (60s cache per symbol+period)
 * and computes the live Liquidation Heatmap. Silently returns `{ available: false }` for
 * spot-only symbols without console spam.
 */
export async function fetchLiqHeatmapData(
  symbol: string,
  interval: InfernoInterval | string,
  candles: readonly Candle[],
  spotPrice?: number,
  signal?: AbortSignal
): Promise<LiqHeatmapResult> {
  const cleanSymbol = normalizeSymbolForFutures(symbol);
  const oiPeriod = mapIntervalToOiPeriod(interval);
  const cacheKey = `${cleanSymbol}:${oiPeriod}`;
  const now = Date.now();

  let cached = rawFuturesCache.get(cacheKey);
  if (!cached || now - cached.fetchedAt > LIQ_CACHE_TTL_MS) {
    const oiUrl = `${FAPI_BASE}/futures/data/openInterestHist?symbol=${encodeURIComponent(
      cleanSymbol
    )}&period=${oiPeriod}&limit=200`;
    const lsUrl = `${FAPI_BASE}/futures/data/globalLongShortAccountRatio?symbol=${encodeURIComponent(
      cleanSymbol
    )}&period=${oiPeriod}&limit=50`;
    const takerUrl = `${FAPI_BASE}/futures/data/takerlongshortRatio?symbol=${encodeURIComponent(
      cleanSymbol
    )}&period=${oiPeriod}&limit=50`;

    const [rawOi, rawLs, rawTaker] = await Promise.all([
      fetchJsonQuiet<Array<Record<string, unknown>>>(oiUrl, signal),
      fetchJsonQuiet<Array<Record<string, unknown>>>(lsUrl, signal),
      fetchJsonQuiet<Array<Record<string, unknown>>>(takerUrl, signal),
    ]);

    if (!Array.isArray(rawOi) || rawOi.length < 2) {
      cached = {
        available: false,
        oiHist: [],
        longShortHist: [],
        takerHist: [],
        fetchedAt: now,
        reason: 'No USDT-M futures OI history available for this pair',
      };
      rawFuturesCache.set(cacheKey, cached);
    } else {
      const oiHist: OpenInterestHistPoint[] = [];
      for (const row of rawOi) {
        const ts = Number(row.timestamp);
        const sumOi = Number(row.sumOpenInterest);
        const sumVal = Number(row.sumOpenInterestValue);
        if (Number.isFinite(ts) && Number.isFinite(sumVal) && sumVal > 0) {
          oiHist.push({
            timestamp: ts,
            sumOpenInterest: Number.isFinite(sumOi) ? sumOi : 0,
            sumOpenInterestValue: sumVal,
          });
        }
      }

      const longShortHist: LongShortRatioPoint[] = [];
      if (Array.isArray(rawLs)) {
        for (const row of rawLs) {
          const ts = Number(row.timestamp);
          const ratio = Number(row.longShortRatio);
          const longAcc = Number(row.longAccount);
          const shortAcc = Number(row.shortAccount);
          if (Number.isFinite(ts) && Number.isFinite(ratio) && ratio > 0) {
            longShortHist.push({
              timestamp: ts,
              longShortRatio: ratio,
              longAccount: Number.isFinite(longAcc) ? longAcc : undefined,
              shortAccount: Number.isFinite(shortAcc) ? shortAcc : undefined,
            });
          }
        }
      }

      const takerHist: TakerRatioPoint[] = [];
      if (Array.isArray(rawTaker)) {
        for (const row of rawTaker) {
          const ts = Number(row.timestamp);
          const ratio = Number(row.buySellRatio);
          if (Number.isFinite(ts) && Number.isFinite(ratio) && ratio > 0) {
            takerHist.push({
              timestamp: ts,
              buySellRatio: ratio,
              buyVol: Number.isFinite(Number(row.buyVol)) ? Number(row.buyVol) : undefined,
              sellVol: Number.isFinite(Number(row.sellVol)) ? Number(row.sellVol) : undefined,
            });
          }
        }
      }

      cached = {
        available: oiHist.length >= 2,
        oiHist,
        longShortHist,
        takerHist,
        fetchedAt: now,
      };
      rawFuturesCache.set(cacheKey, cached);
    }
  }

  if (!cached.available) {
    return buildUnavailableLiqHeatmap(
      cleanSymbol,
      oiPeriod,
      spotPrice ?? (candles.length > 0 ? candles[candles.length - 1].close : 0),
      cached.reason
    );
  }

  return computeLiqHeatmap({
    symbol: cleanSymbol,
    oiPeriod,
    candles,
    oiHist: cached.oiHist,
    longShortHist: cached.longShortHist,
    takerHist: cached.takerHist,
    spotPrice,
    updatedAt: cached.fetchedAt,
  });
}

/**
 * Pure rolling buffer helper for live Binance `@forceOrder` liquidation events.
 */
export function appendForceOrderBuffer(
  prev: readonly ForceOrderEvent[],
  event: ForceOrderEvent,
  maxItems = 25
): ForceOrderEvent[] {
  const next = [...prev, event];
  return next.length > maxItems ? next.slice(next.length - maxItems) : next;
}

/**
 * Parses a raw Binance Futures `forceOrder` WebSocket frame into a typed ForceOrderEvent.
 */
export function parseForceOrderPayload(raw: unknown): ForceOrderEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const msg = raw as { o?: Record<string, unknown>; E?: unknown };
  const o = msg.o;
  if (!o || typeof o !== 'object') return null;

  const symbol = typeof o.s === 'string' ? o.s.toUpperCase() : '';
  const orderSide = o.S === 'BUY' || o.S === 'SELL' ? o.S : null;
  const avgPrice = Number(o.ap);
  const price = Number.isFinite(avgPrice) && avgPrice > 0 ? avgPrice : Number(o.p);
  const qty = Number(o.l) > 0 ? Number(o.l) : Number(o.q);
  const timestamp = Number(o.T) || Number(msg.E) || Date.now();

  if (!symbol || !orderSide || !(price > 0) || !(qty > 0)) return null;

  // Forced SELL liquidates a LONG; forced BUY liquidates a SHORT
  const liquidatedSide: 'LONG' | 'SHORT' = orderSide === 'SELL' ? 'LONG' : 'SHORT';

  return {
    id: `${symbol}-${timestamp}-${price}-${qty}`,
    symbol,
    liquidatedSide,
    orderSide,
    price,
    quantity: qty,
    notionalUsd: Math.round(price * qty),
    timestamp,
  };
}

/**
 * Subscribes to live Binance Futures `@forceOrder` liquidations for a symbol.
 * Fails silently on spot-only symbols or network restrictions without console spam.
 */
export function subscribeForceOrders(
  symbol: string,
  onEvent: (event: ForceOrderEvent) => void
): () => void {
  if (typeof WebSocket === 'undefined') return () => {};

  const cleanSymbol = normalizeSymbolForFutures(symbol).toLowerCase();
  if (!cleanSymbol) return () => {};

  let closed = false;
  let ws: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let attempts = 0;

  const connect = () => {
    if (closed || attempts >= 3) return;
    attempts += 1;
    try {
      ws = new WebSocket(`${FSTREAM_WS_BASE}/${cleanSymbol}@forceOrder`);
      ws.onmessage = (evt) => {
        if (closed) return;
        try {
          const parsed = parseForceOrderPayload(JSON.parse(String(evt.data)));
          if (parsed) {
            attempts = 0;
            onEvent(parsed);
          }
        } catch {
          // Ignore malformed WS payloads silently
        }
      };
      ws.onerror = () => {
        // Silent — spot-only symbols close cleanly
      };
      ws.onclose = () => {
        if (!closed && attempts < 3) {
          reconnectTimer = setTimeout(connect, 4000 * attempts);
        }
      };
    } catch {
      // Ignore WS init failures silently
    }
  };

  connect();

  return () => {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      try {
        ws.close();
      } catch {
        // Ignore
      }
    }
    ws = null;
  };
}
