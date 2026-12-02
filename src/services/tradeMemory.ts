/**
 * Condition-Ranked Trade Memory & Post-Mortem Engine.
 * - Pure TypeScript + localStorage persistence (`inferno_trade_memory_v1`).
 * - Deterministic fixed-domain normalized Euclidean matcher (zero-NaN even with 1 trade).
 * - Automatic baseline post-mortem generator on FIFO close (capped at 5 recent post-mortems).
 * - Desk Rules ledger strictly capped at 3 active rules (replacing oldest when full).
 */

import type { CraneState } from '../quant/infernoCore';
import { getSectorForSymbol } from './cryptoSectorFlow';
import type { ClosedFifoTrade, GateAuditSnapshot } from './paperJournal';

export const TRADE_MEMORY_STORAGE_KEY = 'inferno_trade_memory_v1';
export const MAX_DESK_RULES = 3;
export const MAX_POST_MORTEMS = 5;

export interface TradeConditionSnapshot {
  hurst: number;
  gannDistancePct: number;
  fundingRateZScore: number;
  fearGreed: number;
  gate0Stage: number;
  craneState: CraneState;
  direction: 'LONG' | 'SHORT';
  wasOverride: boolean;
  sector: string;
  interval: string;
}

export interface DeskRuleItem {
  id: string;
  text: string;
  createdAt: number;
}

export interface TradePostMortemItem {
  tradeId: string;
  symbol: string;
  netR: number | null;
  lesson: string;
  createdAt: number;
}

export interface PersistedTradeMemoryState {
  activeRules: DeskRuleItem[];
  recentPostMortems: TradePostMortemItem[];
}

export interface MatchedHistoricalTrade {
  id: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  netR: number | null;
  netPnlUsd: number;
  wasOverride: boolean;
  similarityPct: number;
  hurst: number;
  fearGreed: number;
  postMortem: string | null;
}

export interface Nearest20Stats {
  sampleSize: number;
  winRatePct: number;
  avgNetR: number;
  totalNetR: number;
  overrideLossRatePct: number;
}

export interface TradeMemoryContext {
  totalClosedTrades: number;
  nearest3: MatchedHistoricalTrade[];
  nearest20Stats: Nearest20Stats;
  activeRules: DeskRuleItem[];
  recentPostMortems: TradePostMortemItem[];
}

