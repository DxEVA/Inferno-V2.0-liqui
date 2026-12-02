/**
 * Deterministic Crane Strike Audit & Multi-Asset Radar Scanner for Socratic Tutor.
 * Backed strictly by src/quant/infernoCore.ts and src/quant/craneStrike.ts (zero mocked metrics).
 * Features 60-second per-(symbol,interval) cache and throttled parallel fetches (batch size 3).
 */

import type { CraneState, PlaybookSetupRank } from './infernoCore';
import { evaluateCraneStrike, resolveHtfInterval } from './craneStrike';
import { computeGannSquareOf9 } from './gann';
import { computeDualHurst } from './hurst';
import { detectOrderBlocks } from './orderBlocks';
import type {
  Candle,
  CraneStrikeResult,
  GateStatus,
  HtfInterval,
  InfernoInterval,
  InfernoSymbol,
  OrderBookSnapshot,
  TradeDirection,
} from './types';
import { computeVolumeProfile } from './volumeProfile';
import { CURATED_CRYPTO_ROSTER, formatCryptoPrice } from '../services/cryptoUniverse';
import {
  fetchFuturesDerivativesMetrics,
  fetchHistoricalCandles,
  fetchInitialOrderBook,
  fetchPerpMarkBasisPct,
} from '../services/infernoCandleService';

export interface CraneAuditGateSummary {
  gate: 0 | 1 | 2 | 3 | 4 | 5;
  name: string;
  status: GateStatus;
  reason: string;
}

export interface CraneAuditCardData {
  symbol: InfernoSymbol;
  interval: InfernoInterval;
  htfInterval: HtfInterval;
  direction: TradeDirection;
  currentPrice: number;
  state: CraneState;
  craneScore: number;
  verdict: CraneStrikeResult['verdict'];
  vetoReason: string | null;
  vetoedByGate: number | null;
  hurst: number;
  hurstRegime: string;
  gate0: {
    status: GateStatus;
    macroRegime: string;
    sizeMultiplier: number;
    reason: string;
  };
  gates: CraneAuditGateSummary[];
  geometry: {
    entry: number;
    stopLoss: number;
    tp1Poc: number;
    netRR: number;
    direction: TradeDirection;
    isCoreG5: boolean;
  } | null;
  evaluatedAt: number;
}

export interface CraneRadarRow {
  rank: number;
  symbol: InfernoSymbol;
  interval: InfernoInterval;
  htfInterval: HtfInterval;
  currentPrice: number;
  state: CraneState;
  craneScore: number;
  hurst: number;
  vetoCode: string;
  vetoOrTriggerNote: string;
  playbookRank: PlaybookSetupRank;
}

export interface CraneRadarTableData {
  interval: InfernoInterval;
  htfInterval: HtfInterval;
  scannedCount: number;
  rows: CraneRadarRow[];
  evaluatedAt: number;
}

export interface CraneAuditMacroBridge {
  macroRegimeLabel: string;
  fedNetLiqDeltaPct: number;
  cryptoAssetZScore: number;
  goldAssetZScore: number;
  btcFundingRate: number;
  ethFundingRate: number;
  btcCvd1sUsd: number;
  paxgCvd1sUsd: number;
  btcPaxgRatioHistory: number[];
  activeSymbol?: InfernoSymbol;
  activeInterval?: InfernoInterval;
  activeDirection?: TradeDirection;
  activeCraneStrike?: CraneStrikeResult | null;
  activeOrderBook?: OrderBookSnapshot | null;
}

const AUDIT_CACHE_TTL_MS = 60_000;
const auditCache = new Map<string, { cachedAt: number; data: CraneAuditCardData }>();

const VALID_INTERVALS = new Set<InfernoInterval>(['1m', '5m', '15m', '1h', '4h']);
const VALID_RADAR_INTERVALS = new Set<InfernoInterval>(['15m', '1h', '4h']);

export function normalizeAuditSymbol(raw: unknown, fallback: InfernoSymbol = 'BTCUSDT'): InfernoSymbol {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return fallback;
  if (cleaned.endsWith('USDT')) return cleaned;
  // Common shorthands like "BTC", "ETH", "SOL", "SUI", "GOLD", "PAXG"
  if (cleaned === 'GOLD' || cleaned === 'XAU' || cleaned === 'XAUUSD') return 'PAXGUSDT';
  return `${cleaned}USDT`;
}

