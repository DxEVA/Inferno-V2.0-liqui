import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateParticleCounts,
  buildFlowPaths,
  computeLogParticleRadius,
  computeOrderParticleRadius,
  computePathSpeed,
  computeStageLayout,
  computeWallAbsorptionAlpha,
  createParticlePool,
  evalCubicBezier,
  evalParticlePosition,
  formatCompactMobilePrice,
  FUNDING_POLE_PILLAR_IDS,
  isPathHighlighted,
  PARTICLE_POOL_SIZE,
  RIGHT_POLE_PILLAR_IDS,
  TRAIL_POINT_COUNT,
  WALL_ABSORPTION_DURATION_MS,
  WHALE_SHOCKWAVE_DURATION_MS,
  WHALE_TRAIL_POINT_COUNT,
} from './flowGeometry';

const BASELINE_Z = {
  'usd-cash': -0.84,
  'sovereign-bonds': 0.62,
  'net-liquidity-core': 1.18,
  equities: 1.35,
  gold: 0.88,
  'ind-metals': 0.94,
  crypto: 2.14,
} as const;

test('cubic Bezier curves start and end at exact endpoints across 4 right-pole pillars with zero crossings', () => {
  const layout = computeStageLayout(1440, 510);
  const paths = buildFlowPaths(layout, { ...BASELINE_Z });

  assert.equal(paths.length, 6);
  assert.deepEqual([...RIGHT_POLE_PILLAR_IDS], ['equities', 'gold', 'ind-metals', 'crypto']);

  for (const path of paths) {
    const start = evalCubicBezier(path.curve, 0);
    const end = evalCubicBezier(path.curve, 1);
    assert.ok(Math.abs(start.x - path.curve.p0.x) < 1e-6);
    assert.ok(Math.abs(start.y - path.curve.p0.y) < 1e-6);
    assert.ok(Math.abs(end.x - path.curve.p3.x) < 1e-6);
    assert.ok(Math.abs(end.y - path.curve.p3.y) < 1e-6);
  }

  // Verify Left->Core vertical ordering never crosses across t in [0, 1]
  const usdPath = paths[0];
  const bondsPath = paths[1];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    const pTop = evalCubicBezier(usdPath.curve, t);
    const pBot = evalCubicBezier(bondsPath.curve, t);
    assert.ok(pTop.y < pBot.y, `Left paths crossed at t=${t}`);
  }

  // Verify Core->Right 4-pillar vertical ordering never crosses across t in [0, 1]
  const eqPath = paths[2];
  const goldPath = paths[3];
  const indMetalsPath = paths[4];
  const cryptoPath = paths[5];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    const yEq = evalCubicBezier(eqPath.curve, t).y;
    const yGold = evalCubicBezier(goldPath.curve, t).y;
    const yInd = evalCubicBezier(indMetalsPath.curve, t).y;
    const yCry = evalCubicBezier(cryptoPath.curve, t).y;
    assert.ok(yEq < yGold && yGold < yInd && yInd < yCry, `Right paths crossed at t=${t}`);
  }
});

test('logarithmic order-sized particle scaling separates retail, institutional, and whale comets', () => {
  // Retail ($1K-$10K) => 1.5px - 2.75px
  const r1k = computeLogParticleRadius(1_000);
  const r5k = computeLogParticleRadius(5_000);
  const r10k = computeLogParticleRadius(10_000);
  assert.ok(r1k >= 1.5 && r1k <= 1.6, `Expected $1K radius ~1.5px, got ${r1k}`);
  assert.ok(r5k > r1k && r5k < r10k);
  assert.ok(r10k >= 2.7 && r10k <= 2.8, `Expected $10K radius ~2.75px, got ${r10k}`);

  // Institutional ($10K-$100K) => 2.75px - 4.1px
  const r50k = computeLogParticleRadius(50_000);
  const r100k = computeLogParticleRadius(100_000);
  assert.ok(r50k > 3.4 && r50k < 4.0, `Expected $50K radius ~3.7px, got ${r50k}`);
  assert.ok(r100k >= 4.0 && r100k <= 4.2, `Expected $100K radius ~4.1px, got ${r100k}`);

  // Whale/Block print crossing pillar threshold => 6.5px - 9.0px oversized comet
  const whaleCrypto = computeOrderParticleRadius(100_000, 100_000);
  const megaWhale = computeOrderParticleRadius(2_500_000, 100_000);
  assert.ok(whaleCrypto >= 6.5 && whaleCrypto <= 9.0, `Expected whale >= 6.5px, got ${whaleCrypto}`);
  assert.ok(megaWhale > whaleCrypto && megaWhale <= 9.0, `Expected mega whale <= 9.0px, got ${megaWhale}`);

  // Non-whale print stays on base log curve
  const subWhale = computeOrderParticleRadius(20_000, 100_000);
  assert.equal(subWhale, computeLogParticleRadius(20_000));
  assert.equal(WHALE_TRAIL_POINT_COUNT, 10);
  assert.ok(WHALE_SHOCKWAVE_DURATION_MS > WALL_ABSORPTION_DURATION_MS);
});

