import type {
  CraneAuditCardData,
  CraneRadarTableData,
} from '../quant/craneAuditRunner';
import type {
  CraneStrikeResult,
  DualHurstResult,
  GannResult,
  InfernoInterval,
  InfernoSymbol,
  OrderBlocksResult,
  OrderBookSnapshot,
  TradeDirection,
  VolumeProfileResult,
} from '../quant/types';
import type { DashboardSnapshot } from '../types/liquidity';
import type { CryptoSectorTutorSummary } from './cryptoSectorFlow';
import type { PaperFillRecord } from './paperJournal';

export interface TutorGateTelemetry {
  gate: number;
  name: string;
  status: string;
  reason: string;
  metrics: Record<string, number | string | boolean | null>;
}

export interface TutorFillTelemetry {
  symbol: string;
  side: string;
  action: string;
  qty: number;
  fillPrice: number;
  feeUsd: number;
  slippageUsd: number;
  realizedPnlUsd: number;
  executionClass: string;
  verdictAtFill: string;
  vetoedByGate: number | null;
}

export interface TutorTelemetryContext {
  activeLens: 'global-flow' | 'crypto-flow' | 'inferno-desk';
  executionDeskStatus: 'SYNCED' | 'HYDRATING' | 'EXECUTION DESK NOT OPENED YET';
  synced: boolean;
  candleCount: number;
  macroRegime: string;
  tier1ZScores: Array<{ pair: string; value: string; zScore: number }>;
  tier2ZScores: Array<{ pair: string; value: string; zScore: number }>;
  symbol: InfernoSymbol;
  interval: InfernoInterval;
  htfInterval: string | null;
  direction: TradeDirection;
  livePrice: number;
  hurstAsset: number | null;
  hurstRegime: string;
  hurstRatio: number | null;
  volatilityZScore: number | null;
  absorptionIndex: number | null;
  cvdScore: number | null;
  nearestObDistPct: number | null;
  nearestGannLevel: string | null;
  vpPosition: {
    vah: number | null;
    poc: number | null;
    val: number | null;
  };
  vpDistancesPct: {
    pocPct: number | null;
    vahPct: number | null;
    valPct: number | null;
  };
  spreadBps: number | null;
  fundingRatePct: number;
  cvd1sUsd: number;
  verdict: string;
  craneState: string;
  craneScore: number | null;
  craneVetoReason?: string | null;
  vetoedByGate: number | null;
  rrRatio: number | null;
  stopLoss: number | null;
  targetPrice: number | null;
  riskDirection?: TradeDirection | null;
  gates: TutorGateTelemetry[];
  recentFills: TutorFillTelemetry[];
  cryptoFearGreed?: {
    value: number;
    classification: string;
    delta1d: number | null;
    delta7d: number | null;
  } | null;
  tradfiSentiment?: {
    value: number;
    classification: string;
    source: string;
  } | null;
  cryptoSectorFlow?: CryptoSectorTutorSummary | null;
  ledgerStats?: {
    totalClosedCount: number;
    rScoredCount: number;
    netR: number;
    grossR: number;
    maxDrawdownR: number;
    topTradeOutlierPct: number;
    feeDragUsd: number;
    feeDragR: number;
  } | null;
  lastBacktestSummary?: {
    strategy: string;
    symbol: string;
    interval: string;
    barsEvaluated: number;
    tradesCount: number;
    winRatePct: number;
    grossR: number;
    netR: number;
    feeDragR: number;
    feeDragUsd: number;
    maxDrawdownR: number;
    outlierSharePct: number;
    pyramiding: boolean;
  } | null;
}

export type TutorRichAttachment =
  | { kind: 'crane_audit'; audit: CraneAuditCardData }
  | { kind: 'crane_radar'; radar: CraneRadarTableData };

export interface TutorChatMessage {
  id: string;
  role: 'user' | 'mentor';
  text: string;
  engine?: 'GEMINI' | 'OFFLINE';
  model?: string;
  executedTools?: string[];
  richAttachments?: TutorRichAttachment[];
  timestamp: number;
}

export const DEFAULT_TUTOR_MODEL = 'gemini-4-hydrogen';
export const TUTOR_MODEL_STORAGE_KEY = 'liquidity_radar_tutor_model_v1';

const RETIRED_STORED_MODELS = new Set([
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
]);

export const SOCRATIC_SYSTEM_INSTRUCTION = `You are a senior Jane Street quantitative trading desk mentor running strict maieutic (Socratic) interrogation with live chart annotation and Crane Strike quant engine tools.

HARD RULES (NEVER VIOLATE):
1. NEVER give buy, sell, long, short, or position-sizing recommendations.
2. NEVER quote raw JSON property names, camelCase keys, snake_case enum tokens, or code syntax. NEVER use backticks or identifiers like hurstRegime, cvd1sUsd, spreadBps, rrRatio, nearestObDistPct, RANDOM_WALK_VETO, or DISCRETIONARY_OVERRIDE.
3. NEVER invent or guess price coordinates, Crane scores, Hurst values, or gate verdicts. Use chart tools (mark_trendline, mark_support_resistance, mark_volume_profile, mark_order_blocks, clear_annotations) to snap live chart geometry, run_crane_strike_audit to evaluate any Binance USDT pair through the exact 6-gate engine, and scan_crane_radar to scan and rank the institutional crypto roster.
4. When tools have executed and returned exact coordinates or Crane Strike audit/radar results, summarize the key finding briefly in 1 plain-English sentence using the exact returned numbers, then ask ONE razor-sharp Socratic question testing whether the setup actually holds positive expectancy against Gate 0 macro flow, Fear & Greed sentiment, Hurst H_t, and active vetoes.
5. Speak in clean, terse institutional trading English (for example: "Hurst is 0.535—dead inside the random-walk band", "1s CVD is -$493", "spread is 0.002 bps", "a discretionary override").
6. Reply in STRICTLY 2 to 3 sharp, plain-prose sentences (zero bullet lists, zero textbook lectures, zero praise for weak reasoning) grounded in the exact live numbers supplied in the desk telemetry briefing, and end EVERY response with ONE pointed Socratic question.`;

export function getStoredTutorModel(storage?: Pick<Storage, 'getItem'> | null): string {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return DEFAULT_TUTOR_MODEL;
    const saved = store.getItem(TUTOR_MODEL_STORAGE_KEY)?.trim();
    if (!saved || RETIRED_STORED_MODELS.has(saved.toLowerCase())) {
      return DEFAULT_TUTOR_MODEL;
    }
    return saved;
  } catch {
    return DEFAULT_TUTOR_MODEL;
  }
}

