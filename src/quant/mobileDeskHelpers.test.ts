import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countActiveChartOverlays,
  getActiveBottleneckBadge,
  getGateSpotlightLayer,
  getMobileGateMicroStatus,
} from './mobileDeskHelpers';
import type { CraneStrikeResult, GateEvaluation, GateStatus } from './types';

function makeGate(gate: GateEvaluation['gate'], status: GateStatus): GateEvaluation {
  return {
    gate,
    name: `Gate ${gate}`,
    status,
    reason: 'test',
    metrics: {},
  };
}

function makeSixGates(
  statuses: [GateStatus, GateStatus, GateStatus, GateStatus, GateStatus, GateStatus]
): CraneStrikeResult['gates'] {
  return [
    makeGate(0, statuses[0]),
    makeGate(1, statuses[1]),
    makeGate(2, statuses[2]),
    makeGate(3, statuses[3]),
    makeGate(4, statuses[4]),
    makeGate(5, statuses[5]),
  ];
}

test('getMobileGateMicroStatus maps BLOCKED to LOCK and preserves PASS/WARN/VETO', () => {
  assert.equal(getMobileGateMicroStatus('PASS'), 'PASS');
  assert.equal(getMobileGateMicroStatus('WARN'), 'WARN');
  assert.equal(getMobileGateMicroStatus('VETO'), 'VETO');
  assert.equal(getMobileGateMicroStatus('BLOCKED'), 'LOCK');
});

test('getGateSpotlightLayer maps gates 2, 4, and 5 cleanly and defaults others to NONE', () => {
  assert.equal(getGateSpotlightLayer(0), 'NONE');
  assert.equal(getGateSpotlightLayer(1), 'NONE');
  assert.equal(getGateSpotlightLayer(2), 'OB_FVG');
  assert.equal(getGateSpotlightLayer(3), 'NONE');
  assert.equal(getGateSpotlightLayer(4), 'CVD_MSS');
  assert.equal(getGateSpotlightLayer(5), 'RISK_EM');
});

test('countActiveChartOverlays returns exact active count across toggles', () => {
  assert.equal(
    countActiveChartOverlays({
      orderBlocks: true,
      volumeProfile: true,
      gannSq9: true,
      expectedMove: false,
    }),
    3
  );
  assert.equal(
    countActiveChartOverlays({
      orderBlocks: true,
      volumeProfile: true,
      gannSq9: true,
      expectedMove: true,
    }),
    4
  );
  assert.equal(
    countActiveChartOverlays({
      orderBlocks: false,
      volumeProfile: false,
      gannSq9: false,
      expectedMove: false,
    }),
    0
  );
});

test('getActiveBottleneckBadge prioritizes STRIKE -> ALL CLEAR, vetoedByGate -> coral, then BLOCKED/WARN', () => {
  assert.deepEqual(
    getActiveBottleneckBadge({
      craneState: 'STRIKE',
      vetoedByGate: null,
      gates: makeSixGates(['PASS', 'PASS', 'PASS', 'PASS', 'PASS', 'PASS']),
    }),
    { label: 'ALL CLEAR', tone: 'emerald' }
  );

  assert.deepEqual(
    getActiveBottleneckBadge({
      craneState: 'DORMANT',
      vetoedByGate: 2,
      gates: makeSixGates(['WARN', 'PASS', 'VETO', 'BLOCKED', 'BLOCKED', 'BLOCKED']),
    }),
    { label: 'G2 VETO', tone: 'coral' }
  );

  assert.deepEqual(
    getActiveBottleneckBadge({
      craneState: 'STALKING',
      vetoedByGate: null,
      gates: makeSixGates(['PASS', 'PASS', 'BLOCKED', 'BLOCKED', 'BLOCKED', 'BLOCKED']),
    }),
    { label: 'G2 LOCK', tone: 'muted' }
  );

  assert.deepEqual(
    getActiveBottleneckBadge({
      craneState: 'ARMED',
      vetoedByGate: null,
      gates: makeSixGates(['WARN', 'PASS', 'PASS', 'PASS', 'PASS', 'PASS']),
    }),
    { label: 'G0 WARN', tone: 'gold' }
  );
});
