import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Braces, X } from 'lucide-react';
import { useTickFlash } from '../hooks/useTickFlash';
import type { BacktestRunResult } from '../quant/backtestEngine';
import type { AiChartAnnotation } from '../quant/chartAnnotations';
import type { DerivativesForecast } from '../quant/derivativesForecast';
import type { ExpectedMoveResult } from '../quant/expectedMove';
import type { ForceOrderEvent, LiqHeatmapResult } from '../quant/liqHeatmap';
import type { OptionsGexResult } from '../quant/optionsGex';
import type { CanvasSpotlightLayer } from '../quant/spotlight';
import type {
  Candle,
  CraneStrikeResult,
  DualHurstResult,
  GannResult,
  GateEvaluation,
  GateStatus,
  InfernoInterval,
  InfernoSymbol,
  OrderBlocksResult,
  OrderBookSnapshot,
  TradeDirection,
  VolumeProfileResult,
} from '../quant/types';
import {
  formatSpreadReadout,
  INFERNO_INTERVALS,
} from '../services/infernoCandleService';
import {
  formatCryptoPrice,
  QUICK_PICK_SYMBOLS,
  type CryptoTickerItem,
} from '../services/cryptoUniverse';
import type { CryptoCatalystItem } from '../services/newsFeed';
import { CryptoSymbolPicker } from './CryptoSymbolPicker';
import { InfernoExecutionSidebar } from './InfernoExecutionSidebar';
import type { RebalanceCanvasLevels } from './InfernoLabPanel';
import {
  InfernoQuantCanvas,
  type Gate5CanvasPreview,
  type InfernoOverlayVisibility,
  type VolumeProfileScope,
} from './InfernoQuantCanvas';
import { MobileInfernoControls } from './MobileInfernoControls';
import type {
  ExecutionClass,
  OpenCampaignSummary,
  PaperJournalState,
  PaperLot,
  PaperOrderType,
  TrailingStopMode,
} from '../services/paperJournal';
import type { DeskRuleItem } from '../services/tradeMemory';
import {
  readWorkspacePreferences,
  saveWorkspacePreferences,
  WORKSPACE_RESTORED_EVENT,
  type WorkspaceBackupSnapshot,
  type WorkspaceRestoreMode,
} from '../services/workspaceBackup';

interface InfernoDeskWorkspaceProps {
  symbol: InfernoSymbol;
  interval: InfernoInterval;
  direction: TradeDirection;
  onSymbolChange: (symbol: InfernoSymbol) => void;
  onIntervalChange: (interval: InfernoInterval) => void;
  onDirectionChange: (direction: TradeDirection) => void;
  cryptoUniverse: CryptoTickerItem[];
  candles: Candle[];
  loading: boolean;
  errorMessage: string | null;
  wsStatus: 'CONNECTING' | 'LIVE' | 'RECONNECTING' | 'DISCONNECTED';
  currentPrice: number;
  markPrices: Partial<Record<InfernoSymbol, number>>;
  wilderN: number | null;
  cryptoFearGreedValue: number | null;
  orderBook: OrderBookSnapshot | null;
  cvd1sUsd: number;
  fundingRate: number;
  markSpotBasisPct: number;
  dualHurst: DualHurstResult | null;
  gann: GannResult | null;
  orderBlocks: OrderBlocksResult | null;
  volumeProfile: VolumeProfileResult | null;
  craneStrike: CraneStrikeResult | null;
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
  lastBacktest: BacktestRunResult | null;
  onBacktestComplete: (result: BacktestRunResult) => void;
  aiAnnotations: AiChartAnnotation[];
  onRemoveAnnotation: (id: string) => void;
  onClearAnnotations: () => void;
  onViewportRangeChange?: (range: { startIdx: number; endIdx: number }) => void;
  deskRules?: DeskRuleItem[];
  onDeleteDeskRule?: (ruleId: string) => void;
  openCampaigns?: OpenCampaignSummary[];
  expectedMove?: ExpectedMoveResult | null;
  liqHeatmap?: LiqHeatmapResult | null;
  optionsGex?: OptionsGexResult | null;
  forceOrders?: ForceOrderEvent[];
  derivativesForecast?: DerivativesForecast | null;
  catalysts?: CryptoCatalystItem[];
  catalystsLoading?: boolean;
  spotlightLayer?: CanvasSpotlightLayer;
  onSpotlightChange?: (layer: CanvasSpotlightLayer) => void;
  tutorSlot?: React.ReactNode;
}

function gateBadgeStyle(status: GateStatus): string {
  switch (status) {
    case 'PASS':
      return 'border-[var(--accent-inflow)]/40 text-[var(--accent-inflow)]';
    case 'WARN':
      return 'border-[var(--accent-macro)]/40 text-[var(--accent-macro)]';
    case 'VETO':
      return 'border-[var(--accent-outflow)]/40 text-[var(--accent-outflow)]';
    case 'BLOCKED':
    default:
      return 'border-[var(--border-hairline)] text-[var(--text-muted)]';
  }
}

