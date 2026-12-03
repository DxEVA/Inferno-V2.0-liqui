import type { PillarId, SemanticTone } from '../types/liquidity';

export interface Point2D {
  x: number;
  y: number;
}

export interface CubicBezierCurve {
  p0: Point2D;
  cp1: Point2D;
  cp2: Point2D;
  p3: Point2D;
}

export interface FlowPathSpec {
  id: string;
  sourceId: PillarId;
  targetId: PillarId;
  side: 'left-to-core' | 'core-to-right';
  pillarId: PillarId;
  curve: CubicBezierCurve;
  zScore: number;
  tone: SemanticTone;
}

export interface AnchorHitbox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface StageAnchorMetrics {
  x: number;
  y: number;
  barTop: number;
  barBottom: number;
  bottomAnchorY?: number;
  topAnchorY?: number;
  barWidth?: number;
  hitbox: AnchorHitbox;
}

export interface StageLayoutMetrics {
  width: number;
  height: number;
  isVertical: boolean;
  coreCenter: Point2D;
  coreRadius: number;
  outerCoreRadius: number;
  leftAnchorWidth: number;
  rightAnchorWidth: number;
  leftAnchorX: number;
  rightBarX: number;
  fundingHeaderY?: number;
  destinationsHeaderY?: number;
  anchors: Record<PillarId, StageAnchorMetrics>;
}

export interface TrailPoint {
  x: number;
  y: number;
}

export interface FlowParticle {
  pathIndex: number;
  t: number;
  speed: number;
  radius: number;
  laneOffset: number;
  trail: TrailPoint[];
  trailLength: number;
  headAlpha: number;
}

export interface WallImpulse {
  pillarId: PillarId;
  x?: number;
  y: number;
  createdAt: number;
  intensity: number;
  tone: SemanticTone;
  isWhale?: boolean;
}

export const PARTICLE_POOL_SIZE = 220;
export const TRAIL_POINT_COUNT = 6;
export const WHALE_TRAIL_POINT_COUNT = 10;
export const WALL_ABSORPTION_DURATION_MS = 250;
export const WHALE_SHOCKWAVE_DURATION_MS = 480;
export const RIGHT_POLE_PILLAR_IDS: ReadonlyArray<PillarId> = [
  'equities',
  'gold',
  'ind-metals',
  'crypto',
];
export const FUNDING_POLE_PILLAR_IDS: ReadonlyArray<PillarId> = [
  'usd-cash',
  'sovereign-bonds',
];

/**
 * Formats compact tabular prices for narrow mobile (< 640px) destination columns
 * so large figures never collide horizontally:
 * - >= 10,000 => $XX.XK (e.g. $59.1K)
 * - >= 1,000  => $X,XXX (0 decimals, e.g. $3,654)
 * - >= 100 with '$' prefix => $XXX.X (e.g. $598.4); index without '$' keeps 2 decimals (103.42)
 * - < 100 => $XX.XX (e.g. $28.30)
 */
export function formatCompactMobilePrice(
  rawPrice: number,
  fallbackDisplay: string
): string {
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) {
    return fallbackDisplay;
  }
  const hasDollar = fallbackDisplay.trim().startsWith('$');
  const prefix = hasDollar ? '$' : '';
  if (rawPrice >= 10_000) {
    return `${prefix}${(rawPrice / 1000).toFixed(1)}K`;
  }
  if (rawPrice >= 1_000) {
    return `${prefix}${Math.round(rawPrice).toLocaleString('en-US')}`;
  }
  if (rawPrice >= 100) {
    return hasDollar ? `${prefix}${rawPrice.toFixed(1)}` : rawPrice.toFixed(2);
  }
  return `${prefix}${rawPrice.toFixed(2)}`;
}

/**
 * Exact logarithmic order-sized particle radius formula:
 * radius = clamp(1.4 + 1.35 * Math.log10(Math.max(1000, notionalUSD) / 1000), 1.5, 9.0)
 * - Retail ($1K-$10K): 1.5px-2.75px crisp sparks
 * - Institutional ($10K-$100K): 2.8px-4.1px luminous comets
 */
