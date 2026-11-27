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

export interface StageLayoutMetrics {
  width: number;
  height: number;
  coreCenter: Point2D;
  coreRadius: number;
  outerCoreRadius: number;
  leftAnchorWidth: number;
  rightAnchorWidth: number;
  leftAnchorX: number;
  rightBarX: number;
  anchors: Record<
    PillarId,
    {
      x: number;
      y: number;
      barTop: number;
      barBottom: number;
    }
  >;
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
 */
export function computeStageLayout(width: number, height: number): StageLayoutMetrics {
  const isCompactMobile = width > 0 && width < 640;

  if (isCompactMobile) {
    const safeW = Math.max(320, width);
    const safeH = Math.max(320, height);
    const sideMargin = 10;
    const leftAnchorWidth = Math.min(114, Math.max(92, Math.round(safeW * 0.275)));
    const rightAnchorWidth = Math.min(122, Math.max(98, Math.round(safeW * 0.295)));

    const coreCenter: Point2D = {
      x: safeW * 0.5,
      y: safeH * 0.51,
    };
    const coreRadius = Math.min(44, Math.max(34, Math.round(safeH * 0.118)));
    const outerCoreRadius = coreRadius + 7;

    const leftAnchorX = sideMargin;
    const leftDepartureX = leftAnchorX + leftAnchorWidth + 4;
    const rightBarX = safeW - sideMargin - rightAnchorWidth;

    const leftYs = [safeH * 0.34, safeH * 0.68];
    const rightYs = [safeH * 0.2, safeH * 0.41, safeH * 0.62, safeH * 0.83];
    const leftBarHalfHeight = 24;
    const rightBarHalfHeight = 20;

    return {
      width: safeW,
      height: safeH,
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
        },
        'sovereign-bonds': {
          x: leftDepartureX,
          y: leftYs[1],
          barTop: leftYs[1] - leftBarHalfHeight,
          barBottom: leftYs[1] + leftBarHalfHeight,
        },
        'net-liquidity-core': {
          x: coreCenter.x,
          y: coreCenter.y,
          barTop: coreCenter.y - coreRadius,
          barBottom: coreCenter.y + coreRadius,
        },
        equities: {
          x: rightBarX,
          y: rightYs[0],
          barTop: rightYs[0] - rightBarHalfHeight,
          barBottom: rightYs[0] + rightBarHalfHeight,
        },
        gold: {
          x: rightBarX,
          y: rightYs[1],
          barTop: rightYs[1] - rightBarHalfHeight,
          barBottom: rightYs[1] + rightBarHalfHeight,
        },
        'ind-metals': {
          x: rightBarX,
          y: rightYs[2],
          barTop: rightYs[2] - rightBarHalfHeight,
          barBottom: rightYs[2] + rightBarHalfHeight,
        },
        crypto: {
          x: rightBarX,
          y: rightYs[3],
          barTop: rightYs[3] - rightBarHalfHeight,
          barBottom: rightYs[3] + rightBarHalfHeight,
        },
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
      },
      'sovereign-bonds': {
        x: leftDepartureX,
        y: leftYs[1],
        barTop: leftYs[1] - leftBarHalfHeight,
        barBottom: leftYs[1] + leftBarHalfHeight,
      },
      'net-liquidity-core': {
        x: coreCenter.x,
        y: coreCenter.y,
        barTop: coreCenter.y - coreRadius,
        barBottom: coreCenter.y + coreRadius,
      },
      equities: {
        x: rightBarX,
        y: rightYs[0],
        barTop: rightYs[0] - rightBarHalfHeight,
        barBottom: rightYs[0] + rightBarHalfHeight,
      },
      gold: {
        x: rightBarX,
        y: rightYs[1],
        barTop: rightYs[1] - rightBarHalfHeight,
        barBottom: rightYs[1] + rightBarHalfHeight,
      },
      'ind-metals': {
        x: rightBarX,
        y: rightYs[2],
        barTop: rightYs[2] - rightBarHalfHeight,
        barBottom: rightYs[2] + rightBarHalfHeight,
      },
      crypto: {
        x: rightBarX,
        y: rightYs[3],
        barTop: rightYs[3] - rightBarHalfHeight,
        barBottom: rightYs[3] + rightBarHalfHeight,
      },
    },
  };
}

/**
 * Builds 6 non-crossing horizontal-tangent cubic Bezier curves:
 * 2 Left Pole -> Center Core, 4 Center Core -> Right Pole
 * (Equities, Gold 24/7, Ind. Metals, Crypto 24/7).
 */
export function buildFlowPaths(
  layout: StageLayoutMetrics,
  pillarZScores: Record<PillarId, number>
): FlowPathSpec[] {
  const { coreCenter, coreRadius, anchors } = layout;

  const makeCurve = (p0: Point2D, p3: Point2D): CubicBezierCurve => {
    const dx = p3.x - p0.x;
    return {
      p0,
      cp1: { x: p0.x + dx * 0.48, y: p0.y },
      cp2: { x: p3.x - dx * 0.48, y: p3.y },
      p3,
    };
  };

  const toneFor = (z: number): SemanticTone => (z >= 0 ? 'inflow' : 'outflow');

  const usdZ = pillarZScores['usd-cash'] ?? -0.84;
  const bondsZ = pillarZScores['sovereign-bonds'] ?? 0.62;
  const eqZ = pillarZScores.equities ?? 1.35;
  const goldZ = pillarZScores.gold ?? 0.88;
  const indMetalsZ = pillarZScores['ind-metals'] ?? 0.94;
  const cryptoZ = pillarZScores.crypto ?? 2.14;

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
 * with organic lane spread `sin(t * Math.PI) * laneOffset`.
 */
export function evalParticlePosition(
  curve: CubicBezierCurve,
  t: number,
  laneOffset: number
): Point2D {
  const base = evalCubicBezier(curve, t);
  const spread = Math.sin(Math.max(0, Math.min(1, t)) * Math.PI) * laneOffset;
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
  seed: number = 42071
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
        trail.push(evalParticlePosition(path.curve, sampleT, laneOffset));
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