const PROOF_LABEL_MAP: Record<string, string> = {
  liqScore: 'Liq',
  liquidityScore: 'Liq',
  fundingZScore: 'Funding Z',
  fundingRateZScore: 'Funding Z',
  fundingRatePct: 'Funding',
  fundingPct8h: 'Funding 8h',
  oiDeltaFlushPct: 'OI Flush',
  markSpotBasisPct: 'Basis',
  rawStatus: 'Raw',
  spreadBps: 'Spread',
  assetHurst: 'Hurst',
  hurst: 'Hurst',
  ratioHurst: 'Ratio H',
  volatilityZScore: 'Vol Z',
  absorptionIndex: 'Absorb',
  cvdScore: 'CVD Score',
  cvd1sUsd: '1s CVD',
  bookImbalancePct: 'Book Imb',
  sizeMultiplier: 'Size Mult',
  macroRegime: 'Regime',
  assetZScore: 'Asset Z',
  fedNetLiqDeltaPct: 'Net Liq',
  nearestObDistPct: 'Nearest OB',
  activeUnmitigatedObs: 'Unmit OBs',
  pocDistPct: 'POC Dist',
  gannConfluence: 'Gann Conf',
  displacementMss: 'MSS',
  fvgCe50: 'FVG CE50',
  rrRatio: 'Net R:R',
  netRR: 'Net R:R',
  stopLoss: 'Stop',
  targetPrice: 'TP1',
  tp1Poc: 'TP1 POC',
  entry: 'Entry',
  entryPrice: 'Entry',
  craneScore: 'Score',
};