export interface TradeMemoryQueryFilter {
  symbol?: string;
  overridesOnly?: boolean;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

let ruleSeq = 0;

function nextRuleId(ts: number): string {
  ruleSeq = (ruleSeq + 1) % 10000;
  return `RULE-${ts.toString(36)}-${ruleSeq.toString(36)}`;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function parseGate0StageFromRegime(macroRegimeLabel: string | undefined | null): number {
  if (!macroRegimeLabel) return 2;
  const match = /stage\s*([1-4])/i.exec(macroRegimeLabel);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (parsed >= 1 && parsed <= 4) return parsed;
  }
  const lower = macroRegimeLabel.toLowerCase();
  if (lower.includes('contraction') || lower.includes('defensive') || lower.includes('risk-off')) {
    return 4;
  }
  if (lower.includes('late') || lower.includes('peak')) return 3;
  if (lower.includes('early') || lower.includes('expansion')) return 2;
  return 2;
}

export function parseGannDistancePct(gannConfluence: string | null | undefined): number {
  if (!gannConfluence) return 1.5;
  const match = /\(([0-9]+(?:\.[0-9]+)?)%\)/.exec(gannConfluence);
  if (match) {
    const parsed = Number.parseFloat(match[1]);
    if (Number.isFinite(parsed)) return clamp(parsed, 0, 3);
  }
  return 1.5;
}

export function normalizeCraneState(raw: string | undefined | null): CraneState {
  switch (raw) {
    case 'STRIKE':
    case 'ARMED':
    case 'STALKING':
    case 'DORMANT':
      return raw;
    case 'EXECUTE':
    case 'EXECUTE_THROTTLED':
      return 'STRIKE';
    default:
      return 'DORMANT';
  }
}

export function normalizeConditionSnapshot(
  partial?: Partial<TradeConditionSnapshot> | null,
  fallback?: {
    symbol?: string;
    direction?: 'LONG' | 'SHORT';
    wasOverride?: boolean;
    auditSnapshot?: GateAuditSnapshot;
  }
): TradeConditionSnapshot {
  const audit = fallback?.auditSnapshot;
  const symbol = fallback?.symbol ?? audit?.symbol ?? 'BTCUSDT';
  const defaultSector = getSectorForSymbol(symbol)?.name ?? 'Other';

  const hurst =
    typeof partial?.hurst === 'number' && Number.isFinite(partial.hurst)
      ? clamp(partial.hurst, 0.1, 0.9)
      : typeof audit?.hurstAsset === 'number' && Number.isFinite(audit.hurstAsset)
        ? clamp(audit.hurstAsset, 0.1, 0.9)
        : 0.5;

  const gannDistancePct =
    typeof partial?.gannDistancePct === 'number' && Number.isFinite(partial.gannDistancePct)
      ? clamp(partial.gannDistancePct, 0, 3)
      : parseGannDistancePct(audit?.gannConfluence);

  const fundingRateZScore =
    typeof partial?.fundingRateZScore === 'number' && Number.isFinite(partial.fundingRateZScore)
      ? clamp(partial.fundingRateZScore, -3, 3)
      : typeof audit?.fundingRate === 'number' && Number.isFinite(audit.fundingRate)
        ? clamp((audit.fundingRate - 0.0001) / 0.00025, -3, 3)
        : 0;

  const fearGreed =
    typeof partial?.fearGreed === 'number' && Number.isFinite(partial.fearGreed)
      ? clamp(partial.fearGreed, 0, 100)
      : 50;

  const gate0Stage =
    typeof partial?.gate0Stage === 'number' && Number.isFinite(partial.gate0Stage)
      ? clamp(Math.round(partial.gate0Stage), 1, 4)
      : parseGate0StageFromRegime(audit?.macroRegimeLabel);

  const craneState = normalizeCraneState(partial?.craneState ?? audit?.verdict);
  const direction: 'LONG' | 'SHORT' =
    partial?.direction === 'SHORT' || partial?.direction === 'LONG'
      ? partial.direction
      : fallback?.direction ?? audit?.direction ?? 'LONG';

  const wasOverride =
    typeof partial?.wasOverride === 'boolean'
      ? partial.wasOverride
      : Boolean(fallback?.wasOverride);

  const sector =
    typeof partial?.sector === 'string' && partial.sector.trim().length > 0
      ? partial.sector.trim()
      : defaultSector;

  const interval =
    typeof partial?.interval === 'string' && partial.interval.trim().length > 0
      ? partial.interval.trim()
      : audit?.interval ?? '15m';

  return {
    hurst: Number(hurst.toFixed(4)),
    gannDistancePct: Number(gannDistancePct.toFixed(3)),
    fundingRateZScore: Number(fundingRateZScore.toFixed(3)),
    fearGreed: Math.round(fearGreed),
    gate0Stage,
    craneState,
    direction,
    wasOverride,
    sector,
    interval,
  };
}

export function createEmptyTradeMemoryState(): PersistedTradeMemoryState {
  return {
    activeRules: [],
    recentPostMortems: [],
  };
}

export function loadTradeMemoryState(storage?: StorageLike | null): PersistedTradeMemoryState {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined' && window.localStorage
        ? window.localStorage
        : null;
  if (!store) return createEmptyTradeMemoryState();
  try {
    const raw = store.getItem(TRADE_MEMORY_STORAGE_KEY);
    if (!raw) return createEmptyTradeMemoryState();
    const parsed = JSON.parse(raw) as Partial<PersistedTradeMemoryState>;
    if (!parsed || typeof parsed !== 'object') return createEmptyTradeMemoryState();

    const activeRules = Array.isArray(parsed.activeRules)
      ? parsed.activeRules
          .filter(
            (r): r is DeskRuleItem =>
              Boolean(r) &&
              typeof r === 'object' &&
              typeof r.id === 'string' &&
              typeof r.text === 'string' &&
              r.text.trim().length > 0
          )
          .slice(0, MAX_DESK_RULES)
      : [];

    const recentPostMortems = Array.isArray(parsed.recentPostMortems)
      ? parsed.recentPostMortems
          .filter(
            (pm): pm is TradePostMortemItem =>
              Boolean(pm) &&
              typeof pm === 'object' &&
              typeof pm.tradeId === 'string' &&
              typeof pm.lesson === 'string' &&
              pm.lesson.trim().length > 0
          )
          .slice(0, MAX_POST_MORTEMS)
      : [];

    return { activeRules, recentPostMortems };
  } catch {
    return createEmptyTradeMemoryState();
  }
}

export function saveTradeMemoryState(
  state: PersistedTradeMemoryState,
  storage?: StorageLike | null
): void {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined' && window.localStorage
        ? window.localStorage
        : null;
  if (!store) return;
  try {
    const bounded: PersistedTradeMemoryState = {
      activeRules: state.activeRules.slice(0, MAX_DESK_RULES),
      recentPostMortems: state.recentPostMortems.slice(0, MAX_POST_MORTEMS),
    };
    store.setItem(TRADE_MEMORY_STORAGE_KEY, JSON.stringify(bounded));
  } catch {
    // Ignore quota errors cleanly
  }
}

export function upsertDeskRuleInState(
  prev: PersistedTradeMemoryState,
  ruleText: string,
  timestamp: number = Date.now()
): { nextState: PersistedTradeMemoryState; rule: DeskRuleItem | null; replacedOldest: boolean } {
  const cleaned = ruleText.trim().replace(/\s+/g, ' ').slice(0, 180);
  if (!cleaned) {
    return { nextState: prev, rule: null, replacedOldest: false };
  }

  const lower = cleaned.toLowerCase();
  const existingIdx = prev.activeRules.findIndex((r) => r.text.toLowerCase() === lower);
  if (existingIdx >= 0) {
    const updated: DeskRuleItem = {
      ...prev.activeRules[existingIdx],
      text: cleaned,
      createdAt: timestamp,
    };
    const nextRules = prev.activeRules.map((r, i) => (i === existingIdx ? updated : r));
    return {
      nextState: { ...prev, activeRules: nextRules },
      rule: updated,
      replacedOldest: false,
    };
  }

  const newRule: DeskRuleItem = {
    id: nextRuleId(timestamp),
    text: cleaned,
    createdAt: timestamp,
  };

  let nextRules: DeskRuleItem[];
  let replacedOldest = false;
  if (prev.activeRules.length >= MAX_DESK_RULES) {
    // Replace oldest rule by createdAt while preserving newest rules
    const sortedByAge = [...prev.activeRules].sort((a, b) => a.createdAt - b.createdAt);
    const oldestId = sortedByAge[0].id;
    nextRules = [...prev.activeRules.filter((r) => r.id !== oldestId), newRule];
    replacedOldest = true;
  } else {
    nextRules = [...prev.activeRules, newRule];
  }

  return {
    nextState: {
      ...prev,
      activeRules: nextRules.slice(0, MAX_DESK_RULES),
    },
    rule: newRule,
    replacedOldest,
  };
}

export function deleteDeskRuleInState(
  prev: PersistedTradeMemoryState,
  ruleId: string
): PersistedTradeMemoryState {
  const nextRules = prev.activeRules.filter((r) => r.id !== ruleId);
  if (nextRules.length === prev.activeRules.length) return prev;
  return {
    ...prev,
    activeRules: nextRules,
  };
}

export function savePostMortemInState(
  prev: PersistedTradeMemoryState,
  params: {
    tradeId: string;
    lesson: string;
    symbol?: string;
    netR?: number | null;
    timestamp?: number;
  }
): { nextState: PersistedTradeMemoryState; item: TradePostMortemItem | null } {
  const cleanedLesson = params.lesson.trim().replace(/\s+/g, ' ').slice(0, 240);
  const cleanedId = params.tradeId.trim();
  if (!cleanedLesson || !cleanedId) {
    return { nextState: prev, item: null };
  }

  const ts = params.timestamp ?? Date.now();
  const existing = prev.recentPostMortems.find((p) => p.tradeId === cleanedId);
  const item: TradePostMortemItem = {
    tradeId: cleanedId,
    symbol: params.symbol ?? existing?.symbol ?? 'ACTIVE',
    netR: params.netR !== undefined ? params.netR : (existing?.netR ?? null),
    lesson: cleanedLesson,
    createdAt: ts,
  };

  const withoutDup = prev.recentPostMortems.filter((p) => p.tradeId !== cleanedId);
  const nextPostMortems = [item, ...withoutDup].slice(0, MAX_POST_MORTEMS);

  return {
    nextState: {
      ...prev,
      recentPostMortems: nextPostMortems,
    },
    item,
  };
}

/**
 * Convenience localStorage-backed Desk Rule upsert (strictly capped at 3 rules, replacing oldest).
 */
export function upsertDeskRule(
  ruleText: string,
  storage?: StorageLike | null
): { state: PersistedTradeMemoryState; rule: DeskRuleItem | null; replacedOldest: boolean } {
  const prev = loadTradeMemoryState(storage);
  const { nextState, rule, replacedOldest } = upsertDeskRuleInState(prev, ruleText);
  if (rule) {
    saveTradeMemoryState(nextState, storage);
  }
  return { state: nextState, rule, replacedOldest };
}

/**
 * Convenience localStorage-backed Desk Rule delete.
 */
export function deleteDeskRule(
  ruleId: string,
  storage?: StorageLike | null
): PersistedTradeMemoryState {
  const prev = loadTradeMemoryState(storage);
  const nextState = deleteDeskRuleInState(prev, ruleId);
  if (nextState !== prev) {
    saveTradeMemoryState(nextState, storage);
  }
  return nextState;
}

/**
 * Convenience localStorage-backed Post-Mortem save (capped at 5 most recent).
 */
export function savePostMortem(
  tradeId: string,
  lesson: string,
  meta?: { symbol?: string; netR?: number | null; timestamp?: number },
  storage?: StorageLike | null
): { state: PersistedTradeMemoryState; item: TradePostMortemItem | null } {
  const prev = loadTradeMemoryState(storage);
  const { nextState, item } = savePostMortemInState(prev, {
    tradeId,
    lesson,
    symbol: meta?.symbol,
    netR: meta?.netR,
    timestamp: meta?.timestamp,
  });
  if (item) {
    saveTradeMemoryState(nextState, storage);
  }
  return { state: nextState, item };
}

/**
 * Instant deterministic baseline post-mortem generated whenever a FIFO trade closes.
 * Flags Gate override losses, fee-drag cliffs (grossR > 0 && netR <= 0), and disciplined stops/wins.
 */
export function generateBaselinePostMortem(trade: ClosedFifoTrade): string {
  const snap = normalizeConditionSnapshot(trade.conditionSnapshot, {
    symbol: trade.symbol,
    direction: trade.side,
    wasOverride: trade.executionClass === 'DISCRETIONARY_OVERRIDE',
    auditSnapshot: trade.auditSnapshot,
  });
  const wasOverride = trade.executionClass === 'DISCRETIONARY_OVERRIDE';
  const grossR = typeof trade.grossR === 'number' && Number.isFinite(trade.grossR) ? trade.grossR : null;
  const netR = typeof trade.netR === 'number' && Number.isFinite(trade.netR) ? trade.netR : null;
  const totalDrag = trade.feeUsd + trade.slippageUsd;
  const netRText = netR !== null ? `${netR >= 0 ? '+' : ''}${netR.toFixed(2)}R` : `$${trade.netPnlUsd.toFixed(2)}`;
  const grossRText = grossR !== null ? `${grossR >= 0 ? '+' : ''}${grossR.toFixed(2)}R` : `$${trade.grossPnlUsd.toFixed(2)}`;
  const vetoGate = trade.auditSnapshot?.vetoedByGate;

  // 1. Fee-drag cliff: positive gross turned <= 0 net
  if (
    (grossR !== null && netR !== null && grossR > 0 && netR <= 0) ||
    (trade.grossPnlUsd > 0 && trade.netPnlUsd <= 0)
  ) {
    return `Fee-drag cliff on ${trade.symbol} (${trade.side}): gross ${grossRText} flipped to ${netRText} net after $${totalDrag.toFixed(2)} friction at H=${snap.hurst.toFixed(2)}.`;
  }

  // 2. Gate override loss
  if (wasOverride && trade.netPnlUsd < 0) {
    return `Gate ${vetoGate ?? '?'} override loss on ${trade.symbol} (${netRText}, $${trade.netPnlUsd.toFixed(2)}): bypassed veto under H=${snap.hurst.toFixed(2)} and F&G ${snap.fearGreed}.`;
  }

  // 3. Gate override win (process warning)
  if (wasOverride && trade.netPnlUsd >= 0) {
    return `Gate ${vetoGate ?? '?'} override closed green (${netRText}) on ${trade.symbol}; unvetted variance under H=${snap.hurst.toFixed(2)} risks tail drawdown if repeated.`;
  }

  // 4. Disciplined stop-out / loss
  if (trade.netPnlUsd < 0) {
    return `Disciplined ${trade.side} stop on ${trade.symbol} (${netRText}): risk contained under H=${snap.hurst.toFixed(2)}, Stage ${snap.gate0Stage}, F&G ${snap.fearGreed}.`;
  }

  // 5. Disciplined winner
  return `Disciplined ${trade.side} capture on ${trade.symbol} (${netRText}, +$${trade.netPnlUsd.toFixed(2)}) aligned with H=${snap.hurst.toFixed(2)} and Stage ${snap.gate0Stage} flow.`;
}

export function appendAutoPostMortemsToState(
  prev: PersistedTradeMemoryState,
  newlyClosed: ClosedFifoTrade[]
): PersistedTradeMemoryState {
  if (newlyClosed.length === 0) return prev;
  let working = prev;
  // Process oldest to newest so the newest trade ends up at index 0
  const ordered = [...newlyClosed].sort((a, b) => a.closedAt - b.closedAt);
  for (const trade of ordered) {
    const lesson = generateBaselinePostMortem(trade);
    working = savePostMortemInState(working, {
      tradeId: trade.id,
      symbol: trade.symbol,
      netR: typeof trade.netR === 'number' && Number.isFinite(trade.netR) ? trade.netR : null,
      lesson,
      timestamp: trade.closedAt,
    }).nextState;
  }
  return working;
}

/**
 * Deterministic Fixed-Domain Normalized Euclidean Distance:
 * - hurst: [0.1, 0.9], weight 2.0
 * - gannDistancePct: clamped [0, 3], weight 1.2
 * - fundingRateZScore: clamped [-3, 3], weight 1.2
 * - fearGreed: [0, 100], weight 1.0
 * - gate0Stage: [1, 4], weight 1.0
 * - categorical penalties: +0.35 direction, +0.25 wasOverride, +0.20 craneState
 */
export function computeConditionDistance(
  a: TradeConditionSnapshot,
  b: TradeConditionSnapshot
): { distance: number; similarityPct: number } {
  const hA = (clamp(a.hurst, 0.1, 0.9) - 0.1) / 0.8;
  const hB = (clamp(b.hurst, 0.1, 0.9) - 0.1) / 0.8;

  const gA = clamp(a.gannDistancePct, 0, 3) / 3;
  const gB = clamp(b.gannDistancePct, 0, 3) / 3;

  const fA = (clamp(a.fundingRateZScore, -3, 3) + 3) / 6;
  const fB = (clamp(b.fundingRateZScore, -3, 3) + 3) / 6;

  const fgA = clamp(a.fearGreed, 0, 100) / 100;
  const fgB = clamp(b.fearGreed, 0, 100) / 100;

  const sA = (clamp(a.gate0Stage, 1, 4) - 1) / 3;
  const sB = (clamp(b.gate0Stage, 1, 4) - 1) / 3;

  const weightedSq =
    2.0 * (hA - hB) * (hA - hB) +
    1.2 * (gA - gB) * (gA - gB) +
    1.2 * (fA - fB) * (fA - fB) +
    1.0 * (fgA - fgB) * (fgA - fgB) +
    1.0 * (sA - sB) * (sA - sB);

  const numericDist = Math.sqrt(Math.max(0, weightedSq));

  let penalty = 0;
  if (a.direction !== b.direction) penalty += 0.35;
  if (a.wasOverride !== b.wasOverride) penalty += 0.25;
  if (a.craneState !== b.craneState) penalty += 0.2;

  const totalDist = numericDist + penalty;
  // Max possible distance = sqrt(2.0 + 1.2 + 1.2 + 1.0 + 1.0) + 0.80 = sqrt(6.4) + 0.80 ~= 3.33
  const maxDist = Math.sqrt(6.4) + 0.8;
  const similarityPct = Math.round(clamp((1 - totalDist / maxDist) * 100, 0, 100));

  return {
    distance: Number(totalDist.toFixed(6)),
    similarityPct,
  };
}

/**
 * Ranks historical closed trades against current market conditions using deterministic
 * fixed-domain normalized Euclidean matching. Safe with 0, 1, or N trades (zero NaN risk).
 */
export function queryTradeMemory(
  currentConditions: Partial<TradeConditionSnapshot>,
  closedTrades: readonly ClosedFifoTrade[],
  memoryState?: PersistedTradeMemoryState | null,
  filter?: TradeMemoryQueryFilter
): TradeMemoryContext {
  const normCurrent = normalizeConditionSnapshot(currentConditions);
  const resolvedMemory = memoryState ?? createEmptyTradeMemoryState();
  const postMortemByTradeId = new Map<string, string>();
  for (const pm of resolvedMemory.recentPostMortems) {
    postMortemByTradeId.set(pm.tradeId, pm.lesson);
  }

  let pool = closedTrades;
  if (filter?.symbol && filter.symbol.trim().length > 0) {
    const symUpper = filter.symbol.trim().toUpperCase();
    const normalizedSym = symUpper.endsWith('USDT') ? symUpper : `${symUpper}USDT`;
    pool = pool.filter(
      (t) => t.symbol.toUpperCase() === symUpper || t.symbol.toUpperCase() === normalizedSym
    );
  }
  if (filter?.overridesOnly) {
    pool = pool.filter((t) => t.executionClass === 'DISCRETIONARY_OVERRIDE');
  }

  const scored = pool.map((trade) => {
    const snap = normalizeConditionSnapshot(trade.conditionSnapshot, {
      symbol: trade.symbol,
      direction: trade.side,
      wasOverride: trade.executionClass === 'DISCRETIONARY_OVERRIDE',
      auditSnapshot: trade.auditSnapshot,
    });
    const { distance, similarityPct } = computeConditionDistance(normCurrent, snap);
    return {
      trade,
      snap,
      distance,
      similarityPct,
    };
  });

  scored.sort((a, b) => {
    if (a.distance !== b.distance) return a.distance - b.distance;
    return b.trade.closedAt - a.trade.closedAt;
  });

  const top20 = scored.slice(0, 20);
  const top3 = scored.slice(0, 3);

  const sampleSize = top20.length;
  let wins = 0;
  let totalNetR = 0;
  let rCount = 0;
  let overrideTotal = 0;
  let overrideLosses = 0;

  for (const item of top20) {
    if (item.trade.netPnlUsd > 0) wins += 1;
    if (typeof item.trade.netR === 'number' && Number.isFinite(item.trade.netR)) {
      totalNetR += item.trade.netR;
      rCount += 1;
    }
    if (item.snap.wasOverride) {
      overrideTotal += 1;
      if (item.trade.netPnlUsd < 0) overrideLosses += 1;
    }
  }

  const winRatePct = sampleSize > 0 ? Number(((wins / sampleSize) * 100).toFixed(1)) : 0;
  const avgNetR = rCount > 0 ? Number((totalNetR / rCount).toFixed(2)) : 0;
  const roundedTotalNetR = Number(totalNetR.toFixed(2));
  const overrideLossRatePct =
    overrideTotal > 0 ? Number(((overrideLosses / overrideTotal) * 100).toFixed(1)) : 0;

  const nearest3: MatchedHistoricalTrade[] = top3.map(({ trade, snap, similarityPct }) => ({
    id: trade.id,
    symbol: trade.symbol,
    direction: snap.direction,
    netR: typeof trade.netR === 'number' && Number.isFinite(trade.netR) ? trade.netR : null,
    netPnlUsd: Number(trade.netPnlUsd.toFixed(2)),
    wasOverride: snap.wasOverride,
    similarityPct,
    hurst: Number(snap.hurst.toFixed(3)),
    fearGreed: snap.fearGreed,
    postMortem: postMortemByTradeId.get(trade.id) ?? null,
  }));

  return {
    totalClosedTrades: closedTrades.length,
    nearest3,
    nearest20Stats: {
      sampleSize,
      winRatePct,
      avgNetR,
      totalNetR: roundedTotalNetR,
      overrideLossRatePct,
    },
    activeRules: resolvedMemory.activeRules.slice(0, MAX_DESK_RULES),
    recentPostMortems: resolvedMemory.recentPostMortems.slice(0, MAX_POST_MORTEMS),
  };
}

/**
 * Formats TradeMemoryContext into clean, plain institutional English for the Mentor prompt
 * (zero camelCase keys or raw JSON syntax).
 */
export function formatTradeMemoryForMentorPrompt(mem: TradeMemoryContext | null | undefined): string {
  if (!mem) return '';
  const lines: string[] = [];
  lines.push(`CONDITION-RANKED TRADE MEMORY (${mem.totalClosedTrades} closed ledger trades):`);

  if (mem.nearest20Stats.sampleSize > 0) {
    const st = mem.nearest20Stats;
    const avgSign = st.avgNetR >= 0 ? '+' : '';
    const totSign = st.totalNetR >= 0 ? '+' : '';
    lines.push(
      `- Nearest ${st.sampleSize} matched setups: ${st.winRatePct.toFixed(1)}% win rate, average ${avgSign}${st.avgNetR.toFixed(2)}R, cumulative ${totSign}${st.totalNetR.toFixed(2)}R, override loss rate ${st.overrideLossRatePct.toFixed(1)}%.`
    );
  } else {
    lines.push('- Nearest matched setups: none recorded yet.');
  }

  if (mem.nearest3.length > 0) {
    lines.push('- Top 3 closest historical conditions:');
    for (const m of mem.nearest3) {
      const rTxt = m.netR !== null ? `${m.netR >= 0 ? '+' : ''}${m.netR.toFixed(2)}R` : `$${m.netPnlUsd.toFixed(2)}`;
      const clsTxt = m.wasOverride ? 'override' : 'disciplined';
      const pmTxt = m.postMortem ? ` | Lesson: ${m.postMortem}` : '';
      lines.push(
        `  * ${m.symbol} ${m.direction} (${m.similarityPct}% match, H ${m.hurst.toFixed(3)}, F&G ${m.fearGreed}, ${clsTxt}): ${rTxt} ($${m.netPnlUsd.toFixed(2)})${pmTxt}`
      );
    }
  }

  if (mem.activeRules.length > 0) {
    lines.push(`- Active Desk Rules (${mem.activeRules.length}/${MAX_DESK_RULES}):`);
    for (const rule of mem.activeRules) {
      lines.push(`  * ${rule.text}`);
    }
  } else {
    lines.push(`- Active Desk Rules (0/${MAX_DESK_RULES}): none saved yet.`);
  }

  if (mem.recentPostMortems.length > 0) {
    lines.push(`- Recent Trade Post-Mortems (${mem.recentPostMortems.length}/${MAX_POST_MORTEMS}):`);
    for (const pm of mem.recentPostMortems) {
      const rTxt = pm.netR !== null ? `${pm.netR >= 0 ? '+' : ''}${pm.netR.toFixed(2)}R` : 'n/a';
      lines.push(`  * ${pm.tradeId} (${pm.symbol}, ${rTxt}): ${pm.lesson}`);
    }
  }

  return lines.join('\n');
}