export function saveTutorModel(
  model: string,
  storage?: Pick<Storage, 'setItem'> | null
): string {
  const cleaned = model.trim() || DEFAULT_TUTOR_MODEL;
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (store) {
      store.setItem(TUTOR_MODEL_STORAGE_KEY, cleaned);
    }
  } catch {
    // Ignore storage errors
  }
  return cleaned;
}

function pctDistance(from: number, to: number): number | null {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from <= 0 || to <= 0) return null;
  return Number((((to - from) / from) * 100).toFixed(2));
}

function formatHurstRegimeEnglish(regime: string): string {
  switch (regime) {
    case 'RANDOM_WALK_VETO':
      return 'random-walk band (0.45–0.55)';
    case 'PERSISTENT_TREND':
      return 'persistent trend';
    case 'MEAN_REVERTING':
      return 'mean-reverting';
    default:
      return regime.toLowerCase().replace(/_/g, ' ');
  }
}

function computeNearestObDistPct(
  livePrice: number,
  craneStrike: CraneStrikeResult | null,
  orderBlocks: OrderBlocksResult | null
): number | null {
  const gate2 = craneStrike?.gates.find((g) => g.gate === 2);
  if (typeof gate2?.metrics?.nearestObDistPct === 'number') {
    return gate2.metrics.nearestObDistPct;
  }
  if (!orderBlocks || livePrice <= 0) return null;

  const pool =
    orderBlocks.activeUnmitigated.length > 0
      ? orderBlocks.activeUnmitigated
      : orderBlocks.blocks;
  if (pool.length === 0) return null;

  let minDistPct = Number.POSITIVE_INFINITY;
  for (const ob of pool) {
    const inZone = livePrice >= ob.low && livePrice <= ob.high;
    const dist = inZone
      ? 0
      : Math.min(Math.abs(livePrice - ob.high), Math.abs(livePrice - ob.low));
    const distPct = (dist / livePrice) * 100;
    if (distPct < minDistPct) {
      minDistPct = distPct;
    }
  }
  return Number.isFinite(minDistPct) ? Number(minDistPct.toFixed(3)) : null;
}

export function isTutorTelemetrySynced(telemetry: TutorTelemetryContext): boolean {
  return telemetry.gates.length === 6 && telemetry.hurstAsset !== null;
}

export function buildTutorTelemetryContext(params: {
  activeLens: 'global-flow' | 'crypto-flow' | 'inferno-desk';
  infernoHydrated: boolean;
  candleCount: number;
  snapshot: DashboardSnapshot;
  symbol: InfernoSymbol;
  interval: InfernoInterval;
  direction: TradeDirection;
  livePrice: number;
  dualHurst: DualHurstResult | null;
  orderBlocks: OrderBlocksResult | null;
  volumeProfile: VolumeProfileResult | null;
  gann: GannResult | null;
  orderBook: OrderBookSnapshot | null;
  fundingRate: number;
  cvd1sUsd: number;
  craneStrike: CraneStrikeResult | null;
  fills: PaperFillRecord[];
  cryptoFearGreed?: {
    value: number;
    classification: string;
    delta1d: number | null;
    delta7d: number | null;
  } | null;
  tradfiSentiment?: {
    value: number;
    classification: string;
    source: string;
  } | null;
  cryptoSectorFlow?: CryptoSectorTutorSummary | null;
  ledgerStats?: TutorTelemetryContext['ledgerStats'];
  lastBacktestSummary?: TutorTelemetryContext['lastBacktestSummary'];
}): TutorTelemetryContext {
  const tier1ZScores = params.snapshot.ratios
    .filter((r) => r.tier === 'tier1')
    .map((r) => ({ pair: r.pair, value: r.valueDisplay, zScore: Number(r.zScore.toFixed(2)) }));

  const tier2ZScores = params.snapshot.ratios
    .filter((r) => r.tier === 'tier2')
    .map((r) => ({ pair: r.pair, value: r.valueDisplay, zScore: Number(r.zScore.toFixed(2)) }));

  const nearestObDistPct = computeNearestObDistPct(
    params.livePrice,
    params.craneStrike,
    params.orderBlocks
  );

  const closestGannLevel =
    params.gann?.activeConfluences?.[0] ??
    (params.gann?.levels && params.gann.levels.length > 0
      ? [...params.gann.levels].sort((a, b) => a.distancePct - b.distancePct)[0]
      : null);

  const nearestGannLevel = closestGannLevel
    ? `Sq9 ${closestGannLevel.direction}${closestGannLevel.angle}° at $${closestGannLevel.price.toLocaleString(undefined, { maximumFractionDigits: 2 })} (${closestGannLevel.distancePct.toFixed(2)}%)`
    : null;

  const gates: TutorGateTelemetry[] = params.craneStrike
    ? params.craneStrike.gates.map((g) => ({
        gate: g.gate,
        name: g.name,
        status: g.status,
        reason: g.reason,
        metrics: { ...g.metrics },
      }))
    : [];

  const hurstAsset = params.dualHurst ? params.dualHurst.asset.hurst : null;
  const synced = gates.length === 6 && hurstAsset !== null;
  const executionDeskStatus: TutorTelemetryContext['executionDeskStatus'] = synced
    ? 'SYNCED'
    : !params.infernoHydrated && params.candleCount === 0
      ? 'EXECUTION DESK NOT OPENED YET'
      : 'HYDRATING';

  const fallbackStateLabel =
    !params.infernoHydrated && params.candleCount === 0
      ? 'EXECUTION DESK NOT OPENED YET'
      : 'HYDRATING';

  const gate4SpreadBps =
    typeof params.craneStrike?.gates[4]?.metrics?.spreadBps === 'number'
      ? params.craneStrike.gates[4].metrics.spreadBps
      : null;
  const spreadBps =
    params.orderBook !== null
      ? Number(params.orderBook.spreadBps.toFixed(4))
      : gate4SpreadBps;

  return {
    activeLens: params.activeLens,
    executionDeskStatus,
    synced,
    candleCount: params.candleCount,
    macroRegime: params.snapshot.regimeLabel,
    tier1ZScores,
    tier2ZScores,
    symbol: params.symbol,
    interval: params.interval,
    htfInterval: params.craneStrike?.htfInterval ?? null,
    direction: params.direction,
    livePrice: Number(params.livePrice.toFixed(2)),
    hurstAsset,
    hurstRegime: params.dualHurst ? params.dualHurst.asset.regime : fallbackStateLabel,
    hurstRatio: params.dualHurst ? params.dualHurst.btcPaxgRatio.hurst : null,
    volatilityZScore: params.craneStrike?.coreEvaluation?.gates.g1Regime.volatilityZScore ?? null,
    absorptionIndex: params.craneStrike?.coreEvaluation?.gates.g4Microstructure.absorptionIndex ?? null,
    cvdScore: params.craneStrike?.coreEvaluation?.gates.g4Microstructure.cvdScore ?? null,
    nearestObDistPct,
    nearestGannLevel,
    vpPosition: {
      vah: params.volumeProfile ? Number(params.volumeProfile.vah.toFixed(2)) : null,
      poc: params.volumeProfile ? Number(params.volumeProfile.poc.toFixed(2)) : null,
      val: params.volumeProfile ? Number(params.volumeProfile.val.toFixed(2)) : null,
    },
    vpDistancesPct: {
      pocPct: params.volumeProfile ? pctDistance(params.livePrice, params.volumeProfile.poc) : null,
      vahPct: params.volumeProfile ? pctDistance(params.livePrice, params.volumeProfile.vah) : null,
      valPct: params.volumeProfile ? pctDistance(params.livePrice, params.volumeProfile.val) : null,
    },
    spreadBps,
    fundingRatePct: Number((params.fundingRate * 100).toFixed(4)),
    cvd1sUsd: Math.round(params.cvd1sUsd),
    verdict: params.craneStrike?.verdict ?? fallbackStateLabel,
    craneState: params.craneStrike?.craneState ?? fallbackStateLabel,
    craneScore: params.craneStrike?.craneScore ?? null,
    craneVetoReason: params.craneStrike?.craneVetoReason ?? null,
    vetoedByGate: params.craneStrike?.vetoedByGate ?? null,
    rrRatio: params.craneStrike?.riskGeometry?.rrRatio ?? null,
    stopLoss: params.craneStrike?.riskGeometry?.stopLoss ?? null,
    targetPrice: params.craneStrike?.riskGeometry?.targetPrice ?? null,
    riskDirection: params.craneStrike?.riskGeometry?.direction ?? null,
    gates,
    recentFills: params.fills.slice(0, 3).map((f) => ({
      symbol: f.symbol,
      side: f.side,
      action: f.action,
      qty: f.qty,
      fillPrice: Number(f.fillPrice.toFixed(2)),
      feeUsd: Number(f.feeUsd.toFixed(2)),
      slippageUsd: Number(f.slippageUsd.toFixed(2)),
      realizedPnlUsd: Number(f.realizedPnlUsd.toFixed(2)),
      executionClass: f.executionClass,
      verdictAtFill: f.auditSnapshot.verdict,
      vetoedByGate: f.auditSnapshot.vetoedByGate,
    })),
    cryptoFearGreed: params.cryptoFearGreed ?? null,
    tradfiSentiment: params.tradfiSentiment ?? null,
    cryptoSectorFlow: params.cryptoSectorFlow ?? null,
    ledgerStats: params.ledgerStats ?? null,
    lastBacktestSummary: params.lastBacktestSummary ?? null,
  };
}

