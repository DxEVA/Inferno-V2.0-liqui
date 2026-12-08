import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { AiChartAnnotation } from '../quant/chartAnnotations';
import {
  clampViewport,
  computeVisiblePriceBounds,
  createDefaultViewport,
  formatAxisPrice,
  generatePriceTicks,
  getVisibleIndexRange,
  indexToX,
  panViewportByBars,
  priceToY,
  xToIndex,
  yToPrice,
  zoomViewportAroundAnchor,
  type ChartViewport,
  type PlotRect,
} from '../quant/chartViewport';
import type {
  Candle,
  DualHurstResult,
  GannResult,
  InfernoInterval,
  InfernoSymbol,
  OrderBlocksResult,
  OrderBookSnapshot,
  TradeDirection,
  VolumeProfileResult,
} from '../quant/types';
import type { BacktestTrade } from '../quant/backtestEngine';
import type { ExpectedMoveResult } from '../quant/expectedMove';
import type { ForceOrderEvent, LiqHeatmapResult } from '../quant/liqHeatmap';
import type { OptionsGexResult } from '../quant/optionsGex';
import { computeVolumeProfile } from '../quant/volumeProfile';
import {
  computeLotUnrealizedPnl,
  type OpenCampaignSummary,
  type PaperLot,
} from '../services/paperJournal';
import {
  resolveSpotlightVisualState,
  type CanvasSpotlightLayer,
} from '../quant/spotlight';
import { useTheme } from '../context/ThemeContext';
import { getCanvasTheme } from '../theme/palettes';
import type { RebalanceCanvasLevels } from './InfernoLabPanel';

export type { CanvasSpotlightLayer };
export type VolumeProfileScope = '1000B' | 'VIEW';

export interface InfernoOverlayVisibility {
  orderBlocks: boolean;
  volumeProfile: boolean;
  gannSq9: boolean;
  expectedMove: boolean;
  liqMap: boolean;
  gexOptions: boolean;
}

export interface Gate5CanvasPreview {
  entry: number;
  stopLoss: number;
  tp1Poc: number;
  direction: TradeDirection;
  isLiveG5: boolean;
}

interface InfernoQuantCanvasProps {
  symbol: InfernoSymbol;
  interval: InfernoInterval;
  candles: Candle[];
  orderBlocks: OrderBlocksResult | null;
  volumeProfile: VolumeProfileResult | null;
  volumeProfileScope: VolumeProfileScope;
  gann: GannResult | null;
  dualHurst: DualHurstResult | null;
  orderBook: OrderBookSnapshot | null;
  cvd1sUsd: number;
  overlays: InfernoOverlayVisibility;
  loading: boolean;
  aiAnnotations?: AiChartAnnotation[];
  onRemoveAnnotation?: (id: string) => void;
  onClearAnnotations?: () => void;
  openLots?: PaperLot[];
  openCampaigns?: OpenCampaignSummary[];
  expectedMove?: ExpectedMoveResult | null;
  liqHeatmap?: LiqHeatmapResult | null;
  optionsGex?: OptionsGexResult | null;
  forceOrders?: ForceOrderEvent[];
  g5Preview?: Gate5CanvasPreview | null;
  g5PreviewHovered?: boolean;
  backtestTrades?: BacktestTrade[];
  pinnedRebalance?: RebalanceCanvasLevels | null;
  spotlightLayer?: CanvasSpotlightLayer;
  onViewportRangeChange?: (range: { startIdx: number; endIdx: number }) => void;
}

const PRICE_AXIS_WIDTH = 78;
const WALL_STRIP_WIDTH = 10;
const WALL_STRIP_GAP = 2;
const TIME_AXIS_HEIGHT = 24;
const TOP_PADDING = 36;

/**
 * Pure vertical collision guard for right-axis price tags.
 * Returns true if `targetY` falls within `minSeparationPx` (default 20px) of any occupied Y coordinate.
 */
export function hasAxisPillCollision(
  targetY: number,
  occupiedYs: readonly number[],
  minSeparationPx = 20
): boolean {
  if (!Number.isFinite(targetY)) return true;
  return occupiedYs.some((y) => Number.isFinite(y) && Math.abs(targetY - y) < minSeparationPx);
}

interface CrosshairState {
  x: number;
  y: number;
  active: boolean;
}

interface HudReadout {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  atr14: number;
  hurst: number | null;
  hurstRegime: string | null;
  timeLabel: string;
  isUp: boolean;
}

function formatTimeAxis(tsMs: number, interval: InfernoInterval): string {
  const d = new Date(tsMs);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  if (interval === '4h') return `${mm}/${dd} ${hh}:00`;
  return `${mm}/${dd} ${hh}:${min}`;
}

