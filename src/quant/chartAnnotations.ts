/**
 * Deterministic Zero-Hallucination AI Chart Geometry Engine.
 * All price coordinates, pivot anchors, ATR clusters, Volume Profile levels,
 * and Order Block / FVG bounds are computed strictly locally from live arrays.
 * The LLM only selects tool intent and parameters — never raw prices.
 */

import type {
  InfernoCandle,
  OrderBlockZone,
  VolumeProfileSnapshot,
} from './infernoCore';
import type { Candle, VolumeProfileResult } from './types';

export type TrendlineDirection = 'DESCENDING' | 'ASCENDING';
export type TrendlineRequestDirection = TrendlineDirection | 'AUTO';
export type VpNodeKind = 'POC' | 'VAH' | 'VAL' | 'HVN' | 'LVN';
export type ObSideFilter = 'BULL' | 'BEAR' | 'BOTH';
export type ClearAnnotationTarget = 'ALL' | 'TRENDLINE' | 'SR' | 'VP' | 'OB';

export interface AiTrendlineAnnotation {
  id: string;
  kind: 'TRENDLINE';
  label: string;
  direction: TrendlineDirection;
  startIndex: number;
  anchorIndex: number;
  endIndex: number;
  startTime: number;
  startPrice: number;
  anchorPrice: number;
  endTime: number;
  endPrice: number;
  currentIntercept: number;
  slopePerBar: number;
  touchCount: number;
  distancePct: number;
}

export interface AiSrLevel {
  price: number;
  bandTop: number;
  bandBottom: number;
  touches: number;
  role: 'SUPPORT' | 'RESISTANCE';
  hvnConfluent: boolean;
  distancePct: number;
  score: number;
}

export interface AiSupportResistanceAnnotation {
  id: string;
  kind: 'SR';
  label: string;
  levels: AiSrLevel[];
}

export interface AiVpLevel {
  node: VpNodeKind;
  price: number;
  distancePct: number;
}

export interface AiVolumeProfileAnnotation {
  id: string;
  kind: 'VP';
  label: string;
  scope: '1000B' | 'VIEW';
  levels: AiVpLevel[];
}

export interface AiObPinnedZone {
  id: string;
  side: 'BULL' | 'BEAR';
  top: number;
  bottom: number;
  mitigated: boolean;
  distancePct: number;
  isFvg: boolean;
  ce50?: number;
}

export interface AiOrderBlocksAnnotation {
  id: string;
  kind: 'OB';
  label: string;
  zones: AiObPinnedZone[];
}

export type AiChartAnnotation =
  | AiTrendlineAnnotation
  | AiSupportResistanceAnnotation
  | AiVolumeProfileAnnotation
  | AiOrderBlocksAnnotation;

export interface FvgZoneInput {
  top: number;
  bottom: number;
  ce50: number;
  direction: 'BULL' | 'BEAR';
}

export interface ChartToolCall {
  id?: string;
  name: string;
  args?: Record<string, unknown>;
}

export interface ChartToolExecutionContext {
  candles: InfernoCandle[];
  livePrice: number;
  vpFull: VolumeProfileSnapshot | null;
  vpView: VolumeProfileSnapshot | null;
  orderBlocks: OrderBlockZone[];
  fvgZone: FvgZoneInput | null;
}

export interface ChartToolExecutionResult {
  nextAnnotations: AiChartAnnotation[];
  responsePayload: Record<string, unknown>;
  summaryText: string;
}

export function candlesToInfernoCandles(candles: Candle[]): InfernoCandle[] {
  return candles.map((c) => ({
    time: c.openTime,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    volume: c.volume,
    takerBuyVolume: c.takerBuyVolume,
  }));
}

export function volumeProfileResultToSnapshot(
  vp: VolumeProfileResult | null
): VolumeProfileSnapshot | null {
  if (!vp) return null;
  return {
    poc: vp.poc,
    vah: vp.vah,
    val: vp.val,
    hvns: vp.hvns ?? [],
    lvns: vp.lvns ?? [],
  };
}

function roundPrice(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (Math.abs(v) >= 100) return Number(v.toFixed(2));
  if (Math.abs(v) >= 1) return Number(v.toFixed(4));
  return Number(v.toFixed(6));
}

function signedDistancePct(livePrice: number, targetPrice: number): number {
  if (!Number.isFinite(livePrice) || livePrice <= 0 || !Number.isFinite(targetPrice)) {
    return 0;
  }
  return Number((((targetPrice - livePrice) / livePrice) * 100).toFixed(2));
}

