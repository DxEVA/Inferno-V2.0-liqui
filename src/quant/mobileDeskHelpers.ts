import type { CanvasSpotlightLayer } from './spotlight';
import type { CraneStrikeResult, GateStatus } from './types';

export type MobileGateMicroStatus = 'PASS' | 'WARN' | 'VETO' | 'LOCK';

export interface MobileBottleneckSummary {
  label: string;
  tone: 'emerald' | 'coral' | 'gold' | 'muted';
}

export interface OverlayVisibilityFlags {
  orderBlocks: boolean;
  volumeProfile: boolean;
  gannSq9: boolean;
  expectedMove: boolean;
  liqMap?: boolean;
  gexOptions?: boolean;
}

/**
 * Compact micro-status label for the 6-column mobile Crane Gate Matrix.
 */
export function getMobileGateMicroStatus(status: GateStatus): MobileGateMicroStatus {
  switch (status) {
    case 'PASS':
      return 'PASS';
    case 'WARN':
      return 'WARN';
    case 'VETO':
      return 'VETO';
    case 'BLOCKED':
    default:
      return 'LOCK';
  }
}

/**
 * Maps a Crane gate index (0–5) to its synchronized canvas spotlight layer.
 */
export function getGateSpotlightLayer(gate: number): CanvasSpotlightLayer {
  if (gate === 2) return 'OB_FVG';
  if (gate === 4) return 'CVD_MSS';
  if (gate === 5) return 'RISK_EM';
  return 'NONE';
}

/**
 * Counts currently enabled chart overlay toggles for the mobile Layers badge.
 */
export function countActiveChartOverlays(overlays: OverlayVisibilityFlags): number {
  return (
    (overlays.orderBlocks ? 1 : 0) +
    (overlays.volumeProfile ? 1 : 0) +
    (overlays.gannSq9 ? 1 : 0) +
    (overlays.expectedMove ? 1 : 0) +
    (overlays.liqMap ? 1 : 0) +
    (overlays.gexOptions ? 1 : 0)
  );
}

/**
 * Produces the concise Verdict Row 1 bottleneck pill (e.g., "G2 VETO" or "ALL CLEAR").
 */
export function getActiveBottleneckBadge(
  craneStrike: Pick<CraneStrikeResult, 'craneState' | 'vetoedByGate' | 'gates'>
): MobileBottleneckSummary {
  if (craneStrike.craneState === 'STRIKE') {
    return { label: 'ALL CLEAR', tone: 'emerald' };
  }

  if (craneStrike.vetoedByGate !== null && craneStrike.vetoedByGate !== undefined) {
    return { label: `G${craneStrike.vetoedByGate} VETO`, tone: 'coral' };
  }

  const vetoGate = craneStrike.gates.find((g) => g.status === 'VETO');
  if (vetoGate) {
    return { label: `G${vetoGate.gate} VETO`, tone: 'coral' };
  }

  const blockedGate = craneStrike.gates.find((g) => g.status === 'BLOCKED');
  if (blockedGate) {
    return { label: `G${blockedGate.gate} LOCK`, tone: 'muted' };
  }

  const warnGate = craneStrike.gates.find((g) => g.status === 'WARN');
  if (warnGate) {
    return { label: `G${warnGate.gate} WARN`, tone: 'gold' };
  }

  return { label: 'STANDBY', tone: 'muted' };
}
