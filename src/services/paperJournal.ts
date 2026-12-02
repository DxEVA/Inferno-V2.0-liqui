import type {
  CraneStrikeResult,
  DualHurstResult,
  GannResult,
  GateStatus,
  InfernoInterval,
  InfernoSymbol,
  OrderBlocksResult,
  OrderBookSnapshot,
  TradeDirection,
  VolumeProfileResult,
} from '../quant/types';

import { computeRMultiple } from '../quant/backtestEngine';
import { getSectorForSymbol } from './cryptoSectorFlow';
import {
  normalizeConditionSnapshot,
  type TradeConditionSnapshot,
} from './tradeMemory';

export type PaperOrderType = 'LIMIT_MAKER' | 'MARKET_TAKER' | 'STOP_LIMIT';
export type TrailingStopMode = 'OFF' | 'PCT' | 'VOL_2N';
export type ExecutionClass = 'DISCIPLINED' | 'DISCRETIONARY_OVERRIDE';
export type TradePlaybook =
  | 'Crane Strike'
  | 'Turtle Sys 2'
  | 'Rebalance'
  | 'Discretionary Override';

export function resolveTradeSector(symbol: string): string {
  return getSectorForSymbol(symbol)?.name ?? 'Other';
}

export function resolveTradePlaybook(
  executionClass: ExecutionClass,
  explicitPlaybook?: TradePlaybook
): TradePlaybook {
  if (executionClass === 'DISCRETIONARY_OVERRIDE') {
    return 'Discretionary Override';
  }
  return explicitPlaybook ?? 'Crane Strike';
}

export interface GateAuditItem {
  gate: number;
  name: string;
  status: GateStatus;
  reason: string;
}

export interface GateAuditSnapshot {
  capturedAt: number;
  symbol: InfernoSymbol;
  interval: InfernoInterval;
  direction: TradeDirection;
  macroRegimeLabel: string;
  assetZScore: number;
  hurstAsset: number | null;
  hurstRegime: string;
  nearestObDistPct: number | null;
  vpPoc: number | null;
  vpVah: number | null;
  vpVal: number | null;
  gannConfluence: string | null;
  fundingRate: number;
  cvd1sUsd: number;
  rrRatio: number | null;
  verdict: 'EXECUTE' | 'EXECUTE_THROTTLED' | 'VETOED' | 'UNAVAILABLE';
  vetoedByGate: number | null;
  gates: GateAuditItem[];
}

export interface PaperLot {
  id: string;
  campaignId?: string;
  symbol: InfernoSymbol;
  side: TradeDirection;
  initialQty: number;
  remainingQty: number;
  entryPrice: number;
  entryTimestamp: number;
  stopLoss: number | null;
  initialStopLoss?: number | null;
  takeProfit: number | null;
  orderType: PaperOrderType;
  entryFeeUsd: number;
  entrySlippageUsd: number;
  executionClass: ExecutionClass;
  sector?: string;
  playbook?: TradePlaybook;
  auditSnapshot: GateAuditSnapshot;
  conditionSnapshot?: TradeConditionSnapshot;
  trailingMode?: TrailingStopMode;
  trailingPct?: number;
  trailingAnchorPrice?: number;
  trailingStopPrice?: number | null;
}

export interface PendingStopLimitOrder {
  id: string;
  symbol: InfernoSymbol;
  side: TradeDirection;
  qty: number;
  stopTriggerPrice: number;
  limitPrice: number;
  triggerDirection: 'ABOVE' | 'BELOW';
  stopLoss: number | null;
  takeProfit: number | null;
  executionClass: ExecutionClass;
  sector?: string;
  playbook?: TradePlaybook;
  auditSnapshot: GateAuditSnapshot;
  conditionSnapshot?: TradeConditionSnapshot;
  createdAt: number;
}

export interface ClosedFifoTrade {
  id: string;
  lotId: string;
  campaignId?: string;
  symbol: InfernoSymbol;
  side: TradeDirection;
  qty: number;
  entryPrice: number;
  exitPrice: number;
  initialStopLoss?: number | null;
  grossPnlUsd: number;
  feeUsd: number;
  slippageUsd: number;
  netPnlUsd: number;
  grossR?: number | null;
  netR?: number | null;
  feeDragR?: number | null;
  openedAt: number;
  closedAt: number;
  entryOrderType: PaperOrderType;
  exitOrderType: PaperOrderType;
  executionClass: ExecutionClass;
  sector?: string;
  playbook?: TradePlaybook;
  auditSnapshot: GateAuditSnapshot;
  conditionSnapshot?: TradeConditionSnapshot;
}

export interface PaperFillRecord {
  id: string;
  campaignId?: string;
  timestamp: number;
  symbol: InfernoSymbol;
  side: TradeDirection;
  action: 'OPEN' | 'SCALE_IN' | 'PARTIAL_CLOSE' | 'CLOSE' | 'REVERSAL';
  qty: number;
  fillPrice: number;
  notionalUsd: number;
  orderType: PaperOrderType;
  feeUsd: number;
  slippageUsd: number;
  realizedPnlUsd: number;
  executionClass: ExecutionClass;
  sector?: string;
  playbook?: TradePlaybook;
  auditSnapshot: GateAuditSnapshot;
}

export interface PaperJournalConfig {
  initialEquityUsd: number;
  makerFeeBps: number;
  takerFeeBps: number;
  defaultRiskPct: number;
}

export interface PaperJournalState {
  config: PaperJournalConfig;
  realizedPnlUsd: number;
  totalFeesPaidUsd: number;
  totalSlippagePaidUsd: number;
  openLots: PaperLot[];
  pendingOrders?: PendingStopLimitOrder[];
  closedTrades: ClosedFifoTrade[];
  fills: PaperFillRecord[];
}

export interface FrictionEstimate {
  fillPrice: number;
  midPrice: number;
  halfSpreadUsd: number;
  halfSpreadBps: number;
  feeBps: number;
  notionalUsd: number;
  feeUsd: number;
  slippageUsd: number;
  totalFrictionUsd: number;
}

export interface SubmitPaperOrderInput {
  symbol: InfernoSymbol;
  side: TradeDirection;
  qty: number;
  orderType: PaperOrderType;
  referencePrice: number;
  orderBook: OrderBookSnapshot | null;
  stopLoss: number | null;
  takeProfit: number | null;
  executionClass: ExecutionClass;
  playbook?: TradePlaybook;
  auditSnapshot: GateAuditSnapshot;
  conditionSnapshot?: Partial<TradeConditionSnapshot>;
  timestamp?: number;
}

export interface DisciplineAnalytics {
  disciplinedPnlUsd: number;
  overridePnlUsd: number;
  disciplinedCount: number;
  overrideCount: number;
  totalClosedCount: number;
  winRatePct: number;
  profitFactor: number | null;
  totalFeeUsd: number;
  totalSlippageUsd: number;
  totalDragUsd: number;
  totalGrossR: number;
  totalNetR: number;
  maxDrawdownR: number;
  topTradeOutlierPct: number;
  totalFeeDragR: number;
  rScoredCount: number;
}

export const PAPER_JOURNAL_STORAGE_KEY = 'liquidity_radar_paper_journal_v1';

export const DEFAULT_PAPER_CONFIG: PaperJournalConfig = {
  initialEquityUsd: 100_000,
  makerFeeBps: 2,
  takerFeeBps: 5,
  defaultRiskPct: 1.0,
};

let seqCounter = 0;

function generateId(prefix: string, ts: number): string {
  seqCounter = (seqCounter + 1) % 10000;
  return `${prefix}-${ts.toString(36)}-${seqCounter.toString(36)}`;
}

export function createInitialPaperJournalState(
  initialEquityUsd: number = DEFAULT_PAPER_CONFIG.initialEquityUsd
): PaperJournalState {
  const safeEquity =
    Number.isFinite(initialEquityUsd) && initialEquityUsd >= 100
      ? Math.round(initialEquityUsd)
      : DEFAULT_PAPER_CONFIG.initialEquityUsd;

  return {
    config: {
      ...DEFAULT_PAPER_CONFIG,
      initialEquityUsd: safeEquity,
    },
    realizedPnlUsd: 0,
    totalFeesPaidUsd: 0,
    totalSlippagePaidUsd: 0,
    openLots: [],
    pendingOrders: [],
    closedTrades: [],
    fills: [],
  };
}