export function computeAtr14(candles: InfernoCandle[]): number {
  if (candles.length < 2) {
    return candles.length === 1 ? Math.max(1e-6, candles[0].high - candles[0].low) : 0;
  }
  const period = Math.min(14, candles.length - 1);
  let sum = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    sum += tr;
  }
  return Math.max(sum / period, 1e-6);
}

interface FractalPivot {
  index: number;
  time: number;
  price: number;
  kind: 'HIGH' | 'LOW';
}

/**
 * Detects confirmed fractal swing highs and lows using symmetric left/right wings.
 * Defaults to 5-bar left / 5-bar right confirmation as required.
 */
export function detectFractalPivots(
  candles: InfernoCandle[],
  startIdx: number,
  endIdx: number,
  wing = 5
): { highs: FractalPivot[]; lows: FractalPivot[] } {
  const highs: FractalPivot[] = [];
  const lows: FractalPivot[] = [];

  const from = Math.max(wing, startIdx);
  const to = Math.min(candles.length - 1 - wing, endIdx);

  for (let i = from; i <= to; i++) {
    const hi = candles[i].high;
    const lo = candles[i].low;
    let isHigh = true;
    let isLow = true;

    for (let k = i - wing; k <= i + wing; k++) {
      if (k === i) continue;
      if (candles[k].high > hi) isHigh = false;
      if (candles[k].low < lo) isLow = false;
      if (!isHigh && !isLow) break;
    }

    if (isHigh) {
      highs.push({ index: i, time: candles[i].time, price: hi, kind: 'HIGH' });
    }
    if (isLow) {
      lows.push({ index: i, time: candles[i].time, price: lo, kind: 'LOW' });
    }
  }

  return { highs, lows };
}

interface CandidateTrendline {
  direction: TrendlineDirection;
  startIndex: number;
  anchorIndex: number;
  endIndex: number;
  startTime: number;
  startPrice: number;
  anchorPrice: number;
  endTime: number;
  currentIntercept: number;
  slopePerBar: number;
  touchCount: number;
  bodyViolations: number;
  score: number;
}

function fitDirectionalTrendline(
  candles: InfernoCandle[],
  pivots: FractalPivot[],
  direction: TrendlineDirection,
  atr: number,
  windowStart: number
): CandidateTrendline | null {
  if (pivots.length < 2 || candles.length < 12) return null;

  const lastIdx = candles.length - 1;
  const lastCandle = candles[lastIdx];
  const windowSpan = Math.max(1, lastIdx - windowStart);
  const touchTol = Math.max(atr * 0.35, lastCandle.close * 0.0012);
  const bodyEps = Math.max(atr * 0.05, lastCandle.close * 0.0002);

  let bestZeroViolation: CandidateTrendline | null = null;
  let bestFallback: CandidateTrendline | null = null;

  // Limit pivot pool to most prominent/recent 24 pivots for fast deterministic O(P^2 * N)
  const pool = pivots.length > 24 ? pivots.slice(-24) : pivots;

  for (let a = 0; a < pool.length - 1; a++) {
    const p1 = pool[a];
    for (let b = a + 1; b < pool.length; b++) {
      const p2 = pool[b];
      const dx = p2.index - p1.index;
      if (dx < 6) continue;

      const dy = p2.price - p1.price;
      if (direction === 'DESCENDING' && dy >= 0) continue;
      if (direction === 'ASCENDING' && dy <= 0) continue;

      const slope = dy / dx;
      const interceptAtEnd = p1.price + slope * (lastIdx - p1.index);
      if (!Number.isFinite(interceptAtEnd) || interceptAtEnd <= 0) continue;

      // Reject absurdly distant projected lines (>25% away from live price)
      const distRatio = Math.abs(interceptAtEnd - lastCandle.close) / Math.max(lastCandle.close, 1e-6);
      if (distRatio > 0.25) continue;

      // Check intermediate candle-body violations from p1.index + 1 to lastIdx
      let bodyViolations = 0;
      for (let k = p1.index + 1; k <= lastIdx; k++) {
        const lineY = p1.price + slope * (k - p1.index);
        const c = candles[k];
        if (direction === 'DESCENDING') {
          const bodyTop = Math.max(c.open, c.close);
          if (bodyTop > lineY + bodyEps) {
            bodyViolations++;
          }
        } else {
          const bodyBottom = Math.min(c.open, c.close);
          if (bodyBottom < lineY - bodyEps) {
            bodyViolations++;
          }
        }
      }

      // Count distinct touches across confirmed pivots (minimum 2 from the anchor pair)
      let touchCount = 2;
      for (let m = 0; m < pool.length; m++) {
        if (m === a || m === b) continue;
        const pm = pool[m];
        if (pm.index < p1.index) continue;
        const lineY = p1.price + slope * (pm.index - p1.index);
        if (Math.abs(pm.price - lineY) <= touchTol) {
          touchCount++;
        }
      }

      const spanNorm = dx / windowSpan;
      const recencyNorm = (p2.index - windowStart) / windowSpan;
      const proximityBonus = Math.max(0, 1 - distRatio * 6);
      const structureScore =
        touchCount * 3.0 + spanNorm * 2.2 + recencyNorm * 1.4 + proximityBonus * 1.5;

      const candidate: CandidateTrendline = {
        direction,
        startIndex: p1.index,
        anchorIndex: p2.index,
        endIndex: lastIdx,
        startTime: p1.time,
        startPrice: roundPrice(p1.price),
        anchorPrice: roundPrice(p2.price),
        endTime: lastCandle.time,
        currentIntercept: roundPrice(interceptAtEnd),
        slopePerBar: slope,
        touchCount,
        bodyViolations,
        score: structureScore,
      };

      if (bodyViolations === 0) {
        if (!bestZeroViolation || candidate.score > bestZeroViolation.score) {
          bestZeroViolation = candidate;
        }
      } else {
        const penalizedScore = candidate.score - bodyViolations * 1.8;
        if (
          !bestFallback ||
          bodyViolations < bestFallback.bodyViolations ||
          (bodyViolations === bestFallback.bodyViolations && penalizedScore > bestFallback.score)
        ) {
          bestFallback = { ...candidate, score: penalizedScore };
        }
      }
    }
  }

  return bestZeroViolation ?? bestFallback;
}

