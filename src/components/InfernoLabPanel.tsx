import React, { useMemo, useState } from 'react';
import { Activity, AlertTriangle, Layers, Pin, Play, Scale } from 'lucide-react';
import {
  computeConstantValueRebalance,
  runCraneStrikeBacktest,
  runTurtleSystem2Backtest,
  type BacktestRunResult,
  type BacktestStrategyId,
  type RebalancePlan,
} from '../quant/backtestEngine';
import type { DerivativesForecast } from '../quant/derivativesForecast';
import type { Candle, DualHurstResult, InfernoInterval, InfernoSymbol } from '../quant/types';
import { formatCryptoPrice } from '../services/cryptoUniverse';

export interface RebalanceCanvasLevels {
  symbol: InfernoSymbol;
  trimPrice: number;
  addPrice: number;
  stepPct: number;
  waveProfitUsd: number;
}

interface InfernoLabPanelProps {
  symbol: InfernoSymbol;
  interval: InfernoInterval;
  candles: Candle[];
  currentPrice: number;
  initialEquityUsd: number;
  dualHurst: DualHurstResult | null;
  cryptoFearGreedValue: number | null;
  lastBacktest: BacktestRunResult | null;
  onBacktestComplete: (result: BacktestRunResult) => void;
  plotTradesOnChart: boolean;
  onTogglePlotTrades: () => void;
  pinnedRebalance: RebalanceCanvasLevels | null;
  onTogglePinRebalance: (levels: RebalanceCanvasLevels | null) => void;
  derivativesForecast?: DerivativesForecast | null;
}

type LabSubView = 'BACKTEST' | 'REBALANCE';

function fmtQty(q: number): string {
  if (!Number.isFinite(q)) return '0';
  if (q >= 100) return q.toFixed(2);
  if (q >= 1) return q.toFixed(4);
  return q.toFixed(6);
}

function fmtSignedR(r: number): string {
  const sign = r > 0 ? '+' : '';
  return `${sign}${r.toFixed(2)}R`;
}

