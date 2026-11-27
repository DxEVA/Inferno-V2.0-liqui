import type { DashboardSnapshot, PillarData, RatioRowData, SemanticTone } from '../types/liquidity';

export const COLORS = {
  bg: '#090A0D',
  surface: '#111318',
  border: '#1D2028',
  coreRing: '#262B36',
  inflow: '#10B981',
  outflow: '#F43F5E',
  gold: '#D4A853',
  textPrimary: '#F4F5F7',
  textMuted: '#717684',
} as const;

export const MAX_Z_SCALE = 3.0;

export function getToneFromZScore(zScore: number): SemanticTone {
  if (zScore > 0.05) return 'inflow';
  if (zScore < -0.05) return 'outflow';
  return 'neutral';
}

export function getAccentHex(tone: SemanticTone): string {
  if (tone === 'inflow') return COLORS.inflow;
  if (tone === 'outflow') return COLORS.outflow;
  return COLORS.gold;
}

export function formatZScore(zScore: number): string {
  const sign = zScore > 0 ? '+' : zScore < 0 ? '-' : '';
  return `${sign}${Math.abs(zScore).toFixed(2)}σ`;
}

export function formatNumericValue(
  value: number,
  prefix: string,
  decimals: number,
  suffix: string
): string {
  const absFormatted = Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const sign = value < 0 ? '-' : '';
  return `${sign}${prefix}${absFormatted}${suffix}`;
}

export interface BalanceBarGeometry {
  leftPct: number;
  widthPct: number;
  direction: 'right' | 'left' | 'none';
  tone: SemanticTone;
}

/**
 * Computes exact center-zero bar geometry where 50% is zero.
 * Positive Z extends right from 50%; negative Z extends left toward 0%.
 */
export function computeBalanceBar(zScore: number, maxZ: number = MAX_Z_SCALE): BalanceBarGeometry {
  const clamped = Math.max(-maxZ, Math.min(maxZ, zScore));
  const halfWidthPct = (Math.abs(clamped) / maxZ) * 50;

  if (Math.abs(clamped) < 0.02) {
    return {
      leftPct: 50,
      widthPct: 0,
      direction: 'none',
      tone: 'neutral',
    };
  }

  if (clamped > 0) {
    return {
      leftPct: 50,
      widthPct: Number(halfWidthPct.toFixed(2)),
      direction: 'right',
      tone: 'inflow',
    };
  }

  return {
    leftPct: Number((50 - halfWidthPct).toFixed(2)),
    widthPct: Number(halfWidthPct.toFixed(2)),
    direction: 'left',
    tone: 'outflow',
  };
}

/**
 * Applies a deterministic Flow Surge multiplier when the Settings modal toggle is active.
 */
export function applySurgeTransform(
  snapshot: DashboardSnapshot,
  surgeEnabled: boolean
): DashboardSnapshot {
  if (!surgeEnabled) {
    return snapshot;
  }

  const surgePillars: PillarData[] = snapshot.pillars.map((pillar) => {
    if (pillar.side === 'core') {
      return {
        ...pillar,
        zScore: Number((pillar.zScore * 1.45).toFixed(2)),
        priceDisplay: '$6.24T',
        rawPrice: 6.24,
      };
    }

    const boost = pillar.id === 'crypto' ? 1.38 : pillar.id === 'usd-cash' ? 1.48 : 1.34;
    const nextZ = Number(
      Math.max(-3.0, Math.min(3.0, pillar.zScore * boost)).toFixed(2)
    );
    const priceDrift =
      pillar.zScore >= 0 ? 1 + 0.0085 * Math.abs(pillar.zScore) : 1 - 0.004 * Math.abs(pillar.zScore);
    const nextRaw = pillar.rawPrice > 0 ? pillar.rawPrice * priceDrift : pillar.rawPrice;
    const nextPriceDisplay =
      pillar.rawPrice > 0
        ? formatNumericValue(nextRaw, pillar.pricePrefix, pillar.priceDecimals, pillar.priceSuffix)
        : pillar.priceDisplay;

    return {
      ...pillar,
      zScore: nextZ,
      rawPrice: nextRaw,
      priceDisplay: nextPriceDisplay,
    };
  });

  const surgeRatios: RatioRowData[] = snapshot.ratios.map((row) => {
    const nextZ = Number(Math.max(-3.0, Math.min(3.0, row.zScore * 1.32)).toFixed(2));
    const nextRaw = row.rawValue * (1 + (row.zScore >= 0 ? 0.011 : -0.008));
    return {
      ...row,
      zScore: nextZ,
      rawValue: nextRaw,
      valueDisplay: formatNumericValue(nextRaw, row.valuePrefix, row.valueDecimals, row.valueSuffix),
    };
  });

  return {
    ...snapshot,
    regimeLabel: 'Stage 2 · Accelerated Expansion (Surge)',
    coreLiquidityDisplay: '$6.24T',
    coreLiquidityRaw: 6.24,
    macroStrip: snapshot.macroStrip.map((item) =>
      item.id === 'fed-liq'
        ? { ...item, value: '$6.24T', delta: '+2.3%', tone: 'inflow' }
        : item.id === 'stablecoins'
          ? { ...item, value: '$216.1B', delta: '+$3.4B', tone: 'inflow' }
          : item
    ),
    pillars: surgePillars,
    ratios: surgeRatios,
  };
}