export function computeLogParticleRadius(notionalUsd: number): number {
  const safeNotional = Number.isFinite(notionalUsd) ? Math.max(1000, notionalUsd) : 1000;
  const raw = 1.4 + 1.35 * Math.log10(safeNotional / 1000);
  return Number(Math.max(1.5, Math.min(9.0, raw)).toFixed(2));
}

/**
 * Order particle radius with oversized 6.5px-9.0px bright comet emphasis for prints
 * crossing the pillar's configured whale/block threshold.
 */
export function computeOrderParticleRadius(
  notionalUsd: number,
  whaleThresholdUsd?: number
): number {
  const baseRadius = computeLogParticleRadius(notionalUsd);
  if (
    whaleThresholdUsd !== undefined &&
    whaleThresholdUsd > 0 &&
    Number.isFinite(notionalUsd) &&
    notionalUsd >= whaleThresholdUsd
  ) {
    const mult = Math.max(1, notionalUsd / whaleThresholdUsd);
    const whaleRadius = 6.5 + 1.85 * Math.log10(mult);
    return Number(Math.max(6.5, Math.min(9.0, Math.max(baseRadius, whaleRadius))).toFixed(2));
  }
  return baseRadius;
}

/**
 * Deterministic layout metrics shared identically between the HTML5 Canvas
 * renderer and the interactive editorial anchor overlays so all 6 conduits
 * terminate pixel-precisely at each anchor edge with zero crossings.
 *
 * - width < 640px: Top (2 Funding) -> Center Core -> Bottom (4 Destinations) vertical cascade
 * - width >= 640px: Untouched Left -> Center -> Right horizontal topology
 */
