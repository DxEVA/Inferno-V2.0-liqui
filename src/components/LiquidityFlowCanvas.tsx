import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { X } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { getCanvasTheme, type ThemeMode } from '../theme/palettes';
import type {
  PillarData,
  PillarFlowMode,
  PillarId,
  SemanticTone,
  TrailContrast,
} from '../types/liquidity';
import type {
  FlowBurstImpulse,
  OrderFlowPrint,
  WhalePrintEvent,
} from '../types/market';
import {
  allocateParticleCounts,
  buildFlowPaths,
  computeOrderParticleRadius,
  computePathSpeed,
  computeStageLayout,
  computeWallAbsorptionAlpha,
  createParticlePool,
  evalParticlePosition,
  isPathHighlighted,
  PARTICLE_POOL_SIZE,
  RIGHT_POLE_PILLAR_IDS,
  TRAIL_POINT_COUNT,
  WALL_ABSORPTION_DURATION_MS,
  WHALE_SHOCKWAVE_DURATION_MS,
  WHALE_TRAIL_POINT_COUNT,
  type FlowParticle,
  type FlowPathSpec,
  type StageLayoutMetrics,
  type WallImpulse,
} from '../utils/flowGeometry';
import { COLORS, formatZScore, getToneFromZScore } from '../utils/liquidityModel';
import { formatWhaleNotional } from './LiveWhaleRibbon';
import { OdometerNumber } from './OdometerNumber';

export interface AnchorWhaleFlash {
  event: WhalePrintEvent;
  visible: boolean;
}

export interface LiquidityFlowCanvasHandle {
  spawnBurst: (impulse: FlowBurstImpulse) => void;
  emitOrderPrint: (print: OrderFlowPrint, whaleThresholdUsd?: number) => void;
}

interface OrderParticle extends FlowParticle {
  tone: Exclude<SemanticTone, 'neutral'>;
  direction: 1 | -1;
  isWhale: boolean;
}

interface LiquidityFlowCanvasProps {
  pillars: PillarData[];
  coreLiquidityDisplay: string;
  selectedAnchor: PillarId | null;
  onSelectAnchor: (id: PillarId | null) => void;
  surgeEnabled: boolean;
  trailContrast: TrailContrast;
  activeWhaleFlashes?: Partial<Record<Exclude<PillarId, 'net-liquidity-core'>, AnchorWhaleFlash>>;
  onOpenInfernoDesk?: (symbol: 'BTCUSDT' | 'PAXGUSDT') => void;
}

const DEFAULT_CANVAS_HEIGHT = 510;

const COMPACT_MOBILE_NAMES: Partial<Record<PillarId, string>> = {
  'usd-cash': 'CASH',
  'sovereign-bonds': 'BONDS',
  equities: 'EQUITIES',
  gold: 'GOLD',
  'ind-metals': 'METALS',
  crypto: 'CRYPTO',
};

const TRAIL_ALPHA_MULTIPLIER: Record<TrailContrast, number> = {
  subtle: 0.65,
  standard: 1.0,
  crisp: 1.35,
};

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export const LiquidityFlowCanvas = forwardRef<
  LiquidityFlowCanvasHandle,
  LiquidityFlowCanvasProps