export function normalizeAuditInterval(
  raw: unknown,
  fallback: InfernoInterval = '15m'
): InfernoInterval {
  if (typeof raw !== 'string') return fallback;
  const lower = raw.trim().toLowerCase() as InfernoInterval;
  return VALID_INTERVALS.has(lower) ? lower : fallback;
}

export function normalizeRadarInterval(
  raw: unknown,
  fallback: InfernoInterval = '15m'
): InfernoInterval {
  if (typeof raw !== 'string') return fallback;
  const lower = raw.trim().toLowerCase() as InfernoInterval;
  return VALID_RADAR_INTERVALS.has(lower) ? lower : fallback;
}

export const CRANE_STATE_PRIORITY: Record<CraneState, number> = {
  STRIKE: 4,
  ARMED: 3,
  STALKING: 2,
  DORMANT: 1,
};

/**
 * Maps verbose Gate 0–5 veto strings or armed states to crisp, non-truncating radar table codes.
 */
export function formatCompactVetoCode(params: {
  state: CraneState;
  vetoedByGate: number | null;
  vetoReason?: string | null;
  geometry?: { direction: TradeDirection; netRR: number } | null;
}): string {
  if (params.state === 'STRIKE' || params.state === 'ARMED') {
    if (params.geometry && Number.isFinite(params.geometry.netRR)) {
      return `${params.geometry.direction} ${params.geometry.netRR.toFixed(1)}R`;
    }
    return params.state === 'STRIKE' ? 'STRIKE READY' : 'ARMED';
  }

  switch (params.vetoedByGate) {
    case 0:
      return 'G0: Macro Veto';
    case 1:
      return 'G1: Hurst Noise';
    case 2:
      return 'G2: Killzone/Gann';
    case 3:
      return 'G3: Low Liq';
    case 4:
      return 'G4: No MSS';
    case 5:
      return 'G5: R:R < 3R';
    default:
      break;
  }

  const lower = (params.vetoReason ?? '').toLowerCase();
  if (lower.includes('hurst') || lower.includes('random') || lower.includes('noise') || lower.includes('gate 1')) {
    return 'G1: Hurst Noise';
  }
  if (lower.includes('killzone') || lower.includes('gann') || lower.includes('order block') || lower.includes('gate 2')) {
    return 'G2: Killzone/Gann';
  }
  if (lower.includes('liq') || lower.includes('spread') || lower.includes('funding') || lower.includes('oi') || lower.includes('gate 3')) {
    return 'G3: Low Liq';
  }
  if (lower.includes('mss') || lower.includes('fvg') || lower.includes('absorption') || lower.includes('cvd') || lower.includes('gate 4')) {
    return 'G4: No MSS';
  }
  if (lower.includes('r:r') || lower.includes('3r') || lower.includes('3.0r') || lower.includes('geometry') || lower.includes('gate 5')) {
    return 'G5: R:R < 3R';
  }
  if (lower.includes('macro') || lower.includes('gate 0')) {
    return 'G0: Macro Veto';
  }
  return params.state === 'STALKING' ? 'Stalking' : 'Stand Down';
}

/**
 * Pure comparator & PlaybookSetupRank mapper for Multi-Asset Crane Radar rows.
 * Ranks strictly: STRIKE > ARMED > STALKING > DORMANT, tie-broken by craneScore desc, then symbol asc.
 */
