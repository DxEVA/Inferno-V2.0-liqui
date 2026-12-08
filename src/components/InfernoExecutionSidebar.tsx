import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Download, ExternalLink, Lock, X } from 'lucide-react';
import type { BacktestRunResult } from '../quant/backtestEngine';
import type { DerivativesForecast } from '../quant/derivativesForecast';
import {
  computeTargetEmMultiple,
  type ExpectedMoveResult,
} from '../quant/expectedMove';
import type {
  Candle,
  CraneStrikeResult,
  DualHurstResult,
  InfernoInterval,
  InfernoSymbol,
  OrderBookSnapshot,
  TradeDirection,
} from '../quant/types';
import { formatSpreadReadout } from '../services/infernoCandleService';
import type { CryptoCatalystItem } from '../services/newsFeed';
import {
  computeAccountSummary,
  computeAutoPositionSize,
  computeDisciplineAnalytics,
  computeLedgerAttribution,
  computeLotUnrealizedPnl,
  estimateOrderFriction,
  groupClosedTradesByCampaign,
  serializeLedgerCsv,
  serializeLedgerJson,
  type ClosedFifoTrade,
  type ExecutionClass,
  type LedgerReportGroupBy,
  type OpenCampaignSummary,
  type PaperJournalState,
  type PaperLot,
  type PaperOrderType,
  type TrailingStopMode,
} from '../services/paperJournal';
import { MAX_DESK_RULES, type DeskRuleItem } from '../services/tradeMemory';
import { InfernoLabPanel, type RebalanceCanvasLevels } from './InfernoLabPanel';

export type ExecutionSidebarTab = 'EXECUTE' | 'BOOK' | 'LEDGER' | 'LAB';

interface InfernoExecutionSidebarProps {
  symbol: InfernoSymbol;
  interval: InfernoInterval;
  direction: TradeDirection;
  candles: Candle[];
  currentPrice: number;
  markPrices: Partial<Record<InfernoSymbol, number>>;
  wilderN: number | null;
  dualHurst: DualHurstResult | null;
  cryptoFearGreedValue: number | null;
  craneStrike: CraneStrikeResult | null;
  orderBook: OrderBookSnapshot | null;
  cvd1sUsd: number;
  fundingRate: number;
  markSpotBasisPct: number;
  journalState: PaperJournalState;
  onExecuteOrder: (params: {
    symbol: InfernoSymbol;
    side: TradeDirection;
    qty: number;
    orderType: PaperOrderType;
    stopLoss: number | null;
    takeProfit: number | null;
    executionClass: ExecutionClass;
    stopTriggerPrice?: number | null;
    limitPrice?: number | null;
  }) => void;
  onCancelPendingOrder: (orderId: string) => void;
  onUpdateLotTrailing: (lotId: string, mode: TrailingStopMode, trailingPct?: number) => void;
  onCloseLot: (lot: PaperLot, fraction: number) => void;
  onGate5HoverChange?: (hovered: boolean) => void;
  lastBacktest: BacktestRunResult | null;
  onBacktestComplete: (result: BacktestRunResult) => void;
  plotTradesOnChart: boolean;
  onTogglePlotTrades: () => void;
  pinnedRebalance: RebalanceCanvasLevels | null;
  onTogglePinRebalance: (levels: RebalanceCanvasLevels | null) => void;
  deskRules?: DeskRuleItem[];
  onDeleteDeskRule?: (ruleId: string) => void;
  openCampaigns?: OpenCampaignSummary[];
  expectedMove?: ExpectedMoveResult | null;
  derivativesForecast?: DerivativesForecast | null;
  catalysts?: CryptoCatalystItem[];
  catalystsLoading?: boolean;
}