/**
 * Converts the canonical live telemetry snapshot into clean institutional desk English
 * so Gemini grounds every answer in exact live metrics without parroting camelCase JSON keys.
 */
export function formatTelemetryForMentorPrompt(t: TutorTelemetryContext): string {
  const lines: string[] = [];
  const lensName =
    t.activeLens === 'inferno-desk'
      ? 'Inferno Execution Desk'
      : t.activeLens === 'crypto-flow'
        ? 'Crypto Sector Flow'
        : 'Global Liquidity Flow';
  lines.push(`Active View: ${lensName}`);
  lines.push(`Execution Desk Status: ${t.executionDeskStatus} (${t.candleCount} candles loaded)`);
  lines.push(`Macro Liquidity Regime: ${t.macroRegime}`);

  if (t.tier1ZScores.length > 0) {
    lines.push(
      `Live Tier-1 Ratios: ${t.tier1ZScores
        .map((r) => `${r.pair} ${r.value} (${r.zScore >= 0 ? '+' : ''}${r.zScore} sigma)`)
        .join('; ')}`
    );
  }
  if (t.tier2ZScores.length > 0) {
    lines.push(
      `Delayed 15m Tier-2 Ratios: ${t.tier2ZScores
        .map((r) => `${r.pair} ${r.value} (${r.zScore >= 0 ? '+' : ''}${r.zScore} sigma)`)
        .join('; ')}`
    );
  }
  if (t.cryptoFearGreed || t.tradfiSentiment) {
    const parts: string[] = [];
    if (t.cryptoFearGreed) {
      const d1 =
        t.cryptoFearGreed.delta1d !== null
          ? `, 1D ${t.cryptoFearGreed.delta1d >= 0 ? '+' : ''}${t.cryptoFearGreed.delta1d}`
          : '';
      parts.push(
        `Crypto Fear & Greed ${t.cryptoFearGreed.value}/100 (${t.cryptoFearGreed.classification}${d1})`
      );
    }
    if (t.tradfiSentiment) {
      parts.push(
        `TradFi Equity/Credit Mood ${t.tradfiSentiment.value}/100 (${t.tradfiSentiment.classification}, ${t.tradfiSentiment.source === 'EULERPOOL' ? 'Eulerpool live' : 'Tier-2 macro proxy'})`
      );
    }
    lines.push(`Global Sentiment Regime: ${parts.join(' vs. ')}`);
  }

  if (t.cryptoSectorFlow) {
    const csf = t.cryptoSectorFlow;
    const fmtCompactUsd = (val: number): string => {
      const sign = val >= 0 ? '+' : '-';
      const abs = Math.abs(val);
      if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
      if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
      if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}K`;
      return `${sign}$${Math.round(abs)}`;
    };
    const inSec = csf.topInflowSectors
      .map((s) => `${s.name} (${fmtCompactUsd(s.netFlowUSD)}, ${s.weightedPctChange >= 0 ? '+' : ''}${s.weightedPctChange.toFixed(2)}%)`)
      .join(', ');
    const outSec = csf.topOutflowSectors
      .map((s) => `${s.name} (${fmtCompactUsd(s.netFlowUSD)}, ${s.weightedPctChange >= 0 ? '+' : ''}${s.weightedPctChange.toFixed(2)}%)`)
      .join(', ');
    const fastestParts: string[] = [];
    if (csf.fastestInflowCoin) {
      fastestParts.push(
        `#1 fastest inflow ${csf.fastestInflowCoin.ticker} (${fmtCompactUsd(csf.fastestInflowCoin.velocityUsdPerMin)}/m)`
      );
    }
    if (csf.fastestOutflowCoin) {
      fastestParts.push(
        `#1 fastest outflow ${csf.fastestOutflowCoin.ticker} (${fmtCompactUsd(csf.fastestOutflowCoin.velocityUsdPerMin)}/m)`
      );
    }
    const activeSecText = csf.activeCoinSector
      ? ` | Active ${csf.activeCoinSector.symbol} sits in ${csf.activeCoinSector.sectorName} (${csf.activeCoinSector.sectorNetFlowUSD >= 0 ? 'tailwind' : 'headwind'} ${fmtCompactUsd(csf.activeCoinSector.sectorNetFlowUSD)}, coin ${fmtCompactUsd(csf.activeCoinSector.coinNetFlowUSD)}${csf.activeCoinSector.isSurging ? ', volume surge active' : ''})`
      : '';
    lines.push(
      `Crypto Sector Flow (UTC Day Binance taker flow): Top inflow sectors [${inSec || 'n/a'}]; top outflow sectors [${outSec || 'n/a'}]${fastestParts.length > 0 ? `; ${fastestParts.join(', ')}` : ''}${activeSecText}`
    );
  }

  const tfDisplay = t.htfInterval ? `${t.interval} LTF / ${t.htfInterval} HTF` : t.interval;
  lines.push(
    `Instrument: ${t.symbol} ${tfDisplay} (${t.direction} bias) trading at $${t.livePrice.toLocaleString()}`
  );

  if (t.executionDeskStatus === 'EXECUTION DESK NOT OPENED YET') {
    lines.push('Execution Engine: Execution desk has not been opened yet (0 candles loaded).');
  } else {
    const hurstText =
      t.hurstAsset !== null
        ? `${t.hurstAsset.toFixed(3)} (${formatHurstRegimeEnglish(t.hurstRegime)})`
        : 'not yet available';
    const ratioHurstText =
      t.hurstRatio !== null ? `, BTC/PAXG ratio Hurst ${t.hurstRatio.toFixed(3)}` : '';
    const volZText =
      t.volatilityZScore !== null ? `, volatility z-score ${t.volatilityZScore.toFixed(2)} sigma` : '';
    lines.push(`Hurst Exponent: ${hurstText}${ratioHurstText}${volZText}`);

    const scoreSuffix = t.craneScore !== null ? ` (Crane score ${t.craneScore}/100)` : '';
    const vetoSuffix = t.craneVetoReason ? ` — ${t.craneVetoReason}` : '';
    const verdictText =
      t.vetoedByGate !== null
        ? `${t.craneState}${scoreSuffix} — vetoed at Gate ${t.vetoedByGate}${vetoSuffix}`
        : t.verdict === 'EXECUTE_THROTTLED'
          ? `${t.craneState}${scoreSuffix} — throttled execution (half size)`
          : `${t.craneState}${scoreSuffix}`;
    lines.push(`Engine State: ${verdictText}`);

    if (t.vpPosition.poc !== null || t.vpPosition.vah !== null || t.vpPosition.val !== null) {
      const vpParts: string[] = [];
      if (t.vpPosition.vah !== null) {
        vpParts.push(
          `VAH $${t.vpPosition.vah.toLocaleString()} (${t.vpDistancesPct.vahPct !== null ? `${t.vpDistancesPct.vahPct >= 0 ? '+' : ''}${t.vpDistancesPct.vahPct}%` : 'n/a'})`
        );
      }
      if (t.vpPosition.poc !== null) {
        vpParts.push(
          `POC $${t.vpPosition.poc.toLocaleString()} (${t.vpDistancesPct.pocPct !== null ? `${t.vpDistancesPct.pocPct >= 0 ? '+' : ''}${t.vpDistancesPct.pocPct}%` : 'n/a'})`
        );
      }
      if (t.vpPosition.val !== null) {
        vpParts.push(
          `VAL $${t.vpPosition.val.toLocaleString()} (${t.vpDistancesPct.valPct !== null ? `${t.vpDistancesPct.valPct >= 0 ? '+' : ''}${t.vpDistancesPct.valPct}%` : 'n/a'})`
        );
      }
      lines.push(`Volume Profile: ${vpParts.join(', ')}`);
    }

    lines.push(
      `Nearest Order Block Distance: ${t.nearestObDistPct !== null ? `${t.nearestObDistPct.toFixed(2)}%` : 'none within window'}`
    );
    lines.push(`Nearest Gann Harmonic: ${t.nearestGannLevel ?? 'none'}`);

    const spreadText = t.spreadBps !== null ? `${t.spreadBps.toFixed(3)} bps` : 'pending live book';
    const cvdSign = t.cvd1sUsd >= 0 ? '+' : '-';
    const absorptionText =
      t.absorptionIndex !== null
        ? `, passive absorption index ${t.absorptionIndex.toFixed(2)} sigma (CVD score ${t.cvdScore ?? 0}/100)`
        : '';
    lines.push(
      `Microstructure: top-of-book spread ${spreadText}, 1s CVD ${cvdSign}$${Math.abs(t.cvd1sUsd).toLocaleString()}, 8h funding ${t.fundingRatePct >= 0 ? '+' : ''}${t.fundingRatePct.toFixed(4)}%${absorptionText}`
    );

    if (t.stopLoss !== null && t.targetPrice !== null && t.rrRatio !== null) {
      const geomDir = t.riskDirection ?? t.direction;
      lines.push(
        `Risk Geometry (${geomDir} setup): stop $${t.stopLoss.toLocaleString()}, target $${t.targetPrice.toLocaleString()}, reward-to-risk ${t.rrRatio.toFixed(2)}R`
      );
    }

    if (t.gates.length > 0) {
      lines.push('Gate 0–5 Breakdown:');
      for (const g of t.gates) {
        lines.push(`- Gate ${g.gate} (${g.name}): ${g.status} — ${g.reason}`);
      }
    }
  }

  if (t.recentFills.length > 0) {
    lines.push('Recent FIFO Fills (newest first):');
    for (const f of t.recentFills) {
      const tag =
        f.executionClass === 'DISCRETIONARY_OVERRIDE'
          ? `discretionary override past Gate ${f.vetoedByGate ?? '?'}`
          : 'disciplined execution';
      lines.push(
        `- ${f.side} ${f.action.toLowerCase().replace(/_/g, ' ')} ${f.qty} ${f.symbol} at $${f.fillPrice.toLocaleString()} (${tag}; fee $${f.feeUsd.toFixed(2)}, slippage $${f.slippageUsd.toFixed(2)}, realized PnL $${f.realizedPnlUsd.toFixed(2)})`
      );
    }
  } else {
    lines.push('Recent FIFO Fills: none recorded yet.');
  }

  if (t.ledgerStats && t.ledgerStats.totalClosedCount > 0) {
    const ls = t.ledgerStats;
    const netSign = ls.netR >= 0 ? '+' : '';
    const grossSign = ls.grossR >= 0 ? '+' : '';
    const outlierNote =
      ls.topTradeOutlierPct > 50 ? ' (high tail dependence above 50%)' : '';
    lines.push(
      `FIFO Ledger R-Multiple Audit (${ls.totalClosedCount} closed trades, ${ls.rScoredCount} R-scored): Net ${netSign}${ls.netR.toFixed(2)}R vs. Gross ${grossSign}${ls.grossR.toFixed(2)}R, peak-to-trough max drawdown -${ls.maxDrawdownR.toFixed(2)}R, top-trade share ${ls.topTradeOutlierPct.toFixed(1)}%${outlierNote}, total fee and spread drag $${ls.feeDragUsd.toFixed(2)} (-${ls.feeDragR.toFixed(2)}R).`
    );
  }

  if (t.lastBacktestSummary) {
    const bt = t.lastBacktestSummary;
    const strategyLabel =
      bt.strategy === 'TURTLE_SYS_2'
        ? `Turtle System 2${bt.pyramiding ? ' (4-unit pyramiding)' : ' (1-unit)'}`
        : 'Crane Strike historical replay';
    const netSign = bt.netR >= 0 ? '+' : '';
    const grossSign = bt.grossR >= 0 ? '+' : '';
    lines.push(
      `Latest Local Zero-Lookahead Backtest (${strategyLabel} on ${bt.symbol} ${bt.interval}, ${bt.barsEvaluated} bars): ${bt.tradesCount} trades, ${bt.winRatePct.toFixed(1)}% win rate, Net ${netSign}${bt.netR.toFixed(2)}R vs. Gross ${grossSign}${bt.grossR.toFixed(2)}R, fee and slippage drag -${bt.feeDragR.toFixed(2)}R ($${bt.feeDragUsd.toFixed(0)}), max drawdown -${bt.maxDrawdownR.toFixed(2)}R, single-trade outlier share ${bt.outlierSharePct.toFixed(1)}%.`
    );
  }

  return lines.join('\n');
}