export function rankCraneRadarItems(
  audits: CraneAuditCardData[]
): CraneRadarRow[] {
  const sorted = [...audits].sort((a, b) => {
    const stateDiff = CRANE_STATE_PRIORITY[b.state] - CRANE_STATE_PRIORITY[a.state];
    if (stateDiff !== 0) return stateDiff;
    if (b.craneScore !== a.craneScore) return b.craneScore - a.craneScore;
    return a.symbol.localeCompare(b.symbol);
  });

  return sorted.map((item, idx) => {
    const rank = idx + 1;
    const status: PlaybookSetupRank['status'] =
      item.state === 'STRIKE'
        ? 'READY'
        : item.state === 'ARMED' || item.state === 'STALKING'
          ? 'STALKING'
          : 'INACTIVE';

    const triggerNote =
      item.state === 'STRIKE' || item.state === 'ARMED'
        ? item.geometry
          ? `${item.geometry.direction} CE50 ${formatCryptoPrice(item.geometry.entry)} · ${item.geometry.netRR.toFixed(2)}R`
          : 'Confluence armed near HTF level'
        : item.vetoReason
          ? item.vetoReason
          : item.vetoedByGate !== null
            ? `Gate ${item.vetoedByGate} veto`
            : `H=${item.hurst.toFixed(2)} (${item.hurstRegime.replace(/_/g, ' ').toLowerCase()})`;

    const vetoCode = formatCompactVetoCode({
      state: item.state,
      vetoedByGate: item.vetoedByGate,
      vetoReason: item.vetoReason,
      geometry: item.geometry,
    });

    const playbookRank: PlaybookSetupRank = {
      id: `${item.symbol}-${item.interval}`,
      rank,
      name: `${item.symbol} ${item.interval}`,
      mechanism: `Crane Strike ${item.htfInterval}/${item.interval}`,
      score: item.craneScore,
      status,
      rrProfile: item.geometry ? `${item.geometry.netRR.toFixed(2)}R` : '--',
      triggerNote,
    };

    return {
      rank,
      symbol: item.symbol,
      interval: item.interval,
      htfInterval: item.htfInterval,
      currentPrice: item.currentPrice,
      state: item.state,
      craneScore: item.craneScore,
      hurst: item.hurst,
      vetoCode,
      vetoOrTriggerNote: triggerNote,
      playbookRank,
    };
  });
}

export function buildAuditCardFromResult(
  result: CraneStrikeResult,
  currentPrice: number,
  hurst: number,
  hurstRegime: string
): CraneAuditCardData {
  const g5Core = result.coreEvaluation.gates.g5Geometry;
  const risk = result.riskGeometry;
  const geometry = g5Core
    ? {
        entry: g5Core.entry,
        stopLoss: g5Core.stopLoss,
        tp1Poc: g5Core.tp1Poc,
        netRR: g5Core.netRR,
        direction: g5Core.direction,
        isCoreG5: true,
      }
    : risk
      ? {
          entry: risk.entryPrice,
          stopLoss: risk.stopLoss,
          tp1Poc: risk.targetPrice,
          netRR: risk.rrRatio,
          direction: risk.direction,
          isCoreG5: false,
        }
      : null;

  const g0 = result.gates[0];
  return {
    symbol: result.symbol,
    interval: result.interval,
    htfInterval: result.htfInterval,
    direction: result.direction,
    currentPrice,
    state: result.craneState,
    craneScore: result.craneScore,
    verdict: result.verdict,
    vetoReason: result.craneVetoReason,
    vetoedByGate: result.vetoedByGate,
    hurst: Number(hurst.toFixed(3)),
    hurstRegime,
    gate0: {
      status: g0.status,
      macroRegime: String(g0.metrics.regime ?? ''),
      sizeMultiplier: Number(g0.metrics.sizeMultiplier ?? result.sizeMultiplier),
      reason: g0.reason,
    },
    gates: result.gates.map((g) => ({
      gate: g.gate,
      name: g.name,
      status: g.status,
      reason: g.reason,
    })),
    geometry,
    evaluatedAt: result.evaluatedAt,
  };
}

/**
 * Formats a minimal, token-efficient deterministic JSON payload for Gemini functionResponse
 * (2-decimal price/RR, 3-decimal Hurst, 1-line vetoReason, zero verbose gate sub-objects).
 */
export function auditCardToFunctionResponse(card: CraneAuditCardData): Record<string, unknown> {
  const round2 = (n: number): number => Number(n.toFixed(2));
  const vetoCode = formatCompactVetoCode({
    state: card.state,
    vetoedByGate: card.vetoedByGate,
    vetoReason: card.vetoReason,
    geometry: card.geometry,
  });
  const compactVeto = card.vetoReason
    ? card.vetoReason.replace(/\s+/g, ' ').trim().slice(0, 120)
    : null;

  return {
    ok: true,
    symbol: card.symbol,
    interval: card.interval,
    htfInterval: card.htfInterval,
    price: round2(card.currentPrice),
    state: card.state,
    score: card.craneScore,
    hurst: Number(card.hurst.toFixed(3)),
    vetoedByGate: card.vetoedByGate,
    vetoCode,
    vetoReason: compactVeto,
    ...(card.geometry
      ? {
          direction: card.geometry.direction,
          entry: round2(card.geometry.entry),
          stopLoss: round2(card.geometry.stopLoss),
          tp1: round2(card.geometry.tp1Poc),
          netRR: round2(card.geometry.netRR),
        }
      : {}),
  };
}