export function loadPaperJournalState(): PaperJournalState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createInitialPaperJournalState();
  }
  try {
    const raw = window.localStorage.getItem(PAPER_JOURNAL_STORAGE_KEY);
    if (!raw) return createInitialPaperJournalState();
    const parsed = JSON.parse(raw) as Partial<PaperJournalState>;
    if (!parsed || typeof parsed !== 'object' || !parsed.config) {
      return createInitialPaperJournalState();
    }
    return {
      config: {
        initialEquityUsd:
          Number.isFinite(parsed.config.initialEquityUsd) &&
          parsed.config.initialEquityUsd >= 100
            ? parsed.config.initialEquityUsd
            : DEFAULT_PAPER_CONFIG.initialEquityUsd,
        makerFeeBps: Number.isFinite(parsed.config.makerFeeBps)
          ? parsed.config.makerFeeBps
          : DEFAULT_PAPER_CONFIG.makerFeeBps,
        takerFeeBps: Number.isFinite(parsed.config.takerFeeBps)
          ? parsed.config.takerFeeBps
          : DEFAULT_PAPER_CONFIG.takerFeeBps,
        defaultRiskPct: Number.isFinite(parsed.config.defaultRiskPct)
          ? parsed.config.defaultRiskPct
          : DEFAULT_PAPER_CONFIG.defaultRiskPct,
      },
      realizedPnlUsd: Number.isFinite(parsed.realizedPnlUsd) ? parsed.realizedPnlUsd! : 0,
      totalFeesPaidUsd: Number.isFinite(parsed.totalFeesPaidUsd)
        ? parsed.totalFeesPaidUsd!
        : 0,
      totalSlippagePaidUsd: Number.isFinite(parsed.totalSlippagePaidUsd)
        ? parsed.totalSlippagePaidUsd!
        : 0,
      openLots: Array.isArray(parsed.openLots)
        ? parsed.openLots.map((lot) => ({
            ...lot,
            campaignId: lot.campaignId || `CMP-LEGACY-${lot.symbol}-${lot.side}`,
            sector: lot.sector || resolveTradeSector(lot.symbol),
            playbook: lot.playbook || resolveTradePlaybook(lot.executionClass),
            conditionSnapshot: normalizeConditionSnapshot(lot.conditionSnapshot, {
              symbol: lot.symbol,
              direction: lot.side,
              wasOverride: lot.executionClass === 'DISCRETIONARY_OVERRIDE',
              auditSnapshot: lot.auditSnapshot,
            }),
          }))
        : [],
      pendingOrders: Array.isArray(parsed.pendingOrders)
        ? parsed.pendingOrders.map((ord) => ({
            ...ord,
            sector: ord.sector || resolveTradeSector(ord.symbol),
            playbook: ord.playbook || resolveTradePlaybook(ord.executionClass),
            conditionSnapshot: normalizeConditionSnapshot(ord.conditionSnapshot, {
              symbol: ord.symbol,
              direction: ord.side,
              wasOverride: ord.executionClass === 'DISCRETIONARY_OVERRIDE',
              auditSnapshot: ord.auditSnapshot,
            }),
          }))
        : [],
      closedTrades: Array.isArray(parsed.closedTrades)
        ? parsed.closedTrades.map((tr) => ({
            ...tr,
            campaignId: tr.campaignId || `CMP-TRD-${tr.lotId || tr.id}`,
            sector: tr.sector || resolveTradeSector(tr.symbol),
            playbook: tr.playbook || resolveTradePlaybook(tr.executionClass),
            conditionSnapshot: normalizeConditionSnapshot(tr.conditionSnapshot, {
              symbol: tr.symbol,
              direction: tr.side,
              wasOverride: tr.executionClass === 'DISCRETIONARY_OVERRIDE',
              auditSnapshot: tr.auditSnapshot,
            }),
          }))
        : [],
      fills: Array.isArray(parsed.fills)
        ? parsed.fills.map((f) => ({
            ...f,
            sector: f.sector || resolveTradeSector(f.symbol),
            playbook: f.playbook || resolveTradePlaybook(f.executionClass),
          }))
        : [],
    };
  } catch {
    return createInitialPaperJournalState();
  }
}

export function savePaperJournalState(state: PaperJournalState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(PAPER_JOURNAL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota issues cleanly
  }
}

export function buildGateAuditSnapshot(params: {
  symbol: InfernoSymbol;
  interval: InfernoInterval;
  direction: TradeDirection;
  macroRegimeLabel: string;
  assetZScore: number;
  dualHurst: DualHurstResult | null;
  orderBlocks: OrderBlocksResult | null;
  volumeProfile: VolumeProfileResult | null;
  gann: GannResult | null;
  fundingRate: number;
  cvd1sUsd: number;
  craneStrike: CraneStrikeResult | null;
  timestamp?: number;
}): GateAuditSnapshot {
  const gate2 = params.craneStrike?.gates.find((g) => g.gate === 2);
  const nearestObDistRaw = gate2?.metrics?.nearestObDistPct;
  const nearestObDistPct =
    typeof nearestObDistRaw === 'number' && Number.isFinite(nearestObDistRaw)
      ? nearestObDistRaw
      : null;

  const nearestGann = params.gann?.activeConfluences?.[0]
    ? `Sq9 ${params.gann.activeConfluences[0].direction}${params.gann.activeConfluences[0].angle}° (${params.gann.activeConfluences[0].distancePct.toFixed(2)}%)`
    : null;

  return {
    capturedAt: params.timestamp ?? Date.now(),
    symbol: params.symbol,
    interval: params.interval,
    direction: params.direction,
    macroRegimeLabel: params.macroRegimeLabel,
    assetZScore: Number(params.assetZScore.toFixed(2)),
    hurstAsset: params.dualHurst ? params.dualHurst.asset.hurst : null,
    hurstRegime: params.dualHurst ? params.dualHurst.asset.regime : 'UNAVAILABLE',
    nearestObDistPct,
    vpPoc: params.volumeProfile ? params.volumeProfile.poc : null,
    vpVah: params.volumeProfile ? params.volumeProfile.vah : null,
    vpVal: params.volumeProfile ? params.volumeProfile.val : null,
    gannConfluence: nearestGann,
    fundingRate: params.fundingRate,
    cvd1sUsd: params.cvd1sUsd,
    rrRatio: params.craneStrike?.riskGeometry?.rrRatio ?? null,
    verdict: params.craneStrike?.verdict ?? 'UNAVAILABLE',
    vetoedByGate: params.craneStrike?.vetoedByGate ?? null,
    gates: params.craneStrike
      ? params.craneStrike.gates.map((g) => ({
          gate: g.gate,
          name: g.name,
          status: g.status,
          reason: g.reason,
        }))
      : [],
  };
}

/**
 * Models real execution friction:
 * - LIMIT_MAKER: fills at mid/reference price, pays makerFeeBps (2 bps), 0 half-spread slippage.
 * - MARKET_TAKER: crosses live @depth20 top-of-book half-spread (bestAsk on LONG / bestBid on SHORT),
 *   pays takerFeeBps (5 bps), and explicitly records live half-spread slippage in USD.
 */