export function computeStageLayout(width: number, height: number): StageLayoutMetrics {
  const isVertical = width > 0 && width < 640;

  if (isVertical) {
    const safeW = Math.max(320, width);
    const safeH = Math.max(420, height);

    const fundingHeaderY = 16;
    const fundingBarY = 92;
    const fundingBlockCenterY = 61; // spans ~36 to 86
    const fundingBarWidth = 36;
    const fundingHitboxW = Math.min(148, Math.round(safeW * 0.42));
    const fundingHitboxTop = 30;
    const fundingHitboxH = 66;

    const coreCenter: Point2D = {
      x: safeW * 0.5,
      y: safeH * 0.44,
    };
    const coreRadius = Number(Math.min(44, safeW * 0.115).toFixed(2));
    const outerCoreRadius = coreRadius + 7;

    const destinationsHeaderY = safeH - 94;
    const destBarY = safeH - 80;
    const destBlockCenterY = safeH - 44; // spans ~height-74 to height-14
    const destBarWidth = 32;
    const destHitboxW = Math.floor(safeW * 0.24);
    const destHitboxTop = destBarY - 4;
    const destHitboxH = 68;

    const usdX = safeW * 0.27;
    const bondsX = safeW * 0.73;

    const eqX = safeW * 0.13;
    const goldX = safeW * 0.38;
    const metalsX = safeW * 0.62;
    const cryptoX = safeW * 0.87;

    const makeTopAnchor = (cx: number): StageAnchorMetrics => ({
      x: cx,
      y: fundingBlockCenterY,
      barTop: fundingBarY - 1.25,
      barBottom: fundingBarY + 1.25,
      bottomAnchorY: fundingBarY,
      barWidth: fundingBarWidth,
      hitbox: {
        left: Math.round(cx - fundingHitboxW / 2),
        top: fundingHitboxTop,
        width: fundingHitboxW,
        height: fundingHitboxH,
      },
    });

    const makeBottomAnchor = (cx: number): StageAnchorMetrics => ({
      x: cx,
      y: destBlockCenterY,
      barTop: destBarY - 1.25,
      barBottom: destBarY + 1.25,
      topAnchorY: destBarY,
      barWidth: destBarWidth,
      hitbox: {
        left: Math.round(cx - destHitboxW / 2),
        top: destHitboxTop,
        width: destHitboxW,
        height: destHitboxH,
      },
    });

    return {
      width: safeW,
      height: safeH,
      isVertical: true,
      coreCenter,
      coreRadius,
      outerCoreRadius,
      leftAnchorWidth: fundingHitboxW,
      rightAnchorWidth: destHitboxW,
      leftAnchorX: Math.round(usdX - fundingHitboxW / 2),
      rightBarX: Math.round(eqX - destHitboxW / 2),
      fundingHeaderY,
      destinationsHeaderY,
      anchors: {
        'usd-cash': makeTopAnchor(usdX),
        'sovereign-bonds': makeTopAnchor(bondsX),
        'net-liquidity-core': {
          x: coreCenter.x,
          y: coreCenter.y,
          barTop: coreCenter.y - coreRadius,
          barBottom: coreCenter.y + coreRadius,
          hitbox: {
            left: Math.round(coreCenter.x - coreRadius),
            top: Math.round(coreCenter.y - coreRadius),
            width: Math.round(coreRadius * 2),
            height: Math.round(coreRadius * 2),
          },
        },
        equities: makeBottomAnchor(eqX),
        gold: makeBottomAnchor(goldX),
        'ind-metals': makeBottomAnchor(metalsX),
        crypto: makeBottomAnchor(cryptoX),
      },
    };
  }

  const safeW = Math.max(640, width);
  const safeH = Math.max(420, height);

  const sideMargin = Math.max(24, Math.min(48, safeW * 0.032));
  const leftAnchorWidth = Math.min(224, Math.max(178, safeW * 0.162));
  const rightAnchorWidth = Math.min(238, Math.max(188, safeW * 0.17));

  const coreCenter: Point2D = {
    x: safeW * 0.5,
    y: safeH * 0.5,
  };
  const coreRadius = Math.min(82, Math.max(64, safeH * 0.16));
  const outerCoreRadius = coreRadius + 14;

  const leftAnchorX = sideMargin;
  const leftDepartureX = leftAnchorX + leftAnchorWidth + 10;
  const rightBarX = safeW - sideMargin - rightAnchorWidth;

  const leftYs = [safeH * 0.33, safeH * 0.67];
  // 4 separated right-pole destination pillars with generous obsidian spacing
  const rightYs = [safeH * 0.165, safeH * 0.388, safeH * 0.612, safeH * 0.835];
  const leftBarHalfHeight = 36;
  const rightBarHalfHeight = 32;

  return {
    width: safeW,
    height: safeH,
    isVertical: false,
    coreCenter,
    coreRadius,
    outerCoreRadius,
    leftAnchorWidth,
    rightAnchorWidth,
    leftAnchorX,
    rightBarX,
    anchors: {
      'usd-cash': {
        x: leftDepartureX,
        y: leftYs[0],
        barTop: leftYs[0] - leftBarHalfHeight,
        barBottom: leftYs[0] + leftBarHalfHeight,
        hitbox: {
          left: leftAnchorX,
          top: leftYs[0] - leftBarHalfHeight,
          width: leftAnchorWidth,
          height: leftBarHalfHeight * 2,
        },
      },
      'sovereign-bonds': {
        x: leftDepartureX,
        y: leftYs[1],
        barTop: leftYs[1] - leftBarHalfHeight,
        barBottom: leftYs[1] + leftBarHalfHeight,
        hitbox: {
          left: leftAnchorX,
          top: leftYs[1] - leftBarHalfHeight,
          width: leftAnchorWidth,
          height: leftBarHalfHeight * 2,
        },
      },
      'net-liquidity-core': {
        x: coreCenter.x,
        y: coreCenter.y,
        barTop: coreCenter.y - coreRadius,
        barBottom: coreCenter.y + coreRadius,
        hitbox: {
          left: coreCenter.x - coreRadius,
          top: coreCenter.y - coreRadius,
          width: coreRadius * 2,
          height: coreRadius * 2,
        },
      },
      equities: {
        x: rightBarX,
        y: rightYs[0],
        barTop: rightYs[0] - rightBarHalfHeight,
        barBottom: rightYs[0] + rightBarHalfHeight,
        hitbox: {
          left: rightBarX + 16,
          top: rightYs[0] - rightBarHalfHeight,
          width: rightAnchorWidth - 16,
          height: rightBarHalfHeight * 2,
        },
      },
      gold: {
        x: rightBarX,
        y: rightYs[1],
        barTop: rightYs[1] - rightBarHalfHeight,
        barBottom: rightYs[1] + rightBarHalfHeight,
        hitbox: {
          left: rightBarX + 16,
          top: rightYs[1] - rightBarHalfHeight,
          width: rightAnchorWidth - 16,
          height: rightBarHalfHeight * 2,
        },
      },
      'ind-metals': {
        x: rightBarX,
        y: rightYs[2],
        barTop: rightYs[2] - rightBarHalfHeight,
        barBottom: rightYs[2] + rightBarHalfHeight,
        hitbox: {
          left: rightBarX + 16,
          top: rightYs[2] - rightBarHalfHeight,
          width: rightAnchorWidth - 16,
          height: rightBarHalfHeight * 2,
        },
      },
      crypto: {
        x: rightBarX,
        y: rightYs[3],
        barTop: rightYs[3] - rightBarHalfHeight,
        barBottom: rightYs[3] + rightBarHalfHeight,
        hitbox: {
          left: rightBarX + 16,
          top: rightYs[3] - rightBarHalfHeight,
          width: rightAnchorWidth - 16,
          height: rightBarHalfHeight * 2,
        },
      },
    },
  };
}

