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
import type { CryptoCatalystItem } from './newsFeed';
import type {
  LedgerReportData,
  LedgerReportGroupBy,
  LedgerReportMetric,
  PaperFillRecord,
} from './paperJournal';
import type { TradeMemoryContext } from './tradeMemory';
import {
  buildSystemInstructionWithContext,
  DEFAULT_TUTOR_MODEL,
  DIRECT_BYOK_FALLBACK_MODEL,
  formatTelemetryForMentorPrompt,
  SOCRATIC_SYSTEM_INSTRUCTION,
  TUTOR_TOOL_DECLARATIONS,
  VALID_MODEL_PATTERN,
} from './tutorPromptSpec';

export {
  buildSystemInstructionWithContext,
  DEFAULT_TUTOR_MODEL,
  DIRECT_BYOK_FALLBACK_MODEL,
  formatTelemetryForMentorPrompt,
  SOCRATIC_SYSTEM_INSTRUCTION,
  TUTOR_TOOL_DECLARATIONS,
  VALID_MODEL_PATTERN,
};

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
  openLotsCount?: number;
  closedTradesCount?: number;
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
  expectedMove?: {
    em1dPct: number;
    em1wPct: number;
    tp1Outside1dEm: boolean;
    tp1EmMultiple?: number | null;
  } | null;
  derivativesGravity?: {
    upsidePullPct: number;
    downsidePullPct: number;
    confidencePct: number;
    regimeLabel: string;
    oiRegime: string;
    gammaRegime: string | null;
    gammaFlip: number | null;
    callWall: number | null;
    putWall: number | null;
    maxPain: number | null;
    gexScope: string;
    topUpperMagnet: { price: number; estUsd: number } | null;
    topLowerMagnet: { price: number; estUsd: number } | null;
  } | null;
  catalysts?: Array<Pick<CryptoCatalystItem, 'title' | 'source' | 'ageLabel' | 'relevance'>>;
}

export type TutorRichAttachment =
  | { kind: 'crane_audit'; audit: CraneAuditCardData }
  | { kind: 'crane_radar'; radar: CraneRadarTableData }
  | { kind: 'ledger_report'; report: LedgerReportData };

export interface TutorTraceEntry {
  kind: 'telemetry' | 'memory' | 'tool' | 'llm' | 'offline' | 'loop_guard' | 'claim_check';
  step?: number;
  label: string;
  toolName?: string;
  symbol?: string;
  args?: Record<string, unknown>;
  output?: Record<string, unknown>;
  durationMs?: number;
  status?: 'PASS' | 'VERIFIED' | 'CHECK' | 'SKIPPED' | 'OK' | 'ERROR';
}

export interface TutorUsageSummary {
  promptTokenCount: number;
  candidatesTokenCount: number;
  thoughtsTokenCount: number;
  totalTokenCount: number;
  promptTokens: number;
  outputTokens: number;
}

export interface MentorClaimAudit {
  verified: boolean;
  note: string;
  checkedHurst?: number | null;
  checkedState?: string | null;
}

export interface AgentWireContent {
  role: 'user' | 'model';
  parts: unknown[];
}

export type TutorTransportMode = 'DIRECT_BYOK' | 'SERVER_PROXY';

export interface TutorChatMessage {
  id: string;
  role: 'user' | 'mentor';
  text: string;
  engine?: 'GEMINI' | 'OFFLINE';
  transportMode?: TutorTransportMode;
  model?: string;
  requestedModel?: string;
  fallbackUsed?: boolean;
  executedTools?: string[];
  richAttachments?: TutorRichAttachment[];
  trace?: TutorTraceEntry[];
  usage?: TutorUsageSummary;
  claimAudit?: MentorClaimAudit;
  totalDurationMs?: number;
  memoryHits?: number;
  stepCount?: number;
  timestamp: number;
}

export const MAX_STEPS = 4;
export const TUTOR_MODEL_STORAGE_KEY = 'liquidity_radar_tutor_model_v1';
export const USER_GEMINI_KEY_STORAGE_KEY = 'inferno_user_gemini_key';
export const USER_GEMINI_KEY_CHANGED_EVENT = 'inferno:user-gemini-key-changed';

const RETIRED_STORED_MODELS = new Set([
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
]);

/**
 * Scrubs any personal Gemini API key or `AIza...` token from logs, traces, or error strings.
 */
export function sanitizeApiKeyFromText(text: string, apiKey?: string | null): string {
  let out = String(text ?? '');
  const trimmedKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (trimmedKey.length >= 8) {
    out = out.split(trimmedKey).join('[REDACTED_KEY]');
  }
  out = out.replace(/\bAIza[0-9A-Za-z_-]{16,}\b/g, '[REDACTED_KEY]');
  return out;
}

/**
 * Detects server-proxy Gemini errors (geo-block, quota/rate-limit, or missing server key)
 * where adding a personal BYOK Gemini key resolves the issue directly from the user's browser.
 */
export function isRecoverableServerTutorError(message: string | null | undefined): boolean {
  if (!message) return false;
  const lower = message.toLowerCase();
  return (
    lower.includes('user location is not supported') ||
    lower.includes('location is not supported') ||
    lower.includes('failed_precondition') ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate_limited') ||
    lower.includes('rate limit') ||
    lower.includes('quota') ||
    lower.includes('api_key_missing') ||
    lower.includes('gemini_api_key is not configured') ||
    lower.includes('not configured in the server environment')
  );
}

export function getStoredUserGeminiKey(
  storage?: Pick<Storage, 'getItem'> | null
): string {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return '';
    return store.getItem(USER_GEMINI_KEY_STORAGE_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function saveUserGeminiKey(
  key: string,
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null
): string {
  const cleaned = key.trim();
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (store) {
      if (cleaned) {
        store.setItem(USER_GEMINI_KEY_STORAGE_KEY, cleaned);
      } else {
        store.removeItem(USER_GEMINI_KEY_STORAGE_KEY);
      }
    }
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent(USER_GEMINI_KEY_CHANGED_EVENT, {
          detail: { configured: cleaned.length > 0 },
        })
      );
    }
  } catch {
    // Ignore storage errors cleanly
  }
  return cleaned;
}