export function estimateOrderFriction(params: {
  side: TradeDirection;
  qty: number;
  orderType: PaperOrderType;
  referencePrice: number;
  orderBook: OrderBookSnapshot | null;
  config?: PaperJournalConfig;
}): FrictionEstimate {
  const cfg = params.config ?? DEFAULT_PAPER_CONFIG;
  const safeQty = Math.max(0, Number.isFinite(params.qty) ? params.qty : 0);
  const hasBook =
    params.orderBook !== null &&
    params.orderBook.bestBid > 0 &&
    params.orderBook.bestAsk >= params.orderBook.bestBid;

  const midPrice = hasBook
    ? (params.orderBook!.bestBid + params.orderBook!.bestAsk) / 2
    : Math.max(0, params.referencePrice);

  // Live half-spread directly from active @depth20 top-of-book (0.5 bps fallback only if book not yet synced)
  const rawHalfSpreadUsd = hasBook
    ? Math.max(0, (params.orderBook!.bestAsk - params.orderBook!.bestBid) / 2)
    : midPrice * 0.00005;

  const halfSpreadUsd = params.orderType === 'MARKET_TAKER' ? rawHalfSpreadUsd : 0;
  const fillPrice =
    params.orderType === 'MARKET_TAKER'
      ? params.side === 'LONG'
        ? midPrice + halfSpreadUsd
        : Math.max(0.0001, midPrice - halfSpreadUsd)
      : params.orderType === 'STOP_LIMIT'
        ? Math.max(0.0001, params.referencePrice)
        : midPrice;

  const feeBps =
    params.orderType === 'MARKET_TAKER' ? cfg.takerFeeBps : cfg.makerFeeBps;
  const notionalUsd = safeQty * fillPrice;
  const feeUsd = notionalUsd * (feeBps / 10_000);
  const slippageUsd = safeQty * halfSpreadUsd;
  const halfSpreadBps = midPrice > 0 ? (halfSpreadUsd / midPrice) * 10_000 : 0;

  return {
    fillPrice: Number(fillPrice.toFixed(6)),
    midPrice: Number(midPrice.toFixed(6)),
    halfSpreadUsd: Number(halfSpreadUsd.toFixed(6)),
    halfSpreadBps: Number(halfSpreadBps.toFixed(4)),
    feeBps,
    notionalUsd: Number(notionalUsd.toFixed(2)),
    feeUsd: Number(feeUsd.toFixed(4)),
    slippageUsd: Number(slippageUsd.toFixed(4)),
    totalFrictionUsd: Number((feeUsd + slippageUsd).toFixed(4)),
  };
}

/**
 * Computes auto-sized base quantity and USD notional from:
 *   Risk Budget = Equity * (riskPct / 100) * effectiveGate0Multiplier
 *   Base Qty = Risk Budget / |Entry - Stop|
 * Caps notional at 5x account equity to prevent degenerate sizing when stop is ultra-tight.
 */
export function computeAutoPositionSize(params: {
  equityUsd: number;
  riskPct: number;
  gate0Multiplier: number;
  entryPrice: number;
  stopLoss: number | null;
}): { notionalUsd: number; baseQty: number; riskBudgetUsd: number } {
  const safeEquity = Math.max(0, params.equityUsd);
  const safeRiskPct = Math.max(0.1, Math.min(10, params.riskPct));
  const effectiveMult = params.gate0Multiplier > 0 ? params.gate0Multiplier : 0.25;
  const riskBudgetUsd = safeEquity * (safeRiskPct / 100) * effectiveMult;

  if (!Number.isFinite(params.entryPrice) || params.entryPrice <= 0) {
    return { notionalUsd: 0, baseQty: 0, riskBudgetUsd };
  }

  const stopDist =
    params.stopLoss !== null && Number.isFinite(params.stopLoss) && params.stopLoss > 0
      ? Math.abs(params.entryPrice - params.stopLoss)
      : params.entryPrice * 0.015;

  const safeStopDist = Math.max(stopDist, params.entryPrice * 0.0015);
  const rawBaseQty = riskBudgetUsd / safeStopDist;
  const maxNotional = safeEquity * 5;
  const rawNotional = rawBaseQty * params.entryPrice;
  const notionalUsd = Math.min(rawNotional, maxNotional);
  const baseQty = notionalUsd / params.entryPrice;

  return {
    notionalUsd: Number(notionalUsd.toFixed(2)),
    baseQty: Number(baseQty.toFixed(6)),
    riskBudgetUsd: Number(riskBudgetUsd.toFixed(2)),
  };
}

/**
 * Strict First-In, First-Out (FIFO) lot matching engine:
 * - Same-side orders append a new open FIFO lot (scale-in preserves exact entry timestamp & basis).
 * - Opposite-side orders consume earliest matching-symbol lots strictly in FIFO order,
 *   proportionally allocating entry fees & slippage across partial closes.
 * - Excess opposite quantity beyond open lots cleanly opens a new opposite-side reversal lot.
 */