/**
 * Computes a deterministic fractal convex-hull trendline on live candles.
 */
export function computeTrendline(
  candles: InfernoCandle[],
  options: { direction?: TrendlineRequestDirection; lookbackBars?: number } = {}
): AiTrendlineAnnotation | null {
  if (candles.length < 15) return null;

  const requestedDir: TrendlineRequestDirection =
    options.direction === 'DESCENDING' || options.direction === 'ASCENDING'
      ? options.direction
      : 'AUTO';
  const lookback = Math.max(30, Math.min(candles.length, Math.round(options.lookbackBars ?? 180)));
  const windowStart = Math.max(0, candles.length - lookback);
  const lastIdx = candles.length - 1;
  const atr = computeAtr14(candles);

  let { highs, lows } = detectFractalPivots(candles, windowStart, lastIdx, 5);
  // Graceful fallback to 3-bar fractals if lookback is tight and 5-bar yields <2 pivots
  if (highs.length < 2 || lows.length < 2) {
    const fallback = detectFractalPivots(candles, windowStart, lastIdx, 3);
    if (highs.length < 2) highs = fallback.highs;
    if (lows.length < 2) lows = fallback.lows;
  }

  let chosen: CandidateTrendline | null = null;
  if (requestedDir === 'DESCENDING') {
    chosen = fitDirectionalTrendline(candles, highs, 'DESCENDING', atr, windowStart);
  } else if (requestedDir === 'ASCENDING') {
    chosen = fitDirectionalTrendline(candles, lows, 'ASCENDING', atr, windowStart);
  } else {
    const desc = fitDirectionalTrendline(candles, highs, 'DESCENDING', atr, windowStart);
    const asc = fitDirectionalTrendline(candles, lows, 'ASCENDING', atr, windowStart);
    if (desc && asc) {
      // Prefer zero-violation line first, then higher structural score
      if (desc.bodyViolations === 0 && asc.bodyViolations > 0) {
        chosen = desc;
      } else if (asc.bodyViolations === 0 && desc.bodyViolations > 0) {
        chosen = asc;
      } else {
        chosen = desc.score >= asc.score ? desc : asc;
      }
    } else {
      chosen = desc ?? asc;
    }
  }

  if (!chosen) return null;

  const livePrice = candles[lastIdx].close;
  const dirShort = chosen.direction === 'DESCENDING' ? 'Desc' : 'Asc';
  return {
    id: `ai-tl-${chosen.direction.toLowerCase()}`,
    kind: 'TRENDLINE',
    label: `${dirShort} TL (${chosen.touchCount}x)`,
    direction: chosen.direction,
    startIndex: chosen.startIndex,
    anchorIndex: chosen.anchorIndex,
    endIndex: chosen.endIndex,
    startTime: chosen.startTime,
    startPrice: chosen.startPrice,
    anchorPrice: chosen.anchorPrice,
    endTime: chosen.endTime,
    endPrice: chosen.currentIntercept,
    currentIntercept: chosen.currentIntercept,
    slopePerBar: chosen.slopePerBar,
    touchCount: chosen.touchCount,
    distancePct: signedDistancePct(livePrice, chosen.currentIntercept),
  };
}