export function clearUserGeminiKey(
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null
): void {
  saveUserGeminiKey('', storage);
}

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
  openLotsCount?: number;
  closedTradesCount?: number;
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
  expectedMove?: TutorTelemetryContext['expectedMove'];
  catalysts?: TutorTelemetryContext['catalysts'];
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
    openLotsCount: params.openLotsCount ?? 0,
    closedTradesCount:
      params.closedTradesCount ?? params.ledgerStats?.totalClosedCount ?? 0,
    cryptoFearGreed: params.cryptoFearGreed ?? null,
    tradfiSentiment: params.tradfiSentiment ?? null,
    cryptoSectorFlow: params.cryptoSectorFlow ?? null,
    ledgerStats: params.ledgerStats ?? null,
    lastBacktestSummary: params.lastBacktestSummary ?? null,
    expectedMove: params.expectedMove ?? null,
    catalysts: params.catalysts ? params.catalysts.slice(0, 3) : undefined,
  };
}

// `formatTelemetryForMentorPrompt` is imported & re-exported from `./tutorPromptSpec`
// so Direct Browser BYOK and Server Proxy `/api/tutor` share 100% identical telemetry formatting.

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

/**
 * Deterministic offline intent parser for inline LumosConjure ledger attribution charts.
 * Matches prompts like "chart my ledger", "chart ledger edge", "performance by sector",
 * "compare override vs crane", "utc rollup", "by playbook", "by symbol".
 */
export function parseOfflineLedgerReportCommand(prompt: string): TutorToolCallItem | null {
  const lower = prompt.toLowerCase();
  const isLedgerChartIntent =
    lower.includes('chart my ledger') ||
    lower.includes('chart ledger') ||
    lower.includes('ledger edge') ||
    lower.includes('ledger report') ||
    lower.includes('ledger attribution') ||
    lower.includes('performance by sector') ||
    lower.includes('performance by playbook') ||
    lower.includes('performance by symbol') ||
    lower.includes('compare override') ||
    lower.includes('override vs crane') ||
    lower.includes('utc rollup') ||
    lower.includes('daily rollup') ||
    lower.includes('weekly rollup') ||
    lower.includes('monthly rollup') ||
    lower.includes('pnl rollup') ||
    (lower.includes('attribution') && (lower.includes('sector') || lower.includes('playbook') || lower.includes('ledger')));

  if (!isLedgerChartIntent) return null;

  let groupBy: LedgerReportGroupBy = 'PLAYBOOK';
  if (lower.includes('sector')) {
    groupBy = 'SECTOR';
  } else if (lower.includes('symbol') || lower.includes('pair') || lower.includes('coin')) {
    groupBy = 'SYMBOL';
  } else if (lower.includes('monthly') || lower.includes('month')) {
    groupBy = 'UTC_MONTH';
  } else if (lower.includes('weekly') || lower.includes('week')) {
    groupBy = 'UTC_WEEK';
  } else if (lower.includes('daily') || lower.includes('day') || lower.includes('utc rollup')) {
    groupBy = 'UTC_DAY';
  } else if (lower.includes('override') || lower.includes('crane') || lower.includes('playbook') || lower.includes('edge')) {
    groupBy = 'PLAYBOOK';
  }

  let metric: LedgerReportMetric = 'NET_R';
  if (lower.includes('win rate') || lower.includes('winrate')) {
    metric = 'WIN_RATE';
  } else if (lower.includes('usd') || lower.includes('dollar') || lower.includes('pnl')) {
    metric = 'NET_PNL_USD';
  }

  return {
    name: 'render_ledger_report',
    args: { groupBy, metric },
  };
}

/**
 * Generates a sharp 2-sentence Socratic critique grounded in an executed LedgerReportData chart.
 */
export function generateOfflineLedgerReportSocraticReply(
  report: LedgerReportData,
  ctx: TutorTelemetryContext
): string {
  const hurstStr = ctx.hurstAsset !== null ? ctx.hurstAsset.toFixed(3) : 'unhydrated';
  if (report.totalTrades === 0 || report.buckets.length === 0) {
    return `Your FIFO ledger has 0 closed trades to chart by ${report.groupBy.toLowerCase().replace(/_/g, ' ')} while ${ctx.symbol} sits at Hurst ${hurstStr}. Before logging your first attributed sample, which single playbook rule will you refuse to override even when price moves fast?`;
  }

  const edgeTxt = report.topEdge
    ? `${report.topEdge.label} leads at ${report.topEdge.netR >= 0 ? '+' : ''}${report.topEdge.netR.toFixed(2)}R (${report.topEdge.winRatePct.toFixed(0)}% WR, n=${report.topEdge.trades})`
    : `net ledger sits at ${report.totalNetR >= 0 ? '+' : ''}${report.totalNetR.toFixed(2)}R`;
  const leakTxt =
    report.biggestLeak && report.biggestLeak.key !== report.topEdge?.key
      ? ` while ${report.biggestLeak.label} drags at ${report.biggestLeak.netR >= 0 ? '+' : ''}${report.biggestLeak.netR.toFixed(2)}R (${report.biggestLeak.winRatePct.toFixed(0)}% WR, n=${report.biggestLeak.trades})`
      : '';

  return `Across ${report.totalTrades} closed FIFO trades (${report.totalNetR >= 0 ? '+' : ''}${report.totalNetR.toFixed(2)}R total), ${edgeTxt}${leakTxt}. With ${ctx.symbol} currently printing Hurst ${hurstStr}, why keep allocating risk to your weakest bucket instead of starving it to zero?`;
}

/**
 * Deterministic offline intent parser for Derivatives Gravity / Liq Heatmap / Options GEX queries.
 */
export function parseOfflineGravityCommand(prompt: string): TutorToolCallItem | null {
  const lower = prompt.toLowerCase();
  const isGravityIntent =
    lower.includes('gravity') ||
    lower.includes('liq map') ||
    lower.includes('liquidation heatmap') ||
    lower.includes('liquidation magnet') ||
    lower.includes('gamma flip') ||
    lower.includes('max pain') ||
    lower.includes('call wall') ||
    lower.includes('put wall') ||
    /\bgex\b/.test(lower);

  if (!isGravityIntent) return null;
  return {
    name: 'inspect_derivatives_gravity',
    args: {},
  };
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
      requestedModel?: string;
      fallbackUsed?: boolean;
      usageMetadata?: TutorUsageSummary;
      finishReason?: string | null;
    }
  | {
      type: 'tool_calls';
      functionCalls: TutorToolCallItem[];
      rawModelContent?: unknown;
      modelParts: unknown[];
      model: string;
      requestedModel?: string;
      fallbackUsed?: boolean;
      usageMetadata?: TutorUsageSummary;
      finishReason?: string | null;
    };

