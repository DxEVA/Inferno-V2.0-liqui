import React, { useMemo } from 'react';
import { useTheme } from '../context/ThemeContext';
import { getCanvasTheme } from '../theme/palettes';
import { OdometerNumber } from './OdometerNumber';
import {
  computeSentimentDivergence,
  getFearGreedToneColor,
  type SentimentApiResponse,
  type TradfiSentimentData,
} from '../utils/sentimentModel';

interface FearGreedPanelProps {
  sentiment: SentimentApiResponse;
  tradfiMacroProxy: TradfiSentimentData;
}

const ARC_CX = 150;
const ARC_CY = 132;
const ARC_R = 98;

function polarToCartesian(cx: number, cy: number, r: number, value0To100: number): { x: number; y: number } {
  const deg = 180 - (Math.max(0, Math.min(100, value0To100)) / 100) * 180;
  const rad = (deg * Math.PI) / 180;
  return {
    x: Number((cx + r * Math.cos(rad)).toFixed(2)),
    y: Number((cy - r * Math.sin(rad)).toFixed(2)),
  };
}

function describeArcSegment(startVal: number, endVal: number, r: number): string {
  const start = polarToCartesian(ARC_CX, ARC_CY, r, startVal);
  const end = polarToCartesian(ARC_CX, ARC_CY, r, endVal);
  return `M ${start.x} ${start.y} A ${r} ${r} 0 0 1 ${end.x} ${end.y}`;
}

const GAUGE_SEGMENTS = [
  { start: 0, end: 23.5, color: '#F43F5E', lightColor: '#E11D48', label: 'Extreme Fear' },
  { start: 25, end: 43.5, color: '#D97757', lightColor: '#C25934', label: 'Fear' },
  { start: 45, end: 53.5, color: '#64748B', lightColor: '#64748B', label: 'Neutral' },
  { start: 55, end: 73.5, color: '#2EA37A', lightColor: '#0D9488', label: 'Greed' },
  { start: 75, end: 100, color: '#10B981', lightColor: '#059669', label: 'Extreme Greed' },
] as const;

