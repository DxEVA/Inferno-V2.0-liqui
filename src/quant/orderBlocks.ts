import type {
  Candle,
  OrderBlock,
  OrderBlockDirection,
  OrderBlocksResult,
  OrderBlockStatus,
} from './types';

const ATR_PERIOD = 14;
const DISPLACEMENT_ATR_MULTIPLIER = 1.5;

/**
 * Computes Wilder-smoothed ATR(14) series across the candle array.
 */
export function computeAtr14(candles: Candle[]): number[] {
  const n = candles.length;
  if (n === 0) return [];

  const trueRanges = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    if (i === 0) {
      trueRanges[i] = Math.max(0, c.high - c.low);
    } else {
      const prevClose = candles[i - 1].close;
      trueRanges[i] = Math.max(
        c.high - c.low,
        Math.abs(c.high - prevClose),
        Math.abs(c.low - prevClose)
      );
    }
  }

  const atr = new Array<number>(n).fill(0);
  if (n < ATR_PERIOD) {
    let running = 0;
    for (let i = 0; i < n; i++) {
      running += trueRanges[i];
      atr[i] = running / (i + 1);
    }
    return atr;
  }

  let initialSum = 0;
  for (let i = 0; i < ATR_PERIOD; i++) {
    initialSum += trueRanges[i];
    atr[i] = initialSum / (i + 1);
  }

  let prevAtr = initialSum / ATR_PERIOD;
  atr[ATR_PERIOD - 1] = prevAtr;

  for (let i = ATR_PERIOD; i < n; i++) {
    prevAtr = (prevAtr * (ATR_PERIOD - 1) + trueRanges[i]) / ATR_PERIOD;
    atr[i] = prevAtr;
  }

  return atr;
}

/**
 * Evaluates mitigation status of an Order Block across subsequent candles (from index i + 3 onward):
 * - UNMITIGATED: Never revisited by subsequent price action.
 * - PARTIAL:     Revisited into zone (< 50% penetration), not closed beyond invalidation.
 * - MITIGATED:   Penetrated >= 50% of zone depth without closing beyond invalidation.
 * - INVALIDATED: A subsequent candle closes strictly beyond the OB boundary.
 */
function evaluateOrderBlockMitigation(
  candles: Candle[],
  obIndex: number,
  direction: OrderBlockDirection,
  obHigh: number,
  obLow: number
): { status: OrderBlockStatus; mitigationPct: number; statusChangedAtIndex: number | null } {
  const zoneHeight = Math.max(obHigh - obLow, 1e-9);
  let status: OrderBlockStatus = 'UNMITIGATED';
  let maxPenetration = 0;
  let statusChangedAtIndex: number | null = null;

  for (let j = obIndex + 3; j < candles.length; j++) {
    const c = candles[j];

    if (direction === 'BULLISH') {
      if (c.close < obLow) {
        return {
          status: 'INVALIDATED',
          mitigationPct: 100,
          statusChangedAtIndex: j,
        };
      }
      if (c.low < obHigh) {
        const penetration = Math.min(1, Math.max(0, (obHigh - c.low) / zoneHeight));
        if (penetration > maxPenetration) {
          maxPenetration = penetration;
        }
        const nextStatus: OrderBlockStatus = maxPenetration >= 0.5 ? 'MITIGATED' : 'PARTIAL';
        if (nextStatus !== status) {
          status = nextStatus;
          statusChangedAtIndex = j;
        }
      }
    } else {
      if (c.close > obHigh) {
        return {
          status: 'INVALIDATED',
          mitigationPct: 100,
          statusChangedAtIndex: j,
        };
      }
      if (c.high > obLow) {
        const penetration = Math.min(1, Math.max(0, (c.high - obLow) / zoneHeight));
        if (penetration > maxPenetration) {
          maxPenetration = penetration;
        }
        const nextStatus: OrderBlockStatus = maxPenetration >= 0.5 ? 'MITIGATED' : 'PARTIAL';
        if (nextStatus !== status) {
          status = nextStatus;
          statusChangedAtIndex = j;
        }
      }
    }
  }

  return {
    status,
    mitigationPct: Number((maxPenetration * 100).toFixed(2)),
    statusChangedAtIndex,
  };
}

/**
 * Detects strict Institutional Order Blocks across the candle array.
 * Requires:
 *  1) Opposing candle at index i
 *  2) Immediate displacement candle at i+1 with range > 1.5 * ATR(14) in trade direction
 *  3) Unmitigated 3-candle Fair Value Gap (FVG) across [i, i+1, i+2]
 */