export function parseUsageMetadata(raw: unknown): TutorUsageSummary | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as {
    promptTokenCount?: unknown;
    candidatesTokenCount?: unknown;
    thoughtsTokenCount?: unknown;
    totalTokenCount?: unknown;
    promptTokens?: unknown;
    outputTokens?: unknown;
  };
  const num = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;

  const promptTokenCount =
    obj.promptTokenCount !== undefined ? num(obj.promptTokenCount) : num(obj.promptTokens);
  const candidatesTokenCount =
    obj.candidatesTokenCount !== undefined ? num(obj.candidatesTokenCount) : num(obj.outputTokens);
  const thoughtsTokenCount = num(obj.thoughtsTokenCount);
  const computedTotal = promptTokenCount + candidatesTokenCount + thoughtsTokenCount;
  const totalTokenCount =
    obj.totalTokenCount !== undefined ? Math.max(num(obj.totalTokenCount), computedTotal) : computedTotal;

  if (totalTokenCount === 0 && promptTokenCount === 0 && candidatesTokenCount === 0) {
    return undefined;
  }
  return {
    promptTokenCount,
    candidatesTokenCount,
    thoughtsTokenCount,
    totalTokenCount,
    promptTokens: promptTokenCount,
    outputTokens: candidatesTokenCount,
  };
}

/**
 * Deterministic canonical JSON stringifier with recursively sorted object keys
 * for Loop Guard duplicate tool call detection.
 */
export function stableStringifyArgs(value: unknown): string {
  if (value === null || value === undefined) return '{}';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringifyArgs(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringifyArgs(obj[k])}`).join(',')}}`;
}

export function buildToolDedupeKey(name: string, args?: Record<string, unknown>): string {
  return `${name}:${stableStringifyArgs(args ?? {})}`;
}

const VALID_CRANE_STATES = new Set(['STRIKE', 'ARMED', 'STALKING', 'DORMANT']);

/**
 * Deterministic Claim Guard: scans final Mentor reply for explicit Hurst exponent decimals
 * (flagging > 0.03 divergence from live telemetry or executed audit cards) and explicit
 * Crane Strike state labels (ignoring the engine name "Crane Strike").
 */
export function verifyMentorClaims(
  text: string,
  telemetry: TutorTelemetryContext,
  richAttachments?: TutorRichAttachment[]
): MentorClaimAudit {
  const allowedHursts: number[] = [];
  if (typeof telemetry.hurstAsset === 'number' && Number.isFinite(telemetry.hurstAsset)) {
    allowedHursts.push(telemetry.hurstAsset);
  }
  if (typeof telemetry.hurstRatio === 'number' && Number.isFinite(telemetry.hurstRatio)) {
    allowedHursts.push(telemetry.hurstRatio);
  }

  const allowedStates = new Set<string>();
  if (VALID_CRANE_STATES.has(telemetry.craneState)) {
    allowedStates.add(telemetry.craneState);
  }

  if (Array.isArray(richAttachments)) {
    for (const att of richAttachments) {
      if (att.kind === 'crane_audit') {
        if (Number.isFinite(att.audit.hurst)) allowedHursts.push(att.audit.hurst);
        if (VALID_CRANE_STATES.has(att.audit.state)) allowedStates.add(att.audit.state);
      } else if (att.kind === 'crane_radar') {
        for (const row of att.radar.rows) {
          if (Number.isFinite(row.hurst)) allowedHursts.push(row.hurst);
          if (VALID_CRANE_STATES.has(row.state)) allowedStates.add(row.state);
        }
      }
    }
  }

  const issues: string[] = [];
  let checkedHurst: number | null = null;
  let checkedState: string | null = null;

  // 1. Check explicit Hurst claims (e.g., "Hurst is 0.720", "H_t 0.61", "H=0.42")
  const hurstRegex =
    /(?:\bhurst\b|\bH_t\b|\bH\s*(?:=|is|at|reads))\s*(?:exponent\s*)?(?:is\s*|at\s*|of\s*|reads?\s*|sits?\s*at\s*|=\s*|:\s*)?(0\.\d{1,4})\b/gi;
  let hMatch: RegExpExecArray | null;
  while ((hMatch = hurstRegex.exec(text)) !== null) {
    const claimed = Number.parseFloat(hMatch[1]);
    if (!Number.isFinite(claimed)) continue;
    checkedHurst = claimed;
    if (allowedHursts.length > 0) {
      const minDiff = Math.min(...allowedHursts.map((h) => Math.abs(h - claimed)));
      if (minDiff > 0.03) {
        issues.push(
          `Hurst ${claimed.toFixed(3)} diverges from live ${allowedHursts[0].toFixed(3)}`
        );
      }
    }
  }

  // 2. Check explicit Crane state labels (strip engine name "crane strike" and "strike price" first)
  const sanitizedForState = text
    .replace(/crane\s+strike/gi, 'crane_engine')
    .replace(/strike\s+price/gi, 'option_price');

  const uppercaseStateRegex = /\b(STRIKE|ARMED|STALKING|DORMANT)\b/g;
  const phrasedStateRegex =
    /\b(?:state|engine|verdict)\s+(?:is|reads|shows|sits\s+in|flipped\s+to)\s+(strike|armed|stalking|dormant)\b/gi;

  const claimedStates = new Set<string>();
  let sMatch: RegExpExecArray | null;
  while ((sMatch = uppercaseStateRegex.exec(sanitizedForState)) !== null) {
    claimedStates.add(sMatch[1].toUpperCase());
  }
  while ((sMatch = phrasedStateRegex.exec(sanitizedForState)) !== null) {
    claimedStates.add(sMatch[1].toUpperCase());
  }

  if (claimedStates.size > 0 && allowedStates.size > 0) {
    for (const claimed of claimedStates) {
      checkedState = claimed;
      if (!allowedStates.has(claimed)) {
        const liveDisplay = Array.from(allowedStates).join('/');
        issues.push(`State ${claimed} contradicts live ${liveDisplay}`);
      }
    }
  }

  if (issues.length > 0) {
    return {
      verified: false,
      note: `Telemetry check: ${issues.join('; ')}.`,
      checkedHurst,
      checkedState,
    };
  }

  return {
    verified: true,
    note: 'Live telemetry verified (Hurst & Crane state consistent).',
    checkedHurst: checkedHurst ?? (allowedHursts[0] ?? null),
    checkedState: checkedState ?? (allowedStates.size > 0 ? Array.from(allowedStates)[0] : null),
  };
}

