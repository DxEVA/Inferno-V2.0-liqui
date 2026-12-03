import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTheme } from '../context/ThemeContext';
import { getCanvasTheme, type ThemeMode } from '../theme/palettes';
import type {
  CoinFlowSnapshot,
  CryptoFlowWindow,
  CryptoSectorFlowSnapshot,
  CryptoSectorId,
  CryptoSectorImpulse,
  SectorFlowSnapshot,
} from '../services/cryptoSectorFlow';
import { formatCryptoPrice } from '../services/cryptoUniverse';
import { formatFlowUsd } from '../utils/cryptoFlowLayout';

export interface CryptoSectorFlowCanvasHandle {
  pushImpulse: (impulse: CryptoSectorImpulse) => void;
}

interface CryptoSectorFlowCanvasProps {
  snapshot: CryptoSectorFlowSnapshot;
  activeWindow: CryptoFlowWindow;
  onWindowChange: (win: CryptoFlowWindow) => void;
  onSelectSymbol: (symbol: string) => void;
}

const WINDOW_OPTIONS: ReadonlyArray<{ id: CryptoFlowWindow; label: string }> = [
  { id: '5M', label: '5M' },
  { id: '15M', label: '15M' },
  { id: '1H', label: '1H' },
  { id: 'UTC_DAY', label: 'UTC DAY' },
];

interface HitRegion {
  kind: 'sector' | 'coin';
  id: string; // sectorId or symbol
  side?: 'inflow' | 'outflow';
  x: number;
  y: number;
  w: number;
  h: number;
  sector?: SectorFlowSnapshot;
  coin?: CoinFlowSnapshot;
}

interface FlowParticle {
  t: number; // 0..1 along bezier
  speed: number; // progress per second
  stage: 'left' | 'right';
  sectorId: CryptoSectorId;
  coinSymbol?: string;
  polarity: 'inflow' | 'outflow';
  goldSpark: boolean;
  size: number;
  offset: number; // perpendicular jitter in px
}

interface HoverTooltipState {
  kind: 'sector' | 'coin';
  id: string;
  title: string;
  subtitle: string;
  buyUSD: number;
  sellUSD: number;
  netFlowUSD: number;
  intensity10sUSD: number;
  intensityRatio: number;
  isSurging: boolean;
  price?: number;
  x: number;
  y: number;
}

function cubicBezierPoint(
  t: number,
  x0: number,
  y0: number,
  cx1: number,
  cy1: number,
  cx2: number,
  cy2: number,
  x1: number,
  y1: number
): { x: number; y: number } {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * x0 + 3 * uu * t * cx1 + 3 * u * tt * cx2 + ttt * x1,
    y: uuu * y0 + 3 * uu * t * cy1 + 3 * u * tt * cy2 + ttt * y1,
  };
}

export const CryptoSectorFlowCanvas = forwardRef<
  CryptoSectorFlowCanvasHandle,
  CryptoSectorFlowCanvasProps
