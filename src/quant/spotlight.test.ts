import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveSpotlightVisualState,
  toolNameToSpotlightLayer,
} from './spotlight';

test('toolNameToSpotlightLayer maps Tutor chart & audit tools to exact canvas spotlight layers', () => {
  assert.equal(toolNameToSpotlightLayer('mark_trendline'), 'AI_TRENDLINE');
  assert.equal(toolNameToSpotlightLayer('mark_support_resistance'), 'AI_SR');
  assert.equal(toolNameToSpotlightLayer('mark_volume_profile'), 'VOLUME_PROFILE');
  assert.equal(toolNameToSpotlightLayer('mark_order_blocks'), 'OB_FVG');
  assert.equal(toolNameToSpotlightLayer('run_crane_strike_audit'), 'RISK_EM');
  assert.equal(toolNameToSpotlightLayer('clear_annotations'), 'NONE');
  assert.equal(toolNameToSpotlightLayer('unknown_tool'), 'NONE');
});

test('resolveSpotlightVisualState keeps all layers full opacity and normal weight when NONE or blend=0', () => {
  const s1 = resolveSpotlightVisualState('NONE', 'OB_FVG', 1);
  assert.equal(s1.alpha, 1);
  assert.equal(s1.lineWidthScale, 1);
  assert.equal(s1.glowBlur, 0);
  assert.equal(s1.isHighlighted, false);

  const s2 = resolveSpotlightVisualState('RISK_EM', 'OB_FVG', 0);
  assert.equal(s2.alpha, 1);
  assert.equal(s2.lineWidthScale, 1);
  assert.equal(s2.glowBlur, 0);
  assert.equal(s2.isHighlighted, false);
});

test('resolveSpotlightVisualState smoothly dims non-targeted layers to 0.28 and boosts spotlighted layer', () => {
  const targeted = resolveSpotlightVisualState('RISK_EM', 'RISK_EM', 1);
  assert.equal(targeted.alpha, 1);
  assert.equal(targeted.lineWidthScale, 1.5);
  assert.equal(targeted.glowBlur, 8);
  assert.equal(targeted.isHighlighted, true);

  const dimmed = resolveSpotlightVisualState('RISK_EM', 'VOLUME_PROFILE', 1);
  assert.ok(Math.abs(dimmed.alpha - 0.28) < 1e-6);
  assert.equal(dimmed.lineWidthScale, 1);
  assert.equal(dimmed.glowBlur, 0);
  assert.equal(dimmed.isHighlighted, false);

  // Midpoint blend (75ms into 150ms transition)
  const mid = resolveSpotlightVisualState('RISK_EM', 'VOLUME_PROFILE', 0.5);
  assert.ok(Math.abs(mid.alpha - 0.64) < 1e-6);
});

test('Gate 2 OB_FVG spotlight co-highlights Gann Square of 9 structural confluence', () => {
  const ob = resolveSpotlightVisualState('OB_FVG', 'OB_FVG', 1);
  const gann = resolveSpotlightVisualState('OB_FVG', 'GANN', 1);
  const vp = resolveSpotlightVisualState('OB_FVG', 'VOLUME_PROFILE', 1);

  assert.equal(ob.isHighlighted, true);
  assert.equal(gann.isHighlighted, true);
  assert.equal(gann.lineWidthScale, 1.5);
  assert.equal(vp.isHighlighted, false);
  assert.ok(Math.abs(vp.alpha - 0.28) < 1e-6);
});
