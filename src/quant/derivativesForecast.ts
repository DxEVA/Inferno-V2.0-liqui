/**
 * Probabilistic Derivatives Gravity Forecast Engine.
 *
 * Synthesizes:
 *  - Resting Liquidation Heatmap (`liqHeatmap.ts`)
 *  - Deribit Options GEX & Max Pain (`optionsGex.ts`)
 *  - Live perpetual funding rate
 *  - 1D / 1W Expected Move envelope (`expectedMove.ts`)
 *  - Recent live `@forceOrder` tape
 *
 * Outputs directional magnet odds (upsidePullPct + downsidePullPct = 100),
 * regime classification, scenario + invalidation levels, confidence strictly clamped 35..82,
 * and a compact (<220 token) payload for the Socratic Tutor `inspect_derivatives_gravity` tool.
 */

import type { ExpectedMoveResult } from './expectedMove';
import type { ForceOrderEvent, LiqHeatmapResult, LiqMagnet, OiRegime } from './liqHeatmap';
import type { OptionsGexResult } from './optionsGex';
import { DERIBIT_OI_DELAY_NOTE } from './optionsGex';

export type DriverBias = 'UP' | 'DOWN' | 'NEUTRAL';

export interface DerivativesDriverItem {
  label: string;
  value: string;
  bias: DriverBias;
}

export interface DerivativesForecast {
  symbol: string;
  spotPrice: number;
  available: boolean;
  upsidePullPct: number;
  downsidePullPct: number;
  dominantSide: 'UPSIDE' | 'DOWNSIDE' | 'BALANCED';
  regimeLabel: string;
  primaryScenario: string;
  invalidationLevel: number | null;
  invalidationLabel: string;
  alternateScenario: string;
  confidencePct: number; // Strictly clamped 35..82
  drivers: {
    oiTrend: DerivativesDriverItem;
    liqImbalance: DerivativesDriverItem;
    dealerGamma: DerivativesDriverItem;
    fundingSkew: DerivativesDriverItem;
  };
  topUpperMagnets: LiqMagnet[];
  topLowerMagnets: LiqMagnet[];
  gexScope: 'DIRECT' | 'BTC_MACRO_SPILLOVER' | 'UNAVAILABLE';
  gammaRegime: 'POSITIVE_PIN' | 'NEGATIVE_ACCEL' | null;
  gammaFlip: number | null;
  callWall: number | null;
  putWall: number | null;
  maxPain: number | null;
  nextExpiryLabel: string | null;
  daysToExpiry: number | null;
  oiRegime: OiRegime;
  recentLiqCount: number;
  recentLiqLongUsd: number;
  recentLiqShortUsd: number;
  footnote: string;
}

export interface ComputeDerivativesForecastInput {
  symbol: string;
  spotPrice: number;
  liqHeatmap: LiqHeatmapResult | null;
  optionsGex: OptionsGexResult | null;
  fundingRate: number; // Decimal, e.g. 0.0001 = 0.01%
  expectedMove: ExpectedMoveResult | null;
  recentForceOrders?: readonly ForceOrderEvent[];
}

export interface CompactGravityTutorPayload {
  symbol: string;
  spot: number;
  upsidePct: number;
  downsidePct: number;
  confPct: number;
  regime: string;
  oiRegime: string;
  fundingPct: number;
  upperMagnets: Array<{ px: number; usdM: number; distPct: number }>;
  lowerMagnets: Array<{ px: number; usdM: number; distPct: number }>;
  gex: {
    scope: string;
    regime: string | null;
    flip: number | null;
    callWall: number | null;
    putWall: number | null;
    maxPain: number | null;
    dte: number | null;
  };
  primary: string;
  invalidation: number | null;
  note: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function fmtPrice(v: number | null): string {
  if (v === null || !Number.isFinite(v) || v <= 0) return '—';
  if (v >= 1000) return `$${Math.round(v).toLocaleString('en-US')}`;
  if (v >= 10) return `$${v.toFixed(2)}`;
  return `$${v.toFixed(4)}`;
}

function fmtCompactUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return '$0';
  if (usd >= 1e9) return `$${(usd / 1e9).toFixed(2)}B`;
  if (usd >= 1e6) return `$${(usd / 1e6).toFixed(1)}M`;
  if (usd >= 1e3) return `$${Math.round(usd / 1e3)}K`;
  return `$${Math.round(usd)}`;
}