test('organic lane spread converges cleanly to 0 at endpoints and peaks at midpoint', () => {
  const layout = computeStageLayout(1440, 510);
  const paths = buildFlowPaths(layout, { ...BASELINE_Z });
  const curve = paths[5].curve;

  const p0 = evalParticlePosition(curve, 0, 20);
  const pMidBase = evalCubicBezier(curve, 0.5);
  const pMidSpread = evalParticlePosition(curve, 0.5, 20);
  const p1 = evalParticlePosition(curve, 1, 20);

  assert.ok(Math.abs(p0.y - curve.p0.y) < 1e-6);
  assert.ok(Math.abs(p1.y - curve.p3.y) < 1e-6);
  assert.ok(Math.abs(pMidSpread.y - (pMidBase.y + 20)) < 1e-6);
});

test('particle pool allocates exactly 220 particles across 6 paths scaled by |Z-score|', () => {
  const layout = computeStageLayout(1440, 510);
  const paths = buildFlowPaths(layout, { ...BASELINE_Z });

  const counts = allocateParticleCounts(paths.map((p) => p.zScore));
  const total = counts.reduce((sum, c) => sum + c, 0);
  assert.equal(total, PARTICLE_POOL_SIZE);

  // Crypto (+2.14) must receive more particles than Sovereign Bonds (+0.62)
  assert.ok(counts[5] > counts[1]);

  const pool = createParticlePool(paths, false);
  assert.equal(pool.length, PARTICLE_POOL_SIZE);
  for (const p of pool) {
    assert.ok(p.radius >= 1.5 && p.radius <= 4.0);
    assert.equal(p.trail.length, TRAIL_POINT_COUNT);
  }
});

test('surge mode boosts velocity and wall absorption decays smoothly over 250ms', () => {
  const normalSpeed = computePathSpeed(2.14, false);
  const surgeSpeed = computePathSpeed(2.14, true);
  assert.ok(surgeSpeed > normalSpeed * 2);

  assert.equal(computeWallAbsorptionAlpha(0), 1);
  const half = computeWallAbsorptionAlpha(WALL_ABSORPTION_DURATION_MS / 2);
  assert.ok(half > 0.45 && half < 0.55);
  assert.equal(computeWallAbsorptionAlpha(WALL_ABSORPTION_DURATION_MS), 0);
  assert.equal(computeWallAbsorptionAlpha(500), 0);
});

test('path highlighting isolates connected paths for selected anchor', () => {
  const layout = computeStageLayout(1440, 510);
  const paths = buildFlowPaths(layout, { ...BASELINE_Z });

  // Selecting crypto highlights only core-to-crypto
  assert.equal(isPathHighlighted(paths[5], 'crypto'), true);
  assert.equal(isPathHighlighted(paths[3], 'crypto'), false);

  // Selecting gold highlights only core-to-gold
  assert.equal(isPathHighlighted(paths[3], 'gold'), true);
  assert.equal(isPathHighlighted(paths[4], 'gold'), false);

  // Selecting core highlights all paths
  assert.ok(paths.every((p) => isPathHighlighted(p, 'net-liquidity-core')));
});