/**
 * Deterministic Offline Jane Street Socratic Quant Analyzer.
 * Guarantees 2–3 razor-sharp institutional English sentences grounded in live telemetry and ending in ONE pointed question.
 */
export function generateOfflineSocraticReply(
  userPrompt: string,
  ctx: TutorTelemetryContext
): string {
  const lower = userPrompt.toLowerCase();
  const vetoedGate = ctx.gates.find((g) => g.status === 'VETO');
  const warnGate = ctx.gates.find((g) => g.status === 'WARN');
  const lastFill = ctx.recentFills[0] ?? null;
  const overrideFill =
    ctx.recentFills.find(
      (f) =>
        f.executionClass === 'DISCRETIONARY_OVERRIDE' &&
        (f.action === 'OPEN' || f.action === 'SCALE_IN' || f.action === 'REVERSAL')
    ) ?? ctx.recentFills.find((f) => f.executionClass === 'DISCRETIONARY_OVERRIDE');

  const hurstStr = ctx.hurstAsset !== null ? ctx.hurstAsset.toFixed(3) : 'unavailable';
  const regimeEnglish = formatHurstRegimeEnglish(ctx.hurstRegime);
  const pocStr =
    ctx.vpDistancesPct.pocPct !== null
      ? `${ctx.vpDistancesPct.pocPct >= 0 ? '+' : ''}${ctx.vpDistancesPct.pocPct}%`
      : 'uncomputed';
  const spreadStr =
    ctx.spreadBps !== null ? `${ctx.spreadBps.toFixed(3)} bps` : 'pending top-of-book';
  const cvdSign = ctx.cvd1sUsd >= 0 ? '+' : '-';
  const cvdStr = `${cvdSign}$${Math.abs(ctx.cvd1sUsd).toLocaleString()}`;

  if (
    ctx.executionDeskStatus === 'EXECUTION DESK NOT OPENED YET' &&
    !lower.includes('fill') &&
    !lower.includes('override') &&
    !lower.includes('ledger') &&
    ctx.activeLens === 'global-flow'
  ) {
    const t1 = ctx.tier1ZScores
      .slice(0, 2)
      .map((r) => `${r.pair} (${r.zScore >= 0 ? '+' : ''}${r.zScore}σ)`)
      .join(', ');
    return `You are still on Global Flow under "${ctx.macroRegime}" with ${t1 || 'live crypto ratios'} while the Inferno Execution Desk has not been opened yet (0 candles loaded). Without hydrated Hurst and structural gates, forming a trade thesis from macro z-scores alone is guessing entry timing. Which asset's 1,000-candle fractal regime do you actually need to inspect before risking a single basis point?`;
  }

  if (
    lower.includes('backtest') ||
    lower.includes('turtle') ||
    lower.includes('fee cliff') ||
    lower.includes('outlier')
  ) {
    if (ctx.lastBacktestSummary) {
      const bt = ctx.lastBacktestSummary;
      const name = bt.strategy === 'TURTLE_SYS_2' ? 'Turtle System 2' : 'Crane Strike replay';
      const outlierWarning =
        bt.outlierSharePct > 50
          ? ` with ${bt.outlierSharePct.toFixed(0)}% of positive return concentrated in one outlier trade`
          : '';
      return `Your latest zero-lookahead ${name} run on ${bt.symbol} ${bt.interval} produced ${bt.netR >= 0 ? '+' : ''}${bt.netR.toFixed(2)}R net versus ${bt.grossR >= 0 ? '+' : ''}${bt.grossR.toFixed(2)}R gross across ${bt.tradesCount} trades, surrendering ${bt.feeDragR.toFixed(2)}R to fees and slippage${outlierWarning}. Against a -${bt.maxDrawdownR.toFixed(2)}R drawdown while live Hurst reads ${hurstStr}, what happens to your expectancy if that single best trend fails to materialize?`;
    }
    return `You have not run a local zero-lookahead backtest on ${ctx.symbol} ${ctx.interval} yet while Hurst reads ${hurstStr}. Before committing capital to breakout or mean-reversion rules, how will you prove the edge survives 5 bps taker fees and 2 bps slippage per side?`;
  }

  if (
    lower.includes('fill') ||
    lower.includes('override') ||
    lower.includes('last trade') ||
    lower.includes('journal') ||
    lower.includes('ledger')
  ) {
    if (!lastFill) {
      const topZ = ctx.tier1ZScores[0];
      return `Your ledger has zero recorded fills on ${ctx.symbol}, while Gate 0 sits in "${ctx.macroRegime}" (${topZ ? `${topZ.pair} at ${topZ.zScore >= 0 ? '+' : ''}${topZ.zScore}σ` : 'live dispersion'}) and Hurst reads ${hurstStr}. Paying 5 bps taker fees plus ${spreadStr} half-spread demands a measurable edge before touching the button. What exact change across Gates 1 through 5 turns your expected value strictly positive?`;
    }

    const targetFill = overrideFill ?? lastFill;
    const totalDrag = targetFill.feeUsd + targetFill.slippageUsd;
    const actionText = targetFill.action.toLowerCase().replace(/_/g, ' ');
    const rStatsSuffix =
      ctx.ledgerStats && ctx.ledgerStats.rScoredCount > 0
        ? ` Across your closed ledger, Net R stands at ${ctx.ledgerStats.netR >= 0 ? '+' : ''}${ctx.ledgerStats.netR.toFixed(2)}R versus ${ctx.ledgerStats.grossR >= 0 ? '+' : ''}${ctx.ledgerStats.grossR.toFixed(2)}R gross (max drawdown -${ctx.ledgerStats.maxDrawdownR.toFixed(2)}R, top-trade share ${ctx.ledgerStats.topTradeOutlierPct.toFixed(0)}%).`
        : '';
    if (targetFill.executionClass === 'DISCRETIONARY_OVERRIDE') {
      return `Your ${targetFill.side} ${actionText} on ${targetFill.symbol} at $${targetFill.fillPrice.toLocaleString()} bypassed Gate ${targetFill.vetoedByGate ?? '?'} as a discretionary override and burned $${totalDrag.toFixed(2)} in immediate fee and half-spread drag while Hurst sits at ${hurstStr}.${rStatsSuffix} What verifiable edge did you see at execution that wasn't already priced into the order book?`;
    }

    return `Your last disciplined ${targetFill.side} ${actionText} of ${targetFill.qty} ${targetFill.symbol} at $${targetFill.fillPrice.toLocaleString()} paid $${totalDrag.toFixed(2)} in friction and realized $${targetFill.realizedPnlUsd.toFixed(2)} while Hurst reads ${hurstStr}.${rStatsSuffix} If you ran this identical setup 200 times after round-trip taker drag, which specific assumption breaks your profit factor first?`;
  }

  if (lower.includes('veto') || lower.includes('block') || lower.includes('why')) {
    if (vetoedGate) {
      if (vetoedGate.gate === 1) {
        return `Gate 1 fired a hard veto on ${ctx.symbol} ${ctx.interval} because Hurst is ${hurstStr}—dead inside the ${regimeEnglish}. In a memoryless walk, ${ctx.nearestGannLevel ?? 'Gann harmonics'} and POC distance (${pocStr}) lose directional persistence after taker fees and ${spreadStr} spread. Why expect follow-through on a ${ctx.direction} entry when the variance ratio says the next bar is a coin flip?`;
      }
      if (vetoedGate.gate === 0) {
        return `Gate 0 vetoed your ${ctx.direction} bias on ${ctx.symbol} because "${ctx.macroRegime}" directly opposes your risk direction. Fighting sovereign liquidity turns short-term bounces into adverse selection against better-funded macro flow. What hard evidence says ${ctx.symbol} can decouple from global net liquidity over your ${ctx.interval} horizon?`;
      }
      return `Gate ${vetoedGate.gate} (${vetoedGate.name}) vetoed ${ctx.symbol} ${ctx.direction}: ${vetoedGate.reason} Downstream geometry still shows ${ctx.rrRatio !== null ? `${ctx.rrRatio.toFixed(2)}R` : 'uncomputed R:R'} with POC ${pocStr} away, yet sequential gating blocks execution until the weakest link clears. What falsifiable market-structure print would actually resolve Gate ${vetoedGate.gate}?`;
    }

    if (warnGate) {
      return `No gate is in hard veto on ${ctx.symbol}, but Gate ${warnGate.gate} (${warnGate.name}) is throttling risk to half size because ${warnGate.reason} Reduced sizing exists to protect against left-tail variance when regime signals diverge. How does your stop at ${ctx.stopLoss !== null ? `$${ctx.stopLoss.toLocaleString()}` : 'current invalidation'} survive a 2x volatility shock if that warning flips to a veto?`;
    }

    return `All six gates are clear on ${ctx.symbol} ${ctx.interval} with Hurst at ${hurstStr} and ${ctx.rrRatio !== null ? `${ctx.rrRatio.toFixed(2)}R` : 'live geometry'}, yet passing every gate never guarantees positive expectancy. Spread is ${spreadStr} and 1s CVD is ${cvdStr}, so passive fills still absorb adverse flow if momentum stalls. Which single gate sits closest to invalidation right now, and how fast will you exit if it snaps?`;
  }

  if (
    ctx.activeLens === 'crypto-flow' &&
    ctx.cryptoSectorFlow &&
    !lower.includes('inferno') &&
    !lower.includes('hurst')
  ) {
    const leadIn = ctx.cryptoSectorFlow.topInflowSectors[0];
    const leadOut = ctx.cryptoSectorFlow.topOutflowSectors[0];
    const fastIn = ctx.cryptoSectorFlow.fastestInflowCoin;
    const fastOut = ctx.cryptoSectorFlow.fastestOutflowCoin;
    return `Crypto Sector Flow shows ${leadIn ? `${leadIn.name} leading inflows` : 'mixed inflows'} against ${leadOut ? `${leadOut.name} absorbing outflows` : 'sector dispersion'}, with fastest velocity in ${fastIn ? fastIn.ticker : 'leaders'} vs. ${fastOut ? fastOut.ticker : 'laggards'} under "${ctx.macroRegime}". Chasing the loudest 1-second taker burst without checking higher-timeframe fractal persistence is how desks buy exhaustion peaks. Which specific ticker in the leading sector actually clears Gate 1 Hurst persistence before you risk taker drag?`;
  }

  if (
    ctx.activeLens === 'global-flow' &&
    !lower.includes('inferno') &&
    !lower.includes('hurst') &&
    !lower.includes('setup')
  ) {
    const t1 = ctx.tier1ZScores
      .slice(0, 2)
      .map((r) => `${r.pair} (${r.zScore >= 0 ? '+' : ''}${r.zScore}σ)`)
      .join(', ');
    const t2 = ctx.tier2ZScores
      .slice(0, 2)
      .map((r) => `${r.pair} (${r.zScore >= 0 ? '+' : ''}${r.zScore}σ)`)
      .join(', ');

    return `Global Flow sits in "${ctx.macroRegime}" with live 24/7 clocks at ${t1 || 'live crypto ratios'} against 15-minute TradFi proxies ${t2 || 'macro ETFs'}. Mixing live crypto impulse with delayed equity and bond pricing is how desks hallucinate causality before capital actually rotates. If BTC/PAXG breaks out while SPY/TLT lags by 15 minutes, how do you distinguish real rotation from a thin-book liquidity vacuum?`;
  }

  const rrText = ctx.rrRatio !== null ? `${ctx.rrRatio.toFixed(2)}R` : 'uncomputed R:R';
  const stopTargetText =
    ctx.stopLoss !== null && ctx.targetPrice !== null
      ? `stop $${ctx.stopLoss.toLocaleString()} vs target $${ctx.targetPrice.toLocaleString()} (${rrText})`
      : rrText;
  const vetoText =
    vetoedGate !== undefined
      ? `Gate ${vetoedGate.gate} (${vetoedGate.name}) is in hard veto`
      : warnGate !== undefined
        ? `Gate ${warnGate.gate} is throttling size`
        : 'all six gates pass';

  return `${ctx.symbol} ${ctx.interval} (${ctx.direction}) at $${ctx.livePrice.toLocaleString()} has Hurst at ${hurstStr} (${regimeEnglish}), ${stopTargetText}, and ${vetoText}. Top-of-book spread is ${spreadStr}, 1s CVD is ${cvdStr}, and POC sits ${pocStr} away${ctx.nearestObDistPct !== null ? ` with the nearest order block ${ctx.nearestObDistPct.toFixed(2)}% off` : ''}. What exact falsifiable print would kill your thesis before your structural stop is ever touched?`;
}

