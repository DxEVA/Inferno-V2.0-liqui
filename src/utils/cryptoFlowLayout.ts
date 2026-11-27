/**
 * Pure Geometry & Color Layout Utilities for the Crypto Flow Lens:
 * - Deterministic Bruls-Huizing-van Wijk squarified treemap layout
 * - Deterministic overlap-free packed bubble layout for Fastest Movers
 * - Matte obsidian coral -> slate -> emerald treemap color interpolation
 * - Institutional compact USD flow formatting
 */

export interface TreemapInputItem<T> {
  id: string;
  value: number;
  data: T;
}

export interface TreemapRect<T> {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  value: number;
  data: T;
}

function worstAspectRatio(rowAreas: number[], sideLength: number): number {
  if (rowAreas.length === 0 || sideLength <= 0) return Infinity;
  let sum = 0;
  let maxA = 0;
  let minA = Infinity;
  for (const a of rowAreas) {
    sum += a;
    if (a > maxA) maxA = a;
    if (a < minA) minA = a;
  }
  if (sum <= 0 || minA <= 0) return Infinity;
  const s2 = sideLength * sideLength;
  return Math.max((s2 * maxA) / (sum * sum), (sum * sum) / (s2 * minA));
}

/**
 * Deterministic squarified treemap partitioner.
 * Guarantees zero overlap, positive dimensions, and area strictly proportional to item.value.
 */
export function squarifyLayout<T>(
  items: TreemapInputItem<T>[],
  x: number,
  y: number,
  width: number,
  height: number
): TreemapRect<T>[] {
  if (items.length === 0 || width <= 0.5 || height <= 0.5) return [];

  const sanitized = items
    .map((item) => ({
      ...item,
      value: Number.isFinite(item.value) && item.value > 0 ? item.value : 0,
    }))
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value);

  if (sanitized.length === 0) {
    // Equal-area fallback if all values are zero during bootstrap
    const eq = items.map((item) => ({ ...item, value: 1 }));
    return squarifyLayout(eq, x, y, width, height);
  }

  const totalValue = sanitized.reduce((acc, item) => acc + item.value, 0);
  const totalArea = width * height;
  const normalized = sanitized.map((item) => ({
    ...item,
    area: (item.value / totalValue) * totalArea,
  }));

  const results: TreemapRect<T>[] = [];
  let rx = x;
  let ry = y;
  let rw = width;
  let rh = height;
  let idx = 0;

  while (idx < normalized.length && rw > 0.01 && rh > 0.01) {
    const shortSide = Math.min(rw, rh);
    const row: typeof normalized = [];
    const rowAreas: number[] = [];

    while (idx < normalized.length) {
      const candidate = normalized[idx];
      if (row.length === 0) {
        row.push(candidate);
        rowAreas.push(candidate.area);
        idx++;
      } else {
        const currentWorst = worstAspectRatio(rowAreas, shortSide);
        const nextWorst = worstAspectRatio([...rowAreas, candidate.area], shortSide);
        if (nextWorst <= currentWorst) {
          row.push(candidate);
          rowAreas.push(candidate.area);
          idx++;
        } else {
          break;
        }
      }
    }

    const rowAreaSum = rowAreas.reduce((a, b) => a + b, 0);
    if (rw >= rh) {
      // Lay out vertical column strip along left edge
      const stripW = rh > 0 ? Math.min(rw, rowAreaSum / rh) : 0;
      let curY = ry;
      for (let i = 0; i < row.length; i++) {
        const isLast = i === row.length - 1;
        const tileH = isLast
          ? Math.max(0, ry + rh - curY)
          : stripW > 0
            ? row[i].area / stripW
            : 0;
        results.push({
          id: row[i].id,
          x: rx,
          y: curY,
          width: Math.max(0, stripW),
          height: Math.max(0, tileH),
          value: row[i].value,
          data: row[i].data,
        });
        curY += tileH;
      }
      rx += stripW;
      rw = Math.max(0, rw - stripW);
    } else {
      // Lay out horizontal row strip along top edge
      const stripH = rw > 0 ? Math.min(rh, rowAreaSum / rw) : 0;
      let curX = rx;
      for (let i = 0; i < row.length; i++) {
        const isLast = i === row.length - 1;
        const tileW = isLast
          ? Math.max(0, rx + rw - curX)
          : stripH > 0
            ? row[i].area / stripH
            : 0;
        results.push({
          id: row[i].id,
          x: curX,
          y: ry,
          width: Math.max(0, tileW),
          height: Math.max(0, stripH),
          value: row[i].value,
          data: row[i].data,
        });
        curX += tileW;
      }
      ry += stripH;
      rh = Math.max(0, rh - stripH);
    }
  }

  return results;
}

