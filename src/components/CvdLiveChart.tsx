import React, { useEffect, useRef, useState } from 'react';
import {
  ColorType,
  CrosshairMode,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LineWidth,
  type UTCTimestamp,
} from 'lightweight-charts';
import { useTheme } from '../context/ThemeContext';
import { getCanvasTheme } from '../theme/palettes';
import type { CvdRingPoint } from '../types/market';
import {
  computeSymmetricCvdBounds,
  formatCvdAxisUsd,
  normalizeCvdSeries,
} from '../utils/cvdChartModel';

interface CvdLiveChartProps {
  cvdHistory: CvdRingPoint[];
}

export const CvdLiveChart: React.FC<CvdLiveChartProps> = ({ cvdHistory }) => {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const btcSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const paxgSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const zeroLineRef = useRef<IPriceLine | null>(null);

  const btcValuesRef = useRef<number[]>([]);
  const paxgValuesRef = useRef<number[]>([]);
  const hasFitOnceRef = useRef(false);
  const initialThemeRef = useRef(theme);

  const [hoverValues, setHoverValues] = useState<{
    btc: number | null;
    paxg: number | null;
  } | null>(null);

  // Mount TradingView Lightweight Charts v5 ONCE with ResizeObserver (never torn down on theme toggle)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const palette = getCanvasTheme(initialThemeRef.current);
    const initialWidth = Math.max(240, Math.floor(container.clientWidth));
    const initialHeight = Math.max(180, Math.floor(container.clientHeight));

    const chart = createChart(container, {
      width: initialWidth,
      height: initialHeight,
      layout: {
        background: { type: ColorType.Solid, color: palette.bgApp },
        textColor: palette.textMuted,
        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
        fontSize: 10,
        attributionLogo: true,
      },
      grid: {
        vertLines: { color: palette.chartGrid, style: LineStyle.Solid },
        horzLines: { color: palette.chartGrid, style: LineStyle.Solid },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: palette.borderHairline,
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: palette.bgSurface,
        },
        horzLine: {
          color: palette.borderHairline,
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: palette.bgSurface,
        },
      },
      leftPriceScale: {
        visible: false,
        borderVisible: false,
        scaleMargins: { top: 0.14, bottom: 0.14 },
      },
      rightPriceScale: {
        visible: true,
        borderColor: palette.chartBorder,
        scaleMargins: { top: 0.14, bottom: 0.14 },
      },
      timeScale: {
        borderColor: palette.chartBorder,
        timeVisible: true,
        secondsVisible: true,
        rightOffset: 2,
        barSpacing: 6,
        fixLeftEdge: false,
        fixRightEdge: true,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: { time: true, price: false },
      },
    });

    // Series 1: BTCUSDT CVD on visible right price scale
    const btcSeries = chart.addSeries(LineSeries, {
      color: palette.inflow,
      lineWidth: 1.5 as unknown as LineWidth,
      priceScaleId: 'right',
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 3,
      crosshairMarkerBorderColor: palette.bgApp,
      crosshairMarkerBackgroundColor: palette.inflow,
      lastValueVisible: true,
      priceLineVisible: false,
      priceFormat: {
        type: 'custom',
        minMove: 1,
        formatter: (price: number) => formatCvdAxisUsd(price),
      },
      autoscaleInfoProvider: () => ({
        priceRange: computeSymmetricCvdBounds(btcValuesRef.current, 15_000),
      }),
    });

    // Dashed zero reference line shared cleanly by both zero-centered series
    const zeroLine = btcSeries.createPriceLine({
      price: 0,
      color: palette.borderHairline,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: '0',
    });

    // Series 2: PAXGUSDT Gold CVD on hidden symmetric left scale
    const paxgSeries = chart.addSeries(LineSeries, {
      color: palette.macro,
      lineWidth: 1.5 as unknown as LineWidth,
      priceScaleId: 'left',
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 3,
      crosshairMarkerBorderColor: palette.bgApp,
      crosshairMarkerBackgroundColor: palette.macro,
      lastValueVisible: false,
      priceLineVisible: false,
      priceFormat: {
        type: 'custom',
        minMove: 1,
        formatter: (price: number) => formatCvdAxisUsd(price),
      },
      autoscaleInfoProvider: () => ({
        priceRange: computeSymmetricCvdBounds(paxgValuesRef.current, 2_500),
      }),
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.point) {
        setHoverValues(null);
        return;
      }
      const btcPoint = param.seriesData.get(btcSeries) as { value?: number } | undefined;
      const paxgPoint = param.seriesData.get(paxgSeries) as { value?: number } | undefined;
      setHoverValues({
        btc: typeof btcPoint?.value === 'number' ? btcPoint.value : null,
        paxg: typeof paxgPoint?.value === 'number' ? paxgPoint.value : null,
      });
    });

    chartRef.current = chart;
    btcSeriesRef.current = btcSeries;
    paxgSeriesRef.current = paxgSeries;
    zeroLineRef.current = zeroLine;
    hasFitOnceRef.current = false;

    let resizeRafId = 0;
    let lastWidth = initialWidth;
    let lastHeight = initialHeight;

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const width = Math.floor(entry.contentRect.width);
      const height = Math.floor(entry.contentRect.height);
      if (width <= 0 || height <= 0) return;
      if (width === lastWidth && height === lastHeight) return;

      cancelAnimationFrame(resizeRafId);
      resizeRafId = requestAnimationFrame(() => {
        if (!chartRef.current) return;
        lastWidth = width;
        lastHeight = height;
        chartRef.current.applyOptions({ width, height });
      });
    });
    resizeObserver.observe(container);

    return () => {
      cancelAnimationFrame(resizeRafId);
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      btcSeriesRef.current = null;
      paxgSeriesRef.current = null;
      zeroLineRef.current = null;
    };
  }, []);

  // Live theme sync without tearing down chart or losing the live 1s CVD buffer
  useEffect(() => {
    const chart = chartRef.current;
    const btcSeries = btcSeriesRef.current;
    const paxgSeries = paxgSeriesRef.current;
    if (!chart || !btcSeries || !paxgSeries) return;

    const palette = getCanvasTheme(theme);
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: palette.bgApp },
        textColor: palette.textMuted,
      },
      grid: {
        vertLines: { color: palette.chartGrid },
        horzLines: { color: palette.chartGrid },
      },
      crosshair: {
        vertLine: {
          color: palette.borderHairline,
          labelBackgroundColor: palette.bgSurface,
        },
        horzLine: {
          color: palette.borderHairline,
          labelBackgroundColor: palette.bgSurface,
        },
      },
    });
    chart.priceScale('right').applyOptions({ borderColor: palette.chartBorder });
    chart.timeScale().applyOptions({ borderColor: palette.chartBorder });

    btcSeries.applyOptions({
      color: palette.inflow,
      crosshairMarkerBorderColor: palette.bgApp,
      crosshairMarkerBackgroundColor: palette.inflow,
    });
    paxgSeries.applyOptions({
      color: palette.macro,
      crosshairMarkerBorderColor: palette.bgApp,
      crosshairMarkerBackgroundColor: palette.macro,
    });
    zeroLineRef.current?.applyOptions({ color: palette.borderHairline });
  }, [theme]);

  // Push Binance 1-second ring buffer snapshots directly into both Lightweight Charts line series
  useEffect(() => {
    const btcSeries = btcSeriesRef.current;
    const paxgSeries = paxgSeriesRef.current;
    const chart = chartRef.current;
    if (!btcSeries || !paxgSeries || !chart || cvdHistory.length === 0) return;

    const normalized = normalizeCvdSeries(cvdHistory);
    btcValuesRef.current = normalized.btc.map((p) => p.value);
    paxgValuesRef.current = normalized.paxg.map((p) => p.value);

    btcSeries.setData(
      normalized.btc.map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))
    );
    paxgSeries.setData(
      normalized.paxg.map((p) => ({ time: p.time as UTCTimestamp, value: p.value }))
    );

    if (!hasFitOnceRef.current) {
      chart.timeScale().fitContent();
      hasFitOnceRef.current = true;
    } else {
      chart.timeScale().scrollToRealTime();
    }
  }, [cvdHistory]);

  const latest = cvdHistory[cvdHistory.length - 1];
  const displayBtc = hoverValues?.btc ?? latest?.btcCvdUsd ?? 0;
  const displayPaxg = hoverValues?.paxg ?? latest?.paxgCvdUsd ?? 0;

  return (
    <div
      data-testid="cvd-live-chart"
      className="relative flex h-full w-full flex-col overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-app)]"
    >
      {/* Minimal floating series legend */}
      <div className="pointer-events-none absolute top-2 left-3 z-10 flex flex-wrap items-center gap-x-4 gap-y-1 bg-[var(--bg-app)]/85 px-1.5 py-0.5 text-[10px]">
        <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
          <span className="h-[2px] w-3 bg-[var(--accent-inflow)]" aria-hidden="true" />
          <span>BTCUSDT CVD</span>
          <span className="font-mono tabular-nums text-[var(--accent-inflow)]">
            {formatCvdAxisUsd(displayBtc)}
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
          <span className="h-[2px] w-3 bg-[var(--accent-macro)]" aria-hidden="true" />
          <span>PAXGUSDT Gold CVD</span>
          <span className="font-mono tabular-nums text-[var(--accent-macro)]">
            {formatCvdAxisUsd(displayPaxg)}
          </span>
        </span>
      </div>

      {/* Responsive Lightweight Charts Canvas Container */}
      <div ref={containerRef} className="h-full w-full flex-1" />
    </div>
  );
};