export interface GeminiResponseLike {
  text?: string;
  candidates?: Array<{
    finishReason?: string;
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
  }>;
}

/**
 * Safely extracts visible response text from a Gemini GenerateContentResponse across
 * ALL non-thought parts, returning finishReason when empty so callers can surface
 * exact diagnostics instead of generic errors.
 */
export function extractGeminiResponseText(
  response: GeminiResponseLike | null | undefined
): { text: string; finishReason: string | null } {
  const firstCandidate = response?.candidates?.[0];
  const finishReason =
    typeof firstCandidate?.finishReason === 'string' ? firstCandidate.finishReason : null;

  const parts = firstCandidate?.content?.parts;
  if (Array.isArray(parts)) {
    const joined = parts
      .filter((p) => typeof p?.text === 'string' && !p.thought)
      .map((p) => p.text!)
      .join('')
      .trim();
    if (joined) {
      return { text: joined, finishReason };
    }
  }

  if (typeof response?.text === 'string' && response.text.trim().length > 0) {
    return { text: response.text.trim(), finishReason };
  }

  return { text: '', finishReason };
}

export interface TutorServerStatus {
  configured: boolean;
  defaultModel: string;
}

/**
 * Formats a concise 2-sentence Socratic reply after deterministic local chart tools run in OFFLINE mode.
 */
