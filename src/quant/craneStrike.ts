import {
  buildCraneConfluenceInputs,
  evaluateCraneStrike as evaluateInfernoCoreCraneStrike,
  type CraneState,
  type CraneStrikeEvaluation,
  type ExternalConfluenceInputs,
  type InfernoCandle,
  type OrderBlockZone,
} from './infernoCore';
import { toInfernoCandles } from './hurst';
import type {
  CraneStrikeInput,
  CraneStrikeResult,
  GateEvaluation,
  HtfInterval,
  OrderBlocksResult,
  RiskGeometry,
} from './types';
import { extractVolumeProfileSnapshot } from './volumeProfile';

const BASE_RISK_BUDGET_PCT = 1.0;

/**
 * Maps LTF execution interval to its canonical HTF macro context interval.
 */
export function resolveHtfInterval(interval: CraneStrikeInput['interval']): HtfInterval {
  switch (interval) {
    case '1m':
      return '15m';
    case '5m':
      return '1h';
    case '15m':
      return '1h';
    case '1h':
      return '4h';
    case '4h':
      return '1d';
  }
}

/**
 * Gate 0: Macro Liquidity & Rotation (Bridged from Lens 1 Liquidity Radar)
 * Evaluates live Liquidity Radar stage, Fed Net Liquidity delta, and active asset Z-score.
 */
function evaluateGate0(input: CraneStrikeInput): {
  evaluation: GateEvaluation;
  sizeMultiplier: number;
} {
  const { macroRegimeLabel, fedNetLiqDeltaPct, assetZScore, direction } = input;
  const regimeLower = macroRegimeLabel.toLowerCase();
  const isTighteningStage =
    regimeLower.includes('tightening') ||
    regimeLower.includes('contraction') ||
    regimeLower.includes('stage 4') ||
    regimeLower.includes('risk-off');
  const isLateCycleStage =
    regimeLower.includes('stage 3') || regimeLower.includes('late');

  let status: GateEvaluation['status'] = 'PASS';
  let sizeMultiplier = 1.0;
  let reason = 'Macro liquidity expansion and asset rotation align with execution direction.';

  if (direction === 'LONG') {
    if ((isTighteningStage || fedNetLiqDeltaPct <= -1.0) && assetZScore <= -0.75) {
      status = 'VETO';
      sizeMultiplier = 0;
      reason = `Macro tightening headwind (Net Liq ${fedNetLiqDeltaPct.toFixed(2)}%, Asset ${assetZScore.toFixed(2)}σ) vetoes LONG risk.`;
    } else if (
      isTighteningStage ||
      isLateCycleStage ||
      fedNetLiqDeltaPct < 0 ||
      assetZScore < 0
    ) {
      status = 'WARN';
      sizeMultiplier = 0.5;
      reason = `Macro divergence detected (${macroRegimeLabel}, Asset ${assetZScore.toFixed(2)}σ); applying 50% size throttle.`;
    }
  } else {
    if (!isTighteningStage && fedNetLiqDeltaPct >= 1.0 && assetZScore >= 1.0) {
      status = 'VETO';
      sizeMultiplier = 0;
      reason = `Strong liquidity expansion (Net Liq +${fedNetLiqDeltaPct.toFixed(2)}%, Asset +${assetZScore.toFixed(2)}σ) vetoes SHORT fade.`;
    } else if (fedNetLiqDeltaPct > 0 || assetZScore > 0.25) {
      status = 'WARN';
      sizeMultiplier = 0.5;
      reason = `Liquidity tailwind opposes SHORT bias (${macroRegimeLabel}, Asset ${assetZScore.toFixed(2)}σ); applying 50% size throttle.`;
    } else {
      reason = 'Tightening macro liquidity and negative asset rotation support SHORT execution.';
    }
  }

  return {
    sizeMultiplier,
    evaluation: {
      gate: 0,
      name: 'Macro Liquidity & Rotation',
      status,
      reason,
      metrics: {
        regime: macroRegimeLabel,
        fedNetLiqDeltaPct: Number(fedNetLiqDeltaPct.toFixed(2)),
        assetZScore: Number(assetZScore.toFixed(2)),
        sizeMultiplier,
      },
    },
  };
}