export const FearGreedPanel: React.FC<FearGreedPanelProps> = ({
  sentiment,
  tradfiMacroProxy,
}) => {
  const { theme } = useTheme();
  const palette = getCanvasTheme(theme);
  const isLight = theme === 'light';

  const crypto = sentiment.crypto;
  const activeTradfi: TradfiSentimentData = sentiment.tradfi ?? tradfiMacroProxy;

  const delta1d =
    crypto.yesterday !== null ? Math.round(crypto.value - crypto.yesterday) : null;
  const delta7d =
    crypto.weekAgo !== null ? Math.round(crypto.value - crypto.weekAgo) : null;

  const divergence = useMemo(
    () => computeSentimentDivergence(crypto.value, activeTradfi.value),
    [crypto.value, activeTradfi.value]
  );

  const cryptoColor = getFearGreedToneColor(crypto.value);
  const tradfiColor = getFearGreedToneColor(activeTradfi.value);

  const pointerTip = polarToCartesian(ARC_CX, ARC_CY, ARC_R - 11, crypto.value);
  const pointerOuter = polarToCartesian(ARC_CX, ARC_CY, ARC_R + 7, crypto.value);

  const sparklinePath = useMemo(() => {
    const pts = crypto.history7d;
    if (!pts || pts.length < 2) return '';
    const w = 220;
    const h = 28;
    const padY = 4;
    const vals = pts.map((p) => p.value);
    const min = Math.min(...vals, 20);
    const max = Math.max(...vals, 80);
    const span = Math.max(10, max - min);

    return pts
      .map((p, idx) => {
        const x = (idx / (pts.length - 1)) * w;
        const y = padY + ((max - p.value) / span) * (h - padY * 2);
        return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  }, [crypto.history7d]);

  const divergenceClass =
    divergence.tone === 'gold'
      ? 'border-[var(--accent-macro)]/35 bg-[var(--accent-macro)]/10 text-[var(--accent-macro)]'
      : divergence.tone === 'coral'
        ? 'border-[var(--accent-outflow)]/35 bg-[var(--accent-outflow)]/10 text-[var(--accent-outflow)]'
        : divergence.tone === 'emerald'
          ? 'border-[var(--accent-inflow)]/35 bg-[var(--accent-inflow)]/10 text-[var(--accent-inflow)]'
          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]';

  return (
    <div
      data-testid="fear-greed-panel"
      className="flex flex-col justify-between bg-[var(--bg-app)] px-4 py-5 sm:px-6"
    >
      {/* Panel Header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-mono text-[10px] font-medium tracking-[0.14em] text-[var(--text-muted)] uppercase">
            GLOBAL SENTIMENT REGIME
          </div>
          <h2 className="mt-1 text-[17px] font-medium tracking-[-0.015em] text-[var(--text-primary)]">
            Fear &amp; Greed Index
          </h2>
        </div>

        <span
          data-testid="sentiment-source-badge"
          className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[9.5px] tracking-[0.06em] text-[var(--text-secondary)]"
        >
          {sentiment.source === 'ALTERNATIVE.ME' ? 'CRYPTO LIVE' : 'CRYPTO CACHE'}
        </span>
      </div>

      {/* Primary 180° Minimalist Segmented Hairline SVG Arc Gauge */}
      <div className="mt-3 flex flex-col items-center">
        <div className="relative w-full max-w-[300px]">
          <svg
            viewBox="0 0 300 156"
            className="block h-auto w-full"
            role="img"
            aria-label={`Crypto Fear and Greed Index: ${crypto.value} out of 100, ${crypto.classification}`}
          >
            {/* Subtle Inner Track Hairline */}
            <path
              d={describeArcSegment(0, 100, ARC_R - 14)}
              fill="none"
              stroke={palette.gaugeTrack}
              strokeWidth={1}
              strokeDasharray="2 4"
            />

            {/* 5 Segmented Editorial Arcs */}
            {GAUGE_SEGMENTS.map((seg) => {
              const isActiveBand =
                crypto.value >= Math.floor(seg.start) &&
                crypto.value <= Math.ceil(seg.end);
              return (
                <path
                  key={seg.label}
                  d={describeArcSegment(seg.start, seg.end, ARC_R)}
                  fill="none"
                  stroke={isLight ? seg.lightColor : seg.color}
                  strokeWidth={isActiveBand ? 7.5 : 5}
                  strokeOpacity={isActiveBand ? 1 : isLight ? 0.42 : 0.34}
                  strokeLinecap="butt"
                />
              );
            })}

            {/* Minimalist Precision Tick Marker */}
            <line
              x1={pointerTip.x}
              y1={pointerTip.y}
              x2={pointerOuter.x}
              y2={pointerOuter.y}
              stroke={palette.textPrimary}
              strokeWidth={2}
              strokeLinecap="round"
            />
            <circle
              cx={pointerOuter.x}
              cy={pointerOuter.y}
              r={2.5}
              fill={cryptoColor}
              stroke={palette.bgApp}
              strokeWidth={1}
            />

            {/* Scale End Labels */}
            <text
              x={38}
              y={149}
              fill={palette.textMuted}
              fontSize="9"
              fontFamily="JetBrains Mono, monospace"
              textAnchor="middle"
            >
              0
            </text>
            <text
              x={150}
              y={22}
              fill={palette.textMuted}
              fontSize="9"
              fontFamily="JetBrains Mono, monospace"
              textAnchor="middle"
            >
              50
            </text>
            <text
              x={262}
              y={149}
              fill={palette.textMuted}
              fontSize="9"
              fontFamily="JetBrains Mono, monospace"
              textAnchor="middle"
            >
              100
            </text>
          </svg>

          {/* Center Numeric Odometer Readout */}
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex flex-col items-center">
            <div
              data-testid="crypto-fng-value"
              className="text-[36px] leading-none font-semibold tracking-[-0.03em] text-[var(--text-primary)]"
            >
              <OdometerNumber value={String(crypto.value)} />
            </div>
            <div
              data-testid="crypto-fng-classification"
              className="mt-1.5 font-mono text-[10.5px] font-medium tracking-[0.08em] uppercase"
              style={{ color: cryptoColor }}
            >
              {crypto.classification}
            </div>
          </div>
        </div>

        {/* 1D / 7D Delta Ticks + Whisper-Thin 7-Day Sparkline */}
        <div className="mt-2 flex w-full items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-3">
          <div className="flex items-center gap-3 font-mono text-[10.5px] tabular-nums">
            <span className="text-[var(--text-muted)]">
              1D{' '}
              <span
                className={
                  delta1d === null
                    ? 'text-[var(--text-muted)]'
                    : delta1d > 0
                      ? 'text-[var(--accent-inflow)]'
                      : delta1d < 0
                        ? 'text-[var(--accent-outflow)]'
                        : 'text-[var(--text-primary)]'
                }
              >
                {delta1d === null ? '--' : `${delta1d >= 0 ? '+' : ''}${delta1d}`}
              </span>
            </span>
            <span className="h-3 w-px bg-[var(--border-hairline)]" aria-hidden="true" />
            <span className="text-[var(--text-muted)]">
              7D{' '}
              <span
                className={
                  delta7d === null
                    ? 'text-[var(--text-muted)]'
                    : delta7d > 0
                      ? 'text-[var(--accent-inflow)]'
                      : delta7d < 0
                        ? 'text-[var(--accent-outflow)]'
                        : 'text-[var(--text-primary)]'
                }
              >
                {delta7d === null ? '--' : `${delta7d >= 0 ? '+' : ''}${delta7d}`}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="font-mono text-[9px] tracking-[0.06em] text-[var(--text-muted)]">7D TREND</span>
            <svg
              viewBox="0 0 220 28"
              className="h-[24px] w-[112px]"
              aria-hidden="true"
            >
              {sparklinePath && (
                <path
                  d={sparklinePath}
                  fill="none"
                  stroke={cryptoColor}
                  strokeWidth={1.4}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}
            </svg>
          </div>
        </div>
      </div>

      {/* Secondary TradFi Equity & Credit Mood Companion Bar */}
      <div className="mt-4 border-t border-[var(--border-hairline)] pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] font-medium tracking-[0.08em] text-[var(--text-secondary)]">
            TRADFI EQUITY &amp; CREDIT MOOD
          </span>
          <span
            data-testid="tradfi-sentiment-badge"
            className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-px font-mono text-[9px] tracking-[0.06em] text-[var(--accent-macro)]"
          >
            {activeTradfi.source === 'EULERPOOL' ? 'EULERPOOL LIVE' : 'MACRO PROXY'}
          </span>
        </div>

        <div className="mt-2 flex items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <span
              data-testid="tradfi-sentiment-value"
              className="font-mono text-[18px] font-semibold tabular-nums text-[var(--text-primary)]"
            >
              {activeTradfi.value}
            </span>
            <span
              className="font-mono text-[10.5px] font-medium uppercase"
              style={{ color: tradfiColor }}
            >
              {activeTradfi.classification}
            </span>
          </div>
          <span className="truncate font-mono text-[9.5px] tabular-nums text-[var(--text-muted)]">
            {activeTradfi.detail}
          </span>
        </div>

        {/* Hairline 0–100 Position Track */}
        <div className="relative mt-2 h-1.5 w-full bg-[var(--bg-subtle)]">
          <div
            className="h-full transition-[width] duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)]"
            style={{
              width: `${Math.max(2, Math.min(100, activeTradfi.value))}%`,
              backgroundColor: tradfiColor,
            }}
          />
          <span
            className="absolute top-[-2px] bottom-[-2px] w-px bg-[var(--border-strong)]"
            style={{ left: '50%' }}
            aria-hidden="true"
          />
        </div>

        {/* Cross-Asset Sentiment Divergence Readout */}
        <div
          data-testid="sentiment-divergence-banner"
          className={`mt-3 border px-2.5 py-1.5 font-mono text-[10px] leading-snug tabular-nums ${divergenceClass}`}
        >
          {divergence.label}
        </div>
      </div>
    </div>
  );
};
