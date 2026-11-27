import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { getCanvasTheme } from '../theme/palettes';
import type { FastestMoverItem } from '../services/cryptoSectorFlow';
import { computePackedBubbles, formatFlowUsd } from '../utils/cryptoFlowLayout';

interface FastestMoversPanelProps {
  fastestInflows: FastestMoverItem[];
  fastestOutflows: FastestMoverItem[];
  onSelectSymbol: (symbol: string) => void;
}

interface BubbleClusterProps {
  title: string;
  directionIcon: '↗' | '↘';
  tone: 'inflow' | 'outflow';
  items: FastestMoverItem[];
  onSelectSymbol: (symbol: string) => void;
}

const BubbleCluster: React.FC<BubbleClusterProps> = ({
  title,
  directionIcon,
  tone,
  items,
  onSelectSymbol,
}) => {
  const { theme } = useTheme();
  const palette = getCanvasTheme(theme);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 280, h: 190 });

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    let rafId = 0;
    const measure = () => {
      if (!el) return;
      const rawW = el.clientWidth;
      const rawH = el.clientHeight;
      const w = rawW > 0 ? Math.max(220, Math.round(rawW)) : 280;
      const h = rawH > 0 ? Math.max(190, Math.round(rawH)) : 190;
      setBox((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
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

  const packed = useMemo(() => {
    const inputs = items.slice(0, 5).map((item) => ({
      id: item.symbol,
      magnitude: Math.max(1, Math.abs(item.velocityUsdPerMin)),
      data: item,
    }));
    return computePackedBubbles(inputs, box.w, box.h, 8);
  }, [items, box.w, box.h]);

  const isInflow = tone === 'inflow';
  const accentText = isInflow ? 'text-[var(--accent-inflow)]' : 'text-[var(--accent-outflow)]';
  const circleFill = isInflow ? palette.inflowSoft : palette.outflowSoft;
  const circleBorder = isInflow ? palette.inflow : palette.outflow;

  return (
    <div className="flex min-h-0 flex-1 flex-col px-4 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className={`font-mono text-[10.5px] font-medium tracking-[0.04em] ${accentText}`}>
          {directionIcon} {title}
        </span>
        <span className="font-mono text-[9.5px] tabular-nums text-[var(--text-muted)]">
          60s USD/min
        </span>
      </div>

      <div
        ref={stageRef}
        data-testid={`fastest-movers-${tone}`}
        className="relative mt-1 min-h-[190px] w-full flex-1 overflow-hidden"
      >
        {packed.length === 0 ? (
          <div className="flex h-full items-center justify-center font-mono text-[10px] text-[var(--text-muted)]">
            Measuring 60s taker acceleration...
          </div>
        ) : (
          packed.map((node) => {
            const item = node.data;
            const d = node.r * 2;
            const pctStr = `${item.pctChange >= 0 ? '+' : ''}${item.pctChange.toFixed(1)}%`;
            const velStr = `${formatFlowUsd(item.velocityUsdPerMin, true)}/m`;

            return (
              <button
                key={node.id}
                type="button"
                data-testid={`mover-bubble-${item.symbol}`}
                onClick={() => onSelectSymbol(item.symbol)}
                title={`${item.ticker} (${item.sectorName}) · ${velStr} · ${pctStr} · Click to open Inferno Desk`}
                className="group absolute left-0 top-0 flex cursor-pointer flex-col items-center justify-center rounded-full text-center focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--accent-macro)]"
                style={{
                  width: `${d}px`,
                  height: `${d}px`,
                  transform: `translate3d(${(node.x - node.r).toFixed(1)}px, ${(node.y - node.r).toFixed(1)}px, 0)`,
                  backgroundColor: circleFill,
                  border: `1px solid ${item.isSurging ? palette.macro : circleBorder}`,
                  transition:
                    'transform 160ms cubic-bezier(0.22, 1, 0.36, 1), width 160ms cubic-bezier(0.22, 1, 0.36, 1), height 160ms cubic-bezier(0.22, 1, 0.36, 1), background-color 150ms ease',
                }}
              >
                <span
                  className="font-mono font-semibold leading-tight tracking-[0.02em] text-[var(--text-primary)]"
                  style={{ fontSize: node.r >= 36 ? '11.5px' : '10px' }}
                >
                  {item.ticker}
                </span>
                <span
                  className={`font-mono leading-tight tabular-nums ${accentText}`}
                  style={{ fontSize: node.r >= 36 ? '10px' : '9px' }}
                >
                  {pctStr}
                </span>
                {node.r >= 40 && (
                  <span className="mt-0.5 font-mono text-[8.5px] leading-none tabular-nums text-[var(--text-secondary)]">
                    {velStr}
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};

export const FastestMoversPanel: React.FC<FastestMoversPanelProps> = ({
  fastestInflows,
  fastestOutflows,
  onSelectSymbol,
}) => {
  const [infoOpen, setInfoOpen] = useState(false);

  const topIn = fastestInflows[0];
  const topOut = fastestOutflows[0];

  return (
    <div
      data-testid="fastest-movers-panel"
      className="flex min-h-[480px] flex-col justify-between bg-[var(--bg-app)] lg:min-h-[500px]"
    >
      {/* Header */}
      <div className="relative flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2">
        <h2 className="text-[13px] font-medium tracking-[-0.01em] text-[var(--text-primary)]">
          Fastest movers
        </h2>

        <button
          type="button"
          onClick={() => setInfoOpen((prev) => !prev)}
          onMouseEnter={() => setInfoOpen(true)}
          onMouseLeave={() => setInfoOpen(false)}
          aria-label="Fastest movers ranking methodology"
          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
        >
          <Info className="h-3.5 w-3.5" />
        </button>

        {infoOpen && (
          <div className="pointer-events-none absolute top-full right-3 z-30 mt-1 w-[225px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[9.5px] leading-snug text-[var(--text-secondary)] shadow-xl">
            Ranked by real-time 60s net taker USD velocity. Circle radius scales smoothly with
            acceleration. Click any bubble to inspect on Inferno Desk.
          </div>
        )}
      </div>

      {/* Responsive Bubble Clusters: 1 col mobile, 2 cols tablet (sm), 1 col vertical stack desktop (lg) */}
      <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-[var(--border-hairline)] sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-1 lg:divide-x-0 lg:divide-y">
        <BubbleCluster
          title="Fastest inflows"
          directionIcon="↗"
          tone="inflow"
          items={fastestInflows}
          onSelectSymbol={onSelectSymbol}
        />
        <BubbleCluster
          title="Fastest outflows"
          directionIcon="↘"
          tone="outflow"
          items={fastestOutflows}
          onSelectSymbol={onSelectSymbol}
        />
      </div>

      {/* Compact Bottom Footer */}
      <div
        data-testid="fastest-movers-footer"
        className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 font-mono text-[9.5px] tabular-nums text-[var(--text-muted)]"
      >
        <div className="truncate">
          Fastest in:{' '}
          <span className="text-[var(--accent-inflow)]">
            {topIn ? topIn.ticker : '--'}
          </span>{' '}
          · out:{' '}
          <span className="text-[var(--accent-outflow)]">
            {topOut ? topOut.ticker : '--'}
          </span>
        </div>
        <span className="text-[var(--text-muted)]/85">Basis: Live 1s Binance taker flow</span>
      </div>
    </div>
  );
};