function mapOrderBlocksToZones(obResult: OrderBlocksResult): OrderBlockZone[] {
  return obResult.blocks.map((ob) => ({
    id: ob.id,
    top: ob.high,
    bottom: ob.low,
    type: ob.direction === 'BULLISH' ? 'BULL' : 'BEAR',
    mitigated: ob.status === 'MITIGATED' || ob.status === 'INVALIDATED',
    isDisplacement: ob.displacementAtrMultiple >= 1.5,
  }));
}

function computeNearestObDistPct(
  currentPrice: number,
  direction: CraneStrikeInput['direction'],
  orderBlocks: OrderBlocksResult
): number | null {
  if (currentPrice <= 0) return null;
  const targetDir = direction === 'LONG' ? 'BULLISH' : 'BEARISH';
  const aligned = orderBlocks.activeUnmitigated.filter((ob) => ob.direction === targetDir);
  const pool =
    aligned.length > 0
      ? aligned
      : orderBlocks.activeUnmitigated.length > 0
        ? orderBlocks.activeUnmitigated
        : orderBlocks.blocks;
  if (pool.length === 0) return null;

  let minDist = Infinity;
  for (const ob of pool) {
    const inZone = currentPrice >= ob.low && currentPrice <= ob.high;
    const dist = inZone
      ? 0
      : Math.min(Math.abs(currentPrice - ob.high), Math.abs(currentPrice - ob.low));
    const pct = (dist / currentPrice) * 100;
    if (pct < minDist) minDist = pct;
  }
  return Number.isFinite(minDist) ? Number(minDist.toFixed(3)) : null;
}

/**
 * Builds fallback structural risk geometry preview when Gate 4 has not yet confirmed an FVG/MSS,
 * so the Order Ticket and chart overlays always have live stop/target anchors while Gate 5 stays VETO/BLOCKED.
 */
function buildPreviewRiskGeometry(
  input: CraneStrikeInput,
  core: CraneStrikeEvaluation,
  firstObstaclePrice: number,
  sizeMultiplier: number
): RiskGeometry {
  const g5Core = core.gates.g5Geometry;
  if (g5Core) {
    const riskUsd = Math.max(Math.abs(g5Core.entry - g5Core.stopLoss), 1e-6);
    const rewardUsd = Math.max(Math.abs(g5Core.tp1Poc - g5Core.entry), 0);
    return {
      direction: g5Core.direction,
      entryPrice: Number(g5Core.entry.toFixed(4)),
      stopLoss: Number(g5Core.stopLoss.toFixed(4)),
      stopBasis: 'FVG Sweep Extreme +/- 0.2x LTF ATR(14)',
      targetPrice: Number(g5Core.tp1Poc.toFixed(4)),
      targetBasis: `First Opposing HVN / POC (${g5Core.tp1Poc.toFixed(2)})`,
      riskUsd: Number(riskUsd.toFixed(4)),
      rewardUsd: Number(rewardUsd.toFixed(4)),
      riskPct: Number(((riskUsd / Math.max(g5Core.entry, 1e-9)) * 100).toFixed(3)),
      rewardPct: Number(((rewardUsd / Math.max(g5Core.entry, 1e-9)) * 100).toFixed(3)),
      rrRatio: g5Core.netRR,
      gate0SizeMultiplier: sizeMultiplier,
      effectiveRiskBudgetPct: Number((BASE_RISK_BUDGET_PCT * sizeMultiplier).toFixed(2)),
    };
  }

  const { currentPrice, direction, orderBlocks, volumeProfile } = input;
  const atr = Math.max(
    core.gates.g1Regime.atr > 0 ? core.gates.g1Regime.atr : orderBlocks.atr14,
    currentPrice * 0.0025
  );
  const stopLoss =
    direction === 'LONG'
      ? Number((currentPrice - atr * 1.25).toFixed(4))
      : Number((currentPrice + atr * 1.25).toFixed(4));

  let targetPrice = firstObstaclePrice;
  if (direction === 'LONG' && targetPrice <= currentPrice * 1.001) {
    targetPrice =
      volumeProfile.vah > currentPrice * 1.001
        ? volumeProfile.vah
        : Number((currentPrice + atr * 3.8).toFixed(4));
  } else if (direction === 'SHORT' && targetPrice >= currentPrice * 0.999) {
    targetPrice =
      volumeProfile.val > 0 && volumeProfile.val < currentPrice * 0.999
        ? volumeProfile.val
        : Number(Math.max(0.01, currentPrice - atr * 3.8).toFixed(4));
  }

  const feeCost = currentPrice * 0.0008;
  const riskUsd = Math.max(Math.abs(currentPrice - stopLoss), 1e-6);
  const rewardUsd = Math.max(Math.abs(targetPrice - currentPrice), 0);
  const netRR = Number(
    Math.max(0, (rewardUsd - feeCost) / (riskUsd + feeCost)).toFixed(2)
  );

  return {
    direction,
    entryPrice: Number(currentPrice.toFixed(4)),
    stopLoss,
    stopBasis: 'Awaiting LTF FVG/MSS (1.25x ATR preview)',
    targetPrice: Number(targetPrice.toFixed(4)),
    targetBasis: `First Opposing HVN / POC (${targetPrice.toFixed(2)})`,
    riskUsd: Number(riskUsd.toFixed(4)),
    rewardUsd: Number(rewardUsd.toFixed(4)),
    riskPct: Number(((riskUsd / Math.max(currentPrice, 1e-9)) * 100).toFixed(3)),
    rewardPct: Number(((rewardUsd / Math.max(currentPrice, 1e-9)) * 100).toFixed(3)),
    rrRatio: netRR,
    gate0SizeMultiplier: sizeMultiplier,
    effectiveRiskBudgetPct: Number((BASE_RISK_BUDGET_PCT * sizeMultiplier).toFixed(2)),
  };
}

