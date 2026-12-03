import React, { useState } from 'react';
import type { WhalePrintEvent, WhaleThresholds } from '../types/market';

interface LiveWhaleRibbonProps {
  prints: WhalePrintEvent[];
  thresholds: WhaleThresholds;
}

export function formatWhaleNotional(notionalUsd: number): string {
  const abs = Math.abs(notionalUsd);
  if (abs >= 1_000_000) {
    return `$${(abs / 1_000_000).toFixed(2)}M`;
  }
  if (abs >= 1_000) {
    return `$${Math.round(abs / 1_000)}K`;
  }
  return `$${Math.round(abs)}`;
}

export function formatWhalePrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '--';
  if (price >= 1_000) {
    return Math.round(price).toLocaleString('en-US');
  }
  if (price >= 10) {
    return price.toFixed(2);
  }
  return price.toFixed(3);
}

function formatPrintTime(ts: number): string {
  const dt = new Date(ts);
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  const ss = String(dt.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export const LiveWhaleRibbon: React.FC<LiveWhaleRibbonProps> = ({ prints, thresholds }) => {
  const [paused, setPaused] = useState(false);

  const visiblePrints = prints.slice(0, 12);
  const shouldMarquee = visiblePrints.length >= 4;

  const renderItem = (evt: WhalePrintEvent, keySuffix: string) => {
    const isBuy = evt.side === 'BUY';
    const sideColor = isBuy ? 'text-[var(--accent-inflow)]' : 'text-[var(--accent-outflow)]';
    return (
      <span
        key={`${evt.id}-${keySuffix}`}
        data-testid={keySuffix === 'a' ? 'whale-ribbon-item' : undefined}
        className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums"
      >
        <span className="text-[var(--text-muted)]">{formatPrintTime(evt.timestamp)}</span>
        <span className="font-semibold text-[var(--text-primary)]">{evt.displayTicker}</span>
        <span className={`font-medium ${sideColor}`}>
          {evt.side} {formatWhaleNotional(evt.notionalUsd)}
        </span>
        <span className="text-[var(--text-muted)]">@ {formatWhalePrice(evt.price)}</span>
        <span className="mx-2 text-[var(--border-strong)]" aria-hidden="true">
          ·
        </span>
      </span>
    );
  };

  return (
    <section
      aria-label="Live whale and block print tape"
      data-testid="live-whale-ribbon"
      data-paused={paused ? 'true' : 'false'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="num-tabular relative flex h-[32px] w-full shrink-0 items-center overflow-hidden border-y border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 select-none md:px-4"
    >
      {/* Left Fixed Tape Label */}
      <div className="z-10 flex shrink-0 items-center gap-2.5 bg-[var(--bg-subtle)] pr-2.5 sm:gap-3 sm:pr-3">
        <span className="font-mono text-[9.5px] font-semibold tracking-[0.1em] text-[var(--accent-macro)] uppercase sm:text-[10px] sm:tracking-[0.12em]">
          LIVE BLOCK TAPE
        </span>
        <span className="h-3.5 w-px bg-[var(--border-hairline)]" aria-hidden="true" />
      </div>

      {/* Rolling 12 Most Recent Live Prints or Honest Threshold Waiting Line */}
      <div className="relative min-w-0 flex-1 overflow-hidden">
        {visiblePrints.length === 0 ? (
          <div
            data-testid="whale-ribbon-empty"
            className="truncate font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]"
          >
            Awaiting live block prints · BTC ≥ {formatWhaleNotional(thresholds.crypto)} · GOLD ≥{' '}
            {formatWhaleNotional(thresholds.gold)} · EQ/BONDS ≥{' '}
            {formatWhaleNotional(thresholds.equitiesBonds)} · IND ≥{' '}
            {formatWhaleNotional(thresholds.indMetals)}
          </div>
        ) : shouldMarquee ? (
          <>
            <div className="whale-tape-track" data-paused={paused ? 'true' : 'false'}>
              <div className="inline-flex items-center">
                {visiblePrints.map((evt) => renderItem(evt, 'a'))}
              </div>
              <div className="inline-flex items-center" aria-hidden="true">
                {visiblePrints.map((evt) => renderItem(evt, 'b'))}
              </div>
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-4 bg-gradient-to-r from-[var(--bg-subtle)] to-transparent"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-[var(--bg-subtle)] to-transparent"
            />
          </>
        ) : (
          <div className="flex items-center overflow-hidden whitespace-nowrap">
            {visiblePrints.map((evt) => renderItem(evt, 'a'))}
          </div>
        )}
      </div>

      {/* Subtle Hover Pause Indicator when populated */}
      {visiblePrints.length > 0 && paused && (
        <span
          data-testid="whale-ribbon-paused-badge"
          className="ml-3 shrink-0 font-mono text-[9.5px] tracking-[0.1em] text-[var(--accent-macro)] uppercase"
        >
          PAUSED
        </span>
      )}
    </section>
  );
};
