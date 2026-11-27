import React from 'react';
import type { PillarId, RatioRowData, TelemetryTabId, Timeframe } from '../types/liquidity';
import type { CvdRingPoint } from '../types/market';
import { computeBalanceBar, formatZScore, getToneFromZScore } from '../utils/liquidityModel';
import { CvdLiveChart } from './CvdLiveChart';
import { OdometerNumber } from './OdometerNumber';
import { TradingViewCalendar } from './TradingViewCalendar';
import { TradingViewMacroChart } from './TradingViewMacroChart';

interface LiveDeckReadouts {
  btcCvdDisplay: string;
  paxgCvdDisplay: string;
  dxyZScoreDisplay: string;
  tgaDeltaDisplay: string;
}

interface TelemetryDeckProps {
  ratios: RatioRowData[];
  timeframe: Timeframe;
  activeTab: TelemetryTabId;
  onTabChange: (tab: TelemetryTabId) => void;
  selectedAnchor: PillarId | null;
  onSelectAnchor: (id: PillarId | null) => void;
  liveReadouts?: LiveDeckReadouts;
  cvdHistory: CvdRingPoint[];
}

const MARKET_BAY_TABS: Array<{ id: TelemetryTabId; label: string }> = [
  { id: 'btc-gold-cvd', label: 'BTC vs Gold CVD (Live)' },
  { id: 'dxy-us10y', label: 'DXY / US10Y Chart' },
  { id: 'economic-calendar', label: 'Economic Calendar' },
];