function formatOiRegimeLabel(regime: OiRegime): string {
  switch (regime) {
    case 'FRESH_LONGS':
      return 'FRESH LONGS';
    case 'SHORT_COVERING':
      return 'SHORT COVER';
    case 'FRESH_SHORTS':
      return 'FRESH SHORTS';
    case 'LONG_FLUSH':
      return 'LONG FLUSH';
    default:
      return 'NEUTRAL';
  }
}

export function computeDerivativesForecast(
  input: ComputeDerivativesForecastInput
): DerivativesForecast {
  const {
    symbol,
    spotPrice,
    liqHeatmap,
    optionsGex,
    fundingRate,
    expectedMove,
    recentForceOrders = [],
  } = input;

  const hasLiq = Boolean(liqHeatmap && liqHeatmap.available && liqHeatmap.buckets.length > 0);
  const hasGex = Boolean(optionsGex && optionsGex.available);

  // Recent live force orders summary
  let recentLiqLongUsd = 0;
  let recentLiqShortUsd = 0;
  for (const evt of recentForceOrders) {
    if (evt.liquidatedSide === 'LONG') recentLiqLongUsd += evt.notionalUsd;
    else recentLiqShortUsd += evt.notionalUsd;
  }

  // 1. Liquidation gravity score within ±1W EM (or ±8% fallback) weighted by 1 / distancePct
  const emWindowPct =
    expectedMove && expectedMove.em1wPct > 0
      ? clamp(expectedMove.em1wPct, 2.5, 25)
      : 8.0;

  let weightedUpper = 0;
  let weightedLower = 0;
  if (hasLiq && liqHeatmap && spotPrice > 0) {
    for (const b of liqHeatmap.buckets) {
      if (b.estUsd <= 0) continue;
      const distPct = Math.abs(((b.priceMid - spotPrice) / spotPrice) * 100);
      if (distPct < 0.08 || distPct > emWindowPct) continue;
      const pull = b.estUsd / Math.max(0.35, distPct);
      if (b.priceMid > spotPrice) {
        weightedUpper += pull;
      } else {
        weightedLower += pull;
      }
    }
  }

  const totalWeightedLiq = weightedUpper + weightedLower;
  const liqScore =
    totalWeightedLiq > 0 ? clamp((weightedUpper - weightedLower) / totalWeightedLiq, -1, 1) : 0;

  // 2. Funding crowding skew (contrarian squeeze / flush fuel)
  // fundingRate is decimal (0.0001 = 0.01% = 1 bp per 8h)
  const fundingPct = Number.isFinite(fundingRate) ? fundingRate * 100 : 0;
  let fundingScore = 0;
  let fundingBias: DriverBias = 'NEUTRAL';
  if (fundingPct >= 0.025) {
    // Crowded longs => flush risk downside
    fundingScore = -clamp((fundingPct - 0.015) / 0.06, 0.15, 0.85);
    fundingBias = 'DOWN';
  } else if (fundingPct <= -0.008) {
    // Crowded shorts => squeeze fuel upside
    fundingScore = clamp((Math.abs(fundingPct) - 0.005) / 0.04, 0.15, 0.85);
    fundingBias = 'UP';
  }

  // 3. Options GEX structural pull (Call Wall vs Put Wall + Max Pain + Gamma Regime)
  let gexScore = 0;
  let gexBias: DriverBias = 'NEUTRAL';
  if (hasGex && optionsGex) {
    const refSpot = optionsGex.spotPrice > 0 ? optionsGex.spotPrice : spotPrice;
    const scopeWeight = optionsGex.scope === 'DIRECT' ? 1.0 : 0.45;
    if (refSpot > 0 && optionsGex.callWall && optionsGex.putWall) {
      const distToCall = Math.max(0.25, Math.abs(((optionsGex.callWall - refSpot) / refSpot) * 100));
      const distToPut = Math.max(0.25, Math.abs(((refSpot - optionsGex.putWall) / refSpot) * 100));
      const wallProximityBias = clamp((distToPut - distToCall) / (distToPut + distToCall), -1, 1);

      let pinPull = 0;
      if (optionsGex.gammaRegime === 'POSITIVE_PIN' && optionsGex.maxPain) {
        const painDeltaPct = ((optionsGex.maxPain - refSpot) / refSpot) * 100;
        pinPull = clamp(painDeltaPct / 6, -0.5, 0.5);
      }

      gexScore = clamp((wallProximityBias * 0.65 + pinPull * 0.35) * scopeWeight, -0.9, 0.9);
      if (gexScore > 0.12) gexBias = 'UP';
      else if (gexScore < -0.12) gexBias = 'DOWN';
    }
  }

  // 4. OI quadrant momentum contribution
  const oiRegime: OiRegime = hasLiq && liqHeatmap ? liqHeatmap.oiRegime : 'NEUTRAL';
  let oiScore = 0;
  let oiBias: DriverBias = 'NEUTRAL';
  if (oiRegime === 'FRESH_LONGS') {
    oiScore = 0.35;
    oiBias = 'UP';
  } else if (oiRegime === 'SHORT_COVERING') {
    oiScore = 0.2;
    oiBias = 'UP';
  } else if (oiRegime === 'FRESH_SHORTS') {
    oiScore = -0.35;
    oiBias = 'DOWN';
  } else if (oiRegime === 'LONG_FLUSH') {
    oiScore = -0.25;
    oiBias = 'DOWN';
  }

  // Weighted composite directional pull
  let compositeBias = 0;
  let totalWeight = 0;
  if (hasLiq) {
    compositeBias += liqScore * 0.48 + oiScore * 0.16;
    totalWeight += 0.64;
  }
  if (hasGex) {
    compositeBias += gexScore * 0.22;
    totalWeight += 0.22;
  }
  compositeBias += fundingScore * 0.14;
  totalWeight += 0.14;

  const normalizedBias = totalWeight > 0 ? clamp(compositeBias / totalWeight, -1, 1) : 0;

  // Negative gamma amplifies directional edge slightly; positive gamma dampens toward 50/50
  const gammaAmplifier =
    hasGex && optionsGex?.gammaRegime === 'NEGATIVE_ACCEL'
      ? 1.12
      : hasGex && optionsGex?.gammaRegime === 'POSITIVE_PIN'
        ? 0.88
        : 1.0;

  const upsidePullPct = Math.round(
    clamp(50 + normalizedBias * 34 * gammaAmplifier, 16, 84)
  );
  const downsidePullPct = 100 - upsidePullPct;
  const dominantSide: 'UPSIDE' | 'DOWNSIDE' | 'BALANCED' =
    upsidePullPct >= 54 ? 'UPSIDE' : downsidePullPct >= 54 ? 'DOWNSIDE' : 'BALANCED';

  // Regime headline
  let regimeLabel = 'DERIVATIVES FLOW · BALANCED';
  if (hasGex && optionsGex) {
    if (optionsGex.gammaRegime === 'NEGATIVE_ACCEL') {
      regimeLabel =
        dominantSide === 'UPSIDE'
          ? 'NEGATIVE GAMMA · SQUEEZE EXPANSION'
          : dominantSide === 'DOWNSIDE'
            ? 'NEGATIVE GAMMA · DOWNSIDE CASCADE'
            : 'NEGATIVE GAMMA · VOL EXPANSION';
    } else {
      regimeLabel =
        dominantSide === 'UPSIDE'
          ? 'POSITIVE GAMMA · CALL WALL MAGNET'
          : dominantSide === 'DOWNSIDE'
            ? 'POSITIVE GAMMA · PUT WALL SUPPORT'
            : 'POSITIVE GAMMA · MAX PAIN PIN';
    }
  } else if (hasLiq) {
    regimeLabel =
      dominantSide === 'UPSIDE'
        ? 'PERP LIQUIDITY · SHORT SQUEEZE PULL'
        : dominantSide === 'DOWNSIDE'
          ? 'PERP LIQUIDITY · LONG FLUSH PULL'
          : 'PERP LIQUIDITY · TWO-SIDED POCKETS';
  }

  // Confidence strictly clamped to [35, 82]
  const signs = [
    hasLiq ? Math.sign(liqScore) : 0,
    hasGex ? Math.sign(gexScore) : 0,
    Math.sign(fundingScore),
    Math.sign(oiScore),
  ].filter((s) => s !== 0);
  const netAlignment =
    signs.length > 0
      ? Math.abs(signs.reduce((a, b) => a + b, 0)) / signs.length
      : 0;
  const coverageBonus = (hasLiq ? 14 : 0) + (hasGex ? (optionsGex?.scope === 'DIRECT' ? 14 : 8) : 0);
  const rawConfidence =
    36 + coverageBonus + netAlignment * 16 + Math.abs(upsidePullPct - 50) * 0.45;
  const confidencePct = Math.round(clamp(rawConfidence, 35, 82));

  const topUpper = hasLiq && liqHeatmap ? liqHeatmap.upperMagnets.slice(0, 2) : [];
  const topLower = hasLiq && liqHeatmap ? liqHeatmap.lowerMagnets.slice(0, 2) : [];
  const primaryUpper = topUpper[0] ?? null;
  const primaryLower = topLower[0] ?? null;

  // Scenario & Invalidation synthesis
  let primaryScenario = 'Insufficient derivatives depth; monitor spot order-flow structure.';
  let invalidationLevel: number | null = null;
  let invalidationLabel = '—';
  let alternateScenario = 'Re-evaluate once OI and options depth hydrate.';

  if (hasLiq || hasGex) {
    if (dominantSide === 'UPSIDE') {
      const targetStr = primaryUpper
        ? `${fmtPrice(primaryUpper.price)} (${fmtCompactUsd(primaryUpper.estUsd)} short liq)`
        : optionsGex?.scope === 'DIRECT' && optionsGex.callWall
          ? `${fmtPrice(optionsGex.callWall)} Call Wall`
          : 'upper liquidity shelf';
      invalidationLevel =
        primaryLower?.price ??
        (optionsGex?.scope === 'DIRECT' ? optionsGex.gammaFlip ?? optionsGex.putWall : null);
      invalidationLabel = fmtPrice(invalidationLevel);
      primaryScenario = `Gravity leans upside (${upsidePullPct}%) toward ${targetStr}${
        optionsGex?.gammaRegime === 'NEGATIVE_ACCEL'
          ? ' with negative dealer gamma amplifying squeezes.'
          : ' while positive dealer gamma dampens overshoot.'
      }`;
      alternateScenario = `Losing ${invalidationLabel} flips pull toward lower long-liq cluster${
        primaryLower ? ` at ${fmtPrice(primaryLower.price)}` : ''
      }.`;
    } else if (dominantSide === 'DOWNSIDE') {
      const targetStr = primaryLower
        ? `${fmtPrice(primaryLower.price)} (${fmtCompactUsd(primaryLower.estUsd)} long liq)`
        : optionsGex?.scope === 'DIRECT' && optionsGex.putWall
          ? `${fmtPrice(optionsGex.putWall)} Put Wall`
          : 'lower liquidity pocket';
      invalidationLevel =
        primaryUpper?.price ??
        (optionsGex?.scope === 'DIRECT' ? optionsGex.gammaFlip ?? optionsGex.callWall : null);
      invalidationLabel = fmtPrice(invalidationLevel);
      primaryScenario = `Gravity leans downside (${downsidePullPct}%) toward ${targetStr}${
        optionsGex?.gammaRegime === 'NEGATIVE_ACCEL'
          ? ' as negative gamma accelerates stop cascades.'
          : ' into damped dealer support.'
      }`;
      alternateScenario = `Reclaiming ${invalidationLabel} squeezes resting shorts${
        primaryUpper ? ` into ${fmtPrice(primaryUpper.price)}` : ''
      }.`;
    } else {
      const pinTarget =
        optionsGex?.scope === 'DIRECT' && optionsGex.maxPain
          ? `Max Pain ${fmtPrice(optionsGex.maxPain)}`
          : 'current equilibrium';
      invalidationLevel =
        optionsGex?.scope === 'DIRECT'
          ? optionsGex.gammaFlip ?? primaryLower?.price ?? null
          : primaryLower?.price ?? null;
      invalidationLabel = fmtPrice(invalidationLevel);
      primaryScenario = `Balanced two-sided pull (${upsidePullPct}/${downsidePullPct}); expect mean reversion around ${pinTarget} until a wall breaks.`;
      alternateScenario = `Breakout beyond ${
        primaryUpper ? fmtPrice(primaryUpper.price) : 'upper wall'
      } or ${primaryLower ? fmtPrice(primaryLower.price) : 'lower wall'} unlocks trend follow-through.`;
    }
  }

  const liqBias: DriverBias = liqScore > 0.1 ? 'UP' : liqScore < -0.1 ? 'DOWN' : 'NEUTRAL';

  const drivers = {
    oiTrend: {
      label: 'OI Trend',
      value: hasLiq && liqHeatmap
        ? `${formatOiRegimeLabel(oiRegime)} (${liqHeatmap.oiDeltaPct >= 0 ? '+' : ''}${liqHeatmap.oiDeltaPct.toFixed(1)}%)`
        : 'N/A (Spot)',
      bias: oiBias,
    },
    liqImbalance: {
      label: 'Liq Imbalance',
      value: hasLiq && liqHeatmap
        ? `${fmtCompactUsd(liqHeatmap.totalUpperUsd)} ↑ / ${fmtCompactUsd(liqHeatmap.totalLowerUsd)} ↓`
        : 'No Futures OI',
      bias: liqBias,
    },
    dealerGamma: {
      label: 'Dealer Gamma',
      value: hasGex && optionsGex
        ? `${optionsGex.gammaRegime === 'POSITIVE_PIN' ? '+GEX PIN' : '-GEX ACCEL'}${
            optionsGex.scope === 'BTC_MACRO_SPILLOVER' ? ' (BTC)' : ''
          }`
        : 'Unavailable',
      bias: gexBias,
    },
    fundingSkew: {
      label: 'Funding Skew',
      value: `${fundingPct >= 0 ? '+' : ''}${fundingPct.toFixed(4)}%`,
      bias: fundingBias,
    },
  };

  const footnote =
    optionsGex?.scope === 'BTC_MACRO_SPILLOVER'
      ? `Options GEX reflects BTC macro spillover · ${DERIBIT_OI_DELAY_NOTE}.`
      : `${DERIBIT_OI_DELAY_NOTE}.`;

  return {
    symbol,
    spotPrice,
    available: hasLiq || hasGex,
    upsidePullPct,
    downsidePullPct,
    dominantSide,
    regimeLabel,
    primaryScenario,
    invalidationLevel,
    invalidationLabel,
    alternateScenario,
    confidencePct,
    drivers,
    topUpperMagnets: topUpper,
    topLowerMagnets: topLower,
    gexScope: hasGex && optionsGex ? optionsGex.scope : 'UNAVAILABLE',
    gammaRegime: hasGex && optionsGex ? optionsGex.gammaRegime : null,
    gammaFlip: hasGex && optionsGex ? optionsGex.gammaFlip : null,
    callWall: hasGex && optionsGex ? optionsGex.callWall : null,
    putWall: hasGex && optionsGex ? optionsGex.putWall : null,
    maxPain: hasGex && optionsGex ? optionsGex.maxPain : null,
    nextExpiryLabel: hasGex && optionsGex ? optionsGex.nextExpiryLabel : null,
    daysToExpiry: hasGex && optionsGex ? optionsGex.daysToExpiry : null,
    oiRegime,
    recentLiqCount: recentForceOrders.length,
    recentLiqLongUsd: Math.round(recentLiqLongUsd),
    recentLiqShortUsd: Math.round(recentLiqShortUsd),
    footnote,
  };
}