/**
 * Builds 6 non-crossing cubic Bezier curves:
 * - Desktop (>= 640px): horizontal-tangent Left -> Core -> Right curves
 * - Mobile (< 640px): vertical-tangent Top (Funding) -> Core -> Bottom (Destinations) S-ribbons
 */
export function buildFlowPaths(
  layout: StageLayoutMetrics,
  pillarZScores: Record<PillarId, number>
): FlowPathSpec[] {
  const { coreCenter, coreRadius, anchors, isVertical } = layout;

  const toneFor = (z: number): SemanticTone => (z >= 0 ? 'inflow' : 'outflow');

  const usdZ = pillarZScores['usd-cash'] ?? -0.84;
  const bondsZ = pillarZScores['sovereign-bonds'] ?? 0.62;
  const eqZ = pillarZScores.equities ?? 1.35;
  const goldZ = pillarZScores.gold ?? 0.88;
  const indMetalsZ = pillarZScores['ind-metals'] ?? 0.94;
  const cryptoZ = pillarZScores.crypto ?? 2.14;

  if (isVertical) {
    const makeVerticalCurve = (p0: Point2D, p3: Point2D): CubicBezierCurve => {
      const dy = p3.y - p0.y;
      return {
        p0,
        cp1: { x: p0.x, y: p0.y + dy * 0.55 },
        cp2: { x: p3.x, y: p3.y - dy * 0.55 },
        p3,
      };
    };

    const coreTopPoint = (fanOffset: number): Point2D => {
      const clampedDx = Math.max(-coreRadius + 6, Math.min(coreRadius - 6, fanOffset));
      return {
        x: coreCenter.x + clampedDx,
        y: coreCenter.y - Math.sqrt(Math.max(1, coreRadius * coreRadius - clampedDx * clampedDx)),
      };
    };

    const coreBottomPoint = (fanOffset: number): Point2D => {
      const clampedDx = Math.max(-coreRadius + 6, Math.min(coreRadius - 6, fanOffset));
      return {
        x: coreCenter.x + clampedDx,
        y: coreCenter.y + Math.sqrt(Math.max(1, coreRadius * coreRadius - clampedDx * clampedDx)),
      };
    };

    return [
      {
        id: 'usd-to-core',
        sourceId: 'usd-cash',
        targetId: 'net-liquidity-core',
        side: 'left-to-core',
        pillarId: 'usd-cash',
        curve: makeVerticalCurve(
          { x: anchors['usd-cash'].x, y: anchors['usd-cash'].bottomAnchorY ?? anchors['usd-cash'].barBottom },
          coreTopPoint(-16)
        ),
        zScore: usdZ,
        tone: toneFor(usdZ),
      },
      {
        id: 'bonds-to-core',
        sourceId: 'sovereign-bonds',
        targetId: 'net-liquidity-core',
        side: 'left-to-core',
        pillarId: 'sovereign-bonds',
        curve: makeVerticalCurve(
          {
            x: anchors['sovereign-bonds'].x,
            y: anchors['sovereign-bonds'].bottomAnchorY ?? anchors['sovereign-bonds'].barBottom,
          },
          coreTopPoint(16)
        ),
        zScore: bondsZ,
        tone: toneFor(bondsZ),
      },
      {
        id: 'core-to-equities',
        sourceId: 'net-liquidity-core',
        targetId: 'equities',
        side: 'core-to-right',
        pillarId: 'equities',
        curve: makeVerticalCurve(
          coreBottomPoint(-24),
          { x: anchors.equities.x, y: anchors.equities.topAnchorY ?? anchors.equities.barTop }
        ),
        zScore: eqZ,
        tone: toneFor(eqZ),
      },
      {
        id: 'core-to-gold',
        sourceId: 'net-liquidity-core',
        targetId: 'gold',
        side: 'core-to-right',
        pillarId: 'gold',
        curve: makeVerticalCurve(
          coreBottomPoint(-8),
          { x: anchors.gold.x, y: anchors.gold.topAnchorY ?? anchors.gold.barTop }
        ),
        zScore: goldZ,
        tone: toneFor(goldZ),
      },
      {
        id: 'core-to-ind-metals',
        sourceId: 'net-liquidity-core',
        targetId: 'ind-metals',
        side: 'core-to-right',
        pillarId: 'ind-metals',
        curve: makeVerticalCurve(
          coreBottomPoint(8),
          { x: anchors['ind-metals'].x, y: anchors['ind-metals'].topAnchorY ?? anchors['ind-metals'].barTop }
        ),
        zScore: indMetalsZ,
        tone: toneFor(indMetalsZ),
      },
      {
        id: 'core-to-crypto',
        sourceId: 'net-liquidity-core',
        targetId: 'crypto',
        side: 'core-to-right',
        pillarId: 'crypto',
        curve: makeVerticalCurve(
          coreBottomPoint(24),
          { x: anchors.crypto.x, y: anchors.crypto.topAnchorY ?? anchors.crypto.barTop }
        ),
        zScore: cryptoZ,
        tone: toneFor(cryptoZ),
      },
    ];
  }

  const makeCurve = (p0: Point2D, p3: Point2D): CubicBezierCurve => {
    const dx = p3.x - p0.x;
    return {
      p0,
      cp1: { x: p0.x + dx * 0.48, y: p0.y },
      cp2: { x: p3.x - dx * 0.48, y: p3.y },
      p3,
    };
  };

  const coreLeftPoint = (dy: number): Point2D => {
    const safeDy = Math.max(-coreRadius + 6, Math.min(coreRadius - 6, dy));
    return {
      x: coreCenter.x - Math.sqrt(Math.max(1, coreRadius * coreRadius - safeDy * safeDy)),
      y: coreCenter.y + safeDy,
    };
  };

  const coreRightPoint = (dy: number): Point2D => {
    const safeDy = Math.max(-coreRadius + 6, Math.min(coreRadius - 6, dy));
    return {
      x: coreCenter.x + Math.sqrt(Math.max(1, coreRadius * coreRadius - safeDy * safeDy)),
      y: coreCenter.y + safeDy,
    };
  };

  return [
    {
      id: 'usd-to-core',
      sourceId: 'usd-cash',
      targetId: 'net-liquidity-core',
      side: 'left-to-core',
      pillarId: 'usd-cash',
      curve: makeCurve(
        { x: anchors['usd-cash'].x, y: anchors['usd-cash'].y },
        coreLeftPoint(-18)
      ),
      zScore: usdZ,
      tone: toneFor(usdZ),
    },
    {
      id: 'bonds-to-core',
      sourceId: 'sovereign-bonds',
      targetId: 'net-liquidity-core',
      side: 'left-to-core',
      pillarId: 'sovereign-bonds',
      curve: makeCurve(
        { x: anchors['sovereign-bonds'].x, y: anchors['sovereign-bonds'].y },
        coreLeftPoint(18)
      ),
      zScore: bondsZ,
      tone: toneFor(bondsZ),
    },
    {
      id: 'core-to-equities',
      sourceId: 'net-liquidity-core',
      targetId: 'equities',
      side: 'core-to-right',
      pillarId: 'equities',
      curve: makeCurve(
        coreRightPoint(-36),
        { x: anchors.equities.x, y: anchors.equities.y }
      ),
      zScore: eqZ,
      tone: toneFor(eqZ),
    },
    {
      id: 'core-to-gold',
      sourceId: 'net-liquidity-core',
      targetId: 'gold',
      side: 'core-to-right',
      pillarId: 'gold',
      curve: makeCurve(
        coreRightPoint(-12),
        { x: anchors.gold.x, y: anchors.gold.y }
      ),
      zScore: goldZ,
      tone: toneFor(goldZ),
    },
    {
      id: 'core-to-ind-metals',
      sourceId: 'net-liquidity-core',
      targetId: 'ind-metals',
      side: 'core-to-right',
      pillarId: 'ind-metals',
      curve: makeCurve(
        coreRightPoint(12),
        { x: anchors['ind-metals'].x, y: anchors['ind-metals'].y }
      ),
      zScore: indMetalsZ,
      tone: toneFor(indMetalsZ),
    },
    {
      id: 'core-to-crypto',
      sourceId: 'net-liquidity-core',
      targetId: 'crypto',
      side: 'core-to-right',
      pillarId: 'crypto',
      curve: makeCurve(
        coreRightPoint(36),
        { x: anchors.crypto.x, y: anchors.crypto.y }
      ),
      zScore: cryptoZ,
      tone: toneFor(cryptoZ),
    },
  ];
}