/**
 * Computes ATR-clustered Support & Resistance zones from confirmed 5-bar fractal pivots,
 * weighted by touchCount + bonus if within 0.35% of a Volume Profile HVN.
 */
export function computeSupportResistance(
  candles: InfernoCandle[],
  vpSnapshot: VolumeProfileSnapshot | null,
  options: { maxLevels?: number; lookbackBars?: number } = {}
): AiSupportResistanceAnnotation | null {
  if (candles.length < 20) return null;

  const maxLevels = Math.max(1, Math.min(8, Math.round(options.maxLevels ?? 4)));
  const lookback = Math.max(40, Math.min(candles.length, Math.round(options.lookbackBars ?? 240)));
  const windowStart = Math.max(0, candles.length - lookback);
  const lastIdx = candles.length - 1;
  const livePrice = candles[lastIdx].close;
  const atr = computeAtr14(candles);
  const clusterTol = Math.max(atr * 0.5, livePrice * 0.001);

  let { highs, lows } = detectFractalPivots(candles, windowStart, lastIdx, 5);
  if (highs.length + lows.length < 3) {
    const fallback = detectFractalPivots(candles, windowStart, lastIdx, 3);
    highs = fallback.highs;
    lows = fallback.lows;
  }

  const allPivots = [...highs, ...lows].sort((a, b) => a.price - b.price);
  if (allPivots.length === 0) return null;

  // Greedy single-pass clustering within 0.5 * ATR(14) tolerance bands
  interface Cluster {
    prices: number[];
    minP: number;
    maxP: number;
    centroid: number;
    latestIdx: number;
  }

  const clusters: Cluster[] = [];
  for (const pv of allPivots) {
    const lastCluster = clusters[clusters.length - 1];
    if (lastCluster && pv.price - lastCluster.centroid <= clusterTol) {
      lastCluster.prices.push(pv.price);
      lastCluster.minP = Math.min(lastCluster.minP, pv.price);
      lastCluster.maxP = Math.max(lastCluster.maxP, pv.price);
      lastCluster.centroid =
        lastCluster.prices.reduce((acc, v) => acc + v, 0) / lastCluster.prices.length;
      lastCluster.latestIdx = Math.max(lastCluster.latestIdx, pv.index);
    } else {
      clusters.push({
        prices: [pv.price],
        minP: pv.price,
        maxP: pv.price,
        centroid: pv.price,
        latestIdx: pv.index,
      });
    }
  }

  const hvnPool = [
    ...(vpSnapshot?.hvns ?? []),
    ...(vpSnapshot && vpSnapshot.poc > 0 ? [vpSnapshot.poc] : []),
  ];

  const scored: AiSrLevel[] = clusters.map((c) => {
    const center = roundPrice(c.centroid);
    const halfBand = Math.max((c.maxP - c.minP) / 2, atr * 0.18);
    const bandTop = roundPrice(Math.max(c.maxP, center + halfBand));
    const bandBottom = roundPrice(Math.min(c.minP, center - halfBand));
    const touches = c.prices.length;

    const hvnConfluent = hvnPool.some(
      (hvn) => hvn > 0 && Math.abs(center - hvn) / hvn <= 0.0035
    );
    const distPct = signedDistancePct(livePrice, center);
    const recencyBonus = ((c.latestIdx - windowStart) / Math.max(1, lastIdx - windowStart)) * 0.8;
    const proximityBonus = Math.max(0, 1.2 - Math.abs(distPct) * 0.12);
    const score = touches * 2.0 + (hvnConfluent ? 2.25 : 0) + recencyBonus + proximityBonus;

    return {
      price: center,
      bandTop,
      bandBottom,
      touches,
      role: center >= livePrice ? 'RESISTANCE' : 'SUPPORT',
      hvnConfluent,
      distancePct: distPct,
      score,
    };
  });

  // Sort by score descending and select top cleanly separated zones
  scored.sort((a, b) => b.score - a.score);
  const minSeparation = Math.max(atr * 0.75, livePrice * 0.0025);
  const selected: AiSrLevel[] = [];

  for (const lvl of scored) {
    if (selected.length >= maxLevels) break;
    const tooClose = selected.some((s) => Math.abs(s.price - lvl.price) < minSeparation);
    if (!tooClose) {
      selected.push(lvl);
    }
  }

  if (selected.length === 0) return null;
  selected.sort((a, b) => b.price - a.price);

  return {
    id: 'ai-sr-zones',
    kind: 'SR',
    label: `S/R (${selected.length})`,
    levels: selected,
  };
}

