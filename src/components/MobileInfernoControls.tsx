import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Braces, ChevronDown, Layers, X } from 'lucide-react';
import type { ExpectedMoveResult } from '../quant/expectedMove';
import {
  countActiveChartOverlays,
  getActiveBottleneckBadge,
  getGateSpotlightLayer,
  getMobileGateMicroStatus,
  type MobileGateMicroStatus,
} from '../quant/mobileDeskHelpers';
import type { CanvasSpotlightLayer } from '../quant/spotlight';
import type {
  CraneStrikeResult,
  GateEvaluation,
  GateStatus,
  InfernoInterval,
  InfernoSymbol,
  OrderBookSnapshot,
  TradeDirection,
} from '../quant/types';
import { formatCryptoPrice, type CryptoTickerItem } from '../services/cryptoUniverse';
import { formatSpreadReadout, INFERNO_INTERVALS } from '../services/infernoCandleService';
import { CryptoSymbolPicker } from './CryptoSymbolPicker';
import type { InfernoOverlayVisibility, VolumeProfileScope } from './InfernoQuantCanvas';

interface MobileInfernoControlsProps {
  symbol: InfernoSymbol;
  interval: InfernoInterval;
  direction: TradeDirection;
  onSymbolChange: (symbol: InfernoSymbol) => void;
  onIntervalChange: (interval: InfernoInterval) => void;
  onDirectionChange: (direction: TradeDirection) => void;
  cryptoUniverse: CryptoTickerItem[];
  overlays: InfernoOverlayVisibility;
  onToggleOverlay: (key: keyof InfernoOverlayVisibility) => void;
  volumeProfileScope: VolumeProfileScope;
  onVolumeProfileScopeChange: (scope: VolumeProfileScope) => void;
  currentPrice: number;
  orderBook: OrderBookSnapshot | null;
  craneStrike: CraneStrikeResult | null;
  selectedGateIndex: number | null;
  onSelectGateIndex: (index: number | null) => void;
  showRawJson: boolean;
  onToggleRawJson: () => void;
  expectedMove: ExpectedMoveResult | null;
  spotlightLayer: CanvasSpotlightLayer;
  onSpotlightChange?: (layer: CanvasSpotlightLayer) => void;
  formatProofLabel: (key: string) => string;
  formatMetricValue: (key: string, val: number | string | boolean | null) => string;
}

function microStatusTextColor(status: MobileGateMicroStatus): string {
  switch (status) {
    case 'PASS':
      return 'text-[var(--accent-inflow)]';
    case 'WARN':
      return 'text-[var(--accent-macro)]';
    case 'VETO':
      return 'text-[var(--accent-outflow)]';
    case 'LOCK':
    default:
      return 'text-[var(--text-muted)]';
  }
}

function microStatusBarColor(status: MobileGateMicroStatus): string {
  switch (status) {
    case 'PASS':
      return 'bg-[var(--accent-inflow)]';
    case 'WARN':
      return 'bg-[var(--accent-macro)]';
    case 'VETO':
      return 'bg-[var(--accent-outflow)]';
    case 'LOCK':
    default:
      return 'bg-[var(--border-strong)]';
  }
}

function gateProofBadgeClass(status: GateStatus): string {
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

function bottleneckToneClass(tone: 'emerald' | 'coral' | 'gold' | 'muted'): string {
  switch (tone) {
    case 'emerald':
      return 'border-[var(--accent-inflow)]/40 bg-[var(--accent-inflow)]/10 text-[var(--accent-inflow)]';
    case 'coral':
      return 'border-[var(--accent-outflow)]/40 bg-[var(--accent-outflow)]/10 text-[var(--accent-outflow)]';
    case 'gold':
      return 'border-[var(--accent-macro)]/40 bg-[var(--accent-macro)]/10 text-[var(--accent-macro)]';
    case 'muted':
    default:
      return 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)]';
  }
}