export function executeFifoPaperOrder(
  prevState: PaperJournalState,
  input: SubmitPaperOrderInput
): { nextState: PaperJournalState; fill: PaperFillRecord; newlyClosed: ClosedFifoTrade[] } {
  const ts = input.timestamp ?? Date.now();
  const safeQty = Math.max(0, Number.isFinite(input.qty) ? input.qty : 0);
  if (safeQty <= 1e-9 || input.referencePrice <= 0) {
    throw new Error('Order quantity and price must be positive.');
  }

  const friction = estimateOrderFriction({
    side: input.side,
    qty: safeQty,
    orderType: input.orderType,
    referencePrice: input.referencePrice,
    orderBook: input.orderBook,
    config: prevState.config,
  });

  const existingSameSymbol = prevState.openLots.filter((l) => l.symbol === input.symbol);
  const oppositeLots = existingSameSymbol
    .filter((l) => l.side !== input.side)
    .sort((a, b) => a.entryTimestamp - b.entryTimestamp);
  const sameSideLots = existingSameSymbol.filter((l) => l.side === input.side);

  const otherLots = prevState.openLots.filter((l) => l.symbol !== input.symbol);

  const inputSector = resolveTradeSector(input.symbol);
  const inputPlaybook = resolveTradePlaybook(input.executionClass, input.playbook);

  let qtyLeftToMatch = safeQty;
  const updatedOppositeLots: PaperLot[] = [];
  const newlyClosed: ClosedFifoTrade[] = [];
  let realizedGrossTotal = 0;
  let closedCampaignId: string | undefined;

  // Match strictly FIFO against earliest opposite-side lots
  for (const lot of oppositeLots) {
    if (qtyLeftToMatch <= 1e-10) {
      updatedOppositeLots.push(lot);
      continue;
    }

    const lotCampaignId = lot.campaignId || generateId('CMP', lot.entryTimestamp);
    if (!closedCampaignId) {
      closedCampaignId = lotCampaignId;
    }
    const lotSector = lot.sector || resolveTradeSector(lot.symbol);
    const lotPlaybook = lot.playbook || resolveTradePlaybook(lot.executionClass);

    const matchQty = Math.min(lot.remainingQty, qtyLeftToMatch);
    const entryShare = matchQty / lot.remainingQty;
    const exitShare = matchQty / safeQty;

    const allocatedEntryFee = lot.entryFeeUsd * entryShare;
    const allocatedEntrySlip = lot.entrySlippageUsd * entryShare;
    const allocatedExitFee = friction.feeUsd * exitShare;
    const allocatedExitSlip = friction.slippageUsd * exitShare;

    const directionSign = lot.side === 'LONG' ? 1 : -1;
    const grossPnlUsd = (friction.fillPrice - lot.entryPrice) * matchQty * directionSign;
    const totalFeeUsd = allocatedEntryFee + allocatedExitFee;
    const totalSlipUsd = allocatedEntrySlip + allocatedExitSlip;
    const netPnlUsd = grossPnlUsd - totalFeeUsd;

    realizedGrossTotal += grossPnlUsd;

    const initialSl = lot.initialStopLoss !== undefined ? lot.initialStopLoss : lot.stopLoss;
    const rCalc = computeRMultiple({
      side: lot.side,
      entryPrice: lot.entryPrice,
      exitPrice: friction.fillPrice,
      initialStopLoss: initialSl,
      qty: matchQty,
      feeUsd: totalFeeUsd,
      slippageUsd: 0,
    });
    const combinedDragR =
      rCalc.riskUsd !== null && rCalc.riskUsd > 1e-9
        ? Number(((totalFeeUsd + totalSlipUsd) / rCalc.riskUsd).toFixed(4))
        : null;

    newlyClosed.push({
      id: generateId('TRD', ts),
      lotId: lot.id,
      campaignId: lotCampaignId,
      symbol: lot.symbol,
      side: lot.side,
      qty: Number(matchQty.toFixed(6)),
      entryPrice: lot.entryPrice,
      exitPrice: friction.fillPrice,
      initialStopLoss: initialSl,
      grossPnlUsd: Number(grossPnlUsd.toFixed(4)),
      feeUsd: Number(totalFeeUsd.toFixed(4)),
      slippageUsd: Number(totalSlipUsd.toFixed(4)),
      netPnlUsd: Number(netPnlUsd.toFixed(4)),
      grossR: rCalc.grossR,
      netR: rCalc.netR,
      feeDragR: combinedDragR,
      openedAt: lot.entryTimestamp,
      closedAt: ts,
      entryOrderType: lot.orderType,
      exitOrderType: input.orderType,
      executionClass: lot.executionClass,
      sector: lotSector,
      playbook: lotPlaybook,
      auditSnapshot: lot.auditSnapshot,
      conditionSnapshot: normalizeConditionSnapshot(lot.conditionSnapshot, {
        symbol: lot.symbol,
        direction: lot.side,
        wasOverride: lot.executionClass === 'DISCRETIONARY_OVERRIDE',
        auditSnapshot: lot.auditSnapshot,
      }),
    });

    const newRemaining = lot.remainingQty - matchQty;
    if (newRemaining > 1e-9) {
      updatedOppositeLots.push({
        ...lot,
        campaignId: lotCampaignId,
        sector: lotSector,
        playbook: lotPlaybook,
        remainingQty: Number(newRemaining.toFixed(6)),
        entryFeeUsd: Number((lot.entryFeeUsd - allocatedEntryFee).toFixed(6)),
        entrySlippageUsd: Number((lot.entrySlippageUsd - allocatedEntrySlip).toFixed(6)),
      });
    }

    qtyLeftToMatch -= matchQty;
  }

  const nextSameSideLots = [...sameSideLots];
  let action: PaperFillRecord['action'] = 'OPEN';

  if (newlyClosed.length > 0 && qtyLeftToMatch > 1e-9) {
    action = 'REVERSAL';
  } else if (newlyClosed.length > 0 && updatedOppositeLots.length > 0) {
    action = 'PARTIAL_CLOSE';
  } else if (newlyClosed.length > 0) {
    action = 'CLOSE';
  } else if (sameSideLots.length > 0) {
    action = 'SCALE_IN';
  }

  // Group consecutive same-side lots under a shared campaignId until net open qty returns to 0;
  // reversals and fresh opens start a new campaignId.
  let openCampaignId: string | undefined;
  if (qtyLeftToMatch > 1e-9) {
    openCampaignId =
      action === 'SCALE_IN' && sameSideLots.length > 0
        ? sameSideLots[0].campaignId || generateId('CMP', sameSideLots[0].entryTimestamp)
        : generateId('CMP', ts);

    // Backfill campaignId on existing same-side lots if any were legacy
    if (action === 'SCALE_IN') {
      for (let i = 0; i < nextSameSideLots.length; i++) {
        if (!nextSameSideLots[i].campaignId) {
          nextSameSideLots[i] = { ...nextSameSideLots[i], campaignId: openCampaignId };
        }
      }
    }

    const openShare = qtyLeftToMatch / safeQty;
    const newLot: PaperLot = {
      id: generateId('LOT', ts),
      campaignId: openCampaignId,
      symbol: input.symbol,
      side: input.side,
      initialQty: Number(qtyLeftToMatch.toFixed(6)),
      remainingQty: Number(qtyLeftToMatch.toFixed(6)),
      entryPrice: friction.fillPrice,
      entryTimestamp: ts,
      stopLoss: input.stopLoss,
      initialStopLoss: input.stopLoss,
      takeProfit: input.takeProfit,
      orderType: input.orderType,
      entryFeeUsd: Number((friction.feeUsd * openShare).toFixed(6)),
      entrySlippageUsd: Number((friction.slippageUsd * openShare).toFixed(6)),
      executionClass: input.executionClass,
      sector: inputSector,
      playbook: inputPlaybook,
      auditSnapshot: input.auditSnapshot,
      conditionSnapshot: normalizeConditionSnapshot(input.conditionSnapshot, {
        symbol: input.symbol,
        direction: input.side,
        wasOverride: input.executionClass === 'DISCRETIONARY_OVERRIDE',
        auditSnapshot: input.auditSnapshot,
      }),
      trailingMode: 'OFF',
      trailingPct: 1.5,
      trailingAnchorPrice: friction.fillPrice,
      trailingStopPrice: null,
    };
    nextSameSideLots.push(newLot);
  }

  const nextOpenLots = [...otherLots, ...updatedOppositeLots, ...nextSameSideLots].sort(
    (a, b) => a.entryTimestamp - b.entryTimestamp
  );

  const fillCampaignId = openCampaignId ?? closedCampaignId ?? generateId('CMP', ts);

  const fill: PaperFillRecord = {
    id: generateId('FILL', ts),
    campaignId: fillCampaignId,
    timestamp: ts,
    symbol: input.symbol,
    side: input.side,
    action,
    qty: Number(safeQty.toFixed(6)),
    fillPrice: friction.fillPrice,
    notionalUsd: friction.notionalUsd,
    orderType: input.orderType,
    feeUsd: friction.feeUsd,
    slippageUsd: friction.slippageUsd,
    realizedPnlUsd: Number(realizedGrossTotal.toFixed(4)),
    executionClass: input.executionClass,
    sector: inputSector,
    playbook: inputPlaybook,
    auditSnapshot: input.auditSnapshot,
  };

  const nextState: PaperJournalState = {
    config: prevState.config,
    realizedPnlUsd: Number((prevState.realizedPnlUsd + realizedGrossTotal).toFixed(4)),
    totalFeesPaidUsd: Number((prevState.totalFeesPaidUsd + friction.feeUsd).toFixed(4)),
    totalSlippagePaidUsd: Number(
      (prevState.totalSlippagePaidUsd + friction.slippageUsd).toFixed(4)
    ),
    openLots: nextOpenLots,
    pendingOrders: prevState.pendingOrders ?? [],
    closedTrades: [...newlyClosed, ...prevState.closedTrades],
    fills: [fill, ...prevState.fills].slice(0, 200),
  };

  return { nextState, fill, newlyClosed };
}

/**
 * Arms a pending STOP-LIMIT order that triggers only when live price crosses stopTriggerPrice
 * without breaching limitPrice (LONG: price <= limitPrice; SHORT: price >= limitPrice).
 */
export function armStopLimitOrder(
  prevState: PaperJournalState,
  input: {
    symbol: InfernoSymbol;
    side: TradeDirection;
    qty: number;
    stopTriggerPrice: number;
    limitPrice: number;
    currentPrice: number;
    stopLoss: number | null;
    takeProfit: number | null;
    executionClass: ExecutionClass;
    playbook?: TradePlaybook;
    auditSnapshot: GateAuditSnapshot;
    conditionSnapshot?: Partial<TradeConditionSnapshot>;
    timestamp?: number;
  }
): { nextState: PaperJournalState; order: PendingStopLimitOrder } {
  const ts = input.timestamp ?? Date.now();
  if (
    !Number.isFinite(input.qty) ||
    input.qty <= 1e-9 ||
    !Number.isFinite(input.stopTriggerPrice) ||
    input.stopTriggerPrice <= 0 ||
    !Number.isFinite(input.limitPrice) ||
    input.limitPrice <= 0
  ) {
    throw new Error('Stop-Limit order requires positive quantity, stop trigger, and limit price.');
  }

  const triggerDirection: 'ABOVE' | 'BELOW' =
    input.stopTriggerPrice >= input.currentPrice ? 'ABOVE' : 'BELOW';

  const order: PendingStopLimitOrder = {
    id: generateId('STPLMT', ts),
    symbol: input.symbol,
    side: input.side,
    qty: Number(input.qty.toFixed(6)),
    stopTriggerPrice: Number(input.stopTriggerPrice.toFixed(6)),
    limitPrice: Number(input.limitPrice.toFixed(6)),
    triggerDirection,
    stopLoss: input.stopLoss,
    takeProfit: input.takeProfit,
    executionClass: input.executionClass,
    sector: resolveTradeSector(input.symbol),
    playbook: resolveTradePlaybook(input.executionClass, input.playbook),
    auditSnapshot: input.auditSnapshot,
    conditionSnapshot: normalizeConditionSnapshot(input.conditionSnapshot, {
      symbol: input.symbol,
      direction: input.side,
      wasOverride: input.executionClass === 'DISCRETIONARY_OVERRIDE',
      auditSnapshot: input.auditSnapshot,
    }),
    createdAt: ts,
  };

  return {
    nextState: {
      ...prevState,
      pendingOrders: [order, ...(prevState.pendingOrders ?? [])],
    },
    order,
  };
}

