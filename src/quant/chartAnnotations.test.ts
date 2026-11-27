import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeObPin,
  computeSupportResistance,
  computeTrendline,
  computeVpPin,
  executeChartAnnotationTool,
  parseOfflineChartCommands,
  type AiChartAnnotation,
} from './chartAnnotations';
import type { InfernoCandle, OrderBlockZone, VolumeProfileSnapshot } from './infernoCore';

function buildDescendingCandles(count = 140): InfernoCandle[] {
  const candles: InfernoCandle[] = [];
  const baseTime = 1_700_000_000_000;
  for (let i = 0; i < count; i++) {
    // Upper envelope descends linearly: 100 - 0.15 * i
    const ceiling = 100 - 0.15 * i;
    // Periodic waves touching ceiling at i = 20, 60, 100
    const phase = Math.cos(((i - 20) * Math.PI) / 20); // peaks at 20, 60, 100
    const mid = ceiling - 3.5 + phase * 2.8;
    const isPeak = i === 20 || i === 60 || i === 100;
    const high = isPeak ? ceiling : Math.min(ceiling - 0.35, mid + 0.9);
    const low = mid - 1.2;
    const open = mid - 0.25;
    const close = Math.min(high - 0.15, mid + 0.25);
    candles.push({
      time: baseTime + i * 900_000,
      open,
      high,
      low,
      close,
      volume: 120 + (i % 7) * 15,
    });
  }
  return candles;
}

function buildAscendingCandles(count = 140): InfernoCandle[] {
  const candles: InfernoCandle[] = [];
  const baseTime = 1_700_000_000_000;
  for (let i = 0; i < count; i++) {
    const floor = 80 + 0.15 * i;
    const phase = Math.cos(((i - 20) * Math.PI) / 20); // troughs at 40, 80, 120
    const mid = floor + 3.5 + phase * 2.8;
    const isTrough = i === 40 || i === 80 || i === 120;
    const low = isTrough ? floor : Math.max(floor + 0.35, mid - 0.9);
    const high = mid + 1.2;
    const open = Math.max(low + 0.15, mid + 0.2);
    const close = Math.max(low + 0.15, mid - 0.2);
    candles.push({
      time: baseTime + i * 900_000,
      open,
      high,
      low,
      close,
      volume: 100 + (i % 5) * 20,
    });
  }
  return candles;
}

function buildRangeCandlesWithClusters(count = 160): InfernoCandle[] {
  const candles: InfernoCandle[] = [];
  const baseTime = 1_700_000_000_000;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin((i * Math.PI) / 14);
    const mid = 100 + wave * 6;
    const high = mid + 1.1;
    const low = mid - 1.1;
    candles.push({
      time: baseTime + i * 900_000,
      open: mid - 0.3,
      high,
      low,
      close: mid + 0.3,
      volume: 200,
    });
  }
  return candles;
}

test('computeTrendline fits descending resistance with >=3 touches and zero intermediate body violations', () => {
  const candles = buildDescendingCandles(140);
  const tl = computeTrendline(candles, { direction: 'DESCENDING', lookbackBars: 140 });
  assert.ok(tl, 'Expected a valid descending trendline');
  assert.equal(tl.direction, 'DESCENDING');
  assert.ok(tl.touchCount >= 3, `Expected >= 3 touches, got ${tl.touchCount}`);
  assert.ok(tl.slopePerBar < 0, 'Descending trendline must have negative slope');
  assert.equal(tl.endIndex, candles.length - 1);

  // Verify zero intermediate candle body tops cross above the fitted line
  for (let k = tl.startIndex + 1; k <= tl.endIndex; k++) {
    const lineY = tl.startPrice + tl.slopePerBar * (k - tl.startIndex);
    const bodyTop = Math.max(candles[k].open, candles[k].close);
    assert.ok(
      bodyTop <= lineY + 0.2,
      `Body top ${bodyTop} violated descending trendline ${lineY} at bar ${k}`
    );
  }
});

test('computeTrendline fits ascending support on rising swing lows and works in AUTO mode', () => {
  const candles = buildAscendingCandles(140);
  const tl = computeTrendline(candles, { direction: 'ASCENDING', lookbackBars: 140 });
  assert.ok(tl, 'Expected a valid ascending trendline');
  assert.equal(tl.direction, 'ASCENDING');
  assert.ok(tl.touchCount >= 3, `Expected >= 3 touches, got ${tl.touchCount}`);
  assert.ok(tl.slopePerBar > 0, 'Ascending trendline must have positive slope');

  const autoTl = computeTrendline(candles, { direction: 'AUTO', lookbackBars: 140 });
  assert.ok(autoTl, 'AUTO mode should return a valid trendline');
});

test('computeSupportResistance clusters 5-bar fractals within 0.5*ATR and rewards HVN confluence', () => {
  const candles = buildRangeCandlesWithClusters(160);
  const vp: VolumeProfileSnapshot = {
    poc: 100.0,
    vah: 105.0,
    val: 95.0,
    hvns: [107.0, 93.0],
    lvns: [102.5],
  };

  const sr = computeSupportResistance(candles, vp, { maxLevels: 4, lookbackBars: 160 });
  assert.ok(sr, 'Expected ATR-clustered S/R levels');
  assert.ok(sr.levels.length >= 2, 'Expected at least support and resistance bands');

  const hasSupport = sr.levels.some((l) => l.role === 'SUPPORT');
  const hasResistance = sr.levels.some((l) => l.role === 'RESISTANCE');
  assert.ok(hasSupport, 'Expected at least one SUPPORT level below live price');
  assert.ok(hasResistance, 'Expected at least one RESISTANCE level above live price');

  const hasHvnConfluent = sr.levels.some((l) => l.hvnConfluent);
  assert.ok(hasHvnConfluent, 'Expected HVN confluence flag within 0.35% of HVN');
  for (const lvl of sr.levels) {
    assert.ok(lvl.bandTop >= lvl.price && lvl.bandBottom <= lvl.price);
    assert.ok(lvl.touches >= 2, 'Range cluster should have multiple confirmed fractal touches');
  }
});