>(({ snapshot, activeWindow, onWindowChange, onSelectSymbol }, ref) => {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const themeRef = useRef<ThemeMode>(theme);
  themeRef.current = theme;
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const windowRef = useRef(activeWindow);
  windowRef.current = activeWindow;

  const hitRegionsRef = useRef<HitRegion[]>([]);
  const hoveredRef = useRef<{ kind: 'sector' | 'coin'; id: string } | null>(null);
  const [tooltip, setTooltip] = useState<HoverTooltipState | null>(null);
  const [cursorPointer, setCursorPointer] = useState(false);

  // Live imperative particles & sector impulse boost map (updated outside React at 60fps)
  const particlesRef = useRef<FlowParticle[]>([]);
  const sectorBoostRef = useRef<Map<CryptoSectorId, { boost: number; surgeUntil: number }>>(
    new Map()
  );

  useImperativeHandle(ref, () => ({
    pushImpulse(impulse: CryptoSectorImpulse) {
      const now = performance.now();
      const prev = sectorBoostRef.current.get(impulse.sectorId);
      const added = Math.min(2.2, Math.log10(Math.max(10, impulse.tradedUSD)) * 0.25);
      sectorBoostRef.current.set(impulse.sectorId, {
        boost: Math.min(3.0, (prev?.boost ?? 0) * 0.7 + added),
        surgeUntil: impulse.isSurging ? now + 3500 : prev?.surgeUntil ?? 0,
      });

      // Emit immediate spark particles along the active sector's ribbon
      if (impulse.isSurging || impulse.tradedUSD >= 15_000) {
        const polarity: 'inflow' | 'outflow' = impulse.netFlowUSD >= 0 ? 'inflow' : 'outflow';
        const burstCount = impulse.isSurging ? 4 : 1;
        for (let i = 0; i < burstCount; i++) {
          if (particlesRef.current.length > 260) {
            particlesRef.current.shift();
          }
          particlesRef.current.push({
            t: Math.random() * 0.08,
            speed: impulse.isSurging ? 0.55 + Math.random() * 0.35 : 0.34 + Math.random() * 0.22,
            stage: 'left',
            sectorId: impulse.sectorId,
            polarity,
            goldSpark: impulse.isSurging,
            size: impulse.isSurging ? 2.6 : 1.9,
            offset: (Math.random() - 0.5) * 6,
          });
        }
      }
    },
  }));

  // Seed initial ambient flow particles once
  useEffect(() => {
    const initial: FlowParticle[] = [];
    const sectorIds: CryptoSectorId[] = [
      'layer-1',
      'defi',
      'ai-compute',
      'memes',
      'layer-2',
      'infra-oracle',
      'rwa-gold',
      'payments',
      'gaming',
    ];
    for (const sid of sectorIds) {
      for (const polarity of ['inflow', 'outflow'] as const) {
        for (let i = 0; i < 4; i++) {
          initial.push({
            t: Math.random(),
            speed: 0.2 + Math.random() * 0.16,
            stage: 'left',
            sectorId: sid,
            polarity,
            goldSpark: false,
            size: 1.7,
            offset: (Math.random() - 0.5) * 4,
          });
        }
      }
    }
    for (let i = 0; i < 40; i++) {
      initial.push({
        t: Math.random(),
        speed: 0.24 + Math.random() * 0.18,
        stage: 'right',
        sectorId: sectorIds[i % sectorIds.length],
        polarity: i % 2 === 0 ? 'inflow' : 'outflow',
        goldSpark: false,
        size: 1.5,
        offset: (Math.random() - 0.5) * 2.5,
      });
    }
    particlesRef.current = initial;
  }, []);

  // 60fps HiDPI Canvas Render Loop + rAF-wrapped ResizeObserver
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let width = container.clientWidth || 820;
    let height = container.clientHeight || 444;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const syncSize = () => {
      if (!container || !canvas) return;
      width = Math.max(320, container.clientWidth);
      height = Math.max(360, container.clientHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    };
    syncSize();

    let resizeRaf = 0;
    const ro = new ResizeObserver(() => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        syncSize();
      });
    });
    ro.observe(container);

    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let rafId = 0;
    let lastTs = performance.now();

    const draw = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      const motionScale = reducedMotionQuery.matches ? 0.15 : 1.0;
      lastTs = now;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = requestAnimationFrame(draw);
        return;
      }

      const snap = snapshotRef.current;
      const win = windowRef.current;
      const totals = snap.totalsByWindow[win];
      const hovered = hoveredRef.current;
      const palette = getCanvasTheme(themeRef.current);
      const isLight = palette.mode === 'light';
      const inRgb = isLight ? '5, 150, 105' : '16, 185, 129';
      const outRgb = isLight ? '225, 29, 72' : '244, 63, 94';
      const goldRgb = isLight ? '180, 83, 9' : '212, 168, 83';

      ctx.save();
      ctx.scale(dpr, dpr);

      // Themed Canvas Background
      ctx.fillStyle = palette.sankeyBg;
      ctx.fillRect(0, 0, width, height);

      // Subtle vertical reference hairlines
      const padX = 16;
      const padTop = 14;
      const padBot = 14;
      const usableH = height - padTop - padBot;

      const leftColW = Math.min(238, Math.max(176, width * 0.275));
      const rightColW = Math.min(220, Math.max(166, width * 0.255));
      const leftEdgeX = padX + leftColW;
      const rightEdgeX = width - padX - rightColW;
      const spineX = leftEdgeX + (rightEdgeX - leftEdgeX) * 0.5;
      const spineW = 10;

      // Center Spine geometry: top emerald bar + bottom coral bar proportional to total inflow vs outflow
      const absIn = Math.max(1, totals.totalInflowUSD);
      const absOut = Math.max(1, Math.abs(totals.totalOutflowUSD));
      const spineGap = 20;
      const spineAvailH = Math.max(120, usableH - 28 - spineGap);
      const rawInRatio = absIn / (absIn + absOut);
      const clampedInRatio = Math.max(0.24, Math.min(0.76, rawInRatio));
      const inSpineH = Math.round(spineAvailH * clampedInRatio);
      const outSpineH = spineAvailH - inSpineH;
      const inSpineY = padTop + 14;
      const outSpineY = inSpineY + inSpineH + spineGap;

      // Compute sector row coordinates (9 evenly spaced rows)
      const sectors = snap.sectors;
      const rowH = usableH / Math.max(1, sectors.length);
      const maxSectorFlow = Math.max(
        1,
        ...sectors.map((s) =>
          Math.max(s.windows[win].inflowUSD, Math.abs(s.windows[win].outflowUSD))
        )
      );

      const sectorAnchors = new Map<
        CryptoSectorId,
        { yCenter: number; inY: number; outY: number; sector: SectorFlowSnapshot }
      >();

      const nextHitRegions: HitRegion[] = [];

      // Allocate vertical slots on the center spine for each sector's inflow/outflow ribbons
      let curSpineInY = inSpineY;
      let curSpineOutY = outSpineY;
      const sumSectorIn = Math.max(
        1,
        sectors.reduce((acc, s) => acc + Math.max(0, s.windows[win].inflowUSD), 0)
      );
      const sumSectorOut = Math.max(
        1,
        sectors.reduce((acc, s) => acc + Math.abs(Math.min(0, s.windows[win].outflowUSD)), 0)
      );

      const leftRibbons: Array<{
        sectorId: CryptoSectorId;
        polarity: 'inflow' | 'outflow';
        x0: number;
        y0: number;
        cx1: number;
        cy1: number;
        cx2: number;
        cy2: number;
        x1: number;
        y1: number;
        thickness: number;
        intensity: number;
        isSurging: boolean;
      }> = [];

      for (let i = 0; i < sectors.length; i++) {
        const s = sectors[i];
        const rowTop = padTop + i * rowH;
        const yCenter = rowTop + rowH * 0.5;
        const m = s.windows[win];

        const inFrac = Math.max(0, m.inflowUSD) / sumSectorIn;
        const outFrac = Math.abs(Math.min(0, m.outflowUSD)) / sumSectorOut;
        const inThick = Math.max(1.2, Math.min(18, inFrac * inSpineH * 0.85));
        const outThick = Math.max(1.2, Math.min(18, outFrac * outSpineH * 0.85));

        const targetInY = curSpineInY + (inFrac * inSpineH) * 0.5;
        const targetOutY = curSpineOutY + (outFrac * outSpineH) * 0.5;
        curSpineInY += inFrac * inSpineH;
        curSpineOutY += outFrac * outSpineH;

        const boostEntry = sectorBoostRef.current.get(s.id);
        const surgeActive = s.hasSurge || (boostEntry ? boostEntry.surgeUntil > now : false);
        const speedMult =
          1 +
          Math.min(1.6, Math.max(0, (s.intensityRatio - 1) * 0.45)) +
          (boostEntry ? boostEntry.boost * 0.3 : 0);

        sectorAnchors.set(s.id, {
          yCenter,
          inY: yCenter - 5,
          outY: yCenter + 5,
          sector: s,
        });

        const midX = (leftEdgeX + (spineX - spineW * 0.5)) * 0.5;

        if (m.inflowUSD > 0) {
          leftRibbons.push({
            sectorId: s.id,
            polarity: 'inflow',
            x0: leftEdgeX + 4,
            y0: yCenter - 4,
            cx1: midX,
            cy1: yCenter - 4,
            cx2: midX,
            cy2: targetInY,
            x1: spineX - spineW * 0.5,
            y1: targetInY,
            thickness: inThick,
            intensity: speedMult,
            isSurging: surgeActive,
          });
        }

        if (m.outflowUSD < 0) {
          leftRibbons.push({
            sectorId: s.id,
            polarity: 'outflow',
            x0: leftEdgeX + 4,
            y0: yCenter + 4,
            cx1: midX,
            cy1: yCenter + 4,
            cx2: midX,
            cy2: targetOutY,
            x1: spineX - spineW * 0.5,
            y1: targetOutY,
            thickness: outThick,
            intensity: speedMult,
            isSurging: surgeActive,
          });
        }

        nextHitRegions.push({
          kind: 'sector',
          id: s.id,
          x: padX,
          y: rowTop + 2,
          w: leftColW,
          h: rowH - 4,
          sector: s,
        });
      }

      // Compute Right Column leader coordinates (Top 8 Inflows + Top 8 Outflows)
      const topInflows = totals.topInflows.slice(0, 8);
      const topOutflows = totals.topOutflows.slice(0, 8);
      const halfRightH = (usableH - 14) / 2;
      const inBlockTop = padTop;
      const outBlockTop = padTop + halfRightH + 14;
      const headerBlockH = 32;
      const coinRowH = Math.max(16, (halfRightH - headerBlockH - 4) / 8);

      const rightRibbons: Array<{
        coinSymbol: string;
        sectorId: CryptoSectorId;
        polarity: 'inflow' | 'outflow';
        x0: number;
        y0: number;
        cx1: number;
        cy1: number;
        cx2: number;
        cy2: number;
        x1: number;
        y1: number;
        thickness: number;
        isSurging: boolean;
      }> = [];

      const maxLeaderIn = Math.max(1, topInflows[0]?.windows[win].netFlowUSD ?? 1);
      const maxLeaderOut = Math.max(1, Math.abs(topOutflows[0]?.windows[win].netFlowUSD ?? 1));
      const rightMidX = (spineX + spineW * 0.5 + rightEdgeX) * 0.5;

      topInflows.forEach((coin, idx) => {
        const cy = inBlockTop + headerBlockH + idx * coinRowH + coinRowH * 0.5;
        const spineStartY = inSpineY + ((idx + 0.5) / Math.max(1, topInflows.length)) * inSpineH;
        const ratio = Math.max(0.15, coin.windows[win].netFlowUSD / maxLeaderIn);
        rightRibbons.push({
          coinSymbol: coin.symbol,
          sectorId: coin.sectorId,
          polarity: 'inflow',
          x0: spineX + spineW * 0.5,
          y0: spineStartY,
          cx1: rightMidX,
          cy1: spineStartY,
          cx2: rightMidX,
          cy2: cy,
          x1: rightEdgeX - 4,
          y1: cy,
          thickness: Math.max(1.1, Math.min(4.8, ratio * 4.5)),
          isSurging: coin.isSurging,
        });
        nextHitRegions.push({
          kind: 'coin',
          id: coin.symbol,
          side: 'inflow',
          x: rightEdgeX,
          y: cy - coinRowH * 0.5,
          w: rightColW,
          h: coinRowH,
          coin,
        });
      });

      topOutflows.forEach((coin, idx) => {
        const cy = outBlockTop + headerBlockH + idx * coinRowH + coinRowH * 0.5;
        const spineStartY =
          outSpineY + ((idx + 0.5) / Math.max(1, topOutflows.length)) * outSpineH;
        const ratio = Math.max(0.15, Math.abs(coin.windows[win].netFlowUSD) / maxLeaderOut);
        rightRibbons.push({
          coinSymbol: coin.symbol,
          sectorId: coin.sectorId,
          polarity: 'outflow',
          x0: spineX + spineW * 0.5,
          y0: spineStartY,
          cx1: rightMidX,
          cy1: spineStartY,
          cx2: rightMidX,
          cy2: cy,
          x1: rightEdgeX - 4,
          y1: cy,
          thickness: Math.max(1.1, Math.min(4.8, ratio * 4.5)),
          isSurging: coin.isSurging,
        });
        nextHitRegions.push({
          kind: 'coin',
          id: coin.symbol,
          side: 'outflow',
          x: rightEdgeX,
          y: cy - coinRowH * 0.5,
          w: rightColW,
          h: coinRowH,
          coin,
        });
      });

      hitRegionsRef.current = nextHitRegions;

      // Determine active highlight filter on hover
      const isLeftRibbonHighlighted = (r: (typeof leftRibbons)[number]) => {
        if (!hovered) return true;
        if (hovered.kind === 'sector') return r.sectorId === hovered.id;
        // Coin hover -> highlight its parent sector
        const coin = snap.coins.find((c) => c.symbol === hovered.id);
        return coin ? coin.sectorId === r.sectorId : false;
      };

      const isRightRibbonHighlighted = (r: (typeof rightRibbons)[number]) => {
        if (!hovered) return true;
        if (hovered.kind === 'coin') return r.coinSymbol === hovered.id;
        return r.sectorId === hovered.id;
      };

      // 1. Draw Left Sector -> Spine Translucent S-Curved Ribbons
      for (const r of leftRibbons) {
        const highlighted = isLeftRibbonHighlighted(r);
        const baseAlpha = hovered ? (highlighted ? (isLight ? 0.34 : 0.36) : 0.05) : isLight ? 0.2 : 0.19;
        const strokeColor =
          r.polarity === 'inflow'
            ? `rgba(${inRgb}, ${baseAlpha})`
            : `rgba(${outRgb}, ${baseAlpha})`;

        ctx.beginPath();
        ctx.moveTo(r.x0, r.y0);
        ctx.bezierCurveTo(r.cx1, r.cy1, r.cx2, r.cy2, r.x1, r.y1);
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = r.thickness;
        ctx.lineCap = 'butt';
        ctx.stroke();

        // Crisp center hairline for high-readability editorial feel
        ctx.beginPath();
        ctx.moveTo(r.x0, r.y0);
        ctx.bezierCurveTo(r.cx1, r.cy1, r.cx2, r.cy2, r.x1, r.y1);
        ctx.strokeStyle =
          r.polarity === 'inflow'
            ? `rgba(${inRgb}, ${highlighted ? 0.5 : 0.08})`
            : `rgba(${outRgb}, ${highlighted ? 0.5 : 0.08})`;
        ctx.lineWidth = 0.85;
        ctx.stroke();
      }

      // 2. Draw Spine -> Right Top 8 Leader Curves
      for (const r of rightRibbons) {
        const highlighted = isRightRibbonHighlighted(r);
        const alpha = hovered ? (highlighted ? 0.55 : 0.06) : isLight ? 0.28 : 0.24;
        ctx.beginPath();
        ctx.moveTo(r.x0, r.y0);
        ctx.bezierCurveTo(r.cx1, r.cy1, r.cx2, r.cy2, r.x1, r.y1);
        ctx.strokeStyle =
          r.polarity === 'inflow'
            ? `rgba(${inRgb}, ${alpha})`
            : `rgba(${outRgb}, ${alpha})`;
        ctx.lineWidth = r.thickness;
        ctx.stroke();
      }

      // 3. Animate Crisp Micro-Particles Along Ribbons
      const leftMap = new Map<string, (typeof leftRibbons)[number]>();
      for (const r of leftRibbons) {
        leftMap.set(`${r.sectorId}:${r.polarity}`, r);
      }
      const particles = particlesRef.current;
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        if (p.stage === 'left') {
          const ribbon = leftMap.get(`${p.sectorId}:${p.polarity}`);
          if (!ribbon) {
            p.t = (p.t + dt * 0.2 * motionScale) % 1;
            continue;
          }
          p.t += dt * p.speed * ribbon.intensity * motionScale;
          if (p.t >= 1) {
            if (p.goldSpark) {
              particles.splice(i, 1);
              continue;
            }
            p.t -= 1;
          }
          const highlighted = isLeftRibbonHighlighted(ribbon);
          const pos = cubicBezierPoint(
            p.t,
            ribbon.x0,
            ribbon.y0,
            ribbon.cx1,
            ribbon.cy1,
            ribbon.cx2,
            ribbon.cy2,
            ribbon.x1,
            ribbon.y1
          );
          const fade = Math.sin(p.t * Math.PI);
          const alpha = Math.max(0.08, fade * (highlighted ? 0.92 : 0.14));
          const isGold = p.goldSpark || (ribbon.isSurging && i % 4 === 0);

          ctx.beginPath();
          ctx.arc(pos.x, pos.y + p.offset * 0.4, p.size, 0, Math.PI * 2);
          ctx.fillStyle = isGold
            ? `rgba(${goldRgb}, ${alpha})`
            : p.polarity === 'inflow'
              ? `rgba(${inRgb}, ${alpha})`
              : `rgba(${outRgb}, ${alpha})`;
          ctx.fill();
        } else {
          // Right stage particle
          const pool = rightRibbons.filter((r) => r.polarity === p.polarity);
          if (pool.length === 0) continue;
          const ribbon = pool[i % pool.length];
          p.t += dt * p.speed * motionScale;
          if (p.t >= 1) p.t -= 1;
          const highlighted = isRightRibbonHighlighted(ribbon);
          const pos = cubicBezierPoint(
            p.t,
            ribbon.x0,
            ribbon.y0,
            ribbon.cx1,
            ribbon.cy1,
            ribbon.cx2,
            ribbon.cy2,
            ribbon.x1,
            ribbon.y1
          );
          const fade = Math.sin(p.t * Math.PI);
          const alpha = Math.max(0.06, fade * (highlighted ? 0.85 : 0.1));
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, p.size, 0, Math.PI * 2);
          ctx.fillStyle = ribbon.isSurging
            ? `rgba(${goldRgb}, ${alpha})`
            : p.polarity === 'inflow'
              ? `rgba(${inRgb}, ${alpha})`
              : `rgba(${outRgb}, ${alpha})`;
          ctx.fill();
        }
      }

      // Decay sector boosts smoothly
      for (const [sid, entry] of sectorBoostRef.current.entries()) {
        entry.boost *= Math.pow(0.4, dt);
        if (entry.boost < 0.02 && entry.surgeUntil < now) {
          sectorBoostRef.current.delete(sid);
        }
      }

      // 4. Draw Center Vertical Collector Spine (Top Emerald + Bottom Coral)
      ctx.fillStyle = palette.inflow;
      ctx.fillRect(spineX - spineW * 0.5, inSpineY, spineW, inSpineH);
      ctx.strokeStyle = `rgba(${inRgb}, 0.45)`;
      ctx.lineWidth = 1;
      ctx.strokeRect(spineX - spineW * 0.5 - 1, inSpineY - 1, spineW + 2, inSpineH + 2);

      ctx.fillStyle = palette.outflow;
      ctx.fillRect(spineX - spineW * 0.5, outSpineY, spineW, outSpineH);
      ctx.strokeStyle = `rgba(${outRgb}, 0.45)`;
      ctx.lineWidth = 1;
      ctx.strokeRect(spineX - spineW * 0.5 - 1, outSpineY - 1, spineW + 2, outSpineH + 2);

      // Spine Top/Bottom subtle percentage captions
      ctx.font = '500 9px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = palette.inflow;
      ctx.fillText(
        `${Math.round(rawInRatio * 100)}% IN`,
        spineX,
        inSpineY - 5
      );
      ctx.fillStyle = palette.outflow;
      ctx.fillText(
        `${Math.round((1 - rawInRatio) * 100)}% OUT`,
        spineX,
        outSpineY + outSpineH + 11
      );

      // 5. Draw Left Column: 9 Institutional Sectors with Dual Emerald/Coral Bars + USD Values
      for (let i = 0; i < sectors.length; i++) {
        const s = sectors[i];
        const rowTop = padTop + i * rowH;
        const yCenter = rowTop + rowH * 0.5;
        const m = s.windows[win];
        const isRowHovered = hovered?.kind === 'sector' && hovered.id === s.id;
        const isDimmed =
          hovered !== null &&
          !(
            (hovered.kind === 'sector' && hovered.id === s.id) ||
            (hovered.kind === 'coin' &&
              snap.coins.some((c) => c.symbol === hovered.id && c.sectorId === s.id))
          );

        const rowAlpha = isDimmed ? 0.35 : 1;
        ctx.save();
        ctx.globalAlpha = rowAlpha;

        if (isRowHovered) {
          ctx.fillStyle = palette.bgSurface;
          ctx.fillRect(padX - 4, rowTop + 2, leftColW + 6, rowH - 4);
          ctx.strokeStyle = palette.borderHairline;
          ctx.lineWidth = 1;
          ctx.strokeRect(padX - 4, rowTop + 2, leftColW + 6, rowH - 4);
        }

        // Row baseline hairline
        if (i < sectors.length - 1) {
          ctx.beginPath();
          ctx.moveTo(padX, rowTop + rowH);
          ctx.lineTo(leftEdgeX, rowTop + rowH);
          ctx.strokeStyle = palette.sankeyDivider;
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        // Sector Name + Surge Gold Dot
        ctx.font = '500 11px Inter, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = palette.textPrimary;
        ctx.fillText(s.name, padX + 2, yCenter - 7);

        if (s.hasSurge) {
          const nameW = ctx.measureText(s.name).width;
          ctx.beginPath();
          ctx.arc(padX + 2 + nameW + 7, yCenter - 7, 3, 0, Math.PI * 2);
          ctx.fillStyle = palette.macro;
          ctx.fill();
        }

        // Dual Bar Meter (Emerald inflow + Coral outflow)
        const meterW = Math.min(76, leftColW * 0.34);
        const meterX = padX + 2;
        const barH = 3.5;
        const inW = Math.max(2, (Math.max(0, m.inflowUSD) / maxSectorFlow) * meterW);
        const outW = Math.max(2, (Math.abs(Math.min(0, m.outflowUSD)) / maxSectorFlow) * meterW);

        ctx.fillStyle = palette.bgSubtle;
        ctx.fillRect(meterX, yCenter + 4, meterW, barH);
        ctx.fillRect(meterX, yCenter + 10, meterW, barH);

        ctx.fillStyle = palette.inflow;
        ctx.fillRect(meterX, yCenter + 4, inW, barH);
        ctx.fillStyle = palette.outflow;
        ctx.fillRect(meterX, yCenter + 10, outW, barH);

        // Exact Tabular USD Values (+inflow / -outflow)
        ctx.font = '500 9.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.fillStyle = palette.inflow;
        ctx.fillText(formatFlowUsd(m.inflowUSD, true), leftEdgeX - 4, yCenter - 5);
        ctx.fillStyle = palette.outflow;
        ctx.fillText(
          m.outflowUSD < 0 ? formatFlowUsd(m.outflowUSD, true) : '-$0',
          leftEdgeX - 4,
          yCenter + 8
        );

        ctx.restore();
      }

      // 6. Draw Right Column: Top 8 Inflow Leaders + Top 8 Outflow Leaders
      const drawLeaderBlock = (
        title: string,
        totalVal: number,
        coinsList: CoinFlowSnapshot[],
        topY: number,
        polarity: 'inflow' | 'outflow'
      ) => {
        const accent = polarity === 'inflow' ? palette.inflow : palette.outflow;

        // Header dot + label + large tabular total
        ctx.beginPath();
        ctx.arc(rightEdgeX + 5, topY + 10, 3, 0, Math.PI * 2);
        ctx.fillStyle = accent;
        ctx.fill();

        ctx.font = '600 9.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = palette.textSecondary;
        ctx.fillText(title, rightEdgeX + 13, topY + 10);

        ctx.font = '600 13px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.fillStyle = accent;
        ctx.fillText(
          polarity === 'outflow' && totalVal === 0 ? '-$0' : formatFlowUsd(totalVal, true),
          width - padX,
          topY + 10
        );

        // Divider hairline beneath header
        ctx.beginPath();
        ctx.moveTo(rightEdgeX, topY + 23);
        ctx.lineTo(width - padX, topY + 23);
        ctx.strokeStyle = palette.borderHairline;
        ctx.lineWidth = 1;
        ctx.stroke();

        if (coinsList.length === 0) {
          ctx.font = '400 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillStyle = palette.textMuted;
          ctx.fillText('Awaiting live taker flow...', rightEdgeX + 4, topY + headerBlockH + 10);
          return;
        }

        coinsList.forEach((coin, idx) => {
          const cy = topY + headerBlockH + idx * coinRowH + coinRowH * 0.5;
          const isCoinHovered = hovered?.kind === 'coin' && hovered.id === coin.symbol;
          const isDimmed =
            hovered !== null &&
            !(
              (hovered.kind === 'coin' && hovered.id === coin.symbol) ||
              (hovered.kind === 'sector' && hovered.id === coin.sectorId)
            );

          ctx.save();
          ctx.globalAlpha = isDimmed ? 0.32 : 1;

          if (isCoinHovered) {
            ctx.fillStyle = palette.bgSurface;
            ctx.fillRect(rightEdgeX - 2, cy - coinRowH * 0.5 + 1, rightColW + 4, coinRowH - 2);
          }

          // Status dot
          ctx.beginPath();
          ctx.arc(rightEdgeX + 6, cy, 2.3, 0, Math.PI * 2);
          ctx.fillStyle = accent;
          ctx.fill();

          // Ticker
          ctx.font = '600 10.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = palette.textPrimary;
          ctx.fillText(coin.ticker, rightEdgeX + 14, cy);

          // Optional Gold Surge Indicator
          if (coin.isSurging) {
            const tw = ctx.measureText(coin.ticker).width;
            ctx.beginPath();
            ctx.arc(rightEdgeX + 14 + tw + 6, cy, 2.6, 0, Math.PI * 2);
            ctx.fillStyle = palette.macro;
            ctx.fill();
          }

          // Exact Net Flow USD
          ctx.font = '500 10px "JetBrains Mono", monospace';
          ctx.textAlign = 'right';
          ctx.fillStyle = accent;
          ctx.fillText(formatFlowUsd(coin.windows[win].netFlowUSD, true), width - padX, cy);

          ctx.restore();
        });
      };

      drawLeaderBlock('INFLOW', totals.totalInflowUSD, topInflows, inBlockTop, 'inflow');
      drawLeaderBlock('OUTFLOW', totals.totalOutflowUSD, topOutflows, outBlockTop, 'outflow');

      ctx.restore();
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);

    return () => {
      ro.disconnect();
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      cancelAnimationFrame(rafId);
    };
  }, []);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const win = windowRef.current;

    const hit = hitRegionsRef.current.find(
      (r) => mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h
    );

    if (!hit) {
      hoveredRef.current = null;
      setCursorPointer(false);
      setTooltip(null);
      return;
    }

    hoveredRef.current = { kind: hit.kind, id: hit.id };
    setCursorPointer(hit.kind === 'coin');

    if (hit.kind === 'sector' && hit.sector) {
      const m = hit.sector.windows[win];
      setTooltip({
        kind: 'sector',
        id: hit.id,
        title: hit.sector.name,
        subtitle: `${hit.sector.coins.length} pairs · ${m.weightedPctChange >= 0 ? '+' : ''}${m.weightedPctChange.toFixed(2)}%`,
        buyUSD: m.buyUSD,
        sellUSD: m.sellUSD,
        netFlowUSD: m.netFlowUSD,
        intensity10sUSD: hit.sector.intensity10sUSD,
        intensityRatio: hit.sector.intensityRatio,
        isSurging: hit.sector.hasSurge,
        x: Math.min(rect.width - 230, mx + 14),
        y: Math.max(8, Math.min(rect.height - 120, my - 20)),
      });
    } else if (hit.kind === 'coin' && hit.coin) {
      const m = hit.coin.windows[win];
      setTooltip({
        kind: 'coin',
        id: hit.id,
        title: `${hit.coin.ticker} / USDT`,
        subtitle: `${hit.coin.sectorName} · Click to open Inferno Desk`,
        buyUSD: m.buyUSD,
        sellUSD: m.sellUSD,
        netFlowUSD: m.netFlowUSD,
        intensity10sUSD: hit.coin.last10sTradedUSD,
        intensityRatio: hit.coin.intensityRatio,
        isSurging: hit.coin.isSurging,
        price: hit.coin.price,
        x: Math.max(12, mx - 238),
        y: Math.max(8, Math.min(rect.height - 130, my - 20)),
      });
    }
  };

  const handleMouseLeave = () => {
    hoveredRef.current = null;
    setCursorPointer(false);
    setTooltip(null);
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const hit = hitRegionsRef.current.find(
      (r) => r.kind === 'coin' && mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h
    );
    if (hit && hit.coin) {
      onSelectSymbol(hit.coin.symbol);
    }
  };

  const activeTotals = useMemo(
    () => snapshot.totalsByWindow[activeWindow],
    [snapshot.totalsByWindow, activeWindow]
  );

  return (
    <div
      data-testid="crypto-sector-flow-panel"
      className="flex h-[500px] flex-col bg-[var(--bg-app)]"
    >
      {/* Top Micro-Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 md:px-4">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h2 className="text-[13px] font-medium tracking-[-0.01em] text-[var(--text-primary)]">
            Crypto money flow
          </h2>
          <span className="hidden items-center gap-1.5 font-mono text-[10px] text-[var(--text-muted)] sm:inline-flex">
            <span>Thickness = USD flow</span>
            <span aria-hidden="true">·</span>
            <span>Speed = volume intensity</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--accent-macro)]" />
              Glow = live surge
            </span>
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <div
            className="inline-flex items-center gap-0.5 rounded-[var(--radius-panel)] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1"
            role="group"
            aria-label="Crypto money flow window"
            data-testid="crypto-flow-window-selector"
          >
            {WINDOW_OPTIONS.map((opt) => {
              const active = opt.id === activeWindow;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onWindowChange(opt.id)}
                  aria-pressed={active}
                  data-testid={`crypto-window-${opt.id.toLowerCase()}`}
                  className={`num-tabular cursor-pointer whitespace-nowrap rounded-[var(--radius-control)] px-2 py-0.5 font-mono text-[9.5px] tracking-[0.04em] transition-colors duration-[160ms] ease-[cubic-bezier(0.2,0,0,1)] ${
                    active
                      ? 'bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <span
            data-testid="crypto-flow-ws-pulse"
            title={`Binance 1s Sector Stream: ${snapshot.wsStatus} (${snapshot.validatedCount} pairs)`}
            className="inline-flex items-center gap-1.5 font-mono text-[9.5px] tabular-nums text-[var(--text-muted)]"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                snapshot.wsStatus === 'LIVE'
                  ? 'bg-[var(--accent-inflow)]'
                  : snapshot.wsStatus === 'RECONNECTING'
                    ? 'bg-[var(--accent-macro)]'
                    : 'bg-[var(--text-muted)]'
              }`}
              aria-hidden="true"
            />
            <span>1s</span>
          </span>
        </div>
      </div>

      {/* Subtle Mobile Horizontal Swipe Hint (< 768px only) */}
      <div
        data-testid="crypto-sankey-swipe-hint"
        className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1 font-mono text-[9.5px] text-[var(--text-muted)] md:hidden"
      >
        <span>9 Sectors → Collector → Top Leaders</span>
        <span>Swipe horizontally to inspect full flow →</span>
      </div>

      {/* Interactive 60fps Sankey Canvas (Horizontally scrollable on < 768px with min-w-[680px]) */}
      <div className="min-h-0 flex-1 w-full overflow-x-auto overflow-y-hidden">
        <div
          ref={containerRef}
          className="relative h-full min-w-[680px] w-full overflow-hidden lg:min-w-0"
        >
          <canvas
            ref={canvasRef}
            data-testid="crypto-sector-flow-canvas"
            data-window={activeWindow}
            data-sector-count={snapshot.sectors.length}
            data-inflow-leaders={activeTotals.topInflows.length}
            data-outflow-leaders={activeTotals.topOutflows.length}
            onMouseMove={handleMouseMove}
            onMouseLeave={handleMouseLeave}
            onClick={handleClick}
            className={`block h-full w-full ${cursorPointer ? 'cursor-pointer' : 'cursor-default'}`}
          />

          {/* Crisp Hover Tooltip */}
          {tooltip && (
            <div
              data-testid="crypto-sankey-tooltip"
              className="surface-floating num-tabular pointer-events-none absolute z-30 w-[224px] rounded-[var(--radius-panel)] bg-[var(--bg-surface)]/96 px-3 py-2 font-mono text-[10px]"
              style={{ left: tooltip.x, top: tooltip.y }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-sans text-[11.5px] font-medium text-[var(--text-primary)]">
                  {tooltip.title}
                </span>
                {tooltip.isSurging && (
                  <span className="text-[9px] font-semibold text-[var(--accent-macro)]">● SURGE</span>
                )}
              </div>
              <div className="mt-0.5 text-[9px] text-[var(--text-muted)]">{tooltip.subtitle}</div>
              {tooltip.price !== undefined && tooltip.price > 0 && (
                <div className="mt-1 flex justify-between text-[var(--text-secondary)]">
                  <span>Spot Price</span>
                  <span className="text-[var(--text-primary)]">{formatCryptoPrice(tooltip.price)}</span>
                </div>
              )}
              <div className="mt-1.5 space-y-0.5 border-t border-[var(--border-hairline)] pt-1.5">
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Buy USD</span>
                  <span className="text-[var(--accent-inflow)]">{formatFlowUsd(tooltip.buyUSD, false)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Sell USD</span>
                  <span className="text-[var(--accent-outflow)]">{formatFlowUsd(tooltip.sellUSD, false)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Net USD</span>
                  <span
                    className={
                      tooltip.netFlowUSD >= 0
                        ? 'text-[var(--accent-inflow)]'
                        : 'text-[var(--accent-outflow)]'
                    }
                  >
                    {formatFlowUsd(tooltip.netFlowUSD, true)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">10s Intensity</span>
                  <span className="text-[var(--accent-macro)]">
                    {formatFlowUsd(tooltip.intensity10sUSD, false)} ({tooltip.intensityRatio.toFixed(1)}x)
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

CryptoSectorFlowCanvas.displayName = 'CryptoSectorFlowCanvas';