export function buildTelemetryTraceEntry(telemetry: TutorTelemetryContext): TutorTraceEntry {
  const hurstStr =
    typeof telemetry.hurstAsset === 'number' && Number.isFinite(telemetry.hurstAsset)
      ? telemetry.hurstAsset.toFixed(3)
      : 'n/a';
  const fgVal =
    telemetry.cryptoFearGreed && Number.isFinite(telemetry.cryptoFearGreed.value)
      ? `${telemetry.cryptoFearGreed.value}`
      : 'n/a';
  const gate0Short = telemetry.macroRegime.split('·')[0].trim() || telemetry.macroRegime;
  return {
    kind: 'telemetry',
    label: `${telemetry.symbol} ${telemetry.interval} · H_t ${hurstStr} · ${telemetry.craneState} · F&G ${fgVal} · Gate 0 ${gate0Short}`,
    status: 'OK',
    output: {
      symbol: telemetry.symbol,
      interval: telemetry.interval,
      hurst: telemetry.hurstAsset,
      craneState: telemetry.craneState,
      craneScore: telemetry.craneScore,
      fearGreed: telemetry.cryptoFearGreed?.value ?? null,
      gate0Stage: gate0Short,
    },
  };
}

export function buildMemoryTraceEntry(
  tradeMemory: TradeMemoryContext | null | undefined,
  openLotsCount = 0
): TutorTraceEntry {
  const safeOpenLots = Math.max(0, Math.floor(openLotsCount));
  const openSuffix =
    safeOpenLots > 0 ? ` · ${safeOpenLots} open ${safeOpenLots === 1 ? 'lot' : 'lots'}` : '';

  if (!tradeMemory) {
    const label =
      safeOpenLots > 0
        ? `0 matched closed trades (0 closed${openSuffix}) · 0/3 Desk Rules`
        : '0 matched closed trades · 0% nearest-20 WR · 0/3 Desk Rules';
    return {
      kind: 'memory',
      label,
      status: 'OK',
      output: {
        totalClosedTrades: 0,
        openLotsCount: safeOpenLots,
        matchedNearestCount: 0,
        nearest20Sample: 0,
        nearest20WinRatePct: 0,
        activeRulesCount: 0,
      },
    };
  }
  const st = tradeMemory.nearest20Stats;
  const hits = tradeMemory.nearest3.length;
  const avgSign = st.avgNetR >= 0 ? '+' : '';
  const summary =
    st.sampleSize > 0
      ? `Matched ${hits} nearest / ${st.sampleSize} similar (${st.winRatePct.toFixed(0)}% nearest-20 WR, avg ${avgSign}${st.avgNetR.toFixed(2)}R${openSuffix}) · ${tradeMemory.activeRules.length}/3 Desk Rules`
      : tradeMemory.totalClosedTrades === 0 && safeOpenLots > 0
        ? `0 matched closed trades (0 closed${openSuffix}) · ${tradeMemory.activeRules.length}/3 Desk Rules`
        : `0 matched closed trades (${tradeMemory.totalClosedTrades} closed${openSuffix} · 0% nearest-20 WR) · ${tradeMemory.activeRules.length}/3 Desk Rules`;
  return {
    kind: 'memory',
    label: summary,
    status: 'OK',
    output: {
      totalClosedTrades: tradeMemory.totalClosedTrades,
      openLotsCount: safeOpenLots,
      matchedNearestCount: hits,
      nearestSample: st.sampleSize,
      winRatePct: st.winRatePct,
      avgNetR: st.avgNetR,
      overrideLossRatePct: st.overrideLossRatePct,
      activeRulesCount: tradeMemory.activeRules.length,
    },
  };
}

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
    requestedModel?: unknown;
    fallbackUsed?: unknown;
    error?: unknown;
    functionCalls?: unknown;
    rawModelContent?: unknown;
    modelParts?: unknown;
    usageMetadata?: unknown;
    finishReason?: unknown;
  } | null = null;

  if (trimmed.length > 0) {
    try {
      parsed = JSON.parse(trimmed) as {
        type?: unknown;
        reply?: unknown;
        text?: unknown;
        model?: unknown;
        requestedModel?: unknown;
        fallbackUsed?: unknown;
        error?: unknown;
        functionCalls?: unknown;
        rawModelContent?: unknown;
        modelParts?: unknown;
        usageMetadata?: unknown;
        finishReason?: unknown;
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
  const requestedModel =
    typeof parsed?.requestedModel === 'string' && parsed.requestedModel.trim().length > 0
      ? parsed.requestedModel.trim()
      : undefined;
  const fallbackUsed =
    typeof parsed?.fallbackUsed === 'boolean'
      ? parsed.fallbackUsed
      : Boolean(requestedModel && resolvedModel !== requestedModel);
  const usageMetadata = parseUsageMetadata(parsed?.usageMetadata);
  const finishReason = typeof parsed?.finishReason === 'string' ? parsed.finishReason : null;

  if (
    parsed?.type === 'tool_calls' &&
    Array.isArray(parsed.functionCalls) &&
    parsed.functionCalls.length > 0
  ) {
    return {
      type: 'tool_calls',
      functionCalls: parsed.functionCalls as TutorToolCallItem[],
      rawModelContent: parsed.rawModelContent,
      modelParts: Array.isArray(parsed.modelParts) ? parsed.modelParts : [],
      model: resolvedModel,
      requestedModel,
      fallbackUsed,
      usageMetadata,
      finishReason,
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

  return {
    type: 'text',
    reply,
    model: resolvedModel,
    requestedModel,
    fallbackUsed,
    usageMetadata,
    finishReason,
  };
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

export interface RequestGeminiTutorResult {
  reply: string;
  model: string;
  requestedModel: string;
  fallbackUsed: boolean;
  transportMode: TutorTransportMode;
  executedTools: string[];
  richAttachments?: TutorRichAttachment[];
  trace: TutorTraceEntry[];
  usage?: TutorUsageSummary;
  claimAudit: MentorClaimAudit;
  totalDurationMs: number;
  memoryHits: number;
  stepCount: number;
}

const CHART_MARKING_TOOL_NAMES = new Set([
  'mark_trendline',
  'mark_support_resistance',
  'mark_volume_profile',
  'mark_order_blocks',
]);

function normalizeTutorSymbolHint(raw?: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned) return null;
  if (cleaned === 'GOLD' || cleaned === 'XAU' || cleaned === 'XAUUSD') return 'PAXGUSDT';
  return cleaned.endsWith('USDT') ? cleaned : `${cleaned}USDT`;
}

const GEMINI_REST_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

interface GeminiRestErrorBody {
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

interface GeminiRestPartLike {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
}

interface GeminiRestCandidateLike {
  finishReason?: string;
  content?: {
    role?: string;
    parts?: GeminiRestPartLike[];
  };
}

interface GeminiRestResponseBody extends GeminiRestErrorBody {
  candidates?: GeminiRestCandidateLike[];
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
}

export interface CallGeminiDirectResult {
  payload: ParsedTutorApiPayload;
  fallbackNote?: string;
}

function extractGeminiRestErrorMessage(
  rawText: string,
  status: number,
  apiKey: string
): string {
  let parsedErr: GeminiRestErrorBody | null = null;
  try {
    parsedErr = JSON.parse(rawText) as GeminiRestErrorBody;
  } catch {
    // Non-JSON error body
  }
  const apiMsg = parsedErr?.error?.message?.trim();
  const apiStatus = parsedErr?.error?.status?.trim();
  if (apiMsg) {
    return sanitizeApiKeyFromText(
      `Gemini API (${status}${apiStatus ? ` ${apiStatus}` : ''}): ${apiMsg}`,
      apiKey
    );
  }
  const snippet = rawText.trim().slice(0, 180);
  return sanitizeApiKeyFromText(
    snippet ? `Gemini API error (HTTP ${status}): ${snippet}` : `Gemini API error (HTTP ${status}).`,
    apiKey
  );
}

function isDirectModelFallbackEligible(status: number, message: string): boolean {
  if (status === 404) return true;
  if (status !== 400) return false;
  const lower = message.toLowerCase();
  return (
    lower.includes('model') ||
    lower.includes('not found') ||
    lower.includes('not supported') ||
    lower.includes('location') ||
    lower.includes('invalid_argument') ||
    lower.includes('failed_precondition')
  );
}

/**
 * Calls Google Gemini REST API (`generativelanguage.googleapis.com/v1beta`) DIRECTLY from
 * the user's browser using their personal BYOK key in the `x-goog-api-key` header.
 * Never sends the personal key to `/api/tutor`, and automatically falls back from unavailable
 * preview models (`404`/`400`) to `gemini-2.5-flash`.
 */
export async function callGeminiDirect(params: {
  apiKey: string;
  model: string;
  contents: AgentWireContent[];
  systemInstruction: string;
  forceFinalText?: boolean;
  transport?: typeof fetch;
}): Promise<CallGeminiDirectResult> {
  const apiKey = params.apiKey.trim();
  if (!apiKey) {
    throw new Error('Personal Gemini API key is empty.');
  }
  const fetchImpl = params.transport ?? fetch;
  const requestedModel = VALID_MODEL_PATTERN.test(params.model.trim())
    ? params.model.trim()
    : DEFAULT_TUTOR_MODEL;

  const invokeModel = async (
    targetModel: string
  ): Promise<
    | { ok: true; data: GeminiRestResponseBody; status: number }
    | { ok: false; status: number; errorMessage: string }
  > => {
    const endpoint = `${GEMINI_REST_BASE}/${encodeURIComponent(targetModel)}:generateContent`;
    const body: Record<string, unknown> = {
      systemInstruction: {
        parts: [{ text: params.systemInstruction }],
      },
      contents: params.contents,
      tools: [{ functionDeclarations: TUTOR_TOOL_DECLARATIONS }],
    };
    if (params.forceFinalText) {
      body.toolConfig = {
        functionCallingConfig: { mode: 'NONE' },
      };
    }

    let res: Response;
    try {
      res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(body),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error reaching Gemini API.';
      return {
        ok: false,
        status: 0,
        errorMessage: sanitizeApiKeyFromText(`Direct browser request failed: ${msg}`, apiKey),
      };
    }

    const rawText = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        errorMessage: extractGeminiRestErrorMessage(rawText, res.status, apiKey),
      };
    }

    let data: GeminiRestResponseBody;
    try {
      data = JSON.parse(rawText) as GeminiRestResponseBody;
    } catch {
      return {
        ok: false,
        status: res.status,
        errorMessage: `Gemini API returned invalid JSON (HTTP ${res.status}).`,
      };
    }
    return { ok: true, data, status: res.status };
  };

  let resolvedModel = requestedModel;
  let fallbackUsed = false;
  let fallbackNote: string | undefined;

  let outcome = await invokeModel(requestedModel);
  if (
    !outcome.ok &&
    requestedModel !== DIRECT_BYOK_FALLBACK_MODEL &&
    isDirectModelFallbackEligible(outcome.status, outcome.errorMessage)
  ) {
    const primaryError = outcome.errorMessage;
    const retryOutcome = await invokeModel(DIRECT_BYOK_FALLBACK_MODEL);
    if (retryOutcome.ok) {
      outcome = retryOutcome;
      resolvedModel = DIRECT_BYOK_FALLBACK_MODEL;
      fallbackUsed = true;
      fallbackNote = `${requestedModel} returned ${primaryError}; fell back to ${DIRECT_BYOK_FALLBACK_MODEL}.`;
    } else {
      throw new Error(
        sanitizeApiKeyFromText(
          `${primaryError} (Fallback ${DIRECT_BYOK_FALLBACK_MODEL} also failed: ${retryOutcome.errorMessage})`,
          apiKey
        )
      );
    }
  }

  if (!outcome.ok) {
    throw new Error(sanitizeApiKeyFromText(outcome.errorMessage, apiKey));
  }

  const data = outcome.data;
  const firstCandidate = data.candidates?.[0];
  const rawModelContent = firstCandidate?.content;
  const rawParts = Array.isArray(rawModelContent?.parts) ? rawModelContent.parts : [];
  const usageMetadata = parseUsageMetadata(data.usageMetadata);
  const finishReason =
    typeof firstCandidate?.finishReason === 'string' ? firstCandidate.finishReason : null;

  const extractedCalls: TutorToolCallItem[] = [];
  for (const part of rawParts) {
    if (part?.functionCall?.name) {
      extractedCalls.push({
        ...(typeof part.functionCall.id === 'string' && part.functionCall.id
          ? { id: part.functionCall.id }
          : {}),
        name: part.functionCall.name,
        args:
          part.functionCall.args && typeof part.functionCall.args === 'object'
            ? part.functionCall.args
            : {},
      });
    }
  }

  if (extractedCalls.length > 0 && !params.forceFinalText) {
    return {
      fallbackNote,
      payload: {
        type: 'tool_calls',
        functionCalls: extractedCalls,
        rawModelContent,
        modelParts: rawParts,
        model: resolvedModel,
        requestedModel,
        fallbackUsed,
        usageMetadata,
        finishReason,
      },
    };
  }

  const extracted = extractGeminiResponseText(data);
  if (!extracted.text) {
    throw new Error(
      `Gemini returned an empty response${extracted.finishReason ? ` (finishReason: ${extracted.finishReason})` : ''}.`
    );
  }

  return {
    fallbackNote,
    payload: {
      type: 'text',
      reply: sanitizeApiKeyFromText(extracted.text, apiKey),
      model: resolvedModel,
      requestedModel,
      fallbackUsed,
      usageMetadata,
      finishReason: extracted.finishReason,
    },
  };
}

export interface TestUserGeminiKeyResult {
  ok: boolean;
  model: string;
  label: string;
  fallbackUsed?: boolean;
  status?: number;
  error?: string;
}

/**
 * Sends a minimal 1-token direct-browser connectivity check to `generativelanguage.googleapis.com`
 * using the user's BYOK key via `x-goog-api-key` header. Never touches `/api/tutor`.
 */
export async function testUserGeminiKeyDirect(
  apiKey: string,
  preferredModel = DEFAULT_TUTOR_MODEL,
  transport?: typeof fetch
): Promise<TestUserGeminiKeyResult> {
  const cleanedKey = apiKey.trim();
  if (!cleanedKey) {
    return {
      ok: false,
      model: preferredModel,
      label: 'Key required',
      error: 'Enter a Gemini API key starting with AIza... first.',
    };
  }

  const fetchImpl = transport ?? fetch;
  const candidateModel = VALID_MODEL_PATTERN.test(preferredModel.trim())
    ? preferredModel.trim()
    : DEFAULT_TUTOR_MODEL;

  const probeModel = async (
    targetModel: string
  ): Promise<{ ok: true; status: number } | { ok: false; status: number; error: string }> => {
    const endpoint = `${GEMINI_REST_BASE}/${encodeURIComponent(targetModel)}:generateContent`;
    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanedKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'OK' }] }],
          generationConfig: { maxOutputTokens: 1 },
        }),
      });
      const rawText = await res.text();
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: extractGeminiRestErrorMessage(rawText, res.status, cleanedKey),
        };
      }
      return { ok: true, status: res.status };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error reaching Google Gemini API.';
      return {
        ok: false,
        status: 0,
        error: sanitizeApiKeyFromText(msg, cleanedKey),
      };
    }
  };

  const first = await probeModel(candidateModel);
  if (first.ok) {
    return {
      ok: true,
      model: candidateModel,
      label: `Connected (Direct Browser · ${candidateModel})`,
      fallbackUsed: false,
      status: first.status,
    };
  }

  if (
    candidateModel !== DIRECT_BYOK_FALLBACK_MODEL &&
    isDirectModelFallbackEligible(first.status, first.error)
  ) {
    const second = await probeModel(DIRECT_BYOK_FALLBACK_MODEL);
    if (second.ok) {
      return {
        ok: true,
        model: DIRECT_BYOK_FALLBACK_MODEL,
        label: `Connected (Direct Browser · ${DIRECT_BYOK_FALLBACK_MODEL})`,
        fallbackUsed: true,
        status: second.status,
      };
    }
    return {
      ok: false,
      model: DIRECT_BYOK_FALLBACK_MODEL,
      label: 'Connection failed',
      status: second.status,
      error: second.error,
    };
  }

  return {
    ok: false,
    model: candidateModel,
    label: 'Connection failed',
    status: first.status,
    error: first.error,
  };
}

