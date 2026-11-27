import type { CvdRingPoint } from '../types/market';

export interface MarketBaySymbol {
  id: 'TVC:DXY' | 'TVC:US10Y' | 'OANDA:XAUUSD' | 'SP:SPX';
  label: string;
  name: string;
}

export const MARKET_BAY_SYMBOLS: MarketBaySymbol[] = [
  { id: 'TVC:DXY', label: 'DXY', name: 'US Dollar Index' },
  { id: 'TVC:US10Y', label: 'US10Y', name: 'US 10Y Treasury Yield' },
  { id: 'OANDA:XAUUSD', label: 'XAUUSD', name: 'Spot Gold / USD' },
  { id: 'SP:SPX', label: 'SPX', name: 'S&P 500 Index' },
];

export interface NormalizedCvdSeries {
  btc: Array<{ time: number; value: number }>;
  paxg: Array<{ time: number; value: number }>;
}

/**
 * Deduplicates and enforces strictly ascending Unix second timestamps for Lightweight Charts.
 */
export function normalizeCvdSeries(points: CvdRingPoint[]): NormalizedCvdSeries {
  const btc: Array<{ time: number; value: number }> = [];
  const paxg: Array<{ time: number; value: number }> = [];

  let prevTime = -Infinity;
  for (const pt of points) {
    if (!Number.isFinite(pt.time)) continue;
    const t = Math.floor(pt.time);
    const btcVal = Number.isFinite(pt.btcCvdUsd) ? pt.btcCvdUsd : 0;
    const paxgVal = Number.isFinite(pt.paxgCvdUsd) ? pt.paxgCvdUsd : 0;

    if (t === prevTime && btc.length > 0) {
      btc[btc.length - 1] = { time: t, value: btcVal };
      paxg[paxg.length - 1] = { time: t, value: paxgVal };
    } else if (t > prevTime) {
      btc.push({ time: t, value: btcVal });
      paxg.push({ time: t, value: paxgVal });
      prevTime = t;
    }
  }

  return { btc, paxg };
}

/**
 * Computes symmetric [-bound, +bound] bounds around 0 so two independent scales
 * (BTCUSDT on visible right scale, PAXGUSDT on hidden left scale) share the exact
 * vertical 0 reference line without high-notional BTC flattening Gold CVD.
 */
export function computeSymmetricCvdBounds(
  values: number[],
  minFloorUsd: number
): { minValue: number; maxValue: number } {
  let maxAbs = minFloorUsd;
  for (const v of values) {
    if (Number.isFinite(v)) {
      const abs = Math.abs(v);
      if (abs > maxAbs) maxAbs = abs;
    }
  }
  const padded = maxAbs * 1.18;
  return {
    minValue: -padded,
    maxValue: padded,
  };
}

/**
 * Compact signed USD formatter for Lightweight Charts price scale and crosshair readouts.
 */
export function formatCvdAxisUsd(value: number): string {
  if (!Number.isFinite(value) || Math.abs(value) < 0.5) return '$0';
  const sign = value > 0 ? '+' : '-';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  return `${sign}$${Math.round(abs)}`;
}

/**
 * Official TradingView Advanced Chart widget configuration
 * matched to LIQUIDITY RADAR's active dark/light editorial palette.
 */
export function buildTradingViewChartConfig(
  symbol: MarketBaySymbol['id'],
  theme: 'dark' | 'light' = 'dark'
) {
  const isLight = theme === 'light';
  return {
    autosize: true,
    symbol,
    interval: '60',
    timezone: 'Etc/UTC',
    theme,
    colorTheme: theme,
    style: '1',
    locale: 'en',
    backgroundColor: isLight ? '#FFFFFF' : '#090A0D',
    gridColor: isLight ? 'rgba(229, 231, 235, 0.9)' : 'rgba(21, 24, 32, 0.9)',
    hide_top_toolbar: true,
    hide_side_toolbar: true,
    hide_legend: false,
    hide_volume: false,
    save_image: false,
    allow_symbol_change: false,
    calendar: false,
    support_host: 'https://www.tradingview.com',
  };
}

/**
 * Official TradingView Economic Calendar widget configuration
 * filtered strictly to high-impact macro catalysts (USD, EUR, JPY, GBP).
 */
export function buildTradingViewCalendarConfig(theme: 'dark' | 'light' = 'dark') {
  return {
    colorTheme: theme,
    isTransparent: true,
    width: '100%',
    height: '100%',
    locale: 'en',
    importanceFilter: '1',
    currencyFilter: 'USD,EUR,JPY,GBP',
  };
}
