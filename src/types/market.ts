import type { PillarId, SemanticTone } from './liquidity';

export type FreshnessTier =
  | 'LIVE_TICK'
  | 'DELAYED_15M'
  | 'DAILY_OFFICIAL'
  | 'WEEKLY_OFFICIAL'
  | 'BASELINE_SIM'
  | 'DEGRADED';

export type Tier1AllowedFreshness = 'LIVE_TICK' | 'DEGRADED' | 'BASELINE_SIM';
export type Tier2AllowedFreshness = 'DELAYED_15M' | 'BASELINE_SIM' | 'DEGRADED';

export interface ClockedQuote<TFreshness extends FreshnessTier = FreshnessTier> {
  symbol: string;
  price: number;
  changePct: number;
  updatedAt: number;
  freshness: TFreshness;
}

export interface CvdRingPoint {
  time: number; // Unix timestamp in seconds (strictly ascending)
  btcCvdUsd: number;
  paxgCvdUsd: number;
}

export interface Tier1LiveSnapshot {
  freshness: Tier1AllowedFreshness;
  connected: boolean;
  lastTickAt: number;
  btc: ClockedQuote<Tier1AllowedFreshness>;
  eth: ClockedQuote<Tier1AllowedFreshness>;
  paxg: ClockedQuote<Tier1AllowedFreshness>;
  btcFundingRate: number; // decimal e.g. 0.000142 => +0.0142%
  ethFundingRate: number;
  btcCvd1sUsd: number; // latest 1s net delta
  btcCvdSessionUsd: number; // cumulative rolling CVD
  paxgCvd1sUsd: number;
  paxgCvdSessionUsd: number;
  cvdHistory: CvdRingPoint[];
  btcPriceZScore: number;
  paxgPriceZScore: number;
  ratios: {
    btcPaxg: { value: number; zScore: number; deltaPct: number };
    ethBtc: { value: number; zScore: number; deltaPct: number };
    btcFundingCvd: { valuePct: number; zScore: number; cvdDisplay: string };
  };
}

export interface Tier2SymbolSet {
  SPY: ClockedQuote<Tier2AllowedFreshness>;
  QQQ: ClockedQuote<Tier2AllowedFreshness>;
  TLT: ClockedQuote<Tier2AllowedFreshness>;
  GLD: ClockedQuote<Tier2AllowedFreshness>;
  CPER: ClockedQuote<Tier2AllowedFreshness>;
  SLV: ClockedQuote<Tier2AllowedFreshness>;
  HYG: ClockedQuote<Tier2AllowedFreshness>;
  LQD: ClockedQuote<Tier2AllowedFreshness>;
  UUP: ClockedQuote<Tier2AllowedFreshness>;
  DXY: ClockedQuote<Tier2AllowedFreshness>;
  US10Y_2Y: ClockedQuote<Tier2AllowedFreshness>;
}

export interface Tier2MacroSnapshot {
  freshness: Tier2AllowedFreshness;
  sourceMode: 'proxy' | 'token' | 'baseline';
  updatedAt: number;
  quotes: Tier2SymbolSet;
  pillarZScores: {
    'usd-cash': number;
    'sovereign-bonds': number;
    equities: number;
    gold: number;
    'ind-metals': number;
  };
  ratios: {
    spyTlt: { value: number; zScore: number; deltaPct: number };
    cperGld: { value: number; zScore: number; deltaPct: number };
    hygLqd: { value: number; zScore: number; deltaPct: number };
  };
}

export interface OfficialMacroItem {
  valueBillions: number;
  deltaBillions: number;
  recordDate: string;
  freshness: FreshnessTier;
}

export interface OfficialMacroSnapshot {
  fedNetLiqTrillions: number;
  fedNetLiqDeltaPct: number;
  fedNetLiqFreshness: FreshnessTier;
  tga: OfficialMacroItem;
  stablecoins: OfficialMacroItem;
  fetchedAt: number;
  fromCache: boolean;
}