export function generateOfflineToolSocraticReply(
  toolSummaries: string[],
  ctx: TutorTelemetryContext
): string {
  const confirmation = toolSummaries.join(' ').trim();
  const vetoedGate = ctx.gates.find((g) => g.status === 'VETO');
  const hurstStr = ctx.hurstAsset !== null ? ctx.hurstAsset.toFixed(3) : 'unhydrated';
  const regimeShort = ctx.macroRegime.split('·')[0].trim();

  if (confirmation.toLowerCase().startsWith('cleared')) {
    return `${confirmation} With ${ctx.symbol} ${ctx.interval} sitting under ${regimeShort} and Hurst at ${hurstStr}, what single structural level actually matters enough to risk capital around next?`;
  }

  if (vetoedGate) {
    return `${confirmation} Yet Gate ${vetoedGate.gate} (${vetoedGate.name}) is in hard veto with Hurst at ${hurstStr} under ${regimeShort}—why treat a geometric level as tradable edge before the regime veto clears?`;
  }

  return `${confirmation} Given ${regimeShort} macro flow and Hurst at ${hurstStr} on ${ctx.symbol} ${ctx.interval}, what exact order-flow absorption print at those snapped coordinates proves institutional defense rather than a liquidity sweep?`;
}

export interface TutorToolCallItem {
  id?: string;
  name: string;
  args?: Record<string, unknown>;
}