/**
 * Formats a minimal top-5 Crane Radar JSON payload for Gemini functionResponse
 * ({ rank, symbol, state, score, hurst, vetoCode } only — no verbose gate sub-objects or candle arrays).
 */
export function radarToFunctionResponse(radar: CraneRadarTableData): Record<string, unknown> {
  return {
    ok: true,
    interval: radar.interval,
    htfInterval: radar.htfInterval,
    scannedCount: radar.scannedCount,
    top5: radar.rows.slice(0, 5).map((r) => ({
      rank: r.rank,
      symbol: r.symbol,
      state: r.state,
      score: r.craneScore,
      hurst: Number(r.hurst.toFixed(3)),
      vetoCode: r.vetoCode,
    })),
  };
}

/**
 * Executes a full Crane Strike audit for ANY Binance Spot USDT pair & interval.
 * Uses the active desk's live evaluation directly if symbol & interval match and are already hydrated;
 * otherwise fetches 1,000 LTF + 300 HTF klines (with index-9 takerBuyVolume) from Binance keyless REST
 * and evaluates strictly via src/quant/craneStrike.ts + src/quant/infernoCore.ts.
 */
export async function runCraneStrikeAudit(params: {
  symbol?: string;
  interval?: InfernoInterval;
  direction?: TradeDirection;
  bridge: CraneAuditMacroBridge;
  signal?: AbortSignal;
}): Promise<CraneAuditCardData> {
  const symbol = normalizeAuditSymbol(params.symbol, params.bridge.activeSymbol ?? 'BTCUSDT');
  const interval = normalizeAuditInterval(params.interval, params.bridge.activeInterval ?? '15m');
  const direction: TradeDirection = params.direction ?? params.bridge.activeDirection ?? 'LONG';
  const htfInterval = resolveHtfInterval(interval);

  // Fast path: reuse live hydrated Crane Strike evaluation when matching active desk
  if (
    params.bridge.activeCraneStrike &&
    params.bridge.activeSymbol === symbol &&
    params.bridge.activeInterval === interval &&
    params.bridge.activeDirection === direction
  ) {
    const active = params.bridge.activeCraneStrike;
    const activeHurst = active.coreEvaluation.gates.g1Regime.hurst;
    const activeRegime = active.coreEvaluation.gates.g1Regime.regime;
    const livePrice =
      params.bridge.activeOrderBook?.bestBid && params.bridge.activeOrderBook?.bestAsk
        ? (params.bridge.activeOrderBook.bestBid + params.bridge.activeOrderBook.bestAsk) / 2
        : active.riskGeometry?.entryPrice ?? 0;
    const card = buildAuditCardFromResult(active, livePrice, activeHurst, activeRegime);
    auditCache.set(`${symbol}:${interval}:${direction}`, { cachedAt: Date.now(), data: card });
    return card;
  }

  const cacheKey = `${symbol}:${interval}:${direction}`;
  const cached = auditCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < AUDIT_CACHE_TTL_MS) {
    return cached.data;
  }

  const [ltfCandles, htfCandles, markSpotBasisPct, derivMetrics, orderBook] = await Promise.all([
    fetchHistoricalCandles(symbol, interval, params.signal, 1000),
    fetchHistoricalCandles(symbol, htfInterval, params.signal, 300).catch(() => [] as Candle[]),
    fetchPerpMarkBasisPct(symbol, params.signal).catch(() => 0),
    fetchFuturesDerivativesMetrics(symbol, params.signal).catch(
      () => ({} as { fundingRateZScore?: number; oiDeltaFlushPct?: number })
    ),
    fetchInitialOrderBook(symbol, params.signal).catch(() => null),
  ]);

  const effectiveHtf = htfCandles.length >= 97 ? htfCandles : ltfCandles;
  const currentPrice = ltfCandles[ltfCandles.length - 1]?.close ?? 0;
  const dualHurst = computeDualHurst(effectiveHtf, params.bridge.btcPaxgRatioHistory);
  const gann = computeGannSquareOf9(effectiveHtf, undefined, currentPrice);
  const orderBlocks = detectOrderBlocks(ltfCandles);
  const volumeProfile = computeVolumeProfile(ltfCandles, 80);

  const isGold = symbol === 'PAXGUSDT';
  const assetZScore = isGold
    ? params.bridge.goldAssetZScore
    : params.bridge.cryptoAssetZScore;
  const fundingRate =
    symbol === 'BTCUSDT'
      ? params.bridge.btcFundingRate
      : symbol === 'ETHUSDT'
        ? params.bridge.ethFundingRate
        : 0;
  const cvd1sUsd = isGold ? params.bridge.paxgCvd1sUsd : params.bridge.btcCvd1sUsd;

  const evalResult = evaluateCraneStrike({
    symbol,
    interval,
    htfInterval,
    htfCandles: effectiveHtf,
    ltfCandles,
    direction,
    currentPrice,
    macroRegimeLabel: params.bridge.macroRegimeLabel,
    fedNetLiqDeltaPct: params.bridge.fedNetLiqDeltaPct,
    assetZScore,
    dualHurst,
    orderBlocks,
    volumeProfile,
    gann,
    fundingRate,
    markSpotBasisPct,
    fundingRateZScore: derivMetrics.fundingRateZScore,
    oiDeltaFlushPct: derivMetrics.oiDeltaFlushPct,
    cvd1sUsd,
    orderBook,
  });

  const card = buildAuditCardFromResult(
    evalResult,
    currentPrice,
    evalResult.coreEvaluation.gates.g1Regime.hurst,
    evalResult.coreEvaluation.gates.g1Regime.regime
  );
  auditCache.set(cacheKey, { cachedAt: Date.now(), data: card });
  return card;
}