/**
 * Pins exact Volume Profile levels (POC, VAH, VAL, HVN, LVN) from the active snapshot.
 */
export function computeVpPin(
  vpSnapshot: VolumeProfileSnapshot | null,
  livePrice: number,
  options: { scope?: '1000B' | 'VIEW'; includeNodes?: VpNodeKind[] } = {}
): AiVolumeProfileAnnotation | null {
  if (!vpSnapshot || livePrice <= 0) return null;

  const scope: '1000B' | 'VIEW' = options.scope === 'VIEW' ? 'VIEW' : '1000B';
  const requestedNodes: VpNodeKind[] =
    Array.isArray(options.includeNodes) && options.includeNodes.length > 0
      ? options.includeNodes
      : ['POC', 'VAH', 'VAL'];

  const levels: AiVpLevel[] = [];

  if (requestedNodes.includes('VAH') && vpSnapshot.vah > 0) {
    levels.push({
      node: 'VAH',
      price: roundPrice(vpSnapshot.vah),
      distancePct: signedDistancePct(livePrice, vpSnapshot.vah),
    });
  }
  if (requestedNodes.includes('POC') && vpSnapshot.poc > 0) {
    levels.push({
      node: 'POC',
      price: roundPrice(vpSnapshot.poc),
      distancePct: signedDistancePct(livePrice, vpSnapshot.poc),
    });
  }
  if (requestedNodes.includes('VAL') && vpSnapshot.val > 0) {
    levels.push({
      node: 'VAL',
      price: roundPrice(vpSnapshot.val),
      distancePct: signedDistancePct(livePrice, vpSnapshot.val),
    });
  }
  if (requestedNodes.includes('HVN') && vpSnapshot.hvns.length > 0) {
    const nearestHvns = [...vpSnapshot.hvns]
      .filter((p) => p > 0 && Math.abs(p - vpSnapshot.poc) / Math.max(vpSnapshot.poc, 1) > 0.0015)
      .sort((a, b) => Math.abs(a - livePrice) - Math.abs(b - livePrice))
      .slice(0, 2);
    for (const hvn of nearestHvns) {
      levels.push({
        node: 'HVN',
        price: roundPrice(hvn),
        distancePct: signedDistancePct(livePrice, hvn),
      });
    }
  }
  if (requestedNodes.includes('LVN') && vpSnapshot.lvns.length > 0) {
    const nearestLvns = [...vpSnapshot.lvns]
      .filter((p) => p > 0)
      .sort((a, b) => Math.abs(a - livePrice) - Math.abs(b - livePrice))
      .slice(0, 2);
    for (const lvn of nearestLvns) {
      levels.push({
        node: 'LVN',
        price: roundPrice(lvn),
        distancePct: signedDistancePct(livePrice, lvn),
      });
    }
  }

  if (levels.length === 0) return null;

  return {
    id: 'ai-vp-pin',
    kind: 'VP',
    label: `POC/VA (${scope})`,
    scope,
    levels,
  };
}

/**
 * Pins nearest Order Blocks and Gate 4 FVG CE50 zone with exact live % distance.
 */
