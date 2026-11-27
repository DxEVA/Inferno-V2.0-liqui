export type Timeframe = '15M' | '4H' | '1D' | '1W';

export type PillarId =
  | 'usd-cash'
  | 'sovereign-bonds'
  | 'net-liquidity-core'
  | 'equities'
  | 'gold'
  | 'ind-metals'
  | 'crypto';

export type PillarFlowMode = 'LIVE_24_7' | 'FINNHUB_LIVE' | 'MACRO_AMBIENT';

export type PillarSide = 'left' | 'core' | 'right';

export type SemanticTone = 'inflow' | 'outflow' | 'neutral';

export type TrailContrast = 'subtle' | 'standard' | 'crisp';

export type TelemetryTabId = 'btc-gold-cvd' | 'dxy-us10y' | 'economic-calendar';

export interface MacroMetric {
  id: string;
  label: string;
  value: string;
  delta: string;
  tone: SemanticTone;
}

export interface PillarDriver {
  label: string;
  value: string;
  tone: SemanticTone;
}

export interface PillarData {
  id: PillarId;
  side: PillarSide;
  name: string;
  instrumentLabel: string;
  priceDisplay: string;
  rawPrice: number;
  pricePrefix: string;
  priceDecimals: number;
  priceSuffix: string;
  zScore: number;
  changePct: string;
  flowSharePct: number;
  feedSource: string;
  flowMode?: PillarFlowMode;
  summary: string;
  drivers: PillarDriver[];
}

export interface RatioRowData {
  id: string;
  tier: 'tier1' | 'tier2';
  pair: string;
  descriptor: string;
  valueDisplay: string;
  rawValue: number;
  valuePrefix: string;
  valueDecimals: number;
  valueSuffix: string;
  zScore: number;
  deltaDisplay: string;
  linkedPillarId: PillarId;
}

export interface DashboardSnapshot {
  timeframe: Timeframe;
  regimeLabel: string;
  coreLiquidityDisplay: string;
  coreLiquidityRaw: number;
  macroStrip: MacroMetric[];
  pillars: PillarData[];
  ratios: RatioRowData[];
}