export function detectOrderBlocks(candles: Candle[]): OrderBlocksResult {
  const atrSeries = computeAtr14(candles);
  const atr14 = atrSeries.length > 0 ? atrSeries[atrSeries.length - 1] : 0;
  const blocks: OrderBlock[] = [];

  if (candles.length < ATR_PERIOD + 3) {
    return {
      atr14: Number(atr14.toFixed(6)),
      atrSeries,
      blocks,
      activeUnmitigated: [],
    };
  }

  for (let i = ATR_PERIOD - 1; i <= candles.length - 3; i++) {
    const obCandle = candles[i];
    const dispCandle = candles[i + 1];
    const thirdCandle = candles[i + 2];
    const atrRef = atrSeries[i];

    if (atrRef <= 0) continue;

    const dispRange = dispCandle.high - dispCandle.low;
    const displacementMultiple = dispRange / atrRef;
    if (displacementMultiple <= DISPLACEMENT_ATR_MULTIPLIER) continue;

    // Bullish OB: bearish candle[i] -> bullish displacement[i+1] -> bullish FVG (candle[i+2].low > candle[i].high)
    const isOpposingBearish = obCandle.close < obCandle.open;
    const isBullishDisplacement =
      dispCandle.close > dispCandle.open && dispCandle.close > obCandle.high;
    const hasBullishFvg = thirdCandle.low > obCandle.high;

    if (isOpposingBearish && isBullishDisplacement && hasBullishFvg) {
      const mitigation = evaluateOrderBlockMitigation(
        candles,
        i,
        'BULLISH',
        obCandle.high,
        obCandle.low
      );
      blocks.push({
        id: `OB-BULL-${i}-${obCandle.openTime}`,
        direction: 'BULLISH',
        candleIndex: i,
        openTime: obCandle.openTime,
        high: Number(obCandle.high.toFixed(4)),
        low: Number(obCandle.low.toFixed(4)),
        midpoint: Number(((obCandle.high + obCandle.low) / 2).toFixed(4)),
        fvgLow: Number(obCandle.high.toFixed(4)),
        fvgHigh: Number(thirdCandle.low.toFixed(4)),
        displacementRange: Number(dispRange.toFixed(4)),
        atrAtFormation: Number(atrRef.toFixed(4)),
        displacementAtrMultiple: Number(displacementMultiple.toFixed(2)),
        status: mitigation.status,
        mitigationPct: mitigation.mitigationPct,
        statusChangedAtIndex: mitigation.statusChangedAtIndex,
      });
      continue;
    }

    // Bearish OB: bullish candle[i] -> bearish displacement[i+1] -> bearish FVG (candle[i+2].high < candle[i].low)
    const isOpposingBullish = obCandle.close > obCandle.open;
    const isBearishDisplacement =
      dispCandle.close < dispCandle.open && dispCandle.close < obCandle.low;
    const hasBearishFvg = thirdCandle.high < obCandle.low;

    if (isOpposingBullish && isBearishDisplacement && hasBearishFvg) {
      const mitigation = evaluateOrderBlockMitigation(
        candles,
        i,
        'BEARISH',
        obCandle.high,
        obCandle.low
      );
      blocks.push({
        id: `OB-BEAR-${i}-${obCandle.openTime}`,
        direction: 'BEARISH',
        candleIndex: i,
        openTime: obCandle.openTime,
        high: Number(obCandle.high.toFixed(4)),
        low: Number(obCandle.low.toFixed(4)),
        midpoint: Number(((obCandle.high + obCandle.low) / 2).toFixed(4)),
        fvgLow: Number(thirdCandle.high.toFixed(4)),
        fvgHigh: Number(obCandle.low.toFixed(4)),
        displacementRange: Number(dispRange.toFixed(4)),
        atrAtFormation: Number(atrRef.toFixed(4)),
        displacementAtrMultiple: Number(displacementMultiple.toFixed(2)),
        status: mitigation.status,
        mitigationPct: mitigation.mitigationPct,
        statusChangedAtIndex: mitigation.statusChangedAtIndex,
      });
    }
  }

  const activeUnmitigated = blocks.filter((b) => b.status === 'UNMITIGATED');

  return {
    atr14: Number(atr14.toFixed(6)),
    atrSeries,
    blocks,
    activeUnmitigated,
  };
}