export function cancelPendingOrder(
  prevState: PaperJournalState,
  orderId: string
): PaperJournalState {
  const existing = prevState.pendingOrders ?? [];
  const nextPending = existing.filter((o) => o.id !== orderId);
  if (nextPending.length === existing.length) return prevState;
  return {
    ...prevState,
    pendingOrders: nextPending,
  };
}

/**
 * Evaluates pending STOP-LIMIT orders for a symbol on each live tick.
 * Fills only if livePrice crosses stopTriggerPrice AND does not breach limitPrice.
 */
export function evaluatePendingStopLimits(
  prevState: PaperJournalState,
  params: {
    symbol: InfernoSymbol;
    livePrice: number;
    orderBook: OrderBookSnapshot | null;
    timestamp?: number;
  }
): { nextState: PaperJournalState; filledOrderIds: string[]; changed: boolean } {
  const pending = prevState.pendingOrders ?? [];
  if (pending.length === 0 || !Number.isFinite(params.livePrice) || params.livePrice <= 0) {
    return { nextState: prevState, filledOrderIds: [], changed: false };
  }

  let workingState = prevState;
  const remaining: PendingStopLimitOrder[] = [];
  const filledOrderIds: string[] = [];

  for (const order of pending) {
    if (order.symbol !== params.symbol) {
      remaining.push(order);
      continue;
    }

    const triggerCrossed =
      order.triggerDirection === 'ABOVE'
        ? params.livePrice >= order.stopTriggerPrice
        : params.livePrice <= order.stopTriggerPrice;

    const withinLimit =
      order.side === 'LONG'
        ? params.livePrice <= order.limitPrice
        : params.livePrice >= order.limitPrice;

    if (triggerCrossed && withinLimit) {
      filledOrderIds.push(order.id);
      const fillRef =
        order.side === 'LONG'
          ? Math.min(params.livePrice, order.limitPrice)
          : Math.max(params.livePrice, order.limitPrice);
      const res = executeFifoPaperOrder(workingState, {
        symbol: order.symbol,
        side: order.side,
        qty: order.qty,
        orderType: 'STOP_LIMIT',
        referencePrice: fillRef,
        orderBook: params.orderBook,
        stopLoss: order.stopLoss,
        takeProfit: order.takeProfit,
        executionClass: order.executionClass,
        playbook: order.playbook,
        auditSnapshot: order.auditSnapshot,
        conditionSnapshot: order.conditionSnapshot,
        timestamp: params.timestamp,
      });
      workingState = res.nextState;
    } else {
      remaining.push(order);
    }
  }

  if (filledOrderIds.length === 0) {
    return { nextState: prevState, filledOrderIds: [], changed: false };
  }

  return {
    nextState: {
      ...workingState,
      pendingOrders: remaining,
    },
    filledOrderIds,
    changed: true,
  };
}

/**
 * Configures trailing stop mode (OFF | PCT | VOL_2N) on an open FIFO lot.
 * Never widens an already-tighter trailing stop.
 */
export function updateLotTrailingConfig(
  prevState: PaperJournalState,
  params: {
    lotId: string;
    mode: TrailingStopMode;
    trailingPct?: number;
    currentPrice: number;
    wilderN: number | null;
  }
): PaperJournalState {
  let mutated = false;
  const nextLots = prevState.openLots.map((lot) => {
    if (lot.id !== params.lotId) return lot;
    mutated = true;

    if (params.mode === 'OFF') {
      return {
        ...lot,
        trailingMode: 'OFF' as TrailingStopMode,
        trailingStopPrice: null,
      };
    }

    const safePrice =
      Number.isFinite(params.currentPrice) && params.currentPrice > 0
        ? params.currentPrice
        : lot.entryPrice;
    const pct =
      Number.isFinite(params.trailingPct) && params.trailingPct! > 0
        ? Math.min(25, Math.max(0.2, params.trailingPct!))
        : lot.trailingPct ?? 1.5;

    const prevAnchor = lot.trailingAnchorPrice ?? lot.entryPrice;
    const anchor =
      lot.side === 'LONG'
        ? Math.max(prevAnchor, safePrice)
        : Math.min(prevAnchor, safePrice);

    const trailDist =
      params.mode === 'VOL_2N'
        ? params.wilderN !== null && Number.isFinite(params.wilderN) && params.wilderN > 0
          ? 2 * params.wilderN
          : anchor * 0.015
        : anchor * (pct / 100);

    const candidateStop =
      lot.side === 'LONG'
        ? Math.max(0.0001, anchor - trailDist)
        : anchor + trailDist;

    let finalStop = candidateStop;
    if (typeof lot.trailingStopPrice === 'number' && Number.isFinite(lot.trailingStopPrice)) {
      finalStop =
        lot.side === 'LONG'
          ? Math.max(lot.trailingStopPrice, candidateStop)
          : Math.min(lot.trailingStopPrice, candidateStop);
    }

    return {
      ...lot,
      trailingMode: params.mode,
      trailingPct: Number(pct.toFixed(2)),
      trailingAnchorPrice: Number(anchor.toFixed(6)),
      trailingStopPrice: Number(finalStop.toFixed(6)),
    };
  });

  if (!mutated) return prevState;
  return {
    ...prevState,
    openLots: nextLots,
  };
}

/**
 * Live tick trailing-stop ratchet & auto-flatten processor:
 * - Strictly ratchets trailing stop favorably (peak - trailDist for LONG, trough + trailDist for SHORT; never widens).
 * - If live price touches/breaches the trailing stop, auto-flattens that lot at market + live half-spread + taker fee.
 */
