import test from 'node:test';
import assert from 'node:assert/strict';
import { getBaselineSnapshot } from '../data/baselineData';
import {
  applySurgeTransform,
  computeBalanceBar,
  formatZScore,
  getToneFromZScore,
} from './liquidityModel';

test('center-zero balance bar extends right for positive Z and left for negative Z', () => {
  const pos = computeBalanceBar(1.5, 3.0);
  assert.equal(pos.direction, 'right');
  assert.equal(pos.leftPct, 50);
  assert.equal(pos.widthPct, 25);
  assert.equal(pos.tone, 'inflow');

  const neg = computeBalanceBar(-1.5, 3.0);
  assert.equal(neg.direction, 'left');
  assert.equal(neg.leftPct, 25);
  assert.equal(neg.widthPct, 25);
  assert.equal(neg.tone, 'outflow');

  const clamped = computeBalanceBar(5.0, 3.0);
  assert.equal(clamped.widthPct, 50);

  const zero = computeBalanceBar(0, 3.0);
  assert.equal(zero.direction, 'none');
  assert.equal(zero.widthPct, 0);
});

test('formatZScore and getToneFromZScore match semantic color conventions', () => {
  assert.equal(formatZScore(2.14), '+2.14σ');
  assert.equal(formatZScore(-0.84), '-0.84σ');
  assert.equal(getToneFromZScore(2.14), 'inflow');
  assert.equal(getToneFromZScore(-0.84), 'outflow');
  assert.equal(getToneFromZScore(0), 'neutral');
});

test('baseline 1D snapshot contains all required initial baseline figures', () => {
  const snap = getBaselineSnapshot('1D');
  assert.equal(snap.regimeLabel, 'Stage 2 · Early Liquidity Expansion');
  assert.equal(snap.coreLiquidityDisplay, '$6.18T');

  const crypto = snap.pillars.find((p) => p.id === 'crypto');
  const usd = snap.pillars.find((p) => p.id === 'usd-cash');
  const eq = snap.pillars.find((p) => p.id === 'equities');

  assert.equal(crypto?.priceDisplay, '$94,280');
  assert.equal(crypto?.zScore, 2.14);
  assert.equal(usd?.priceDisplay, '103.42');
  assert.equal(usd?.zScore, -0.84);
  assert.equal(eq?.priceDisplay, '$598.40');
  assert.equal(eq?.zScore, 1.35);
});

test('applySurgeTransform intensifies Z-scores and updates regime label deterministically', () => {
  const base = getBaselineSnapshot('1D');
  const surged = applySurgeTransform(base, true);

  assert.notEqual(surged.regimeLabel, base.regimeLabel);
  const baseCrypto = base.pillars.find((p) => p.id === 'crypto')!;
  const surgeCrypto = surged.pillars.find((p) => p.id === 'crypto')!;
  assert.ok(Math.abs(surgeCrypto.zScore) > Math.abs(baseCrypto.zScore));

  const baseUsd = base.pillars.find((p) => p.id === 'usd-cash')!;
  const surgeUsd = surged.pillars.find((p) => p.id === 'usd-cash')!;
  assert.ok(surgeUsd.zScore < baseUsd.zScore);
});