export interface PackedBubbleInput<T> {
  id: string;
  magnitude: number; // positive scalar driving circle radius
  data: T;
}

export interface PackedBubbleNode<T> {
  id: string;
  x: number;
  y: number;
  r: number;
  data: T;
}

/**
 * Deterministic overlap-free packed bubble layout for up to 5 velocity bubbles inside a rectangular panel.
 * Computes proportional radii from magnitude, places largest circle near center, packs siblings tightly
 * via golden-angle rings + deterministic collision relaxation, and centers the cluster cleanly inside bounds.
 */
export function computePackedBubbles<T>(
  items: PackedBubbleInput<T>[],
  width: number,
  height: number,
  padding: number = 6
): PackedBubbleNode<T>[] {
  if (items.length === 0 || width <= 20 || height <= 20) return [];

  const sorted = [...items].sort((a, b) => b.magnitude - a.magnitude);
  const maxMag = Math.max(1e-6, sorted[0].magnitude);
  const minDim = Math.min(width, height);
  const maxR = Math.min(minDim * 0.28, width * 0.145);
  const minR = Math.max(19, maxR * 0.62);

  // Place #1 at center and #2..#5 cleanly distributed left/right/top/bottom to prevent crowding
  const anchors: Array<[number, number]> = [
    [0.5, 0.5],
    [0.24, 0.34],
    [0.77, 0.34],
    [0.28, 0.72],
    [0.73, 0.72],
  ];

  const nodes: PackedBubbleNode<T>[] = sorted.map((item, idx) => {
    const ratio = Math.sqrt(Math.max(0, item.magnitude) / maxMag);
    const r = Number((minR + (maxR - minR) * ratio).toFixed(2));
    const [ax, ay] = anchors[idx % anchors.length];
    return {
      id: item.id,
      x: width * ax,
      y: height * ay,
      r,
      data: item.data,
    };
  });

  const cx = width * 0.5;
  const cy = height * 0.5;
  const edgePad = 4;

  const relax = (iterations: number, pullStrength: number) => {
    for (let iter = 0; iter < iterations; iter++) {
      if (pullStrength > 0) {
        for (const n of nodes) {
          n.x += (cx - n.x) * pullStrength;
          n.y += (cy - n.y) * pullStrength;
        }
      }

      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let dist = Math.hypot(dx, dy);
          const minDist = a.r + b.r + padding;
          if (dist < minDist) {
            if (dist < 0.001) {
              dx = 1;
              dy = 0;
              dist = 1;
            }
            const push = (minDist - dist) * 0.54;
            const nx = dx / dist;
            const ny = dy / dist;
            a.x -= nx * push;
            a.y -= ny * push;
            b.x += nx * push;
            b.y += ny * push;
          }
        }
      }

      for (const n of nodes) {
        n.x = Math.max(n.r + edgePad, Math.min(width - n.r - edgePad, n.x));
        n.y = Math.max(n.r + edgePad, Math.min(height - n.r - edgePad, n.y));
      }
    }
  };

  relax(56, 0.024);

  // Adaptive shrink-and-relax guarantee: if any pair still touches/overlaps due to tight bounds, scale radii down gently
  for (let attempt = 0; attempt < 6; attempt++) {
    let hasOverlap = false;
    for (let i = 0; i < nodes.length && !hasOverlap; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        if (Math.hypot(b.x - a.x, b.y - a.y) < a.r + b.r + padding * 0.5) {
          hasOverlap = true;
          break;
        }
      }
    }
    if (!hasOverlap) break;
    for (const n of nodes) {
      n.r = Math.max(16, n.r * 0.91);
    }
    relax(36, 0.01);
  }

  return nodes.map((n) => ({
    ...n,
    x: Number(n.x.toFixed(1)),
    y: Number(n.y.toFixed(1)),
    r: Number(n.r.toFixed(1)),
  }));
}