/**
 * Formats the active Gravity Forecast into a compact (<220 token) JSON object
 * for the Socratic Tutor `inspect_derivatives_gravity` function response.
 */
export function formatGravityForTutorTool(
  forecast: DerivativesForecast,
  fundingRate: number
): CompactGravityTutorPayload {
  return {
    symbol: forecast.symbol,
    spot: forecast.spotPrice,
    upsidePct: forecast.upsidePullPct,
    downsidePct: forecast.downsidePullPct,
    confPct: forecast.confidencePct,
    regime: forecast.regimeLabel,
    oiRegime: forecast.oiRegime,
    fundingPct: Number((fundingRate * 100).toFixed(4)),
    upperMagnets: forecast.topUpperMagnets.slice(0, 2).map((m) => ({
      px: m.price,
      usdM: Number((m.estUsd / 1e6).toFixed(2)),
      distPct: m.distancePct,
    })),
    lowerMagnets: forecast.topLowerMagnets.slice(0, 2).map((m) => ({
      px: m.price,
      usdM: Number((m.estUsd / 1e6).toFixed(2)),
      distPct: m.distancePct,
    })),
    gex: {
      scope: forecast.gexScope,
      regime: forecast.gammaRegime,
      flip: forecast.gammaFlip,
      callWall: forecast.callWall,
      putWall: forecast.putWall,
      maxPain: forecast.maxPain,
      dte: forecast.daysToExpiry,
    },
    primary: forecast.primaryScenario.slice(0, 140),
    invalidation: forecast.invalidationLevel,
    note: 'Deribit OI has 8h exchange delay',
  };
}