export interface TutorToolResponseItem {
  id?: string;
  name: string;
  response: Record<string, unknown>;
}

export type ParsedTutorApiPayload =
  | {
      type: 'text';
      reply: string;
      model: string;
    }
  | {
      type: 'tool_calls';
      functionCalls: TutorToolCallItem[];
      modelParts: unknown[];
      model: string;
    };

export function parseTutorApiPayload(params: {
  rawText: string;
  status: number;
  ok: boolean;
  contentType?: string | null;
  fallbackModel: string;
}): ParsedTutorApiPayload {
  const trimmed = params.rawText.trim();
  const looksLikeHtml =
    (params.contentType?.toLowerCase().includes('text/html') ?? false) ||
    /^<!doctype\s+html|^<html/i.test(trimmed);

  if (looksLikeHtml) {
    throw new Error(
      `Tutor API endpoint returned HTML instead of JSON (HTTP ${params.status}). Run the Offline Quant Audit below or retry once the server is ready.`
    );
  }

  let parsed: {
    type?: unknown;
    reply?: unknown;
    text?: unknown;
    model?: unknown;
    error?: unknown;
    functionCalls?: unknown;
    modelParts?: unknown;
  } | null = null;

  if (trimmed.length > 0) {
    try {
      parsed = JSON.parse(trimmed) as {
        type?: unknown;
        reply?: unknown;
        text?: unknown;
        model?: unknown;
        error?: unknown;
        functionCalls?: unknown;
        modelParts?: unknown;
      };
    } catch {
      if (!params.ok) {
        throw new Error(`Tutor server error (HTTP ${params.status}): ${trimmed.slice(0, 200)}`);
      }
      throw new Error(
        `Tutor server returned invalid JSON (HTTP ${params.status}). Retry or run the Offline Quant Audit below.`
      );
    }
  }

  if (!params.ok) {
    const errMsg =
      typeof parsed?.error === 'string' && parsed.error.trim().length > 0
        ? parsed.error.trim()
        : `Tutor server request failed (HTTP ${params.status}).`;
    throw new Error(errMsg);
  }

  const resolvedModel =
    typeof parsed?.model === 'string' && parsed.model.trim().length > 0
      ? parsed.model.trim()
      : params.fallbackModel;

  if (
    parsed?.type === 'tool_calls' &&
    Array.isArray(parsed.functionCalls) &&
    parsed.functionCalls.length > 0
  ) {
    return {
      type: 'tool_calls',
      functionCalls: parsed.functionCalls as TutorToolCallItem[],
      modelParts: Array.isArray(parsed.modelParts) ? parsed.modelParts : [],
      model: resolvedModel,
    };
  }

  const reply =
    typeof parsed?.reply === 'string' && parsed.reply.trim().length > 0
      ? parsed.reply.trim()
      : typeof parsed?.text === 'string' && parsed.text.trim().length > 0
        ? parsed.text.trim()
        : '';

  if (!reply) {
    throw new Error(
      'Tutor server returned an empty response. Retry or run the Offline Quant Audit below.'
    );
  }

  return { type: 'text', reply, model: resolvedModel };
}

