import type { VolumeProfileSnapshot } from './infernoCore';
import type { Candle, VolumeProfileBin, VolumeProfileResult } from './types';

export const DEFAULT_VOLUME_PROFILE_BINS = 80;
export const VALUE_AREA_TARGET_SHARE = 0.7;

/**
 * Buckets the candle array into 80 equal-width price bins (distributing candle
 * volume proportionally across intersected high-low ranges) to compute exact
 * Point of Control (POC) and the 70% Value Area (VAH and VAL) expanding outward from POC.
 */
export function computeVolumeProfile(
  candles: Candle[],
  binCount: number = DEFAULT_VOLUME_PROFILE_BINS
): VolumeProfileResult {
  const safeBins = Math.max(1, Math.floor(binCount));

  if (candles.length === 0) {
    return {
      binCount: safeBins,
      minPrice: 0,
      maxPrice: 0,
      binSize: 0,
      totalVolume: 0,
      poc: 0,
      pocBinIndex: 0,
      vah: 0,
      val: 0,
      valueAreaVolumePct: 0,
      bins: [],
      hvns: [],
      lvns: [],
    };
  }

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  for (let i = 0; i < candles.length; i++) {
    if (candles[i].low < minPrice) minPrice = candles[i].low;
    if (candles[i].high > maxPrice) maxPrice = candles[i].high;
  }

  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice)) {
    return {
      binCount: safeBins,
      minPrice: 0,
      maxPrice: 0,
      binSize: 0,
      totalVolume: 0,
      poc: 0,
      pocBinIndex: 0,
      vah: 0,
      val: 0,
      valueAreaVolumePct: 0,
      bins: [],
      hvns: [],
      lvns: [],
    };
  }

  const priceSpan = maxPrice - minPrice;
  const binSize = priceSpan > 1e-12 ? priceSpan / safeBins : 1e-4;
  const binVolumes = new Array<number>(safeBins).fill(0);
  let totalVolume = 0;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const vol = Math.max(0, c.volume);
    if (vol <= 0) continue;

    totalVolume += vol;
    const candleSpan = c.high - c.low;

    if (candleSpan <= 1e-12 || priceSpan <= 1e-12) {
      const idx = Math.min(
        safeBins - 1,
        Math.max(0, Math.floor((c.close - minPrice) / binSize))
      );
      binVolumes[idx] += vol;
      continue;
    }

    const startIdx = Math.min(
      safeBins - 1,
      Math.max(0, Math.floor((c.low - minPrice) / binSize))
    );
    const endIdx = Math.min(
      safeBins - 1,
      Math.max(0, Math.floor((c.high - minPrice) / binSize))
    );

    let overlapSum = 0;
    const overlaps: Array<{ idx: number; width: number }> = [];

    for (let b = startIdx; b <= endIdx; b++) {
      const bLow = minPrice + b * binSize;
      const bHigh = b === safeBins - 1 ? maxPrice : minPrice + (b + 1) * binSize;
      const overlap = Math.max(0, Math.min(c.high, bHigh) - Math.max(c.low, bLow));
      if (overlap > 0) {
        overlaps.push({ idx: b, width: overlap });
        overlapSum += overlap;
      }
    }

    if (overlapSum <= 1e-12) {
      binVolumes[startIdx] += vol;
    } else {
      for (const item of overlaps) {
        binVolumes[item.idx] += vol * (item.width / overlapSum);
      }
    }
  }

  // Locate POC (highest-volume bin)
  let pocBinIndex = 0;
  let maxBinVol = -1;
  for (let b = 0; b < safeBins; b++) {
    if (binVolumes[b] > maxBinVol) {
      maxBinVol = binVolumes[b];
      pocBinIndex = b;
    }
  }

  // Expand 70% Value Area outward from POC
  const targetVol = totalVolume * VALUE_AREA_TARGET_SHARE;
  let lowIdx = pocBinIndex;
  let highIdx = pocBinIndex;
  let cumVol = binVolumes[pocBinIndex];

  while (cumVol < targetVol && (lowIdx > 0 || highIdx < safeBins - 1)) {
    const canGoDown = lowIdx > 0;
    const canGoUp = highIdx < safeBins - 1;
    const downVol = canGoDown ? binVolumes[lowIdx - 1] : -1;
    const upVol = canGoUp ? binVolumes[highIdx + 1] : -1;

    if (upVol >= downVol && canGoUp) {
      highIdx += 1;
      cumVol += binVolumes[highIdx];
    } else if (canGoDown) {
      lowIdx -= 1;
      cumVol += binVolumes[lowIdx];
    } else {
      break;
    }
  }

  const bins: VolumeProfileBin[] = new Array(safeBins);
  for (let b = 0; b < safeBins; b++) {
    const bLow = minPrice + b * binSize;
    const bHigh = b === safeBins - 1 ? maxPrice : minPrice + (b + 1) * binSize;
    const midpoint = (bLow + bHigh) / 2;
    bins[b] = {
      index: b,
      low: Number(bLow.toFixed(4)),
      high: Number(bHigh.toFixed(4)),
      midpoint: Number(midpoint.toFixed(4)),
      volume: Number(binVolumes[b].toFixed(4)),
      sharePct:
        totalVolume > 0 ? Number(((binVolumes[b] / totalVolume) * 100).toFixed(3)) : 0,
      inValueArea: b >= lowIdx && b <= highIdx,
    };
  }

  const poc = bins[pocBinIndex].midpoint;
  const val = bins[lowIdx].low;
  const vah = bins[highIdx].high;
  const valueAreaVolumePct =
    totalVolume > 0 ? Number(((cumVol / totalVolume) * 100).toFixed(2)) : 0;

  const { hvns, lvns } = detectHvnLvnFromBins(bins, totalVolume, poc);

  return {
    binCount: safeBins,
    minPrice: Number(minPrice.toFixed(4)),
    maxPrice: Number(maxPrice.toFixed(4)),
    binSize: Number(binSize.toFixed(6)),
    totalVolume: Number(totalVolume.toFixed(4)),
    poc,
    pocBinIndex,
    vah,
    val,
    valueAreaVolumePct,
    bins,
    hvns,
    lvns,
  };
}