export function evalCubicBezier(curve: CubicBezierCurve, t: number): Point2D {
  const clamped = Math.max(0, Math.min(1, t));
  const u = 1 - clamped;
  const tt = clamped * clamped;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * clamped;

  return {
    x:
      uuu * curve.p0.x +
      3 * uu * clamped * curve.cp1.x +
      3 * u * tt * curve.cp2.x +
      ttt * curve.p3.x,
    y:
      uuu * curve.p0.y +
      3 * uu * clamped * curve.cp1.y +
      3 * u * tt * curve.cp2.y +
      ttt * curve.p3.y,
  };
}

/**
 * Evaluates a particle's screen coordinate along the cubic Bezier path
 * with organic perpendicular lane spread `sin(t * Math.PI) * laneOffset`.
 * - Horizontal curves spread along Y.
 * - Vertical mobile curves spread along X (scaled to 0.45x so columns stay crisp).
 */
export function evalParticlePosition(
  curve: CubicBezierCurve,
  t: number,
  laneOffset: number,
  isVertical: boolean = false
): Point2D {
  const base = evalCubicBezier(curve, t);
  const spread = Math.sin(Math.max(0, Math.min(1, t)) * Math.PI) * laneOffset;
  if (isVertical) {
    return {
      x: base.x + spread * 0.45,
      y: base.y,
    };
  }
  return {
    x: base.x,
    y: base.y + spread,
  };
}

