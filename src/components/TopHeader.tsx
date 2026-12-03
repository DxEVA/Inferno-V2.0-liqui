import React from 'react';
import { Moon, Settings, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import type { MacroMetric, Timeframe } from '../types/liquidity';
import type { FreshnessTier } from '../types/market';
import { MorphIconToggle } from './MorphIconToggle';
import { OdometerNumber } from './OdometerNumber';

export type TerminalLens = 'global-flow' | 'crypto-flow' | 'inferno-desk';

interface TopHeaderProps {
  regimeLabel: string;
  macroStrip: MacroMetric[];
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  surgeEnabled: boolean;
  onOpenSettings: () => void;
  binanceFreshness: FreshnessTier;
  eulerpoolFreshness: FreshnessTier;
  activeLens: TerminalLens;
  onLensChange: (lens: TerminalLens) => void;
  tutorOpen: boolean;
  onToggleTutor: () => void;
}

const TIMEFRAMES: Timeframe[] = ['15M', '4H', '1D', '1W'];

export const TopHeader: React.FC<TopHeaderProps> = ({
  regimeLabel,
  macroStrip,
  timeframe,
  onTimeframeChange,
  surgeEnabled,
  onOpenSettings,
  binanceFreshness,
  eulerpoolFreshness,
  activeLens,
  onLensChange,
  tutorOpen,
  onToggleTutor,
}) => {
  const { theme, toggleTheme } = useTheme();

  const binanceDotClass =
    binanceFreshness === 'LIVE_TICK'
      ? 'bg-[var(--accent-inflow)]'
      : binanceFreshness === 'DEGRADED'
        ? 'bg-[var(--accent-outflow)]'
        : 'bg-[var(--accent-macro)]';

  const binanceLabel =
    binanceFreshness === 'DEGRADED' ? 'Binance DEGRADED' : 'Binance 1s';

  const eulerpoolDotClass =
    eulerpoolFreshness === 'DELAYED_15M'
      ? 'bg-[var(--accent-inflow)]'
      : eulerpoolFreshness === 'DEGRADED'
        ? 'bg-[var(--accent-outflow)]'
        : 'bg-[var(--accent-macro)]';

  const eulerpoolLabel =
    eulerpoolFreshness === 'DELAYED_15M'
      ? 'Eulerpool 15m'
      : eulerpoolFreshness === 'DEGRADED'
        ? 'Eulerpool DEGRADED'
        : 'Eulerpool BASELINE';

  return (
    <header className="w-full border-b border-[var(--border-hairline)] bg-[var(--bg-app)]">
      <div className="flex h-12 w-full items-center justify-between gap-1 px-3 md:h-14 md:px-4 2xl:gap-3">
        {/* Left: Wordmark + Lens Segmented Switch (md+) + Muted Gold Regime Text (md+) */}
        <div className="flex min-w-0 shrink-0 items-center gap-1.5 2xl:gap-2.5">
          <h1 className="whitespace-nowrap text-[11px] font-semibold tracking-[0.12em] text-[var(--text-primary)] md:text-[10.5px] md:tracking-[0.10em] 2xl:text-[12px] 2xl:tracking-[0.14em]">
            LIQUIDITY RADAR
          </h1>

          {/* Compact mobile live status dot */}
          <span
            className="inline-flex items-center gap-1 md:hidden"
            data-testid="mobile-live-dot"
            title={binanceLabel}
          >
            <span
              className={`h-2 w-2 rounded-full ${binanceDotClass}`}
              aria-hidden="true"
            />
          </span>

          {/* Surgical Lens Switch: [ GLOBAL FLOW ] | [ CRYPTO FLOW ] | [ INFERNO DESK ] (md+) */}
          <div
            className="hidden shrink-0 items-center gap-0.5 rounded-[var(--radius-panel)] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1 md:inline-flex"
            role="group"
            aria-label="Terminal lens selector"
            data-testid="lens-switcher"
          >
            <button
              type="button"
              onClick={() => onLensChange('global-flow')}
              aria-pressed={activeLens === 'global-flow'}
              data-testid="lens-global-flow"
              className={`cursor-pointer whitespace-nowrap rounded-[var(--radius-control)] px-2 py-0.5 font-mono text-[9.5px] tracking-[0.04em] transition-colors duration-[160ms] ease-[cubic-bezier(0.2,0,0,1)] 2xl:text-[10px] 2xl:tracking-[0.06em] ${
                activeLens === 'global-flow'
                  ? 'bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              GLOBAL FLOW
            </button>
            <button
              type="button"
              onClick={() => onLensChange('crypto-flow')}
              aria-pressed={activeLens === 'crypto-flow'}
              data-testid="lens-crypto-flow"
              className={`cursor-pointer whitespace-nowrap rounded-[var(--radius-control)] px-2 py-0.5 font-mono text-[9.5px] tracking-[0.04em] transition-colors duration-[160ms] ease-[cubic-bezier(0.2,0,0,1)] 2xl:text-[10px] 2xl:tracking-[0.06em] ${
                activeLens === 'crypto-flow'
                  ? 'bg-[var(--bg-surface)] font-medium text-[var(--accent-inflow)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              CRYPTO FLOW
            </button>
            <button
              type="button"
              onClick={() => onLensChange('inferno-desk')}
              aria-pressed={activeLens === 'inferno-desk'}
              data-testid="lens-inferno-desk"
              className={`cursor-pointer whitespace-nowrap rounded-[var(--radius-control)] px-2 py-0.5 font-mono text-[9.5px] tracking-[0.04em] transition-colors duration-[160ms] ease-[cubic-bezier(0.2,0,0,1)] 2xl:text-[10px] 2xl:tracking-[0.06em] ${
                activeLens === 'inferno-desk'
                  ? 'bg-[var(--bg-surface)] font-medium text-[var(--accent-macro)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              INFERNO DESK
            </button>
          </div>

          <span className="hidden h-3.5 w-px bg-[var(--border-hairline)] md:inline-block" aria-hidden="true" />
          <span
            title={regimeLabel}
            className="hidden max-w-[82px] truncate whitespace-nowrap text-[9.5px] font-medium tracking-[0.01em] text-[var(--accent-macro)] md:inline-block 2xl:max-w-none 2xl:text-[11px]"
            data-testid="regime-label"
          >
            {regimeLabel}
          </span>
        </div>

        {/* Center: Inline hairline-separated macro strip (xl+ preserves single 56px row) */}
        <div
          className="hidden items-center gap-1 xl:flex 2xl:gap-3"
          aria-label="Global macro liquidity strip"
        >
          {macroStrip.map((item, idx) => {
            const deltaColor =
              item.tone === 'inflow'
                ? 'text-[var(--accent-inflow)]'
                : item.tone === 'outflow'
                  ? 'text-[var(--accent-outflow)]'
                  : 'text-[var(--accent-macro)]';

            return (
              <React.Fragment key={item.id}>
                {idx > 0 && (
                  <span className="h-3.5 w-px bg-[var(--border-hairline)]" aria-hidden="true" />
                )}
                <div className="flex items-baseline gap-0.5 whitespace-nowrap 2xl:gap-1">
                  <span className="text-[9px] font-medium text-[var(--text-muted)] 2xl:text-[11px]">
                    {item.label}
                  </span>
                  <OdometerNumber
                    value={item.value}
                    className="text-[9px] font-medium text-[var(--text-primary)] 2xl:text-[11px]"
                  />
                  {item.id !== 'curve-10y2y' && (
                    <span className={`font-mono text-[9px] tabular-nums 2xl:text-[11px] ${deltaColor}`}>
                      ({item.delta})
                    </span>
                  )}
                </div>
              </React.Fragment>
            );
          })}
        </div>

        {/* Right: Feed dots (lg+), timeframe (md+), Theme toggle, Settings icon, and TUTOR (md+) */}
        <div className="flex shrink-0 items-center gap-1.5 md:gap-1 2xl:gap-2.5">
          <div
            className="hidden items-center gap-1 text-[9px] text-[var(--text-muted)] lg:flex 2xl:gap-1.5 2xl:text-[11px]"
            aria-label="Market data feed cadence"
          >
            <span
              className="inline-flex items-center gap-1 whitespace-nowrap"
              data-testid="binance-status"
              data-freshness={binanceFreshness}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${binanceDotClass}`}
                aria-hidden="true"
              />
              <span className="font-mono text-[9px] tabular-nums 2xl:text-[11px]">{binanceLabel}</span>
            </span>
            <span className="text-[var(--border-strong)]" aria-hidden="true">
              ·
            </span>
            <span
              className="inline-flex items-center gap-1 whitespace-nowrap"
              data-testid="eulerpool-status"
              data-freshness={eulerpoolFreshness}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${eulerpoolDotClass}`}
                aria-hidden="true"
              />
              <span className="font-mono text-[9px] tabular-nums 2xl:text-[11px]">{eulerpoolLabel}</span>
            </span>
          </div>

          <span className="hidden h-3.5 w-px bg-[var(--border-hairline)] lg:inline-block" aria-hidden="true" />

          <div
            className="hidden items-center gap-0.5 rounded-[var(--radius-panel)] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1 md:inline-flex"
            role="group"
            aria-label="Timeframe selector"
          >
            {TIMEFRAMES.map((tf) => {
              const active = tf === timeframe;
              return (
                <button
                  key={tf}
                  type="button"
                  onClick={() => onTimeframeChange(tf)}
                  aria-pressed={active}
                  className={`num-tabular cursor-pointer whitespace-nowrap rounded-[var(--radius-control)] px-1.5 py-0.5 font-mono text-[9.5px] transition-colors duration-[160ms] ease-[cubic-bezier(0.2,0,0,1)] 2xl:text-[11px] ${
                    active
                      ? 'bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tf}
                </button>
              );
            })}
          </div>

          {/* Minimalist Sun / Moon Theme Toggle with 180ms Blur-Scale Morph */}
          <button
            type="button"
            onClick={toggleTheme}
            data-testid="theme-toggle-btn"
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] md:h-7 md:w-7"
          >
            <MorphIconToggle
              active={theme === 'light'}
              sizeClassName="h-3.5 w-3.5"
              primary={<Sun className="h-3.5 w-3.5" strokeWidth={1.75} />}
              secondary={<Moon className="h-3.5 w-3.5" strokeWidth={1.75} />}
            />
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open simulation and display settings"
            title={surgeEnabled ? 'Settings (Flow Surge Active)' : 'Settings'}
            className={`relative inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-control)] border transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] md:h-7 md:w-7 ${
              surgeEnabled
                ? 'border-[var(--accent-macro)]/50 bg-[var(--bg-surface)] text-[var(--accent-macro)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Settings className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={onToggleTutor}
            aria-pressed={tutorOpen}
            aria-label="Toggle quantitative tutor drawer"
            data-testid="tutor-drawer-trigger"
            className={`hidden h-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-control)] border px-2 font-mono text-[9.5px] tracking-[0.06em] transition-colors duration-[140ms] ease-[cubic-bezier(0.2,0,0,1)] md:inline-flex 2xl:text-[10px] 2xl:tracking-[0.08em] ${
              tutorOpen
                ? 'border-[var(--accent-macro)]/50 bg-[var(--bg-surface)] text-[var(--accent-macro)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-app)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
            }`}
          >
            TUTOR
          </button>
        </div>
      </div>

      {/* Responsive secondary macro sub-strip (36px on mobile < 768px; hidden on xl+ so desktop stays strictly 56px single-row) */}
      <div
        data-testid="mobile-macro-substrip"
        className="no-scrollbar flex h-9 items-center gap-3 overflow-x-auto whitespace-nowrap border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 md:h-auto md:gap-4 md:bg-[var(--bg-app)] md:px-4 md:py-2 xl:hidden"
      >
        {macroStrip.map((item, idx) => {
          const deltaColor =
            item.tone === 'inflow'
              ? 'text-[var(--accent-inflow)]'
              : item.tone === 'outflow'
                ? 'text-[var(--accent-outflow)]'
                : 'text-[var(--accent-macro)]';
          return (
            <React.Fragment key={item.id}>
              {idx > 0 && (
                <span className="h-3 w-px shrink-0 bg-[var(--border-hairline)]" aria-hidden="true" />
              )}
              <div className="flex shrink-0 items-baseline gap-1.5 whitespace-nowrap">
                <span className="text-[10.5px] text-[var(--text-muted)] md:text-[11px]">{item.label}</span>
                <span className="font-mono text-[10.5px] tabular-nums text-[var(--text-primary)] md:text-[11px]">
                  {item.value}
                </span>
                {item.id !== 'curve-10y2y' && (
                  <span className={`font-mono text-[10.5px] tabular-nums md:text-[11px] ${deltaColor}`}>
                    ({item.delta})
                  </span>
                )}
              </div>
            </React.Fragment>
          );
        })}

        {/* Stage / Regime tag inline at the end of mobile sub-strip */}
        <span className="h-3 w-px shrink-0 bg-[var(--border-hairline)] md:hidden" aria-hidden="true" />
        <span className="shrink-0 font-mono text-[10.5px] font-medium text-[var(--accent-macro)] md:hidden">
          {regimeLabel}
        </span>
      </div>
    </header>
  );
};