export function parseTutorApiResponse(params: {
  rawText: string;
  status: number;
  ok: boolean;
  contentType?: string | null;
  fallbackModel: string;
}): { reply: string; model: string } {
  const payload = parseTutorApiPayload(params);
  if (payload.type === 'tool_calls') {
    throw new Error('Unexpected tool_calls payload when expecting text reply.');
  }
  return { reply: payload.reply, model: payload.model };
}

/**
 * Checks whether the backend server has Gemini configured via GET /api/tutor/status.
 */
export async function fetchTutorServerStatus(): Promise<TutorServerStatus> {
  try {
    const res = await fetch('/api/tutor/status', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    const contentType = res.headers.get('content-type') ?? '';
    if (!res.ok || !contentType.toLowerCase().includes('application/json')) {
      return { configured: false, defaultModel: DEFAULT_TUTOR_MODEL };
    }
    const data = (await res.json()) as { configured?: unknown; defaultModel?: unknown };
    return {
      configured: Boolean(data.configured),
      defaultModel:
        typeof data.defaultModel === 'string' && data.defaultModel.trim().length > 0
          ? data.defaultModel.trim()
          : DEFAULT_TUTOR_MODEL,
    };
  } catch {
    return { configured: false, defaultModel: DEFAULT_TUTOR_MODEL };
  }
}

export interface TutorToolExecutionBundle {
  functionResponses: TutorToolResponseItem[];
  summaries: string[];
  richAttachments?: TutorRichAttachment[];
}

/**
 * Calls the server-side Gemini endpoint (/api/tutor) with full 2-phase function calling:
 * Phase 1 ('chat') -> if Gemini emits tool_calls, executes them deterministically on live local
 * chart/quant engines (async supported for on-demand Binance kline audits & radar scans) ->
 * Phase 2 ('tool_result') sends exact numbers back for the final Socratic reply.
 */
export async function requestGeminiTutorReply(params: {
  prompt: string;
  model: string;
  telemetry: TutorTelemetryContext;
  history: Array<{ role: 'user' | 'mentor'; text: string }>;
  onExecuteToolCalls?: (
    calls: TutorToolCallItem[]
  ) => Promise<TutorToolExecutionBundle> | TutorToolExecutionBundle;
}): Promise<{
  reply: string;
  model: string;
  executedTools: string[];
  richAttachments?: TutorRichAttachment[];
}> {
  const requestedModel = (params.model || '').trim() || DEFAULT_TUTOR_MODEL;
  const activeModel = RETIRED_STORED_MODELS.has(requestedModel.toLowerCase())
    ? DEFAULT_TUTOR_MODEL
    : requestedModel;

  const trimmedHistory = params.history.slice(-6);

  const res1 = await fetch('/api/tutor', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      mode: 'chat',
      prompt: params.prompt.trim(),
      model: activeModel,
      telemetry: params.telemetry,
      history: trimmedHistory,
    }),
  });

  const rawText1 = await res1.text();
  const phase1 = parseTutorApiPayload({
    rawText: rawText1,
    status: res1.status,
    ok: res1.ok,
    contentType: res1.headers.get('content-type'),
    fallbackModel: activeModel,
  });

  if (phase1.type === 'text') {
    return { reply: phase1.reply, model: phase1.model, executedTools: [] };
  }

  // Phase 2: Execute deterministic local chart / Crane Strike tools and send exact data back
  const executed: TutorToolExecutionBundle = params.onExecuteToolCalls
    ? await params.onExecuteToolCalls(phase1.functionCalls)
    : {
        functionResponses: phase1.functionCalls.map((fc) => ({
          id: fc.id,
          name: fc.name,
          response: { ok: false, error: 'Quant tool handler unavailable on active view.' },
        })),
        summaries: [],
      };

  const res2 = await fetch('/api/tutor', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      mode: 'tool_result',
      prompt: params.prompt.trim(),
      model: phase1.model,
      telemetry: params.telemetry,
      history: trimmedHistory,
      modelParts: phase1.modelParts,
      functionResponses: executed.functionResponses,
    }),
  });

  const rawText2 = await res2.text();
  const phase2 = parseTutorApiPayload({
    rawText: rawText2,
    status: res2.status,
    ok: res2.ok,
    contentType: res2.headers.get('content-type'),
    fallbackModel: phase1.model,
  });

  if (phase2.type === 'text') {
    return {
      reply: phase2.reply,
      model: phase2.model,
      executedTools: phase1.functionCalls.map((fc) => fc.name),
      richAttachments: executed.richAttachments,
    };
  }

  // Fallback if model tries nested tool calls: synthesize clean deterministic Socratic response
  return {
    reply: generateOfflineToolSocraticReply(executed.summaries, params.telemetry),
    model: phase1.model,
    executedTools: phase1.functionCalls.map((fc) => fc.name),
    richAttachments: executed.richAttachments,
  };
}