function fmtPrice(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v) || v <= 0) return '--';
  return `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtSignedUsd(v: number): string {
  if (!Number.isFinite(v)) return '--';
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtCompactUsd(v: number): string {
  const abs = Math.abs(v);
  const sign = v > 0 ? '+' : v < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function fmtBookSize(qty: number): string {
  if (!Number.isFinite(qty) || qty <= 0) return '0.0000';
  if (qty >= 10) return qty.toFixed(2);
  if (qty >= 0.01) return qty.toFixed(3);
  return qty.toFixed(4);
}

function triggerFileDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const InfernoExecutionSidebar: React.FC<InfernoExecutionSidebarProps> = ({
  symbol,
  interval,
  direction,
  candles,
  currentPrice,
  markPrices,
  wilderN,
  dualHurst,
  cryptoFearGreedValue,
  craneStrike,
  orderBook,
  cvd1sUsd,
  fundingRate,
  markSpotBasisPct,
  journalState,
  onExecuteOrder,
  onCancelPendingOrder,
  onUpdateLotTrailing,
  onCloseLot,
  onGate5HoverChange,
  lastBacktest,
  onBacktestComplete,
  plotTradesOnChart,
  onTogglePlotTrades,
  pinnedRebalance,
  onTogglePinRebalance,
  deskRules = [],
  onDeleteDeskRule,
  openCampaigns = [],
  expectedMove = null,
  derivativesForecast = null,
  catalysts = [],
  catalystsLoading = false,
}) => {
  const [activeTab, setActiveTab] = useState<ExecutionSidebarTab>('EXECUTE');
  const [orderType, setOrderType] = useState<PaperOrderType>('LIMIT_MAKER');
  const [sizeUnit, setSizeUnit] = useState<'USD' | 'BASE'>('USD');
  const [sizeInput, setSizeInput] = useState<string>('');
  const [stopInput, setStopInput] = useState<string>('');
  const [targetInput, setTargetInput] = useState<string>('');
  const [stopTriggerInput, setStopTriggerInput] = useState<string>('');
  const [limitPriceInput, setLimitPriceInput] = useState<string>('');
  const [expandedTradeId, setExpandedTradeId] = useState<string | null>(null);
  const [expandedCampaignId, setExpandedCampaignId] = useState<string | null>(null);
  const [deskRulesOpen, setDeskRulesOpen] = useState<boolean>(false);
  const [attributionOpen, setAttributionOpen] = useState<boolean>(false);
  const [attributionView, setAttributionView] = useState<'SECTOR' | 'PLAYBOOK' | 'UTC'>('SECTOR');
  const [utcGranularity, setUtcGranularity] = useState<'UTC_DAY' | 'UTC_WEEK' | 'UTC_MONTH'>('UTC_DAY');
  const [catalystsOpen, setCatalystsOpen] = useState<boolean>(false);
  const [ticketNotice, setTicketNotice] = useState<string | null>(null);

  const risk = craneStrike?.riskGeometry ?? null;
  const g5Core = craneStrike?.coreEvaluation?.gates.g5Geometry ?? null;
  const isVetoed = craneStrike?.verdict === 'VETOED';
  const gate0RawMult = risk?.gate0SizeMultiplier ?? 0;

  const accountSummary = useMemo(
    () => computeAccountSummary(journalState, markPrices),
    [journalState, markPrices]
  );

  const analytics = useMemo(
    () => computeDisciplineAnalytics(journalState.closedTrades),
    [journalState.closedTrades]
  );

  const attributionGroupBy: LedgerReportGroupBy =
    attributionView === 'UTC' ? utcGranularity : attributionView;

  const attributionReport = useMemo(
    () => computeLedgerAttribution(journalState.closedTrades, attributionGroupBy, 'NET_R'),
    [journalState.closedTrades, attributionGroupBy]
  );

  const closedCampaignGroups = useMemo(
    () => groupClosedTradesByCampaign(journalState.closedTrades),
    [journalState.closedTrades]
  );

  const symbolMultiCampaigns = useMemo(
    () => openCampaigns.filter((c) => c.symbol === symbol && c.isMultiLeg),
    [openCampaigns, symbol]
  );

  // Auto-seed Stop Loss, Take Profit, and Auto-Sized Notional from exact g5Geometry (CE50/stopLoss/tp1Poc) when active,
  // or preview risk geometry on instrument/direction switch
  useEffect(() => {
    const activeStop = g5Core ? g5Core.stopLoss : risk?.stopLoss;
    const activeTarget = g5Core ? g5Core.tp1Poc : risk?.targetPrice;
    const activeEntry = g5Core ? g5Core.entry : currentPrice;
    if (!activeStop || !activeTarget || activeEntry <= 0) return;

    setStopInput(activeStop.toFixed(2));
    setTargetInput(activeTarget.toFixed(2));
    const auto = computeAutoPositionSize({
      equityUsd: accountSummary.totalEquityUsd,
      riskPct: journalState.config.defaultRiskPct,
      gate0Multiplier: gate0RawMult,
      entryPrice: activeEntry,
      stopLoss: activeStop,
    });
    setSizeInput(
      sizeUnit === 'USD'
        ? Math.max(100, Math.round(auto.notionalUsd)).toString()
        : auto.baseQty.toFixed(4)
    );
    // Intentionally re-seed when instrument, direction, or g5Geometry activation changes (not every tick)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, direction, Boolean(risk), g5Core?.entry, g5Core?.stopLoss, g5Core?.tp1Poc]);

  // Seed Stop-Limit trigger & limit inputs cleanly when switching to STOP_LIMIT, symbol, or direction
  useEffect(() => {
    if (currentPrice <= 0) return;
    const triggerMult = direction === 'LONG' ? 1.0025 : 0.9975;
    const limitMult = direction === 'LONG' ? 1.004 : 0.996;
    setStopTriggerInput((currentPrice * triggerMult).toFixed(2));
    setLimitPriceInput((currentPrice * limitMult).toFixed(2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, direction, orderType === 'STOP_LIMIT']);

  const parsedStop = Number.parseFloat(stopInput);
  const parsedTarget = Number.parseFloat(targetInput);
  const parsedSize = Number.parseFloat(sizeInput);
  const parsedStopTrigger = Number.parseFloat(stopTriggerInput);
  const parsedLimitPrice = Number.parseFloat(limitPriceInput);

  const effectiveBaseQty = useMemo(() => {
    if (!Number.isFinite(parsedSize) || parsedSize <= 0 || currentPrice <= 0) return 0;
    const refPx =
      orderType === 'STOP_LIMIT' && Number.isFinite(parsedLimitPrice) && parsedLimitPrice > 0
        ? parsedLimitPrice
        : currentPrice;
    return sizeUnit === 'USD' ? parsedSize / refPx : parsedSize;
  }, [parsedSize, sizeUnit, currentPrice, orderType, parsedLimitPrice]);

  const friction = useMemo(
    () =>
      estimateOrderFriction({
        side: direction,
        qty: effectiveBaseQty,
        orderType,
        referencePrice:
          orderType === 'STOP_LIMIT' && Number.isFinite(parsedLimitPrice) && parsedLimitPrice > 0
            ? parsedLimitPrice
            : currentPrice,
        orderBook,
        config: journalState.config,
      }),
    [
      direction,
      effectiveBaseQty,
      orderType,
      parsedLimitPrice,
      currentPrice,
      orderBook,
      journalState.config,
    ]
  );

  const handleAutoSize = () => {
    if (currentPrice <= 0) return;
    const stopVal = Number.isFinite(parsedStop) && parsedStop > 0 ? parsedStop : risk?.stopLoss ?? null;
    const auto = computeAutoPositionSize({
      equityUsd: accountSummary.totalEquityUsd,
      riskPct: journalState.config.defaultRiskPct,
      gate0Multiplier: gate0RawMult,
      entryPrice: currentPrice,
      stopLoss: stopVal,
    });
    setSizeInput(
      sizeUnit === 'USD'
        ? Math.max(100, Math.round(auto.notionalUsd)).toString()
        : auto.baseQty.toFixed(4)
    );
  };

  const handleSyncGate5 = () => {
    if (g5Core) {
      setStopInput(g5Core.stopLoss.toFixed(2));
      setTargetInput(g5Core.tp1Poc.toFixed(2));
      return;
    }
    if (!risk) return;
    setStopInput(risk.stopLoss.toFixed(2));
    setTargetInput(risk.targetPrice.toFixed(2));
  };

  const handleSwitchUnit = (nextUnit: 'USD' | 'BASE') => {
    if (nextUnit === sizeUnit) return;
    if (Number.isFinite(parsedSize) && parsedSize > 0 && currentPrice > 0) {
      if (nextUnit === 'BASE') {
        setSizeInput((parsedSize / currentPrice).toFixed(4));
      } else {
        setSizeInput(Math.round(parsedSize * currentPrice).toString());
      }
    }
    setSizeUnit(nextUnit);
  };

  const handleSubmitOrder = (executionClass: ExecutionClass) => {
    if (effectiveBaseQty <= 0 || currentPrice <= 0) {
      setTicketNotice('Enter a valid positive order size.');
      return;
    }
    if (orderType === 'STOP_LIMIT') {
      if (
        !Number.isFinite(parsedStopTrigger) ||
        parsedStopTrigger <= 0 ||
        !Number.isFinite(parsedLimitPrice) ||
        parsedLimitPrice <= 0
      ) {
        setTicketNotice('Enter valid Stop Trigger and Limit prices.');
        return;
      }
      onExecuteOrder({
        symbol,
        side: direction,
        qty: effectiveBaseQty,
        orderType,
        stopLoss: Number.isFinite(parsedStop) && parsedStop > 0 ? parsedStop : null,
        takeProfit: Number.isFinite(parsedTarget) && parsedTarget > 0 ? parsedTarget : null,
        executionClass,
        stopTriggerPrice: parsedStopTrigger,
        limitPrice: parsedLimitPrice,
      });
      setTicketNotice(
        `Armed STOP-LIMIT ${direction} ${effectiveBaseQty.toFixed(4)} @ trig $${parsedStopTrigger.toFixed(2)} / lim $${parsedLimitPrice.toFixed(2)}`
      );
      return;
    }

    onExecuteOrder({
      symbol,
      side: direction,
      qty: effectiveBaseQty,
      orderType,
      stopLoss: Number.isFinite(parsedStop) && parsedStop > 0 ? parsedStop : null,
      takeProfit: Number.isFinite(parsedTarget) && parsedTarget > 0 ? parsedTarget : null,
      executionClass,
    });
    setTicketNotice(
      executionClass === 'DISCRETIONARY_OVERRIDE'
        ? `Filled ${direction} ${effectiveBaseQty.toFixed(4)} ${symbol} (DISCRETIONARY_OVERRIDE)`
        : `Filled ${direction} ${effectiveBaseQty.toFixed(4)} ${symbol} (DISCIPLINED)`
    );
  };

  const topAsks = orderBook ? [...orderBook.asks.slice(0, 5)].reverse() : [];
  const topBids = orderBook ? orderBook.bids.slice(0, 5) : [];
  const maxTopNotional = Math.max(
    ...topAsks.map((a) => a.notionalUsd),
    ...topBids.map((b) => b.notionalUsd),
    1
  );

  const activeRr = g5Core ? g5Core.netRR : risk?.rrRatio ?? null;
  const rrColor =
    activeRr !== null && activeRr >= 3.0
      ? 'text-[var(--accent-inflow)]'
      : 'text-[var(--accent-outflow)]';
  const cvdColor =
    cvd1sUsd > 0
      ? 'text-[var(--accent-inflow)]'
      : cvd1sUsd < 0
        ? 'text-[var(--accent-outflow)]'
        : 'text-[var(--text-muted)]';
  const imbalancePct = orderBook ? orderBook.imbalance * 100 : 0;
  const imbalanceColor =
    imbalancePct > 3
      ? 'text-[var(--accent-inflow)]'
      : imbalancePct < -3
        ? 'text-[var(--accent-outflow)]'
        : 'text-[var(--accent-macro)]';

  const baseAsset = symbol.replace('USDT', '');

  return (
    <aside
      aria-label="Execution ticket, live order book, and FIFO ledger"
      data-testid="inferno-execution-sidebar"
      className="flex h-full flex-col bg-[var(--bg-subtle)]"
    >
      {/* Top 4-Tab Hairline Switcher: [ EXECUTE ] | [ BOOK ] | [ LEDGER ] | [ LAB ] */}
      <div className="flex items-center justify-between gap-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5">
        <div
          className="inline-flex items-center gap-0.5 rounded-[var(--radius-panel)] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1"
          role="tablist"
          aria-label="Execution sidebar views"
        >
          {(
            [
              {
                id: 'EXECUTE',
                label: 'EXECUTE',
                count: journalState.openLots.length + (journalState.pendingOrders?.length ?? 0),
              },
              { id: 'BOOK', label: 'BOOK', count: 0 },
              {
                id: 'LEDGER',
                label: 'LEDGER',
                count: journalState.closedTrades.length,
              },
              { id: 'LAB', label: 'LAB', count: 0 },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`sidebar-tab-${tab.id.toLowerCase()}`}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[34px] cursor-pointer rounded-[var(--radius-control)] px-2 py-1 font-mono text-[9.5px] tracking-[0.05em] transition-colors duration-[160ms] ease-[cubic-bezier(0.2,0,0,1)] lg:min-h-0 ${
                  active
                    ? 'bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
                {tab.count > 0 && (
                  <span className="ml-1 text-[9px] text-[var(--accent-macro)]">{tab.count}</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="shrink-0 text-right font-mono text-[9.5px] tabular-nums">
          <span className="text-[var(--text-muted)]">EQ </span>
          <span className="text-[var(--text-primary)]" data-testid="paper-account-equity">
            ${accountSummary.totalEquityUsd.toLocaleString(undefined, { maximumFractionDigits: 0 })}
          </span>
        </div>
      </div>

      {/* TAB 1: EXECUTE (Gate 5 Geometry + Order Ticket + Open FIFO Lots) */}
      {activeTab === 'EXECUTE' && (
        <div
          className="flex flex-1 flex-col divide-y divide-[var(--border-hairline)] overflow-y-auto"
          data-testid="sidebar-panel-execute"
        >
          {/* Compact Gate 5 Structural Risk Geometry */}
          <section
            className="px-3.5 py-2.5"
            data-testid="gate5-risk-geometry-section"
            onMouseEnter={() => onGate5HoverChange?.(true)}
            onMouseLeave={() => onGate5HoverChange?.(false)}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[10px] font-semibold tracking-[0.1em] text-[var(--text-primary)]">
                GATE 5 · STRUCTURAL RISK GEOMETRY
              </h2>
              <span
                className={`font-mono text-[10px] font-medium tabular-nums ${
                  direction === 'LONG' ? 'text-[var(--accent-inflow)]' : 'text-[var(--accent-outflow)]'
                }`}
              >
                {symbol} · {direction}
              </span>
            </div>

            {isVetoed && craneStrike && (
              <div
                data-testid="crane-veto-banner"
                className="mt-1.5 border border-[var(--accent-outflow)]/30 bg-[var(--bg-surface)] px-2 py-1 font-mono text-[9.5px] leading-snug text-[var(--accent-outflow)]/90"
              >
                VETOED BY GATE {craneStrike.vetoedByGate} · {craneStrike.craneState} ({craneStrike.craneScore}/100) · primary execute locked.
              </div>
            )}

            {g5Core ? (
              <div
                className="mt-2 grid grid-cols-3 gap-2 font-mono text-[10px] tabular-nums"
                data-testid="gate5-active-geometry"
              >
                <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1">
                  <div className="text-[9px] text-[var(--text-muted)]">ENTRY CE50</div>
                  <div className="mt-0.5 text-[var(--text-primary)]">{fmtPrice(g5Core.entry)}</div>
                </div>
                <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1">
                  <div className="text-[9px] text-[var(--text-muted)]">
                    STOP ({risk ? `-${risk.riskPct.toFixed(1)}%` : '--'})
                  </div>
                  <div className="mt-0.5 text-[var(--accent-outflow)]">{fmtPrice(g5Core.stopLoss)}</div>
                </div>
                <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1">
                  <div className="text-[9px] text-[var(--text-muted)]">
                    TP1 POC ({risk ? `+${risk.rewardPct.toFixed(1)}%` : '--'})
                  </div>
                  <div className="mt-0.5 text-[var(--accent-inflow)]">{fmtPrice(g5Core.tp1Poc)}</div>
                </div>
              </div>
            ) : (
              <div
                data-testid="gate5-awaiting-fvg"
                className="mt-2 border border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface)]/70 px-2.5 py-2 font-mono text-[10px] text-[var(--accent-macro)]"
              >
                Awaiting LTF Displacement MSS + FVG CE50
              </div>
            )}

            <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] tabular-nums">
              <span className="text-[var(--text-muted)]">
                NET R:R{' '}
                <span className={`font-semibold ${rrColor}`}>
                  {g5Core ? `${g5Core.netRR.toFixed(2)}R` : '-- (min 3.0R)'}
                </span>
              </span>
              <span className="text-[var(--text-muted)]">
                G0 MULT{' '}
                <span
                  className={
                    gate0RawMult >= 1
                      ? 'text-[var(--accent-inflow)]'
                      : gate0RawMult > 0
                        ? 'text-[var(--accent-macro)]'
                        : 'text-[var(--accent-outflow)]'
                  }
                >
                  {risk ? `${gate0RawMult.toFixed(2)}x (${risk.effectiveRiskBudgetPct.toFixed(2)}%)` : '--'}
                </span>
              </span>
            </div>
          </section>

          {/* Borderless FIFO Order Ticket */}
          <section className="px-3.5 py-2.5" data-testid="paper-order-ticket">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold tracking-[0.1em] text-[var(--text-primary)]">
                FIFO PAPER ORDER TICKET
              </span>
              <button
                type="button"
                onClick={handleSyncGate5}
                className="cursor-pointer font-mono text-[9.5px] text-[var(--text-muted)] transition-colors hover:text-[var(--accent-macro)]"
              >
                Sync G5
              </button>
            </div>

            {/* Order Type: LIMIT · MAKER | MARKET · TAKER | STOP-LIMIT */}
            <div
              className="mt-2 grid grid-cols-3 border border-[var(--border-hairline)] bg-[var(--bg-app)] p-0.5"
              role="group"
              aria-label="Paper order execution type"
            >
              {(
                [
                  { id: 'LIMIT_MAKER', label: 'LIMIT · MAKER' },
                  { id: 'MARKET_TAKER', label: 'MARKET · TAKER' },
                  { id: 'STOP_LIMIT', label: 'STOP-LIMIT' },
                ] as const
              ).map((opt) => {
                const active = orderType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setOrderType(opt.id)}
                    aria-pressed={active}
                    data-testid={`order-type-${opt.id.toLowerCase()}`}
                    className={`min-h-[36px] cursor-pointer px-1 py-1 font-mono text-[8.5px] tracking-[0.03em] transition-colors lg:min-h-0 ${
                      active
                        ? 'bg-[var(--bg-elevated)] font-medium text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Compact Stop Trigger + Limit Price pair when STOP-LIMIT selected */}
            {orderType === 'STOP_LIMIT' && (
              <div
                className="mt-2 grid grid-cols-2 gap-2 border border-[var(--accent-macro)]/30 bg-[var(--bg-surface)] p-2"
                data-testid="stop-limit-inputs"
              >
                <div>
                  <label
                    htmlFor="ticket-stop-trigger-input"
                    className="block font-mono text-[9px] text-[var(--accent-macro)]"
                  >
                    STOP TRIGGER
                  </label>
                  <input
                    id="ticket-stop-trigger-input"
                    type="number"
                    step="any"
                    value={stopTriggerInput}
                    onChange={(e) => setStopTriggerInput(e.target.value)}
                    data-testid="ticket-stop-trigger-input"
                    className="mt-0.5 min-h-[36px] w-full border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2 py-1 font-mono text-[10.5px] tabular-nums text-[var(--text-primary)] focus:border-[var(--accent-macro)] focus:outline-none lg:min-h-0"
                  />
                </div>
                <div>
                  <label
                    htmlFor="ticket-limit-price-input"
                    className="block font-mono text-[9px] text-[var(--accent-macro)]"
                  >
                    LIMIT PRICE
                  </label>
                  <input
                    id="ticket-limit-price-input"
                    type="number"
                    step="any"
                    value={limitPriceInput}
                    onChange={(e) => setLimitPriceInput(e.target.value)}
                    data-testid="ticket-limit-price-input"
                    className="mt-0.5 min-h-[36px] w-full border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2 py-1 font-mono text-[10.5px] tabular-nums text-[var(--text-primary)] focus:border-[var(--accent-macro)] focus:outline-none lg:min-h-0"
                  />
                </div>
              </div>
            )}

            {/* Size input with USD / BASE unit toggle + Auto */}
            <div className="mt-2">
              <div className="flex items-center justify-between text-[9.5px]">
                <label htmlFor="ticket-size-input" className="font-mono text-[var(--text-muted)]">
                  SIZE ({sizeUnit === 'USD' ? 'USD NOTIONAL' : baseAsset})
                </label>
                <div className="flex items-center gap-1.5 font-mono">
                  <button
                    type="button"
                    onClick={() => handleSwitchUnit('USD')}
                    className={`cursor-pointer ${sizeUnit === 'USD' ? 'text-[var(--accent-macro)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}`}
                  >
                    USD
                  </button>
                  <span className="text-[var(--border-hairline)]">/</span>
                  <button
                    type="button"
                    onClick={() => handleSwitchUnit('BASE')}
                    className={`cursor-pointer ${sizeUnit === 'BASE' ? 'text-[var(--accent-macro)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}`}
                  >
                    {baseAsset}
                  </button>
                  <span className="text-[var(--border-hairline)]">·</span>
                  <button
                    type="button"
                    onClick={handleAutoSize}
                    className="cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    Auto
                  </button>
                </div>
              </div>
              <input
                id="ticket-size-input"
                type="number"
                step="any"
                min="0"
                value={sizeInput}
                onChange={(e) => setSizeInput(e.target.value)}
                data-testid="ticket-size-input"
                className="mt-1 min-h-[40px] w-full border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-1.5 font-mono text-[11.5px] tabular-nums text-[var(--text-primary)] focus:border-[var(--accent-macro)] focus:outline-none lg:min-h-0"
              />
            </div>

            {/* Editable Stop Loss & Take Profit */}
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="ticket-stop-input" className="block font-mono text-[9.5px] text-[var(--text-muted)]">
                  STOP LOSS
                </label>
                <input
                  id="ticket-stop-input"
                  type="number"
                  step="any"
                  value={stopInput}
                  onChange={(e) => setStopInput(e.target.value)}
                  data-testid="ticket-stop-input"
                  className="mt-0.5 min-h-[40px] w-full border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2 py-1 font-mono text-[11px] tabular-nums text-[var(--accent-outflow)] focus:border-[var(--accent-macro)] focus:outline-none lg:min-h-0"
                />
              </div>
              <div>
                <label htmlFor="ticket-target-input" className="block font-mono text-[9.5px] text-[var(--text-muted)]">
                  TAKE PROFIT
                </label>
                <input
                  id="ticket-target-input"
                  type="number"
                  step="any"
                  value={targetInput}
                  onChange={(e) => setTargetInput(e.target.value)}
                  data-testid="ticket-target-input"
                  className="mt-0.5 min-h-[40px] w-full border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2 py-1 font-mono text-[11px] tabular-nums text-[var(--accent-inflow)] focus:border-[var(--accent-macro)] focus:outline-none lg:min-h-0"
                />
              </div>
            </div>

            {/* Inline 1D Expected Move Target Sanity Warning */}
            {(() => {
              if (!expectedMove || expectedMove.symbol !== symbol) return null;
              const checkTarget =
                Number.isFinite(parsedTarget) && parsedTarget > 0
                  ? parsedTarget
                  : g5Core?.tp1Poc ?? risk?.targetPrice ?? null;
              const emMult = computeTargetEmMultiple(
                expectedMove.anchorPrice,
                checkTarget,
                expectedMove.sigmaDaily
              );
              if (emMult === null || emMult <= 1.0) return null;
              return (
                <div
                  data-testid="execute-em-warning"
                  className="mt-1.5 flex items-center gap-1.5 border border-[var(--accent-macro)]/35 bg-[var(--bg-surface)] px-2 py-1 font-mono text-[9px] tabular-nums text-[var(--accent-macro)]"
                >
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>
                    Target {emMult.toFixed(1)}x outside 1D EM (±{expectedMove.em1dPct.toFixed(1)}%)
                  </span>
                </div>
              );
            })()}

            {/* Live Microstructure Friction Readout */}
            <div
              className="mt-2 flex items-center justify-between border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[9.5px] tabular-nums"
              data-testid="ticket-friction-readout"
            >
              <span className="text-[var(--text-muted)]">
                FEE ({friction.feeBps}bp){' '}
                <span className="text-[var(--text-primary)]">${friction.feeUsd.toFixed(2)}</span>
              </span>
              <span className="text-[var(--text-muted)]">
                SLIP{' '}
                <span className={friction.slippageUsd > 0 ? 'text-[var(--accent-macro)]' : 'text-[var(--accent-inflow)]'}>
                  ${friction.slippageUsd.toFixed(2)} ({friction.halfSpreadBps.toFixed(3)}bp)
                </span>
              </span>
            </div>

            {/* Crane Strike Veto Interlock Execute Controls */}
            <div className="mt-2.5 space-y-1.5">
              {isVetoed ? (
                <>
                  <button
                    type="button"
                    disabled
                    data-testid="ticket-primary-locked"
                    className="flex min-h-[40px] w-full cursor-not-allowed items-center justify-center gap-1.5 border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-1.5 font-mono text-[10.5px] tracking-[0.06em] text-[var(--text-muted)] lg:min-h-0"
                  >
                    <Lock className="h-3 w-3 text-[var(--accent-outflow)]" />
                    LOCKED BY GATE {craneStrike?.vetoedByGate} VETO
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSubmitOrder('DISCRETIONARY_OVERRIDE')}
                    data-testid="ticket-override-execute"
                    className="min-h-[40px] w-full cursor-pointer border border-[var(--accent-outflow)]/50 bg-[var(--bg-app)] py-1.5 font-mono text-[10.5px] font-medium tracking-[0.04em] text-[var(--accent-outflow)] transition-colors hover:bg-[var(--accent-outflow)]/10 lg:min-h-0"
                  >
                    {orderType === 'STOP_LIMIT'
                      ? `Override & Arm Stop-Limit (${direction})`
                      : `Override Veto & Execute (${direction})`}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => handleSubmitOrder('DISCIPLINED')}
                  data-testid="ticket-primary-execute"
                  className={`min-h-[40px] w-full cursor-pointer border py-1.5 font-mono text-[10.5px] font-semibold tracking-[0.06em] transition-colors lg:min-h-0 ${
                    direction === 'LONG'
                      ? 'border-[var(--accent-inflow)]/60 bg-[var(--accent-inflow)]/15 text-[var(--accent-inflow)] hover:bg-[var(--accent-inflow)]/25'
                      : 'border-[var(--accent-outflow)]/60 bg-[var(--accent-outflow)]/15 text-[var(--accent-outflow)] hover:bg-[var(--accent-outflow)]/25'
                  }`}
                >
                  {orderType === 'STOP_LIMIT'
                    ? `ARM STOP-LIMIT ${direction} · ${effectiveBaseQty.toFixed(4)} ${baseAsset}`
                    : `EXECUTE ${direction} · ${effectiveBaseQty.toFixed(4)} ${baseAsset}`}
                </button>
              )}

              {ticketNotice && (
                <div
                  data-testid="ticket-fill-notice"
                  className="truncate font-mono text-[9.5px] text-[var(--accent-macro)]"
                >
                  {ticketNotice}
                </div>
              )}
            </div>
          </section>

          {/* Pending Armed Stop-Limit Orders */}
          {(journalState.pendingOrders?.length ?? 0) > 0 && (
            <section className="px-3.5 py-2" data-testid="pending-stop-limit-section">
              <div className="flex items-center justify-between font-mono text-[9.5px] text-[var(--accent-macro)]">
                <span className="font-sans text-[9.5px] font-semibold tracking-[0.1em]">
                  PENDING STOP-LIMIT ({journalState.pendingOrders!.length})
                </span>
                <span>ARMED</span>
              </div>
              <div className="mt-1.5 space-y-1">
                {journalState.pendingOrders!.map((ord) => (
                  <div
                    key={ord.id}
                    data-testid={`pending-order-${ord.id}`}
                    className="flex items-center justify-between gap-2 border border-[var(--accent-macro)]/35 bg-[var(--bg-surface)] px-2 py-1.5 font-mono text-[9.5px] tabular-nums"
                  >
                    <div className="min-w-0">
                      <span
                        className={
                          ord.side === 'LONG'
                            ? 'font-semibold text-[var(--accent-inflow)]'
                            : 'font-semibold text-[var(--accent-outflow)]'
                        }
                      >
                        {ord.side}
                      </span>{' '}
                      <span className="text-[var(--text-primary)]">{ord.symbol}</span>{' '}
                      <span className="text-[var(--text-muted)]">
                        {ord.qty.toFixed(4)} · Trig {fmtPrice(ord.stopTriggerPrice)} / Lim{' '}
                        {fmtPrice(ord.limitPrice)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onCancelPendingOrder(ord.id)}
                      data-testid={`cancel-pending-${ord.id}`}
                      aria-label={`Cancel pending stop-limit order ${ord.id}`}
                      className="shrink-0 cursor-pointer border border-[var(--border-hairline)] p-0.5 text-[var(--text-muted)] hover:border-[var(--accent-outflow)]/60 hover:text-[var(--accent-outflow)]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Open FIFO Lots with Live MTM Unrealized PnL + 1-Click Close 50% / Flatten */}
          <section className="flex-1 px-3.5 py-2.5" data-testid="open-fifo-lots-section">
            <div className="flex items-center justify-between font-mono text-[10px] tabular-nums">
              <span className="font-sans text-[10px] font-semibold tracking-[0.1em] text-[var(--text-primary)]">
                OPEN FIFO LOTS ({journalState.openLots.length})
              </span>
              <span
                className={
                  accountSummary.unrealizedPnlUsd > 0
                    ? 'text-[var(--accent-inflow)]'
                    : accountSummary.unrealizedPnlUsd < 0
                      ? 'text-[var(--accent-outflow)]'
                      : 'text-[var(--text-muted)]'
                }
              >
                MTM {fmtSignedUsd(accountSummary.unrealizedPnlUsd)}
              </span>
            </div>

            {symbolMultiCampaigns.length > 0 && (
              <div className="mt-2 space-y-1">
                {symbolMultiCampaigns.map((camp) => (
                  <div
                    key={camp.campaignId}
                    data-testid="open-campaign-net-be"
                    className="flex flex-wrap items-center justify-between gap-1.5 border border-[var(--accent-macro)]/40 bg-[var(--bg-surface)] px-2 py-1 font-mono text-[9px] tabular-nums"
                  >
                    <span className="text-[var(--accent-macro)]">
                      {camp.direction} CAMPAIGN ({camp.lotCount}L/{camp.partialCloseCount}T) · AVG {fmtPrice(camp.avgEntry)}
                    </span>
                    <span
                      className={
                        camp.isHouseMoney
                          ? 'font-semibold text-[var(--accent-inflow)]'
                          : 'font-semibold text-[var(--accent-macro)]'
                      }
                    >
                      {camp.isHouseMoney
                        ? 'HOUSE MONEY'
                        : `NET BE ${fmtPrice(camp.netBreakEvenPrice)}`}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {journalState.openLots.length === 0 ? (
              <div className="mt-3 border border-dashed border-[var(--border-hairline)] px-3 py-4 text-center font-mono text-[10px] text-[var(--text-muted)]">
                No open FIFO inventory. Every fill records an immutable Gate 0–5 snapshot.
              </div>
            ) : (
              <div className="mt-2 space-y-1.5">
                {journalState.openLots.map((lot) => {
                  const mark = markPrices[lot.symbol] ?? lot.entryPrice;
                  const uPnl = computeLotUnrealizedPnl(lot, mark);
                  const uColor =
                    uPnl > 0
                      ? 'text-[var(--accent-inflow)]'
                      : uPnl < 0
                        ? 'text-[var(--accent-outflow)]'
                        : 'text-[var(--text-secondary)]';
                  return (
                    <div
                      key={lot.id}
                      data-testid={`open-lot-${lot.id}`}
                      className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 font-mono text-[10px] tabular-nums"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={
                              lot.side === 'LONG'
                                ? 'font-semibold text-[var(--accent-inflow)]'
                                : 'font-semibold text-[var(--accent-outflow)]'
                            }
                          >
                            {lot.side}
                          </span>
                          <span className="text-[var(--text-primary)]">{lot.symbol}</span>
                          <span
                            className={`border px-1 py-px text-[8.5px] ${
                              lot.executionClass === 'DISCRETIONARY_OVERRIDE'
                                ? 'border-[var(--accent-outflow)]/40 text-[var(--accent-outflow)]'
                                : 'border-[var(--accent-inflow)]/40 text-[var(--accent-inflow)]'
                            }`}
                          >
                            {lot.executionClass === 'DISCRETIONARY_OVERRIDE' ? 'OVERRIDE' : 'DISCIPLINED'}
                          </span>
                        </div>
                        <span className={`font-semibold ${uColor}`}>{fmtSignedUsd(uPnl)}</span>
                      </div>

                      <div className="mt-1 flex items-center justify-between text-[9.5px] text-[var(--text-muted)]">
                        <span>
                          {lot.remainingQty.toFixed(4)} @ {fmtPrice(lot.entryPrice)}
                        </span>
                        <span>Fee ${lot.entryFeeUsd.toFixed(2)}</span>
                      </div>

                      {/* Trailing Stop Mode Switcher: OFF | % TRAIL | 2N VOL */}
                      <div className="mt-1.5 flex items-center justify-between gap-1.5 border-t border-[var(--border-hairline)]/60 pt-1.5 text-[9px]">
                        <div className="inline-flex items-center border border-[var(--border-hairline)] bg-[var(--bg-app)] p-0.5">
                          {(
                            [
                              { id: 'OFF', label: 'OFF' },
                              { id: 'PCT', label: '% TRAIL' },
                              { id: 'VOL_2N', label: '2N VOL' },
                            ] as const
                          ).map((tm) => {
                            const activeMode = (lot.trailingMode ?? 'OFF') === tm.id;
                            return (
                              <button
                                key={tm.id}
                                type="button"
                                onClick={() => onUpdateLotTrailing(lot.id, tm.id, lot.trailingPct ?? 1.5)}
                                data-testid={`lot-trail-${tm.id.toLowerCase()}-${lot.id}`}
                                className={`cursor-pointer px-1.5 py-0.5 text-[8.5px] transition-colors ${
                                  activeMode
                                    ? tm.id === 'OFF'
                                      ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                                      : 'bg-[var(--accent-outflow)]/20 font-semibold text-[var(--accent-outflow)]'
                                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                {tm.label}
                              </button>
                            );
                          })}
                        </div>
                        {lot.trailingStopPrice ? (
                          <span
                            data-testid={`lot-trail-price-${lot.id}`}
                            className="text-[9px] text-[var(--accent-outflow)]"
                          >
                            TRAIL {fmtPrice(lot.trailingStopPrice)}
                          </span>
                        ) : (
                          <span className="text-[8.5px] text-[var(--text-muted)]">
                            {wilderN ? `2N=$${(2 * wilderN).toFixed(1)}` : 'TRAIL OFF'}
                          </span>
                        )}
                      </div>

                      <div className="mt-1.5 flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onCloseLot(lot, 0.5)}
                          data-testid={`lot-close-50-${lot.id}`}
                          className="cursor-pointer border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2 py-0.5 text-[9.5px] text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-macro)]/50 hover:text-[var(--text-primary)]"
                        >
                          Close 50%
                        </button>
                        <button
                          type="button"
                          onClick={() => onCloseLot(lot, 1)}
                          data-testid={`lot-flatten-${lot.id}`}
                          className="cursor-pointer border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2 py-0.5 text-[9.5px] text-[var(--accent-outflow)] transition-colors hover:border-[var(--accent-outflow)]/50"
                        >
                          Flatten
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: BOOK (Existing Live Order-Book & Microstructure preserved untouched) */}
      {activeTab === 'BOOK' && (
        <section
          className="flex flex-1 flex-col overflow-y-auto px-3.5 py-3"
          data-testid="microstructure-section"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[10.5px] font-semibold tracking-[0.1em] text-[var(--text-primary)]">
              LIVE ORDER-BOOK &amp; MICROSTRUCTURE
            </h2>
            <span className="font-mono text-[9.5px] tabular-nums text-[var(--text-muted)]">
              @depth20 · 100ms
            </span>
          </div>

          {/* Key Microstructure Metrics */}
          <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-[10.5px]">
            <div className="flex items-baseline justify-between">
              <span className="text-[var(--text-muted)]">1s CVD</span>
              <span className={`font-mono tabular-nums ${cvdColor}`}>
                {fmtCompactUsd(cvd1sUsd)}
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-[var(--text-muted)]">Book Imb</span>
              <span className={`font-mono tabular-nums ${imbalanceColor}`}>
                {imbalancePct >= 0 ? '+' : ''}
                {imbalancePct.toFixed(1)}%
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-[var(--text-muted)]">Funding</span>
              <span className="font-mono tabular-nums text-[var(--text-primary)]">
                {symbol === 'PAXGUSDT'
                  ? 'Spot-Only'
                  : `${fundingRate >= 0 ? '+' : ''}${(fundingRate * 100).toFixed(4)}%`}
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-[var(--text-muted)]">Basis</span>
              <span className="font-mono tabular-nums text-[var(--text-primary)]">
                {symbol === 'PAXGUSDT'
                  ? '--'
                  : `${markSpotBasisPct >= 0 ? '+' : ''}${markSpotBasisPct.toFixed(3)}%`}
              </span>
            </div>
          </div>

          {/* Top 5 Ask / Bid Wall Concentration Table */}
          <div className="mt-3 flex-1">
            <div className="mb-1 flex items-center justify-between font-mono text-[9.5px] tracking-[0.06em] text-[var(--text-muted)]">
              <span>PRICE</span>
              <span>SIZE</span>
              <span>WALL NOTIONAL</span>
            </div>

            {orderBook ? (
              <div className="space-y-px font-mono text-[10.5px] tabular-nums">
                {topAsks.map((ask, idx) => {
                  const pct = Math.min(100, (ask.notionalUsd / maxTopNotional) * 100);
                  return (
                    <div
                      key={`ask-${idx}-${ask.price}`}
                      className="relative flex items-center justify-between px-1.5 py-[3px]"
                    >
                      <div
                        className="pointer-events-none absolute inset-y-0 right-0 bg-[var(--accent-outflow)]/12"
                        style={{ width: `${pct.toFixed(1)}%` }}
                      />
                      <span className="relative text-[var(--accent-outflow)]">
                        {ask.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                      <span className="relative text-[var(--text-secondary)]">{fmtBookSize(ask.quantity)}</span>
                      <span className="relative text-[var(--text-primary)]">
                        ${Math.round(ask.notionalUsd).toLocaleString()}
                      </span>
                    </div>
                  );
                })}

                <div className="my-1.5 flex items-center justify-between border-y border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-1 text-[10px]">
                  <span className="text-[var(--text-muted)]">SPREAD</span>
                  <span className="text-[var(--accent-macro)]">{formatSpreadReadout(orderBook)}</span>
                </div>

                {topBids.map((bid, idx) => {
                  const pct = Math.min(100, (bid.notionalUsd / maxTopNotional) * 100);
                  return (
                    <div
                      key={`bid-${idx}-${bid.price}`}
                      className="relative flex items-center justify-between px-1.5 py-[3px]"
                    >
                      <div
                        className="pointer-events-none absolute inset-y-0 right-0 bg-[var(--accent-inflow)]/12"
                        style={{ width: `${pct.toFixed(1)}%` }}
                      />
                      <span className="relative text-[var(--accent-inflow)]">
                        {bid.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                      <span className="relative text-[var(--text-secondary)]">{fmtBookSize(bid.quantity)}</span>
                      <span className="relative text-[var(--text-primary)]">
                        ${Math.round(bid.notionalUsd).toLocaleString()}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="py-6 text-center font-mono text-[10.5px] text-[var(--text-muted)]">
                Connecting to Binance @depth20@100ms...
              </div>
            )}
          </div>

          {/* Collapsible Live Crypto RSS Catalysts Strip (top 5 timestamped headlines) */}
          <div
            className="mt-3 border border-[var(--border-hairline)] bg-[var(--bg-app)]"
            data-testid="book-catalysts-section"
          >
            <button
              type="button"
              onClick={() => setCatalystsOpen((prev) => !prev)}
              aria-expanded={catalystsOpen}
              data-testid="book-catalysts-toggle"
              className="flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left font-mono text-[9.5px] tracking-[0.05em] transition-colors hover:bg-[var(--bg-surface)]"
            >
              <span className="inline-flex min-w-0 items-center gap-1.5 text-[var(--accent-macro)]">
                {catalystsOpen ? (
                  <ChevronDown className="h-3 w-3 shrink-0" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0" />
                )}
                <span className="shrink-0">CATALYSTS ({catalysts.slice(0, 5).length})</span>
                {!catalystsOpen && catalysts[0] && (
                  <span
                    title={catalysts[0].title}
                    className="truncate font-sans text-[10px] font-normal tracking-normal text-[var(--text-secondary)]"
                  >
                    · {catalysts[0].title}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-[8.5px] text-[var(--text-muted)]">
                {catalystsLoading ? 'SYNC' : catalystsOpen ? 'HIDE' : 'RSS'}
              </span>
            </button>

            {catalystsOpen && (
              <div
                data-testid="book-catalysts-list"
                className="divide-y divide-[var(--border-hairline)]/60 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
              >
                {catalysts.length === 0 ? (
                  <div className="px-2.5 py-2 font-mono text-[9.5px] text-[var(--text-muted)]">
                    {catalystsLoading
                      ? 'Fetching live RSS crypto catalysts...'
                      : 'No fresh headlines within 36h window.'}
                  </div>
                ) : (
                  catalysts.slice(0, 5).map((item, idx) => (
                    <a
                      key={`${item.url}-${idx}`}
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={item.title}
                      data-testid={`catalyst-item-${idx}`}
                      className="block px-2.5 py-1.5 transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] hover:bg-[var(--bg-surface)]"
                    >
                      <div className="flex items-start justify-between gap-1.5 text-[10.5px] leading-snug text-[var(--text-primary)]">
                        <span className="min-w-0 break-words">{item.title}</span>
                        <ExternalLink className="mt-0.5 h-2.5 w-2.5 shrink-0 text-[var(--text-muted)]" />
                      </div>
                      <div className="mt-0.5 flex items-center justify-between font-mono text-[8.5px] tabular-nums text-[var(--text-muted)]">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={
                              item.relevance === 'SYMBOL'
                                ? 'text-[var(--accent-macro)]'
                                : item.relevance === 'MACRO'
                                  ? 'text-[var(--accent-inflow)]'
                                  : 'text-[var(--text-muted)]'
                            }
                          >
                            {item.relevance}
                          </span>
                          <span>· {item.source}</span>
                        </span>
                        <span>{item.ageLabel}</span>
                      </div>
                    </a>
                  ))
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* TAB 3: LEDGER (Discipline Analytics Strip + Closed FIFO Trades + CSV/JSON Export) */}
      {activeTab === 'LEDGER' && (
        <div
          className="flex flex-1 flex-col overflow-hidden"
          data-testid="sidebar-panel-ledger"
        >
          {/* Collapsible Desk Rules (N/3) Memory Strip */}
          <div
            className="border-b border-[var(--border-hairline)] bg-[var(--bg-app)]"
            data-testid="ledger-desk-rules-section"
          >
            <button
              type="button"
              onClick={() => setDeskRulesOpen((prev) => !prev)}
              aria-expanded={deskRulesOpen}
              data-testid="ledger-desk-rules-toggle"
              className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-left font-mono text-[9.5px] tracking-[0.05em] transition-colors hover:bg-[var(--bg-surface)]"
            >
              <span className="inline-flex items-center gap-1.5 text-[var(--accent-macro)]">
                {deskRulesOpen ? (
                  <ChevronDown className="h-3 w-3 shrink-0" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0" />
                )}
                <span>
                  Desk Rules ({deskRules.length}/{MAX_DESK_RULES})
                </span>
              </span>
              <span className="text-[9px] text-[var(--text-muted)]">
                {deskRulesOpen ? 'HIDE' : 'MEMORY'}
              </span>
            </button>

            {deskRulesOpen && (
              <div
                data-testid="ledger-desk-rules-list"
                className="border-t border-[var(--border-hairline)]/70 bg-[var(--bg-subtle)] px-3 py-2 font-mono text-[10px]"
              >
                {deskRules.length === 0 ? (
                  <div className="text-[9.5px] text-[var(--text-muted)]">
                    No active Desk Rules yet. Use Tutor &ldquo;Reflect &amp; Update Rules&rdquo; to distill one.
                  </div>
                ) : (
                  <ul className="space-y-1.5">
                    {deskRules.map((rule, idx) => (
                      <li
                        key={rule.id}
                        data-testid={`desk-rule-item-${idx}`}
                        className="flex items-start justify-between gap-2 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5 text-[10px] leading-snug text-[var(--text-primary)]"
                      >
                        <span className="min-w-0 break-words">
                          <span className="mr-1 text-[var(--accent-macro)]">#{idx + 1}</span>
                          {rule.text}
                        </span>
                        {onDeleteDeskRule && (
                          <button
                            type="button"
                            onClick={() => onDeleteDeskRule(rule.id)}
                            data-testid={`delete-desk-rule-${rule.id}`}
                            aria-label={`Delete Desk Rule ${idx + 1}`}
                            className="shrink-0 cursor-pointer border border-[var(--border-hairline)] p-0.5 text-[var(--text-muted)] transition-colors hover:border-[var(--accent-outflow)]/50 hover:text-[var(--accent-outflow)]"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Upgraded Discipline + Standardized R-Multiple & Fee-Cliff Analytics Strip */}
          <div
            className="grid grid-cols-2 gap-px border-b border-[var(--border-hairline)] bg-[var(--border-hairline)] font-mono tabular-nums"
            data-testid="discipline-analytics-strip"
          >
            <div className="bg-[var(--bg-surface)] px-3 py-2">
              <div className="text-[9px] tracking-[0.06em] text-[var(--text-muted)]">
                DISCIPLINED PNL ({analytics.disciplinedCount})
              </div>
              <div
                className={`mt-0.5 text-[11px] font-semibold ${
                  analytics.disciplinedPnlUsd >= 0
                    ? 'text-[var(--accent-inflow)]'
                    : 'text-[var(--accent-outflow)]'
                }`}
              >
                {fmtSignedUsd(analytics.disciplinedPnlUsd)}
              </div>
            </div>
            <div className="bg-[var(--bg-surface)] px-3 py-2">
              <div className="text-[9px] tracking-[0.06em] text-[var(--text-muted)]">
                OVERRIDE PNL ({analytics.overrideCount})
              </div>
              <div
                className={`mt-0.5 text-[11px] font-semibold ${
                  analytics.overridePnlUsd > 0
                    ? 'text-[var(--accent-inflow)]'
                    : analytics.overridePnlUsd < 0
                      ? 'text-[var(--accent-outflow)]'
                      : 'text-[var(--text-secondary)]'
                }`}
              >
                {fmtSignedUsd(analytics.overridePnlUsd)}
              </div>
            </div>

            {/* 4 Standardized R-Multiple & Fee-Cliff KPIs */}
            <div className="bg-[var(--bg-surface)] px-3 py-1.5" data-testid="ledger-kpi-net-gross-r">
              <div className="text-[8.5px] tracking-[0.06em] text-[var(--text-muted)]">
                NET vs. GROSS R
              </div>
              <div className="mt-0.5 text-[10.5px]">
                <span
                  className={`font-semibold ${
                    analytics.totalNetR >= 0
                      ? 'text-[var(--accent-inflow)]'
                      : 'text-[var(--accent-outflow)]'
                  }`}
                >
                  {analytics.totalNetR >= 0 ? '+' : ''}
                  {analytics.totalNetR.toFixed(2)}R
                </span>
                <span className="text-[9.5px] text-[var(--text-muted)]">
                  {' '}
                  / {analytics.totalGrossR >= 0 ? '+' : ''}
                  {analytics.totalGrossR.toFixed(2)}R
                </span>
              </div>
            </div>

            <div className="bg-[var(--bg-surface)] px-3 py-1.5" data-testid="ledger-kpi-max-dd-r">
              <div className="text-[8.5px] tracking-[0.06em] text-[var(--text-muted)]">
                MAX DD (R)
              </div>
              <div className="mt-0.5 text-[10.5px] font-semibold text-[var(--accent-outflow)]">
                -{analytics.maxDrawdownR.toFixed(2)}R
              </div>
            </div>

            <div className="bg-[var(--bg-surface)] px-3 py-1.5" data-testid="ledger-kpi-top-trade-share">
              <div className="flex items-center justify-between text-[8.5px] tracking-[0.06em] text-[var(--text-muted)]">
                <span>TOP-TRADE SHARE</span>
                {analytics.topTradeOutlierPct > 50 && (
                  <span className="inline-flex items-center gap-0.5 border border-[var(--accent-macro)]/50 bg-[var(--accent-macro)]/10 px-1 text-[8px] text-[var(--accent-macro)]">
                    <AlertTriangle className="h-2.5 w-2.5" />
                    &gt;50%
                  </span>
                )}
              </div>
              <div
                className={`mt-0.5 text-[10.5px] font-semibold ${
                  analytics.topTradeOutlierPct > 50
                    ? 'text-[var(--accent-macro)]'
                    : 'text-[var(--text-primary)]'
                }`}
              >
                {analytics.topTradeOutlierPct.toFixed(1)}%
              </div>
            </div>

            <div className="bg-[var(--bg-surface)] px-3 py-1.5" data-testid="ledger-kpi-fee-drag">
              <div className="text-[8.5px] tracking-[0.06em] text-[var(--text-muted)]">
                FEE DRAG
              </div>
              <div className="mt-0.5 text-[10.5px] text-[var(--accent-macro)]">
                -${analytics.totalDragUsd.toFixed(2)}
                <span className="text-[9.5px] text-[var(--text-muted)]">
                  {' '}
                  (-{analytics.totalFeeDragR.toFixed(2)}R)
                </span>
              </div>
            </div>
          </div>

          {/* Collapsible Attribution & UTC Rollups Section */}
          <div
            className="border-b border-[var(--border-hairline)] bg-[var(--bg-app)]"
            data-testid="ledger-attribution-section"
          >
            <button
              type="button"
              onClick={() => setAttributionOpen((prev) => !prev)}
              aria-expanded={attributionOpen}
              data-testid="ledger-attribution-toggle"
              className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-left font-mono text-[9.5px] tracking-[0.05em] transition-colors hover:bg-[var(--bg-surface)]"
            >
              <span className="inline-flex items-center gap-1.5 text-[var(--text-primary)]">
                {attributionOpen ? (
                  <ChevronDown className="h-3 w-3 shrink-0 text-[var(--accent-macro)]" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0 text-[var(--accent-macro)]" />
                )}
                <span>Attribution &amp; Rollups</span>
              </span>
              <span className="text-[8.5px] text-[var(--text-muted)]">
                {attributionOpen ? 'HIDE' : 'SECTOR · PLAYBOOK · UTC'}
              </span>
            </button>

            {attributionOpen && (
              <div
                data-testid="ledger-attribution-panel"
                className="border-t border-[var(--border-hairline)]/70 bg-[var(--bg-subtle)] px-3 py-2 font-mono text-[9.5px] tabular-nums"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div
                    className="inline-flex border border-[var(--border-hairline)] bg-[var(--bg-app)] p-0.5"
                    role="group"
                    aria-label="Attribution grouping"
                  >
                    {(
                      [
                        { id: 'SECTOR', label: 'Sector' },
                        { id: 'PLAYBOOK', label: 'Playbook' },
                        { id: 'UTC', label: 'UTC Rollup' },
                      ] as const
                    ).map((pill) => {
                      const active = attributionView === pill.id;
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          onClick={() => setAttributionView(pill.id)}
                          data-testid={`attr-pill-${pill.id.toLowerCase()}`}
                          className={`cursor-pointer px-2 py-0.5 text-[8.5px] transition-colors ${
                            active
                              ? 'bg-[var(--bg-elevated)] font-semibold text-[var(--text-primary)]'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {pill.label}
                        </button>
                      );
                    })}
                  </div>

                  {attributionView === 'UTC' && (
                    <div
                      className="inline-flex border border-[var(--border-hairline)] bg-[var(--bg-app)] p-0.5"
                      role="group"
                      aria-label="UTC rollup granularity"
                    >
                      {(
                        [
                          { id: 'UTC_DAY', label: 'D' },
                          { id: 'UTC_WEEK', label: 'W' },
                          { id: 'UTC_MONTH', label: 'M' },
                        ] as const
                      ).map((g) => (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => setUtcGranularity(g.id)}
                          data-testid={`utc-granularity-${g.label.toLowerCase()}`}
                          className={`cursor-pointer px-1.5 py-0.5 text-[8.5px] transition-colors ${
                            utcGranularity === g.id
                              ? 'bg-[var(--bg-elevated)] font-semibold text-[var(--accent-macro)]'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {g.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {attributionReport.buckets.length === 0 ? (
                  <div className="mt-2 text-[9px] text-[var(--text-muted)]">
                    Close at least 1 FIFO lot to populate attribution buckets.
                  </div>
                ) : (
                  <div className="mt-2 max-h-[150px] space-y-1.5 overflow-y-auto pr-0.5">
                    {(() => {
                      const maxAbsR = Math.max(
                        ...attributionReport.buckets.map((b) => Math.abs(b.netR)),
                        0.25
                      );
                      return attributionReport.buckets.map((bucket) => {
                        const barWidthPct = Math.min(100, (Math.abs(bucket.netR) / maxAbsR) * 100);
                        const isPos = bucket.netR >= 0;
                        return (
                          <div
                            key={bucket.key}
                            data-testid={`attr-bucket-${bucket.key}`}
                            className="space-y-0.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-[9px]">
                              <span className="truncate text-[var(--text-primary)]">
                                {bucket.label}
                              </span>
                              <span className="shrink-0 space-x-1.5">
                                <span
                                  className={
                                    isPos
                                      ? 'font-semibold text-[var(--accent-inflow)]'
                                      : 'font-semibold text-[var(--accent-outflow)]'
                                  }
                                >
                                  {bucket.netR >= 0 ? '+' : ''}
                                  {bucket.netR.toFixed(2)}R
                                </span>
                                {attributionView === 'UTC' ? (
                                  <span
                                    className={
                                      bucket.netPnlUsd >= 0
                                        ? 'text-[var(--text-secondary)]'
                                        : 'text-[var(--accent-outflow)]'
                                    }
                                  >
                                    {fmtSignedUsd(bucket.netPnlUsd)}
                                  </span>
                                ) : (
                                  <span className="text-[var(--text-muted)]">
                                    {bucket.winRatePct.toFixed(0)}% · n={bucket.trades}
                                  </span>
                                )}
                              </span>
                            </div>
                            <div className="h-1 w-full bg-[var(--bg-app)]">
                              <div
                                className={`h-full ${
                                  isPos
                                    ? 'bg-[var(--accent-inflow)]'
                                    : 'bg-[var(--accent-outflow)]'
                                }`}
                                style={{ width: `${Math.max(4, barWidthPct).toFixed(1)}%` }}
                              />
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Scrollable Closed FIFO Trade Table (grouped by campaign for multi-fill campaigns; click row for frozen Gate 0-5 Audit) */}
          <div className="flex-1 overflow-y-auto px-3 py-2">
            {journalState.closedTrades.length === 0 ? (
              <div className="mt-4 border border-dashed border-[var(--border-hairline)] px-3 py-5 text-center font-mono text-[10px] text-[var(--text-muted)]">
                No closed FIFO trades yet. Execute and close or partially reduce a lot to populate discipline analytics.
              </div>
            ) : (
              <div className="space-y-1.5">
                {closedCampaignGroups.map((group) => {
                  const renderSingleTradeCard = (trade: ClosedFifoTrade, nested = false) => {
                    const expanded = expandedTradeId === trade.id;
                    const netColor =
                      trade.netPnlUsd > 0
                        ? 'text-[var(--accent-inflow)]'
                        : trade.netPnlUsd < 0
                          ? 'text-[var(--accent-outflow)]'
                          : 'text-[var(--text-secondary)]';
                    return (
                      <div
                        key={trade.id}
                        className={`font-mono text-[10px] tabular-nums ${
                          nested
                            ? 'border-t border-[var(--border-hairline)]/60 bg-[var(--bg-app)]/70'
                            : 'border border-[var(--border-hairline)] bg-[var(--bg-surface)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTradeId((prev) => (prev === trade.id ? null : trade.id))
                          }
                          data-testid={`closed-trade-row-${trade.id}`}
                          className="flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-elevated)]"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            {expanded ? (
                              <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                            ) : (
                              <ChevronRight className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                            )}
                            <span
                              className={
                                trade.side === 'LONG'
                                  ? 'text-[var(--accent-inflow)]'
                                  : 'text-[var(--accent-outflow)]'
                              }
                            >
                              {trade.side}
                            </span>
                            <span className="truncate text-[var(--text-primary)]">{trade.symbol}</span>
                            <span
                              className={`border px-1 py-px text-[8.5px] ${
                                trade.executionClass === 'DISCRETIONARY_OVERRIDE'
                                  ? 'border-[var(--accent-outflow)]/40 text-[var(--accent-outflow)]'
                                  : 'border-[var(--accent-inflow)]/40 text-[var(--accent-inflow)]'
                              }`}
                            >
                              {trade.executionClass === 'DISCRETIONARY_OVERRIDE' ? 'OVR' : 'DISC'}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {typeof trade.netR === 'number' && Number.isFinite(trade.netR) && (
                              <span
                                className={`border px-1 py-px text-[8.5px] ${
                                  trade.netR >= 0
                                    ? 'border-[var(--accent-inflow)]/40 text-[var(--accent-inflow)]'
                                    : 'border-[var(--accent-outflow)]/40 text-[var(--accent-outflow)]'
                                }`}
                              >
                                {trade.netR >= 0 ? '+' : ''}
                                {trade.netR.toFixed(2)}R
                              </span>
                            )}
                            <span className={`font-semibold ${netColor}`}>
                              {fmtSignedUsd(trade.netPnlUsd)}
                            </span>
                          </div>
                        </button>

                        <div className="flex items-center justify-between border-t border-[var(--border-hairline)]/60 px-2.5 py-1 text-[9.5px] text-[var(--text-muted)]">
                          <span className="truncate">
                            {trade.qty.toFixed(4)} · {fmtPrice(trade.entryPrice)} → {fmtPrice(trade.exitPrice)}
                          </span>
                          <span className="shrink-0">
                            {trade.sector ? `${trade.sector} · ` : ''}Drag ${(trade.feeUsd + trade.slippageUsd).toFixed(2)}
                          </span>
                        </div>

                        {expanded && (
                          <div
                            data-testid={`closed-trade-audit-${trade.id}`}
                            className="border-t border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-2 text-[9.5px] text-[var(--text-secondary)]"
                          >
                            <div className="flex items-center justify-between text-[9px] tracking-[0.06em] text-[var(--accent-macro)]">
                              <span>FROZEN GATE 0–5 AUDIT SNAPSHOT</span>
                              {trade.playbook && <span>{trade.playbook}</span>}
                            </div>
                            <div className="mt-1 grid grid-cols-2 gap-x-2 gap-y-0.5">
                              <span>Regime: {trade.auditSnapshot.macroRegimeLabel.split('·')[0].trim()}</span>
                              <span>H_t: {trade.auditSnapshot.hurstAsset?.toFixed(3) ?? '--'}</span>
                              <span>Z-Score: {trade.auditSnapshot.assetZScore >= 0 ? '+' : ''}{trade.auditSnapshot.assetZScore}σ</span>
                              <span>R:R: {trade.auditSnapshot.rrRatio?.toFixed(2) ?? '--'}R</span>
                              <span>POC: {fmtPrice(trade.auditSnapshot.vpPoc)}</span>
                              <span>Verdict: {trade.auditSnapshot.verdict}</span>
                            </div>
                            {trade.auditSnapshot.gates.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {trade.auditSnapshot.gates.map((g) => (
                                  <span
                                    key={g.gate}
                                    className={`border px-1 py-px text-[8.5px] ${
                                      g.status === 'PASS'
                                        ? 'border-[var(--accent-inflow)]/40 text-[var(--accent-inflow)]'
                                        : g.status === 'WARN'
                                          ? 'border-[var(--accent-macro)]/40 text-[var(--accent-macro)]'
                                          : g.status === 'VETO'
                                            ? 'border-[var(--accent-outflow)]/40 text-[var(--accent-outflow)]'
                                            : 'border-[var(--border-hairline)] text-[var(--text-muted)]'
                                    }`}
                                  >
                                    G{g.gate} {g.status}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  };

                  if (!group.isMultiFill) {
                    return renderSingleTradeCard(group.trades[0], false);
                  }

                  const campExpanded = expandedCampaignId === group.campaignId;
                  const campColor =
                    group.totalNetPnlUsd > 0
                      ? 'text-[var(--accent-inflow)]'
                      : group.totalNetPnlUsd < 0
                        ? 'text-[var(--accent-outflow)]'
                        : 'text-[var(--text-secondary)]';

                  return (
                    <div
                      key={group.campaignId}
                      className="border border-[var(--accent-macro)]/40 bg-[var(--bg-surface)] font-mono text-[10px] tabular-nums"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedCampaignId((prev) =>
                            prev === group.campaignId ? null : group.campaignId
                          )
                        }
                        data-testid={`closed-campaign-row-${group.campaignId}`}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[var(--bg-elevated)]"
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          {campExpanded ? (
                            <ChevronDown className="h-3 w-3 shrink-0 text-[var(--accent-macro)]" />
                          ) : (
                            <ChevronRight className="h-3 w-3 shrink-0 text-[var(--accent-macro)]" />
                          )}
                          <span
                            className={
                              group.side === 'LONG'
                                ? 'text-[var(--accent-inflow)]'
                                : 'text-[var(--accent-outflow)]'
                            }
                          >
                            {group.side}
                          </span>
                          <span className="truncate font-semibold text-[var(--text-primary)]">
                            {group.symbol}
                          </span>
                          <span className="border border-[var(--accent-macro)]/45 px-1 py-px text-[8px] text-[var(--accent-macro)]">
                            {group.trades.length} FILLS
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {group.totalNetR !== null && (
                            <span
                              className={`border px-1 py-px text-[8.5px] ${
                                group.totalNetR >= 0
                                  ? 'border-[var(--accent-inflow)]/40 text-[var(--accent-inflow)]'
                                  : 'border-[var(--accent-outflow)]/40 text-[var(--accent-outflow)]'
                              }`}
                            >
                              {group.totalNetR >= 0 ? '+' : ''}
                              {group.totalNetR.toFixed(2)}R
                            </span>
                          )}
                          <span className={`font-semibold ${campColor}`}>
                            {fmtSignedUsd(group.totalNetPnlUsd)}
                          </span>
                        </div>
                      </button>

                      <div className="flex items-center justify-between border-t border-[var(--border-hairline)]/60 px-2.5 py-1 text-[9px] text-[var(--text-muted)]">
                        <span>
                          CAMPAIGN · {group.sector} · {group.playbook}
                        </span>
                        <span>
                          {group.totalQty.toFixed(4)} · Drag ${group.totalDragUsd.toFixed(2)}
                        </span>
                      </div>

                      {campExpanded && (
                        <div data-testid={`closed-campaign-fills-${group.campaignId}`}>
                          {group.trades.map((tr) => renderSingleTradeCard(tr, true))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Export CSV / Export JSON Footer */}
          <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-app)] px-3 py-2">
            <span className="font-mono text-[9.5px] text-[var(--text-muted)]">
              FIFO LEDGER ({journalState.closedTrades.length})
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  triggerFileDownload(
                    `inferno-fifo-ledger-${new Date().toISOString().slice(0, 10)}.csv`,
                    serializeLedgerCsv(journalState.closedTrades),
                    'text/csv;charset=utf-8'
                  )
                }
                data-testid="export-ledger-csv"
                className="inline-flex cursor-pointer items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[9.5px] text-[var(--text-primary)] transition-colors hover:border-[var(--accent-macro)]/50"
              >
                <Download className="h-3 w-3 text-[var(--text-muted)]" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={() =>
                  triggerFileDownload(
                    `inferno-fifo-ledger-${new Date().toISOString().slice(0, 10)}.json`,
                    serializeLedgerJson(journalState),
                    'application/json;charset=utf-8'
                  )
                }
                data-testid="export-ledger-json"
                className="inline-flex cursor-pointer items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[9.5px] text-[var(--text-primary)] transition-colors hover:border-[var(--accent-macro)]/50"
              >
                <Download className="h-3 w-3 text-[var(--text-muted)]" />
                Export JSON
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: LAB (Zero-Lookahead Backtester + Constant-Value Volatility Harvester) */}
      {activeTab === 'LAB' && (
        <InfernoLabPanel
          symbol={symbol}
          interval={interval}
          candles={candles}
          currentPrice={currentPrice}
          initialEquityUsd={journalState.config.initialEquityUsd}
          dualHurst={dualHurst}
          cryptoFearGreedValue={cryptoFearGreedValue}
          lastBacktest={lastBacktest}
          onBacktestComplete={onBacktestComplete}
          plotTradesOnChart={plotTradesOnChart}
          onTogglePlotTrades={onTogglePlotTrades}
          pinnedRebalance={pinnedRebalance}
          onTogglePinRebalance={onTogglePinRebalance}
          derivativesForecast={derivativesForecast}
        />
      )}
    </aside>
  );
};