function formatProofLabel(key: string): string {
  if (PROOF_LABEL_MAP[key]) return PROOF_LABEL_MAP[key];
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatMetricValue(key: string, val: number | string | boolean | null): string {
  if (val === null || val === undefined) return '--';
  if (typeof val === 'boolean') return val ? 'YES' : 'NO';
  if (typeof val === 'string') return val;
  const lower = key.toLowerCase();
  if (lower === 'liqscore' || lower === 'liquidityscore' || lower === 'cvdscore' || lower === 'cranescore') {
    return `${Math.round(val)}/100`;
  }
  if (lower.includes('zscore')) {
    return `${val >= 0 ? '+' : ''}${val.toFixed(2)}`;
  }
  if (lower.includes('bps')) {
    return `${val.toFixed(3)} bps`;
  }
  if (lower.includes('usd')) {
    const sign = val > 0 ? '+' : val < 0 ? '-' : '';
    return `${sign}$${Math.abs(val).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  }
  if (lower.includes('pct') || lower.includes('flush') || lower.includes('basis')) {
    return `${val >= 0 ? '+' : ''}${val.toFixed(2)}%`;
  }
  if (lower === 'rrratio' || lower === 'netrr') {
    return `${val.toFixed(2)}R`;
  }
  if (lower === 'sizemultiplier') {
    return `${val.toFixed(2)}x`;
  }
  if (Math.abs(val) >= 1000) {
    return val.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
  return String(val);
}

export const InfernoDeskWorkspace: React.FC<InfernoDeskWorkspaceProps> = ({
  symbol,
  interval,
  direction,
  onSymbolChange,
  onIntervalChange,
  onDirectionChange,
  cryptoUniverse,
  candles,
  loading,
  errorMessage,
  wsStatus,
  currentPrice,
  markPrices,
  wilderN,
  cryptoFearGreedValue,
  orderBook,
  cvd1sUsd,
  fundingRate,
  markSpotBasisPct,
  dualHurst,
  gann,
  orderBlocks,
  volumeProfile,
  craneStrike,
  journalState,
  onExecuteOrder,
  onCancelPendingOrder,
  onUpdateLotTrailing,
  onCloseLot,
  lastBacktest,
  onBacktestComplete,
  aiAnnotations,
  onRemoveAnnotation,
  onClearAnnotations,
  onViewportRangeChange,
  deskRules,
  onDeleteDeskRule,
  openCampaigns = [],
  expectedMove = null,
  liqHeatmap = null,
  optionsGex = null,
  forceOrders = [],
  derivativesForecast = null,
  catalysts = [],
  catalystsLoading = false,
  spotlightLayer = 'NONE',
  onSpotlightChange,
  tutorSlot,
}) => {
  const lastPriceFlash = useTickFlash(currentPrice);
  const [overlays, setOverlays] = useState<InfernoOverlayVisibility>(() => {
    const stored = readWorkspacePreferences().overlays;
    return {
      orderBlocks: stored.orderBlocks,
      volumeProfile: stored.volumeProfile,
      gannSq9: stored.gannSq9,
      expectedMove: stored.expectedMove,
      liqMap: stored.liqMap ?? false,
      gexOptions: stored.gexOptions ?? false,
    };
  });
  const [volumeProfileScope, setVolumeProfileScope] = useState<VolumeProfileScope>('1000B');

  useEffect(() => {
    saveWorkspacePreferences({ overlays });
  }, [overlays]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onWorkspaceRestored = (event: Event) => {
      const detail = (
        event as CustomEvent<{ mode: WorkspaceRestoreMode; snapshot: WorkspaceBackupSnapshot }>
      ).detail;
      if (detail?.mode === 'replace' && detail.snapshot?.preferences?.overlays) {
        const restored = detail.snapshot.preferences.overlays;
        setOverlays({
          orderBlocks: restored.orderBlocks,
          volumeProfile: restored.volumeProfile,
          gannSq9: restored.gannSq9,
          expectedMove: restored.expectedMove,
          liqMap: restored.liqMap ?? false,
          gexOptions: restored.gexOptions ?? false,
        });
      }
    };
    window.addEventListener(WORKSPACE_RESTORED_EVENT, onWorkspaceRestored);
    return () => window.removeEventListener(WORKSPACE_RESTORED_EVENT, onWorkspaceRestored);
  }, []);
  const [selectedGateIndex, setSelectedGateIndex] = useState<number | null>(null);
  const [showRawJson, setShowRawJson] = useState<boolean>(false);
  const [g5PreviewHovered, setG5PreviewHovered] = useState<boolean>(false);
  const [plotTradesOnChart, setPlotTradesOnChart] = useState<boolean>(false);
  const [pinnedRebalance, setPinnedRebalance] = useState<RebalanceCanvasLevels | null>(null);

  // Auto-clear backtest markers & pinned rebalance levels when switching symbol or interval
  useEffect(() => {
    setPlotTradesOnChart(false);
    setPinnedRebalance(null);
  }, [symbol, interval]);

  const plottedBacktestTrades = useMemo(() => {
    if (
      !plotTradesOnChart ||
      !lastBacktest ||
      lastBacktest.symbol !== symbol ||
      lastBacktest.interval !== interval
    ) {
      return [];
    }
    return lastBacktest.trades;
  }, [plotTradesOnChart, lastBacktest, symbol, interval]);

  const g5Preview = useMemo<Gate5CanvasPreview | null>(() => {
    const g5Core = craneStrike?.coreEvaluation?.gates.g5Geometry ?? null;
    if (g5Core) {
      return {
        entry: g5Core.entry,
        stopLoss: g5Core.stopLoss,
        tp1Poc: g5Core.tp1Poc,
        direction: g5Core.direction,
        isLiveG5: true,
      };
    }
    const risk = craneStrike?.riskGeometry ?? null;
    if (risk) {
      return {
        entry: risk.entryPrice,
        stopLoss: risk.stopLoss,
        tp1Poc: risk.targetPrice,
        direction: risk.direction,
        isLiveG5: false,
      };
    }
    return null;
  }, [craneStrike]);

  const symbolOpenLots = useMemo(
    () => journalState.openLots.filter((lot) => lot.symbol === symbol),
    [journalState.openLots, symbol]
  );

  const toggleOverlay = (key: keyof InfernoOverlayVisibility) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const selectedGate: GateEvaluation | null =
    selectedGateIndex !== null && craneStrike
      ? craneStrike.gates[selectedGateIndex] ?? null
      : null;

  const formattedJson = useMemo(() => {
    if (!showRawJson) return '';
    return JSON.stringify(
      {
        engine: 'INFERNO_V2_QUANT_ENGINE',
        instrument: {
          symbol,
          interval,
          htfInterval: craneStrike?.htfInterval ?? null,
          direction,
          candleCount: candles.length,
          livePrice: Number(currentPrice.toFixed(4)),
          streamStatus: wsStatus,
          spread: formatSpreadReadout(orderBook),
        },
        verdict: craneStrike
          ? {
              craneState: craneStrike.craneState,
              craneScore: craneStrike.craneScore,
              craneVetoReason: craneStrike.craneVetoReason,
              action: craneStrike.verdict,
              vetoedByGate: craneStrike.vetoedByGate,
              sizeMultiplier: craneStrike.sizeMultiplier,
            }
          : null,
        gates: craneStrike ? craneStrike.gates : [],
        riskGeometry: craneStrike?.riskGeometry ?? null,
        coreEvaluation: craneStrike?.coreEvaluation ?? null,
        quantTelemetry: {
          hurst: dualHurst
            ? {
                asset: {
                  H_t: dualHurst.asset.hurst,
                  regime: dualHurst.asset.regime,
                  rSquared: dualHurst.asset.rSquared,
                },
                btcPaxgRatio: {
                  H_t: dualHurst.btcPaxgRatio.hurst,
                  regime: dualHurst.btcPaxgRatio.regime,
                },
              }
            : null,
          volumeProfile: volumeProfile
            ? {
                poc: volumeProfile.poc,
                vah: volumeProfile.vah,
                val: volumeProfile.val,
                valueAreaVolumePct: volumeProfile.valueAreaVolumePct,
              }
            : null,
          gannSquareOf9: gann
            ? {
                pivotPrice: gann.pivotPrice,
                pivotType: gann.pivotType,
                activeConfluences: gann.activeConfluences,
              }
            : null,
          orderBlocks: orderBlocks
            ? {
                atr14: orderBlocks.atr14,
                totalDetected: orderBlocks.blocks.length,
                unmitigatedCount: orderBlocks.activeUnmitigated.length,
              }
            : null,
        },
      },
      null,
      2
    );
  }, [
    showRawJson,
    symbol,
    interval,
    direction,
    candles.length,
    currentPrice,
    wsStatus,
    orderBook,
    craneStrike,
    dualHurst,
    volumeProfile,
    gann,
    orderBlocks,
  ]);

  const craneStateColor =
    craneStrike?.craneState === 'STRIKE'
      ? 'text-[var(--accent-inflow)]'
      : craneStrike?.craneState === 'ARMED' || craneStrike?.craneState === 'STALKING'
        ? 'text-[var(--accent-macro)]'
        : 'text-[var(--accent-outflow)]';

  return (
    <section
      aria-label="Inferno Desk Quantitative Execution Workspace"
      data-testid="inferno-desk-workspace"
      className="flex flex-1 flex-col bg-[var(--bg-app)] px-0 pt-0 pb-2.5 lg:px-4 lg:py-3"
    >
      {/* Mobile / Tablet (< 1024px) Zero-Scroll 1-Row Command Bar & Unified 6-Column Gate Matrix */}
      <MobileInfernoControls
        symbol={symbol}
        interval={interval}
        direction={direction}
        onSymbolChange={onSymbolChange}
        onIntervalChange={onIntervalChange}
        onDirectionChange={onDirectionChange}
        cryptoUniverse={cryptoUniverse}
        overlays={overlays}
        onToggleOverlay={toggleOverlay}
        volumeProfileScope={volumeProfileScope}
        onVolumeProfileScopeChange={setVolumeProfileScope}
        currentPrice={currentPrice}
        orderBook={orderBook}
        craneStrike={craneStrike}
        selectedGateIndex={selectedGateIndex}
        onSelectGateIndex={setSelectedGateIndex}
        showRawJson={showRawJson}
        onToggleRawJson={() => setShowRawJson((prev) => !prev)}
        expectedMove={expectedMove}
        spotlightLayer={spotlightLayer}
        onSpotlightChange={onSpotlightChange}
        formatProofLabel={formatProofLabel}
        formatMetricValue={formatMetricValue}
      />

      {/* Desktop (>= 1024px) INFERNO V2.0 QUANT ENGINE Control Bar — 100% Untouched */}
      <div className="hidden items-center justify-between gap-2 rounded-[var(--radius-panel)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 lg:flex lg:flex-wrap lg:overflow-visible">
        <div className="flex shrink-0 flex-nowrap items-center gap-2 lg:flex-wrap">
          <span className="whitespace-nowrap text-[10.5px] font-semibold tracking-[0.11em] text-[var(--accent-macro)]">
            INFERNO V2.0 QUANT ENGINE
          </span>
          <span className="h-3.5 w-px shrink-0 bg-[var(--border-hairline)]" aria-hidden="true" />

          {/* Symbol Switcher: Top 5 Quick Pills + Active Custom Pair + Searchable Binance USDT Picker */}
          <div className="inline-flex shrink-0 flex-nowrap items-center gap-1.5">
            <div
              className="inline-flex items-center border border-[var(--border-hairline)] bg-[var(--bg-app)] p-0.5"
              role="group"
              aria-label="Inferno execution symbol"
            >
              {QUICK_PICK_SYMBOLS.map((sym) => {
                const active = sym === symbol;
                return (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => onSymbolChange(sym)}
                    aria-pressed={active}
                    data-testid={`quick-sym-${sym}`}
                    className={`min-h-[32px] cursor-pointer whitespace-nowrap px-2 py-0.5 font-mono text-[10px] tabular-nums transition-colors lg:min-h-0 lg:px-1.5 ${
                      active
                        ? 'bg-[var(--bg-elevated)] font-medium text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {sym}
                  </button>
                );
              })}
              {!(QUICK_PICK_SYMBOLS as readonly string[]).includes(symbol) && (
                <span
                  data-testid="active-custom-symbol-pill"
                  className="bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--accent-macro)] tabular-nums"
                >
                  {symbol}
                </span>
              )}
            </div>

            <CryptoSymbolPicker
              activeSymbol={symbol}
              universe={cryptoUniverse}
              onSelectSymbol={onSymbolChange}
            />
          </div>

          {/* Interval Switcher */}
          <div
            className="inline-flex shrink-0 items-center border border-[var(--border-hairline)] bg-[var(--bg-app)] p-0.5"
            role="group"
            aria-label="Inferno candle interval"
          >
            {INFERNO_INTERVALS.map((iv) => {
              const active = iv === interval;
              return (
                <button
                  key={iv}
                  type="button"
                  onClick={() => onIntervalChange(iv)}
                  aria-pressed={active}
                  className={`min-h-[32px] cursor-pointer whitespace-nowrap px-2 py-0.5 font-mono text-[10px] tabular-nums transition-colors lg:min-h-0 lg:px-1.5 ${
                    active
                      ? 'bg-[var(--bg-elevated)] font-medium text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {iv}
                </button>
              );
            })}
          </div>

          {/* Direction Selector */}
          <div
            className="inline-flex shrink-0 items-center border border-[var(--border-hairline)] bg-[var(--bg-app)] p-0.5"
            role="group"
            aria-label="Trade evaluation direction"
          >
            {(['LONG', 'SHORT'] as const).map((dir) => {
              const active = dir === direction;
              const activeColor =
                dir === 'LONG'
                  ? 'bg-[var(--accent-inflow)]/15 text-[var(--accent-inflow)]'
                  : 'bg-[var(--accent-outflow)]/15 text-[var(--accent-outflow)]';
              return (
                <button
                  key={dir}
                  type="button"
                  onClick={() => onDirectionChange(dir)}
                  aria-pressed={active}
                  className={`min-h-[32px] cursor-pointer whitespace-nowrap px-2 py-0.5 font-mono text-[10px] tabular-nums transition-colors lg:min-h-0 lg:px-1.5 ${
                    active ? `${activeColor} font-medium` : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {dir}
                </button>
              );
            })}
          </div>

          <span className="h-3.5 w-px shrink-0 bg-[var(--border-hairline)]" aria-hidden="true" />

          {/* 3 Minimal Hairline Overlay Toggle Pills (All ON by default) + compact VP Scope (1000B | VIEW) */}
          <div
            className="inline-flex shrink-0 items-center gap-1"
            role="group"
            aria-label="Chart quantitative overlays"
            data-testid="overlay-toggles"
          >
            <button
              type="button"
              onClick={() => toggleOverlay('orderBlocks')}
              aria-pressed={overlays.orderBlocks}
              data-testid="toggle-orderBlocks"
              className={`min-h-[32px] cursor-pointer whitespace-nowrap border px-2 py-0.5 font-mono text-[9.5px] tracking-[0.04em] transition-colors lg:min-h-0 lg:px-1.5 ${
                overlays.orderBlocks
                  ? 'border-[var(--accent-macro)]/50 bg-[var(--bg-app)] text-[var(--accent-macro)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              OB + FVG
            </button>

            <div className="inline-flex items-center">
              <button
                type="button"
                onClick={() => toggleOverlay('volumeProfile')}
                aria-pressed={overlays.volumeProfile}
                data-testid="toggle-volumeProfile"
                className={`min-h-[32px] cursor-pointer whitespace-nowrap border px-2 py-0.5 font-mono text-[9.5px] tracking-[0.04em] transition-colors lg:min-h-0 lg:px-1.5 ${
                  overlays.volumeProfile
                    ? 'border-[var(--accent-macro)]/50 bg-[var(--bg-app)] text-[var(--accent-macro)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                VOL PROFILE
              </button>
              <div
                className="inline-flex items-center border border-l-0 border-[var(--border-hairline)] bg-[var(--bg-app)] p-[1px]"
                role="group"
                aria-label="Volume Profile scope"
                data-testid="vp-scope-toggle"
              >
                {(['1000B', 'VIEW'] as const).map((scope) => {
                  const active = volumeProfileScope === scope;
                  return (
                    <button
                      key={scope}
                      type="button"
                      onClick={() => setVolumeProfileScope(scope)}
                      aria-pressed={active}
                      data-testid={`vp-scope-${scope.toLowerCase()}`}
                      className={`min-h-[30px] cursor-pointer whitespace-nowrap px-1.5 py-[2px] font-mono text-[9px] tracking-[0.04em] transition-colors lg:min-h-0 lg:px-1 ${
                        active
                          ? 'bg-[var(--bg-elevated)] font-medium text-[var(--text-primary)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {scope}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              onClick={() => toggleOverlay('gannSq9')}
              aria-pressed={overlays.gannSq9}
              data-testid="toggle-gannSq9"
              className={`min-h-[32px] cursor-pointer whitespace-nowrap border px-2 py-0.5 font-mono text-[9.5px] tracking-[0.04em] transition-colors lg:min-h-0 lg:px-1.5 ${
                overlays.gannSq9
                  ? 'border-[var(--accent-macro)]/50 bg-[var(--bg-app)] text-[var(--accent-macro)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              GANN SQ9
            </button>

            <button
              type="button"
              onClick={() => toggleOverlay('expectedMove')}
              aria-pressed={overlays.expectedMove}
              data-testid="toggle-expectedMove"
              title={
                expectedMove
                  ? `1D EM ±${expectedMove.em1dPct.toFixed(1)}% · 1W EM ±${expectedMove.em1wPct.toFixed(1)}% (anchored to UTC daily open)`
                  : 'Toggle 1D / 1W Crypto Expected Move envelope'
              }
              className={`min-h-[32px] cursor-pointer whitespace-nowrap border px-2 py-0.5 font-mono text-[9.5px] tracking-[0.04em] transition-colors lg:min-h-0 lg:px-1.5 ${
                overlays.expectedMove
                  ? 'border-[var(--accent-macro)]/50 bg-[var(--bg-app)] text-[var(--accent-macro)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              EM 1D/1W
            </button>

            <button
              type="button"
              onClick={() => toggleOverlay('liqMap')}
              aria-pressed={overlays.liqMap}
              data-testid="toggle-liqMap"
              title={
                liqHeatmap?.available
                  ? `Modeled resting liquidation heatmap (${liqHeatmap.oiPeriod} OI · ${liqHeatmap.oiRegime.replace('_', ' ')})`
                  : 'Toggle CoinGlass-style Liquidation Heatmap overlay (USDT-M Futures)'
              }
              className={`min-h-[32px] cursor-pointer whitespace-nowrap border px-2 py-0.5 font-mono text-[9.5px] tracking-[0.04em] transition-colors lg:min-h-0 lg:px-1.5 ${
                overlays.liqMap
                  ? 'border-[var(--accent-macro)]/50 bg-[var(--bg-app)] text-[var(--accent-macro)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              LIQ MAP
            </button>

            <button
              type="button"
              onClick={() => toggleOverlay('gexOptions')}
              aria-pressed={overlays.gexOptions}
              data-testid="toggle-gexOptions"
              title={
                optionsGex?.available
                  ? `Deribit Black-76 Options GEX (${optionsGex.currency} · ${optionsGex.gammaRegime === 'POSITIVE_PIN' ? '+GEX Pin' : '-GEX Accel'})`
                  : 'Toggle Deribit Black-76 Options GEX & Max Pain structural levels'
              }
              className={`min-h-[32px] cursor-pointer whitespace-nowrap border px-2 py-0.5 font-mono text-[9.5px] tracking-[0.04em] transition-colors lg:min-h-0 lg:px-1.5 ${
                overlays.gexOptions
                  ? 'border-[var(--accent-macro)]/50 bg-[var(--bg-app)] text-[var(--accent-macro)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              GEX / OPTIONS
            </button>
          </div>
        </div>

        {/* Live Telemetry Readout */}
        <div className="flex shrink-0 items-center gap-2 whitespace-nowrap font-mono text-[10px] tabular-nums">
          <span className="text-[var(--text-muted)]">
            CANDLES{' '}
            <span className="text-[var(--text-primary)]" data-testid="inferno-candle-count">
              {loading ? 'SYNCING' : candles.length}
            </span>
            {craneStrike && (
              <span className="ml-1 text-[var(--text-muted)]" data-testid="inferno-htf-interval">
                ({craneStrike.htfInterval})
              </span>
            )}
          </span>
          <span className="h-3 w-px bg-[var(--border-hairline)]" aria-hidden="true" />
          <span className="text-[var(--text-muted)]">
            LAST{' '}
            <span
              key={lastPriceFlash.pulseKey}
              className={`num-tabular text-[var(--text-primary)] ${lastPriceFlash.flashClassName}`}
              data-testid="inferno-last-price"
            >
              {formatCryptoPrice(currentPrice)}
            </span>
          </span>
          <span className="h-3 w-px bg-[var(--border-hairline)]" aria-hidden="true" />
          <span className="text-[var(--text-muted)]">
            SPREAD{' '}
            <span className="text-[var(--text-primary)]" data-testid="inferno-spread-readout">
              {formatSpreadReadout(orderBook)}
            </span>
          </span>
          <span className="h-3 w-px bg-[var(--border-hairline)]" aria-hidden="true" />
          <span
            className={
              wsStatus === 'LIVE'
                ? 'text-[var(--accent-inflow)]'
                : wsStatus === 'RECONNECTING'
                  ? 'text-[var(--accent-macro)]'
                  : 'text-[var(--text-muted)]'
            }
          >
            {wsStatus}
          </span>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="mx-3 mt-2 border border-[var(--accent-outflow)]/40 bg-[var(--bg-surface)] px-3.5 py-1.5 text-[11.5px] text-[var(--accent-outflow)] lg:mx-0"
        >
          {errorMessage}
        </div>
      )}

      {/* Desktop (>= 1024px) Clickable GATE 0–GATE 5 + VERDICT Strip + JSON Peek Toggle — 100% Untouched */}
      {craneStrike && (
        <div
          data-testid="inferno-gates-strip"
          className="mt-2.5 hidden gap-2 lg:grid lg:grid-cols-[repeat(6,minmax(0,1fr))_minmax(150px,1.05fr)] lg:overflow-visible"
        >
          {craneStrike.gates.map((g) => {
            const isSelected = selectedGateIndex === g.gate;
            const gateSpotlight: CanvasSpotlightLayer =
              g.gate === 2
                ? 'OB_FVG'
                : g.gate === 4
                  ? 'CVD_MSS'
                  : g.gate === 5
                    ? 'RISK_EM'
                    : 'NONE';
            const isSpotlighted =
              gateSpotlight !== 'NONE' && spotlightLayer === gateSpotlight;
            return (
              <button
                key={g.gate}
                type="button"
                onClick={() =>
                  setSelectedGateIndex((prev) => (prev === g.gate ? null : g.gate))
                }
                onMouseEnter={() => {
                  if (gateSpotlight !== 'NONE') onSpotlightChange?.(gateSpotlight);
                }}
                onMouseLeave={() => {
                  if (gateSpotlight !== 'NONE') onSpotlightChange?.('NONE');
                }}
                onFocus={() => {
                  if (gateSpotlight !== 'NONE') onSpotlightChange?.(gateSpotlight);
                }}
                onBlur={() => {
                  if (gateSpotlight !== 'NONE') onSpotlightChange?.('NONE');
                }}
                aria-expanded={isSelected}
                title={`GATE ${g.gate} · ${g.name}: ${g.reason}`}
                data-testid={`inferno-gate-${g.gate}`}
                data-spotlight-trigger={gateSpotlight !== 'NONE' ? gateSpotlight : undefined}
                className={`flex min-w-[138px] shrink-0 cursor-pointer flex-col justify-between rounded-[var(--radius-control)] border bg-[var(--bg-surface)] px-3 py-2 text-left transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] lg:min-w-0 ${
                  isSelected || isSpotlighted
                    ? 'border-[var(--accent-macro)]/75 bg-[var(--bg-elevated)]'
                    : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="font-mono text-[10px] tracking-[0.06em] text-[var(--text-muted)]">
                    GATE {g.gate}
                  </span>
                  <span
                    className={`num-tabular rounded-[var(--radius-chip)] border px-1.5 py-px font-mono text-[10px] ${gateBadgeStyle(g.status)}`}
                  >
                    {g.status}
                  </span>
                </div>
                <div className="mt-1 w-full truncate text-[11px] font-medium text-[var(--text-primary)]">
                  {g.name}
                </div>
              </button>
            );
          })}

          <div className="flex min-w-[172px] shrink-0 items-center justify-between gap-2 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 lg:min-w-0">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 truncate font-mono text-[10px] tracking-[0.04em] text-[var(--text-muted)] tabular-nums">
                <span data-testid="inferno-crane-score">
                  SCORE <span className="text-[var(--accent-macro)]">{craneStrike.craneScore}/100</span>
                </span>
                <span aria-hidden="true">·</span>
                <span data-testid="inferno-g0-mult">
                  {Number(craneStrike.gates[0].metrics.sizeMultiplier ?? craneStrike.sizeMultiplier).toFixed(1)}x
                </span>
              </div>
              <div
                data-testid="inferno-verdict"
                title={craneStrike.craneVetoReason ?? craneStrike.verdict}
                className={`mt-1 truncate font-mono text-[12px] font-semibold tabular-nums ${craneStateColor}`}
              >
                {craneStrike.craneState}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowRawJson((prev) => !prev)}
              aria-pressed={showRawJson}
              aria-label="Toggle raw telemetry JSON"
              title="Toggle raw telemetry JSON"
              data-testid="toggle-raw-json"
              className={`inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center border font-mono text-[10px] transition-colors ${
                showRawJson
                  ? 'border-[var(--accent-macro)]/60 bg-[var(--bg-app)] text-[var(--accent-macro)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Braces className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      )}

      {/* Desktop (>= 1024px) Wrapped Gate Proof Drawer directly beneath Gate Strip */}
      {selectedGate && (
        <div
          data-testid="gate-proof-bar"
          className="mt-2 hidden items-start justify-between gap-3 border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2 lg:flex"
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]">
            <span className="shrink-0 font-mono text-[10px] font-semibold tracking-[0.06em] text-[var(--accent-macro)]">
              GATE {selectedGate.gate} PROOF
            </span>
            <span
              className={`shrink-0 border px-1.5 py-px font-mono text-[9.5px] ${gateBadgeStyle(selectedGate.status)}`}
            >
              {selectedGate.status}
            </span>
            <span className="text-[var(--text-secondary)]">{selectedGate.reason}</span>
            <span className="hidden h-3.5 w-px bg-[var(--border-hairline)] sm:inline-block" aria-hidden="true" />
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] tabular-nums">
              {Object.entries(selectedGate.metrics).map(([k, v], idx, arr) => (
                <React.Fragment key={k}>
                  <span className="text-[var(--text-muted)]">
                    {formatProofLabel(k)}{' '}
                    <span className="text-[var(--text-primary)]">{formatMetricValue(k, v)}</span>
                  </span>
                  {idx < arr.length - 1 && (
                    <span className="text-[var(--border-strong)]" aria-hidden="true">
                      ·
                    </span>
                  )}
                </React.Fragment>
              ))}
              {selectedGate.gate === 5 && expectedMove?.tp1Outside1dEm && (
                <span
                  data-testid="gate5-em-warning"
                  className="ml-1 inline-flex items-center gap-1 rounded-[var(--radius-chip)] border border-[var(--accent-macro)]/45 bg-[var(--bg-app)] px-1.5 py-px font-mono text-[9.5px] text-[var(--accent-macro)]"
                >
                  <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>
                    TP1 {expectedMove.tp1EmMultiple ? `${expectedMove.tp1EmMultiple.toFixed(1)}x` : '>1.0x'} outside 1D EM (±{expectedMove.em1dPct.toFixed(1)}%)
                  </span>
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSelectedGateIndex(null)}
            aria-label="Close gate proof drawer"
            className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Optional Collapsible Raw Telemetry JSON Peek */}
      {showRawJson && (
        <div className="mx-3 mt-2 border border-[var(--border-hairline)] bg-[var(--bg-surface)] lg:mx-0">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3.5 py-1.5">
            <span className="font-mono text-[10px] tracking-[0.08em] text-[var(--text-muted)]">
              RAW QUANT TELEMETRY JSON (COMPUTE-UNDER-VETO ACTIVE)
            </span>
            <button
              type="button"
              onClick={() => setShowRawJson(false)}
              aria-label="Close raw JSON panel"
              className="inline-flex h-5 w-5 cursor-pointer items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <pre
            data-testid="inferno-gate-json"
            className="max-h-[240px] overflow-auto bg-[var(--bg-app)] p-3 font-mono text-[10.5px] leading-relaxed tabular-nums text-[var(--text-primary)]"
          >
            {formattedJson}
          </pre>
        </div>
      )}

      {/* Main Split Execution Workspace: Chart stays 100% visible & unclipped even when Tutor docks in right column */}
      <div
        data-testid="inferno-split-workspace"
        className="flex flex-1 flex-col border-b border-[var(--border-hairline)] lg:mt-2 lg:h-[calc(100vh-224px)] lg:min-h-[540px] lg:flex-row lg:overflow-hidden lg:border"
      >
        {/* LEFT: High-Performance 1,000-Candle HTML5 Canvas */}
        <div className="flex min-h-[340px] min-w-0 flex-1 flex-col border-b border-[var(--border-hairline)] lg:min-h-[460px] lg:border-r lg:border-b-0">
          <InfernoQuantCanvas
            symbol={symbol}
            interval={interval}
            candles={candles}
            orderBlocks={orderBlocks}
            volumeProfile={volumeProfile}
            volumeProfileScope={volumeProfileScope}
            gann={gann}
            dualHurst={dualHurst}
            orderBook={orderBook}
            cvd1sUsd={cvd1sUsd}
            overlays={overlays}
            loading={loading}
            aiAnnotations={aiAnnotations}
            onRemoveAnnotation={onRemoveAnnotation}
            onClearAnnotations={onClearAnnotations}
            openLots={symbolOpenLots}
            openCampaigns={openCampaigns}
            expectedMove={expectedMove}
            liqHeatmap={liqHeatmap}
            optionsGex={optionsGex}
            forceOrders={forceOrders}
            g5Preview={g5Preview}
            g5PreviewHovered={g5PreviewHovered}
            backtestTrades={plottedBacktestTrades}
            pinnedRebalance={pinnedRebalance}
            spotlightLayer={spotlightLayer}
            onViewportRangeChange={onViewportRangeChange}
          />
        </div>

        {/* RIGHT: Either Docked 380px Socratic Tutor Drawer OR 30% Tabbed Execution/Book/Ledger/Lab Sidebar */}
        {tutorSlot ? (
          tutorSlot
        ) : (
          <div className="flex w-full shrink-0 flex-col lg:w-[30%] lg:min-w-[320px] lg:max-w-[420px]">
            <InfernoExecutionSidebar
              symbol={symbol}
              interval={interval}
              direction={direction}
              candles={candles}
              currentPrice={currentPrice}
              markPrices={markPrices}
              wilderN={wilderN}
              dualHurst={dualHurst}
              cryptoFearGreedValue={cryptoFearGreedValue}
              craneStrike={craneStrike}
              orderBook={orderBook}
              cvd1sUsd={cvd1sUsd}
              fundingRate={fundingRate}
              markSpotBasisPct={markSpotBasisPct}
              journalState={journalState}
              onExecuteOrder={onExecuteOrder}
              onCancelPendingOrder={onCancelPendingOrder}
              onUpdateLotTrailing={onUpdateLotTrailing}
              onCloseLot={onCloseLot}
              onGate5HoverChange={setG5PreviewHovered}
              lastBacktest={lastBacktest}
              onBacktestComplete={(result) => {
                onBacktestComplete(result);
                setPlotTradesOnChart(false);
              }}
              plotTradesOnChart={plotTradesOnChart}
              onTogglePlotTrades={() => setPlotTradesOnChart((prev) => !prev)}
              pinnedRebalance={pinnedRebalance}
              onTogglePinRebalance={setPinnedRebalance}
              deskRules={deskRules}
              onDeleteDeskRule={onDeleteDeskRule}
              openCampaigns={openCampaigns}
              expectedMove={expectedMove}
              derivativesForecast={derivativesForecast}
              catalysts={catalysts}
              catalystsLoading={catalystsLoading}
            />
          </div>
        )}
      </div>
    </section>
  );
};
