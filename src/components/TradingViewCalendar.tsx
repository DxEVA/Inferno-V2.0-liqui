import React, { useEffect, useRef } from 'react';
import { useTheme } from '../context/ThemeContext';
import { buildTradingViewCalendarConfig } from '../utils/cvdChartModel';

const TRADINGVIEW_CALENDAR_SCRIPT_URL =
  'https://s3.tradingview.com/external-embedding/embed-widget-events.js';

export const TradingViewCalendar: React.FC = () => {
  const { theme } = useTheme();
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
    script.src = TRADINGVIEW_CALENDAR_SCRIPT_URL;
    script.async = true;
    script.textContent = JSON.stringify(buildTradingViewCalendarConfig(theme));

    container.appendChild(widgetHost);
    container.appendChild(script);

    return () => {
      container.innerHTML = '';
    };
  }, [theme]);

  return (
    <div
      data-testid="tradingview-economic-calendar"
      className="relative flex h-full w-full flex-col overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-app)]"
    >
      {/* Strictly overflow-hidden wrapper so only the embedded widget scrolls internally */}
      <div
        key={theme}
        ref={containerRef}
        className="tradingview-widget-container h-full w-full overflow-hidden"
      />
    </div>
  );
};