>(
  (
    {
      pillars,
      coreLiquidityDisplay,
      selectedAnchor,
      onSelectAnchor,
      surgeEnabled,
      trailContrast,
      activeWhaleFlashes,
      onOpenInfernoDesk,
    },
    ref
  ) => {
    const { theme } = useTheme();
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
      width: 1440,
      height: DEFAULT_CANVAS_HEIGHT,
    });
    const [hoveredAnchor, setHoveredAnchor] = useState<PillarId | null>(null);

    const isCompactMobile = stageSize.width < 640;

    const pillarMap = useMemo(() => {
      const map = {} as Record<PillarId, PillarData>;
      for (const p of pillars) {
        map[p.id] = p;
      }
      return map;
    }, [pillars]);

    const zScoreMap = useMemo(() => {
      const map = {} as Record<PillarId, number>;
      for (const p of pillars) {
        map[p.id] = p.zScore;
      }
      return map;
    }, [pillars]);

    const flowModeMap = useMemo(() => {
      const map = {} as Record<PillarId, PillarFlowMode>;
      for (const p of pillars) {
        map[p.id] = p.flowMode ?? 'MACRO_AMBIENT';
      }
      return map;
    }, [pillars]);

    const layout: StageLayoutMetrics = useMemo(
      () => computeStageLayout(stageSize.width, stageSize.height),
      [stageSize.width, stageSize.height]
    );

    const flowPaths: FlowPathSpec[] = useMemo(
      () => buildFlowPaths(layout, zScoreMap),
      [layout, zScoreMap]
    );

    // Mutable refs for 60fps animation loop (zero React setState inside rAF)
    const themeRef = useRef<ThemeMode>(theme);
    const pathsRef = useRef<FlowPathSpec[]>(flowPaths);
    const layoutRef = useRef<StageLayoutMetrics>(layout);
    const flowModeMapRef = useRef<Record<PillarId, PillarFlowMode>>(flowModeMap);
    const selectedRef = useRef<PillarId | null>(selectedAnchor);
    const hoveredRef = useRef<PillarId | null>(hoveredAnchor);
    const surgeRef = useRef<boolean>(surgeEnabled);
    const contrastRef = useRef<TrailContrast>(trailContrast);
    const particlesRef = useRef<FlowParticle[]>([]);
    const orderParticlesRef = useRef<OrderParticle[]>([]);
    const impulsesRef = useRef<WallImpulse[]>([]);
    const laneSeqRef = useRef<number>(0);

    useImperativeHandle(
      ref,
      () => ({
        spawnBurst: (impulse: FlowBurstImpulse) => {
          const currentPaths = pathsRef.current;
          const pathIdx = currentPaths.findIndex(
            (fp) => fp.side === 'core-to-right' && fp.targetId === impulse.pillarId
          );
          if (pathIdx === -1) return;
          const path = currentPaths[pathIdx];
          const count = Math.min(12, Math.max(3, Math.round(impulse.particleCount * 0.65)));
          const burstBaseSpeed =
            computePathSpeed(
              Math.max(1.8, Math.abs(path.zScore) + impulse.intensity),
              surgeRef.current
            ) * 1.35;
          const direction: 1 | -1 = impulse.tone === 'inflow' ? 1 : -1;

          for (let i = 0; i < count; i++) {
            const t = direction === 1 ? 0.008 + (i / count) * 0.04 : 0.992 - (i / count) * 0.04;
            const laneOffset = (i % 2 === 0 ? 1 : -1) * (4 + ((i * 3.1) % 14));
            const startPos = evalParticlePosition(path.curve, t, laneOffset);
            const trail = Array.from({ length: TRAIL_POINT_COUNT }, () => ({
              x: startPos.x,
              y: startPos.y,
            }));
            orderParticlesRef.current.push({
              pathIndex: pathIdx,
              t,
              direction,
              speed: burstBaseSpeed * (0.88 + (i % 5) * 0.06),
              radius: Math.min(3.8, 2.0 + impulse.intensity * 1.4),
              laneOffset,
              trail,
              trailLength: TRAIL_POINT_COUNT,
              headAlpha: 0.92,
              tone: impulse.tone,
              isWhale: false,
            });
          }

          if (orderParticlesRef.current.length > 180) {
            orderParticlesRef.current.splice(0, orderParticlesRef.current.length - 180);
          }
        },

        emitOrderPrint: (print: OrderFlowPrint, whaleThresholdUsd?: number) => {
          const currentPaths = pathsRef.current;
          const pathIdx = currentPaths.findIndex((fp) => fp.pillarId === print.pillarId);
          if (pathIdx === -1) return;

          const path = currentPaths[pathIdx];
          const isWhale =
            !print.isPacket &&
            whaleThresholdUsd !== undefined &&
            whaleThresholdUsd > 0 &&
            print.notionalUsd >= whaleThresholdUsd;

          const radius = computeOrderParticleRadius(
            print.notionalUsd,
            isWhale ? whaleThresholdUsd : undefined
          );
          const tone: Exclude<SemanticTone, 'neutral'> =
            print.side === 'BUY' ? 'inflow' : 'outflow';

          // BUY flows Center -> Pillar; SELL flows Pillar -> Center
          // For core-to-right paths: p0 = Core, p3 = Right Pillar => BUY = +1, SELL = -1
          // For left-to-core paths: p0 = Left Pillar, p3 = Core => BUY = -1, SELL = +1
          const direction: 1 | -1 =
            path.side === 'core-to-right'
              ? print.side === 'BUY'
                ? 1
                : -1
              : print.side === 'BUY'
                ? -1
                : 1;

          const seq = ++laneSeqRef.current;
          const maxLane = isWhale ? 8 : 16;
          const laneOffset = ((seq % 2 === 0 ? 1 : -1) * ((seq * 7) % maxLane));
          const startT = direction === 1 ? 0.01 : 0.99;
          const startPos = evalParticlePosition(path.curve, startT, laneOffset);
          const trailLength = isWhale ? WHALE_TRAIL_POINT_COUNT : TRAIL_POINT_COUNT;
          const trail = Array.from({ length: trailLength }, () => ({
            x: startPos.x,
            y: startPos.y,
          }));

          const baseSpeed = computePathSpeed(
            Math.max(1.2, Math.abs(path.zScore)),
            surgeRef.current
          );
          const speed = isWhale
            ? Math.min(0.88, Math.max(0.46, baseSpeed * 1.48))
            : baseSpeed * (print.isPacket ? 1.05 : 1.25);

          orderParticlesRef.current.push({
            pathIndex: pathIdx,
            t: startT,
            direction,
            speed,
            radius,
            laneOffset,
            trail,
            trailLength,
            headAlpha: isWhale ? 1.0 : print.isPacket ? 0.8 : 0.94,
            tone,
            isWhale,
          });

          // If a SELL print departs from a Right Pole pillar wall, immediately flash the wall edge
          if (path.side === 'core-to-right' && direction === -1) {
            const anchorMeta = layoutRef.current.anchors[path.targetId];
            if (anchorMeta) {
              const clampedY = Math.max(
                anchorMeta.barTop + 4,
                Math.min(anchorMeta.barBottom - 4, startPos.y)
              );
              impulsesRef.current.push({
                pillarId: path.targetId,
                y: clampedY,
                createdAt: performance.now(),
                intensity: isWhale ? 1.0 : Math.min(0.88, 0.48 + radius / 10),
                tone: 'outflow',
                isWhale,
              });
              if (impulsesRef.current.length > 72) {
                impulsesRef.current.splice(0, impulsesRef.current.length - 72);
              }
            }
          }

          if (orderParticlesRef.current.length > 180) {
            // Preserve whale comets when trimming queue under extreme volume
            const nonWhaleIdx = orderParticlesRef.current.findIndex((p) => !p.isWhale);
            if (nonWhaleIdx !== -1) {
              orderParticlesRef.current.splice(nonWhaleIdx, 1);
            } else {
              orderParticlesRef.current.shift();
            }
          }
        },
      }),
      []
    );

    themeRef.current = theme;
    pathsRef.current = flowPaths;
    layoutRef.current = layout;
    flowModeMapRef.current = flowModeMap;
    selectedRef.current = selectedAnchor;
    hoveredRef.current = hoveredAnchor;
    surgeRef.current = surgeEnabled;
    contrastRef.current = trailContrast;

    // Measure container width & responsive height cleanly with ResizeObserver
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;

      let resizeRafId = 0;

      const updateDimensions = () => {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const nextW = Math.round(rect.width);
          const nextH = Math.round(rect.height);
          setStageSize((prev) =>
            prev.width === nextW && prev.height === nextH
              ? prev
              : { width: nextW, height: nextH }
          );
        }
      };

      updateDimensions();
      const ro = new ResizeObserver(() => {
        cancelAnimationFrame(resizeRafId);
        resizeRafId = requestAnimationFrame(updateDimensions);
      });
      ro.observe(el);
      return () => {
        cancelAnimationFrame(resizeRafId);
        ro.disconnect();
      };
    }, []);

    // Rebalance ambient particle speeds & path distribution smoothly when Z-scores or surge changes
    useEffect(() => {
      const currentPaths = pathsRef.current;
      if (particlesRef.current.length !== PARTICLE_POOL_SIZE) {
        particlesRef.current = createParticlePool(currentPaths, surgeEnabled);
        return;
      }

      const targetCounts = allocateParticleCounts(
        currentPaths.map((p) => p.zScore),
        PARTICLE_POOL_SIZE
      );

      let cursor = 0;
      for (let pathIdx = 0; pathIdx < currentPaths.length; pathIdx++) {
        const count = targetCounts[pathIdx];
        const baseSpeed = computePathSpeed(currentPaths[pathIdx].zScore, surgeEnabled);
        for (let j = 0; j < count && cursor < particlesRef.current.length; j++, cursor++) {
          const p = particlesRef.current[cursor];
          const ratio = 0.78 + ((cursor * 37) % 100) / 225;
          if (p.pathIndex !== pathIdx) {
            p.pathIndex = pathIdx;
            const pos = evalParticlePosition(currentPaths[pathIdx].curve, p.t, p.laneOffset);
            for (let k = 0; k < p.trail.length; k++) {
              p.trail[k] = { x: pos.x, y: pos.y };
            }
          }
          p.speed = baseSpeed * ratio;
        }
      }
    }, [zScoreMap, surgeEnabled]);

    // Main 60fps HiDPI canvas animation loop
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (particlesRef.current.length !== PARTICLE_POOL_SIZE) {
        particlesRef.current = createParticlePool(pathsRef.current, surgeRef.current);
      }

      const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      let rafId = 0;
      let lastTime = performance.now();

      const syncCanvasBackingStore = (w: number, h: number) => {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const targetW = Math.round(w * dpr);
        const targetH = Math.round(h * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      };

      const drawFrame = (now: number) => {
        const dtSec = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        const currentLayout = layoutRef.current;
        const currentPaths = pathsRef.current;
        const currentFlowModes = flowModeMapRef.current;
        const activeFocus = selectedRef.current ?? hoveredRef.current;
        const trailMult = TRAIL_ALPHA_MULTIPLIER[contrastRef.current];
        const reducedMotion = reducedMotionQuery.matches;
        const palette = getCanvasTheme(themeRef.current);
        const isLight = palette.mode === 'light';
        const inflowRgb = hexToRgb(palette.inflow);
        const outflowRgb = hexToRgb(palette.outflow);
        const highlightRgb: [number, number, number] = isLight ? [255, 255, 255] : [244, 245, 247];

        syncCanvasBackingStore(currentLayout.width, currentLayout.height);

        // Clear themed canvas background
        ctx.fillStyle = palette.bgApp;
        ctx.fillRect(0, 0, currentLayout.width, currentLayout.height);

        // 1. Ultra-faint 1px cubic Bezier guide curves (2 Left -> Core, 4 Core -> Right)
        for (let i = 0; i < currentPaths.length; i++) {
          const path = currentPaths[i];
          const highlighted = isPathHighlighted(path, activeFocus);
          const rgb = path.tone === 'inflow' ? inflowRgb : outflowRgb;

          ctx.beginPath();
          ctx.moveTo(path.curve.p0.x, path.curve.p0.y);
          ctx.bezierCurveTo(
            path.curve.cp1.x,
            path.curve.cp1.y,
            path.curve.cp2.x,
            path.curve.cp2.y,
            path.curve.p3.x,
            path.curve.p3.y
          );

          if (activeFocus) {
            ctx.strokeStyle = highlighted
              ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${isLight ? '0.32' : '0.24'})`
              : isLight
                ? 'rgba(15, 23, 42, 0.04)'
                : 'rgba(255, 255, 255, 0.02)';
            ctx.lineWidth = highlighted ? 1.25 : 1;
          } else {
            ctx.strokeStyle = palette.canvasGuide;
            ctx.lineWidth = 1;
          }
          ctx.stroke();

          if (path.side === 'left-to-core') {
            ctx.fillStyle = highlighted
              ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.55)`
              : palette.canvasGuideStrong;
            ctx.beginPath();
            ctx.arc(path.curve.p0.x, path.curve.p0.y, 2, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // 2. Center Core thin concentric circle
        const { coreCenter, coreRadius, outerCoreRadius } = currentLayout;
        const coreHighlighted = !activeFocus || activeFocus === 'net-liquidity-core';

        ctx.beginPath();
        ctx.arc(coreCenter.x, coreCenter.y, coreRadius, 0, Math.PI * 2);
        ctx.fillStyle = palette.coreFill;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle =
          activeFocus === 'net-liquidity-core' ? palette.macro : palette.coreRingOuter;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(coreCenter.x, coreCenter.y, outerCoreRadius, 0, Math.PI * 2);
        ctx.lineWidth = 1;
        ctx.strokeStyle = coreHighlighted
          ? isLight
            ? 'rgba(148, 163, 184, 0.55)'
            : 'rgba(38, 43, 54, 0.55)'
          : isLight
            ? 'rgba(148, 163, 184, 0.25)'
            : 'rgba(38, 43, 54, 0.25)';
        ctx.stroke();

        // 3a. Ambient Macro Flow Particles (subtle honest Z-score backdrop; never whale-sized)
        const pool = particlesRef.current;
        const impulses = impulsesRef.current;

        for (let i = 0; i < pool.length; i++) {
          const p = pool[i];
          const path = currentPaths[p.pathIndex];
          if (!path) continue;

          const pillarMode = currentFlowModes[path.pillarId] ?? 'MACRO_AMBIENT';
          // Live order-flow pillars keep ambient backdrop understated so real order-sized prints lead;
          // Macro Ambient pillars run calm low-opacity ambient Z-score particles honestly.
          const modeOpacity = pillarMode === 'MACRO_AMBIENT' ? 0.42 : 0.24;

          if (!reducedMotion) {
            p.t += p.speed * dtSec;
          }

          if (p.t >= 1) {
            if (path.side === 'core-to-right' && pillarMode === 'MACRO_AMBIENT') {
              const impactPos = evalParticlePosition(path.curve, 1, p.laneOffset);
              const anchorMeta = currentLayout.anchors[path.targetId];
              const clampedY = Math.max(
                anchorMeta.barTop + 4,
                Math.min(anchorMeta.barBottom - 4, impactPos.y)
              );
              impulses.push({
                pillarId: path.targetId,
                y: clampedY,
                createdAt: now,
                intensity: 0.32,
                tone: path.tone,
                isWhale: false,
              });
              if (impulses.length > 72) {
                impulses.splice(0, impulses.length - 72);
              }
            }

            p.t = p.t - Math.floor(p.t);
            const startPos = evalParticlePosition(path.curve, p.t, p.laneOffset);
            for (let k = 0; k < TRAIL_POINT_COUNT; k++) {
              p.trail[k] = { x: startPos.x, y: startPos.y };
            }
          } else if (!reducedMotion) {
            const headPos = evalParticlePosition(path.curve, p.t, p.laneOffset);
            for (let k = TRAIL_POINT_COUNT - 1; k > 0; k--) {
              p.trail[k] = p.trail[k - 1];
            }
            p.trail[0] = headPos;
          }

          const highlighted = isPathHighlighted(path, activeFocus);
          const focusScale = activeFocus ? (highlighted ? 1.0 : 0.14) : 1.0;
          const rgb = path.tone === 'inflow' ? inflowRgb : outflowRgb;
          const ambientRadius = Math.min(2.4, p.radius * 0.72);

          const edgeFade =
            p.t < 0.06 ? p.t / 0.06 : p.t > 0.96 ? Math.max(0.25, (1 - p.t) / 0.04) : 1;
          const baseAlpha = p.headAlpha * modeOpacity * focusScale * edgeFade * (isLight ? 1.18 : 1.0);

          for (let k = TRAIL_POINT_COUNT - 1; k >= 1; k--) {
            const a = p.trail[k];
            const b = p.trail[k - 1];
            const progress = 1 - k / TRAIL_POINT_COUNT;
            const segAlpha = Math.min(0.65, baseAlpha * progress * progress * 0.65 * trailMult);
            const segWidth = Math.max(0.65, ambientRadius * 1.1 * progress);

            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${segAlpha.toFixed(3)})`;
            ctx.lineWidth = segWidth;
            ctx.lineCap = 'round';
            ctx.stroke();
          }

          const head = p.trail[0];
          ctx.beginPath();
          ctx.arc(head.x, head.y, ambientRadius, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${Math.min(1, baseAlpha).toFixed(3)})`;
          ctx.fill();
        }

        // 3b. Real Order-Sized Live Particles (Binance 24/7 + Finnhub WS + Test Whale Burst)
        const orders = orderParticlesRef.current;
        let orderWrite = 0;
        for (let i = 0; i < orders.length; i++) {
          const op = orders[i];
          const path = currentPaths[op.pathIndex];
          if (!path) continue;

          if (!reducedMotion) {
            op.t += op.direction * op.speed * dtSec;
          }

          const reachedEnd =
            (op.direction === 1 && op.t >= 1) || (op.direction === -1 && op.t <= 0);

          if (reachedEnd) {
            // Right Pole BUY arrival impacts the 3px absorption wall edge (with sharp shockwave for whales)
            if (path.side === 'core-to-right' && op.direction === 1) {
              const impactPos = evalParticlePosition(path.curve, 1, op.laneOffset);
              const anchorMeta = currentLayout.anchors[path.targetId];
              const clampedY = Math.max(
                anchorMeta.barTop + 4,
                Math.min(anchorMeta.barBottom - 4, impactPos.y)
              );
              impulses.push({
                pillarId: path.targetId,
                y: clampedY,
                createdAt: now,
                intensity: op.isWhale ? 1.0 : Math.min(0.95, 0.55 + op.radius / 9),
                tone: op.tone,
                isWhale: op.isWhale,
              });
              if (impulses.length > 72) {
                impulses.splice(0, impulses.length - 72);
              }
            }
            continue;
          }

          if (!reducedMotion) {
            const headPos = evalParticlePosition(path.curve, op.t, op.laneOffset);
            for (let k = op.trailLength - 1; k > 0; k--) {
              op.trail[k] = op.trail[k - 1];
            }
            op.trail[0] = headPos;
          }

          const highlighted = isPathHighlighted(path, activeFocus);
          const focusScale = activeFocus ? (highlighted ? 1.0 : 0.18) : 1.0;
          const rgb = op.tone === 'inflow' ? inflowRgb : outflowRgb;
          const baseAlpha = op.headAlpha * focusScale;

          // 6-point tail (retail/institutional) or 10-point luminous comet tail (whale/block print)
          for (let k = op.trailLength - 1; k >= 1; k--) {
            const a = op.trail[k];
            const b = op.trail[k - 1];
            const progress = 1 - k / op.trailLength;
            const tailWeight = op.isWhale ? 0.92 : 0.76;
            const segAlpha = Math.min(
              0.96,
              baseAlpha * progress * progress * tailWeight * trailMult
            );
            const segWidth = Math.max(
              0.8,
              op.radius * (op.isWhale ? 1.38 : 1.2) * progress
            );

            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${segAlpha.toFixed(3)})`;
            ctx.lineWidth = segWidth;
            ctx.lineCap = 'round';
            ctx.stroke();
          }

          const head = op.trail[0];

          // Oversized whale/block comet outer corona ring
          if (op.isWhale) {
            ctx.beginPath();
            ctx.arc(head.x, head.y, op.radius * 1.55, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${(baseAlpha * 0.22).toFixed(3)})`;
            ctx.fill();

            ctx.beginPath();
            ctx.arc(head.x, head.y, op.radius * 1.15, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(${highlightRgb[0]}, ${highlightRgb[1]}, ${highlightRgb[2]}, ${(baseAlpha * 0.45).toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.stroke();
          }

          // Primary order-sized particle head
          ctx.beginPath();
          ctx.arc(head.x, head.y, op.radius, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${Math.min(1, baseAlpha).toFixed(3)})`;
          ctx.fill();

          // White-hot inner core for institutional & whale comets
          if (op.radius >= 2.6 || op.isWhale) {
            ctx.beginPath();
            ctx.arc(head.x, head.y, op.radius * (op.isWhale ? 0.48 : 0.38), 0, Math.PI * 2);
            ctx.fillStyle = `rgba(${highlightRgb[0]}, ${highlightRgb[1]}, ${highlightRgb[2]}, ${(baseAlpha * (op.isWhale ? 0.94 : 0.8)).toFixed(3)})`;
            ctx.fill();
          }

          orders[orderWrite++] = op;
        }
        orders.length = orderWrite;

        // 4. Right Pole 3px vertical absorption edges (4 pillars) + localized glow & whale shockwaves
        let writeIdx = 0;
        for (let i = 0; i < impulses.length; i++) {
          const duration = impulses[i].isWhale
            ? WHALE_SHOCKWAVE_DURATION_MS
            : WALL_ABSORPTION_DURATION_MS;
          if (now - impulses[i].createdAt < duration) {
            impulses[writeIdx++] = impulses[i];
          }
        }
        impulses.length = writeIdx;

        for (const rId of RIGHT_POLE_PILLAR_IDS) {
          const anchor = currentLayout.anchors[rId];
          const barH = anchor.barBottom - anchor.barTop;
          const pillarZ =
            currentPaths.find((fp) => fp.targetId === rId)?.zScore ?? 1;
          const rgb = pillarZ >= 0 ? inflowRgb : outflowRgb;
          const isFocused =
            !activeFocus || activeFocus === rId || activeFocus === 'net-liquidity-core';

          // Base 3px crisp vertical edge
          ctx.fillStyle = isFocused
            ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${isLight ? '0.45' : '0.34'})`
            : isLight
              ? 'rgba(203, 213, 225, 0.7)'
              : 'rgba(29, 32, 40, 0.7)';
          ctx.fillRect(anchor.x, anchor.barTop, 3, barH);

          for (let i = 0; i < impulses.length; i++) {
            const imp = impulses[i];
            if (imp.pillarId !== rId) continue;
            const duration = imp.isWhale
              ? WHALE_SHOCKWAVE_DURATION_MS
              : WALL_ABSORPTION_DURATION_MS;
            const elapsed = now - imp.createdAt;
            const decay = computeWallAbsorptionAlpha(elapsed, duration);
            if (decay <= 0.01) continue;

            const impRgb = imp.tone === 'inflow' ? inflowRgb : outflowRgb;
            const alpha = Math.min(0.98, decay * imp.intensity * (isFocused ? 1 : 0.25));

            // Vertical illumination along the 3px wall edge
            const spreadH = imp.isWhale ? 34 : 22;
            const barGrad = ctx.createLinearGradient(0, imp.y - spreadH, 0, imp.y + spreadH);
            barGrad.addColorStop(0, `rgba(${impRgb[0]}, ${impRgb[1]}, ${impRgb[2]}, 0)`);
            barGrad.addColorStop(
              0.5,
              `rgba(${impRgb[0]}, ${impRgb[1]}, ${impRgb[2]}, ${alpha.toFixed(3)})`
            );
            barGrad.addColorStop(1, `rgba(${impRgb[0]}, ${impRgb[1]}, ${impRgb[2]}, 0)`);
            ctx.fillStyle = barGrad;
            ctx.fillRect(anchor.x, anchor.barTop, 3, barH);

            // Localized absorption bloom + sharper expanding radial shockwave for whale impacts
            ctx.save();
            const clipW = imp.isWhale ? 56 : 29;
            ctx.beginPath();
            ctx.rect(anchor.x - (clipW - 5), anchor.barTop - 16, clipW, barH + 32);
            ctx.clip();

            const bloomRadius = imp.isWhale ? 34 : 20;
            const radial = ctx.createRadialGradient(
              anchor.x + 1,
              imp.y,
              0.5,
              anchor.x + 1,
              imp.y,
              bloomRadius
            );
            radial.addColorStop(
              0,
              `rgba(${highlightRgb[0]}, ${highlightRgb[1]}, ${highlightRgb[2]}, ${(alpha * (imp.isWhale ? 0.78 : 0.55)).toFixed(3)})`
            );
            radial.addColorStop(
              0.35,
              `rgba(${impRgb[0]}, ${impRgb[1]}, ${impRgb[2]}, ${(alpha * (imp.isWhale ? 0.56 : 0.4)).toFixed(3)})`
            );
            radial.addColorStop(1, `rgba(${impRgb[0]}, ${impRgb[1]}, ${impRgb[2]}, 0)`);

            ctx.fillStyle = radial;
            ctx.beginPath();
            ctx.arc(anchor.x + 1, imp.y, bloomRadius, 0, Math.PI * 2);
            ctx.fill();

            if (imp.isWhale) {
              const progress = Math.min(1, Math.max(0, elapsed / duration));
              const ringRadius = 6 + progress * 38;
              ctx.beginPath();
              ctx.arc(anchor.x + 1, imp.y, ringRadius, 0, Math.PI * 2);
              ctx.strokeStyle = `rgba(${impRgb[0]}, ${impRgb[1]}, ${impRgb[2]}, ${(alpha * 0.85).toFixed(3)})`;
              ctx.lineWidth = 1.5;
              ctx.stroke();
            }

            ctx.restore();
          }
        }

        rafId = requestAnimationFrame(drawFrame);
      };

      rafId = requestAnimationFrame(drawFrame);
      return () => cancelAnimationFrame(rafId);
    }, []);

    const leftPillars = pillars.filter((p) => p.side === 'left');
    const rightPillars = pillars.filter((p) => p.side === 'right');
    const selectedPillarData = selectedAnchor ? pillarMap[selectedAnchor] : null;

    const handleToggleAnchor = (id: PillarId) => {
      onSelectAnchor(selectedAnchor === id ? null : id);
    };

    const renderFlowModeTag = (pillar: PillarData) => {
      if (pillar.flowMode === 'LIVE_24_7') {
        return <span className="font-mono text-[9.5px] text-[var(--accent-inflow)]/85">24/7 LIVE</span>;
      }
      if (pillar.flowMode === 'FINNHUB_LIVE') {
        return <span className="font-mono text-[9.5px] text-[var(--accent-inflow)]/85">WS LIVE</span>;
      }
      return (
        <span
          data-testid={`ambient-tag-${pillar.id}`}
          className="font-mono text-[9.5px] text-[var(--text-muted)]/90"
        >
          MACRO AMBIENT
        </span>
      );
    };

    return (
      <section
        ref={containerRef}
        aria-label="Global liquidity flow stage"
        data-testid="liquidity-flow-stage"
        data-surge={surgeEnabled ? 'active' : 'baseline'}
        data-selected-anchor={selectedAnchor ?? 'none'}
        className="relative h-[340px] w-full overflow-hidden bg-[var(--bg-app)] sm:h-[420px] lg:h-[510px]"
      >
        {/* Full-width HiDPI 60fps Canvas */}
        <canvas
          ref={canvasRef}
          data-testid="liquidity-canvas"
          aria-hidden="true"
          onClick={() => {
            if (selectedAnchor) onSelectAnchor(null);
          }}
          className="block h-full w-full"
        />

        {/* Quiet Pole Editorial Column Labels */}
        <div
          className="pointer-events-none absolute top-2.5 flex items-center gap-2 text-[9px] font-medium tracking-[0.12em] text-[var(--text-muted)] uppercase sm:top-3.5 sm:text-[10px] sm:tracking-[0.14em]"
          style={{ left: `${layout.leftAnchorX}px` }}
        >
          <span>{isCompactMobile ? 'Funding' : 'Funding & Collateral Sources'}</span>
        </div>
        <div
          className="pointer-events-none absolute top-2.5 flex items-center gap-2 text-[9px] font-medium tracking-[0.12em] text-[var(--text-muted)] uppercase sm:top-3.5 sm:text-[10px] sm:tracking-[0.14em]"
          style={{ left: `${layout.rightBarX + (isCompactMobile ? 8 : 16)}px` }}
        >
          <span>{isCompactMobile ? 'Destinations' : 'Risk Absorption Destinations'}</span>
        </div>

        {/* LEFT POLE: 2 Borderless Editorial Anchors */}
        {leftPillars.map((pillar) => {
          const pos = layout.anchors[pillar.id];
          const tone = getToneFromZScore(pillar.zScore);
          const zColor =
            tone === 'inflow'
              ? 'text-[var(--accent-inflow)]'
              : tone === 'outflow'
                ? 'text-[var(--accent-outflow)]'
                : 'text-[var(--accent-macro)]';
          const isSelected = selectedAnchor === pillar.id;
          const isDimmed =
            selectedAnchor !== null &&
            selectedAnchor !== pillar.id &&
            selectedAnchor !== 'net-liquidity-core';
          const compactTitle = COMPACT_MOBILE_NAMES[pillar.id] ?? pillar.name;

          return (
            <button
              key={pillar.id}
              type="button"
              onClick={() => handleToggleAnchor(pillar.id)}
              onMouseEnter={() => setHoveredAnchor(pillar.id)}
              onMouseLeave={() => setHoveredAnchor(null)}
              aria-pressed={isSelected}
              data-testid={`pillar-anchor-${pillar.id}`}
              aria-label={`${pillar.name}, ${pillar.instrumentLabel} ${pillar.priceDisplay}, Z-score ${formatZScore(pillar.zScore)}`}
              style={{
                left: `${layout.leftAnchorX}px`,
                top: `${pos.y}px`,
                width: `${layout.leftAnchorWidth}px`,
                transform: 'translateY(-50%)',
              }}
              className={`group absolute cursor-pointer py-1.5 text-left transition-opacity duration-200 sm:py-2 sm:pr-3 ${
                isDimmed ? 'opacity-40 hover:opacity-85' : 'opacity-100'
              }`}
            >
              {isCompactMobile ? (
                <>
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`truncate text-[10px] font-semibold tracking-[0.06em] ${
                        isSelected ? 'text-[var(--accent-macro)]' : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {compactTitle}
                    </span>
                    <span className={`shrink-0 font-mono text-[10px] font-medium tabular-nums ${zColor}`}>
                      {formatZScore(pillar.zScore)}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between gap-1">
                    <OdometerNumber
                      value={pillar.priceDisplay}
                      className="truncate text-[12px] font-medium text-[var(--text-primary)]"
                    />
                    <span className="shrink-0 font-mono text-[9px] text-[var(--text-muted)]">
                      {pillar.instrumentLabel.split(' ')[0]}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[11px] font-semibold tracking-[0.1em] transition-colors ${
                        isSelected
                          ? 'text-[var(--accent-macro)]'
                          : 'text-[var(--text-primary)] group-hover:text-[var(--accent-macro)]'
                      }`}
                    >
                      {pillar.name}
                    </span>
                    <span className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                      {pillar.instrumentLabel}
                    </span>
                  </div>

                  <div className="mt-1.5 flex items-baseline justify-between gap-3">
                    <OdometerNumber
                      value={pillar.priceDisplay}
                      className="text-[20px] font-medium tracking-tight text-[var(--text-primary)]"
                    />
                    <OdometerNumber
                      value={formatZScore(pillar.zScore)}
                      className={`text-[13px] font-medium ${zColor}`}
                    />
                  </div>

                  <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                    {renderFlowModeTag(pillar)}
                    <span className="font-mono tabular-nums">{pillar.changePct}</span>
                  </div>
                </>
              )}
            </button>
          );
        })}

        {/* CENTER CORE: Thin Concentric Circle Interactive Anchor */}
        <button
          type="button"
          onClick={() => handleToggleAnchor('net-liquidity-core')}
          onMouseEnter={() => setHoveredAnchor('net-liquidity-core')}
          onMouseLeave={() => setHoveredAnchor(null)}
          aria-pressed={selectedAnchor === 'net-liquidity-core'}
          data-testid="pillar-anchor-net-liquidity-core"
          aria-label={`Net Liquidity Core ${coreLiquidityDisplay}`}
          style={{
            left: `${layout.coreCenter.x}px`,
            top: `${layout.coreCenter.y}px`,
            width: `${layout.coreRadius * 2}px`,
            height: `${layout.coreRadius * 2}px`,
            transform: 'translate(-50%, -50%)',
          }}
          className="group absolute flex cursor-pointer flex-col items-center justify-center rounded-full text-center"
        >
          <OdometerNumber
            value={coreLiquidityDisplay}
            className="text-[13px] font-semibold tracking-tight text-[var(--text-primary)] transition-colors group-hover:text-[var(--accent-macro)] sm:text-[26px]"
          />
          <span className="mt-0.5 max-w-[74px] text-[8px] leading-tight font-medium tracking-[0.08em] text-[var(--text-muted)] uppercase sm:mt-1.5 sm:max-w-[122px] sm:text-[10px] sm:tracking-[0.12em]">
            {isCompactMobile ? 'NET LIQ' : 'NET LIQUIDITY CORE'}
          </span>
        </button>

        {/* RIGHT POLE: 4 Distinct Editorial Anchors (EQUITIES, GOLD 24/7, IND. METALS, CRYPTO 24/7) */}
        {rightPillars.map((pillar) => {
          const pos = layout.anchors[pillar.id];
          const tone = getToneFromZScore(pillar.zScore);
          const zColor =
            tone === 'inflow'
              ? 'text-[var(--accent-inflow)]'
              : tone === 'outflow'
                ? 'text-[var(--accent-outflow)]'
                : 'text-[var(--accent-macro)]';
          const isSelected = selectedAnchor === pillar.id;
          const isDimmed =
            selectedAnchor !== null &&
            selectedAnchor !== pillar.id &&
            selectedAnchor !== 'net-liquidity-core';
          const compactTitle = COMPACT_MOBILE_NAMES[pillar.id] ?? pillar.name;
          const rightPad = isCompactMobile ? 8 : 16;

          return (
            <button
              key={pillar.id}
              type="button"
              onClick={() => handleToggleAnchor(pillar.id)}
              onMouseEnter={() => setHoveredAnchor(pillar.id)}
              onMouseLeave={() => setHoveredAnchor(null)}
              aria-pressed={isSelected}
              data-testid={`pillar-anchor-${pillar.id}`}
              aria-label={`${pillar.name}, ${pillar.instrumentLabel} ${pillar.priceDisplay}, Z-score ${formatZScore(pillar.zScore)}`}
              style={{
                left: `${layout.rightBarX + rightPad}px`,
                top: `${pos.y}px`,
                width: `${layout.rightAnchorWidth - rightPad}px`,
                transform: 'translateY(-50%)',
              }}
              className={`group absolute cursor-pointer py-1 text-left transition-opacity duration-200 sm:py-1.5 ${
                isDimmed ? 'opacity-40 hover:opacity-85' : 'opacity-100'
              }`}
            >
              {isCompactMobile ? (
                <>
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`truncate text-[9.5px] font-semibold tracking-[0.05em] ${
                        isSelected ? 'text-[var(--accent-macro)]' : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {compactTitle}
                    </span>
                    <span className="shrink-0 font-mono text-[9px] text-[var(--text-muted)]">
                      {pillar.instrumentLabel.split(' ')[0]}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between gap-1">
                    <span className="truncate font-mono text-[11px] font-medium tabular-nums text-[var(--text-primary)]">
                      {pillar.priceDisplay}
                    </span>
                    <span className={`shrink-0 font-mono text-[9.5px] font-medium tabular-nums ${zColor}`}>
                      {formatZScore(pillar.zScore)}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[11px] font-semibold tracking-[0.1em] transition-colors ${
                        isSelected
                          ? 'text-[var(--accent-macro)]'
                          : 'text-[var(--text-primary)] group-hover:text-[var(--accent-macro)]'
                      }`}
                    >
                      {pillar.name}
                    </span>
                    <span className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">
                      {pillar.instrumentLabel}
                    </span>
                  </div>

                  <div className="mt-1 flex items-baseline justify-between gap-3">
                    {pillar.rawPrice > 0 ? (
                      <OdometerNumber
                        value={pillar.priceDisplay}
                        className="text-[19px] font-medium tracking-tight text-[var(--text-primary)]"
                      />
                    ) : (
                      <span className="font-mono text-[16px] font-medium tracking-tight text-[var(--text-primary)]">
                        {pillar.priceDisplay}
                      </span>
                    )}
                    <OdometerNumber
                      value={formatZScore(pillar.zScore)}
                      className={`text-[12.5px] font-medium ${zColor}`}
                    />
                  </div>

                  <div className="mt-0.5 flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <span className="tabular-nums">{pillar.flowSharePct.toFixed(0)}%</span>
                      <span className="text-[var(--border-strong)]" aria-hidden="true">
                        ·
                      </span>
                      {renderFlowModeTag(pillar)}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums">{pillar.changePct}</span>
                  </div>
                </>
              )}
            </button>
          );
        })}

        {/* OPTION A: Transient Anchor Whale Flashes (1.8s hold + smooth opacity fade, zero layout shift) */}
        {activeWhaleFlashes &&
          (
            Object.entries(activeWhaleFlashes) as Array<
              [Exclude<PillarId, 'net-liquidity-core'>, AnchorWhaleFlash | undefined]
            >
          ).map(([pillarId, flash]) => {
            if (!flash) return null;
            const pos = layout.anchors[pillarId];
            if (!pos) return null;
            const isLeftPole = pillarId === 'usd-cash' || pillarId === 'sovereign-bonds';
            const isBuy = flash.event.side === 'BUY';

            return (
              <div
                key={`whale-flash-${pillarId}`}
                data-testid={`anchor-whale-flash-${pillarId}`}
                data-visible={flash.visible ? 'true' : 'false'}
                style={
                  isLeftPole
                    ? {
                        left: `${pos.x + 14}px`,
                        top: `${pos.y - 22}px`,
                        transform: 'translateY(-50%)',
                      }
                    : {
                        left: `${layout.rightBarX - 14}px`,
                        top: `${pos.y - 22}px`,
                        transform: 'translate(-100%, -50%)',
                      }
                }
                className={`pointer-events-none absolute z-20 whitespace-nowrap bg-[var(--bg-surface)]/95 px-2 py-0.5 font-mono text-[10.5px] font-medium tracking-[0.04em] tabular-nums transition-opacity duration-300 ease-out ${
                  flash.visible ? 'opacity-100' : 'opacity-0'
                } ${
                  isBuy
                    ? 'border border-[var(--accent-inflow)]/60 text-[var(--accent-inflow)] shadow-[0_0_12px_rgba(16,185,129,0.22)]'
                    : 'border border-[var(--accent-outflow)]/60 text-[var(--accent-outflow)] shadow-[0_0_12px_rgba(244,63,94,0.22)]'
                }`}
              >
                ⚡ {formatWhaleNotional(flash.event.notionalUsd)} {flash.event.side} ·{' '}
                {flash.event.displayTicker}
              </div>
            );
          })}

        {/* Subtle Interaction Hint at Bottom Center when no anchor is selected */}
        {!selectedPillarData && (
          <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] text-[var(--text-muted)] sm:bottom-3 sm:text-[11px]">
            {isCompactMobile
              ? 'Tap any anchor to inspect flow drivers'
              : 'Click any liquidity anchor to isolate flow paths & inspect drivers'}
            {surgeEnabled && (
              <span className="ml-2 font-mono text-[var(--accent-macro)]">· Flow Surge Active</span>
            )}
          </div>
        )}

        {/* Minimal Floating Breakdown Card when an Anchor is Selected */}
        {selectedPillarData && (
          <aside
            aria-label={`${selectedPillarData.name} flow breakdown`}
            data-testid="anchor-breakdown-card"
            className="absolute inset-x-3 bottom-3 z-20 border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 shadow-lg sm:inset-x-auto sm:bottom-4 sm:left-6 sm:w-[332px] sm:p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.1em] text-[var(--accent-macro)]">
                  <span>{selectedPillarData.name}</span>
                  <span className="text-[var(--border-strong)]">·</span>
                  <span className="font-mono font-normal text-[var(--text-muted)]">
                    {selectedPillarData.feedSource}
                  </span>
                </div>
                <div className="mt-1 flex items-baseline gap-2.5">
                  {selectedPillarData.rawPrice > 0 ? (
                    <OdometerNumber
                      value={selectedPillarData.priceDisplay}
                      className="text-[18px] font-semibold text-[var(--text-primary)]"
                    />
                  ) : (
                    <span className="font-mono text-[16px] font-semibold text-[var(--text-primary)]">
                      {selectedPillarData.priceDisplay}
                    </span>
                  )}
                  <OdometerNumber
                    value={formatZScore(selectedPillarData.zScore)}
                    className={`text-[12px] font-medium ${
                      getToneFromZScore(selectedPillarData.zScore) === 'inflow'
                        ? 'text-[var(--accent-inflow)]'
                        : getToneFromZScore(selectedPillarData.zScore) === 'outflow'
                          ? 'text-[var(--accent-outflow)]'
                          : 'text-[var(--accent-macro)]'
                    }`}
                  />
                  <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                    {selectedPillarData.changePct}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onSelectAnchor(null)}
                aria-label="Close breakdown card"
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <p className="mt-2.5 text-[12px] leading-relaxed text-[var(--text-secondary)]">
              {selectedPillarData.summary}
            </p>

            <div className="mt-3 space-y-1.5 border-t border-[var(--border-hairline)] pt-2.5">
              {selectedPillarData.drivers.map((driver) => {
                const valColor =
                  driver.tone === 'inflow'
                    ? 'text-[var(--accent-inflow)]'
                    : driver.tone === 'outflow'
                      ? 'text-[var(--accent-outflow)]'
                      : 'text-[var(--text-primary)]';
                return (
                  <div
                    key={driver.label}
                    className="flex items-center justify-between text-[11px]"
                  >
                    <span className="text-[var(--text-muted)]">{driver.label}</span>
                    <span className={`font-mono tabular-nums ${valColor}`}>
                      {driver.value}
                    </span>
                  </div>
                );
              })}
            </div>

            {onOpenInfernoDesk &&
              (selectedPillarData.id === 'crypto' || selectedPillarData.id === 'gold') && (
                <div className="mt-3 border-t border-[var(--border-hairline)] pt-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      onOpenInfernoDesk(
                        selectedPillarData.id === 'crypto' ? 'BTCUSDT' : 'PAXGUSDT'
                      )
                    }
                    data-testid="open-in-inferno-desk"
                    className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11px] font-medium text-[var(--accent-macro)] transition-colors hover:text-[var(--text-primary)]"
                  >
                    <span>Open in Inferno Desk →</span>
                  </button>
                </div>
              )}
          </aside>
        )}
      </section>
    );
  }
);

LiquidityFlowCanvas.displayName = 'LiquidityFlowCanvas';