export function computeObPin(
  orderBlocks: OrderBlockZone[],
  fvgZone: FvgZoneInput | null,
  livePrice: number,
  options: { side?: ObSideFilter; unmitigatedOnly?: boolean; limit?: number } = {}
): AiOrderBlocksAnnotation | null {
  if (livePrice <= 0) return null;

  const side: ObSideFilter =
    options.side === 'BULL' || options.side === 'BEAR' ? options.side : 'BOTH';
  const unmitigatedOnly = options.unmitigatedOnly !== false;
  const limit = Math.max(1, Math.min(6, Math.round(options.limit ?? 3)));

  const filtered = orderBlocks.filter((ob) => {
    if (side !== 'BOTH' && ob.type !== side) return false;
    if (unmitigatedOnly && ob.mitigated) return false;
    return ob.top > ob.bottom && ob.bottom > 0;
  });

  const scoredZones: AiObPinnedZone[] = filtered
    .map((ob, idx) => {
      const inZone = livePrice >= ob.bottom && livePrice <= ob.top;
      const edgePrice = inZone
        ? livePrice
        : Math.abs(livePrice - ob.top) < Math.abs(livePrice - ob.bottom)
          ? ob.top
          : ob.bottom;
      return {
        id: ob.id ?? `ob-${ob.type}-${idx}`,
        side: ob.type,
        top: roundPrice(ob.top),
        bottom: roundPrice(ob.bottom),
        mitigated: ob.mitigated,
        distancePct: inZone ? 0 : signedDistancePct(livePrice, edgePrice),
        isFvg: false,
      };
    })
    .sort((a, b) => Math.abs(a.distancePct) - Math.abs(b.distancePct))
    .slice(0, limit);

  if (
    fvgZone &&
    fvgZone.top > fvgZone.bottom &&
    (side === 'BOTH' || fvgZone.direction === side)
  ) {
    scoredZones.unshift({
      id: 'g4-fvg-ce50',
      side: fvgZone.direction,
      top: roundPrice(fvgZone.top),
      bottom: roundPrice(fvgZone.bottom),
      mitigated: false,
      distancePct: signedDistancePct(livePrice, fvgZone.ce50),
      isFvg: true,
      ce50: roundPrice(fvgZone.ce50),
    });
  }

  if (scoredZones.length === 0) return null;

  return {
    id: 'ai-ob-pin',
    kind: 'OB',
    label: `OB/FVG (${scoredZones.length})`,
    zones: scoredZones,
  };
}

/**
 * Pure dispatcher that applies a Gemini tool call (or offline intent command) against
 * live local candle/VP/OB arrays and returns updated annotations + exact snapped JSON result.
 */
