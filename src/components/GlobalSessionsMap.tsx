import React, { useEffect, useMemo, useState } from 'react';
import { useTheme } from '../context/ThemeContext';
import { getCanvasTheme } from '../theme/palettes';
import {
  computeDaylightFactor,
  computeGlobalSessionBadge,
  computeSolarLongitude,
  evaluateAllMarketHubs,
  projectGeoToSvg,
  WORLD_LAND_DOTS,
  WORLD_MAP_VIEWBOX_H,
  WORLD_MAP_VIEWBOX_W,
  type EvaluatedMarketHub,
} from '../utils/marketSessions';

function blendHex(nightHex: string, dayHex: string, factor: number): string {
  if (factor <= 0.01) return nightHex;
  if (factor >= 0.99) return dayHex;
  const parse = (h: string) => [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
  ];
  const [nr, ng, nb] = parse(nightHex);
  const [dr, dg, db] = parse(dayHex);
  const r = Math.round(nr + (dr - nr) * factor);
  const g = Math.round(ng + (dg - ng) * factor);
  const b = Math.round(nb + (db - nb) * factor);
  return `rgb(${r}, ${g}, ${b})`;
}

export const GlobalSessionsMap: React.FC = () => {
  const { theme } = useTheme();
  const palette = getCanvasTheme(theme);
  const [now, setNow] = useState<Date>(() => new Date());
  const [hoveredHubId, setHoveredHubId] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(new Date());
    }, 15_000);
    return () => window.clearInterval(id);
  }, []);

  const hubs = useMemo(() => evaluateAllMarketHubs(now), [now]);
  const sessionBadge = useMemo(() => computeGlobalSessionBadge(hubs), [hubs]);
  const sunLon = useMemo(() => computeSolarLongitude(now), [now]);

  const geoHubs = useMemo(
    () =>
      hubs
        .filter((h) => h.lat !== null && h.lon !== null)
        .map((h) => ({
          hub: h,
          pos: projectGeoToSvg(h.lat!, h.lon!),
        })),
    [hubs]
  );

  const hoveredEntry = useMemo(
    () => geoHubs.find((g) => g.hub.id === hoveredHubId) ?? null,
    [geoHubs, hoveredHubId]
  );

  const badgeToneClass =
    sessionBadge.tone === 'emerald'
      ? 'border-[var(--accent-inflow)]/35 bg-[var(--accent-inflow)]/10 text-[var(--accent-inflow)]'
      : sessionBadge.tone === 'gold'
        ? 'border-[var(--accent-macro)]/35 bg-[var(--accent-macro)]/10 text-[var(--accent-macro)]'
        : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]';

  const statusDotColor = (hub: EvaluatedMarketHub) => {
    if (hub.status === 'ALWAYS_OPEN') return palette.macro;
    if (hub.status === 'OPEN') return palette.inflow;
    return palette.outflow;
  };

  return (
    <div
      data-testid="global-sessions-map"
      className="flex flex-col bg-[var(--bg-app)] px-4 py-5 sm:px-6"
    >
      {/* Editorial Section Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="font-mono text-[10px] font-medium tracking-[0.14em] text-[var(--text-muted)] uppercase">
            AROUND THE WORLD
          </div>
          <h2 className="mt-1 text-[17px] font-medium tracking-[-0.015em] text-[var(--text-primary)]">
            Which markets are open right now
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
            {sessionBadge.openCount} / 12 EXCHANGES OPEN · +24/7 CRYPTO
          </span>
          <span
            data-testid="global-session-badge"
            className={`inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[10px] font-medium tracking-[0.06em] ${badgeToneClass}`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                sessionBadge.tone === 'emerald'
                  ? 'bg-[var(--accent-inflow)]'
                  : 'bg-[var(--accent-macro)]'
              }`}
              aria-hidden="true"
            />
            {sessionBadge.label}
          </span>
        </div>
      </div>

      {/* Zero-Dependency Dotted World Matrix SVG */}
      <div className="relative mt-4 w-full overflow-hidden border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
        <svg
          viewBox={`0 0 ${WORLD_MAP_VIEWBOX_W} ${WORLD_MAP_VIEWBOX_H}`}
          className="block h-[220px] w-full sm:h-[268px]"
          role="img"
          aria-label="Global stock, futures, and crypto market sessions map with live daylight swath"
        >
          {/* Subtle Equator & Prime Meridian Reference Hairlines */}
          <line
            x1={24}
            y1={projectGeoToSvg(0, 0).y}
            x2={WORLD_MAP_VIEWBOX_W - 24}
            y2={projectGeoToSvg(0, 0).y}
            stroke={palette.chartGrid}
            strokeWidth={0.75}
            strokeDasharray="3 5"
          />
          <line
            x1={projectGeoToSvg(0, 0).x}
            y1={18}
            x2={projectGeoToSvg(0, 0).x}
            y2={WORLD_MAP_VIEWBOX_H - 18}
            stroke={palette.chartGrid}
            strokeWidth={0.75}
            strokeDasharray="3 5"
          />

          {/* Landmass Dot Matrix (Dark: #232834 -> #1E6B8C | Light: #CBD5E1 -> #0284C7) */}
          <g aria-hidden="true">
            {WORLD_LAND_DOTS.map((dot) => {
              const factor = computeDaylightFactor(dot.lon, sunLon);
              const fill = blendHex(palette.mapNightDot, palette.mapSunlitDot, factor);
              return (
                <circle
                  key={`${dot.col}-${dot.row}`}
                  cx={dot.x}
                  cy={dot.y}
                  r={factor > 0.45 ? 2.55 : 2.3}
                  fill={fill}
                />
              );
            })}
          </g>

          {/* Exchange Pins */}
          <g>
            {geoHubs.map(({ hub, pos }) => {
              const isOpen = hub.status === 'OPEN';
              const isHovered = hoveredHubId === hub.id;
              const pinFill = isOpen ? palette.inflow : palette.outflow;

              return (
                <g
                  key={hub.id}
                  data-testid={`market-pin-${hub.id}`}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredHubId(hub.id)}
                  onMouseLeave={() =>
                    setHoveredHubId((prev) => (prev === hub.id ? null : prev))
                  }
                  onClick={() =>
                    setHoveredHubId((prev) => (prev === hub.id ? null : hub.id))
                  }
                  onFocus={() => setHoveredHubId(hub.id)}
                  onBlur={() =>
                    setHoveredHubId((prev) => (prev === hub.id ? null : prev))
                  }
                  tabIndex={0}
                  role="button"
                  aria-label={`${hub.name}: ${hub.status}, local time ${hub.localTime}, ${hub.timeUntilChange}`}
                >
                  {/* Generous invisible hit area */}
                  <circle cx={pos.x} cy={pos.y} r={12} fill="transparent" />

                  {/* Subtle translucent pulsing ring on OPEN hubs */}
                  {isOpen && (
                    <circle
                      cx={pos.x}
                      cy={pos.y}
                      r={isHovered ? 11 : 9}
                      fill={palette.inflowSoft}
                      stroke={palette.inflowStrong}
                      strokeWidth={1}
                    >
                      <animate
                        attributeName="r"
                        values="6.5;12;6.5"
                        dur="2.8s"
                        repeatCount="indefinite"
                      />
                      <animate
                        attributeName="opacity"
                        values="0.85;0.18;0.85"
                        dur="2.8s"
                        repeatCount="indefinite"
                      />
                    </circle>
                  )}

                  {/* Outer hover ring */}
                  {isHovered && (
                    <circle
                      cx={pos.x}
                      cy={pos.y}
                      r={7.5}
                      fill="none"
                      stroke={pinFill}
                      strokeWidth={1.1}
                      strokeOpacity={0.7}
                    />
                  )}

                  {/* Core Pin Dot */}
                  <circle
                    cx={pos.x}
                    cy={pos.y}
                    r={isHovered ? 4.6 : 3.8}
                    fill={pinFill}
                    fillOpacity={isOpen ? 1 : 0.78}
                    stroke={palette.bgSubtle}
                    strokeWidth={1.25}
                  />
                </g>
              );
            })}
          </g>
        </svg>

        {/* Bottom-left subtle solar legend */}
        <div className="pointer-events-none absolute bottom-2 left-3 flex items-center gap-3 font-mono text-[9.5px] text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: palette.mapSunlitDot }}
            />
            DAYLIGHT SWATH
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full bg-[var(--accent-inflow)]" />
            OPEN
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full bg-[var(--accent-outflow)]/80" />
            CLOSED
          </span>
        </div>

        {/* Dynamic Hover / Tap Tooltip */}
        {hoveredEntry && (
          <div
            data-testid="market-pin-tooltip"
            className="pointer-events-none absolute z-20 min-w-[190px] border border-[var(--border-strong)] bg-[var(--bg-surface)]/96 px-3 py-2 shadow-lg"
            style={{
              left:
                hoveredEntry.pos.x > WORLD_MAP_VIEWBOX_W * 0.65
                  ? `calc(${(hoveredEntry.pos.x / WORLD_MAP_VIEWBOX_W) * 100}% - 204px)`
                  : `calc(${(hoveredEntry.pos.x / WORLD_MAP_VIEWBOX_W) * 100}% + 14px)`,
              top:
                hoveredEntry.pos.y > WORLD_MAP_VIEWBOX_H * 0.65
                  ? `calc(${(hoveredEntry.pos.y / WORLD_MAP_VIEWBOX_H) * 100}% - 78px)`
                  : `calc(${(hoveredEntry.pos.y / WORLD_MAP_VIEWBOX_H) * 100}% - 10px)`,
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-medium text-[var(--text-primary)]">
                {hoveredEntry.hub.name}
              </span>
              <span
                className={`font-mono text-[9.5px] font-semibold ${
                  hoveredEntry.hub.status === 'OPEN'
                    ? 'text-[var(--accent-inflow)]'
                    : 'text-[var(--accent-outflow)]'
                }`}
              >
                {hoveredEntry.hub.status}
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
              <span>Local {hoveredEntry.hub.localTime}</span>
              <span className="text-[var(--accent-macro)]">{hoveredEntry.hub.timeUntilChange}</span>
            </div>
            <div className="mt-0.5 font-mono text-[9px] text-[var(--text-muted)]">
              {hoveredEntry.hub.sessionLabel}
            </div>
          </div>
        )}
      </div>

      {/* Compact Multi-Column Tabular Legend (All 13 Global Hubs) */}
      <div
        data-testid="global-sessions-legend"
        className="mt-3.5 grid grid-cols-2 gap-x-5 gap-y-1.5 sm:grid-cols-3 lg:grid-cols-4"
      >
        {hubs.map((hub) => {
          const isHovered = hoveredHubId === hub.id;
          const dotColor = statusDotColor(hub);
          const isAlways = hub.status === 'ALWAYS_OPEN';
          return (
            <div
              key={hub.id}
              data-testid={`session-legend-${hub.id}`}
              onMouseEnter={() => {
                if (hub.lat !== null) setHoveredHubId(hub.id);
              }}
              onMouseLeave={() => {
                if (hoveredHubId === hub.id) setHoveredHubId(null);
              }}
              title={`${hub.name} · ${hub.status === 'ALWAYS_OPEN' ? '24/7' : hub.status} · ${hub.timeUntilChange}`}
              className={`flex items-center justify-between gap-2 border-b border-[var(--border-hairline)]/60 py-1 text-[11px] transition-colors ${
                isHovered ? 'bg-[var(--bg-surface)] px-1.5 -mx-1.5' : ''
              }`}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span
                  className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: dotColor }}
                  aria-hidden="true"
                />
                <span
                  className={`truncate ${
                    hub.status === 'OPEN'
                      ? 'font-medium text-[var(--text-primary)]'
                      : isAlways
                        ? 'font-medium text-[var(--accent-macro)]'
                        : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {hub.name}
                </span>
              </span>

              {!isAlways && (
                <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[var(--text-muted)]">
                  {hub.localTime}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