export function processLiveTrailingStops(
  prevState: PaperJournalState,
  params: {
    symbol: InfernoSymbol;
    livePrice: number;
    wilderN: number | null;
    orderBook: OrderBookSnapshot | null;
    timestamp?: number;
  }
): { nextState: PaperJournalState; triggeredLotIds: string[]; changed: boolean } {
  if (!Number.isFinite(params.livePrice) || params.livePrice <= 0) {
    return { nextState: prevState, triggeredLotIds: [], changed: false };
  }

  let changed = false;
  const triggeredLots: PaperLot[] = [];

  const updatedLots = prevState.openLots.map((lot) => {
    if (lot.symbol !== params.symbol) return lot;
    if (lot.trailingMode !== 'PCT' && lot.trailingMode !== 'VOL_2N') return lot;

    const prevAnchor = lot.trailingAnchorPrice ?? lot.entryPrice;
    const nextAnchor =
      lot.side === 'LONG'
        ? Math.max(prevAnchor, params.livePrice)
        : Math.min(prevAnchor, params.livePrice);

    const pct = lot.trailingPct ?? 1.5;
    const trailDist =
      lot.trailingMode === 'VOL_2N'
        ? params.wilderN !== null && Number.isFinite(params.wilderN) && params.wilderN > 0
          ? 2 * params.wilderN
          : nextAnchor * 0.015
        : nextAnchor * (pct / 100);

    const candidateStop =
      lot.side === 'LONG'
        ? Math.max(0.0001, nextAnchor - trailDist)
        : nextAnchor + trailDist;

    const prevStop =
      typeof lot.trailingStopPrice === 'number' && Number.isFinite(lot.trailingStopPrice)
        ? lot.trailingStopPrice
        : null;

    // Ratchet strictly favorably — never widen stop
    const nextStop =
      prevStop === null
        ? candidateStop
        : lot.side === 'LONG'
          ? Math.max(prevStop, candidateStop)
          : Math.min(prevStop, candidateStop);

    const roundedAnchor = Number(nextAnchor.toFixed(6));
    const roundedStop = Number(nextStop.toFixed(6));

    const hitStop =
      lot.side === 'LONG'
        ? params.livePrice <= roundedStop
        : params.livePrice >= roundedStop;

    const updatedLot: PaperLot =
      roundedAnchor !== lot.trailingAnchorPrice || roundedStop !== lot.trailingStopPrice
        ? {
            ...lot,
            trailingAnchorPrice: roundedAnchor,
            trailingStopPrice: roundedStop,
          }
        : lot;

    if (updatedLot !== lot) {
      changed = true;
    }

    if (hitStop) {
      triggeredLots.push(updatedLot);
    }

    return updatedLot;
  });

  if (!changed && triggeredLots.length === 0) {
    return { nextState: prevState, triggeredLotIds: [], changed: false };
  }

  let workingState: PaperJournalState = changed
    ? { ...prevState, openLots: updatedLots }
    : prevState;

  const triggeredLotIds: string[] = [];

  for (const hitLot of triggeredLots) {
    // Re-check lot still exists in workingState
    const liveLot = workingState.openLots.find((l) => l.id === hitLot.id);
    if (!liveLot || liveLot.remainingQty <= 1e-9) continue;

    triggeredLotIds.push(liveLot.id);
    const oppositeSide: TradeDirection = liveLot.side === 'LONG' ? 'SHORT' : 'LONG';
    const res = executeFifoPaperOrder(workingState, {
      symbol: liveLot.symbol,
      side: oppositeSide,
      qty: liveLot.remainingQty,
      orderType: 'MARKET_TAKER',
      referencePrice: params.livePrice,
      orderBook: params.orderBook,
      stopLoss: null,
      takeProfit: null,
      executionClass: liveLot.executionClass,
      auditSnapshot: liveLot.auditSnapshot,
      timestamp: params.timestamp,
    });
    workingState = res.nextState;
    changed = true;
  }

  return {
    nextState: workingState,
    triggeredLotIds,
    changed,
  };
}

export function computeLotUnrealizedPnl(lot: PaperLot, markPrice: number): number {
  if (!Number.isFinite(markPrice) || markPrice <= 0) return 0;
  const sign = lot.side === 'LONG' ? 1 : -1;
  return (markPrice - lot.entryPrice) * lot.remainingQty * sign;
}

export function computeAccountSummary(
  state: PaperJournalState,
  markPrices: Partial<Record<InfernoSymbol, number>>
): {
  realizedEquityUsd: number;
  unrealizedPnlUsd: number;
  totalEquityUsd: number;
  netRealizedPnlUsd: number;
} {
  const netRealizedPnlUsd = state.realizedPnlUsd - state.totalFeesPaidUsd;
  const realizedEquityUsd = state.config.initialEquityUsd + netRealizedPnlUsd;

  let unrealizedPnlUsd = 0;
  for (const lot of state.openLots) {
    const px = markPrices[lot.symbol] ?? lot.entryPrice;
    unrealizedPnlUsd += computeLotUnrealizedPnl(lot, px);
  }

  return {
    realizedEquityUsd: Number(realizedEquityUsd.toFixed(2)),
    unrealizedPnlUsd: Number(unrealizedPnlUsd.toFixed(2)),
    totalEquityUsd: Number((realizedEquityUsd + unrealizedPnlUsd).toFixed(2)),
    netRealizedPnlUsd: Number(netRealizedPnlUsd.toFixed(2)),
  };
}

export function computeDisciplineAnalytics(
  closedTrades: ClosedFifoTrade[]
): DisciplineAnalytics {
  let disciplinedPnlUsd = 0;
  let overridePnlUsd = 0;
  let disciplinedCount = 0;
  let overrideCount = 0;
  let wins = 0;
  let grossProfit = 0;
  let grossLossAbs = 0;
  let totalFeeUsd = 0;
  let totalSlippageUsd = 0;

  let totalGrossR = 0;
  let totalNetR = 0;
  let totalFeeDragR = 0;
  let totalPositiveNetR = 0;
  let maxSingleWinNetR = 0;
  let rScoredCount = 0;

  // Evaluate peak-to-trough cumulative R drawdown strictly chronologically (oldest -> newest)
  const chronological = [...closedTrades].sort((a, b) => a.closedAt - b.closedAt);
  let cumNetR = 0;
  let peakNetR = 0;
  let maxDrawdownR = 0;

  for (const t of chronological) {
    if (t.executionClass === 'DISCIPLINED') {
      disciplinedPnlUsd += t.netPnlUsd;
      disciplinedCount += 1;
    } else {
      overridePnlUsd += t.netPnlUsd;
      overrideCount += 1;
    }

    if (t.netPnlUsd > 0) {
      wins += 1;
      grossProfit += t.netPnlUsd;
    } else if (t.netPnlUsd < 0) {
      grossLossAbs += Math.abs(t.netPnlUsd);
    }

    totalFeeUsd += t.feeUsd;
    totalSlippageUsd += t.slippageUsd;

    if (typeof t.netR === 'number' && Number.isFinite(t.netR)) {
      rScoredCount += 1;
      totalNetR += t.netR;
      if (typeof t.grossR === 'number' && Number.isFinite(t.grossR)) {
        totalGrossR += t.grossR;
      }
      if (typeof t.feeDragR === 'number' && Number.isFinite(t.feeDragR)) {
        totalFeeDragR += t.feeDragR;
      }
      if (t.netR > 0) {
        totalPositiveNetR += t.netR;
        if (t.netR > maxSingleWinNetR) {
          maxSingleWinNetR = t.netR;
        }
      }
      cumNetR += t.netR;
      if (cumNetR > peakNetR) peakNetR = cumNetR;
      const dd = peakNetR - cumNetR;
      if (dd > maxDrawdownR) maxDrawdownR = dd;
    }
  }

  const totalClosedCount = closedTrades.length;
  const winRatePct = totalClosedCount > 0 ? (wins / totalClosedCount) * 100 : 0;
  const profitFactor =
    grossLossAbs > 1e-9
      ? Number((grossProfit / grossLossAbs).toFixed(2))
      : grossProfit > 0
        ? Infinity
        : null;
  const topTradeOutlierPct =
    totalPositiveNetR > 1e-9 ? (maxSingleWinNetR / totalPositiveNetR) * 100 : 0;

  return {
    disciplinedPnlUsd: Number(disciplinedPnlUsd.toFixed(2)),
    overridePnlUsd: Number(overridePnlUsd.toFixed(2)),
    disciplinedCount,
    overrideCount,
    totalClosedCount,
    winRatePct: Number(winRatePct.toFixed(1)),
    profitFactor,
    totalFeeUsd: Number(totalFeeUsd.toFixed(2)),
    totalSlippageUsd: Number(totalSlippageUsd.toFixed(2)),
    totalDragUsd: Number((totalFeeUsd + totalSlippageUsd).toFixed(2)),
    totalGrossR: Number(totalGrossR.toFixed(2)),
    totalNetR: Number(totalNetR.toFixed(2)),
    maxDrawdownR: Number(maxDrawdownR.toFixed(2)),
    topTradeOutlierPct: Number(topTradeOutlierPct.toFixed(1)),
    totalFeeDragR: Number(totalFeeDragR.toFixed(2)),
    rScoredCount,
  };
}

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeLedgerCsv(closedTrades: ClosedFifoTrade[]): string {
  const headers = [
    'trade_id',
    'lot_id',
    'symbol',
    'side',
    'execution_class',
    'qty',
    'entry_price',
    'exit_price',
    'gross_pnl_usd',
    'fee_usd',
    'slippage_usd',
    'net_pnl_usd',
    'initial_stop_loss',
    'gross_r',
    'net_r',
    'fee_drag_r',
    'entry_order_type',
    'exit_order_type',
    'opened_at_iso',
    'closed_at_iso',
    'macro_regime',
    'asset_zscore',
    'hurst_ht',
    'rr_ratio',
    'crane_verdict',
    'vetoed_by_gate',
  ];

  const rows = closedTrades.map((t) =>
    [
      t.id,
      t.lotId,
      t.symbol,
      t.side,
      t.executionClass,
      t.qty,
      t.entryPrice,
      t.exitPrice,
      t.grossPnlUsd,
      t.feeUsd,
      t.slippageUsd,
      t.netPnlUsd,
      t.initialStopLoss ?? '',
      t.grossR ?? '',
      t.netR ?? '',
      t.feeDragR ?? '',
      t.entryOrderType,
      t.exitOrderType,
      new Date(t.openedAt).toISOString(),
      new Date(t.closedAt).toISOString(),
      t.auditSnapshot.macroRegimeLabel,
      t.auditSnapshot.assetZScore,
      t.auditSnapshot.hurstAsset,
      t.auditSnapshot.rrRatio,
      t.auditSnapshot.verdict,
      t.auditSnapshot.vetoedByGate,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [headers.join(','), ...rows].join('\n');
}

export function serializeLedgerJson(state: PaperJournalState): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      engine: 'LIQUIDITY_RADAR_INFERNO_FIFO_V1',
      config: state.config,
      analytics: computeDisciplineAnalytics(state.closedTrades),
      openCampaigns: computeOpenCampaigns(state),
      openLots: state.openLots,
      closedTrades: state.closedTrades,
      recentFills: state.fills.slice(0, 50),
    },
    null,
    2
  );
}