export function executeChartAnnotationTool(
  currentAnnotations: AiChartAnnotation[],
  toolCall: ChartToolCall,
  ctx: ChartToolExecutionContext
): ChartToolExecutionResult {
  const args = toolCall.args ?? {};

  switch (toolCall.name) {
    case 'mark_trendline': {
      const dirRaw = typeof args.direction === 'string' ? args.direction.toUpperCase() : 'AUTO';
      const direction: TrendlineRequestDirection =
        dirRaw === 'DESCENDING' || dirRaw === 'ASCENDING' ? dirRaw : 'AUTO';
      const lookbackBars =
        typeof args.lookbackBars === 'number' && Number.isFinite(args.lookbackBars)
          ? args.lookbackBars
          : 180;

      const tl = computeTrendline(ctx.candles, { direction, lookbackBars });
      if (!tl) {
        return {
          nextAnnotations: currentAnnotations,
          responsePayload: {
            ok: false,
            error: 'Insufficient confirmed fractal pivots in lookback window to fit a valid trendline.',
          },
          summaryText: 'No valid fractal trendline found in the active lookback window.',
        };
      }

      const next = [
        ...currentAnnotations.filter((a) => !(a.kind === 'TRENDLINE' && a.direction === tl.direction)),
        tl,
      ];
      return {
        nextAnnotations: next,
        responsePayload: {
          ok: true,
          annotation: {
            direction: tl.direction,
            startPrice: tl.startPrice,
            endPrice: tl.endPrice,
            currentIntercept: tl.currentIntercept,
            touchCount: tl.touchCount,
            distancePct: tl.distancePct,
            startTime: tl.startTime,
            endTime: tl.endTime,
          },
        },
        summaryText: `Marked ${tl.direction.toLowerCase()} trendline (${tl.touchCount} touches) from $${tl.startPrice.toLocaleString()} projecting to $${tl.currentIntercept.toLocaleString()} (${tl.distancePct >= 0 ? '+' : ''}${tl.distancePct}%).`,
      };
    }

    case 'mark_support_resistance': {
      const maxLevels =
        typeof args.maxLevels === 'number' && Number.isFinite(args.maxLevels)
          ? args.maxLevels
          : 4;
      const lookbackBars =
        typeof args.lookbackBars === 'number' && Number.isFinite(args.lookbackBars)
          ? args.lookbackBars
          : 240;

      const sr = computeSupportResistance(ctx.candles, ctx.vpFull ?? ctx.vpView, {
        maxLevels,
        lookbackBars,
      });
      if (!sr) {
        return {
          nextAnnotations: currentAnnotations,
          responsePayload: {
            ok: false,
            error: 'Insufficient fractal swing structure to cluster S/R levels.',
          },
          summaryText: 'Insufficient candle structure to cluster S/R zones.',
        };
      }

      const next = [...currentAnnotations.filter((a) => a.kind !== 'SR'), sr];
      const topSummary = sr.levels
        .map(
          (l) =>
            `${l.role === 'RESISTANCE' ? 'R' : 'S'} $${l.price.toLocaleString()} (${l.touches}x${l.hvnConfluent ? ', HVN' : ''})`
        )
        .join(', ');

      return {
        nextAnnotations: next,
        responsePayload: {
          ok: true,
          levelCount: sr.levels.length,
          levels: sr.levels.map((l) => ({
            role: l.role,
            price: l.price,
            bandBottom: l.bandBottom,
            bandTop: l.bandTop,
            touches: l.touches,
            hvnConfluent: l.hvnConfluent,
            distancePct: l.distancePct,
          })),
        },
        summaryText: `Marked ${sr.levels.length} ATR-clustered S/R bands: ${topSummary}.`,
      };
    }

    case 'mark_volume_profile': {
      const scopeRaw = typeof args.scope === 'string' ? args.scope.toUpperCase() : '1000B';
      const scope: '1000B' | 'VIEW' = scopeRaw === 'VIEW' ? 'VIEW' : '1000B';
      const validNodes = new Set<VpNodeKind>(['POC', 'VAH', 'VAL', 'HVN', 'LVN']);
      const includeNodes: VpNodeKind[] = Array.isArray(args.includeNodes)
        ? args.includeNodes
            .map((n) => String(n).toUpperCase() as VpNodeKind)
            .filter((n) => validNodes.has(n))
        : ['POC', 'VAH', 'VAL'];

      const targetVp = scope === 'VIEW' ? (ctx.vpView ?? ctx.vpFull) : (ctx.vpFull ?? ctx.vpView);
      const vpAnn = computeVpPin(targetVp, ctx.livePrice, {
        scope,
        includeNodes: includeNodes.length > 0 ? includeNodes : ['POC', 'VAH', 'VAL'],
      });

      if (!vpAnn) {
        return {
          nextAnnotations: currentAnnotations,
          responsePayload: { ok: false, error: 'Volume profile is not hydrated yet.' },
          summaryText: 'Volume profile is not hydrated yet.',
        };
      }

      const next = [...currentAnnotations.filter((a) => a.kind !== 'VP'), vpAnn];
      const lvlSummary = vpAnn.levels
        .map(
          (l) =>
            `${l.node} $${l.price.toLocaleString()} (${l.distancePct >= 0 ? '+' : ''}${l.distancePct}%)`
        )
        .join(', ');

      return {
        nextAnnotations: next,
        responsePayload: {
          ok: true,
          scope: vpAnn.scope,
          levels: vpAnn.levels,
        },
        summaryText: `Pinned ${vpAnn.scope} Volume Profile nodes: ${lvlSummary}.`,
      };
    }

    case 'mark_order_blocks': {
      const sideRaw = typeof args.side === 'string' ? args.side.toUpperCase() : 'BOTH';
      const side: ObSideFilter =
        sideRaw === 'BULL' || sideRaw === 'BEAR' ? sideRaw : 'BOTH';
      const unmitigatedOnly =
        typeof args.unmitigatedOnly === 'boolean' ? args.unmitigatedOnly : true;
      const limit =
        typeof args.limit === 'number' && Number.isFinite(args.limit) ? args.limit : 3;

      const obAnn = computeObPin(ctx.orderBlocks, ctx.fvgZone, ctx.livePrice, {
        side,
        unmitigatedOnly,
        limit,
      });

      if (!obAnn) {
        return {
          nextAnnotations: currentAnnotations,
          responsePayload: {
            ok: false,
            error: 'No matching order blocks or FVG zones found in the active window.',
          },
          summaryText: 'No matching unmitigated order blocks found in the active window.',
        };
      }

      const next = [...currentAnnotations.filter((a) => a.kind !== 'OB'), obAnn];
      const zoneSummary = obAnn.zones
        .map((z) =>
          z.isFvg
            ? `${z.side} FVG CE50 $${(z.ce50 ?? (z.top + z.bottom) / 2).toLocaleString()} (${z.distancePct >= 0 ? '+' : ''}${z.distancePct}%)`
            : `${z.side} OB $${z.bottom.toLocaleString()}–$${z.top.toLocaleString()} (${z.distancePct >= 0 ? '+' : ''}${z.distancePct}%)`
        )
        .join(', ');

      return {
        nextAnnotations: next,
        responsePayload: {
          ok: true,
          zones: obAnn.zones,
        },
        summaryText: `Pinned nearest institutional zones: ${zoneSummary}.`,
      };
    }

    case 'clear_annotations': {
      const targetRaw = typeof args.target === 'string' ? args.target.toUpperCase() : 'ALL';
      const target: ClearAnnotationTarget =
        targetRaw === 'TRENDLINE' ||
        targetRaw === 'SR' ||
        targetRaw === 'VP' ||
        targetRaw === 'OB'
          ? targetRaw
          : 'ALL';

      const next =
        target === 'ALL'
          ? []
          : currentAnnotations.filter((a) => a.kind !== target);
      const removedCount = currentAnnotations.length - next.length;

      return {
        nextAnnotations: next,
        responsePayload: {
          ok: true,
          target,
          removedCount,
          remainingCount: next.length,
        },
        summaryText:
          target === 'ALL'
            ? `Cleared all ${removedCount} AI chart drawing${removedCount === 1 ? '' : 's'}.`
            : `Cleared ${removedCount} ${target} AI chart annotation${removedCount === 1 ? '' : 's'}.`,
      };
    }

    default:
      return {
        nextAnnotations: currentAnnotations,
        responsePayload: { ok: false, error: `Unknown chart tool: ${toolCall.name}` },
        summaryText: `Ignored unknown chart tool ${toolCall.name}.`,
      };
  }
}