/**
 * Runs the bounded multi-step Socratic Mentor protocol (MAX_STEPS = 4) with verbatim
 * `rawModelContent` preservation (`thought`, `thoughtSignature`, `functionCall.id`), cross-symbol
 * tool chaining propagation, Loop Guard deduplication, Claim Guard verification, and structured
 * Reasoning Trace telemetry.
 *
 * Transport routing:
 * - When a personal BYOK key is present (`userApiKey` or `localStorage.inferno_user_gemini_key`),
 *   calls Google Gemini REST API DIRECTLY from the user's browser (`x-goog-api-key`) and NEVER
 *   sends the personal key to `/api/tutor`.
 * - When no personal BYOK key is configured, routes cleanly through server-side `POST /api/tutor`.
 */
export async function requestGeminiTutorReply(params: {
  prompt: string;
  model: string;
  telemetry: TutorTelemetryContext;
  history: Array<{ role: 'user' | 'mentor'; text: string }>;
  tradeMemory?: TradeMemoryContext | null;
  userApiKey?: string | null;
  onExecuteToolCalls?: (
    calls: TutorToolCallItem[]
  ) => Promise<TutorToolExecutionBundle> | TutorToolExecutionBundle;
  transport?: typeof fetch;
}): Promise<RequestGeminiTutorResult> {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const fetchImpl = params.transport ?? fetch;

  const effectiveUserKey = (
    params.userApiKey !== undefined ? (params.userApiKey ?? '') : getStoredUserGeminiKey()
  ).trim();
  const transportMode: TutorTransportMode =
    effectiveUserKey.length > 0 ? 'DIRECT_BYOK' : 'SERVER_PROXY';
  const transportLabel = transportMode === 'DIRECT_BYOK' ? 'DIRECT BYOK' : 'SERVER PROXY';

  const requestedModel = (params.model || '').trim() || DEFAULT_TUTOR_MODEL;
  const activeModel = RETIRED_STORED_MODELS.has(requestedModel.toLowerCase())
    ? DEFAULT_TUTOR_MODEL
    : requestedModel;

  const trimmedPrompt = params.prompt.trim();
  const trimmedHistory = params.history.slice(-6);

  // Build stateless multi-turn Gemini wire contents array
  const contents: AgentWireContent[] = trimmedHistory
    .filter((m) => typeof m.text === 'string' && m.text.trim().length > 0)
    .map((m) => ({
      role: m.role === 'mentor' ? 'model' : 'user',
      parts: [{ text: m.text.trim() }],
    }));
  contents.push({
    role: 'user',
    parts: [{ text: trimmedPrompt }],
  });

  const trace: TutorTraceEntry[] = [
    buildTelemetryTraceEntry(params.telemetry),
    buildMemoryTraceEntry(params.tradeMemory, params.telemetry.openLotsCount ?? 0),
  ];
  const memoryHits = params.tradeMemory?.nearest3.length ?? 0;

  const executedCallKeys = new Set<string>();
  const executedTools: string[] = [];
  const allSummaries: string[] = [];
  const allRichAttachments: TutorRichAttachment[] = [];

  let totalPromptTokenCount = 0;
  let totalCandidatesTokenCount = 0;
  let totalThoughtsTokenCount = 0;
  let totalTokenCount = 0;
  let hasUsage = false;
  let currentModel = activeModel;
  let fallbackUsed = false;
  let turnTargetSymbol: string | null = null;
  let lastModelParts: unknown[] | undefined;
  let lastFunctionResponses: TutorToolResponseItem[] | undefined;

  const compactAnchorTelemetry = {
    symbol: params.telemetry.symbol,
    interval: params.telemetry.interval,
    livePrice: params.telemetry.livePrice,
    hurstAsset: params.telemetry.hurstAsset,
    craneState: params.telemetry.craneState,
    activeLens: params.telemetry.activeLens,
  };

  const recordUsage = (u?: TutorUsageSummary) => {
    if (!u) return;
    totalPromptTokenCount += u.promptTokenCount;
    totalCandidatesTokenCount += u.candidatesTokenCount;
    totalThoughtsTokenCount += u.thoughtsTokenCount;
    totalTokenCount += u.totalTokenCount;
    hasUsage = true;
  };

  const invokeLlmStep = async (
    stepNum: number,
    forceFinalText: boolean
  ): Promise<{ payload: ParsedTutorApiPayload; durationMs: number; fallbackNote?: string }> => {
    const llmT0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

    if (transportMode === 'DIRECT_BYOK') {
      const systemInstruction = buildSystemInstructionWithContext({
        telemetry: stepNum === 0 ? params.telemetry : compactAnchorTelemetry,
        tradeMemory: stepNum === 0 ? params.tradeMemory ?? null : undefined,
        step: stepNum,
      });
      const directRes = await callGeminiDirect({
        apiKey: effectiveUserKey,
        model: currentModel,
        contents,
        systemInstruction,
        forceFinalText,
        transport: fetchImpl,
      });
      const llmT1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      return {
        payload: directRes.payload,
        durationMs: Math.max(0, Math.round(llmT1 - llmT0)),
        fallbackNote: directRes.fallbackNote,
      };
    }

    // Server Proxy (`/api/tutor`) path — never sends client API keys
    const requestBody: Record<string, unknown> =
      stepNum === 0 && !forceFinalText
        ? {
            mode: 'chat',
            step: stepNum,
            forceFinalText: false,
            prompt: trimmedPrompt,
            model: currentModel,
            telemetry: params.telemetry,
            tradeMemory: params.tradeMemory ?? null,
            history: trimmedHistory,
            contents,
          }
        : {
            mode: 'tool_result',
            step: stepNum,
            forceFinalText,
            prompt: trimmedPrompt,
            model: currentModel,
            telemetry: compactAnchorTelemetry,
            contents,
            ...(lastModelParts ? { modelParts: lastModelParts } : {}),
            ...(lastFunctionResponses ? { functionResponses: lastFunctionResponses } : {}),
          };

    const res = await fetchImpl('/api/tutor', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(requestBody),
    });

    const rawText = await res.text();
    const llmT1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const payload = parseTutorApiPayload({
      rawText,
      status: res.status,
      ok: res.ok,
      contentType: res.headers.get('content-type'),
      fallbackModel: currentModel,
    });
    return {
      payload,
      durationMs: Math.max(0, Math.round(llmT1 - llmT0)),
    };
  };

  const finalizeResult = (
    reply: string,
    resolvedModel: string,
    stepCount: number
  ): RequestGeminiTutorResult => {
    const safeReply = sanitizeApiKeyFromText(reply, effectiveUserKey);
    const richAttachments = allRichAttachments.length > 0 ? allRichAttachments : undefined;
    const claimAudit = verifyMentorClaims(safeReply, params.telemetry, richAttachments);
    trace.push({
      kind: 'claim_check',
      label: claimAudit.verified ? `VERIFIED — ${claimAudit.note}` : claimAudit.note,
      status: claimAudit.verified ? 'VERIFIED' : 'CHECK',
    });
    const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      reply: safeReply,
      model: resolvedModel,
      requestedModel: activeModel,
      fallbackUsed: fallbackUsed || resolvedModel !== activeModel,
      transportMode,
      executedTools,
      richAttachments,
      trace,
      usage: hasUsage
        ? {
            promptTokenCount: totalPromptTokenCount,
            candidatesTokenCount: totalCandidatesTokenCount,
            thoughtsTokenCount: totalThoughtsTokenCount,
            totalTokenCount,
            promptTokens: totalPromptTokenCount,
            outputTokens: totalCandidatesTokenCount,
          }
        : undefined,
      claimAudit,
      totalDurationMs: Math.max(0, Math.round(endedAt - startedAt)),
      memoryHits,
      stepCount,
    };
  };

  let step = 0;
  while (step < MAX_STEPS) {
    const { payload, durationMs: llmMs, fallbackNote } = await invokeLlmStep(step, false);

    if (payload.fallbackUsed || payload.model !== activeModel) {
      fallbackUsed = true;
    }
    if (fallbackNote) {
      trace.push({
        kind: 'llm',
        step: step + 1,
        toolName: payload.model,
        label: `[${transportLabel}] Model fallback: ${sanitizeApiKeyFromText(fallbackNote, effectiveUserKey)}`,
        durationMs: 0,
        status: 'CHECK',
      });
    }
    currentModel = payload.model;
    recordUsage(payload.usageMetadata);

    if (payload.type === 'text') {
      const tokNote = payload.usageMetadata
        ? ` · ${payload.usageMetadata.totalTokenCount.toLocaleString()} tok`
        : '';
      trace.push({
        kind: 'llm',
        step: step + 1,
        toolName: currentModel,
        label: `[${transportLabel}] Synthesized Socratic reply via ${currentModel} in ${llmMs}ms${tokNote}`,
        durationMs: llmMs,
        status: 'OK',
        ...(payload.usageMetadata
          ? {
              output: {
                transportMode,
                promptTokenCount: payload.usageMetadata.promptTokenCount,
                candidatesTokenCount: payload.usageMetadata.candidatesTokenCount,
                thoughtsTokenCount: payload.usageMetadata.thoughtsTokenCount,
                totalTokenCount: payload.usageMetadata.totalTokenCount,
              },
            }
          : { output: { transportMode } }),
      });
      return finalizeResult(payload.reply, currentModel, step + 1);
    }

    // Execute tool calls deterministically with cross-symbol chaining & Loop Guard deduplication
    const stepFunctionResponses: TutorToolResponseItem[] = [];

    for (const fc of payload.functionCalls) {
      const rawArgsObj = fc.args && typeof fc.args === 'object' ? { ...fc.args } : {};
      const explicitSymbol = normalizeTutorSymbolHint(rawArgsObj.symbol);

      // Propagate target symbol from earlier run_crane_strike_audit in the same turn to chart-marking tools
      let effectiveArgs = rawArgsObj;
      let resolvedTargetSymbol: string | undefined = explicitSymbol ?? undefined;

      if (fc.name === 'run_crane_strike_audit' && explicitSymbol) {
        turnTargetSymbol = explicitSymbol;
      } else if (CHART_MARKING_TOOL_NAMES.has(fc.name)) {
        if (explicitSymbol) {
          effectiveArgs = { ...rawArgsObj, symbol: explicitSymbol };
          turnTargetSymbol = explicitSymbol;
          resolvedTargetSymbol = explicitSymbol;
        } else if (turnTargetSymbol && turnTargetSymbol !== params.telemetry.symbol) {
          effectiveArgs = { ...rawArgsObj, symbol: turnTargetSymbol };
          resolvedTargetSymbol = turnTargetSymbol;
        } else {
          resolvedTargetSymbol = params.telemetry.symbol;
        }
      }

      const effectiveCall: TutorToolCallItem = {
        ...fc,
        args: effectiveArgs,
      };
      const dedupeKey = buildToolDedupeKey(fc.name, effectiveArgs);

      if (executedCallKeys.has(dedupeKey)) {
        const skippedResponse: Record<string, unknown> = {
          status: 'LOOP_GUARD_SKIPPED',
          note: 'Already executed in this turn; synthesize your Socratic critique from the earlier result.',
        };
        stepFunctionResponses.push({
          ...(fc.id ? { id: fc.id } : {}),
          name: fc.name,
          response: skippedResponse,
        });
        trace.push({
          kind: 'loop_guard',
          step: step + 1,
          toolName: fc.name,
          symbol: resolvedTargetSymbol,
          label: `${fc.name} intercepted by Loop Guard (duplicate args)`,
          args: effectiveArgs,
          output: skippedResponse,
          durationMs: 0,
          status: 'SKIPPED',
        });
        continue;
      }

      executedCallKeys.add(dedupeKey);
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let bundle: TutorToolExecutionBundle;
      if (params.onExecuteToolCalls) {
        try {
          bundle = await params.onExecuteToolCalls([effectiveCall]);
        } catch (err: unknown) {
          const errMsg = sanitizeApiKeyFromText(
            err instanceof Error ? err.message : 'Tool execution error.',
            effectiveUserKey
          );
          bundle = {
            functionResponses: [
              {
                ...(fc.id ? { id: fc.id } : {}),
                name: fc.name,
                response: { ok: false, error: errMsg },
              },
            ],
            summaries: [`${fc.name} error: ${errMsg}`],
          };
        }
      } else {
        bundle = {
          functionResponses: [
            {
              ...(fc.id ? { id: fc.id } : {}),
              name: fc.name,
              response: { ok: false, error: 'Quant tool handler unavailable on active view.' },
            },
          ],
          summaries: [],
        };
      }
      const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const durationMs = Math.max(0, Math.round(t1 - t0));

      executedTools.push(fc.name);
      if (bundle.summaries.length > 0) {
        allSummaries.push(...bundle.summaries);
      }
      if (bundle.richAttachments && bundle.richAttachments.length > 0) {
        allRichAttachments.push(...bundle.richAttachments);
      }

      const fr = bundle.functionResponses[0] ?? {
        ...(fc.id ? { id: fc.id } : {}),
        name: fc.name,
        response: { ok: true },
      };

      const returnedSymbol = normalizeTutorSymbolHint(fr.response?.symbol);
      if (fc.name === 'run_crane_strike_audit' && returnedSymbol) {
        turnTargetSymbol = returnedSymbol;
      }
      const traceSymbol =
        returnedSymbol ??
        resolvedTargetSymbol ??
        (CHART_MARKING_TOOL_NAMES.has(fc.name) ? params.telemetry.symbol : undefined);

      stepFunctionResponses.push({
        ...(fr.id ? { id: fr.id } : fc.id ? { id: fc.id } : {}),
        name: fr.name || fc.name,
        response: fr.response,
      });

      const isErr = fr.response?.ok === false || typeof fr.response?.error === 'string';
      trace.push({
        kind: 'tool',
        step: step + 1,
        toolName: fc.name,
        ...(traceSymbol ? { symbol: traceSymbol } : {}),
        label: bundle.summaries[0] ?? `${fc.name} executed`,
        args: effectiveArgs,
        output: fr.response,
        durationMs,
        status: isErr ? 'ERROR' : 'OK',
      });
    }

    // Preserve EXACT untouched candidate.content (thought, thoughtSignature, functionCall.id) verbatim
    const preservedModelContent: AgentWireContent =
      payload.rawModelContent &&
      typeof payload.rawModelContent === 'object' &&
      'parts' in payload.rawModelContent &&
      Array.isArray((payload.rawModelContent as { parts?: unknown }).parts)
        ? (payload.rawModelContent as AgentWireContent)
        : { role: 'model', parts: payload.modelParts };

    contents.push(preservedModelContent);
    contents.push({
      role: 'user',
      parts: stepFunctionResponses.map((fr) => ({
        functionResponse: {
          ...(fr.id ? { id: fr.id } : {}),
          name: fr.name,
          response: fr.response,
        },
      })),
    });

    lastModelParts = Array.isArray(preservedModelContent.parts)
      ? preservedModelContent.parts
      : payload.modelParts;
    lastFunctionResponses = stepFunctionResponses;
    step += 1;
  }

  // Step cap reached (step === MAX_STEPS): force final text synthesis with tools disabled & lean anchor
  try {
    const { payload: finalPayload, durationMs: finalLlmMs } = await invokeLlmStep(MAX_STEPS, true);

    if (finalPayload.fallbackUsed || finalPayload.model !== activeModel) {
      fallbackUsed = true;
    }
    currentModel = finalPayload.model;
    recordUsage(finalPayload.usageMetadata);
    if (finalPayload.type === 'text') {
      const tokNote = finalPayload.usageMetadata
        ? ` · ${finalPayload.usageMetadata.totalTokenCount.toLocaleString()} tok`
        : '';
      trace.push({
        kind: 'llm',
        step: MAX_STEPS,
        toolName: currentModel,
        label: `[${transportLabel}] Step-cap final synthesis via ${currentModel} in ${finalLlmMs}ms${tokNote}`,
        durationMs: finalLlmMs,
        status: 'OK',
        output: { transportMode },
      });
      return finalizeResult(finalPayload.reply, currentModel, MAX_STEPS);
    }
  } catch {
    // Fall through cleanly to deterministic synthesis below
  }

  trace.push({
    kind: 'offline',
    step: MAX_STEPS,
    label: 'Deterministic local fallback synthesis after step cap',
    durationMs: 0,
    status: 'OK',
  });

  return finalizeResult(
    generateOfflineToolSocraticReply(allSummaries, params.telemetry),
    currentModel,
    MAX_STEPS
  );
}