interface OverlayToggleSwitchRowProps {
  label: string;
  description?: string;
  checked: boolean;
  onToggle: () => void;
  testId: string;
}

const OverlayToggleSwitchRow: React.FC<OverlayToggleSwitchRowProps> = ({
  label,
  description,
  checked,
  onToggle,
  testId,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={onToggle}
    data-testid={testId}
    className="flex min-h-[40px] w-full cursor-pointer items-center justify-between gap-3 rounded-[var(--radius-control)] px-2.5 py-1.5 text-left transition-colors duration-[140ms] hover:bg-[var(--bg-subtle)]"
  >
    <div className="min-w-0">
      <div className="font-mono text-[11px] font-medium text-[var(--text-primary)]">{label}</div>
      {description && (
        <div className="font-mono text-[9.5px] text-[var(--text-muted)]">{description}</div>
      )}
    </div>
    <span
      aria-hidden="true"
      className={`relative inline-flex h-[20px] w-[36px] shrink-0 items-center rounded-full border transition-colors duration-[140ms] ${
        checked
          ? 'border-[var(--accent-macro)]/70 bg-[var(--accent-macro)]/25'
          : 'border-[var(--border-strong)] bg-[var(--bg-app)]'
      }`}
    >
      <span
        className={`inline-block h-[14px] w-[14px] rounded-full transition-transform duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] ${
          checked
            ? 'translate-x-[18px] bg-[var(--accent-macro)]'
            : 'translate-x-[2px] bg-[var(--text-muted)]'
        }`}
      />
    </span>
  </button>
);

export const MobileInfernoControls: React.FC<MobileInfernoControlsProps> = ({
  symbol,
  interval,
  direction,
  onSymbolChange,
  onIntervalChange,
  onDirectionChange,
  cryptoUniverse,
  overlays,
  onToggleOverlay,
  volumeProfileScope,
  onVolumeProfileScopeChange,
  currentPrice,
  orderBook,
  craneStrike,
  selectedGateIndex,
  onSelectGateIndex,
  showRawJson,
  onToggleRawJson,
  expectedMove,
  spotlightLayer,
  onSpotlightChange,
  formatProofLabel,
  formatMetricValue,
}) => {
  const [intervalOpen, setIntervalOpen] = useState(false);
  const [overlaysOpen, setOverlaysOpen] = useState(false);

  const intervalWrapRef = useRef<HTMLDivElement | null>(null);
  const overlaysWrapRef = useRef<HTMLDivElement | null>(null);

  const activeOverlayCount = countActiveChartOverlays(overlays);

  useEffect(() => {
    if (!intervalOpen && !overlaysOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (intervalOpen && intervalWrapRef.current && !intervalWrapRef.current.contains(target)) {
        setIntervalOpen(false);
      }
      if (overlaysOpen && overlaysWrapRef.current && !overlaysWrapRef.current.contains(target)) {
        setOverlaysOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIntervalOpen(false);
        setOverlaysOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [intervalOpen, overlaysOpen]);

  const selectedGate: GateEvaluation | null =
    selectedGateIndex !== null && craneStrike
      ? craneStrike.gates[selectedGateIndex] ?? null
      : null;

  const bottleneck = craneStrike ? getActiveBottleneckBadge(craneStrike) : null;

  const craneDotColor =
    craneStrike?.craneState === 'STRIKE'
      ? 'bg-[var(--accent-inflow)]'
      : craneStrike?.craneState === 'ARMED' || craneStrike?.craneState === 'STALKING'
        ? 'bg-[var(--accent-macro)]'
        : 'bg-[var(--accent-outflow)]';

  const craneTextColor =
    craneStrike?.craneState === 'STRIKE'
      ? 'text-[var(--accent-inflow)]'
      : craneStrike?.craneState === 'ARMED' || craneStrike?.craneState === 'STALKING'
        ? 'text-[var(--accent-macro)]'
        : 'text-[var(--accent-outflow)]';

  const handleMobileGateTap = (gateNum: number) => {
    if (selectedGateIndex === gateNum) {
      onSelectGateIndex(null);
      onSpotlightChange?.('NONE');
    } else {
      onSelectGateIndex(gateNum);
      onSpotlightChange?.(getGateSpotlightLayer(gateNum));
    }
  };

  const handleCollapseProof = () => {
    onSelectGateIndex(null);
    onSpotlightChange?.('NONE');
  };

  return (
    <div className="lg:hidden">
      {/* 1. MOBILE 1-ROW DESK COMMAND BAR (< 1024px) */}
      <div
        data-testid="mobile-desk-command-bar"
        className="relative flex h-[44px] items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3"
      >
        {/* Left: Compact Pair Picker */}
        <div className="flex min-w-0 items-center">
          <CryptoSymbolPicker
            variant="mobile"
            showQuickPicks
            activeSymbol={symbol}
            universe={cryptoUniverse}
            onSelectSymbol={onSymbolChange}
            onOpenChange={(isOpen) => {
              if (isOpen) {
                setIntervalOpen(false);
                setOverlaysOpen(false);
              }
            }}
          />
        </div>

        {/* Center: Timeframe Popover + Compact L | S Direction */}
        <div className="flex shrink-0 items-center gap-1.5">
          <div ref={intervalWrapRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setOverlaysOpen(false);
                setIntervalOpen((prev) => !prev);
              }}
              aria-expanded={intervalOpen}
              aria-haspopup="menu"
              aria-label={`Select candle timeframe, currently ${interval}`}
              data-testid="mobile-interval-trigger"
              className={`num-tabular inline-flex min-h-[34px] cursor-pointer items-center gap-1 whitespace-nowrap rounded-[var(--radius-control)] border px-2 font-mono text-[11px] font-semibold transition-colors duration-[140ms] ${
                intervalOpen
                  ? 'border-[var(--accent-macro)]/70 bg-[var(--bg-elevated)] text-[var(--accent-macro)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
              }`}
            >
              <span>{interval}</span>
              <ChevronDown
                className={`h-3 w-3 text-[var(--text-muted)] transition-transform duration-[140ms] ${
                  intervalOpen ? 'rotate-180 text-[var(--accent-macro)]' : ''
                }`}
                strokeWidth={1.5}
              />
            </button>

            {intervalOpen && (
              <div
                role="menu"
                aria-label="Candle timeframe options"
                data-testid="mobile-interval-popover"
                className="surface-floating absolute left-1/2 top-[calc(100%+6px)] z-50 w-[236px] -translate-x-1/2 rounded-[var(--radius-panel)] bg-[var(--bg-surface)] p-2"
              >
                <div className="mb-1.5 flex items-center justify-between px-0.5">
                  <span className="font-mono text-[9.5px] font-medium uppercase tracking-[0.08em] text-[var(--text-muted)]">
                    Timeframe
                  </span>
                  <span className="font-mono text-[9px] text-[var(--text-muted)]">1,000 BARS</span>
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {INFERNO_INTERVALS.map((iv) => {
                    const active = iv === interval;
                    return (
                      <button
                        key={iv}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        data-testid={`mobile-interval-opt-${iv}`}
                        onClick={() => {
                          onIntervalChange(iv);
                          setIntervalOpen(false);
                        }}
                        className={`num-tabular flex min-h-[36px] cursor-pointer items-center justify-center rounded-[var(--radius-control)] border font-mono text-[11px] font-semibold transition-colors duration-[140ms] ${
                          active
                            ? 'border-[var(--accent-macro)]/70 bg-[var(--bg-elevated)] text-[var(--accent-macro)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {iv}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Tight Segmented L | S Direction Toggle */}
          <div
            role="group"
            aria-label="Trade evaluation direction"
            data-testid="mobile-direction-toggle"
            className="inline-flex min-h-[34px] items-center rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-app)] p-[2px]"
          >
            {(['LONG', 'SHORT'] as const).map((dir) => {
              const active = dir === direction;
              const shortLabel = dir === 'LONG' ? 'L' : 'S';
              const activeStyle =
                dir === 'LONG'
                  ? 'bg-[var(--accent-inflow)]/18 text-[var(--accent-inflow)] border-[var(--accent-inflow)]/40'
                  : 'bg-[var(--accent-outflow)]/18 text-[var(--accent-outflow)] border-[var(--accent-outflow)]/40';
              return (
                <button
                  key={dir}
                  type="button"
                  onClick={() => onDirectionChange(dir)}
                  aria-pressed={active}
                  aria-label={dir === 'LONG' ? 'Long direction' : 'Short direction'}
                  data-testid={`mobile-dir-${dir}`}
                  className={`flex h-[28px] min-w-[28px] cursor-pointer items-center justify-center rounded-[var(--radius-chip)] border px-2 font-mono text-[11px] font-bold transition-colors duration-[140ms] ${
                    active
                      ? activeStyle
                      : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Chart Overlays Sheet Trigger (Layers SVG + active count) */}
        <div ref={overlaysWrapRef} className="relative flex shrink-0 items-center">
          <button
            type="button"
            onClick={() => {
              setIntervalOpen(false);
              setOverlaysOpen((prev) => !prev);
            }}
            aria-expanded={overlaysOpen}
            aria-haspopup="dialog"
            aria-label={`Chart overlays, ${activeOverlayCount} active`}
            data-testid="mobile-overlays-trigger"
            className={`num-tabular inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-control)] border px-2.5 font-mono text-[11px] font-semibold transition-colors duration-[140ms] ${
              overlaysOpen
                ? 'border-[var(--accent-macro)]/70 bg-[var(--bg-elevated)] text-[var(--accent-macro)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
            }`}
          >
            <Layers className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            <span data-testid="mobile-overlays-count">{activeOverlayCount}</span>
          </button>

          {overlaysOpen && (
            <div
              role="dialog"
              aria-label="Chart overlays and telemetry"
              data-testid="mobile-overlays-popover"
              className="surface-floating absolute right-0 top-[calc(100%+6px)] z-50 w-[268px] max-w-[calc(100vw-24px)] overflow-hidden rounded-[var(--radius-panel)] bg-[var(--bg-surface)]"
            >
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3 py-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-primary)]">
                  Chart Overlays
                </span>
                <button
                  type="button"
                  onClick={() => setOverlaysOpen(false)}
                  aria-label="Close chart overlays"
                  className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-[var(--radius-chip)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                </button>
              </div>

              <div className="space-y-0.5 p-1.5">
                <OverlayToggleSwitchRow
                  label="OB + FVG"
                  description="Institutional order blocks & gaps"
                  checked={overlays.orderBlocks}
                  onToggle={() => onToggleOverlay('orderBlocks')}
                  testId="mobile-overlay-orderBlocks"
                />
                <OverlayToggleSwitchRow
                  label="Vol Profile"
                  description="POC, VAH & VAL histogram"
                  checked={overlays.volumeProfile}
                  onToggle={() => onToggleOverlay('volumeProfile')}
                  testId="mobile-overlay-volumeProfile"
                />
                <OverlayToggleSwitchRow
                  label="1000B View"
                  description={
                    volumeProfileScope === '1000B'
                      ? 'Profile across all 1,000 bars'
                      : 'Profile across visible viewport'
                  }
                  checked={volumeProfileScope === '1000B'}
                  onToggle={() =>
                    onVolumeProfileScopeChange(volumeProfileScope === '1000B' ? 'VIEW' : '1000B')
                  }
                  testId="mobile-overlay-vpScope"
                />
                <OverlayToggleSwitchRow
                  label="Gann SQ9"
                  description="Harmonic pivot geometry lines"
                  checked={overlays.gannSq9}
                  onToggle={() => onToggleOverlay('gannSq9')}
                  testId="mobile-overlay-gannSq9"
                />
                <OverlayToggleSwitchRow
                  label="EM 1D/1W"
                  description="UTC daily & weekly expected move"
                  checked={overlays.expectedMove}
                  onToggle={() => onToggleOverlay('expectedMove')}
                  testId="mobile-overlay-expectedMove"
                />
                <OverlayToggleSwitchRow
                  label="Liq Map"
                  description="Modeled resting liquidation heatmap"
                  checked={overlays.liqMap}
                  onToggle={() => onToggleOverlay('liqMap')}
                  testId="mobile-overlay-liqMap"
                />
                <OverlayToggleSwitchRow
                  label="GEX / Options"
                  description="Call/Put Wall, Gamma Flip & Max Pain"
                  checked={overlays.gexOptions}
                  onToggle={() => onToggleOverlay('gexOptions')}
                  testId="mobile-overlay-gexOptions"
                />
              </div>

              <div
                data-testid="mobile-overlays-footer"
                className="num-tabular flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-app)] px-3 py-2 font-mono text-[10px]"
              >
                <span className="text-[var(--text-muted)]">
                  Last{' '}
                  <span className="font-semibold text-[var(--text-primary)]">
                    {formatCryptoPrice(currentPrice)}
                  </span>
                </span>
                <span className="text-[var(--text-muted)]">
                  Spread{' '}
                  <span className="font-semibold text-[var(--text-primary)]">
                    {formatSpreadReadout(orderBook)}
                  </span>
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2. MOBILE UNIFIED CRANE GATE MATRIX (< 1024px) */}
      {craneStrike && (
        <div
          data-testid="mobile-gate-matrix"
          className="space-y-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/55 px-3 py-2"
        >
          {/* Row 1: Verdict Summary Line */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className={`h-2 w-2 shrink-0 rounded-full ${craneDotColor}`}
              />
              <span
                data-testid="mobile-verdict-state"
                className={`font-mono text-[12px] font-bold tracking-[0.04em] ${craneTextColor}`}
              >
                {craneStrike.craneState}
              </span>
              <span
                data-testid="mobile-verdict-score"
                className="num-tabular truncate font-mono text-[10.5px] text-[var(--text-muted)]"
              >
                {craneStrike.craneScore}/100 ·{' '}
                {Number(
                  craneStrike.gates[0].metrics.sizeMultiplier ?? craneStrike.sizeMultiplier
                ).toFixed(1)}
                x
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {bottleneck && (
                <span
                  data-testid="mobile-bottleneck-pill"
                  className={`num-tabular inline-flex items-center rounded-[var(--radius-chip)] border px-1.5 py-0.5 font-mono text-[9.5px] font-semibold tracking-[0.04em] ${bottleneckToneClass(
                    bottleneck.tone
                  )}`}
                >
                  {bottleneck.label}
                </span>
              )}
              <button
                type="button"
                onClick={onToggleRawJson}
                aria-pressed={showRawJson}
                aria-label="Toggle raw telemetry JSON"
                data-testid="mobile-toggle-raw-json"
                className={`inline-flex min-h-[28px] min-w-[28px] cursor-pointer items-center justify-center rounded-[var(--radius-chip)] border transition-colors duration-[140ms] ${
                  showRawJson
                    ? 'border-[var(--accent-macro)]/65 bg-[var(--bg-elevated)] text-[var(--accent-macro)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Braces className="h-3.5 w-3.5" strokeWidth={1.5} />
              </button>
            </div>
          </div>

          {/* Row 2: Simultaneous 6-Column Gate Grid (ZERO horizontal scroll) */}
          <div
            role="group"
            aria-label="Crane Strike Gates 0 through 5"
            data-testid="mobile-gate-grid"
            className="grid grid-cols-6 gap-1"
          >
            {craneStrike.gates.map((g) => {
              const micro = getMobileGateMicroStatus(g.status);
              const isSelected = selectedGateIndex === g.gate;
              const gateSpotlight = getGateSpotlightLayer(g.gate);
              const isSpotlighted = gateSpotlight !== 'NONE' && spotlightLayer === gateSpotlight;
              return (
                <button
                  key={g.gate}
                  type="button"
                  onClick={() => handleMobileGateTap(g.gate)}
                  aria-expanded={isSelected}
                  aria-label={`Gate ${g.gate} ${g.name}, status ${micro}`}
                  data-testid={`mobile-gate-${g.gate}`}
                  className={`relative flex min-h-[40px] cursor-pointer flex-col items-center justify-center gap-0.5 overflow-hidden rounded-[var(--radius-control)] border px-1 py-1 transition-colors duration-[140ms] ${
                    isSelected || isSpotlighted
                      ? 'border-[var(--accent-macro)] bg-[var(--bg-subtle)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <span className="num-tabular font-mono text-[11px] font-bold leading-none text-[var(--text-primary)]">
                    G{g.gate}
                  </span>
                  <span
                    className={`font-mono text-[9px] font-semibold uppercase leading-none tracking-[0.03em] ${microStatusTextColor(
                      micro
                    )}`}
                  >
                    {micro}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`absolute inset-x-0 bottom-0 h-[2px] ${microStatusBarColor(micro)}`}
                  />
                </button>
              );
            })}
          </div>

          {/* Compact Collapsible Proof Drawer (Collapsed by default on initial load) */}
          {selectedGate && (
            <div
              data-testid="mobile-gate-proof-drawer"
              className="rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-app)] px-2.5 py-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="num-tabular font-mono text-[10.5px] font-bold text-[var(--accent-macro)]">
                    G{selectedGate.gate}
                  </span>
                  <span className="truncate text-[11px] font-semibold text-[var(--text-primary)]">
                    {selectedGate.name}
                  </span>
                  <span
                    className={`rounded-[var(--radius-chip)] border px-1.5 py-px font-mono text-[9px] font-semibold ${gateProofBadgeClass(
                      selectedGate.status
                    )}`}
                  >
                    {selectedGate.status}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleCollapseProof}
                  aria-label="Collapse gate proof"
                  data-testid="mobile-gate-proof-close"
                  className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-chip)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                </button>
              </div>

              <p className="mt-1 text-[11px] leading-snug text-[var(--text-secondary)]">
                {selectedGate.reason}
              </p>

              <div
                data-testid="mobile-gate-proof-grid"
                className="num-tabular mt-2 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-[var(--border-hairline)]/70 pt-1.5 font-mono text-[11px]"
              >
                {Object.entries(selectedGate.metrics).map(([k, v]) => (
                  <div key={k} className="flex min-w-0 items-baseline justify-between gap-1.5">
                    <span className="truncate text-[10px] text-[var(--text-muted)]">
                      {formatProofLabel(k)}
                    </span>
                    <span className="shrink-0 font-medium text-[var(--text-primary)]">
                      {formatMetricValue(k, v)}
                    </span>
                  </div>
                ))}
              </div>

              {selectedGate.gate === 5 && expectedMove?.tp1Outside1dEm && (
                <div
                  data-testid="mobile-gate5-em-warning"
                  className="mt-1.5 inline-flex items-center gap-1 rounded-[var(--radius-chip)] border border-[var(--accent-macro)]/45 bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--accent-macro)]"
                >
                  <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                  <span>
                    TP1 {expectedMove.tp1EmMultiple ? `${expectedMove.tp1EmMultiple.toFixed(1)}x` : '>1.0x'} outside 1D EM (±{expectedMove.em1dPct.toFixed(1)}%)
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