function detectHvnLvnFromBins(
  bins: VolumeProfileBin[],
  totalVolume: number,
  poc: number
): { hvns: number[]; lvns: number[] } {
  if (bins.length < 3 || totalVolume <= 0) {
    return {
      hvns: poc > 0 ? [poc] : [],
      lvns: [],
    };
  }

  const meanVol = totalVolume / bins.length;
  const hvns: number[] = [];
  const lvns: number[] = [];

  for (let i = 1; i < bins.length - 1; i++) {
    const prev = bins[i - 1].volume;
    const cur = bins[i].volume;
    const next = bins[i + 1].volume;

    if (cur >= prev && cur >= next && cur > meanVol * 1.35) {
      hvns.push(bins[i].midpoint);
    } else if (cur <= prev && cur <= next && cur < meanVol * 0.55) {
      lvns.push(bins[i].midpoint);
    }
  }

  if (hvns.length === 0 && poc > 0) {
    hvns.push(poc);
  }

  return { hvns, lvns };
}

/**
 * Extracts High Volume Nodes (HVNs > 1.35x mean) and Low Volume Nodes (LVNs < 0.55x mean)
 * from the 80-bin profile to feed directly into verbatim infernoCore.buildCraneConfluenceInputs.
 */
export function extractVolumeProfileSnapshot(
  vp: VolumeProfileResult
): VolumeProfileSnapshot {
  if (Array.isArray(vp.hvns) && Array.isArray(vp.lvns)) {
    return {
      poc: vp.poc,
      vah: vp.vah,
      val: vp.val,
      hvns: vp.hvns.length > 0 ? vp.hvns : vp.poc > 0 ? [vp.poc] : [],
      lvns: vp.lvns,
    };
  }

  const { hvns, lvns } = detectHvnLvnFromBins(vp.bins, vp.totalVolume, vp.poc);
  return {
    poc: vp.poc,
    vah: vp.vah,
    val: vp.val,
    hvns,
    lvns,
  };
}