/**
 * Allocates the exact 220-particle pool across the 5 paths proportionally
 * to each pillar's |Z-score| magnitude (with a clean floor so every path flows).
 */
export function allocateParticleCounts(
  zScores: number[],
  totalParticles: number = PARTICLE_POOL_SIZE
): number[] {
  const weights = zScores.map((z) => 0.45 + Math.abs(z));
  const weightSum = weights.reduce((acc, w) => acc + w, 0);

  const rawCounts = weights.map((w) => (w / weightSum) * totalParticles);
  const counts = rawCounts.map((c) => Math.floor(c));
  let remainder = totalParticles - counts.reduce((acc, c) => acc + c, 0);

  const order = rawCounts
    .map((c, idx) => ({ idx, frac: c - Math.floor(c) }))
    .sort((a, b) => b.frac - a.frac);

  for (let i = 0; i < order.length && remainder > 0; i++) {
    counts[order[i].idx] += 1;
    remainder -= 1;
  }

  return counts;
}

/**
 * Computes base normalized speed (t-units per second) scaled by |Z-score| and surge mode.
 */
export function computePathSpeed(zScore: number, surgeEnabled: boolean): number {
  const base = 0.145 + Math.min(3.0, Math.abs(zScore)) * 0.088;
  return surgeEnabled ? base * 2.35 : base;
}

