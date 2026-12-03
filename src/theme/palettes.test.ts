import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DARK_CANVAS_PALETTE,
  LIGHT_CANVAS_PALETTE,
  THEME_STORAGE_KEY,
  getCanvasTheme,
  resolveStoredTheme,
} from './palettes';
import {
  getTreemapTextColor,
  interpolateTreemapColor,
} from '../utils/cryptoFlowLayout';
import {
  buildTradingViewCalendarConfig,
  buildTradingViewChartConfig,
} from '../utils/cvdChartModel';
import { computeStageLayout } from '../utils/flowGeometry';

describe('Dual Editorial Theme Engine & Responsive Layout Geometry', () => {
  it('enforces exact institutional Dark and Light palette tokens', () => {
    assert.equal(THEME_STORAGE_KEY, 'inferno_theme');

    const dark = getCanvasTheme('dark');
    assert.equal(dark.bgApp, '#090A0D');
    assert.equal(dark.bgSurface, '#111318');
    assert.equal(dark.borderHairline, '#1D2028');
    assert.equal(dark.textPrimary, '#F4F5F7');
    assert.equal(dark.textMuted, '#717684');
    assert.equal(dark.inflow, '#10B981');
    assert.equal(dark.outflow, '#F43F5E');
    assert.equal(dark.macro, '#D4A853');
    assert.equal(dark.chartGrid, '#151820');
    assert.equal(dark.mapNightDot, '#232834');
    assert.equal(dark.mapSunlitDot, '#1E6B8C');
    assert.strictEqual(dark, DARK_CANVAS_PALETTE);

    const light = getCanvasTheme('light');
    assert.equal(light.bgApp, '#F8F9FB');
    assert.equal(light.bgSurface, '#FFFFFF');
    assert.equal(light.bgSubtle, '#F1F3F6');
    assert.equal(light.borderHairline, '#E2E6ED');
    assert.equal(light.textPrimary, '#0F172A');
    assert.equal(light.textMuted, '#64748B');
    assert.equal(light.inflow, '#059669');
    assert.equal(light.outflow, '#E11D48');
    assert.equal(light.macro, '#B45309');
    assert.equal(light.chartGrid, '#E5E7EB');
    assert.equal(light.mapNightDot, '#CBD5E1');
    assert.equal(light.mapSunlitDot, '#0284C7');
    assert.strictEqual(light, LIGHT_CANVAS_PALETTE);
  });

  it('resolves stored theme safely with dark fallback', () => {
    assert.equal(resolveStoredTheme('light'), 'light');
    assert.equal(resolveStoredTheme('dark'), 'dark');
    assert.equal(resolveStoredTheme(null), 'dark');
    assert.equal(resolveStoredTheme(undefined), 'dark');
    assert.equal(resolveStoredTheme('invalid'), 'dark');
  });

  it('interpolates Treemap colors & WCAG text contrast accurately for both themes', () => {
    const neutralLight = interpolateTreemapColor(0, 4, 'light');
    assert.equal(neutralLight, 'rgb(233, 237, 243)'); // #E9EDF3

    const neutralDark = interpolateTreemapColor(0, 4, 'dark');
    assert.equal(neutralDark, 'rgb(24, 28, 36)');

    // Near-zero tile in Light mode uses deep slate ink; saturated tile uses crisp white ink
    assert.deepEqual(getTreemapTextColor(0.1, 4, 'light'), {
      primary: '#0F172A',
      secondary: '#334155',
    });
    assert.equal(getTreemapTextColor(3.5, 4, 'light').primary, '#FFFFFF');
    assert.equal(getTreemapTextColor(-3.5, 4, 'light').primary, '#FFFFFF');

    // Dark mode always preserves bright legible text
    assert.equal(getTreemapTextColor(0.1, 4, 'dark').primary, '#F4F5F7');
    assert.equal(getTreemapTextColor(3.5, 4, 'dark').primary, '#F4F5F7');
  });

  it('syncs TradingView chart and calendar embed configs to Dark and Light themes', () => {
    const darkChart = buildTradingViewChartConfig('TVC:DXY', 'dark');
    assert.equal(darkChart.colorTheme, 'dark');
    assert.equal(darkChart.theme, 'dark');
    assert.equal(darkChart.backgroundColor, '#090A0D');
    assert.equal(darkChart.gridColor, 'rgba(21, 24, 32, 0.9)');

    const lightChart = buildTradingViewChartConfig('TVC:DXY', 'light');
    assert.equal(lightChart.colorTheme, 'light');
    assert.equal(lightChart.theme, 'light');
    assert.equal(lightChart.backgroundColor, '#FFFFFF');
    assert.equal(lightChart.gridColor, 'rgba(229, 231, 235, 0.9)');

    const darkCal = buildTradingViewCalendarConfig('dark');
    assert.equal(darkCal.colorTheme, 'dark');

    const lightCal = buildTradingViewCalendarConfig('light');
    assert.equal(lightCal.colorTheme, 'light');
  });

  it('computes non-overlapping vertical mobile cascade (< 640px) while preserving desktop horizontal geometry', () => {
    const mobile = computeStageLayout(390, 470);
    assert.equal(mobile.isVertical, true);
    assert.equal(mobile.fundingHeaderY, 16);
    assert.equal(mobile.destinationsHeaderY, 470 - 94);
    assert.ok(Math.abs(mobile.coreCenter.x - 195) < 0.01);
    assert.ok(Math.abs(mobile.coreCenter.y - 470 * 0.44) < 0.01);
    assert.ok(mobile.coreRadius >= 34 && mobile.coreRadius <= 44);

    // Top row funding anchors sit above center core; bottom destination anchors sit below center core
    const topIds = ['usd-cash', 'sovereign-bonds'] as const;
    const bottomIds = ['equities', 'gold', 'ind-metals', 'crypto'] as const;
    for (const id of topIds) {
      const a = mobile.anchors[id];
      assert.ok(a.bottomAnchorY !== undefined && a.bottomAnchorY < mobile.coreCenter.y - mobile.coreRadius);
      assert.equal(a.barWidth, 36);
      assert.ok(a.hitbox.left >= 0 && a.hitbox.left + a.hitbox.width <= 390);
      assert.ok(a.hitbox.top >= 0 && a.hitbox.top + a.hitbox.height <= 470);
    }
    for (const id of bottomIds) {
      const a = mobile.anchors[id];
      assert.ok(a.topAnchorY !== undefined && a.topAnchorY > mobile.coreCenter.y + mobile.coreRadius);
      assert.equal(a.barWidth, 32);
      assert.ok(a.hitbox.left >= 0 && a.hitbox.left + a.hitbox.width <= 390);
      assert.ok(a.hitbox.top >= 0 && a.hitbox.top + a.hitbox.height <= 470);
    }

    // Desktop (>= 640px) preserves exact horizontal 3-column topology
    const desktop = computeStageLayout(1380, 510);
    assert.equal(desktop.isVertical, false);
    assert.ok(desktop.coreRadius >= 64 && desktop.coreRadius <= 82);
    assert.ok(desktop.rightBarX > desktop.coreCenter.x + 250);
    assert.ok(desktop.leftAnchorWidth >= 178 && desktop.rightAnchorWidth >= 188);
  });
});
