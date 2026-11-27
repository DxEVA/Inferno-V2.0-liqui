import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from '../context/ThemeContext';
import type {
  CoinFlowSnapshot,
  CryptoFlowWindow,
  SectorFlowSnapshot,
} from '../services/cryptoSectorFlow';
import { formatCryptoPrice } from '../services/cryptoUniverse';
import {
  formatFlowUsd,
  getTreemapTextColor,
  interpolateTreemapColor,
  squarifyLayout,
} from '../utils/cryptoFlowLayout';

type TreemapColorMode = 'pctChange' | 'netFlowPct';

interface CryptoSectorTreemapProps {
  sectors: SectorFlowSnapshot[];
  activeWindow: CryptoFlowWindow;
  onSelectSymbol: (symbol: string) => void;
}

interface HoveredTileInfo {
  coin: CoinFlowSnapshot;
  sectorName: string;
  tradedUSD: number;
  netFlowUSD: number;
  pctChange: number;
  netFlowPct: number;
  x: number;
  y: number;
}

export const CryptoSectorTreemap: React.FC<CryptoSectorTreemapProps> = ({
  sectors,
  activeWindow,
  onSelectSymbol,
}) => {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 1360, h: 338 });
  const [colorMode, setColorMode] = useState<TreemapColorMode>('pctChange');
  const [hoveredTile, setHoveredTile] = useState<HoveredTileInfo | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let rafId = 0;
    const measure = () => {
      if (!el) return;
      const w = Math.max(300, Math.round(el.clientWidth));
      const h = Math.max(300, Math.round(el.clientHeight));
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();

    const ro = new ResizeObserver(() => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        measure();
      });
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  // Deterministic 2-level squarified treemap: 9 Sector Blocks -> Coin Tiles inside each sector
  const sectorLayout = useMemo(() => {
    const sectorInputs = sectors.map((sector) => {
      const m = sector.windows[activeWindow];
      const weight = Math.pow(Math.max(1, m.tradedUSD), 0.65);
      return { id: sector.id, value: weight, data: sector };
    });

    const outerRects = squarifyLayout(sectorInputs, 0, 0, size.w, size.h);
    const sectorGap = 4;
    const headerH = 20;
    const tileGap = 2;

    return outerRects.map((sr) => {
      const innerX = sr.x + sectorGap * 0.5;
      const innerY = sr.y + sectorGap * 0.5;
      const innerW = Math.max(0, sr.width - sectorGap);
      const innerH = Math.max(0, sr.height - sectorGap);

      const tileAreaX = innerX + 3;
      const tileAreaY = innerY + headerH;
      const tileAreaW = Math.max(0, innerW - 6);
      const tileAreaH = Math.max(0, innerH - headerH - 3);

      const coinInputs = sr.data.coins.map((coin) => ({
        id: coin.symbol,
        value: Math.max(1, coin.windows[activeWindow].tradedUSD),
        data: coin,
      }));

      const rawTiles = squarifyLayout(coinInputs, tileAreaX, tileAreaY, tileAreaW, tileAreaH);
      const tiles = rawTiles.map((tr) => ({
        ...tr,
        drawX: tr.x + tileGap * 0.5,
        drawY: tr.y + tileGap * 0.5,
        drawW: Math.max(0, tr.width - tileGap),
        drawH: Math.max(0, tr.height - tileGap),
      }));

      return {
        sector: sr.data,
        x: innerX,
        y: innerY,
        w: innerW,
        h: innerH,
        tiles,
      };
    });
  }, [sectors, activeWindow, size.w, size.h]);

  // Leaders (Top 2) and Laggards (Bottom 2) by active metric
  const { leaders, laggards } = useMemo(() => {
    const ranked = [...sectors].sort((a, b) => {
      const ma = a.windows[activeWindow];
      const mb = b.windows[activeWindow];
      const va = colorMode === 'pctChange' ? ma.weightedPctChange : ma.netFlowPct;
      const vb = colorMode === 'pctChange' ? mb.weightedPctChange : mb.netFlowPct;
      return vb - va;
    });
    return {
      leaders: ranked.slice(0, 2),
      laggards: ranked.slice(-2).reverse(),
    };
  }, [sectors, activeWindow, colorMode]);

  const maxAbsScale = colorMode === 'pctChange' ? 4 : 15;
  const legendGradient =
    theme === 'light'
      ? 'linear-gradient(90deg, #E11D48 0%, #FB7185 28%, #E9EDF3 50%, #34D399 72%, #059669 100%)'
      : 'linear-gradient(90deg, #E11D48 0%, #881337 28%, #181C24 50%, #065F46 72%, #10B981 100%)';

  return (
    <section
      aria-label="Where money moved by crypto sector treemap"
      data-testid="crypto-sector-treemap"
      className="flex min-h-[420px] w-full flex-col border-t border-[var(--border-hairline)] bg-[var(--bg-app)]"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5 sm:px-5">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-[13.5px] font-medium tracking-[-0.01em] text-[var(--text-primary)]">
            Where money moved by sector
          </h2>
          <span className="font-mono text-[10px] tracking-[0.06em] text-[var(--text-muted)] uppercase">
            · Sector map
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Legend */}
          <div className="hidden items-center gap-2 font-mono text-[10px] tabular-nums text-[var(--text-muted)] md:flex">
            <span>Size = money traded (USDT)</span>
            <span aria-hidden="true">·</span>
            <span className="text-[var(--accent-outflow)]">-{maxAbsScale}%</span>
            <span
              className="inline-block h-2 w-24 rounded-[2px] border border-[var(--border-hairline)]"
              style={{ background: legendGradient }}
              aria-hidden="true"
            />
            <span className="text-[var(--accent-inflow)]">+{maxAbsScale}%</span>
          </div>

          {/* Metric Toggle (% Change | Net Flow %) */}
          <div
            className="inline-flex items-center border border-[var(--border-hairline)] bg-[var(--bg-app)] p-0.5"
            role="group"
            aria-label="Treemap color metric"
            data-testid="treemap-mode-toggle"
          >
            <button
              type="button"
              onClick={() => setColorMode('pctChange')}
              aria-pressed={colorMode === 'pctChange'}
              data-testid="treemap-mode-pct"
              className={`cursor-pointer whitespace-nowrap px-2 py-0.5 font-mono text-[9.5px] tracking-[0.03em] transition-colors ${
                colorMode === 'pctChange'
                  ? 'bg-[var(--border-hairline)] font-medium text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              % Change
            </button>
            <button
              type="button"
              onClick={() => setColorMode('netFlowPct')}
              aria-pressed={colorMode === 'netFlowPct'}
              data-testid="treemap-mode-netflow"
              className={`cursor-pointer whitespace-nowrap px-2 py-0.5 font-mono text-[9.5px] tracking-[0.03em] transition-colors ${
                colorMode === 'netFlowPct'
                  ? 'bg-[var(--border-hairline)] font-medium text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              Net Flow %
            </button>
          </div>
        </div>
      </div>

      {/* Squarified Treemap Stage */}
      <div className="relative flex-1 px-3 py-3 sm:px-4">
        <div
          ref={containerRef}
          data-testid="treemap-stage"
          className="relative h-[380px] w-full select-none lg:h-[338px]"
          onMouseLeave={() => setHoveredTile(null)}
        >
          {sectorLayout.map((block) => {
            const sm = block.sector.windows[activeWindow];
            const sectorMetric =
              colorMode === 'pctChange' ? sm.weightedPctChange : sm.netFlowPct;
            const sectorMetricStr = `${sectorMetric >= 0 ? '+' : ''}${sectorMetric.toFixed(2)}%`;

            return (
              <div
                key={block.sector.id}
                data-testid={`treemap-sector-${block.sector.id}`}
                className="absolute overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                style={{
                  left: `${block.x}px`,
                  top: `${block.y}px`,
                  width: `${block.w}px`,
                  height: `${block.h}px`,
                }}
              >
                {/* Sector Block Header */}
                <div className="flex h-[20px] items-center justify-between gap-1 px-1.5 font-mono text-[9.5px] tabular-nums">
                  <span className="truncate font-sans text-[10px] font-medium text-[var(--text-primary)]">
                    {block.w >= 110 ? block.sector.name : block.sector.shortName}
                  </span>
                  {block.w >= 86 && (
                    <span
                      className={`shrink-0 ${
                        sectorMetric >= 0
                          ? 'text-[var(--accent-inflow)]'
                          : 'text-[var(--accent-outflow)]'
                      }`}
                    >
                      {sectorMetricStr}
                    </span>
                  )}
                </div>

                {/* Coin Tiles */}
                {block.tiles.map((tile) => {
                  const coin = tile.data;
                  const cm = coin.windows[activeWindow];
                  const netFlowPct =
                    cm.tradedUSD > 0
                      ? Number(((cm.netFlowUSD / cm.tradedUSD) * 100).toFixed(2))
                      : 0;
                  const activeVal = colorMode === 'pctChange' ? cm.pctChange : netFlowPct;
                  const bg = interpolateTreemapColor(activeVal, maxAbsScale, theme);
                  const textColors = getTreemapTextColor(activeVal, maxAbsScale, theme);

                  // Suppress text cleanly inside tiles smaller than 48px x 28px to prevent mobile overlaps
                  const showBoth = tile.drawW >= 54 && tile.drawH >= 36;
                  const showTickerOnly = !showBoth && tile.drawW >= 48 && tile.drawH >= 28;
                  const valText = `${activeVal >= 0 ? '+' : ''}${activeVal.toFixed(1)}%`;

                  return (
                    <button
                      key={coin.symbol}
                      type="button"
                      data-testid={`treemap-tile-${coin.symbol}`}
                      onClick={() => onSelectSymbol(coin.symbol)}
                      onMouseEnter={(e) => {
                        const stageRect = containerRef.current?.getBoundingClientRect();
                        if (!stageRect) return;
                        const rx = e.clientX - stageRect.left;
                        const ry = e.clientY - stageRect.top;
                        setHoveredTile({
                          coin,
                          sectorName: block.sector.name,
                          tradedUSD: cm.tradedUSD,
                          netFlowUSD: cm.netFlowUSD,
                          pctChange: cm.pctChange,
                          netFlowPct,
                          x: Math.min(stageRect.width - 236, Math.max(8, rx + 12)),
                          y: Math.min(stageRect.height - 134, Math.max(8, ry - 12)),
                        });
                      }}
                      onMouseMove={(e) => {
                        const stageRect = containerRef.current?.getBoundingClientRect();
                        if (!stageRect) return;
                        const rx = e.clientX - stageRect.left;
                        const ry = e.clientY - stageRect.top;
                        setHoveredTile((prev) =>
                          prev && prev.coin.symbol === coin.symbol
                            ? {
                                ...prev,
                                x: Math.min(stageRect.width - 236, Math.max(8, rx + 12)),
                                y: Math.min(stageRect.height - 134, Math.max(8, ry - 12)),
                              }
                            : prev
                        );
                      }}
                      aria-label={`${coin.ticker} (${block.sector.name}): ${valText}, traded ${formatFlowUsd(cm.tradedUSD, false)}`}
                      className="absolute flex cursor-pointer flex-col items-center justify-center overflow-hidden rounded-[3px] border border-[var(--bg-app)]/75 px-0.5 text-center transition-[filter] duration-150 hover:brightness-110 focus-visible:z-10 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--accent-macro)]"
                      style={{
                        left: `${tile.drawX - block.x}px`,
                        top: `${tile.drawY - block.y}px`,
                        width: `${tile.drawW}px`,
                        height: `${tile.drawH}px`,
                        backgroundColor: bg,
                      }}
                    >
                      {showBoth && (
                        <>
                          <span
                            className="truncate font-mono font-semibold leading-tight"
                            style={{
                              color: textColors.primary,
                              fontSize: tile.drawW >= 95 && tile.drawH >= 54 ? '12.5px' : '10px',
                            }}
                          >
                            {coin.ticker}
                          </span>
                          <span
                            className="truncate font-mono leading-tight tabular-nums"
                            style={{
                              color: textColors.secondary,
                              fontSize: tile.drawW >= 95 && tile.drawH >= 54 ? '10.5px' : '9px',
                            }}
                          >
                            {valText}
                          </span>
                        </>
                      )}
                      {showTickerOnly && (
                        <span
                          className="truncate font-mono text-[9px] font-medium leading-none"
                          style={{ color: textColors.primary }}
                        >
                          {coin.ticker}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}

          {/* Rich Hover Tooltip */}
          {hoveredTile && (
            <div
              data-testid="treemap-tile-tooltip"
              className="pointer-events-none absolute z-30 w-[228px] border border-[var(--border-strong)] bg-[var(--bg-surface)]/96 px-3 py-2 font-mono text-[10px] tabular-nums shadow-2xl"
              style={{ left: hoveredTile.x, top: hoveredTile.y }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans text-[11.5px] font-semibold text-[var(--text-primary)]">
                  {hoveredTile.coin.ticker}
                </span>
                <span className="text-[9.5px] text-[var(--text-muted)]">{hoveredTile.sectorName}</span>
              </div>
              <div className="mt-1.5 space-y-0.5 border-t border-[var(--border-hairline)] pt-1.5">
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Price</span>
                  <span className="text-[var(--text-primary)]">
                    {formatCryptoPrice(hoveredTile.coin.price)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Traded USD</span>
                  <span className="text-[var(--text-primary)]">
                    {formatFlowUsd(hoveredTile.tradedUSD, false)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Net Taker Flow</span>
                  <span
                    className={
                      hoveredTile.netFlowUSD >= 0
                        ? 'text-[var(--accent-inflow)]'
                        : 'text-[var(--accent-outflow)]'
                    }
                  >
                    {formatFlowUsd(hoveredTile.netFlowUSD, true)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">% Change</span>
                  <span
                    className={
                      hoveredTile.pctChange >= 0
                        ? 'text-[var(--accent-inflow)]'
                        : 'text-[var(--accent-outflow)]'
                    }
                  >
                    {hoveredTile.pctChange >= 0 ? '+' : ''}
                    {hoveredTile.pctChange.toFixed(2)}%
                  </span>
                </div>
              </div>
              <div className="mt-1.5 border-t border-[var(--border-hairline)]/70 pt-1 text-[8.5px] text-[var(--accent-macro)]">
                Click tile to load {hoveredTile.coin.symbol} on Inferno Desk
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Leaders / Laggards Summary Bar */}
      <div
        data-testid="treemap-summary-bar"
        className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 font-mono text-[10.5px] tabular-nums sm:px-5"
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-[var(--accent-inflow)]">
            ↗ Leaders:{' '}
            {leaders.map((s, idx) => {
              const v =
                colorMode === 'pctChange'
                  ? s.windows[activeWindow].weightedPctChange
                  : s.windows[activeWindow].netFlowPct;
              return (
                <React.Fragment key={s.id}>
                  {idx > 0 && <span className="text-[var(--text-muted)]">, </span>}
                  <span className="text-[var(--text-primary)]">{s.name}</span>{' '}
                  <span>
                    ({v >= 0 ? '+' : ''}
                    {v.toFixed(2)}%)
                  </span>
                </React.Fragment>
              );
            })}
          </span>

          <span className="text-[var(--border-strong)]" aria-hidden="true">
            ·
          </span>

          <span className="text-[var(--accent-outflow)]">
            ↘ Laggards:{' '}
            {laggards.map((s, idx) => {
              const v =
                colorMode === 'pctChange'
                  ? s.windows[activeWindow].weightedPctChange
                  : s.windows[activeWindow].netFlowPct;
              return (
                <React.Fragment key={s.id}>
                  {idx > 0 && <span className="text-[var(--text-muted)]">, </span>}
                  <span className="text-[var(--text-primary)]">{s.name}</span>{' '}
                  <span>
                    ({v >= 0 ? '+' : ''}
                    {v.toFixed(2)}%)
                  </span>
                </React.Fragment>
              );
            })}
          </span>
        </div>

        <span className="text-[9.5px] text-[var(--text-muted)]">
          9 Sectors · Tap any asset to execute on Inferno Desk
        </span>
      </div>
    </section>
  );
};