// ============================================================================
// Scale-In / Scale-Out Campaign Lifecycle, Dynamic Net Break-Even & Attribution
// ============================================================================

export interface OpenCampaignSummary {
  campaignId: string;
  symbol: InfernoSymbol;
  direction: TradeDirection;
  sector: string;
  playbook: TradePlaybook;
  lotCount: number;
  partialCloseCount: number;
  isMultiLeg: boolean;
  remainingQty: number;
  remainingCostBasis: number;
  avgEntry: number;
  realizedCampaignPnlUsd: number;
  openFeesUsd: number;
  exitFeeRate: number;
  netBreakEvenPrice: number;
  isHouseMoney: boolean;
}

/**
 * Computes live campaign-level Weighted Avg Entry and Dynamic Net Break-Even across all open FIFO lots
 * and any partial closes already realized under the same campaignId.
 *
 * Exact formulas:
 * - LONG:  (remainingCostBasis - realizedCampaignPnlUsd + openFeesUsd) / (Q_rem * (1 - exitFeeRate))
 * - SHORT: (remainingCostBasis + realizedCampaignPnlUsd - openFeesUsd) / (Q_rem * (1 + exitFeeRate))
 * - isHouseMoney = (direction === 'LONG' && netBreakEvenPrice <= 0)
 */
export function computeOpenCampaigns(
  state: Pick<PaperJournalState, 'openLots' | 'closedTrades' | 'config'>,
  exitFeeRateOverride?: number
): OpenCampaignSummary[] {
  const exitFeeRate =
    typeof exitFeeRateOverride === 'number' && Number.isFinite(exitFeeRateOverride)
      ? Math.max(0, Math.min(0.05, exitFeeRateOverride))
      : Math.max(0, (state.config?.takerFeeBps ?? 5) / 10_000);

  const grouped = new Map<string, PaperLot[]>();
  for (const lot of state.openLots) {
    if (lot.remainingQty <= 1e-10) continue;
    const key = lot.campaignId || `CMP-LEGACY-${lot.symbol}-${lot.side}`;
    const bucket = grouped.get(key);
    if (bucket) {
      bucket.push(lot);
    } else {
      grouped.set(key, [lot]);
    }
  }

  const summaries: OpenCampaignSummary[] = [];

  for (const [campaignId, lots] of grouped.entries()) {
    const first = lots[0];
    const remainingQty = lots.reduce((acc, l) => acc + l.remainingQty, 0);
    if (remainingQty <= 1e-10) continue;

    const remainingCostBasis = lots.reduce((acc, l) => acc + l.remainingQty * l.entryPrice, 0);
    const openFeesUsd = lots.reduce((acc, l) => acc + l.entryFeeUsd, 0);
    const avgEntry = remainingCostBasis / remainingQty;

    const matchingPartials = state.closedTrades.filter(
      (t) =>
        t.campaignId === campaignId &&
        t.symbol === first.symbol &&
        t.side === first.side
    );
    const partialCloseCount = matchingPartials.length;
    const realizedCampaignPnlUsd = matchingPartials.reduce((acc, t) => acc + t.netPnlUsd, 0);

    const rawNetBe =
      first.side === 'LONG'
        ? (remainingCostBasis - realizedCampaignPnlUsd + openFeesUsd) /
          (remainingQty * (1 - exitFeeRate))
        : (remainingCostBasis + realizedCampaignPnlUsd - openFeesUsd) /
          (remainingQty * (1 + exitFeeRate));

    const isHouseMoney = first.side === 'LONG' && rawNetBe <= 0;

    summaries.push({
      campaignId,
      symbol: first.symbol,
      direction: first.side,
      sector: first.sector || resolveTradeSector(first.symbol),
      playbook: first.playbook || resolveTradePlaybook(first.executionClass),
      lotCount: lots.length,
      partialCloseCount,
      isMultiLeg: lots.length > 1 || partialCloseCount > 0,
      remainingQty: Number(remainingQty.toFixed(6)),
      remainingCostBasis: Number(remainingCostBasis.toFixed(4)),
      avgEntry: Number(avgEntry.toFixed(6)),
      realizedCampaignPnlUsd: Number(realizedCampaignPnlUsd.toFixed(4)),
      openFeesUsd: Number(openFeesUsd.toFixed(6)),
      exitFeeRate,
      netBreakEvenPrice: Number(rawNetBe.toFixed(6)),
      isHouseMoney,
    });
  }

  return summaries;
}

export type LedgerReportGroupBy =
  | 'SECTOR'
  | 'PLAYBOOK'
  | 'SYMBOL'
  | 'UTC_DAY'
  | 'UTC_WEEK'
  | 'UTC_MONTH';

export type LedgerReportMetric = 'NET_R' | 'WIN_RATE' | 'NET_PNL_USD';

export interface LedgerAttributionBucket {
  key: string;
  label: string;
  trades: number;
  wins: number;
  winRatePct: number;
  netR: number;
  grossR: number;
  netPnlUsd: number;
  overrideCount: number;
}

export interface LedgerReportData {
  groupBy: LedgerReportGroupBy;
  metric: LedgerReportMetric;
  totalTrades: number;
  totalNetR: number;
  totalNetPnlUsd: number;
  buckets: LedgerAttributionBucket[];
  topEdge: LedgerAttributionBucket | null;
  biggestLeak: LedgerAttributionBucket | null;
}

