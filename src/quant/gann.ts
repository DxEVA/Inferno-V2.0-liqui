import { calculateGannSquareOf9 } from './infernoCore';
import type { Candle, GannLevel, GannResult } from './types';

export const GANN_CONFLUENCE_THRESHOLD_PCT = 0.25;

/**
 * Computes a single Gann Square of 9 root-spiral harmonic using the exact
 * infernoCore scaling & root-spiral formula.
 */
export function computeGannHarmonicPrice(
  pivotPrice: number,
  angleDeg: number,
  direction: '+' | '-'
): number | null {
  if (!Number.isFinite(pivotPrice) || pivotPrice <= 0) return null;
  const scale = pivotPrice < 1 ? 10000 : pivotPrice < 10 ? 100 : 1;
  const scaledRoot = Math.sqrt(pivotPrice * scale);
  const step = angleDeg / 180;
  const shifted = direction === '+' ? scaledRoot + step : Math.max(0.0001, scaledRoot - step);
  return Number((Math.pow(shifted, 2) / scale).toFixed(4));
}

/**
 * Identifies the macro anchor low across the last 120 HTF candles,
 * matching infernoCore.buildCraneConfluenceInputs verbatim.
 */
export function findMajorStructuralPivot(candles: Candle[]): {
  pivotPrice: number;
  pivotType: 'SWING_HIGH' | 'SWING_LOW';
  pivotIndex: number;
  pivotTime: number;
} {
  if (candles.length === 0) {
    return {
      pivotPrice: 0,
      pivotType: 'SWING_LOW',
      pivotIndex: -1,
      pivotTime: 0,
    };
  }

  const startIdx = Math.max(0, candles.length - 120);
  let minLow = Infinity;
  let minLowIdx = startIdx;

  for (let i = startIdx; i < candles.length; i++) {
    if (candles[i].low < minLow) {
      minLow = candles[i].low;
      minLowIdx = i;
    }
  }

  return {
    pivotPrice: minLow,
    pivotType: 'SWING_LOW',
    pivotIndex: minLowIdx,
    pivotTime: candles[minLowIdx].openTime,
  };
}

/**
 * Computes Gann Square of 9 root-spiral harmonics directly via verbatim
 * infernoCore.calculateGannSquareOf9 across all 8 angles (45°..360°).
 */
export function computeGannSquareOf9(
  candles: Candle[],
  overridePivot?: {
    pivotPrice: number;
    pivotType?: 'SWING_HIGH' | 'SWING_LOW';
    pivotIndex?: number;
    pivotTime?: number;
  },
  overrideCurrentPrice?: number,
  confluenceThresholdPct: number = GANN_CONFLUENCE_THRESHOLD_PCT
): GannResult {
  const detected = findMajorStructuralPivot(candles);
  const pivotPrice = overridePivot?.pivotPrice ?? detected.pivotPrice;
  const pivotType = overridePivot?.pivotType ?? detected.pivotType;
  const pivotIndex = overridePivot?.pivotIndex ?? detected.pivotIndex;
  const pivotTime = overridePivot?.pivotTime ?? detected.pivotTime;

  const currentPrice =
    overrideCurrentPrice ??
    (candles.length > 0 ? candles[candles.length - 1].close : pivotPrice);

  const levels: GannLevel[] = [];

  if (pivotPrice > 0 && currentPrice > 0) {
    const coreGann = calculateGannSquareOf9(pivotPrice, currentPrice);
    for (const h of coreGann.levels) {
      const deg = h.degree as GannLevel['angle'];
      const supDist = Number(
        (Math.abs((currentPrice - h.supportPrice) / currentPrice) * 100).toFixed(3)
      );
      const resDist = Number(
        (Math.abs((currentPrice - h.resistancePrice) / currentPrice) * 100).toFixed(3)
      );
      levels.push({
        angle: deg,
        direction: '-',
        type: h.type,
        price: h.supportPrice,
        distancePct: supDist,
        isConfluence: supDist <= confluenceThresholdPct,
      });
      levels.push({
        angle: deg,
        direction: '+',
        type: h.type,
        price: h.resistancePrice,
        distancePct: resDist,
        isConfluence: resDist <= confluenceThresholdPct,
      });
    }
  }

  levels.sort((a, b) => a.price - b.price);
  const activeConfluences = levels.filter((l) => l.isConfluence);

  return {
    pivotPrice: Number(pivotPrice.toFixed(4)),
    pivotType,
    pivotIndex,
    pivotTime,
    currentPrice: Number(currentPrice.toFixed(4)),
    confluenceThresholdPct,
    levels,
    activeConfluences,
  };
}