function applyUpstreamBlock(raw: GateEvaluation, vetoedByGate: number): GateEvaluation {
  return {
    ...raw,
    status: 'BLOCKED',
    reason: `Blocked by Gate ${vetoedByGate} VETO (live underlying: ${raw.status} — ${raw.reason})`,
    metrics: {
      ...raw.metrics,
      rawStatus: raw.status,
    },
  };
}

/**
 * Evaluates the Inferno V2.0 Crane-Strike Sequential Veto Engine (Gate 0 -> Gate 5)
 * powered by the exact verbatim mathematical backend in `src/quant/infernoCore.ts`.
 * Compute-Under-Veto: ALWAYS attaches every gate's live raw metrics and Gate 5 geometry
 * while strictly marking gates downstream of the first VETO as BLOCKED.
 */
export function evaluateCraneStrike(input: CraneStrikeInput): CraneStrikeResult {
  const evaluatedAt = Date.now();
  const htfInterval = input.htfInterval ?? resolveHtfInterval(input.interval);

  // 1. Gate 0: Lens 1 Macro Liquidity & Rotation
  const g0Result = evaluateGate0(input);
  const rawG0 = g0Result.evaluation;
  const gate0Multiplier = g0Result.sizeMultiplier;

  // 2. Run EXACT verbatim infernoCore.ts backend on dual HTF / LTF candle feeds
  const ltfCore: InfernoCandle[] =
    input.ltfCandles && input.ltfCandles.length > 0
      ? toInfernoCandles(input.ltfCandles)
      : [];
  const htfCore: InfernoCandle[] =
    input.htfCandles && input.htfCandles.length > 0
      ? toInfernoCandles(input.htfCandles)
      : ltfCore;

  const vpSnapshot = extractVolumeProfileSnapshot(input.volumeProfile);
  const obZones = mapOrderBlocksToZones(input.orderBlocks);

  const built = buildCraneConfluenceInputs({
    htfCandles: htfCore,
    ltfCandles: ltfCore,
    orderBlocks: obZones,
    volumeProfile: vpSnapshot,
    fundingRateZScore: input.fundingRateZScore,
    oiDeltaFlushPct: input.oiDeltaFlushPct,
  });

  const ext: ExternalConfluenceInputs = built.confluence;
  const coreGann = built.gann;
  const core: CraneStrikeEvaluation = evaluateInfernoCoreCraneStrike(
    htfCore,
    ltfCore,
    ext
  );

  // 3. Map verbatim infernoCore gate results into Gate 1..Gate 5 cards with full live metrics
  const g1Core = core.gates.g1Regime;
  const rawG1: GateEvaluation = {
    gate: 1,
    name: 'Fractal Regime (Hurst)',
    status: g1Core.passed
      ? g1Core.regime === 'PERSISTENT_TREND'
        ? 'PASS'
        : 'WARN'
      : 'VETO',
    reason: g1Core.passed
      ? g1Core.regime === 'PERSISTENT_TREND'
        ? `HTF (${htfInterval}) persistent fractal trend (H=${g1Core.hurst.toFixed(3)}, Vol Z=${g1Core.volatilityZScore.toFixed(2)}σ).`
        : `HTF (${htfInterval}) mean-reverting regime (H=${g1Core.hurst.toFixed(3)}, Vol Z=${g1Core.volatilityZScore.toFixed(2)}σ).`
      : `GATE 1 VETO: HTF (${htfInterval}) Hurst (${g1Core.hurst.toFixed(3)}) inside Random Walk Noise [0.45 - 0.55].`,
    metrics: {
      assetHurst: g1Core.hurst,
      assetRegime: g1Core.regime,
      htfAtr: Number(g1Core.atr.toFixed(4)),
      volatilityZScore: g1Core.volatilityZScore,
      btcPaxgHurst: input.dualHurst.btcPaxgRatio.hurst,
      htfInterval,
    },
  };

  const g2Core = core.gates.g2Structure;
  const nearestObDistPct = computeNearestObDistPct(
    input.currentPrice,
    input.direction,
    input.orderBlocks
  );
  const rawG2: GateEvaluation = {
    gate: 2,
    name: 'Structural Confluence',
    status: g2Core.passed ? 'PASS' : 'VETO',
    reason: g2Core.passed
      ? `HTF Killzone + LVN/VA edge + Gann ${coreGann.nearestDegree}° (${coreGann.distancePct.toFixed(3)}%) aligned.`
      : `Price outside HTF Killzone / LVN or Gann ${coreGann.nearestDegree}° (${coreGann.distancePct.toFixed(3)}% > 0.25% threshold).`,
    metrics: {
      gannScore: g2Core.gannScore,
      htfScore: g2Core.htfScore,
      inHtfKillzone: ext.inHtfKillzone,
      lvnAligned: ext.lvnAligned,
      gannDistancePct: coreGann.distancePct,
      nearestGannDegree: coreGann.nearestDegree,
      nearestGannLevel: coreGann.nearestLevel,
      nearestObDistPct,
      vpPoc: input.volumeProfile.poc,
      vpVah: input.volumeProfile.vah,
      vpVal: input.volumeProfile.val,
    },
  };

  const g3Core = core.gates.g3Derivatives;
  const fundingPct8h = Number((input.fundingRate * 100).toFixed(4));
  const rawG3: GateEvaluation = {
    gate: 3,
    name: 'Derivatives Positioning',
    status: g3Core.passed ? 'PASS' : 'VETO',
    reason: g3Core.passed
      ? `Liquidity trap confirmed (Liq Score ${g3Core.liqScore}/100, Funding Z ${ext.fundingRateZScore.toFixed(2)}σ, OI flush ${ext.oiDeltaFlushPct.toFixed(2)}%).`
      : `Awaiting liquidity sweep / crowded trap (Liq Score ${g3Core.liqScore}/100 < 60, Funding Z ${ext.fundingRateZScore.toFixed(2)}σ).`,
    metrics: {
      liqScore: g3Core.liqScore,
      fundingRateZScore: Number(ext.fundingRateZScore.toFixed(2)),
      oiDeltaFlushPct: Number(ext.oiDeltaFlushPct.toFixed(2)),
      fundingPct8h,
      markSpotBasisPct: input.markSpotBasisPct,
    },
  };

  const g4Core = core.gates.g4Microstructure;
  const g4Passed = g4Core.isAbsorbing && g4Core.mssConfirmed;
  const g4Status: GateEvaluation['status'] = g4Passed
    ? 'PASS'
    : g4Core.isAbsorbing
      ? 'WARN'
      : 'VETO';
  const rawG4: GateEvaluation = {
    gate: 4,
    name: 'Micro-Absorption (CVD + MSS)',
    status: g4Status,
    reason: g4Passed
      ? `Absorption ${g4Core.absorptionIndex.toFixed(2)}σ (>=2.0σ) + LTF Displacement MSS & FVG CE50 (${g4Core.fvgZone?.ce50 ?? '--'}) confirmed.`
      : g4Core.isAbsorbing
        ? `CVD absorption locked (${g4Core.absorptionIndex.toFixed(2)}σ); awaiting LTF Displacement MSS + FVG close.`
        : `Awaiting passive limit absorption (${g4Core.absorptionIndex.toFixed(2)}σ < 2.0σ, CVD Score ${g4Core.cvdScore}/100).`,
    metrics: {
      absorptionIndex: g4Core.absorptionIndex,
      cvdScore: g4Core.cvdScore,
      isAbsorbing: g4Core.isAbsorbing,
      mssConfirmed: g4Core.mssConfirmed,
      fvgCe50: g4Core.fvgZone ? g4Core.fvgZone.ce50 : null,
      fvgDirection: g4Core.fvgZone ? g4Core.fvgZone.direction : null,
      cvd1sUsd: Math.round(input.cvd1sUsd),
      bookImbalance: input.orderBook ? Number(input.orderBook.imbalance.toFixed(3)) : 0,
      spreadUsd: input.orderBook ? input.orderBook.spreadUsd : null,
      spreadBps: input.orderBook ? input.orderBook.spreadBps : null,
    },
  };

  const g5Core = core.gates.g5Geometry;
  const riskGeometry = buildPreviewRiskGeometry(
    input,
    core,
    ext.firstObstaclePrice,
    gate0Multiplier
  );
  const g5Passed = Boolean(g5Core?.passed);
  const rawG5: GateEvaluation = {
    gate: 5,
    name: 'Risk Geometry (>= 3.0R Net)',
    status: g5Passed ? 'PASS' : 'VETO',
    reason: g5Passed && g5Core
      ? `Net ${g5Core.netRR.toFixed(2)}R validated after 8bps fee buffer (CE50 ${g5Core.entry} -> POC ${g5Core.tp1Poc}).`
      : g5Core
        ? `First opposing HVN restricts Net R:R to ${g5Core.netRR.toFixed(2)}R (needs >= 3.0R).`
        : `Awaiting FVG CE50 entry geometry (preview ${riskGeometry.rrRatio.toFixed(2)}R vs >= 3.0R requirement).`,
    metrics: {
      netRR: g5Core ? g5Core.netRR : riskGeometry.rrRatio,
      rrRatio: riskGeometry.rrRatio,
      entryPrice: riskGeometry.entryPrice,
      stopLoss: riskGeometry.stopLoss,
      targetPrice: riskGeometry.targetPrice,
      feeBufferBps: Number(((ext.feeBufferPct ?? 0.0008) * 10_000).toFixed(1)),
      sizeMultiplier: gate0Multiplier,
      effectiveRiskBudgetPct: riskGeometry.effectiveRiskBudgetPct,
    },
  };

  const rawGates: [
    GateEvaluation,
    GateEvaluation,
    GateEvaluation,
    GateEvaluation,
    GateEvaluation,
    GateEvaluation,
  ] = [rawG0, rawG1, rawG2, rawG3, rawG4, rawG5];

  // Sequential veto: first VETO blocks all downstream gates (while retaining live metrics)
  let vetoedByGate: number | null = null;
  for (let i = 0; i < rawGates.length; i++) {
    if (rawGates[i].status === 'VETO') {
      vetoedByGate = i;
      break;
    }
  }
  // If Gate 4 is WARN (absorbing but awaiting MSS/FVG) and no earlier gate vetoed, Gate 5 vetoes at gate 5
  const finalGates = rawGates.map((gateEval, idx) =>
    vetoedByGate !== null && idx > vetoedByGate
      ? applyUpstreamBlock(gateEval, vetoedByGate)
      : gateEval
  ) as [
    GateEvaluation,
    GateEvaluation,
    GateEvaluation,
    GateEvaluation,
    GateEvaluation,
    GateEvaluation,
  ];

  // Compose Gate 0 macro veto with exact infernoCore CraneState & craneScore
  const gate0HardVeto = rawG0.status === 'VETO';
  const craneState: CraneState = gate0HardVeto ? 'DORMANT' : core.state;
  const craneScore = gate0HardVeto ? 0 : core.craneScore;
  const craneVetoReason = gate0HardVeto ? rawG0.reason : core.vetoReason;

  const canStrike = craneState === 'STRIKE' && vetoedByGate === null;
  const verdict: CraneStrikeResult['verdict'] = canStrike
    ? gate0Multiplier < 1
      ? 'EXECUTE_THROTTLED'
      : 'EXECUTE'
    : 'VETOED';

  return {
    symbol: input.symbol,
    interval: input.interval,
    htfInterval,
    direction: input.direction,
    verdict,
    craneState,
    craneScore,
    craneVetoReason,
    coreEvaluation: core,
    vetoedByGate,
    sizeMultiplier: canStrike ? gate0Multiplier : 0,
    gates: finalGates,
    riskGeometry,
    evaluatedAt,
  };
}