test('computeVpPin pins exact 1000B vs VIEW profile nodes with accurate signed % distance', () => {
  const vpFull: VolumeProfileSnapshot = {
    poc: 62000,
    vah: 63500,
    val: 60500,
    hvns: [61200, 62800],
    lvns: [61700],
  };
  const vpPin = computeVpPin(vpFull, 60000, {
    scope: '1000B',
    includeNodes: ['POC', 'VAH', 'VAL', 'LVN'],
  });
  assert.ok(vpPin);
  assert.equal(vpPin.scope, '1000B');
  const poc = vpPin.levels.find((l) => l.node === 'POC');
  assert.ok(poc);
  assert.equal(poc.price, 62000);
  assert.equal(poc.distancePct, 3.33);
  assert.ok(vpPin.levels.some((l) => l.node === 'LVN'));
});

test('computeObPin filters unmitigated OBs, sorts by nearest distance, and includes Gate 4 FVG CE50', () => {
  const obs: OrderBlockZone[] = [
    { id: 'ob-far', top: 58000, bottom: 57500, type: 'BULL', mitigated: false },
    { id: 'ob-near', top: 59800, bottom: 59400, type: 'BULL', mitigated: false },
    { id: 'ob-mit', top: 60100, bottom: 59950, type: 'BULL', mitigated: true },
    { id: 'ob-bear', top: 61500, bottom: 61200, type: 'BEAR', mitigated: false },
  ];
  const fvg = { top: 60400, bottom: 60100, ce50: 60250, direction: 'BULL' as const };

  const obPin = computeObPin(obs, fvg, 60000, { side: 'BULL', unmitigatedOnly: true, limit: 2 });
  assert.ok(obPin);
  assert.equal(obPin.zones[0].isFvg, true);
  assert.equal(obPin.zones[0].ce50, 60250);
  assert.equal(obPin.zones[1].id, 'ob-near');
  assert.ok(
    !obPin.zones.some((z) => z.id === 'ob-mit' || z.id === 'ob-bear'),
    'Mitigated and opposite-side OBs must be excluded'
  );
});

test('executeChartAnnotationTool executes mark_* and clear_annotations cleanly', () => {
  const candles = buildDescendingCandles(140);
  const vpFull: VolumeProfileSnapshot = {
    poc: 84,
    vah: 92,
    val: 76,
    hvns: [84],
    lvns: [80],
  };
  const vpView: VolumeProfileSnapshot = {
    poc: 78,
    vah: 82,
    val: 74,
    hvns: [78],
    lvns: [76],
  };
  const ctx = {
    candles,
    livePrice: candles[candles.length - 1].close,
    vpFull,
    vpView,
    orderBlocks: [{ id: 'ob-1', top: 82, bottom: 80, type: 'BEAR' as const, mitigated: false }],
    fvgZone: null,
  };

  let annotations: AiChartAnnotation[] = [];
  const r1 = executeChartAnnotationTool(
    annotations,
    { name: 'mark_trendline', args: { direction: 'DESCENDING' } },
    ctx
  );
  assert.equal(r1.responsePayload.ok, true);
  annotations = r1.nextAnnotations;
  assert.equal(annotations.length, 1);

  const r2 = executeChartAnnotationTool(
    annotations,
    { name: 'mark_volume_profile', args: { scope: 'VIEW', includeNodes: ['POC', 'VAH', 'VAL'] } },
    ctx
  );
  assert.equal(r2.responsePayload.ok, true);
  assert.equal(r2.responsePayload.scope, 'VIEW');
  annotations = r2.nextAnnotations;
  assert.equal(annotations.length, 2);

  const r3 = executeChartAnnotationTool(
    annotations,
    { name: 'clear_annotations', args: { target: 'VP' } },
    ctx
  );
  annotations = r3.nextAnnotations;
  assert.equal(annotations.length, 1);
  assert.equal(annotations[0].kind, 'TRENDLINE');

  const r4 = executeChartAnnotationTool(
    annotations,
    { name: 'clear_annotations', args: { target: 'ALL' } },
    ctx
  );
  assert.equal(r4.nextAnnotations.length, 0);
});

test('parseOfflineChartCommands maps quick-action chips cleanly to deterministic chart tools', () => {
  const tlSr = parseOfflineChartCommands('Mark Trendline & S/R');
  assert.deepEqual(
    tlSr.map((c) => c.name),
    ['mark_trendline', 'mark_support_resistance']
  );

  const vp = parseOfflineChartCommands('Pin POC / VAH / VAL');
  assert.deepEqual(
    vp.map((c) => c.name),
    ['mark_volume_profile']
  );

  const ob = parseOfflineChartCommands('Mark Nearest OB');
  assert.deepEqual(
    ob.map((c) => c.name),
    ['mark_order_blocks']
  );

  const clear = parseOfflineChartCommands('Clear Drawings');
  assert.deepEqual(clear, [{ name: 'clear_annotations', args: { target: 'ALL' } }]);
});
