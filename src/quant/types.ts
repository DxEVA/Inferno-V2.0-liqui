/**
 * Canonical types for the Inferno V2.0 Quantitative Engine.
 */

import type { CraneState, CraneStrikeEvaluation } from './infernoCore';

export type InfernoSymbol = string;

export type InfernoInterval = '1m' | '5m' | '15m' | '1h' | '4h';

export type HtfInterval = '15m' | '1h' | '4h' | '1d';

export type TradeDirection = 'LONG' | 'SHORT';

export interface Candle {
  openTime: number; // Unix timestamp in ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Index 9 from Binance klines: Taker buy base asset volume */
  takerBuyVolume?: number;
  closeTime: number; // Unix timestamp in ms
  isClosed: boolean;
}

export interface OrderBookLevel {
  price: number;
  quantity: number;
  notionalUsd: number;
}

export interface OrderBookSnapshot {
  symbol: InfernoSymbol;
  updatedAt: number;
  bestBid: number;
  bestAsk: number;
  spreadUsd: number;
  spreadBps: number;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  totalBidNotionalUsd: number;
  totalAskNotionalUsd: number;
  /** (bidNotional - askNotional) / (bidNotional + askNotional) in [-1, 1] */
  imbalance: number;
  largestBidWall: OrderBookLevel | null;
  largestAskWall: OrderBookLevel | null;
}

export type HurstRegime =
  | 'PERSISTENT_TREND'
  | 'MEAN_REVERTING'
  | 'RANDOM_WALK_VETO';

export interface HurstLagPoint {
  lag: number;
  rescaledRange: number;
  logLag: number;
  logRs: number;
}

export interface HurstResult {
  hurst: number;
  regime: HurstRegime;
  rSquared: number;
  sampleSize: number;
  lagPoints: HurstLagPoint[];
}

export interface DualHurstResult {
  asset: HurstResult;
  btcPaxgRatio: HurstResult;
}

export type GannAngleType = 'CARDINAL' | 'ORDINAL';

export interface GannLevel {
  angle: 45 | 90 | 135 | 180 | 225 | 270 | 315 | 360;
  direction: '+' | '-';
  type: GannAngleType;
  price: number;
  distancePct: number;
  isConfluence: boolean;
}

export interface GannResult {
  pivotPrice: number;
  pivotType: 'SWING_HIGH' | 'SWING_LOW';
  pivotIndex: number;
  pivotTime: number;
  currentPrice: number;
  confluenceThresholdPct: number;
  levels: GannLevel[];
  activeConfluences: GannLevel[];
}

export type OrderBlockDirection = 'BULLISH' | 'BEARISH';

export type OrderBlockStatus =
  | 'UNMITIGATED'
  | 'PARTIAL'
  | 'MITIGATED'
  | 'INVALIDATED';

export interface OrderBlock {
  id: string;
  direction: OrderBlockDirection;
  candleIndex: number;
  openTime: number;
  high: number;
  low: number;
  midpoint: number;
  fvgHigh: number;
  fvgLow: number;
  displacementRange: number;
  atrAtFormation: number;
  displacementAtrMultiple: number;
  status: OrderBlockStatus;
  mitigationPct: number; // 0..100
  statusChangedAtIndex: number | null;
}

export interface OrderBlocksResult {
  atr14: number;
  atrSeries: number[];
  blocks: OrderBlock[];
  activeUnmitigated: OrderBlock[];
}

export interface VolumeProfileBin {
  index: number;
  low: number;
  high: number;
  midpoint: number;
  volume: number;
  sharePct: number;
  inValueArea: boolean;
}

export interface VolumeProfileResult {
  binCount: number;
  minPrice: number;
  maxPrice: number;
  binSize: number;
  totalVolume: number;
  poc: number;
  pocBinIndex: number;
  vah: number;
  val: number;
  valueAreaVolumePct: number;
  bins: VolumeProfileBin[];
  hvns?: number[];
  lvns?: number[];
}

export type GateStatus = 'PASS' | 'WARN' | 'VETO' | 'BLOCKED';

export interface GateEvaluation {
  gate: 0 | 1 | 2 | 3 | 4 | 5;
  name: string;
  status: GateStatus;
  reason: string;
  metrics: Record<string, number | string | boolean | null>;
}

export interface RiskGeometry {
  direction: TradeDirection;
  entryPrice: number;
  stopLoss: number;
  stopBasis: string;
  targetPrice: number;
  targetBasis: string;
  riskUsd: number;
  rewardUsd: number;
  riskPct: number;
  rewardPct: number;
  rrRatio: number;
  gate0SizeMultiplier: number;
  effectiveRiskBudgetPct: number;
}

export interface CraneStrikeInput {
  symbol: InfernoSymbol;
  interval: InfernoInterval;
  htfInterval?: HtfInterval;
  direction: TradeDirection;
  currentPrice: number;
  // Dual HTF / LTF candle feeds with Binance index-9 takerBuyVolume
  htfCandles?: Candle[];
  ltfCandles?: Candle[];
  // Gate 0: Bridged from Lens 1 Liquidity Radar
  macroRegimeLabel: string;
  fedNetLiqDeltaPct: number;
  assetZScore: number;
  // Gate 1: Fractal Regime
  dualHurst: DualHurstResult;
  // Gate 2: Structure
  orderBlocks: OrderBlocksResult;
  volumeProfile: VolumeProfileResult;
  gann: GannResult;
  // Gate 3: Derivatives (Live Binance Perp)
  fundingRate: number; // decimal per 8h, e.g. 0.00014
  markSpotBasisPct: number; // e.g. 0.04 => +0.04%
  fundingRateZScore?: number;
  oiDeltaFlushPct?: number;
  // Gate 4: Micro-Absorption
  cvd1sUsd: number;
  orderBook: OrderBookSnapshot | null;
}

export interface CraneStrikeResult {
  symbol: InfernoSymbol;
  interval: InfernoInterval;
  htfInterval: HtfInterval;
  direction: TradeDirection;
  verdict: 'EXECUTE' | 'EXECUTE_THROTTLED' | 'VETOED';
  craneState: CraneState;
  craneScore: number;
  craneVetoReason: string | null;
  coreEvaluation: CraneStrikeEvaluation;
  vetoedByGate: number | null;
  sizeMultiplier: number;
  gates: [
    GateEvaluation,
    GateEvaluation,
    GateEvaluation,
    GateEvaluation,
    GateEvaluation,
    GateEvaluation,
  ];
  riskGeometry: RiskGeometry | null;
  evaluatedAt: number;
}