/**
 * Deterministic local intent parser for OFFLINE tutor mode so chart marking works
 * identically with zero API key or during rate limits.
 */
export function parseOfflineChartCommands(prompt: string): ChartToolCall[] {
  const lower = prompt.toLowerCase();
  const calls: ChartToolCall[] = [];

  if (
    lower.includes('clear drawing') ||
    lower.includes('clear annotation') ||
    lower.includes('clear chart') ||
    lower.includes('remove drawing') ||
    lower.trim() === 'clear'
  ) {
    let target: ClearAnnotationTarget = 'ALL';
    if (lower.includes('trendline') || lower.includes('trend line')) target = 'TRENDLINE';
    else if (lower.includes('s/r') || lower.includes('support') || lower.includes('resistance')) target = 'SR';
    else if (lower.includes('poc') || lower.includes('volume profile') || lower.includes('vp')) target = 'VP';
    else if (lower.includes('order block') || /\bob\b/.test(lower)) target = 'OB';
    return [{ name: 'clear_annotations', args: { target } }];
  }

  if (lower.includes('trendline') || lower.includes('trend line')) {
    const direction: TrendlineRequestDirection = lower.includes('desc')
      ? 'DESCENDING'
      : lower.includes('asc')
        ? 'ASCENDING'
        : 'AUTO';
    calls.push({ name: 'mark_trendline', args: { direction, lookbackBars: 180 } });
  }

  if (
    lower.includes('s/r') ||
    lower.includes('support') ||
    lower.includes('resistance')
  ) {
    calls.push({ name: 'mark_support_resistance', args: { maxLevels: 4, lookbackBars: 240 } });
  }

  if (
    lower.includes('poc') ||
    lower.includes('vah') ||
    lower.includes('val') ||
    lower.includes('hvn') ||
    lower.includes('lvn') ||
    lower.includes('volume profile')
  ) {
    const scope: '1000B' | 'VIEW' = lower.includes('view') ? 'VIEW' : '1000B';
    const includeNodes: VpNodeKind[] = [];
    if (lower.includes('poc') || lower.includes('volume profile')) includeNodes.push('POC');
    if (lower.includes('vah') || lower.includes('volume profile')) includeNodes.push('VAH');
    if (lower.includes('val') || lower.includes('volume profile')) includeNodes.push('VAL');
    if (lower.includes('hvn')) includeNodes.push('HVN');
    if (lower.includes('lvn')) includeNodes.push('LVN');
    calls.push({
      name: 'mark_volume_profile',
      args: {
        scope,
        includeNodes: includeNodes.length > 0 ? includeNodes : ['POC', 'VAH', 'VAL'],
      },
    });
  }

  if (
    lower.includes('order block') ||
    lower.includes('orderblock') ||
    /\bob\b/.test(lower) ||
    lower.includes('fvg')
  ) {
    const side: ObSideFilter = lower.includes('bull')
      ? 'BULL'
      : lower.includes('bear')
        ? 'BEAR'
        : 'BOTH';
    calls.push({
      name: 'mark_order_blocks',
      args: { side, unmitigatedOnly: true, limit: 3 },
    });
  }

  return calls;
}
