import React, { useEffect, useRef, useState } from 'react';
import { useTheme } from '../context/ThemeContext';
import {
  MARKET_BAY_SYMBOLS,
  buildTradingViewChartConfig,
  type MarketBaySymbol,
} from '../utils/cvdChartModel';

const TRADINGVIEW_CHART_SCRIPT_URL =
  'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';

export const TradingViewMacroChart: React.FC = () => {
  const { theme } = useTheme();
  const [symbol, setSymbol] = useState<MarketBaySymbol['id']>('TVC:DXY');
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    container.innerHTML = '';

    const widgetHost = document.createElement('div');
    widgetHost.className = 'tradingview-widget-container__widget';
    widgetHost.style.height = '100%';
    widgetHost.style.width = '100%';

    const script = document.createElement('script');
    script.type = 'text/javascript';
    script.src = TRADINGVIEW_CHART_SCRIPT_URL;
    script.async = true;
    script.textContent = JSON.stringify(buildTradingViewChartConfig(symbol, theme));

    container.appendChild(widgetHost);
    container.appendChild(script);

    return () => {
      container.innerHTML = '';
    };
  }, [symbol, theme]);

  const activeMeta =
    MARKET_BAY_SYMBOLS.find((item) => item.id === symbol) ?? MARKET_BAY_SYMBOLS[0];

  return (
    <div
      data-testid="tradingview-macro-chart"
      className="flex h-full w-full flex-col gap-2 overflow-hidden"
    >
      {/* Quick symbol switch bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Macro chart symbol selector"
          className="flex items-center gap-1.5"
        >
          {MARKET_BAY_SYMBOLS.map((item) => {
            const active = item.id === symbol;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                data-symbol={item.id}
                onClick={() => setSymbol(item.id)}
                className={`cursor-pointer border px-2.5 py-0.5 font-mono text-[10px] tracking-[0.06em] transition-colors duration-150 ${
                  active
                    ? 'border-[var(--accent-macro)] bg-[var(--bg-surface)] text-[var(--accent-macro)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <span className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
          {activeMeta.id} · {activeMeta.name}
        </span>
      </div>

      {/* Official TradingView Advanced Chart Embed synced with active theme */}
      <div className="relative min-h-0 flex-1 overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-app)]">
        <div
          key={`${symbol}-${theme}`}
          ref={containerRef}
          className="tradingview-widget-container h-full w-full"
        />
      </div>
    </div>
  );
};