export type OrderPrintSide = 'BUY' | 'SELL';

export interface OrderFlowPrint {
  id: string;
  pillarId: Exclude<PillarId, 'net-liquidity-core'>;
  symbol: string;
  displayTicker: string;
  side: OrderPrintSide;
  price: number;
  qty: number;
  notionalUsd: number;
  timestamp: number;
  source: 'BINANCE' | 'FINNHUB' | 'TEST_BURST';
  isPacket?: boolean;
}

export interface WhalePrintEvent {
  id: string;
  pillarId: Exclude<PillarId, 'net-liquidity-core'>;
  symbol: string;
  displayTicker: string;
  side: OrderPrintSide;
  price: number;
  notionalUsd: number;
  timestamp: number;
  source: 'BINANCE' | 'FINNHUB' | 'TEST_BURST';
}

export interface WhaleThresholds {
  crypto: number;
  gold: number;
  equitiesBonds: number;
  indMetals: number;
}

export const DEFAULT_WHALE_THRESHOLDS: WhaleThresholds = {
  crypto: 100_000,
  gold: 25_000,
  equitiesBonds: 250_000,
  indMetals: 50_000,
};

export function getWhaleThresholdForPillar(
  pillarId: Exclude<PillarId, 'net-liquidity-core'>,
  thresholds: WhaleThresholds
): number {
  switch (pillarId) {
    case 'crypto':
      return thresholds.crypto;
    case 'gold':
      return thresholds.gold;
    case 'ind-metals':
      return thresholds.indMetals;
    case 'equities':
    case 'sovereign-bonds':
    case 'usd-cash':
      return thresholds.equitiesBonds;
  }
}

export interface FlowBurstImpulse {
  pillarId: Extract<PillarId, 'crypto' | 'gold' | 'equities' | 'ind-metals'>;
  tone: Exclude<SemanticTone, 'neutral'>;
  intensity: number; // 0.35..1.0
  particleCount: number; // 4..18
  notionalUsd: number;
  symbol: string;
  timestamp: number;
}

/**
 * Runtime Same-Clock Rule assertions.
 * Tier-1 ratios MUST ONLY compute from LIVE_TICK (or degraded/baseline fallback of the same stream)
 * and NEVER mix DELAYED_15M TradFi quotes.
 */
export function assertTier1Clock(quotes: Array<{ symbol: string; freshness: FreshnessTier }>): void {
  for (const q of quotes) {
    if (
      q.freshness === 'DELAYED_15M' ||
      q.freshness === 'DAILY_OFFICIAL' ||
      q.freshness === 'WEEKLY_OFFICIAL'
    ) {
      throw new Error(
        `Same-Clock Rule violation: Tier-1 ratio cannot use ${q.freshness} asset (${q.symbol})`
      );
    }
  }
}

/**
 * Runtime Same-Clock Rule assertions.
 * Tier-2 ratios MUST ONLY compute from DELAYED_15M or BASELINE_SIM TradFi quotes
 * and NEVER mix LIVE_TICK Binance quotes.
 */
export function assertTier2Clock(quotes: Array<{ symbol: string; freshness: FreshnessTier }>): void {
  for (const q of quotes) {
    if (q.freshness === 'LIVE_TICK') {
      throw new Error(
        `Same-Clock Rule violation: Tier-2 ratio cannot use LIVE_TICK asset (${q.symbol})`
      );
    }
  }
}

export function clampZScore(z: number, limit: number = 3.0): number {
  if (!Number.isFinite(z)) return 0;
  return Number(Math.max(-limit, Math.min(limit, z)).toFixed(2));
}

export function computeVolNormalizedZScore(
  currentValue: number,
  baselineMean: number,
  baselineStdDev: number
): number {
  if (!Number.isFinite(currentValue) || !Number.isFinite(baselineStdDev) || baselineStdDev <= 0) {
    return 0;
  }
  return clampZScore((currentValue - baselineMean) / baselineStdDev);
}