/**
 * Smooth 250ms cubic ease-out decay for right-pole wall absorption glow impulses.
 */
export function computeWallAbsorptionAlpha(
  elapsedMs: number,
  durationMs: number = WALL_ABSORPTION_DURATION_MS
): number {
  if (elapsedMs < 0) return 1;
  if (elapsedMs >= durationMs) return 0;
  const remaining = 1 - elapsedMs / durationMs;
  return remaining * remaining * (3 - 2 * remaining);
}

/**
 * Deterministic PRNG (Mulberry32) so particle distribution is visually organic
 * and reproducible without chaotic clumping.
 */
export function createSeededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Initializes the fixed pool of 220 FlowParticles distributed smoothly across all 5 curves.
 */
export function createParticlePool(
  paths: FlowPathSpec[],
  surgeEnabled: boolean,
  seed: number = 42071,
  isVertical: boolean = false
): FlowParticle[] {
  const rand = createSeededRandom(seed);
  const counts = allocateParticleCounts(
    paths.map((p) => p.zScore),
    PARTICLE_POOL_SIZE
  );

  const pool: FlowParticle[] = [];

  for (let pathIdx = 0; pathIdx < paths.length; pathIdx++) {
    const count = counts[pathIdx];
    const path = paths[pathIdx];
    const baseSpeed = computePathSpeed(path.zScore, surgeEnabled);

    for (let j = 0; j < count; j++) {
      // Stagger t evenly with gentle jitter so streams look continuously populated at frame 0
      const t = ((j + rand() * 0.85) / Math.max(1, count)) % 1;
      const laneOffset = (rand() * 2 - 1) * (path.side === 'left-to-core' ? 18 : 22);
      const radius = 1.5 + rand() * 2.5; // 1.5px to 4.0px
      const speedJitter = 0.78 + rand() * 0.44;
      const headAlpha = 0.65 + rand() * 0.35;

      // Pre-seed 6-point comet trail behind initial position
      const trail: TrailPoint[] = [];
      for (let k = 0; k < TRAIL_POINT_COUNT; k++) {
        const sampleT = Math.max(0, t - k * 0.012);
        trail.push(evalParticlePosition(path.curve, sampleT, laneOffset, isVertical));
      }

      pool.push({
        pathIndex: pathIdx,
        t,
        speed: baseSpeed * speedJitter,
        radius,
        laneOffset,
        trail,
        trailLength: TRAIL_POINT_COUNT,
        headAlpha,
      });
    }
  }

  return pool;
}

/**
 * Determines whether a given flow path is highlighted when an anchor is selected.
 */
export function isPathHighlighted(
  path: FlowPathSpec,
  selectedAnchor: PillarId | null
): boolean {
  if (!selectedAnchor) return true;
  if (selectedAnchor === 'net-liquidity-core') return true;
  if (path.sourceId === selectedAnchor || path.targetId === selectedAnchor) {
    return true;
  }
  return false;
}