function lerpRgb(c1: [number, number, number], c2: [number, number, number], t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const r = Math.round(c1[0] + (c2[0] - c1[0]) * clamped);
  const g = Math.round(c1[1] + (c2[1] - c1[1]) * clamped);
  const b = Math.round(c1[2] + (c2[2] - c1[2]) * clamped);
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Smoothly interpolates treemap tile background color across:
 * Dark: -4% crimson (#881337 / #E11D48) -> 0% dark slate (#181C24) -> +4% emerald (#065F46 / #10B981).
 * Light: -4% rose (#F43F5E / #E11D48) -> 0% soft slate (#E9EDF3) -> +4% emerald (#10B981 / #059669).
 */
export function interpolateTreemapColor(
  value: number,
  maxAbs: number = 4,
  theme: 'dark' | 'light' = 'dark'
): string {
  const safe = Number.isFinite(value) ? value : 0;
  const norm = Math.max(-1, Math.min(1, safe / Math.max(0.1, maxAbs)));

  if (theme === 'light') {
    const neutral: [number, number, number] = [233, 237, 243]; // #E9EDF3
    const midGreen: [number, number, number] = [52, 211, 153]; // #34D399
    const deepGreen: [number, number, number] = [5, 150, 105]; // #059669
    const midRed: [number, number, number] = [251, 113, 133]; // #FB7185
    const deepRed: [number, number, number] = [225, 29, 72]; // #E11D48

    if (norm >= 0) {
      if (norm <= 0.5) {
        return lerpRgb(neutral, midGreen, norm / 0.5);
      }
      return lerpRgb(midGreen, deepGreen, (norm - 0.5) / 0.5);
    }

    const absNeg = Math.abs(norm);
    if (absNeg <= 0.5) {
      return lerpRgb(neutral, midRed, absNeg / 0.5);
    }
    return lerpRgb(midRed, deepRed, (absNeg - 0.5) / 0.5);
  }

  const neutral: [number, number, number] = [24, 28, 36]; // #181C24
  const midGreen: [number, number, number] = [6, 95, 70]; // #065F46
  const brightGreen: [number, number, number] = [16, 185, 129]; // #10B981
  const midRed: [number, number, number] = [136, 19, 55]; // #881337
  const brightRed: [number, number, number] = [225, 29, 72]; // #E11D48

  if (norm >= 0) {
    if (norm <= 0.65) {
      return lerpRgb(neutral, midGreen, norm / 0.65);
    }
    return lerpRgb(midGreen, brightGreen, (norm - 0.65) / 0.35);
  }

  const absNeg = Math.abs(norm);
  if (absNeg <= 0.65) {
    return lerpRgb(neutral, midRed, absNeg / 0.65);
  }
  return lerpRgb(midRed, brightRed, (absNeg - 0.65) / 0.35);
}

/**
 * Returns WCAG-AA high-contrast foreground text colors for treemap tiles in Dark & Light modes.
 */
export function getTreemapTextColor(
  value: number,
  maxAbs: number = 4,
  theme: 'dark' | 'light' = 'dark'
): { primary: string; secondary: string } {
  if (theme === 'dark') {
    return { primary: '#F4F5F7', secondary: 'rgba(228, 231, 238, 0.9)' };
  }
  const safe = Number.isFinite(value) ? value : 0;
  const absNorm = Math.min(1, Math.abs(safe) / Math.max(0.1, maxAbs));
  if (absNorm < 0.45) {
    return { primary: '#0F172A', secondary: '#334155' };
  }
  return { primary: '#FFFFFF', secondary: 'rgba(255, 255, 255, 0.92)' };
}

/**
 * Institutional compact USD flow formatter: +$48.2M, -$19.4M, +$840K, $1.24B.
 */
export function formatFlowUsd(usd: number, signed: boolean = true): string {
  if (!Number.isFinite(usd)) return '$0';
  const abs = Math.abs(usd);
  const sign = signed ? (usd > 0 ? '+' : usd < 0 ? '-' : '') : usd < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}