export const TelemetryDeck: React.FC<TelemetryDeckProps> = ({
  ratios,
  timeframe,
  activeTab,
  onTabChange,
  selectedAnchor,
  onSelectAnchor,
  liveReadouts,
  cvdHistory,
}) => {
  const tier1 = ratios.filter((r) => r.tier === 'tier1');
  const tier2 = ratios.filter((r) => r.tier === 'tier2');
  const currentTab =
    MARKET_BAY_TABS.find((t) => t.id === activeTab) ?? MARKET_BAY_TABS[0];

  const renderGroup = (groupLabel: string, rows: RatioRowData[]) => (
    <div>
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-1">
        <span className="text-[10px] font-semibold tracking-[0.12em] text-[var(--text-muted)] uppercase">
          {groupLabel}
        </span>
        <span className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
          -3σ · 0 · +3σ
        </span>
      </div>

      <div className="divide-y divide-[var(--border-hairline)]/60">
        {rows.map((row) => {
          const bar = computeBalanceBar(row.zScore);
          const tone = getToneFromZScore(row.zScore);
          const zColor =
            tone === 'inflow'
              ? 'text-[var(--accent-inflow)]'
              : tone === 'outflow'
                ? 'text-[var(--accent-outflow)]'
                : 'text-[var(--accent-macro)]';
          const barColor =
            bar.tone === 'inflow'
              ? 'bg-[var(--accent-inflow)]'
              : bar.tone === 'outflow'
                ? 'bg-[var(--accent-outflow)]'
                : 'bg-[var(--accent-macro)]';
          const isLinked = selectedAnchor === row.linkedPillarId;

          return (
            <button
              key={row.id}
              type="button"
              onClick={() =>
                onSelectAnchor(isLinked ? null : row.linkedPillarId)
              }
              aria-label={`Inspect ${row.pair}, value ${row.valueDisplay}, Z-score ${formatZScore(row.zScore)}`}
              className={`grid w-full cursor-pointer grid-cols-[minmax(0,1.25fr)_72px_58px_68px] items-center gap-2 py-2 text-left transition-colors duration-150 hover:bg-[var(--bg-surface)]/80 sm:grid-cols-[minmax(0,1.5fr)_88px_70px_112px] sm:gap-3 sm:py-1.5 ${
                isLinked ? 'bg-[var(--bg-surface)]' : ''
              }`}
            >
              <div className="min-w-0 pr-1 sm:pr-2">
                <div className="flex items-baseline gap-2">
                  <span className="truncate text-[11.5px] font-medium text-[var(--text-primary)] sm:text-[12px]">
                    {row.pair}
                  </span>
                  <span className="hidden truncate text-[11px] text-[var(--text-muted)] xl:inline">
                    {row.descriptor}
                  </span>
                </div>
              </div>

              <div className="text-right">
                <OdometerNumber
                  value={row.valueDisplay}
                  className="text-[11.5px] font-medium text-[var(--text-primary)] sm:text-[12px]"
                />
              </div>

              <div className="text-right">
                <OdometerNumber
                  value={formatZScore(row.zScore)}
                  className={`text-[11.5px] font-medium sm:text-[12px] ${zColor}`}
                />
              </div>

              {/* Razor-thin center-zero balance bar */}
              <div
                className="relative flex h-3.5 items-center"
                aria-hidden="true"
              >
                <div className="relative h-[3px] w-full bg-[var(--border-hairline)]">
                  {/* Center zero tick mark */}
                  <div className="absolute top-1/2 left-1/2 h-2.5 w-px -translate-x-1/2 -translate-y-1/2 bg-[var(--border-strong)]" />
                  {bar.widthPct > 0 && (
                    <div
                      className={`absolute top-0 h-[3px] transition-all duration-300 ${barColor}`}
                      style={{
                        left: `${bar.leftPct}%`,
                        width: `${bar.widthPct}%`,
                      }}
                    />
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <section
      aria-label="Bottom telemetry deck"
      className="grid min-h-[320px] w-full flex-1 grid-cols-1 bg-[var(--bg-app)] lg:grid-cols-2"
    >
      {/* LEFT HALF: Borderless CLOCK-MATCHED RATIO MATRIX */}
      <div className="border-b border-[var(--border-hairline)] px-4 py-4 sm:px-6 lg:border-r lg:border-b-0">
        <div className="mb-3 flex items-baseline justify-between gap-4">
          <h2 className="text-[11px] font-semibold tracking-[0.14em] text-[var(--text-primary)] uppercase">
            CLOCK-MATCHED RATIO MATRIX
          </h2>
          <span className="font-mono text-[10.5px] tabular-nums text-[var(--text-muted)] sm:text-[11px]">
            Window · {timeframe} Z-Score
          </span>
        </div>

        <div className="space-y-3.5">
          {renderGroup('TIER 1 · LIVE TICK (BINANCE 1S)', tier1)}
          {renderGroup('TIER 2 · MACRO PROXIES (EULERPOOL 15M)', tier2)}
        </div>
      </div>

      {/* RIGHT HALF: LIVE 24/7 ORDER-FLOW & MARKET BAY */}
      <div className="flex min-w-0 flex-col px-4 py-4 sm:px-6">
        <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[11px] font-semibold tracking-[0.14em] text-[var(--text-primary)] uppercase">
            LIVE 24/7 ORDER-FLOW &amp; MARKET BAY
          </h2>
          {activeTab === 'btc-gold-cvd' && liveReadouts && (
            <div className="flex items-center gap-3 font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
              <span>
                BTC 1s CVD:{' '}
                <span
                  className={
                    liveReadouts.btcCvdDisplay.startsWith('-')
                      ? 'text-[var(--accent-outflow)]'
                      : 'text-[var(--accent-inflow)]'
                  }
                >
                  {liveReadouts.btcCvdDisplay}
                </span>
              </span>
              <span className="text-[var(--border-strong)]" aria-hidden="true">
                ·
              </span>
              <span>
                PAXG:{' '}
                <span className="text-[var(--accent-macro)]">{liveReadouts.paxgCvdDisplay}</span>
              </span>
            </div>
          )}
          {activeTab === 'dxy-us10y' && liveReadouts && (
            <span className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
              DXY Z-Score:{' '}
              <span
                className={
                  liveReadouts.dxyZScoreDisplay.startsWith('-')
                    ? 'text-[var(--accent-outflow)]'
                    : 'text-[var(--accent-inflow)]'
                }
              >
                {liveReadouts.dxyZScoreDisplay}
              </span>
            </span>
          )}
          {activeTab === 'economic-calendar' && liveReadouts && (
            <span className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
              High-Impact · USD · EUR · JPY · GBP · TGA {liveReadouts.tgaDeltaDisplay}
            </span>
          )}
        </div>

        {/* Hairline Tab Strip */}
        <div
          role="tablist"
          aria-label="Live 24/7 order-flow and market bay views"
          className="no-scrollbar flex items-center gap-5 overflow-x-auto border-b border-[var(--border-hairline)] sm:gap-6"
        >
          {MARKET_BAY_TABS.map((tab) => {
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`tab-${tab.id}`}
                aria-selected={active}
                aria-controls={`panel-${tab.id}`}
                onClick={() => onTabChange(tab.id)}
                className={`relative -mb-px shrink-0 cursor-pointer whitespace-nowrap pb-2 text-[11.5px] font-medium transition-colors duration-150 sm:text-[12px] ${
                  active
                    ? 'border-b border-[var(--accent-macro)] text-[var(--text-primary)]'
                    : 'border-b border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Fixed-Height Responsive Bay Viewport (Zero Double Scrollbars) */}
        <div
          role="tabpanel"
          id={`panel-${currentTab.id}`}
          aria-labelledby={`tab-${currentTab.id}`}
          className="mt-3 h-[252px] min-h-[252px] w-full flex-1 overflow-hidden"
        >
          {activeTab === 'btc-gold-cvd' && (
            <CvdLiveChart cvdHistory={cvdHistory} />
          )}
          {activeTab === 'dxy-us10y' && <TradingViewMacroChart />}
          {activeTab === 'economic-calendar' && <TradingViewCalendar />}
        </div>
      </div>
    </section>
  );
};