function formatCompactVol(v: number): string {
  if (!Number.isFinite(v)) return '--';
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(2)}K`;
  return v.toFixed(2);
}

export const InfernoQuantCanvas: React.FC<InfernoQuantCanvasProps> = ({
  symbol,
  interval,
  candles,
  orderBlocks,
  volumeProfile,
  volumeProfileScope,
  gann,
  dualHurst,
  orderBook,
  cvd1sUsd,
  overlays,
  loading,
  aiAnnotations = [],
  onRemoveAnnotation,
  onClearAnnotations,
  openLots = [],
  openCampaigns = [],
  expectedMove = null,
  liqHeatmap = null,
  optionsGex = null,
  forceOrders = [],
  g5Preview = null,
  g5PreviewHovered = false,
  backtestTrades = [],
  pinnedRebalance = null,
  spotlightLayer = 'NONE',
  onViewportRangeChange,
}) => {
  const { theme } = useTheme();
  const themeRef = useRef(theme);
  themeRef.current = theme;

  const spotlightRef = useRef<CanvasSpotlightLayer>(spotlightLayer);
  spotlightRef.current = spotlightLayer;
  const spotlightAnimRef = useRef<{ layer: CanvasSpotlightLayer; blend: number }>({
    layer: 'NONE',
    blend: 0,
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewProfileCacheRef = useRef<{
    key: string;
    result: VolumeProfileResult | null;
  }>({ key: '', result: null });

  const onViewportRangeChangeRef = useRef(onViewportRangeChange);
  onViewportRangeChangeRef.current = onViewportRangeChange;
  const lastReportedRangeRef = useRef<{ startIdx: number; endIdx: number }>({
    startIdx: -1,
    endIdx: -1,
  });

  const dataRef = useRef({
    symbol,
    interval,
    candles,
    orderBlocks,
    volumeProfile,
    volumeProfileScope,
    gann,
    dualHurst,
    orderBook,
    cvd1sUsd,
    overlays,
    aiAnnotations,
    openLots,
    openCampaigns,
    expectedMove,
    liqHeatmap,
    optionsGex,
    forceOrders,
    g5Preview,
    g5PreviewHovered,
    backtestTrades,
    pinnedRebalance,
  });

  // Sync latest live props into ref without tearing down the 60fps canvas loop
  useEffect(() => {
    const prev = dataRef.current;
    const prevLen = prev.candles.length;
    const nextLen = candles.length;

    // Trigger micro-absorption pulse when aggressive 1s CVD spikes
    if (Math.abs(cvd1sUsd) >= 15_000 && cvd1sUsd !== prev.cvd1sUsd) {
      const intensity = Math.min(1, Math.abs(cvd1sUsd) / 180_000);
      if (cvd1sUsd > 0) {
        pulseRef.current.askPulse = Math.max(pulseRef.current.askPulse, 0.45 + intensity * 0.55);
      } else {
        pulseRef.current.bidPulse = Math.max(pulseRef.current.bidPulse, 0.45 + intensity * 0.55);
      }
    }

    dataRef.current = {
      symbol,
      interval,
      candles,
      orderBlocks,
      volumeProfile,
      volumeProfileScope,
      gann,
      dualHurst,
      orderBook,
      cvd1sUsd,
      overlays,
      aiAnnotations,
      openLots,
      openCampaigns,
      expectedMove,
      liqHeatmap,
      optionsGex,
      forceOrders,
      g5Preview,
      g5PreviewHovered,
      backtestTrades,
      pinnedRebalance,
    };

    // Initialize viewport when candles bootstrap from 0 -> N
    if (prevLen === 0 && nextLen > 0) {
      viewportRef.current = createDefaultViewport(nextLen);
      setVisibleBarsAttr(Math.round(viewportRef.current.visibleCount));
    } else if (nextLen > 0) {
      viewportRef.current = clampViewport(viewportRef.current, nextLen);
    }
  }, [
    symbol,
    interval,
    candles,
    orderBlocks,
    volumeProfile,
    volumeProfileScope,
    gann,
    dualHurst,
    orderBook,
    cvd1sUsd,
    overlays,
    aiAnnotations,
    openLots,
    openCampaigns,
    expectedMove,
    liqHeatmap,
    optionsGex,
    forceOrders,
    g5Preview,
    g5PreviewHovered,
    backtestTrades,
    pinnedRebalance,
  ]);

  const viewportRef = useRef<ChartViewport>(createDefaultViewport(Math.max(1, candles.length)));
  const crosshairRef = useRef<CrosshairState>({ x: 0, y: 0, active: false });
  const dragRef = useRef<{ active: boolean; startX: number; startEndIndex: number }>({
    active: false,
    startX: 0,
    startEndIndex: 0,
  });
  const pulseRef = useRef<{ bidPulse: number; askPulse: number; lastTs: number }>({
    bidPulse: 0,
    askPulse: 0,
    lastTs: performance.now(),
  });
  const sizeRef = useRef<{ width: number; height: number }>({ width: 900, height: 560 });

  const [visibleBarsAttr, setVisibleBarsAttr] = useState<number>(140);
  const [hud, setHud] = useState<HudReadout | null>(null);

  // Reset viewport cleanly whenever symbol or interval changes
  useEffect(() => {
    viewportRef.current = createDefaultViewport(Math.max(140, dataRef.current.candles.length));
    setVisibleBarsAttr(Math.round(viewportRef.current.visibleCount));
  }, [symbol, interval]);

  // Keep top-left HUD updated on latest candle when crosshair is idle
  useEffect(() => {
    if (crosshairRef.current.active || candles.length === 0) return;
    const latest = candles[candles.length - 1];
    setHud({
      open: latest.open,
      high: latest.high,
      low: latest.low,
      close: latest.close,
      volume: latest.volume,
      atr14: orderBlocks?.atr14 ?? 0,
      hurst: dualHurst?.asset.hurst ?? null,
      hurstRegime: dualHurst?.asset.regime ?? null,
      timeLabel: formatTimeAxis(latest.openTime, interval),
      isUp: latest.close >= latest.open,
    });
  }, [candles, orderBlocks?.atr14, dualHurst?.asset.hurst, dualHurst?.asset.regime, interval]);

  const getPlotRect = (width: number, height: number): PlotRect => {
    const rightReserve = PRICE_AXIS_WIDTH + WALL_STRIP_WIDTH + WALL_STRIP_GAP + 4;
    const plotWidth = Math.max(80, width - rightReserve);
    const plotHeight = Math.max(80, height - TOP_PADDING - TIME_AXIS_HEIGHT);
    return {
      left: 0,
      top: TOP_PADDING,
      width: plotWidth,
      height: plotHeight,
      right: plotWidth,
      bottom: TOP_PADDING + plotHeight,
    };
  };

  // ResizeObserver + HiDPI 60fps requestAnimationFrame loop
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let lastWidth = 0;
    let lastHeight = 0;
    let lastDpr = 0;
    let resizeRafId = 0;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(280, Math.floor(rect.width));
      const height = Math.max(300, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (width === lastWidth && height === lastHeight && dpr === lastDpr) {
        return;
      }
      lastWidth = width;
      lastHeight = height;
      lastDpr = dpr;
      sizeRef.current = { width, height };
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };

    resize();
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(resizeRafId);
      resizeRafId = requestAnimationFrame(resize);
    });
    ro.observe(container);

    let rafId = 0;

    const drawFrame = (now: number) => {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const palette = getCanvasTheme(themeRef.current);
        const isLight = palette.mode === 'light';
        const upRgb = isLight ? '5, 150, 105' : '16, 185, 129';
        const downRgb = isLight ? '225, 29, 72' : '244, 63, 94';
        const macroRgb = isLight ? '180, 83, 9' : '212, 168, 83';
        const mutedRgb = isLight ? '100, 116, 139' : '148, 156, 174';

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const { width, height } = sizeRef.current;
        const dt = Math.min(0.1, Math.max(0.001, (now - pulseRef.current.lastTs) / 1000));
        pulseRef.current.lastTs = now;
        pulseRef.current.bidPulse = Math.max(0, pulseRef.current.bidPulse - dt * 1.8);
        pulseRef.current.askPulse = Math.max(0, pulseRef.current.askPulse - dt * 1.8);

        // Smooth 150ms Canvas Spotlight transition (zero React rerenders or chart remounts)
        const targetSpotlight = spotlightRef.current;
        const anim = spotlightAnimRef.current;
        const step = dt / 0.15;
        if (targetSpotlight !== 'NONE') {
          anim.layer = targetSpotlight;
          anim.blend = Math.min(1, anim.blend + step);
        } else {
          anim.blend = Math.max(0, anim.blend - step);
          if (anim.blend <= 0.001) {
            anim.layer = 'NONE';
            anim.blend = 0;
          }
        }
        const vpSpot = resolveSpotlightVisualState(anim.layer, 'VOLUME_PROFILE', anim.blend);
        const gannSpot = resolveSpotlightVisualState(anim.layer, 'GANN', anim.blend);
        const obSpot = resolveSpotlightVisualState(anim.layer, 'OB_FVG', anim.blend);
        const riskSpot = resolveSpotlightVisualState(anim.layer, 'RISK_EM', anim.blend);
        const cvdSpot = resolveSpotlightVisualState(anim.layer, 'CVD_MSS', anim.blend);
        const aiTlSpot = resolveSpotlightVisualState(anim.layer, 'AI_TRENDLINE', anim.blend);
        const aiSrSpot = resolveSpotlightVisualState(anim.layer, 'AI_SR', anim.blend);

        ctx.save();
        ctx.scale(dpr, dpr);

        // Background
        ctx.fillStyle = palette.bgApp;
        ctx.fillRect(0, 0, width, height);

        const state = dataRef.current;
        const plot = getPlotRect(width, height);
        const wallStripX = plot.right + WALL_STRIP_GAP;
        const priceAxisX = wallStripX + WALL_STRIP_WIDTH + 2;

        // Vertical axis separators
        ctx.strokeStyle = palette.borderHairline;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(plot.right + 0.5, 0);
        ctx.lineTo(plot.right + 0.5, plot.bottom);
        ctx.moveTo(priceAxisX + 0.5, 0);
        ctx.lineTo(priceAxisX + 0.5, height);
        ctx.moveTo(0, plot.bottom + 0.5);
        ctx.lineTo(width, plot.bottom + 0.5);
        ctx.stroke();

        const candleList = state.candles;
        if (candleList.length === 0) {
          ctx.fillStyle = palette.textMuted;
          ctx.font = '11px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillText('SYNCHRONIZING 1,000 BINANCE CANDLES...', plot.width / 2, height / 2);
          ctx.restore();
          rafId = requestAnimationFrame(drawFrame);
          return;
        }

        const vp = clampViewport(viewportRef.current, candleList.length);
        viewportRef.current = vp;
        const bounds = computeVisiblePriceBounds(candleList, vp, 0.08);
        const { startIdx, endIdx } = getVisibleIndexRange(vp, candleList.length);
        if (
          lastReportedRangeRef.current.startIdx !== startIdx ||
          lastReportedRangeRef.current.endIdx !== endIdx
        ) {
          lastReportedRangeRef.current = { startIdx, endIdx };
          onViewportRangeChangeRef.current?.({ startIdx, endIdx });
        }

        // 1. Horizontal price gridlines + Right price axis ticks
        const priceTicks = generatePriceTicks(bounds, 7);
        ctx.font = '10px "JetBrains Mono", monospace';
        ctx.textBaseline = 'middle';

        for (const tick of priceTicks) {
          const y = Math.round(priceToY(tick, bounds, plot)) + 0.5;
          if (y < plot.top || y > plot.bottom) continue;

          ctx.strokeStyle = palette.chartGrid;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(plot.left, y);
          ctx.lineTo(plot.right, y);
          ctx.stroke();

          ctx.fillStyle = palette.textMuted;
          ctx.textAlign = 'left';
          ctx.fillText(formatAxisPrice(tick), priceAxisX + 6, y);
        }

        // Clip plot region for overlays and candles
        ctx.save();
        ctx.beginPath();
        ctx.rect(plot.left, plot.top, plot.width, plot.height);
        ctx.clip();

        // 1b. OPT-IN OVERLAY: CoinGlass-Style Liquidation Heatmap ([ LIQ MAP ], default OFF)
        const derivDimAlpha = anim.blend > 0.01 ? Math.max(0.25, 1 - 0.65 * anim.blend) : 1;
        if (state.overlays.liqMap && state.liqHeatmap && state.liqHeatmap.available) {
          ctx.save();
          ctx.globalAlpha = derivDimAlpha;
          const hm = state.liqHeatmap;
          const maxHistW = Math.min(58, plot.width * 0.095);

          for (const b of hm.buckets) {
            if (b.intensity < 0.07) continue;
            if (b.priceHigh < bounds.minPrice || b.priceLow > bounds.maxPrice) continue;
            const yTop = priceToY(b.priceHigh, bounds, plot);
            const yBot = priceToY(b.priceLow, bounds, plot);
            const bandH = Math.max(1.5, yBot - yTop);
            const t = b.intensity;

            // Dark mode: deep-violet -> amber-gold glow; Light mode: indigo -> warm amber tint
            let bandFill: string;
            let histFill: string;
            if (isLight) {
              if (t >= 0.55) {
                const alpha = 0.1 + (t - 0.55) * 0.3;
                bandFill = `rgba(194, 120, 14, ${alpha.toFixed(3)})`;
                histFill = `rgba(194, 120, 14, ${(alpha + 0.34).toFixed(3)})`;
              } else {
                const alpha = 0.045 + t * 0.14;
                bandFill = `rgba(79, 70, 229, ${alpha.toFixed(3)})`;
                histFill = `rgba(79, 70, 229, ${(alpha + 0.25).toFixed(3)})`;
              }
            } else {
              if (t >= 0.55) {
                const alpha = 0.12 + (t - 0.55) * 0.38;
                bandFill = `rgba(245, 184, 65, ${alpha.toFixed(3)})`;
                histFill = `rgba(245, 184, 65, ${(alpha + 0.36).toFixed(3)})`;
              } else {
                const alpha = 0.055 + t * 0.18;
                bandFill = `rgba(124, 58, 237, ${alpha.toFixed(3)})`;
                histFill = `rgba(139, 92, 246, ${(alpha + 0.26).toFixed(3)})`;
              }
            }

            // Full-width translucent liquidity band behind candles
            ctx.fillStyle = bandFill;
            ctx.fillRect(plot.left, yTop, plot.width, bandH);

            // Quiet right-edge intensity histogram bar
            const histW = Math.max(2, t * maxHistW);
            ctx.fillStyle = histFill;
            ctx.fillRect(plot.right - histW, yTop, histW, Math.max(1, bandH - 0.5));
          }

          // Subtle live @forceOrder liquidation blip markers along recent candle x
          if (state.forceOrders && state.forceOrders.length > 0) {
            const recentLiqs = state.forceOrders.slice(-16);
            const nowWall = Date.now();
            recentLiqs.forEach((evt, idx) => {
              if (evt.price < bounds.minPrice || evt.price > bounds.maxPrice) return;
              const ly = priceToY(evt.price, bounds, plot);
              const ageSec = Math.max(0, (nowWall - evt.timestamp) / 1000);
              const fade = Math.max(0.28, Math.min(0.95, 1 - ageSec / 600));
              const bx = plot.right - 10 - (recentLiqs.length - 1 - idx) * 5;
              if (bx < plot.left + 8) return;
              const isShortLiq = evt.liquidatedSide === 'SHORT';
              const radius = Math.max(2.5, Math.min(5.5, 2.2 + Math.log10(Math.max(100, evt.notionalUsd)) * 0.55));
              ctx.save();
              ctx.globalAlpha = derivDimAlpha * fade;
              ctx.fillStyle = isShortLiq ? palette.inflow : palette.outflow;
              ctx.beginPath();
              ctx.moveTo(bx, ly - radius);
              ctx.lineTo(bx + radius, ly);
              ctx.lineTo(bx, ly + radius);
              ctx.lineTo(bx - radius, ly);
              ctx.closePath();
              ctx.fill();
              ctx.restore();
            });
          }
          ctx.restore();
        }

        // 1c. OPT-IN OVERLAY: Deribit Black-76 Options GEX Hairlines ([ GEX / OPTIONS ], default OFF)
        if (state.overlays.gexOptions && state.optionsGex && state.optionsGex.available) {
          ctx.save();
          ctx.globalAlpha = derivDimAlpha;
          const gex = state.optionsGex;
          if (gex.scope === 'DIRECT') {
            const gexLines: Array<{
              price: number | null;
              label: string;
              stroke: string;
              textColor: string;
              dash: number[];
              width: number;
            }> = [
              {
                price: gex.callWall,
                label: `CALL WALL ${gex.callWall ? formatAxisPrice(gex.callWall) : ''}`,
                stroke: `rgba(${upRgb}, 0.72)`,
                textColor: palette.inflow,
                dash: [6, 4],
                width: 1.15,
              },
              {
                price: gex.putWall,
                label: `PUT WALL ${gex.putWall ? formatAxisPrice(gex.putWall) : ''}`,
                stroke: `rgba(${downRgb}, 0.72)`,
                textColor: palette.outflow,
                dash: [6, 4],
                width: 1.15,
              },
              {
                price: gex.gammaFlip,
                label: `GAMMA FLIP ${gex.gammaFlip ? formatAxisPrice(gex.gammaFlip) : ''}`,
                stroke: `rgba(${macroRgb}, 0.85)`,
                textColor: palette.macro,
                dash: [2, 3],
                width: 1.3,
              },
              {
                price: gex.maxPain,
                label: `MAX PAIN${gex.daysToExpiry ? ` (${gex.daysToExpiry}d)` : ''}`,
                stroke: isLight ? 'rgba(79, 70, 229, 0.62)' : 'rgba(167, 139, 250, 0.68)',
                textColor: isLight ? '#4f46e5' : '#c4b5fd',
                dash: [4, 4],
                width: 1.1,
              },
            ];

            for (const item of gexLines) {
              if (item.price === null || !Number.isFinite(item.price)) continue;
              if (item.price < bounds.minPrice || item.price > bounds.maxPrice) continue;
              const gy = Math.round(priceToY(item.price, bounds, plot)) + 0.5;
              if (gy < plot.top + 4 || gy > plot.bottom - 4) continue;

              ctx.save();
              ctx.strokeStyle = item.stroke;
              ctx.lineWidth = item.width;
              ctx.setLineDash(item.dash);
              ctx.beginPath();
              ctx.moveTo(plot.left, gy);
              ctx.lineTo(plot.right, gy);
              ctx.stroke();
              ctx.restore();

              ctx.font = '600 8.5px "JetBrains Mono", monospace';
              const tw = ctx.measureText(item.label).width;
              const tagX = plot.left + 6;
              ctx.fillStyle = palette.bgPill;
              ctx.fillRect(tagX - 2, gy - 11, tw + 6, 10);
              ctx.fillStyle = item.textColor;
              ctx.textAlign = 'left';
              ctx.textBaseline = 'bottom';
              ctx.fillText(item.label, tagX + 1, gy - 1.5);
            }
          } else {
            // Altcoin BTC macro spillover badge inside top-left of plot
            const spillParts = [
              'BTC GEX SPILLOVER',
              gex.gammaRegime === 'POSITIVE_PIN' ? '+GEX PIN' : '-GEX ACCEL',
              gex.gammaFlip ? `FLIP ${formatAxisPrice(gex.gammaFlip)}` : null,
              gex.maxPain ? `PAIN ${formatAxisPrice(gex.maxPain)}` : null,
            ].filter(Boolean);
            const spillText = spillParts.join(' · ');
            ctx.font = '600 9px "JetBrains Mono", monospace';
            const tw = ctx.measureText(spillText).width;
            const bx = plot.left + 8;
            const by = plot.top + 28;
            ctx.fillStyle = palette.bgTooltip;
            ctx.fillRect(bx, by, tw + 12, 16);
            ctx.strokeStyle = `rgba(${macroRgb}, 0.45)`;
            ctx.lineWidth = 1;
            ctx.strokeRect(bx + 0.5, by + 0.5, tw + 11, 15);
            ctx.fillStyle = palette.macro;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(spillText, bx + 6, by + 8);
          }
          ctx.restore();
        }

        // Resolve active Volume Profile (full 1,000-candle structural vs visible zoomed viewport)
        let activeVolumeProfile = state.volumeProfile;
        if (state.overlays.volumeProfile && state.volumeProfileScope === 'VIEW') {
          const endCandle = candleList[endIdx];
          const cacheKey = `${state.symbol}:${state.interval}:${startIdx}:${endIdx}:${endCandle?.close ?? 0}:${endCandle?.volume ?? 0}`;
          if (viewProfileCacheRef.current.key !== cacheKey) {
            const visibleSlice = candleList.slice(startIdx, endIdx + 1);
            viewProfileCacheRef.current = {
              key: cacheKey,
              result: visibleSlice.length > 0 ? computeVolumeProfile(visibleSlice, 80) : null,
            };
          }
          activeVolumeProfile = viewProfileCacheRef.current.result;
        }

        // 2. OVERLAY 2: Volume Profile (Left edge max width 14%, 80 bins, POC/VAH/VAL)
        if (state.overlays.volumeProfile && activeVolumeProfile && activeVolumeProfile.bins.length > 0) {
          ctx.save();
          ctx.globalAlpha = vpSpot.alpha;
          const vprof = activeVolumeProfile;
          const maxBinVol = Math.max(...vprof.bins.map((b) => b.volume), 1e-9);
          const maxBarWidth = plot.width * 0.14;

          for (const bin of vprof.bins) {
            if (bin.high < bounds.minPrice || bin.low > bounds.maxPrice) continue;
            const yTop = priceToY(bin.high, bounds, plot);
            const yBot = priceToY(bin.low, bounds, plot);
            const barH = Math.max(1, yBot - yTop - 0.5);
            const barW = (bin.volume / maxBinVol) * maxBarWidth;
            if (barW < 0.5) continue;

            if (bin.index === vprof.pocBinIndex) {
              ctx.fillStyle = `rgba(${macroRgb}, ${vpSpot.isHighlighted ? 0.58 : isLight ? 0.36 : 0.34})`;
            } else if (bin.inValueArea) {
              ctx.fillStyle = palette.vpBarVa;
            } else {
              ctx.fillStyle = palette.vpBarNeutral;
            }
            ctx.fillRect(plot.left, yTop, barW, barH);
          }

          // POC dashed muted gold line
          const pocY = Math.round(priceToY(vprof.poc, bounds, plot)) + 0.5;
          if (pocY >= plot.top && pocY <= plot.bottom) {
            ctx.save();
            ctx.strokeStyle = palette.macro;
            ctx.lineWidth = 1 * vpSpot.lineWidthScale;
            if (vpSpot.glowBlur > 0) {
              ctx.shadowColor = palette.macro;
              ctx.shadowBlur = vpSpot.glowBlur;
            }
            ctx.setLineDash([5, 4]);
            ctx.beginPath();
            ctx.moveTo(plot.left, pocY);
            ctx.lineTo(plot.right, pocY);
            ctx.stroke();
            ctx.restore();

            ctx.font = '9.5px "JetBrains Mono", monospace';
            const pocTag = 'POC';
            const tw = ctx.measureText(pocTag).width;
            ctx.fillStyle = palette.bgPill;
            ctx.fillRect(plot.left + 4, pocY - 12, tw + 6, 11);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            ctx.fillStyle = palette.macro;
            ctx.fillText(pocTag, plot.left + 7, pocY - 1.5);
          }

          // VAH & VAL faint slate dashed lines
          for (const [label, levelPrice] of [
            ['VAH', vprof.vah],
            ['VAL', vprof.val],
          ] as const) {
            const ly = Math.round(priceToY(levelPrice, bounds, plot)) + 0.5;
            if (ly >= plot.top && ly <= plot.bottom) {
              ctx.save();
              ctx.strokeStyle = `rgba(${mutedRgb}, ${isLight ? 0.52 : 0.42})`;
              ctx.lineWidth = 1;
              ctx.setLineDash([3, 4]);
              ctx.beginPath();
              ctx.moveTo(plot.left, ly);
              ctx.lineTo(plot.right, ly);
              ctx.stroke();
              ctx.restore();

              ctx.font = '9px "JetBrains Mono", monospace';
              const tw = ctx.measureText(label).width;
              ctx.fillStyle = palette.bgPill;
              ctx.fillRect(plot.left + 4, ly - 11, tw + 6, 10);
              ctx.textAlign = 'left';
              ctx.textBaseline = 'bottom';
              ctx.fillStyle = palette.textMuted;
              ctx.fillText(label, plot.left + 7, ly - 1.5);
            }
          }

          // Lightly mark LVN rejection ledges (local trough bins < 0.55x mean bin volume)
          if (vprof.lvns && vprof.lvns.length > 0) {
            let lastLvnY = -999;
            const visibleLvns = vprof.lvns
              .filter((price) => price >= bounds.minPrice && price <= bounds.maxPrice)
              .sort((a, b) => b - a);
            const ledgeWidth = Math.max(48, plot.width * 0.22);

            for (const lvnPrice of visibleLvns) {
              const ly = Math.round(priceToY(lvnPrice, bounds, plot)) + 0.5;
              if (ly < plot.top + 8 || ly > plot.bottom - 8) continue;
              if (Math.abs(ly - lastLvnY) < 22) continue;

              ctx.save();
              ctx.strokeStyle = `rgba(${macroRgb}, ${isLight ? 0.36 : 0.26})`;
              ctx.lineWidth = 1;
              ctx.setLineDash([2, 4]);
              ctx.beginPath();
              ctx.moveTo(plot.left, ly);
              ctx.lineTo(plot.left + ledgeWidth, ly);
              ctx.stroke();
              ctx.restore();

              ctx.font = '8.5px "JetBrains Mono", monospace';
              ctx.textAlign = 'left';
              ctx.textBaseline = 'bottom';
              ctx.fillStyle = `rgba(${macroRgb}, ${isLight ? 0.72 : 0.52})`;
              ctx.fillText('LVN', plot.left + Math.min(maxBarWidth + 4, ledgeWidth - 22), ly - 1);
              lastLvnY = ly;
            }
          }
          ctx.restore();
        }

        // 3. OVERLAY 3: Gann Square of 9 Harmonics (whisper-thin dotted gold lines)
        if (state.overlays.gannSq9 && state.gann && state.gann.levels.length > 0) {
          ctx.save();
          ctx.globalAlpha = gannSpot.alpha;
          let lastLabelY = -999;
          const visibleLevels = state.gann.levels
            .filter((lvl) => lvl.price >= bounds.minPrice && lvl.price <= bounds.maxPrice)
            .sort((a, b) => b.price - a.price);

          for (const lvl of visibleLevels) {
            const y = Math.round(priceToY(lvl.price, bounds, plot)) + 0.5;
            ctx.save();
            ctx.strokeStyle = lvl.isConfluence || gannSpot.isHighlighted
              ? `rgba(${macroRgb}, ${isLight ? 0.9 : 0.86})`
              : `rgba(${macroRgb}, ${isLight ? 0.52 : 0.45})`;
            ctx.lineWidth = 1 * gannSpot.lineWidthScale;
            if (gannSpot.glowBlur > 0) {
              ctx.shadowColor = palette.macro;
              ctx.shadowBlur = gannSpot.glowBlur;
            }
            ctx.setLineDash([2, 3]);
            ctx.beginPath();
            ctx.moveTo(plot.left, y);
            ctx.lineTo(plot.right, y);
            ctx.stroke();
            ctx.restore();

            if (Math.abs(y - lastLabelY) >= 15) {
              const tag = `Sq9 ${lvl.direction}${lvl.angle}°`;
              ctx.font = '9.5px "JetBrains Mono", monospace';
              const tw = ctx.measureText(tag).width;
              ctx.fillStyle = palette.bgPill;
              ctx.fillRect(plot.right - tw - 10, y - 13, tw + 8, 12);
              ctx.textAlign = 'right';
              ctx.textBaseline = 'bottom';
              ctx.fillStyle = lvl.isConfluence || gannSpot.isHighlighted
                ? palette.macro
                : `rgba(${macroRgb}, ${isLight ? 0.84 : 0.72})`;
              ctx.fillText(tag, plot.right - 6, y - 2);
              lastLabelY = y;
            }
          }
          ctx.restore();
        }

        // 4. OVERLAY 1: Institutional Order Blocks + Fair Value Gaps
        if (state.overlays.orderBlocks && state.orderBlocks) {
          ctx.save();
          ctx.globalAlpha = obSpot.alpha;
          const blocks = state.orderBlocks.blocks;
          for (const ob of blocks) {
            if (ob.status === 'INVALIDATED') continue;
            if (ob.high < bounds.minPrice || ob.low > bounds.maxPrice) continue;

            const xStart = Math.max(plot.left, indexToX(ob.candleIndex, vp, plot));
            const xEnd =
              ob.status === 'MITIGATED' && ob.statusChangedAtIndex !== null
                ? Math.min(plot.right, indexToX(ob.statusChangedAtIndex, vp, plot))
                : plot.right;

            if (xEnd <= plot.left || xStart >= plot.right || xEnd - xStart < 2) continue;

            const yTop = priceToY(ob.high, bounds, plot);
            const yBot = priceToY(ob.low, bounds, plot);
            const rectH = Math.max(2, yBot - yTop);
            const isBull = ob.direction === 'BULLISH';

            if (ob.status === 'UNMITIGATED') {
              ctx.fillStyle = isBull ? palette.obBullFill : palette.obBearFill;
              ctx.fillRect(xStart, yTop, xEnd - xStart, rectH);

              ctx.save();
              ctx.strokeStyle = isBull
                ? obSpot.isHighlighted ? palette.inflow : palette.obBullStroke
                : obSpot.isHighlighted ? palette.outflow : palette.obBearStroke;
              ctx.lineWidth = 1 * obSpot.lineWidthScale;
              if (obSpot.glowBlur > 0) {
                ctx.shadowColor = isBull ? palette.inflow : palette.outflow;
                ctx.shadowBlur = obSpot.glowBlur;
              }
              ctx.beginPath();
              ctx.moveTo(xStart, Math.round(yTop) + 0.5);
              ctx.lineTo(xEnd, Math.round(yTop) + 0.5);
              ctx.moveTo(xStart, Math.round(yBot) + 0.5);
              ctx.lineTo(xEnd, Math.round(yBot) + 0.5);
              ctx.stroke();
              ctx.restore();

              // Micro-label OB
              if (xEnd - xStart > 28 && rectH >= 7) {
                ctx.font = '9px "JetBrains Mono", monospace';
                ctx.textAlign = 'left';
                ctx.textBaseline = 'top';
                ctx.fillStyle = isBull ? `rgba(${upRgb}, 0.9)` : `rgba(${downRgb}, 0.9)`;
                ctx.fillText('OB', xStart + 4, yTop + 2);
              }

              // Active Unmitigated FVG outline
              if (ob.fvgHigh > ob.fvgLow) {
                const fvgTop = priceToY(ob.fvgHigh, bounds, plot);
                const fvgBot = priceToY(ob.fvgLow, bounds, plot);
                const fvgH = Math.max(1.5, fvgBot - fvgTop);
                const fvgStart = Math.max(plot.left, indexToX(ob.candleIndex + 1, vp, plot));
                if (xEnd - fvgStart > 4) {
                  ctx.save();
                  ctx.strokeStyle = isBull
                    ? `rgba(${upRgb}, 0.36)`
                    : `rgba(${downRgb}, 0.36)`;
                  ctx.lineWidth = 1;
                  ctx.setLineDash([3, 3]);
                  ctx.strokeRect(
                    Math.round(fvgStart) + 0.5,
                    Math.round(fvgTop) + 0.5,
                    Math.max(1, xEnd - fvgStart - 1),
                    fvgH
                  );
                  ctx.restore();

                  if (xEnd - fvgStart > 36 && fvgH >= 8) {
                    ctx.font = '8.5px "JetBrains Mono", monospace';
                    ctx.textAlign = 'left';
                    ctx.textBaseline = 'top';
                    ctx.fillStyle = isBull
                      ? `rgba(${upRgb}, 0.72)`
                      : `rgba(${downRgb}, 0.72)`;
                    ctx.fillText('FVG', fvgStart + 4, fvgTop + 1.5);
                  }
                }
              }
            } else {
              // PARTIAL / MITIGATED as faint dotted outline
              ctx.save();
              ctx.strokeStyle = isBull
                ? `rgba(${upRgb}, 0.28)`
                : `rgba(${downRgb}, 0.28)`;
              ctx.lineWidth = 1;
              ctx.setLineDash([2, 3]);
              ctx.strokeRect(
                Math.round(xStart) + 0.5,
                Math.round(yTop) + 0.5,
                Math.max(1, xEnd - xStart - 1),
                rectH
              );
              ctx.restore();
            }
          }
          ctx.restore();
        }

        // 5. OHLC Candles (culled strictly to visible slice)
        const pxPerBar = plot.width / Math.max(vp.visibleCount, 1);
        const bodyWidth = Math.max(1, Math.min(12, Math.floor(pxPerBar * 0.66)));
        const halfBody = bodyWidth / 2;

        for (let i = startIdx; i <= endIdx; i++) {
          const c = candleList[i];
          const cx = Math.round(indexToX(i, vp, plot)) + 0.5;
          if (cx < plot.left - 12 || cx > plot.right + 12) continue;

          const yOpen = priceToY(c.open, bounds, plot);
          const yClose = priceToY(c.close, bounds, plot);
          const yHigh = priceToY(c.high, bounds, plot);
          const yLow = priceToY(c.low, bounds, plot);
          const isUp = c.close >= c.open;
          const color = isUp ? palette.candleUp : palette.candleDown;

          // 1px Wick
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(cx, yHigh);
          ctx.lineTo(cx, yLow);
          ctx.stroke();

          // Candle Body
          const top = Math.min(yOpen, yClose);
          const bodyH = Math.max(1, Math.abs(yClose - yOpen));
          ctx.fillStyle = color;
          ctx.fillRect(Math.round(cx - halfBody), Math.round(top), bodyWidth, Math.ceil(bodyH));
        }

        // 5b. Gate 5 Risk Geometry Soft Preview (active when g5Geometry fires, hovered in EXECUTE tab, or Gate 5 spotlighted)
        const latestCandle = candleList[candleList.length - 1];
        if (
          state.g5Preview &&
          (state.g5Preview.isLiveG5 || state.g5PreviewHovered || riskSpot.isHighlighted)
        ) {
          ctx.save();
          ctx.globalAlpha = riskSpot.alpha;
          const previewLines: Array<{
            label: string;
            price: number;
            stroke: string;
            text: string;
          }> = [
            {
              label: state.g5Preview.isLiveG5 ? 'G5 CE50' : 'PREVIEW ENTRY',
              price: state.g5Preview.entry,
              stroke: riskSpot.isHighlighted ? palette.macro : `rgba(${macroRgb}, 0.68)`,
              text: palette.macro,
            },
            {
              label: state.g5Preview.isLiveG5 ? 'G5 STOP' : 'PREVIEW STOP',
              price: state.g5Preview.stopLoss,
              stroke: riskSpot.isHighlighted ? palette.outflow : `rgba(${downRgb}, 0.62)`,
              text: palette.outflow,
            },
            {
              label: state.g5Preview.isLiveG5 ? 'G5 TP1 POC' : 'PREVIEW TP1',
              price: state.g5Preview.tp1Poc,
              stroke: riskSpot.isHighlighted ? palette.inflow : `rgba(${upRgb}, 0.62)`,
              text: palette.inflow,
            },
          ];

          for (const pl of previewLines) {
            if (!Number.isFinite(pl.price) || pl.price <= 0) continue;
            const py = Math.round(priceToY(pl.price, bounds, plot)) + 0.5;
            if (py < plot.top || py > plot.bottom) continue;

            ctx.save();
            ctx.strokeStyle = pl.stroke;
            ctx.lineWidth = 1 * riskSpot.lineWidthScale;
            if (riskSpot.glowBlur > 0) {
              ctx.shadowColor = pl.text;
              ctx.shadowBlur = riskSpot.glowBlur;
            }
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(plot.left, py);
            ctx.lineTo(plot.right, py);
            ctx.stroke();
            ctx.restore();

            ctx.font = '9px "JetBrains Mono", monospace';
            const tag = `${pl.label} ${formatAxisPrice(pl.price)}`;
            const tw = ctx.measureText(tag).width;
            const tagX = plot.right - tw - 12;
            ctx.fillStyle = palette.bgPill;
            ctx.fillRect(tagX - 3, py - 12, tw + 6, 11);
            ctx.fillStyle = pl.text;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            ctx.fillText(tag, tagX, py - 1.5);
          }
          ctx.restore();
        }

        // 5c. Live FIFO Open Position Lines (ENTRY dashed, STOP coral, TP emerald)
        const symbolOpenLots = state.openLots.filter((lot) => lot.symbol === state.symbol);
        ctx.save();
        ctx.globalAlpha = riskSpot.alpha;
        for (const lot of symbolOpenLots) {
          const entryY = Math.round(priceToY(lot.entryPrice, bounds, plot)) + 0.5;
          if (entryY >= plot.top && entryY <= plot.bottom) {
            ctx.save();
            ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.82)' : 'rgba(244, 245, 247, 0.88)';
            ctx.lineWidth = 1.25 * riskSpot.lineWidthScale;
            ctx.setLineDash([5, 4]);
            ctx.beginPath();
            ctx.moveTo(plot.left, entryY);
            ctx.lineTo(plot.right, entryY);
            ctx.stroke();
            ctx.restore();

            const uPnl = computeLotUnrealizedPnl(lot, latestCandle.close);
            const pnlSign = uPnl >= 0 ? '+' : '-';
            const entryTag = `${lot.side} ENTRY ${formatAxisPrice(lot.entryPrice)} · ${pnlSign}$${Math.abs(uPnl).toFixed(0)}`;
            ctx.font = '600 9.5px "JetBrains Mono", monospace';
            const tw = ctx.measureText(entryTag).width;
            const tx = plot.left + 8;
            ctx.fillStyle = palette.bgTooltip;
            ctx.fillRect(tx - 4, entryY - 14, tw + 8, 13);
            ctx.strokeStyle = palette.borderHairline;
            ctx.lineWidth = 1;
            ctx.strokeRect(tx - 3.5, entryY - 13.5, tw + 7, 12);
            ctx.fillStyle = uPnl >= 0 ? palette.inflow : palette.outflow;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            ctx.fillText(entryTag, tx, entryY - 2);
          }

          if (lot.stopLoss !== null && lot.stopLoss > 0) {
            const slY = Math.round(priceToY(lot.stopLoss, bounds, plot)) + 0.5;
            if (slY >= plot.top && slY <= plot.bottom) {
              ctx.save();
              ctx.strokeStyle = palette.outflow;
              ctx.lineWidth = 1.25;
              ctx.setLineDash([3, 3]);
              ctx.beginPath();
              ctx.moveTo(plot.left, slY);
              ctx.lineTo(plot.right, slY);
              ctx.stroke();
              ctx.restore();

              const slTag = `STOP ${formatAxisPrice(lot.stopLoss)}`;
              ctx.font = '600 9px "JetBrains Mono", monospace';
              const tw = ctx.measureText(slTag).width;
              ctx.fillStyle = palette.bgPill;
              ctx.fillRect(plot.left + 4, slY - 12, tw + 8, 11);
              ctx.fillStyle = palette.outflow;
              ctx.textAlign = 'left';
              ctx.textBaseline = 'bottom';
              ctx.fillText(slTag, plot.left + 8, slY - 1.5);
            }
          }

          if (lot.takeProfit !== null && lot.takeProfit > 0) {
            const tpY = Math.round(priceToY(lot.takeProfit, bounds, plot)) + 0.5;
            if (tpY >= plot.top && tpY <= plot.bottom) {
              ctx.save();
              ctx.strokeStyle = palette.inflow;
              ctx.lineWidth = 1.25;
              ctx.setLineDash([3, 3]);
              ctx.beginPath();
              ctx.moveTo(plot.left, tpY);
              ctx.lineTo(plot.right, tpY);
              ctx.stroke();
              ctx.restore();

              const tpTag = `TP ${formatAxisPrice(lot.takeProfit)}`;
              ctx.font = '600 9px "JetBrains Mono", monospace';
              const tw = ctx.measureText(tpTag).width;
              ctx.fillStyle = palette.bgPill;
              ctx.fillRect(plot.left + 4, tpY - 12, tw + 8, 11);
              ctx.fillStyle = palette.inflow;
              ctx.textAlign = 'left';
              ctx.textBaseline = 'bottom';
              ctx.fillText(tpTag, plot.left + 8, tpY - 1.5);
            }
          }

          // Live ratcheting Trailing Stop line (TRAIL SL dashed coral)
          if (
            (lot.trailingMode === 'PCT' || lot.trailingMode === 'VOL_2N') &&
            typeof lot.trailingStopPrice === 'number' &&
            Number.isFinite(lot.trailingStopPrice) &&
            lot.trailingStopPrice > 0
          ) {
            const trY = Math.round(priceToY(lot.trailingStopPrice, bounds, plot)) + 0.5;
            if (trY >= plot.top && trY <= plot.bottom) {
              ctx.save();
              ctx.strokeStyle = palette.outflow;
              ctx.lineWidth = 1.5;
              ctx.setLineDash([6, 3]);
              ctx.beginPath();
              ctx.moveTo(plot.left, trY);
              ctx.lineTo(plot.right, trY);
              ctx.stroke();
              ctx.restore();

              const trLabel = `TRAIL SL ${formatAxisPrice(lot.trailingStopPrice)}`;
              ctx.font = '600 9px "JetBrains Mono", monospace';
              const tw = ctx.measureText(trLabel).width;
              const pillX = Math.max(plot.left + 8, plot.right - tw - 16);
              ctx.fillStyle = palette.bgTooltip;
              ctx.fillRect(pillX - 4, trY - 13, tw + 8, 12);
              ctx.strokeStyle = palette.outflow;
              ctx.lineWidth = 1;
              ctx.strokeRect(pillX - 3.5, trY - 12.5, tw + 7, 11);
              ctx.fillStyle = palette.outflow;
              ctx.textAlign = 'left';
              ctx.textBaseline = 'bottom';
              ctx.fillText(trLabel, pillX, trY - 2);
            }
          }
        }

        // 5c-ii. Campaign Dynamic Net Break-Even Line (dotted gold #D4A853 for multi-lot or partially-trimmed campaigns)
        const symbolMultiCampaigns = (state.openCampaigns ?? []).filter(
          (c) => c.symbol === state.symbol && c.isMultiLeg
        );
        for (const camp of symbolMultiCampaigns) {
          const linePrice = camp.isHouseMoney ? camp.avgEntry : camp.netBreakEvenPrice;
          if (!Number.isFinite(linePrice) || linePrice <= 0) continue;
          const beY = Math.round(priceToY(linePrice, bounds, plot)) + 0.5;
          if (beY < plot.top || beY > plot.bottom) continue;

          ctx.save();
          ctx.strokeStyle = palette.macro;
          ctx.lineWidth = 1.25 * riskSpot.lineWidthScale;
          if (riskSpot.glowBlur > 0) {
            ctx.shadowColor = palette.macro;
            ctx.shadowBlur = riskSpot.glowBlur;
          }
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(plot.left, beY);
          ctx.lineTo(plot.right, beY);
          ctx.stroke();
          ctx.restore();

          const beTag = camp.isHouseMoney
            ? `NET BE · HOUSE MONEY (AVG ${formatAxisPrice(camp.avgEntry)})`
            : `AVG / NET BE ${formatAxisPrice(camp.netBreakEvenPrice)}`;
          ctx.font = '600 9px "JetBrains Mono", monospace';
          const tw = ctx.measureText(beTag).width;
          const tagX = Math.max(plot.left + 8, plot.right - tw - 16);
          ctx.fillStyle = palette.bgTooltip;
          ctx.fillRect(tagX - 4, beY - 13, tw + 8, 12);
          ctx.strokeStyle = `rgba(${macroRgb}, 0.65)`;
          ctx.lineWidth = 1;
          ctx.strokeRect(tagX - 3.5, beY - 12.5, tw + 7, 11);
          ctx.fillStyle = palette.macro;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(beTag, tagX, beY - 2);
        }
        ctx.restore();

        // 5c-iii. Optional Keyless 1D / 1W Crypto Expected Move Envelope (toggled via [ EM 1D/1W ] or spotlighted on Gate 5)
        if (
          (state.overlays.expectedMove || riskSpot.isHighlighted) &&
          state.expectedMove &&
          state.expectedMove.symbol === state.symbol
        ) {
          ctx.save();
          ctx.globalAlpha = riskSpot.alpha;
          const em = state.expectedMove;
          const y1dUp = priceToY(em.upper1d, bounds, plot);
          const y1dDn = priceToY(em.lower1d, bounds, plot);
          const y1wUp = priceToY(em.upper1w, bounds, plot);
          const y1wDn = priceToY(em.lower1w, bounds, plot);

          // Subtle right-edge translucent 1D EM bracket
          const bracketTop = Math.max(plot.top, Math.min(plot.bottom, y1dUp));
          const bracketBot = Math.max(plot.top, Math.min(plot.bottom, y1dDn));
          if (bracketBot - bracketTop > 2) {
            const bracketW = Math.min(40, plot.width * 0.08);
            ctx.fillStyle = `rgba(${macroRgb}, ${isLight ? '0.09' : '0.07'})`;
            ctx.fillRect(plot.right - bracketW, bracketTop, bracketW, bracketBot - bracketTop);
            ctx.fillStyle = `rgba(${macroRgb}, 0.35)`;
            ctx.fillRect(plot.right - 2, bracketTop, 2, bracketBot - bracketTop);
          }

          const emLines: Array<{
            y: number;
            label: string;
            stroke: string;
            textColor: string;
            dash: number[];
          }> = [
            {
              y: y1dUp,
              label: `+1D EM (+${em.em1dPct.toFixed(1)}%)`,
              stroke: `rgba(${macroRgb}, 0.56)`,
              textColor: palette.macro,
              dash: [4, 4],
            },
            {
              y: y1dDn,
              label: `-1D EM (-${em.em1dPct.toFixed(1)}%)`,
              stroke: `rgba(${macroRgb}, 0.56)`,
              textColor: palette.macro,
              dash: [4, 4],
            },
            {
              y: y1wUp,
              label: `+1W EM (+${em.em1wPct.toFixed(1)}%)`,
              stroke: `rgba(${macroRgb}, 0.30)`,
              textColor: palette.textMuted,
              dash: [2, 5],
            },
            {
              y: y1wDn,
              label: `-1W EM (-${em.em1wPct.toFixed(1)}%)`,
              stroke: `rgba(${macroRgb}, 0.30)`,
              textColor: palette.textMuted,
              dash: [2, 5],
            },
          ];

          let drawnEmLines = 0;
          for (const line of emLines) {
            if (!Number.isFinite(line.y) || line.y < plot.top + 4 || line.y > plot.bottom - 4) {
              continue;
            }
            drawnEmLines += 1;
            const ly = Math.round(line.y) + 0.5;
            ctx.save();
            ctx.strokeStyle = line.stroke;
            ctx.lineWidth = 1 * riskSpot.lineWidthScale;
            if (riskSpot.glowBlur > 0) {
              ctx.shadowColor = palette.macro;
              ctx.shadowBlur = riskSpot.glowBlur;
            }
            ctx.setLineDash(line.dash);
            ctx.beginPath();
            ctx.moveTo(plot.left, ly);
            ctx.lineTo(plot.right, ly);
            ctx.stroke();
            ctx.restore();

            ctx.font = '9px "JetBrains Mono", monospace';
            const tw = ctx.measureText(line.label).width;
            const lx = Math.max(plot.left + 8, plot.right - tw - 12);
            ctx.fillStyle = palette.bgPill;
            ctx.fillRect(lx - 3, ly - 11, tw + 6, 10.5);
            ctx.fillStyle = line.textColor;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            ctx.fillText(line.label, lx, ly - 1.5);
          }

          // Compact corner summary pill when zoomed tightly inside the 1D EM envelope
          if (drawnEmLines < 2) {
            const emSummary = `EM · 1D ±${em.em1dPct.toFixed(1)}% (${formatAxisPrice(em.lower1d)}–${formatAxisPrice(em.upper1d)}) · 1W ±${em.em1wPct.toFixed(1)}%`;
            ctx.font = '9px "JetBrains Mono", monospace';
            const tw = ctx.measureText(emSummary).width;
            const px = plot.left + 8;
            const py = plot.bottom - 22;
            ctx.fillStyle = palette.bgTooltip;
            ctx.fillRect(px, py, tw + 10, 16);
            ctx.strokeStyle = `rgba(${macroRgb}, 0.45)`;
            ctx.lineWidth = 1;
            ctx.strokeRect(px + 0.5, py + 0.5, tw + 9, 15);
            ctx.fillStyle = palette.macro;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(emSummary, px + 5, py + 8);
          }
          ctx.restore();
        }

        // 5d. Distinct Zero-Hallucination AI Annotation Layer (Trendlines, S/R, Pinned VP, Pinned OB/FVG)
        if (state.aiAnnotations && state.aiAnnotations.length > 0) {
          for (const ann of state.aiAnnotations) {
            const annSpot =
              ann.kind === 'TRENDLINE'
                ? aiTlSpot
                : ann.kind === 'SR'
                  ? aiSrSpot
                  : ann.kind === 'VP'
                    ? vpSpot
                    : obSpot;
            ctx.save();
            ctx.globalAlpha = annSpot.alpha;
            if (ann.kind === 'SR') {
              for (const lvl of ann.levels) {
                if (lvl.bandTop < bounds.minPrice || lvl.bandBottom > bounds.maxPrice) continue;
                const yTop = priceToY(lvl.bandTop, bounds, plot);
                const yBot = priceToY(lvl.bandBottom, bounds, plot);
                const yMid = Math.round(priceToY(lvl.price, bounds, plot)) + 0.5;
                const bandH = Math.max(3, yBot - yTop);
                const isSupport = lvl.role === 'SUPPORT';

                ctx.fillStyle = isSupport
                  ? `rgba(${upRgb}, ${annSpot.isHighlighted ? 0.16 : 0.10})`
                  : `rgba(${downRgb}, ${annSpot.isHighlighted ? 0.16 : 0.10})`;
                ctx.fillRect(plot.left, yTop, plot.width, bandH);

                ctx.save();
                ctx.strokeStyle = isSupport
                  ? annSpot.isHighlighted ? palette.inflow : `rgba(${upRgb}, 0.56)`
                  : annSpot.isHighlighted ? palette.outflow : `rgba(${downRgb}, 0.56)`;
                ctx.lineWidth = 1 * annSpot.lineWidthScale;
                if (annSpot.glowBlur > 0) {
                  ctx.shadowColor = isSupport ? palette.inflow : palette.outflow;
                  ctx.shadowBlur = annSpot.glowBlur;
                }
                ctx.beginPath();
                ctx.moveTo(plot.left, yMid);
                ctx.lineTo(plot.right, yMid);
                ctx.stroke();
                ctx.restore();

                const tag = `AI S/R · ${lvl.touches}x${lvl.hvnConfluent ? ' · HVN' : ''} · ${formatAxisPrice(lvl.price)}`;
                ctx.font = '9.5px "JetBrains Mono", monospace';
                const tw = ctx.measureText(tag).width;
                const pillX = Math.max(plot.left + 6, plot.right - tw - 14);
                const pillY = Math.max(plot.top + 4, Math.min(plot.bottom - 16, yMid - 13));
                ctx.fillStyle = palette.bgPill;
                ctx.fillRect(pillX, pillY, tw + 8, 13);
                ctx.strokeStyle = isSupport
                  ? `rgba(${upRgb}, 0.50)`
                  : `rgba(${downRgb}, 0.50)`;
                ctx.lineWidth = 1;
                ctx.strokeRect(pillX + 0.5, pillY + 0.5, tw + 7, 12);
                ctx.fillStyle = isSupport ? palette.inflow : palette.outflow;
                ctx.textAlign = 'left';
                ctx.textBaseline = 'middle';
                ctx.fillText(tag, pillX + 4, pillY + 6.5);
              }
            } else if (ann.kind === 'VP') {
              const calloutX = plot.left + Math.max(84, Math.min(180, plot.width * 0.17));
              for (const lvl of ann.levels) {
                if (lvl.price < bounds.minPrice || lvl.price > bounds.maxPrice) continue;
                const ly = Math.round(priceToY(lvl.price, bounds, plot)) + 0.5;
                const strokeColor =
                  lvl.node === 'POC'
                    ? palette.macro
                    : lvl.node === 'HVN'
                      ? palette.inflow
                      : lvl.node === 'LVN'
                        ? palette.outflow
                        : palette.textPrimary;

                ctx.save();
                ctx.strokeStyle = strokeColor;
                ctx.lineWidth = 1.25;
                ctx.setLineDash([6, 3]);
                ctx.beginPath();
                ctx.moveTo(plot.left, ly);
                ctx.lineTo(plot.right, ly);
                ctx.stroke();
                ctx.restore();

                const sign = lvl.distancePct >= 0 ? '+' : '';
                const tag = `AI ${lvl.node} · ${formatAxisPrice(lvl.price)} (${sign}${lvl.distancePct.toFixed(2)}%)`;
                ctx.font = '600 9.5px "JetBrains Mono", monospace';
                const tw = ctx.measureText(tag).width;
                const pillY = Math.max(plot.top + 4, Math.min(plot.bottom - 16, ly - 14));
                ctx.fillStyle = palette.bgTooltip;
                ctx.fillRect(calloutX, pillY, tw + 10, 14);
                ctx.strokeStyle = strokeColor;
                ctx.lineWidth = 1;
                ctx.strokeRect(calloutX + 0.5, pillY + 0.5, tw + 9, 13);
                ctx.fillStyle = strokeColor;
                ctx.textAlign = 'left';
                ctx.textBaseline = 'middle';
                ctx.fillText(tag, calloutX + 5, pillY + 7);
              }
            } else if (ann.kind === 'OB') {
              const zoneLeft = plot.left + Math.round(plot.width * 0.22);
              const zoneW = Math.max(40, plot.right - zoneLeft);
              for (const z of ann.zones) {
                if (z.top < bounds.minPrice || z.bottom > bounds.maxPrice) continue;
                const yTop = priceToY(z.top, bounds, plot);
                const yBot = priceToY(z.bottom, bounds, plot);
                const rectH = Math.max(4, yBot - yTop);
                const isBull = z.side === 'BULL';
                const accent = isBull ? palette.inflow : palette.outflow;

                ctx.fillStyle = isBull ? palette.obBullFill : palette.obBearFill;
                ctx.fillRect(zoneLeft, yTop, zoneW, rectH);

                ctx.save();
                ctx.strokeStyle = accent;
                ctx.lineWidth = 1.5;
                ctx.strokeRect(zoneLeft + 0.5, Math.round(yTop) + 0.5, zoneW - 1, rectH);
                ctx.restore();

                if (z.isFvg && typeof z.ce50 === 'number') {
                  const ceY = Math.round(priceToY(z.ce50, bounds, plot)) + 0.5;
                  if (ceY >= plot.top && ceY <= plot.bottom) {
                    ctx.save();
                    ctx.strokeStyle = palette.macro;
                    ctx.lineWidth = 1.25;
                    ctx.setLineDash([4, 3]);
                    ctx.beginPath();
                    ctx.moveTo(zoneLeft, ceY);
                    ctx.lineTo(plot.right, ceY);
                    ctx.stroke();
                    ctx.restore();
                  }
                }

                const sign = z.distancePct >= 0 ? '+' : '';
                const tag = z.isFvg
                  ? `AI FVG CE50 · ${formatAxisPrice(z.ce50 ?? (z.top + z.bottom) / 2)} (${sign}${z.distancePct.toFixed(2)}%)`
                  : `AI ${z.side} OB · ${formatAxisPrice(z.bottom)}–${formatAxisPrice(z.top)} (${sign}${z.distancePct.toFixed(2)}%)`;
                ctx.font = '600 9.5px "JetBrains Mono", monospace';
                const tw = ctx.measureText(tag).width;
                const pillX = Math.max(zoneLeft + 4, plot.right - tw - 12);
                const pillY = Math.max(plot.top + 4, Math.min(plot.bottom - 16, yTop + 3));
                ctx.fillStyle = palette.bgPill;
                ctx.fillRect(pillX, pillY, tw + 8, 13);
                ctx.strokeStyle = accent;
                ctx.lineWidth = 1;
                ctx.strokeRect(pillX + 0.5, pillY + 0.5, tw + 7, 12);
                ctx.fillStyle = accent;
                ctx.textAlign = 'left';
                ctx.textBaseline = 'middle';
                ctx.fillText(tag, pillX + 4, pillY + 6.5);
              }
            } else if (ann.kind === 'TRENDLINE') {
              const x1 = indexToX(ann.startIndex, vp, plot);
              const y1 = priceToY(ann.startPrice, bounds, plot);
              const x2 = indexToX(ann.endIndex, vp, plot);
              const y2 = priceToY(ann.endPrice, bounds, plot);
              const xAnchor = indexToX(ann.anchorIndex, vp, plot);
              const yAnchor = priceToY(ann.anchorPrice, bounds, plot);
              const lineColor = ann.direction === 'DESCENDING' ? palette.outflow : palette.inflow;

              ctx.save();
              ctx.strokeStyle = lineColor;
              ctx.lineWidth = 1.5 * annSpot.lineWidthScale;
              if (annSpot.glowBlur > 0) {
                ctx.shadowColor = lineColor;
                ctx.shadowBlur = annSpot.glowBlur;
              }
              ctx.beginPath();
              ctx.moveTo(x1, y1);
              ctx.lineTo(x2, y2);
              ctx.stroke();

              // Crisp 3px wick pivot anchor dots
              for (const [ax, ay] of [
                [x1, y1],
                [xAnchor, yAnchor],
              ] as const) {
                if (ax < plot.left - 4 || ax > plot.right + 4) continue;
                ctx.fillStyle = palette.bgApp;
                ctx.beginPath();
                ctx.arc(ax, ay, 4.5, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = lineColor;
                ctx.beginPath();
                ctx.arc(ax, ay, 3, 0, Math.PI * 2);
                ctx.fill();
              }
              ctx.restore();

              const tag = `AI TL · ${ann.touchCount}x · ${formatAxisPrice(ann.currentIntercept)}`;
              ctx.font = '600 9.5px "JetBrains Mono", monospace';
              const tw = ctx.measureText(tag).width;
              const pillX = Math.max(plot.left + 6, Math.min(plot.right - tw - 12, x2 - tw - 12));
              const pillY = Math.max(plot.top + 6, Math.min(plot.bottom - 18, y2 - 16));
              ctx.fillStyle = palette.bgPill;
              ctx.fillRect(pillX, pillY, tw + 10, 14);
              ctx.strokeStyle = lineColor;
              ctx.lineWidth = 1;
              ctx.strokeRect(pillX + 0.5, pillY + 0.5, tw + 9, 13);
              ctx.fillStyle = lineColor;
              ctx.textAlign = 'left';
              ctx.textBaseline = 'middle';
              ctx.fillText(tag, pillX + 5, pillY + 7);
            }
            ctx.restore();
          }
        }

        // 5e. Pinned Constant-Value Rebalance Levels (Trim coral dashed / Add emerald dashed + off-screen edge pill)
        if (state.pinnedRebalance && state.pinnedRebalance.symbol === state.symbol) {
          const bands = [
            {
              price: state.pinnedRebalance.trimPrice,
              color: palette.outflow,
              label: `TRIM +${state.pinnedRebalance.stepPct}% · ${formatAxisPrice(state.pinnedRebalance.trimPrice)}`,
              shortOffscreen: `↑ TRIM +${state.pinnedRebalance.stepPct}% ${formatAxisPrice(state.pinnedRebalance.trimPrice)}`,
            },
            {
              price: state.pinnedRebalance.addPrice,
              color: palette.inflow,
              label: `ADD -${state.pinnedRebalance.stepPct}% · ${formatAxisPrice(state.pinnedRebalance.addPrice)}`,
              shortOffscreen: `↓ ADD -${state.pinnedRebalance.stepPct}% ${formatAxisPrice(state.pinnedRebalance.addPrice)}`,
            },
          ];
          const offscreenBadges: Array<{ text: string; color: string }> = [];

          for (const band of bands) {
            if (!Number.isFinite(band.price) || band.price <= 0) continue;
            const by = Math.round(priceToY(band.price, bounds, plot)) + 0.5;
            if (by < plot.top || by > plot.bottom) {
              offscreenBadges.push({ text: band.shortOffscreen, color: band.color });
              continue;
            }

            ctx.save();
            ctx.strokeStyle = band.color;
            ctx.lineWidth = 1.25;
            ctx.setLineDash([5, 4]);
            ctx.beginPath();
            ctx.moveTo(plot.left, by);
            ctx.lineTo(plot.right, by);
            ctx.stroke();
            ctx.restore();

            ctx.font = '600 9px "JetBrains Mono", monospace';
            const tw = ctx.measureText(band.label).width;
            const bx = plot.left + 8;
            ctx.fillStyle = palette.bgTooltip;
            ctx.fillRect(bx - 3, by - 13, tw + 8, 12);
            ctx.strokeStyle = band.color;
            ctx.lineWidth = 1;
            ctx.strokeRect(bx - 2.5, by - 12.5, tw + 7, 11);
            ctx.fillStyle = band.color;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            ctx.fillText(band.label, bx + 1, by - 2);
          }

          if (offscreenBadges.length > 0) {
            let cursorX = plot.left + 8;
            const badgeY = plot.top + 6;
            ctx.font = '600 9px "JetBrains Mono", monospace';
            for (const ob of offscreenBadges) {
              const tw = ctx.measureText(ob.text).width;
              const pillW = tw + 10;
              ctx.fillStyle = palette.bgTooltip;
              ctx.fillRect(cursorX, badgeY, pillW, 16);
              ctx.strokeStyle = ob.color;
              ctx.lineWidth = 1;
              ctx.strokeRect(cursorX + 0.5, badgeY + 0.5, pillW - 1, 15);
              ctx.fillStyle = ob.color;
              ctx.textAlign = 'left';
              ctx.textBaseline = 'middle';
              ctx.fillText(ob.text, cursorX + 5, badgeY + 8);
              cursorX += pillW + 6;
            }
          }
        }

        // 5f. Optional Backtest Trade Micro-Markers (▲ emerald entry, ▼ coral entry, × exit + hover connector)
        if (state.backtestTrades && state.backtestTrades.length > 0) {
          const chHover = crosshairRef.current;
          const hoveredBarIdx =
            chHover.active &&
            chHover.x >= plot.left &&
            chHover.x <= plot.right
              ? Math.round(xToIndex(chHover.x, vp, plot))
              : -999;

          for (const tr of state.backtestTrades) {
            if (tr.exitIndex < startIdx - 5 || tr.entryIndex > endIdx + 5) continue;
            const ex = indexToX(tr.entryIndex, vp, plot);
            const ey = priceToY(tr.rawEntryPrice, bounds, plot);
            const xx = indexToX(tr.exitIndex, vp, plot);
            const xy = priceToY(tr.rawExitPrice, bounds, plot);
            const entryColor = tr.side === 'LONG' ? palette.inflow : palette.outflow;
            const winColor = tr.netR >= 0 ? palette.inflow : palette.outflow;

            const isHovered =
              hoveredBarIdx >= 0 &&
              (Math.abs(hoveredBarIdx - tr.entryIndex) <= 2 ||
                Math.abs(hoveredBarIdx - tr.exitIndex) <= 2);

            if (isHovered) {
              ctx.save();
              ctx.strokeStyle = winColor;
              ctx.lineWidth = 1.1;
              ctx.setLineDash([3, 2]);
              ctx.beginPath();
              ctx.moveTo(ex, ey);
              ctx.lineTo(xx, xy);
              ctx.stroke();
              ctx.restore();

              const midX = Math.max(plot.left + 8, Math.min(plot.right - 92, (ex + xx) / 2));
              const midY = Math.max(plot.top + 16, Math.min(plot.bottom - 14, (ey + xy) / 2 - 6));
              const rTag = `${tr.side} ${tr.netR >= 0 ? '+' : ''}${tr.netR.toFixed(2)}R`;
              ctx.font = '600 9px "JetBrains Mono", monospace';
              const tw = ctx.measureText(rTag).width;
              ctx.fillStyle = palette.bgTooltip;
              ctx.fillRect(midX - 4, midY - 11, tw + 8, 12);
              ctx.strokeStyle = winColor;
              ctx.lineWidth = 1;
              ctx.strokeRect(midX - 3.5, midY - 10.5, tw + 7, 11);
              ctx.fillStyle = winColor;
              ctx.textAlign = 'left';
              ctx.textBaseline = 'bottom';
              ctx.fillText(rTag, midX, midY);
            }

            // Entry triangle micro-marker (▲ emerald LONG / ▼ coral SHORT)
            if (ex >= plot.left - 6 && ex <= plot.right + 6 && ey >= plot.top && ey <= plot.bottom) {
              ctx.save();
              ctx.fillStyle = entryColor;
              ctx.beginPath();
              if (tr.side === 'LONG') {
                const ty = Math.min(plot.bottom - 4, ey + 7);
                ctx.moveTo(ex, ty - 6);
                ctx.lineTo(ex - 4.5, ty + 2);
                ctx.lineTo(ex + 4.5, ty + 2);
              } else {
                const ty = Math.max(plot.top + 4, ey - 7);
                ctx.moveTo(ex, ty + 6);
                ctx.lineTo(ex - 4.5, ty - 2);
                ctx.lineTo(ex + 4.5, ty - 2);
              }
              ctx.closePath();
              ctx.fill();
              ctx.restore();
            }

            // Exit micro-marker (×)
            if (xx >= plot.left - 6 && xx <= plot.right + 6 && xy >= plot.top && xy <= plot.bottom) {
              ctx.save();
              ctx.strokeStyle = winColor;
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.moveTo(xx - 3.5, xy - 3.5);
              ctx.lineTo(xx + 3.5, xy + 3.5);
              ctx.moveTo(xx + 3.5, xy - 3.5);
              ctx.lineTo(xx - 3.5, xy + 3.5);
              ctx.stroke();
              ctx.restore();
            }
          }
        }

        // 6. Live Price Dashed Hairline
        const livePriceY = Math.round(priceToY(latestCandle.close, bounds, plot)) + 0.5;
        const liveIsUp = latestCandle.close >= latestCandle.open;
        if (livePriceY >= plot.top && livePriceY <= plot.bottom) {
          ctx.save();
          ctx.strokeStyle = liveIsUp ? `rgba(${upRgb}, 0.62)` : `rgba(${downRgb}, 0.62)`;
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.moveTo(plot.left, livePriceY);
          ctx.lineTo(plot.right, livePriceY);
          ctx.stroke();
          ctx.restore();
        }

        // 7. Crosshair lines inside plot
        const ch = crosshairRef.current;
        if (
          ch.active &&
          ch.x >= plot.left &&
          ch.x <= plot.right &&
          ch.y >= plot.top &&
          ch.y <= plot.bottom
        ) {
          const snappedIdx = Math.max(
            0,
            Math.min(candleList.length - 1, Math.round(xToIndex(ch.x, vp, plot)))
          );
          const snapX = Math.round(indexToX(snappedIdx, vp, plot)) + 0.5;
          const snapY = Math.round(ch.y) + 0.5;

          ctx.save();
          ctx.strokeStyle = palette.crosshair;
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(snapX, plot.top);
          ctx.lineTo(snapX, plot.bottom);
          ctx.moveTo(plot.left, snapY);
          ctx.lineTo(plot.right, snapY);
          ctx.stroke();
          ctx.restore();
        }

        // 7b. Off-screen Volume Profile POC / VAH / VAL corner pill (when any lie outside visible Y-axis)
        let topRightBadgeOffsetY = 6;
        if (state.overlays.volumeProfile && activeVolumeProfile) {
          const offscreenParts: string[] = [];
          const vpItems: Array<{ label: string; price: number }> = [
            { label: 'VAH', price: activeVolumeProfile.vah },
            { label: 'POC', price: activeVolumeProfile.poc },
            { label: 'VAL', price: activeVolumeProfile.val },
          ];
          for (const item of vpItems) {
            if (item.price > bounds.maxPrice) {
              offscreenParts.push(`↑ ${item.label} ${formatAxisPrice(item.price)}`);
            } else if (item.price < bounds.minPrice) {
              offscreenParts.push(`↓ ${item.label} ${formatAxisPrice(item.price)}`);
            }
          }
          if (offscreenParts.length > 0) {
            const badgeText = `${state.volumeProfileScope} VP · ${offscreenParts.join(' · ')}`;
            ctx.font = '9.5px "JetBrains Mono", monospace';
            const textW = ctx.measureText(badgeText).width;
            const pillW = textW + 14;
            const pillH = 18;
            const pillX = Math.max(plot.left + 8, plot.right - pillW - 8);
            const pillY = plot.top + topRightBadgeOffsetY;

            ctx.fillStyle = palette.bgTooltip;
            ctx.fillRect(pillX, pillY, pillW, pillH);
            ctx.strokeStyle = palette.borderHairline;
            ctx.lineWidth = 1;
            ctx.strokeRect(pillX + 0.5, pillY + 0.5, pillW - 1, pillH - 1);

            ctx.fillStyle = palette.vpBadgeText;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(badgeText, pillX + 7, pillY + pillH / 2);
            topRightBadgeOffsetY += pillH + 5;
          }
        }

        // 7c. Off-screen Deribit Options GEX corner pill (when direct GEX levels lie outside visible Y-axis)
        if (
          state.overlays.gexOptions &&
          state.optionsGex &&
          state.optionsGex.available &&
          state.optionsGex.scope === 'DIRECT'
        ) {
          const gex = state.optionsGex;
          const offscreenGex: string[] = [];
          const gexItems: Array<{ label: string; price: number | null }> = [
            { label: 'CALL', price: gex.callWall },
            { label: 'FLIP', price: gex.gammaFlip },
            { label: 'PAIN', price: gex.maxPain },
            { label: 'PUT', price: gex.putWall },
          ];
          for (const item of gexItems) {
            if (item.price === null || !Number.isFinite(item.price)) continue;
            if (item.price > bounds.maxPrice) {
              offscreenGex.push(`↑ ${item.label} ${formatAxisPrice(item.price)}`);
            } else if (item.price < bounds.minPrice) {
              offscreenGex.push(`↓ ${item.label} ${formatAxisPrice(item.price)}`);
            }
          }
          if (offscreenGex.length > 0) {
            const regimeShort = gex.gammaRegime === 'POSITIVE_PIN' ? '+GEX' : '-GEX';
            const badgeText = `${regimeShort} · ${offscreenGex.join(' · ')}`;
            ctx.font = '9.5px "JetBrains Mono", monospace';
            const textW = ctx.measureText(badgeText).width;
            const pillW = textW + 14;
            const pillH = 18;
            const pillX = Math.max(plot.left + 8, plot.right - pillW - 8);
            const pillY = plot.top + topRightBadgeOffsetY;

            ctx.fillStyle = palette.bgTooltip;
            ctx.fillRect(pillX, pillY, pillW, pillH);
            ctx.strokeStyle = `rgba(${macroRgb}, 0.45)`;
            ctx.lineWidth = 1;
            ctx.strokeRect(pillX + 0.5, pillY + 0.5, pillW - 1, pillH - 1);

            ctx.fillStyle = palette.macro;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(badgeText, pillX + 7, pillY + pillH / 2);
          }
        }

        ctx.restore(); // End plot clip

        // 8. Localized Right-Edge Wall Absorption Strip (@depth20@100ms, Top 10 Asks up / Top 10 Bids down in 6px bands)
        ctx.save();
        ctx.globalAlpha = cvdSpot.alpha;
        ctx.fillStyle = palette.bgWallStrip;
        ctx.fillRect(wallStripX, plot.top, WALL_STRIP_WIDTH, plot.height);

        if (state.orderBook) {
          const book = state.orderBook;
          const top10Asks = book.asks.slice(0, 10);
          const top10Bids = book.bids.slice(0, 10);
          const maxNotional = Math.max(
            ...top10Asks.map((a) => a.notionalUsd),
            ...top10Bids.map((b) => b.notionalUsd),
            1
          );
          const spotlightBoost = cvdSpot.isHighlighted ? 0.25 : 0;
          const bidAlphaBase = 0.28 + pulseRef.current.bidPulse * 0.55 + spotlightBoost;
          const askAlphaBase = 0.28 + pulseRef.current.askPulse * 0.55 + spotlightBoost;

          // Anchor directly at the live price pixel (clamped cleanly inside plot bounds)
          const rawLiveY = priceToY(latestCandle.close, bounds, plot);
          const anchorY = Math.max(
            plot.top + 6,
            Math.min(plot.bottom - 6, rawLiveY)
          );
          const BAND_PITCH = 6;
          const BAND_HEIGHT = 4.5;

          // Top 10 Ask walls stacked cleanly UPWARD in 6px bands (coral)
          top10Asks.forEach((lvl, idx) => {
            const bandTop = anchorY - 2 - (idx + 1) * BAND_PITCH;
            if (bandTop + BAND_HEIGHT < plot.top || bandTop > plot.bottom) return;
            const clippedTop = Math.max(plot.top, bandTop);
            const clippedH = Math.max(1, Math.min(plot.bottom, bandTop + BAND_HEIGHT) - clippedTop);
            const strength = Math.min(1, lvl.notionalUsd / maxNotional);
            const w = Math.max(2, strength * WALL_STRIP_WIDTH);
            const alpha = Math.min(0.98, askAlphaBase + strength * 0.45);
            ctx.fillStyle = `rgba(${downRgb}, ${alpha.toFixed(2)})`;
            ctx.fillRect(wallStripX + (WALL_STRIP_WIDTH - w), clippedTop, w, clippedH);
          });

          // Top 10 Bid walls stacked cleanly DOWNWARD in 6px bands (emerald)
          top10Bids.forEach((lvl, idx) => {
            const bandTop = anchorY + 2 + idx * BAND_PITCH;
            if (bandTop > plot.bottom || bandTop + BAND_HEIGHT < plot.top) return;
            const clippedTop = Math.max(plot.top, bandTop);
            const clippedH = Math.max(1, Math.min(plot.bottom, bandTop + BAND_HEIGHT) - clippedTop);
            const strength = Math.min(1, lvl.notionalUsd / maxNotional);
            const w = Math.max(2, strength * WALL_STRIP_WIDTH);
            const alpha = Math.min(0.98, bidAlphaBase + strength * 0.45);
            ctx.fillStyle = `rgba(${upRgb}, ${alpha.toFixed(2)})`;
            ctx.fillRect(wallStripX + (WALL_STRIP_WIDTH - w), clippedTop, w, clippedH);
          });

          // Live midpoint divider tick inside localized wall strip
          ctx.fillStyle = palette.macro;
          ctx.fillRect(wallStripX, Math.round(anchorY), WALL_STRIP_WIDTH, 1);
        }

        // Gate 4 CVD_MSS spotlight: softly pulse the Wall Absorption strip border
        if (cvdSpot.isHighlighted && anim.blend > 0.01) {
          const pulseWave = 0.55 + 0.45 * Math.sin(now * 0.009);
          ctx.save();
          ctx.strokeStyle = `rgba(${macroRgb}, ${(0.85 * pulseWave * anim.blend).toFixed(3)})`;
          ctx.lineWidth = 1.5;
          ctx.shadowColor = palette.macro;
          ctx.shadowBlur = 8 * anim.blend;
          ctx.strokeRect(wallStripX + 0.5, plot.top + 0.5, WALL_STRIP_WIDTH - 1, plot.height - 1);
          ctx.restore();
        }
        ctx.restore();

        // 9. Right Price Axis Tags for POC / VAH / VAL + Live Price Badge + Crosshair Price Badge
        if (state.overlays.volumeProfile && activeVolumeProfile) {
          const vpTags: Array<{ label: string; price: number; bg: string; fg: string }> = [
            { label: 'VAH', price: activeVolumeProfile.vah, bg: palette.vpBadgeBg, fg: palette.vpBadgeText },
            { label: 'VAL', price: activeVolumeProfile.val, bg: palette.vpBadgeBg, fg: palette.vpBadgeText },
            { label: 'POC', price: activeVolumeProfile.poc, bg: palette.macroBg, fg: palette.macro },
          ];
          for (const t of vpTags) {
            const ty = priceToY(t.price, bounds, plot);
            if (ty < plot.top + 6 || ty > plot.bottom - 6) continue;
            ctx.fillStyle = t.bg;
            ctx.fillRect(priceAxisX + 1, Math.round(ty - 7), PRICE_AXIS_WIDTH - 2, 14);
            ctx.font = '9px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = t.fg;
            ctx.fillText(`${t.label} ${formatAxisPrice(t.price)}`, priceAxisX + 4, ty);
          }
        }

        // Live Open FIFO Position Unrealized PnL Tag on Right Axis
        // Enforce >= 20px vertical separation against live price pill, active crosshair pill, and prior PNL tags.
        // If within 20px, suppress the right-axis PNL pill because unrealized PNL already renders inline on the dashed ENTRY line.
        const occupiedAxisYs: number[] = [];
        if (livePriceY >= plot.top && livePriceY <= plot.bottom) {
          occupiedAxisYs.push(livePriceY);
        }
        if (
          ch.active &&
          ch.x >= plot.left &&
          ch.x <= plot.right &&
          ch.y >= plot.top &&
          ch.y <= plot.bottom
        ) {
          occupiedAxisYs.push(ch.y);
        }

        if (symbolOpenLots.length > 0) {
          for (const lot of symbolOpenLots.slice(0, 2)) {
            const lotY = priceToY(lot.entryPrice, bounds, plot);
            if (lotY < plot.top + 8 || lotY > plot.bottom - 8) continue;
            if (hasAxisPillCollision(lotY, occupiedAxisYs, 20)) continue;
            occupiedAxisYs.push(lotY);

            const uPnl = computeLotUnrealizedPnl(lot, latestCandle.close);
            const sign = uPnl >= 0 ? '+' : '-';
            const pnlLabel = `${sign}$${Math.abs(uPnl) >= 1000 ? `${(Math.abs(uPnl) / 1000).toFixed(1)}k` : Math.abs(uPnl).toFixed(0)}`;
            ctx.fillStyle = uPnl >= 0 ? palette.pnlPosBg : palette.pnlNegBg;
            ctx.fillRect(priceAxisX + 1, Math.round(lotY - 7), PRICE_AXIS_WIDTH - 2, 14);
            ctx.strokeStyle = uPnl >= 0 ? palette.inflow : palette.outflow;
            ctx.lineWidth = 1;
            ctx.strokeRect(priceAxisX + 1.5, Math.round(lotY - 6.5), PRICE_AXIS_WIDTH - 3, 13);
            ctx.font = '600 9px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = uPnl >= 0 ? palette.inflow : palette.outflow;
            ctx.fillText(`PNL ${pnlLabel}`, priceAxisX + 4, lotY);
          }
        }

        // Right-axis gold pill for active multi-leg campaign Dynamic Net Break-Even (respecting 20px collision guard)
        if (symbolMultiCampaigns.length > 0) {
          for (const camp of symbolMultiCampaigns.slice(0, 1)) {
            const bePx = camp.isHouseMoney ? camp.avgEntry : camp.netBreakEvenPrice;
            if (!Number.isFinite(bePx) || bePx <= 0) continue;
            const beY = priceToY(bePx, bounds, plot);
            if (beY < plot.top + 8 || beY > plot.bottom - 8) continue;
            if (hasAxisPillCollision(beY, occupiedAxisYs, 20)) continue;
            occupiedAxisYs.push(beY);

            ctx.fillStyle = palette.macroBg;
            ctx.fillRect(priceAxisX + 1, Math.round(beY - 7), PRICE_AXIS_WIDTH - 2, 14);
            ctx.strokeStyle = palette.macro;
            ctx.lineWidth = 1;
            ctx.strokeRect(priceAxisX + 1.5, Math.round(beY - 6.5), PRICE_AXIS_WIDTH - 3, 13);
            ctx.font = '600 8.5px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = palette.macro;
            ctx.fillText(
              camp.isHouseMoney ? 'HOUSE $' : `BE ${formatAxisPrice(camp.netBreakEvenPrice)}`,
              priceAxisX + 4,
              beY
            );
          }
        }

        // Right-axis collision-safe pills for active Deribit Options GEX structural levels
        if (
          state.overlays.gexOptions &&
          state.optionsGex &&
          state.optionsGex.available &&
          state.optionsGex.scope === 'DIRECT'
        ) {
          const gex = state.optionsGex;
          const gexAxisPills: Array<{
            price: number | null;
            tag: string;
            fg: string;
            bg: string;
            border: string;
          }> = [
            {
              price: gex.gammaFlip,
              tag: 'FLIP',
              fg: palette.macro,
              bg: palette.macroBg,
              border: palette.macro,
            },
            {
              price: gex.callWall,
              tag: 'C-WALL',
              fg: palette.inflow,
              bg: palette.pnlPosBg,
              border: palette.inflow,
            },
            {
              price: gex.putWall,
              tag: 'P-WALL',
              fg: palette.outflow,
              bg: palette.pnlNegBg,
              border: palette.outflow,
            },
            {
              price: gex.maxPain,
              tag: 'PAIN',
              fg: isLight ? '#4f46e5' : '#c4b5fd',
              bg: palette.bgTooltip,
              border: isLight ? '#4f46e5' : '#8b5cf6',
            },
          ];

          for (const pill of gexAxisPills) {
            if (pill.price === null || !Number.isFinite(pill.price)) continue;
            const py = priceToY(pill.price, bounds, plot);
            if (py < plot.top + 8 || py > plot.bottom - 8) continue;
            if (hasAxisPillCollision(py, occupiedAxisYs, 20)) continue;
            occupiedAxisYs.push(py);

            ctx.fillStyle = pill.bg;
            ctx.fillRect(priceAxisX + 1, Math.round(py - 7), PRICE_AXIS_WIDTH - 2, 14);
            ctx.strokeStyle = pill.border;
            ctx.lineWidth = 1;
            ctx.strokeRect(priceAxisX + 1.5, Math.round(py - 6.5), PRICE_AXIS_WIDTH - 3, 13);
            ctx.font = '600 8.5px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = pill.fg;
            ctx.fillText(pill.tag, priceAxisX + 4, py);
          }
        }

        // Live Last Price Pill on Right Axis
        if (livePriceY >= plot.top && livePriceY <= plot.bottom) {
          ctx.fillStyle = liveIsUp ? palette.inflow : palette.outflow;
          ctx.fillRect(priceAxisX + 1, Math.round(livePriceY - 8), PRICE_AXIS_WIDTH - 2, 16);
          ctx.font = '600 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = palette.textInverse;
          ctx.fillText(formatAxisPrice(latestCandle.close), priceAxisX + 5, livePriceY);
        }

        // 10. Bottom Time Axis Labels
        const approxTimeLabels = Math.max(3, Math.floor(plot.width / 135));
        const visibleSpan = Math.max(1, endIdx - startIdx);
        const stepIdx = Math.max(1, Math.floor(visibleSpan / approxTimeLabels));
        ctx.font = '10px "JetBrains Mono", monospace';
        ctx.fillStyle = palette.textMuted;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let i = startIdx; i <= endIdx; i += stepIdx) {
          const x = indexToX(i, vp, plot);
          if (x < 44 || x > plot.right - 44) continue;
          ctx.fillText(
            formatTimeAxis(candleList[i].openTime, state.interval),
            x,
            plot.bottom + TIME_AXIS_HEIGHT / 2
          );
        }

        // Crosshair axis badges
        if (
          ch.active &&
          ch.x >= plot.left &&
          ch.x <= plot.right &&
          ch.y >= plot.top &&
          ch.y <= plot.bottom
        ) {
          const pillFg = isLight ? palette.textInverse : palette.textPrimary;
          const hoverPrice = yToPrice(ch.y, bounds, plot);
          ctx.fillStyle = palette.crosshairPillBg;
          ctx.fillRect(priceAxisX + 1, Math.round(ch.y - 8), PRICE_AXIS_WIDTH - 2, 16);
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = pillFg;
          ctx.fillText(formatAxisPrice(hoverPrice), priceAxisX + 5, ch.y);

          const snappedIdx = Math.max(
            0,
            Math.min(candleList.length - 1, Math.round(xToIndex(ch.x, vp, plot)))
          );
          const snapX = indexToX(snappedIdx, vp, plot);
          const tLabel = formatTimeAxis(candleList[snappedIdx].openTime, state.interval);
          const boxW = 86;
          const bx = Math.max(2, Math.min(plot.right - boxW - 2, snapX - boxW / 2));
          ctx.fillStyle = palette.crosshairPillBg;
          ctx.fillRect(bx, plot.bottom + 3, boxW, 18);
          ctx.fillStyle = pillFg;
          ctx.textAlign = 'center';
          ctx.fillText(tLabel, bx + boxW / 2, plot.bottom + 12);
        }

        ctx.restore();
      }

      rafId = requestAnimationFrame(drawFrame);
    };

    rafId = requestAnimationFrame(drawFrame);
    return () => {
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(resizeRafId);
      ro.disconnect();
    };
  }, []);

  // Mousewheel zoom + Native Touch Gestures (1-finger drag pan, 2-finger pinch zoom, double-tap reset, tap crosshair)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const plot = getPlotRect(rect.width, rect.height);
      const localX = e.clientX - rect.left;
      const anchorRatio = (localX - plot.left) / Math.max(plot.width, 1);
      const zoomFactor = e.deltaY > 0 ? 1.14 : 0.88;
      const total = dataRef.current.candles.length;
      if (total === 0) return;

      viewportRef.current = zoomViewportAroundAnchor(
        viewportRef.current,
        total,
        zoomFactor,
        anchorRatio
      );
      setVisibleBarsAttr(Math.round(viewportRef.current.visibleCount));
    };

    const touchState = {
      mode: 'idle' as 'idle' | 'pan' | 'pinch',
      startX: 0,
      startY: 0,
      startEndIndex: 0,
      moved: false,
      lastPinchDist: 0,
      lastTapTime: 0,
      lastTapX: 0,
      lastTapY: 0,
    };

    const getTouchDist = (t0: Touch, t1: Touch) =>
      Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        e.preventDefault();
        const t = e.touches[0];
        touchState.mode = 'pan';
        touchState.startX = t.clientX;
        touchState.startY = t.clientY;
        touchState.startEndIndex = viewportRef.current.endIndex;
        touchState.moved = false;
        updateHudFromPointer(t.clientX, t.clientY);
      } else if (e.touches.length === 2) {
        e.preventDefault();
        touchState.mode = 'pinch';
        touchState.moved = true;
        touchState.lastPinchDist = Math.max(10, getTouchDist(e.touches[0], e.touches[1]));
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      const total = dataRef.current.candles.length;
      if (total === 0) return;

      if (e.touches.length === 1 && touchState.mode === 'pan') {
        e.preventDefault();
        const t = e.touches[0];
        const dx = t.clientX - touchState.startX;
        const dy = t.clientY - touchState.startY;
        if (Math.hypot(dx, dy) > 6) {
          touchState.moved = true;
        }
        const rect = canvas.getBoundingClientRect();
        const plot = getPlotRect(rect.width, rect.height);
        const barsPerPx = viewportRef.current.visibleCount / Math.max(plot.width, 1);
        const deltaBars = dx * barsPerPx;
        viewportRef.current = panViewportByBars(
          { ...viewportRef.current, endIndex: touchState.startEndIndex },
          total,
          deltaBars
        );
        updateHudFromPointer(t.clientX, t.clientY);
      } else if (e.touches.length === 2) {
        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.max(10, getTouchDist(t0, t1));
        if (touchState.mode !== 'pinch' || touchState.lastPinchDist <= 0) {
          touchState.mode = 'pinch';
          touchState.lastPinchDist = dist;
          return;
        }
        const ratio = touchState.lastPinchDist / dist;
        if (Math.abs(ratio - 1) > 0.008) {
          const rect = canvas.getBoundingClientRect();
          const plot = getPlotRect(rect.width, rect.height);
          const midX = (t0.clientX + t1.clientX) / 2;
          const anchorRatio = Math.max(
            0,
            Math.min(1, (midX - rect.left - plot.left) / Math.max(plot.width, 1))
          );
          viewportRef.current = zoomViewportAroundAnchor(
            viewportRef.current,
            total,
            ratio,
            anchorRatio
          );
          touchState.lastPinchDist = dist;
          setVisibleBarsAttr(Math.round(viewportRef.current.visibleCount));
        }
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.touches.length === 0) {
        if (touchState.mode === 'pan' && !touchState.moved) {
          const now = Date.now();
          const dt = now - touchState.lastTapTime;
          const dist = Math.hypot(
            touchState.startX - touchState.lastTapX,
            touchState.startY - touchState.lastTapY
          );
          if (dt > 0 && dt < 300 && dist < 24) {
            const total = dataRef.current.candles.length;
            if (total > 0) {
              viewportRef.current = createDefaultViewport(total);
              setVisibleBarsAttr(Math.round(viewportRef.current.visibleCount));
            }
            touchState.lastTapTime = 0;
          } else {
            touchState.lastTapTime = now;
            touchState.lastTapX = touchState.startX;
            touchState.lastTapY = touchState.startY;
          }
        }
        touchState.mode = 'idle';
        touchState.lastPinchDist = 0;
      } else if (e.touches.length === 1) {
        const t = e.touches[0];
        touchState.mode = 'pan';
        touchState.startX = t.clientX;
        touchState.startY = t.clientY;
        touchState.startEndIndex = viewportRef.current.endIndex;
        touchState.lastPinchDist = 0;
      }
    };

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    canvas.addEventListener('touchstart', handleTouchStart, { passive: false });
    canvas.addEventListener('touchmove', handleTouchMove, { passive: false });
    canvas.addEventListener('touchend', handleTouchEnd, { passive: false });
    canvas.addEventListener('touchcancel', handleTouchEnd, { passive: false });
    return () => {
      canvas.removeEventListener('wheel', handleWheel);
      canvas.removeEventListener('touchstart', handleTouchStart);
      canvas.removeEventListener('touchmove', handleTouchMove);
      canvas.removeEventListener('touchend', handleTouchEnd);
      canvas.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, []);

  const updateHudFromPointer = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const plot = getPlotRect(rect.width, rect.height);
    crosshairRef.current = { x, y, active: true };

    const candleList = dataRef.current.candles;
    if (candleList.length === 0) return;

    const idx = Math.max(
      0,
      Math.min(candleList.length - 1, Math.round(xToIndex(x, viewportRef.current, plot)))
    );
    const c = candleList[idx];
    const atrVal = dataRef.current.orderBlocks?.atrSeries[idx] ?? dataRef.current.orderBlocks?.atr14 ?? 0;

    setHud({
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
      atr14: atrVal,
      hurst: dataRef.current.dualHurst?.asset.hurst ?? null,
      hurstRegime: dataRef.current.dualHurst?.asset.regime ?? null,
      timeLabel: formatTimeAxis(c.openTime, dataRef.current.interval),
      isUp: c.close >= c.open,
    });
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startEndIndex: viewportRef.current.endIndex,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (dragRef.current.active) {
      const rect = canvas.getBoundingClientRect();
      const plot = getPlotRect(rect.width, rect.height);
      const dx = e.clientX - dragRef.current.startX;
      const barsPerPx = viewportRef.current.visibleCount / Math.max(plot.width, 1);
      const deltaBars = dx * barsPerPx;
      viewportRef.current = panViewportByBars(
        { ...viewportRef.current, endIndex: dragRef.current.startEndIndex },
        dataRef.current.candles.length,
        deltaBars
      );
    }

    updateHudFromPointer(e.clientX, e.clientY);
  };

  const handleMouseUpOrLeave = (clearCrosshair: boolean) => {
    dragRef.current.active = false;
    if (clearCrosshair) {
      crosshairRef.current.active = false;
      const candleList = dataRef.current.candles;
      if (candleList.length > 0) {
        const latest = candleList[candleList.length - 1];
        setHud({
          open: latest.open,
          high: latest.high,
          low: latest.low,
          close: latest.close,
          volume: latest.volume,
          atr14: dataRef.current.orderBlocks?.atr14 ?? 0,
          hurst: dataRef.current.dualHurst?.asset.hurst ?? null,
          hurstRegime: dataRef.current.dualHurst?.asset.regime ?? null,
          timeLabel: formatTimeAxis(latest.openTime, dataRef.current.interval),
          isUp: latest.close >= latest.open,
        });
      }
    }
  };

  const handleDoubleClick = () => {
    const total = dataRef.current.candles.length;
    if (total === 0) return;
    viewportRef.current = createDefaultViewport(total);
    setVisibleBarsAttr(Math.round(viewportRef.current.visibleCount));
  };

  const hurstColor =
    hud?.hurstRegime === 'PERSISTENT_TREND'
      ? 'text-[var(--accent-inflow)]'
      : hud?.hurstRegime === 'MEAN_REVERTING'
        ? 'text-[var(--accent-macro)]'
        : 'text-[var(--accent-outflow)]';

  return (
    <div
      ref={containerRef}
      data-testid="inferno-quant-canvas-container"
      data-visible-bars={visibleBarsAttr}
      data-vp-scope={volumeProfileScope}
      data-ai-annotations-count={aiAnnotations.length}
      data-spotlight={spotlightLayer}
      className="relative flex h-[52dvh] min-h-[340px] flex-1 select-none overflow-hidden bg-[var(--bg-app)] lg:h-full lg:min-h-[480px]"
    >
      <canvas
        ref={canvasRef}
        data-testid="inferno-quant-canvas"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={() => handleMouseUpOrLeave(false)}
        onMouseLeave={() => handleMouseUpOrLeave(true)}
        onDoubleClick={handleDoubleClick}
        className="block h-full w-full cursor-crosshair touch-none"
      />

      {/* Top-Left Crosshair OHLCV + ATR(14) + Hurst H_t Readout */}
      <div
        data-testid="inferno-canvas-hud"
        className={`num-tabular pointer-events-none absolute top-2 left-2 z-10 flex max-w-[calc(100%-100px)] flex-wrap items-center gap-x-2 gap-y-0.5 rounded-[var(--radius-chip)] bg-[var(--bg-app)]/88 px-2 py-1 font-mono text-[9.5px] sm:left-3 sm:gap-x-3 sm:gap-y-1 sm:text-[10.5px] ${
          loading ? 'chart-sync-shimmer' : ''
        }`}
      >
        <span className="font-semibold text-[var(--text-primary)]">
          {symbol} · {interval}
        </span>
        {hud ? (
          <>
            <span className="hidden text-[var(--text-muted)] sm:inline">{hud.timeLabel} UTC</span>
            <span className="hidden text-[var(--text-muted)] sm:inline">
              O <span className="text-[var(--text-primary)]">{formatAxisPrice(hud.open)}</span>
            </span>
            <span className="text-[var(--text-muted)]">
              H <span className="text-[var(--text-primary)]">{formatAxisPrice(hud.high)}</span>
            </span>
            <span className="text-[var(--text-muted)]">
              L <span className="text-[var(--text-primary)]">{formatAxisPrice(hud.low)}</span>
            </span>
            <span className="text-[var(--text-muted)]">
              C{' '}
              <span className={hud.isUp ? 'text-[var(--accent-inflow)]' : 'text-[var(--accent-outflow)]'}>
                {formatAxisPrice(hud.close)}
              </span>
            </span>
            <span className="hidden text-[var(--text-muted)] md:inline">
              V <span className="text-[var(--text-primary)]">{formatCompactVol(hud.volume)}</span>
            </span>
            <span className="hidden h-3 w-px bg-[var(--border-hairline)] sm:inline-block" aria-hidden="true" />
            <span className="text-[var(--text-muted)]">
              ATR <span className="text-[var(--text-primary)]">{formatAxisPrice(hud.atr14)}</span>
            </span>
            <span className="text-[var(--text-muted)]">
              H_t{' '}
              <span className={hurstColor}>
                {hud.hurst !== null ? hud.hurst.toFixed(3) : '--'}
              </span>
            </span>
          </>
        ) : (
          <span className="text-[var(--text-muted)]">
            {loading ? 'Loading 1,000 candles...' : 'Awaiting candles'}
          </span>
        )}
      </div>

      {/* Floating Dismissible AI Annotations Chip Bar (rendered ONLY when aiAnnotations.length > 0) */}
      {aiAnnotations.length > 0 && (
        <div
          data-testid="ai-annotations-chip-bar"
          className="absolute bottom-12 left-3 z-20 flex max-w-[calc(100%-120px)] flex-wrap items-center gap-1.5 border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 px-2 py-1 font-mono text-[9.5px] tabular-nums"
        >
          <span className="font-semibold tracking-[0.06em] text-[var(--accent-macro)]">AI:</span>
          {aiAnnotations.map((ann) => (
            <span
              key={ann.id}
              data-testid={`ai-chip-${ann.id}`}
              className="inline-flex items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-app)] px-1.5 py-0.5 text-[var(--text-primary)]"
            >
              <span>{ann.label}</span>
              {onRemoveAnnotation && (
                <button
                  type="button"
                  onClick={() => onRemoveAnnotation(ann.id)}
                  aria-label={`Remove ${ann.label}`}
                  data-testid={`ai-chip-remove-${ann.id}`}
                  className="inline-flex cursor-pointer items-center justify-center text-[var(--text-muted)] transition-colors hover:text-[var(--accent-outflow)]"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              )}
            </span>
          ))}
          {onClearAnnotations && (
            <button
              type="button"
              onClick={onClearAnnotations}
              data-testid="ai-chips-clear-all"
              className="cursor-pointer border border-[var(--border-hairline)] bg-[var(--bg-app)] px-1.5 py-0.5 text-[var(--text-muted)] transition-colors hover:border-[var(--accent-outflow)]/50 hover:text-[var(--accent-outflow)]"
            >
              Clear All
            </button>
          )}
        </div>
      )}

      {/* Subtle Bottom-Left Interaction Hint */}
      <div className="pointer-events-none absolute bottom-7 left-3 z-10 bg-[var(--bg-surface)]/85 px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--text-muted)] backdrop-blur-[1px]">
        <span className="sm:hidden">Pinch zoom ({visibleBarsAttr}b) · Drag pan · Double-tap reset</span>
        <span className="hidden sm:inline">
          Scroll zoom ({visibleBarsAttr} bars) · Drag pan · Double-click reset · Right edge: @depth20 walls
        </span>
      </div>
    </div>
  );
};