test('vertical mobile cascade (< 640px) builds non-crossing vertical S-curves with exact control points', () => {
  const layout = computeStageLayout(390, 470);
  assert.equal(layout.isVertical, true);
  assert.deepEqual([...FUNDING_POLE_PILLAR_IDS], ['usd-cash', 'sovereign-bonds']);

  const paths = buildFlowPaths(layout, { ...BASELINE_Z });
  assert.equal(paths.length, 6);

  for (const path of paths) {
    const { p0, cp1, cp2, p3 } = path.curve;
    const dy = p3.y - p0.y;
    assert.ok(dy > 0, `Vertical curve ${path.id} must flow downward (dy=${dy})`);
    assert.equal(cp1.x, p0.x, `cp1.x must align vertically with p0.x on ${path.id}`);
    assert.equal(cp2.x, p3.x, `cp2.x must align vertically with p3.x on ${path.id}`);
    assert.ok(Math.abs(cp1.y - (p0.y + dy * 0.55)) < 1e-6);
    assert.ok(Math.abs(cp2.y - (p3.y - dy * 0.55)) < 1e-6);
  }

  // Funding -> Core curves never cross horizontally across t in [0, 1]
  const usdPath = paths[0];
  const bondsPath = paths[1];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    assert.ok(
      evalCubicBezier(usdPath.curve, t).x < evalCubicBezier(bondsPath.curve, t).x,
      `Funding vertical curves crossed at t=${t}`
    );
  }

  // Core -> Destinations 4 curves never cross horizontally across t in [0, 1]
  const eqPath = paths[2];
  const goldPath = paths[3];
  const metalsPath = paths[4];
  const cryptoPath = paths[5];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    const xEq = evalCubicBezier(eqPath.curve, t).x;
    const xGold = evalCubicBezier(goldPath.curve, t).x;
    const xMet = evalCubicBezier(metalsPath.curve, t).x;
    const xCry = evalCubicBezier(cryptoPath.curve, t).x;
    assert.ok(
      xEq < xGold && xGold < xMet && xMet < xCry,
      `Destination vertical curves crossed at t=${t}`
    );
  }

  // Vertical particle lane spread offsets strictly along X and converges to 0 at endpoints
  const midBase = evalCubicBezier(cryptoPath.curve, 0.5);
  const midSpread = evalParticlePosition(cryptoPath.curve, 0.5, 20, true);
  assert.ok(Math.abs(midSpread.y - midBase.y) < 1e-6);
  assert.ok(Math.abs(midSpread.x - (midBase.x + 9)) < 1e-6);
  const startSpread = evalParticlePosition(cryptoPath.curve, 0, 20, true);
  const endSpread = evalParticlePosition(cryptoPath.curve, 1, 20, true);
  assert.ok(Math.abs(startSpread.x - cryptoPath.curve.p0.x) < 1e-6);
  assert.ok(Math.abs(endSpread.x - cryptoPath.curve.p3.x) < 1e-6);
});

test('vertical mobile hitboxes are touch-friendly (>= 44px) and mutually non-overlapping', () => {
  for (const width of [360, 375, 390, 430]) {
    const layout = computeStageLayout(width, 470);
    const entries = Object.entries(layout.anchors);
    for (const [id, anchor] of entries) {
      const box = anchor.hitbox;
      assert.ok(box.height >= 44, `${id} hitbox too short at width ${width}: ${box.height}`);
      assert.ok(box.width >= 60, `${id} hitbox too narrow at width ${width}: ${box.width}`);
      assert.ok(box.left >= 0 && box.left + box.width <= width, `${id} hitbox clips horizontally at width ${width}`);
      assert.ok(box.top >= 0 && box.top + box.height <= 470, `${id} hitbox clips vertically at width ${width}`);
    }

    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const [idA, a] = entries[i];
        const [idB, b] = entries[j];
        const overlapsX = a.hitbox.left < b.hitbox.left + b.hitbox.width && a.hitbox.left + a.hitbox.width > b.hitbox.left;
        const overlapsY = a.hitbox.top < b.hitbox.top + b.hitbox.height && a.hitbox.top + a.hitbox.height > b.hitbox.top;
        assert.ok(!(overlapsX && overlapsY), `Hitboxes overlapped at width ${width}: ${idA} vs ${idB}`);
      }
    }
  }
});

test('formatCompactMobilePrice formats mobile pillar prices without truncation', () => {
  assert.equal(formatCompactMobilePrice(59120, '$59,120'), '$59.1K');
  assert.equal(formatCompactMobilePrice(94860, '$94,860'), '$94.9K');
  assert.equal(formatCompactMobilePrice(3654.4, '$3,654.40'), '$3,654');
  assert.equal(formatCompactMobilePrice(598.42, '$598.42'), '$598.4');
  assert.equal(formatCompactMobilePrice(103.42, '103.42'), '103.42');
  assert.equal(formatCompactMobilePrice(28.3, '$28.30'), '$28.30');
  assert.equal(formatCompactMobilePrice(94.15, '$94.15'), '$94.15');
  assert.equal(formatCompactMobilePrice(0, 'Awaiting'), 'Awaiting');
});