function formatUtcDayKey(tsMs: number): string {
  const d = new Date(tsMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatUtcMonthKey(tsMs: number): string {
  const d = new Date(tsMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

/**
 * ISO-8601 UTC week boundary (Monday 00:00 UTC), formatted YYYY-Www.
 */
function formatUtcWeekKey(tsMs: number): string {
  const d = new Date(tsMs);
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7; // Mon=1 .. Sun=7
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function computeLedgerAttribution(
  closedTrades: readonly ClosedFifoTrade[],
  groupBy: LedgerReportGroupBy,
  metric: LedgerReportMetric = 'NET_R'
): LedgerReportData {
  const map = new Map<
    string,
    {
      label: string;
      trades: number;
      wins: number;
      netR: number;
      grossR: number;
      netPnlUsd: number;
      overrideCount: number;
    }
  >();

  for (const t of closedTrades) {
    let key: string;
    let label: string;
    switch (groupBy) {
      case 'SECTOR':
        label = t.sector || resolveTradeSector(t.symbol);
        key = label;
        break;
      case 'PLAYBOOK':
        label = t.playbook || resolveTradePlaybook(t.executionClass);
        key = label;
        break;
      case 'SYMBOL':
        label = t.symbol;
        key = label;
        break;
      case 'UTC_DAY':
        key = formatUtcDayKey(t.closedAt);
        label = `${key} UTC`;
        break;
      case 'UTC_WEEK':
        key = formatUtcWeekKey(t.closedAt);
        label = `${key} UTC`;
        break;
      case 'UTC_MONTH':
        key = formatUtcMonthKey(t.closedAt);
        label = `${key} UTC`;
        break;
    }

    const curr = map.get(key) ?? {
      label,
      trades: 0,
      wins: 0,
      netR: 0,
      grossR: 0,
      netPnlUsd: 0,
      overrideCount: 0,
    };

    curr.trades += 1;
    if (t.netPnlUsd > 0) curr.wins += 1;
    if (typeof t.netR === 'number' && Number.isFinite(t.netR)) {
      curr.netR += t.netR;
    }
    if (typeof t.grossR === 'number' && Number.isFinite(t.grossR)) {
      curr.grossR += t.grossR;
    }
    curr.netPnlUsd += t.netPnlUsd;
    if (t.executionClass === 'DISCRETIONARY_OVERRIDE') {
      curr.overrideCount += 1;
    }

    map.set(key, curr);
  }

  const buckets: LedgerAttributionBucket[] = Array.from(map.entries()).map(([key, v]) => ({
    key,
    label: v.label,
    trades: v.trades,
    wins: v.wins,
    winRatePct: v.trades > 0 ? Number(((v.wins / v.trades) * 100).toFixed(1)) : 0,
    netR: Number(v.netR.toFixed(2)),
    grossR: Number(v.grossR.toFixed(2)),
    netPnlUsd: Number(v.netPnlUsd.toFixed(2)),
    overrideCount: v.overrideCount,
  }));

  const isChronological =
    groupBy === 'UTC_DAY' || groupBy === 'UTC_WEEK' || groupBy === 'UTC_MONTH';

  const getMetricValue = (b: LedgerAttributionBucket): number => {
    if (metric === 'WIN_RATE') return b.winRatePct;
    if (metric === 'NET_PNL_USD') return b.netPnlUsd;
    return b.netR;
  };

  if (isChronological) {
    // Most recent UTC bucket first
    buckets.sort((a, b) => b.key.localeCompare(a.key));
  } else {
    buckets.sort((a, b) => {
      const diff = getMetricValue(b) - getMetricValue(a);
      if (Math.abs(diff) > 1e-9) return diff;
      return b.netPnlUsd - a.netPnlUsd;
    });
  }

  let topEdge: LedgerAttributionBucket | null = null;
  let biggestLeak: LedgerAttributionBucket | null = null;

  if (buckets.length > 0) {
    const ranked = [...buckets].sort((a, b) => {
      const diff = getMetricValue(b) - getMetricValue(a);
      if (Math.abs(diff) > 1e-9) return diff;
      return b.netPnlUsd - a.netPnlUsd;
    });
    topEdge = ranked[0];
    if (ranked.length > 1) {
      biggestLeak = ranked[ranked.length - 1];
    } else if (ranked[0].netR < 0 || ranked[0].netPnlUsd < 0) {
      biggestLeak = ranked[0];
    }
  }

  const totalNetR = Number(
    buckets.reduce((acc, b) => acc + b.netR, 0).toFixed(2)
  );
  const totalNetPnlUsd = Number(
    buckets.reduce((acc, b) => acc + b.netPnlUsd, 0).toFixed(2)
  );

  return {
    groupBy,
    metric,
    totalTrades: closedTrades.length,
    totalNetR,
    totalNetPnlUsd,
    buckets,
    topEdge,
    biggestLeak,
  };
}

/**
 * Compact (<250 token) functionResponse summary for Gemini `render_ledger_report` tool calls.
 */
export function buildLedgerReportFunctionResponse(
  report: LedgerReportData
): Record<string, unknown> {
  return {
    ok: true,
    groupBy: report.groupBy,
    metric: report.metric,
    totalTrades: report.totalTrades,
    totalNetR: report.totalNetR,
    totalNetPnlUsd: report.totalNetPnlUsd,
    topEdge: report.topEdge
      ? {
          label: report.topEdge.label,
          netR: report.topEdge.netR,
          winRatePct: report.topEdge.winRatePct,
          trades: report.topEdge.trades,
        }
      : null,
    biggestLeak: report.biggestLeak
      ? {
          label: report.biggestLeak.label,
          netR: report.biggestLeak.netR,
          winRatePct: report.biggestLeak.winRatePct,
          trades: report.biggestLeak.trades,
        }
      : null,
    buckets: report.buckets.slice(0, 6).map((b) => ({
      label: b.label,
      n: b.trades,
      wr: b.winRatePct,
      netR: b.netR,
      netUsd: b.netPnlUsd,
      ovr: b.overrideCount,
    })),
  };
}

export interface ClosedCampaignGroup {
  campaignId: string;
  symbol: InfernoSymbol;
  side: TradeDirection;
  sector: string;
  playbook: TradePlaybook;
  trades: ClosedFifoTrade[];
  isMultiFill: boolean;
  totalQty: number;
  totalNetPnlUsd: number;
  totalNetR: number | null;
  totalDragUsd: number;
  hasOverride: boolean;
  latestClosedAt: number;
}

/**
 * Groups closed FIFO trades by campaignId (preserving newest-first display order)
 * so multi-fill campaigns render as a crisp collapsible parent row with individual fills expandable underneath.
 */
export function groupClosedTradesByCampaign(
  closedTrades: readonly ClosedFifoTrade[]
): ClosedCampaignGroup[] {
  const byCampaign = new Map<string, ClosedFifoTrade[]>();
  const order: string[] = [];

  for (const tr of closedTrades) {
    const cid = tr.campaignId || `SINGLE-${tr.id}`;
    const existing = byCampaign.get(cid);
    if (existing) {
      existing.push(tr);
    } else {
      byCampaign.set(cid, [tr]);
      order.push(cid);
    }
  }

  return order.map((campaignId) => {
    const trades = byCampaign.get(campaignId)!;
    const head = trades[0];
    const totalQty = trades.reduce((acc, t) => acc + t.qty, 0);
    const totalNetPnlUsd = trades.reduce((acc, t) => acc + t.netPnlUsd, 0);
    const totalDragUsd = trades.reduce((acc, t) => acc + t.feeUsd + t.slippageUsd, 0);
    const rTrades = trades.filter((t) => typeof t.netR === 'number' && Number.isFinite(t.netR));
    const totalNetR =
      rTrades.length > 0
        ? Number(rTrades.reduce((acc, t) => acc + (t.netR ?? 0), 0).toFixed(2))
        : null;
    const latestClosedAt = Math.max(...trades.map((t) => t.closedAt));

    return {
      campaignId,
      symbol: head.symbol,
      side: head.side,
      sector: head.sector || resolveTradeSector(head.symbol),
      playbook: head.playbook || resolveTradePlaybook(head.executionClass),
      trades,
      isMultiFill: trades.length > 1,
      totalQty: Number(totalQty.toFixed(6)),
      totalNetPnlUsd: Number(totalNetPnlUsd.toFixed(4)),
      totalNetR,
      totalDragUsd: Number(totalDragUsd.toFixed(4)),
      hasOverride: trades.some((t) => t.executionClass === 'DISCRETIONARY_OVERRIDE'),
      latestClosedAt,
    };
  });
}