/**
 * Scans the curated 10-asset crypto roster (or custom list) in throttled parallel batches of 3,
 * runs every asset through exact evaluateCraneStrike(), and returns a PlaybookSetupRank-ordered table.
 */
export async function scanCraneRadar(params: {
  symbols?: string[];
  interval?: InfernoInterval;
  direction?: TradeDirection;
  bridge: CraneAuditMacroBridge;
  signal?: AbortSignal;
}): Promise<CraneRadarTableData> {
  const interval = normalizeRadarInterval(params.interval, '15m');
  const htfInterval = resolveHtfInterval(interval);
  const rawList =
    Array.isArray(params.symbols) && params.symbols.length > 0
      ? params.symbols
      : [...CURATED_CRYPTO_ROSTER];

  const uniqueSymbols = Array.from(
    new Set(rawList.map((s) => normalizeAuditSymbol(s)).filter(Boolean))
  ).slice(0, 12);

  const results: CraneAuditCardData[] = [];
  const BATCH_SIZE = 3;

  for (let i = 0; i < uniqueSymbols.length; i += BATCH_SIZE) {
    if (params.signal?.aborted) break;
    const batch = uniqueSymbols.slice(i, i + BATCH_SIZE);
    const settled = await Promise.allSettled(
      batch.map((sym) =>
        runCraneStrikeAudit({
          symbol: sym,
          interval,
          direction: params.direction,
          bridge: params.bridge,
          signal: params.signal,
        })
      )
    );
    for (const item of settled) {
      if (item.status === 'fulfilled') {
        results.push(item.value);
      }
    }
  }

  const rows = rankCraneRadarItems(results);
  return {
    interval,
    htfInterval,
    scannedCount: rows.length,
    rows,
    evaluatedAt: Date.now(),
  };
}

/**
 * Deterministic offline parser for Crane Strike Audit & Crypto Radar prompts.
 * Matches prompts like "Run Crane Audit", "Audit SOLUSDT 1h", "Scan Crypto Radar", "Scan 4h radar".
 */