export const InfernoLabPanel: React.FC<InfernoLabPanelProps> = ({
  symbol,
  interval,
  candles,
  currentPrice,
  initialEquityUsd,
  dualHurst,
  cryptoFearGreedValue,
  lastBacktest,
  onBacktestComplete,
  plotTradesOnChart,
  onTogglePlotTrades,
  pinnedRebalance,
  onTogglePinRebalance,
  derivativesForecast = null,
}) => {
  const [subView, setSubView] = useState<LabSubView>('BACKTEST');

  const assetHurst = dualHurst?.asset.hurst ?? null;
  const turtleRecommended = assetHurst !== null && assetHurst > 0.55;
  const meanRevertingRegime = assetHurst !== null && assetHurst < 0.45;
  const extremeSentiment =
    cryptoFearGreedValue !== null &&
    (cryptoFearGreedValue <= 25 || cryptoFearGreedValue >= 75);
  const harvestHighlight = meanRevertingRegime || extremeSentiment;

  const [strategy, setStrategy] = useState<BacktestStrategyId>(() =>
    turtleRecommended ? 'TURTLE_SYS_2' : 'TURTLE_SYS_2'
  );
  const [riskPctInput, setRiskPctInput] = useState<string>('1.0');
  const [feeBpsInput, setFeeBpsInput] = useState<string>('5');
  const [slipBpsInput, setSlipBpsInput] = useState<string>('2');
  const [pyramiding, setPyramiding] = useState<boolean>(false);

  // Rebalance calculator inputs
  const [targetValueInput, setTargetValueInput] = useState<string>('10000');
  const [stepPctInput, setStepPctInput] = useState<string>('10');
  const [customCushionInput, setCustomCushionInput] = useState<string>('');

  const parsedTargetValue = Math.max(100, parseFloat(targetValueInput) || 10000);
  const parsedStepPct = Math.min(50, Math.max(0.5, parseFloat(stepPctInput) || 10));
  const parsedCustomCushion =
    customCushionInput.trim() === '' ? null : Math.max(0, parseFloat(customCushionInput) || 0);

  const rebalancePlan = useMemo<RebalancePlan>(
    () =>
      computeConstantValueRebalance({
        spotPrice: currentPrice > 0 ? currentPrice : candles[candles.length - 1]?.close ?? 1,
        targetValueUsd: parsedTargetValue,
        stepPct: parsedStepPct,
        customCushionUsd: parsedCustomCushion,
      }),
    [currentPrice, candles, parsedTargetValue, parsedStepPct, parsedCustomCushion]
  );

  const baseTicker = symbol.replace(/USDT$/i, '');

  const handleRunBacktest = () => {
    if (candles.length < 70) return;
    const riskPct = Math.min(10, Math.max(0.1, parseFloat(riskPctInput) || 1.0));
    const feeBps = Math.max(0, parseFloat(feeBpsInput) || 0);
    const slipBps = Math.max(0, parseFloat(slipBpsInput) || 0);

    const opts = {
      initialEquityUsd,
      riskPctPerUnit: riskPct,
      takerFeeBps: feeBps,
      slippageBps: slipBps,
      pyramiding,
      maxUnits: 4,
    };

    const result =
      strategy === 'TURTLE_SYS_2'
        ? runTurtleSystem2Backtest(candles, opts, { symbol, interval })
        : runCraneStrikeBacktest(candles, opts, { symbol, interval });

    onBacktestComplete(result);
  };

  // Match active result to current symbol/interval
  const activeResult =
    lastBacktest && lastBacktest.symbol === symbol && lastBacktest.interval === interval
      ? lastBacktest
      : null;

  // Build 60px inline SVG dual equity curve paths
  const equitySvg = useMemo(() => {
    if (!activeResult || activeResult.metrics.equityCurve.length === 0) return null;
    const pts = activeResult.metrics.equityCurve;
    const W = 280;
    const H = 60;
    const padX = 4;
    const padY = 6;
    const values = [0];
    for (const p of pts) {
      values.push(p.cumGrossR, p.cumNetR);
    }
    const minV = Math.min(...values);
    const maxV = Math.max(...values);
    const span = Math.max(0.5, maxV - minV);

    const mapX = (idx: number) =>
      padX + (pts.length <= 1 ? (W - padX * 2) : (idx / pts.length) * (W - padX * 2));
    const mapY = (v: number) => padY + ((maxV - v) / span) * (H - padY * 2);

    const zeroY = mapY(0);
    const grossCoords: string[] = [`${mapX(0).toFixed(1)},${zeroY.toFixed(1)}`];
    const netCoords: string[] = [`${mapX(0).toFixed(1)},${zeroY.toFixed(1)}`];

    pts.forEach((p, idx) => {
      const x = mapX(idx + 1).toFixed(1);
      grossCoords.push(`${x},${mapY(p.cumGrossR).toFixed(1)}`);
      netCoords.push(`${x},${mapY(p.cumNetR).toFixed(1)}`);
    });

    return {
      width: W,
      height: H,
      zeroY,
      grossPath: `M ${grossCoords.join(' L ')}`,
      netPath: `M ${netCoords.join(' L ')}`,
      netPositive: activeResult.metrics.netR >= 0,
    };
  }, [activeResult]);

  const isPinnedForSymbol = pinnedRebalance !== null && pinnedRebalance.symbol === symbol;

  const handleTogglePin = () => {
    if (isPinnedForSymbol) {
      onTogglePinRebalance(null);
    } else {
      onTogglePinRebalance({
        symbol,
        trimPrice: rebalancePlan.trimPrice,
        addPrice: rebalancePlan.addPrice,
        stepPct: rebalancePlan.stepPct,
        waveProfitUsd: rebalancePlan.waveProfitUsd,
      });
    }
  };

  const fmtGravityPrice = (v: number | null): string => {
    if (v === null || !Number.isFinite(v) || v <= 0) return '--';
    return formatCryptoPrice(v);
  };

  const fmtGravityUsd = (usd: number): string => {
    if (!Number.isFinite(usd) || usd <= 0) return '$0';
    if (usd >= 1e9) return `$${(usd / 1e9).toFixed(2)}B`;
    if (usd >= 1e6) return `$${(usd / 1e6).toFixed(1)}M`;
    if (usd >= 1e3) return `$${Math.round(usd / 1e3)}K`;
    return `$${Math.round(usd)}`;
  };

  return (
    <div
      data-testid="inferno-lab-panel"
      className="flex flex-1 flex-col gap-2.5 overflow-y-auto p-3"
    >
      {/* Top Section: Compact Editorial GRAVITY FORECAST Card */}
      <section
        aria-label="Derivatives Gravity Forecast"
        data-testid="gravity-forecast-card"
        className="border border-[var(--border-hairline)] bg-[var(--bg-app)] p-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="font-mono text-[9.5px] font-semibold tracking-[0.08em] text-[var(--text-primary)]">
              GRAVITY FORECAST
            </span>
            {derivativesForecast?.gexScope === 'BTC_MACRO_SPILLOVER' && (
              <span className="border border-[var(--accent-macro)]/40 px-1 py-[1px] font-mono text-[8px] tracking-[0.04em] text-[var(--accent-macro)]">
                BTC GEX
              </span>
            )}
          </div>
          <span
            data-testid="gravity-confidence"
            className="num-tabular shrink-0 font-mono text-[9px] text-[var(--text-muted)]"
          >
            {derivativesForecast?.available
              ? `${derivativesForecast.confidencePct}% CONF`
              : 'HYDRATING'}
          </span>
        </div>

        {derivativesForecast && derivativesForecast.available ? (
          <>
            <div className="mt-1 font-mono text-[9px] tracking-[0.04em] text-[var(--accent-macro)]">
              {derivativesForecast.regimeLabel}
            </div>

            {/* Split Tug-of-War Bar: UPSIDE MAGNET vs DOWNSIDE MAGNET */}
            <div className="mt-2">
              <div className="num-tabular flex items-center justify-between font-mono text-[9px] font-medium">
                <span className="text-[var(--accent-inflow)]" data-testid="gravity-upside-pct">
                  UPSIDE MAGNET {derivativesForecast.upsidePullPct}%
                </span>
                <span className="text-[var(--accent-outflow)]" data-testid="gravity-downside-pct">
                  DOWNSIDE {derivativesForecast.downsidePullPct}%
                </span>
              </div>
              <div className="mt-1 flex h-[6px] w-full overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                <div
                  className="h-full bg-[var(--accent-inflow)] transition-[width] duration-300"
                  style={{ width: `${derivativesForecast.upsidePullPct}%` }}
                />
                <div
                  className="h-full bg-[var(--accent-outflow)] transition-[width] duration-300"
                  style={{ width: `${derivativesForecast.downsidePullPct}%` }}
                />
              </div>
            </div>

            {/* 4 Compact Structural Metric Tiles */}
            <div className="mt-2 grid grid-cols-2 gap-1.5 font-mono">
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5">
                <div className="text-[8px] tracking-[0.06em] text-[var(--text-muted)]">
                  GAMMA REGIME
                </div>
                <div
                  className={`mt-0.5 text-[10px] font-semibold ${
                    derivativesForecast.gammaRegime === 'NEGATIVE_ACCEL'
                      ? 'text-[var(--accent-outflow)]'
                      : derivativesForecast.gammaRegime === 'POSITIVE_PIN'
                        ? 'text-[var(--accent-inflow)]'
                        : 'text-[var(--text-muted)]'
                  }`}
                >
                  {derivativesForecast.gammaRegime === 'NEGATIVE_ACCEL'
                    ? '-GEX ACCEL'
                    : derivativesForecast.gammaRegime === 'POSITIVE_PIN'
                      ? '+GEX PIN'
                      : '--'}
                </div>
              </div>

              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5">
                <div className="text-[8px] tracking-[0.06em] text-[var(--text-muted)]">
                  GAMMA FLIP
                </div>
                <div className="num-tabular mt-0.5 text-[10px] font-semibold text-[var(--text-primary)]">
                  {fmtGravityPrice(derivativesForecast.gammaFlip)}
                </div>
              </div>

              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5">
                <div className="text-[8px] tracking-[0.06em] text-[var(--text-muted)]">
                  MAX PAIN
                  {derivativesForecast.daysToExpiry !== null
                    ? ` (${derivativesForecast.daysToExpiry}d)`
                    : ''}
                </div>
                <div className="num-tabular mt-0.5 text-[10px] font-semibold text-[var(--text-primary)]">
                  {fmtGravityPrice(derivativesForecast.maxPain)}
                </div>
              </div>

              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5">
                <div className="text-[8px] tracking-[0.06em] text-[var(--text-muted)]">
                  OI QUADRANT
                </div>
                <div className="mt-0.5 truncate text-[10px] font-semibold text-[var(--text-primary)]">
                  {derivativesForecast.oiRegime.replace(/_/g, ' ')}
                </div>
              </div>
            </div>

            {/* Top 2 Upper & Lower Liquidation Magnets */}
            <div className="mt-2 grid grid-cols-2 gap-1.5 font-mono text-[9px]">
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5">
                <div className="text-[8px] tracking-[0.06em] text-[var(--accent-inflow)]">
                  UPPER MAGNETS (SHORT LIQ)
                </div>
                {derivativesForecast.topUpperMagnets.length > 0 ? (
                  <div className="mt-1 space-y-0.5">
                    {derivativesForecast.topUpperMagnets.slice(0, 2).map((m, idx) => (
                      <div
                        key={`up-${idx}-${m.price}`}
                        className="num-tabular flex items-center justify-between gap-1 text-[var(--text-primary)]"
                      >
                        <span>{fmtGravityPrice(m.price)}</span>
                        <span className="text-[var(--text-muted)]">
                          {fmtGravityUsd(m.estUsd)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="mt-1 text-[var(--text-muted)]">No futures pockets</div>
                )}
              </div>

              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5">
                <div className="text-[8px] tracking-[0.06em] text-[var(--accent-outflow)]">
                  LOWER MAGNETS (LONG LIQ)
                </div>
                {derivativesForecast.topLowerMagnets.length > 0 ? (
                  <div className="mt-1 space-y-0.5">
                    {derivativesForecast.topLowerMagnets.slice(0, 2).map((m, idx) => (
                      <div
                        key={`dn-${idx}-${m.price}`}
                        className="num-tabular flex items-center justify-between gap-1 text-[var(--text-primary)]"
                      >
                        <span>{fmtGravityPrice(m.price)}</span>
                        <span className="text-[var(--text-muted)]">
                          {fmtGravityUsd(m.estUsd)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="mt-1 text-[var(--text-muted)]">No futures pockets</div>
                )}
              </div>
            </div>

            {/* Primary Scenario + Invalidation */}
            <div className="mt-2 border-t border-[var(--border-hairline)] pt-1.5 text-[10px] leading-snug text-[var(--text-secondary)]">
              <p>{derivativesForecast.primaryScenario}</p>
              <div className="mt-1 flex items-center justify-between font-mono text-[9px]">
                <span className="text-[var(--text-muted)]">INVALIDATION</span>
                <span className="num-tabular font-semibold text-[var(--accent-outflow)]">
                  {derivativesForecast.invalidationLabel}
                </span>
              </div>
            </div>

            <div className="mt-1.5 font-mono text-[8px] leading-tight text-[var(--text-muted)]">
              {derivativesForecast.footnote}
            </div>
          </>
        ) : (
          <div className="mt-1.5 font-mono text-[9.5px] text-[var(--text-muted)]">
            Synchronizing Binance Futures OI &amp; Deribit options chain...
          </div>
        )}
      </section>

      {/* 2-Pill Sub-Switch: [ BACKTEST ] | [ REBALANCE ] */}
      <div className="grid grid-cols-2 border border-[var(--border-hairline)] bg-[var(--bg-app)] p-0.5 font-mono text-[10px] tracking-[0.07em]">
        <button
          type="button"
          onClick={() => setSubView('BACKTEST')}
          data-testid="lab-subtab-backtest"
          className={`flex cursor-pointer items-center justify-center gap-1.5 py-1.5 transition-colors ${
            subView === 'BACKTEST'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Activity className="h-3 w-3" />
          BACKTEST
        </button>
        <button
          type="button"
          onClick={() => setSubView('REBALANCE')}
          data-testid="lab-subtab-rebalance"
          className={`flex cursor-pointer items-center justify-center gap-1.5 py-1.5 transition-colors ${
            subView === 'REBALANCE'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
              : harvestHighlight
                ? 'text-[var(--accent-macro)] hover:text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Scale className="h-3 w-3" />
          REBALANCE
          {harvestHighlight && (
            <span className="h-1.5 w-1.5 bg-[var(--accent-macro)]" />
          )}
        </button>
      </div>

      {subView === 'BACKTEST' ? (
        <>
          {/* Strategy Selector (Auto-highlighted by Gate 1 Hurst H_t) */}
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-app)] p-2.5">
            <div className="flex items-center justify-between font-mono text-[9.5px] tracking-[0.06em] text-[var(--text-muted)]">
              <span>LOCAL ZERO-LOOKAHEAD SIM</span>
              <span className="tabular-nums text-[var(--text-secondary)]">
                H_t {assetHurst !== null ? assetHurst.toFixed(3) : '--'}
              </span>
            </div>

            <div className="mt-2 grid grid-cols-2 gap-1.5 font-mono text-[10px]">
              <button
                type="button"
                onClick={() => setStrategy('TURTLE_SYS_2')}
                data-testid="lab-strategy-turtle"
                className={`flex cursor-pointer flex-col items-start border px-2 py-1.5 text-left transition-colors ${
                  strategy === 'TURTLE_SYS_2'
                    ? 'border-[var(--accent-inflow)] bg-[var(--accent-inflow)]/10 text-[var(--text-primary)]'
                    : turtleRecommended
                      ? 'border-[var(--accent-inflow)]/40 bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span className="font-semibold tracking-[0.04em]">TURTLE SYS 2</span>
                <span className="mt-0.5 text-[8.5px] text-[var(--text-muted)]">
                  {turtleRecommended ? (
                    <span className="text-[var(--accent-inflow)]">REC · H &gt; 0.55</span>
                  ) : (
                    '55B / 20B · 2N SL'
                  )}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setStrategy('CRANE_STRIKE')}
                data-testid="lab-strategy-crane"
                className={`flex cursor-pointer flex-col items-start border px-2 py-1.5 text-left transition-colors ${
                  strategy === 'CRANE_STRIKE'
                    ? 'border-[var(--accent-macro)] bg-[var(--accent-macro)]/10 text-[var(--text-primary)]'
                    : !turtleRecommended && assetHurst !== null
                      ? 'border-[var(--accent-macro)]/40 bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span className="font-semibold tracking-[0.04em]">CRANE STRIKE</span>
                <span className="mt-0.5 text-[8.5px] text-[var(--text-muted)]">
                  {!turtleRecommended && assetHurst !== null ? (
                    <span className="text-[var(--accent-macro)]">REC · REPLAY</span>
                  ) : (
                    'CE50 · TP1 POC'
                  )}
                </span>
              </button>
            </div>

            {/* Compact Parameters Row */}
            <div className="mt-2 grid grid-cols-3 gap-1.5 font-mono text-[9.5px]">
              <label className="flex flex-col gap-0.5 text-[var(--text-muted)]">
                <span>RISK %</span>
                <input
                  type="number"
                  step="0.25"
                  min="0.1"
                  max="10"
                  value={riskPctInput}
                  onChange={(e) => setRiskPctInput(e.target.value)}
                  data-testid="lab-input-risk-pct"
                  className="w-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-1 text-[10.5px] tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--accent-macro)]"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[var(--text-muted)]">
                <span>FEE BPS</span>
                <input
                  type="number"
                  step="1"
                  min="0"
                  max="50"
                  value={feeBpsInput}
                  onChange={(e) => setFeeBpsInput(e.target.value)}
                  data-testid="lab-input-fee-bps"
                  className="w-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-1 text-[10.5px] tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--accent-macro)]"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[var(--text-muted)]">
                <span>SLIP BPS</span>
                <input
                  type="number"
                  step="1"
                  min="0"
                  max="50"
                  value={slipBpsInput}
                  onChange={(e) => setSlipBpsInput(e.target.value)}
                  data-testid="lab-input-slip-bps"
                  className="w-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-1 text-[10.5px] tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--accent-macro)]"
                />
              </label>
            </div>

            {/* Optional Turtle Pyramiding Toggle */}
            {strategy === 'TURTLE_SYS_2' && (
              <div className="mt-2 flex items-center justify-between border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[9.5px]">
                <span className="text-[var(--text-secondary)]">
                  PYRAMID (+0.5N / MAX 4U)
                </span>
                <button
                  type="button"
                  onClick={() => setPyramiding((prev) => !prev)}
                  data-testid="lab-toggle-pyramiding"
                  className={`cursor-pointer border px-2 py-0.5 text-[9px] tracking-[0.06em] transition-colors ${
                    pyramiding
                      ? 'border-[var(--accent-inflow)] bg-[var(--accent-inflow)]/15 text-[var(--accent-inflow)]'
                      : 'border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {pyramiding ? 'ON · 4 UNITS' : 'OFF · 1 UNIT'}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handleRunBacktest}
              disabled={candles.length < 70}
              data-testid="lab-run-backtest-btn"
              className="mt-2.5 flex w-full cursor-pointer items-center justify-center gap-1.5 border border-[var(--accent-macro)] bg-[var(--accent-macro)]/15 px-3 py-1.5 font-mono text-[10.5px] font-semibold tracking-[0.06em] text-[var(--accent-macro)] transition-colors hover:bg-[var(--accent-macro)]/25 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Play className="h-3 w-3" />
              RUN {candles.length.toLocaleString()}-BAR BACKTEST
            </button>
          </div>

          {/* Compact Results Card */}
          {activeResult ? (
            <div
              data-testid="lab-backtest-results"
              className="border border-[var(--border-hairline)] bg-[var(--bg-app)] p-2.5"
            >
              <div className="flex items-center justify-between font-mono text-[9.5px] tracking-[0.05em]">
                <span className="font-semibold text-[var(--text-primary)]">
                  {activeResult.strategy === 'TURTLE_SYS_2'
                    ? `TURTLE SYS 2${activeResult.options.pyramiding ? ' · 4U' : ''}`
                    : 'CRANE STRIKE REPLAY'}
                </span>
                <span className="tabular-nums text-[var(--text-muted)]">
                  {activeResult.barsEvaluated} bars · next-open fills
                </span>
              </div>

              {/* 6 Tabular KPIs */}
              <div className="mt-2 grid grid-cols-3 gap-1.5 font-mono text-[10px] tabular-nums">
                <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5">
                  <div className="text-[8.5px] text-[var(--text-muted)]">TRADES</div>
                  <div className="mt-0.5 text-[11px] font-semibold text-[var(--text-primary)]">
                    {activeResult.metrics.tradesCount}
                  </div>
                </div>
                <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5">
                  <div className="text-[8.5px] text-[var(--text-muted)]">WIN RATE</div>
                  <div className="mt-0.5 text-[11px] font-semibold text-[var(--text-primary)]">
                    {activeResult.metrics.winRatePct.toFixed(1)}%
                  </div>
                </div>
                <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5">
                  <div className="text-[8.5px] text-[var(--text-muted)]">MAX DD (R)</div>
                  <div className="mt-0.5 text-[11px] font-semibold text-[var(--accent-outflow)]">
                    -{activeResult.metrics.maxDrawdownR.toFixed(2)}R
                  </div>
                </div>

                <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5">
                  <div className="text-[8.5px] text-[var(--text-muted)]">NET / GROSS R</div>
                  <div
                    className={`mt-0.5 text-[10.5px] font-semibold ${
                      activeResult.metrics.netR >= 0
                        ? 'text-[var(--accent-inflow)]'
                        : 'text-[var(--accent-outflow)]'
                    }`}
                  >
                    {fmtSignedR(activeResult.metrics.netR)}
                  </div>
                  <div className="text-[8.5px] text-[var(--text-muted)]">
                    gross {fmtSignedR(activeResult.metrics.grossR)}
                  </div>
                </div>

                <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5">
                  <div className="text-[8.5px] text-[var(--text-muted)]">FEE DRAG (R)</div>
                  <div className="mt-0.5 text-[10.5px] font-semibold text-[var(--accent-macro)]">
                    -{activeResult.metrics.feeDragR.toFixed(2)}R
                  </div>
                  <div className="text-[8.5px] text-[var(--text-muted)]">
                    ${activeResult.metrics.feeDragUsd.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                  </div>
                </div>

                <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5">
                  <div className="flex items-center justify-between text-[8.5px] text-[var(--text-muted)]">
                    <span>OUTLIER %</span>
                    {activeResult.metrics.outlierSharePct > 50 && (
                      <AlertTriangle className="h-2.5 w-2.5 text-[var(--accent-macro)]" />
                    )}
                  </div>
                  <div
                    className={`mt-0.5 text-[10.5px] font-semibold ${
                      activeResult.metrics.outlierSharePct > 50
                        ? 'text-[var(--accent-macro)]'
                        : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {activeResult.metrics.outlierSharePct.toFixed(0)}%
                  </div>
                  {activeResult.metrics.outlierSharePct > 50 && (
                    <div className="text-[8px] text-[var(--accent-macro)]">TAIL DEP.</div>
                  )}
                </div>
              </div>

              {/* 60px Inline SVG Dual Equity Curve (Gross R dashed vs Net R solid) */}
              <div className="mt-2 border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5">
                <div className="mb-1 flex items-center justify-between font-mono text-[8.5px] text-[var(--text-muted)]">
                  <span>CUMULATIVE R CURVE</span>
                  <span className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1">
                      <span className="inline-block w-3 border-t border-dashed border-[var(--text-muted)]" />
                      Gross
                    </span>
                    <span className="inline-flex items-center gap-1 text-[var(--text-primary)]">
                      <span
                        className="inline-block w-3 border-t-2"
                        style={{
                          borderColor:
                            activeResult.metrics.netR >= 0
                              ? 'var(--accent-inflow)'
                              : 'var(--accent-outflow)',
                        }}
                      />
                      Net
                    </span>
                  </span>
                </div>
                {equitySvg ? (
                  <svg
                    viewBox={`0 0 ${equitySvg.width} ${equitySvg.height}`}
                    className="h-[60px] w-full"
                    data-testid="lab-equity-svg"
                    aria-label="Backtest Gross vs Net R Equity Curve"
                  >
                    <line
                      x1="0"
                      y1={equitySvg.zeroY}
                      x2={equitySvg.width}
                      y2={equitySvg.zeroY}
                      stroke="var(--border-hairline)"
                      strokeWidth="1"
                    />
                    <path
                      d={equitySvg.grossPath}
                      fill="none"
                      stroke="var(--text-muted)"
                      strokeWidth="1.2"
                      strokeDasharray="3 3"
                    />
                    <path
                      d={equitySvg.netPath}
                      fill="none"
                      stroke={
                        equitySvg.netPositive
                          ? 'var(--accent-inflow)'
                          : 'var(--accent-outflow)'
                      }
                      strokeWidth="1.75"
                    />
                  </svg>
                ) : (
                  <div className="flex h-[60px] items-center justify-center font-mono text-[9.5px] text-[var(--text-muted)]">
                    0 completed trades in current {candles.length}-bar window.
                  </div>
                )}
              </div>

              {/* [ Plot Trades on Chart ] Toggle */}
              <button
                type="button"
                onClick={onTogglePlotTrades}
                disabled={activeResult.trades.length === 0}
                data-testid="lab-plot-trades-btn"
                className={`mt-2 flex w-full cursor-pointer items-center justify-center gap-1.5 border px-2.5 py-1.5 font-mono text-[10px] tracking-[0.06em] transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  plotTradesOnChart
                    ? 'border-[var(--accent-inflow)] bg-[var(--accent-inflow)]/15 text-[var(--accent-inflow)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent-macro)]/60'
                }`}
              >
                <Layers className="h-3 w-3" />
                {plotTradesOnChart
                  ? `TRADES PLOTTED (${activeResult.trades.length}) · CLICK TO CLEAR`
                  : `PLOT TRADES ON CHART (${activeResult.trades.length})`}
              </button>
            </div>
          ) : (
            <div className="border border-[var(--border-hairline)] bg-[var(--bg-app)] px-3 py-4 text-center font-mono text-[10px] text-[var(--text-muted)]">
              Run a local zero-lookahead simulation on the loaded {candles.length} bars of{' '}
              <span className="text-[var(--text-primary)]">{symbol}</span> ({interval}) to audit
              Gross vs. Net R, Fee-Cliff drag, and tail dependency.
            </div>
          )}
        </>
      ) : (
        /* CONSTANT-VALUE VOLATILITY HARVESTER (REBALANCE) */
        <div
          data-testid="lab-rebalance-panel"
          className="flex flex-col gap-2.5"
        >
          {harvestHighlight && (
            <div className="border border-[var(--accent-macro)]/50 bg-[var(--accent-macro)]/10 px-2.5 py-1.5 font-mono text-[9.5px] text-[var(--accent-macro)]">
              HARVEST REGIME FAVORABLE ·{' '}
              {meanRevertingRegime
                ? `H=${assetHurst?.toFixed(3)} MEAN-REVERTING`
                : `CRYPTO F&G ${cryptoFearGreedValue} EXTREME`}
            </div>
          )}

          <div className="border border-[var(--border-hairline)] bg-[var(--bg-app)] p-2.5">
            <div className="flex items-center justify-between font-mono text-[9.5px] tracking-[0.06em] text-[var(--text-muted)]">
              <span>CONSTANT-VALUE HARVESTER</span>
              <span className="tabular-nums text-[var(--text-primary)]">
                {baseTicker} {formatCryptoPrice(rebalancePlan.spotPrice)}
              </span>
            </div>

            {/* 3 Tabular Inputs */}
            <div className="mt-2 flex flex-col gap-2 font-mono text-[9.5px]">
              <div className="grid grid-cols-2 gap-1.5">
                <label className="flex flex-col gap-0.5 text-[var(--text-muted)]">
                  <span>TARGET SPOT VALUE c ($)</span>
                  <input
                    type="number"
                    step="500"
                    min="100"
                    value={targetValueInput}
                    onChange={(e) => setTargetValueInput(e.target.value)}
                    data-testid="rebalance-input-target"
                    className="w-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--accent-macro)]"
                  />
                </label>

                <label className="flex flex-col gap-0.5 text-[var(--text-muted)]">
                  <span>GRID STEP k (%)</span>
                  <input
                    type="number"
                    step="1"
                    min="0.5"
                    max="50"
                    value={stepPctInput}
                    onChange={(e) => setStepPctInput(e.target.value)}
                    data-testid="rebalance-input-step"
                    className="w-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--accent-macro)]"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-0.5 text-[var(--text-muted)]">
                <div className="flex items-center justify-between">
                  <span>MAX DRAWDOWN CUSHION ($)</span>
                  <span className="text-[8.5px] text-[var(--accent-macro)] tabular-nums">
                    85% DROP REQ: ${rebalancePlan.recommendedCushion85Usd.toLocaleString(undefined, { maximumFractionDigits: 0 })} ({rebalancePlan.cushionMultipleOfTarget.toFixed(2)}x c)
                  </span>
                </div>
                <input
                  type="number"
                  step="500"
                  min="0"
                  placeholder={String(Math.round(rebalancePlan.recommendedCushion85Usd))}
                  value={customCushionInput}
                  onChange={(e) => setCustomCushionInput(e.target.value)}
                  data-testid="rebalance-input-cushion"
                  className="w-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] tabular-nums text-[var(--text-primary)] outline-none focus:border-[var(--accent-macro)]"
                />
              </label>
            </div>

            {/* Live Anchored Trim / Add / Wave Profit Outputs */}
            <div className="mt-2.5 flex flex-col gap-1.5 font-mono text-[10px] tabular-nums">
              <div className="border border-[var(--accent-outflow)]/35 bg-[var(--accent-outflow)]/5 px-2.5 py-1.5">
                <div className="flex items-center justify-between text-[9px] text-[var(--accent-outflow)]">
                  <span>NEXT TRIM (UP +{rebalancePlan.stepPct}%)</span>
                  <span>SELL {rebalancePlan.trimFractionPct.toFixed(2)}% POS</span>
                </div>
                <div className="mt-0.5 flex items-baseline justify-between text-[11px] font-semibold text-[var(--text-primary)]">
                  <span>{formatCryptoPrice(rebalancePlan.trimPrice)}</span>
                  <span className="text-[var(--accent-outflow)]">
                    -{fmtQty(rebalancePlan.trimQty)} {baseTicker}
                  </span>
                </div>
                <div className="text-[9px] text-[var(--text-muted)]">
                  Harvests +${rebalancePlan.trimProceedsUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })} USDC
                </div>
              </div>

              <div className="border border-[var(--accent-inflow)]/35 bg-[var(--accent-inflow)]/5 px-2.5 py-1.5">
                <div className="flex items-center justify-between text-[9px] text-[var(--accent-inflow)]">
                  <span>NEXT ADD (DOWN ÷ {(1 + rebalancePlan.stepDecimal).toFixed(2)})</span>
                  <span>BUY +{rebalancePlan.addFractionPct.toFixed(1)}% POS</span>
                </div>
                <div className="mt-0.5 flex items-baseline justify-between text-[11px] font-semibold text-[var(--text-primary)]">
                  <span>{formatCryptoPrice(rebalancePlan.addPrice)}</span>
                  <span className="text-[var(--accent-inflow)]">
                    +{fmtQty(rebalancePlan.addQty)} {baseTicker}
                  </span>
                </div>
                <div className="text-[9px] text-[var(--text-muted)]">
                  Deploys ${rebalancePlan.addOutlayUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })} reserve
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5">
                  <div className="text-[8.5px] text-[var(--text-muted)]">WAVE PROFIT / CYCLE</div>
                  <div
                    data-testid="rebalance-wave-profit"
                    className="mt-0.5 text-[11px] font-semibold text-[var(--accent-macro)]"
                  >
                    +${rebalancePlan.waveProfitUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                  <div className="text-[8.5px] text-[var(--text-muted)]">
                    c·k²/(1+k) · +{rebalancePlan.waveProfitPct.toFixed(2)}%
                  </div>
                </div>

                <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5">
                  <div className="text-[8.5px] text-[var(--text-muted)]">CUSHION DEPTH</div>
                  <div className="mt-0.5 text-[11px] font-semibold text-[var(--text-primary)]">
                    -{rebalancePlan.customCushionSurvivesDropPct.toFixed(1)}%
                  </div>
                  <div className="text-[8.5px] text-[var(--text-muted)]">
                    {rebalancePlan.customCushionSteps} adds · base {fmtQty(rebalancePlan.currentTargetQty)} {baseTicker}
                  </div>
                </div>
              </div>
            </div>

            {/* 1-Click [ Pin Levels to Chart ] */}
            <button
              type="button"
              onClick={handleTogglePin}
              data-testid="rebalance-pin-levels-btn"
              className={`mt-2.5 flex w-full cursor-pointer items-center justify-center gap-1.5 border px-2.5 py-1.5 font-mono text-[10px] tracking-[0.06em] transition-colors ${
                isPinnedForSymbol
                  ? 'border-[var(--accent-macro)] bg-[var(--accent-macro)]/15 text-[var(--accent-macro)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent-macro)]/60'
              }`}
            >
              <Pin className="h-3 w-3" />
              {isPinnedForSymbol ? 'LEVELS PINNED ON CHART · UNPIN' : 'PIN LEVELS TO CHART'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
