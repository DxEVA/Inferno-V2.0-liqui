import type { Candle } from './types';

export const DEFAULT_VISIBLE_CANDLES = 140;
export const MIN_VISIBLE_CANDLES = 24;
export const MAX_VISIBLE_CANDLES = 1000;
export const DEFAULT_RIGHT_PADDING_BARS = 6;

export interface ChartViewport {
  /** Number of candle slots across the horizontal plot area */
  visibleCount: number;
  /** Floating-point index of the rightmost slot (can exceed totalCandles - 1 for right breathing room) */
  endIndex: number;
}

export interface PlotRect {
  left: number;
  top: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

export interface PriceBounds {
  minPrice: number;
  maxPrice: number;
  span: number;
}

export function createDefaultViewport(totalCandles: number): ChartViewport {
  const safeTotal = Math.max(1, totalCandles);
  const visibleCount = Math.min(
    MAX_VISIBLE_CANDLES,
    Math.max(MIN_VISIBLE_CANDLES, Math.min(DEFAULT_VISIBLE_CANDLES, safeTotal + DEFAULT_RIGHT_PADDING_BARS))
  );
  return {
    visibleCount,
    endIndex: safeTotal - 1 + DEFAULT_RIGHT_PADDING_BARS,
  };
}

export function clampViewport(viewport: ChartViewport, totalCandles: number): ChartViewport {
  const safeTotal = Math.max(1, totalCandles);
  const maxAllowedVisible = Math.min(MAX_VISIBLE_CANDLES, Math.max(MIN_VISIBLE_CANDLES, safeTotal + 20));
  const visibleCount = Math.max(
    MIN_VISIBLE_CANDLES,
    Math.min(maxAllowedVisible, viewport.visibleCount)
  );
  const minEnd = Math.min(safeTotal - 1, Math.max(visibleCount * 0.35, 8));
  const maxEnd = safeTotal - 1 + Math.max(DEFAULT_RIGHT_PADDING_BARS, Math.round(visibleCount * 0.25));
  const endIndex = Math.max(minEnd, Math.min(maxEnd, viewport.endIndex));

  return { visibleCount, endIndex };
}

/**
 * Zooms viewport smoothly around a normalized horizontal anchor `anchorRatio` in [0, 1].
 * zoomFactor < 1 zooms IN (fewer candles); zoomFactor > 1 zooms OUT (more candles).
 */
export function zoomViewportAroundAnchor(
  viewport: ChartViewport,
  totalCandles: number,
  zoomFactor: number,
  anchorRatio: number
): ChartViewport {
  const clampedRatio = Math.max(0, Math.min(1, anchorRatio));
  const startIndex = viewport.endIndex - viewport.visibleCount;
  const anchorIndex = startIndex + clampedRatio * viewport.visibleCount;

  const nextVisible = viewport.visibleCount * zoomFactor;
  const nextEnd = anchorIndex + (1 - clampedRatio) * nextVisible;

  return clampViewport({ visibleCount: nextVisible, endIndex: nextEnd }, totalCandles);
}

/**
 * Pans viewport horizontally by `deltaBars` (positive drags chart right -> sees older candles).
 */
export function panViewportByBars(
  viewport: ChartViewport,
  totalCandles: number,
  deltaBars: number
): ChartViewport {
  return clampViewport(
    {
      visibleCount: viewport.visibleCount,
      endIndex: viewport.endIndex - deltaBars,
    },
    totalCandles
  );
}

export function getVisibleIndexRange(
  viewport: ChartViewport,
  totalCandles: number
): { startIdx: number; endIdx: number } {
  if (totalCandles <= 0) return { startIdx: 0, endIdx: -1 };
  const rawStart = Math.floor(viewport.endIndex - viewport.visibleCount) - 1;
  const rawEnd = Math.ceil(viewport.endIndex) + 1;
  return {
    startIdx: Math.max(0, Math.min(totalCandles - 1, rawStart)),
    endIdx: Math.max(0, Math.min(totalCandles - 1, rawEnd)),
  };
}

export function computeVisiblePriceBounds(
  candles: Candle[],
  viewport: ChartViewport,
  paddingFraction: number = 0.08
): PriceBounds {
  const { startIdx, endIdx } = getVisibleIndexRange(viewport, candles.length);
  if (candles.length === 0 || endIdx < startIdx) {
    return { minPrice: 0, maxPrice: 1, span: 1 };
  }

  let minP = Infinity;
  let maxP = -Infinity;
  for (let i = startIdx; i <= endIdx; i++) {
    const c = candles[i];
    if (c.low < minP) minP = c.low;
    if (c.high > maxP) maxP = c.high;
  }

  if (!Number.isFinite(minP) || !Number.isFinite(maxP)) {
    return { minPrice: 0, maxPrice: 1, span: 1 };
  }

  const rawSpan = Math.max(maxP - minP, Math.max(minP * 0.002, 1e-4));
  const pad = rawSpan * paddingFraction;
  const minPrice = minP - pad;
  const maxPrice = maxP + pad;

  return {
    minPrice,
    maxPrice,
    span: maxPrice - minPrice,
  };
}

export function indexToX(index: number, viewport: ChartViewport, plot: PlotRect): number {
  const startIndex = viewport.endIndex - viewport.visibleCount;
  const t = (index - startIndex) / Math.max(viewport.visibleCount, 1);
  return plot.left + t * plot.width;
}

export function xToIndex(x: number, viewport: ChartViewport, plot: PlotRect): number {
  const startIndex = viewport.endIndex - viewport.visibleCount;
  const t = (x - plot.left) / Math.max(plot.width, 1);
  return startIndex + t * viewport.visibleCount;
}

export function priceToY(price: number, bounds: PriceBounds, plot: PlotRect): number {
  const ratio = (bounds.maxPrice - price) / Math.max(bounds.span, 1e-9);
  return plot.top + ratio * plot.height;
}

export function yToPrice(y: number, bounds: PriceBounds, plot: PlotRect): number {
  const ratio = (y - plot.top) / Math.max(plot.height, 1);
  return bounds.maxPrice - ratio * bounds.span;
}

export function generatePriceTicks(bounds: PriceBounds, targetTicks: number = 7): number[] {
  if (bounds.span <= 0 || !Number.isFinite(bounds.span)) return [];
  const rawStep = bounds.span / Math.max(2, targetTicks);
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const residual = rawStep / magnitude;

  let niceMultiple = 1;
  if (residual >= 5) niceMultiple = 5;
  else if (residual >= 2.5) niceMultiple = 2.5;
  else if (residual >= 2) niceMultiple = 2;
  else if (residual >= 1.5) niceMultiple = 1.5;

  const step = niceMultiple * magnitude;
  const firstTick = Math.ceil(bounds.minPrice / step) * step;
  const ticks: number[] = [];

  for (let p = firstTick; p <= bounds.maxPrice; p += step) {
    ticks.push(Number(p.toFixed(6)));
    if (ticks.length > 20) break;
  }
  return ticks;
}

export function formatAxisPrice(price: number): string {
  if (!Number.isFinite(price)) return '--';
  if (price >= 10_000) return price.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (price >= 100) return price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return price.toFixed(4);
}