export function parseOfflineCraneCommands(
  prompt: string
): Array<{ name: 'run_crane_strike_audit' | 'scan_crane_radar'; args: Record<string, unknown> }> {
  const trimmed = prompt.trim();
  const lower = trimmed.toLowerCase();

  // Detect interval hint if present
  const ivMatch = lower.match(/\b(1m|5m|15m|1h|4h)\b/);
  const intervalHint = ivMatch ? ivMatch[1] : undefined;

  // Detect Radar Scan commands
  if (
    lower.includes('radar') ||
    (lower.includes('scan') &&
      (lower.includes('crypto') ||
        lower.includes('market') ||
        lower.includes('roster') ||
        lower.includes('assets') ||
        lower.includes('crane')))
  ) {
    const args: Record<string, unknown> = {};
    if (intervalHint && VALID_RADAR_INTERVALS.has(intervalHint as InfernoInterval)) {
      args.interval = intervalHint;
    }
    return [{ name: 'scan_crane_radar', args }];
  }

  // Detect Crane Audit commands
  if (
    lower.includes('crane audit') ||
    lower.includes('crane strike') ||
    lower.includes('run audit') ||
    /\baudit\s+([a-z]{2,10}(?:usdt)?)\b/i.test(trimmed)
  ) {
    const args: Record<string, unknown> = {};
    const symMatch = trimmed.match(
      /\b(BTC|ETH|SOL|BNB|XRP|LINK|AVAX|SUI|DOGE|PAXG|[A-Z]{2,8}USDT)(?:USDT)?\b/i
    );
    if (symMatch) {
      const token = symMatch[0].toUpperCase();
      if (
        token !== 'CRANE' &&
        token !== 'AUDIT' &&
        token !== 'SETUP' &&
        token !== 'RUN' &&
        token !== 'CURRENT'
      ) {
        args.symbol = normalizeAuditSymbol(token);
      }
    }
    if (intervalHint) {
      args.interval = intervalHint;
    }
    return [{ name: 'run_crane_strike_audit', args }];
  }

  return [];
}

/**
 * Deterministic Jane Street Socratic commentary accompanying an offline Crane Audit or Radar scan.
 */
export function generateOfflineCraneSocraticReply(params: {
  audit?: CraneAuditCardData;
  radar?: CraneRadarTableData;
}): string {
  if (params.radar) {
    const top = params.radar.rows[0];
    if (!top) {
      return `The ${params.radar.interval} crypto radar returned no hydrated pairs from Binance spot klines. Which specific pair and liquidity window do you want to verify first?`;
    }
    const dormantCount = params.radar.rows.filter((r) => r.state === 'DORMANT').length;
    const activeCount = params.radar.rows.length - dormantCount;
    return `Scanned ${params.radar.scannedCount} institutional USDT pairs on ${params.radar.interval}/${params.radar.htfInterval}: ${activeCount} active setups and ${dormantCount} dormant, led by ${top.symbol} (${top.state}, score ${top.craneScore}/100, Hurst ${top.hurst.toFixed(3)}). When most of the tape sits dormant, forcing size into the highest-scoring residual pair often buys noise—what structural confluence separates ${top.symbol} from the rest of the book right now?`;
  }

  if (params.audit) {
    const a = params.audit;
    if (a.state === 'STRIKE' || a.state === 'ARMED') {
      const geomText = a.geometry
        ? `CE50 entry ${formatCryptoPrice(a.geometry.entry)}, stop ${formatCryptoPrice(a.geometry.stopLoss)}, TP1 ${formatCryptoPrice(a.geometry.tp1Poc)} (${a.geometry.netRR.toFixed(2)}R)`
        : 'live structural geometry';
      return `${a.symbol} ${a.interval}/${a.htfInterval} evaluated ${a.state} at ${a.craneScore}/100 with Hurst at ${a.hurst.toFixed(3)} and ${geomText}. Even an armed alignment fails if passive bids pull on the retest—what exact 1-second order-flow print invalidates this thesis before your stop is hit?`;
    }
    const vetoDesc = a.vetoReason
      ? a.vetoReason
      : a.vetoedByGate !== null
        ? `Gate ${a.vetoedByGate} is in hard veto`
        : 'multi-gate alignment is incomplete';
    return `${a.symbol} ${a.interval}/${a.htfInterval} at ${formatCryptoPrice(a.currentPrice)} prints ${a.state} (${a.craneScore}/100) with Hurst at ${a.hurst.toFixed(3)} because ${vetoDesc}. Stepping in front of an active veto turns a high-expectancy engine into discretionary drag—which single gate has to flip before this pair earns risk capital?`;
  }

  return 'Crane Strike evaluation completed. Which gate metric gives you falsifiable evidence of positive expectancy right now?';
}
