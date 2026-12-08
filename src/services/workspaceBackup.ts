import type { InfernoInterval, InfernoSymbol } from '../quant/types';
import { resolveStoredTheme, THEME_STORAGE_KEY, type ThemeMode } from '../theme/palettes';
import {
  createInitialPaperJournalState,
  DEFAULT_PAPER_CONFIG,
  PAPER_JOURNAL_STORAGE_KEY,
  resolveTradePlaybook,
  resolveTradeSector,
  type ClosedFifoTrade,
  type PaperFillRecord,
  type PaperJournalState,
  type PaperLot,
  type PendingStopLimitOrder,
} from './paperJournal';
import {
  createEmptyTradeMemoryState,
  loadTradeMemoryState,
  MAX_DESK_RULES,
  MAX_POST_MORTEMS,
  normalizeConditionSnapshot,
  TRADE_MEMORY_STORAGE_KEY,
  type DeskRuleItem,
  type PersistedTradeMemoryState,
  type TradePostMortemItem,
} from './tradeMemory';

export const WORKSPACE_BACKUP_SCHEMA_VERSION = 1 as const;
export const LAST_BACKUP_STORAGE_KEY = 'inferno_last_backup_at';
export const WORKSPACE_PREFS_STORAGE_KEY = 'inferno_workspace_prefs_v1';
export const WORKSPACE_RESTORED_EVENT = 'inferno:workspace-restored';

export type WorkspaceRestoreMode = 'merge' | 'replace';

export interface WorkspaceOverlayPrefs {
  orderBlocks: boolean;
  volumeProfile: boolean;
  gannSq9: boolean;
  expectedMove: boolean;
  liqMap?: boolean;
  gexOptions?: boolean;
}

export interface WorkspaceUiPreferences {
  theme: ThemeMode;
  activeSymbol: InfernoSymbol;
  activeInterval: InfernoInterval;
  defaultRiskPct: number;
  overlays: WorkspaceOverlayPrefs;
}

export interface WorkspaceBackupSnapshot {
  schemaVersion: typeof WORKSPACE_BACKUP_SCHEMA_VERSION;
  exportedAt: string;
  app: 'LIQUIDITY_RADAR_INFERNO_V2';
  paperJournal: PaperJournalState;
  tradeMemory: PersistedTradeMemoryState;
  preferences: WorkspaceUiPreferences;
}

export interface WorkspaceBackupSummary {
  exportedAt: string;
  openLotsCount: number;
  closedTradesCount: number;
  campaignsCount: number;
  rulesCount: number;
  postMortemsCount: number;
  paperBalanceUsd: number;
}

export type BackupValidationResult =
  | {
      ok: true;
      snapshot: WorkspaceBackupSnapshot;
      summary: WorkspaceBackupSummary;
    }
  | {
      ok: false;
      error: string;
    };

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const VALID_INTERVALS: ReadonlySet<string> = new Set(['1m', '5m', '15m', '1h', '4h']);

export const DEFAULT_WORKSPACE_PREFERENCES: WorkspaceUiPreferences = {
  theme: 'dark',
  activeSymbol: 'BTCUSDT',
  activeInterval: '15m',
  defaultRiskPct: DEFAULT_PAPER_CONFIG.defaultRiskPct,
  overlays: {
    orderBlocks: true,
    volumeProfile: true,
    gannSq9: true,
    expectedMove: false,
    liqMap: false,
    gexOptions: false,
  },
};

function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function hasUnsafePrototypeKeys(obj: unknown, depth = 0): boolean {
  if (depth > 10 || !obj || typeof obj !== 'object') return false;
  if (Array.isArray(obj)) {
    return obj.some((item) => hasUnsafePrototypeKeys(item, depth + 1));
  }
  const rec = obj as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return true;
    }
    if (hasUnsafePrototypeKeys(rec[key], depth + 1)) {
      return true;
    }
  }
  return false;
}

function isFiniteNumber(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val);
}

function readJournalFromStorage(store: StorageLike | null): PaperJournalState {
  if (!store) return createInitialPaperJournalState();
  try {
    const raw = store.getItem(PAPER_JOURNAL_STORAGE_KEY);
    if (!raw) return createInitialPaperJournalState();
    const parsed = JSON.parse(raw) as Partial<PaperJournalState>;
    if (!isPlainRecord(parsed) || !isPlainRecord(parsed.config)) {
      return createInitialPaperJournalState();
    }
    const cfg = parsed.config;
    return {
      config: {
        initialEquityUsd:
          isFiniteNumber(cfg.initialEquityUsd) && cfg.initialEquityUsd >= 100
            ? cfg.initialEquityUsd
            : DEFAULT_PAPER_CONFIG.initialEquityUsd,
        makerFeeBps:
          isFiniteNumber(cfg.makerFeeBps) && cfg.makerFeeBps >= 0
            ? cfg.makerFeeBps
            : DEFAULT_PAPER_CONFIG.makerFeeBps,
        takerFeeBps:
          isFiniteNumber(cfg.takerFeeBps) && cfg.takerFeeBps >= 0
            ? cfg.takerFeeBps
            : DEFAULT_PAPER_CONFIG.takerFeeBps,
        defaultRiskPct:
          isFiniteNumber(cfg.defaultRiskPct) && cfg.defaultRiskPct > 0 && cfg.defaultRiskPct <= 100
            ? cfg.defaultRiskPct
            : DEFAULT_PAPER_CONFIG.defaultRiskPct,
      },
      realizedPnlUsd: isFiniteNumber(parsed.realizedPnlUsd) ? parsed.realizedPnlUsd : 0,
      totalFeesPaidUsd:
        isFiniteNumber(parsed.totalFeesPaidUsd) && parsed.totalFeesPaidUsd >= 0
          ? parsed.totalFeesPaidUsd
          : 0,
      totalSlippagePaidUsd:
        isFiniteNumber(parsed.totalSlippagePaidUsd) && parsed.totalSlippagePaidUsd >= 0
          ? parsed.totalSlippagePaidUsd
          : 0,
      openLots: Array.isArray(parsed.openLots) ? (parsed.openLots as PaperLot[]) : [],
      pendingOrders: Array.isArray(parsed.pendingOrders)
        ? (parsed.pendingOrders as PendingStopLimitOrder[])
        : [],
      closedTrades: Array.isArray(parsed.closedTrades)
        ? (parsed.closedTrades as ClosedFifoTrade[])
        : [],
      fills: Array.isArray(parsed.fills) ? (parsed.fills as PaperFillRecord[]) : [],
    };
  } catch {
    return createInitialPaperJournalState();
  }
}

export function readWorkspacePreferences(storage?: StorageLike | null): WorkspaceUiPreferences {
  const store = resolveStorage(storage);
  if (!store) return { ...DEFAULT_WORKSPACE_PREFERENCES, overlays: { ...DEFAULT_WORKSPACE_PREFERENCES.overlays } };
  const storedTheme = resolveStoredTheme(store.getItem(THEME_STORAGE_KEY));
  try {
    const raw = store.getItem(WORKSPACE_PREFS_STORAGE_KEY);
    if (!raw) {
      return {
        ...DEFAULT_WORKSPACE_PREFERENCES,
        theme: storedTheme,
        overlays: { ...DEFAULT_WORKSPACE_PREFERENCES.overlays },
      };
    }
    const parsed = JSON.parse(raw) as Partial<WorkspaceUiPreferences>;
    const rawOverlays: Partial<WorkspaceOverlayPrefs> = isPlainRecord(parsed?.overlays)
      ? (parsed.overlays as Partial<WorkspaceOverlayPrefs>)
      : {};
    const symbol =
      typeof parsed?.activeSymbol === 'string' && /^[A-Z0-9]{4,18}$/.test(parsed.activeSymbol)
        ? parsed.activeSymbol
        : DEFAULT_WORKSPACE_PREFERENCES.activeSymbol;
    const interval =
      typeof parsed?.activeInterval === 'string' && VALID_INTERVALS.has(parsed.activeInterval)
        ? (parsed.activeInterval as InfernoInterval)
        : DEFAULT_WORKSPACE_PREFERENCES.activeInterval;
    const defaultRiskPct =
      isFiniteNumber(parsed?.defaultRiskPct) && parsed.defaultRiskPct > 0 && parsed.defaultRiskPct <= 25
        ? parsed.defaultRiskPct
        : DEFAULT_WORKSPACE_PREFERENCES.defaultRiskPct;

    return {
      theme: storedTheme,
      activeSymbol: symbol,
      activeInterval: interval,
      defaultRiskPct,
      overlays: {
        orderBlocks:
          typeof rawOverlays.orderBlocks === 'boolean'
            ? rawOverlays.orderBlocks
            : DEFAULT_WORKSPACE_PREFERENCES.overlays.orderBlocks,
        volumeProfile:
          typeof rawOverlays.volumeProfile === 'boolean'
            ? rawOverlays.volumeProfile
            : DEFAULT_WORKSPACE_PREFERENCES.overlays.volumeProfile,
        gannSq9:
          typeof rawOverlays.gannSq9 === 'boolean'
            ? rawOverlays.gannSq9
            : DEFAULT_WORKSPACE_PREFERENCES.overlays.gannSq9,
        expectedMove:
          typeof rawOverlays.expectedMove === 'boolean'
            ? rawOverlays.expectedMove
            : DEFAULT_WORKSPACE_PREFERENCES.overlays.expectedMove,
        liqMap:
          typeof rawOverlays.liqMap === 'boolean'
            ? rawOverlays.liqMap
            : false,
        gexOptions:
          typeof rawOverlays.gexOptions === 'boolean'
            ? rawOverlays.gexOptions
            : false,
      },
    };
  } catch {
    return {
      ...DEFAULT_WORKSPACE_PREFERENCES,
      theme: storedTheme,
      overlays: { ...DEFAULT_WORKSPACE_PREFERENCES.overlays },
    };
  }
}

export function saveWorkspacePreferences(
  prefs: Partial<WorkspaceUiPreferences>,
  storage?: StorageLike | null
): WorkspaceUiPreferences {
  const store = resolveStorage(storage);
  const current = readWorkspacePreferences(store);
  const next: WorkspaceUiPreferences = {
    theme: prefs.theme === 'light' || prefs.theme === 'dark' ? prefs.theme : current.theme,
    activeSymbol:
      typeof prefs.activeSymbol === 'string' && /^[A-Z0-9]{4,18}$/.test(prefs.activeSymbol)
        ? prefs.activeSymbol
        : current.activeSymbol,
    activeInterval:
      typeof prefs.activeInterval === 'string' && VALID_INTERVALS.has(prefs.activeInterval)
        ? (prefs.activeInterval as InfernoInterval)
        : current.activeInterval,
    defaultRiskPct:
      isFiniteNumber(prefs.defaultRiskPct) && prefs.defaultRiskPct > 0 && prefs.defaultRiskPct <= 25
        ? prefs.defaultRiskPct
        : current.defaultRiskPct,
    overlays: {
      orderBlocks: prefs.overlays?.orderBlocks ?? current.overlays.orderBlocks,
      volumeProfile: prefs.overlays?.volumeProfile ?? current.overlays.volumeProfile,
      gannSq9: prefs.overlays?.gannSq9 ?? current.overlays.gannSq9,
      expectedMove: prefs.overlays?.expectedMove ?? current.overlays.expectedMove,
      liqMap: prefs.overlays?.liqMap ?? current.overlays.liqMap ?? false,
      gexOptions: prefs.overlays?.gexOptions ?? current.overlays.gexOptions ?? false,
    },
  };
  if (store) {
    try {
      store.setItem(WORKSPACE_PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function getLastBackupTimestamp(storage?: StorageLike | null): string | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(LAST_BACKUP_STORAGE_KEY);
    if (!raw || !Number.isFinite(Date.parse(raw))) return null;
    return raw;
  } catch {
    return null;
  }
}

export function markLastBackupNow(
  storage?: StorageLike | null,
  nowMs: number = Date.now()
): string {
  const iso = new Date(nowMs).toISOString();
  const store = resolveStorage(storage);
  if (store) {
    try {
      store.setItem(LAST_BACKUP_STORAGE_KEY, iso);
    } catch {
      // Ignore storage quota errors
    }
  }
  return iso;
}

export function formatRelativeBackupTime(
  isoString: string | null | undefined,
  nowMs: number = Date.now()
): string {
  if (!isoString) return 'Never';
  const ts = Date.parse(isoString);
  if (!Number.isFinite(ts)) return 'Never';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

/**
 * Security guardrail check: verifies that serialized snapshot JSON contains
 * zero secret/API key identifiers (GEMINI_API_KEY, inferno_user_gemini_key, EULERPOOL_API_KEY, finnhubApiKey, AIza tokens, etc.).
 */
export function containsSensitiveSecretKeys(jsonText: string): boolean {
  return (
    /"(?:GEMINI_API_KEY|EULERPOOL_API_KEY|EULERPOOL_API_TOKEN|FINNHUB_API_KEY|inferno_user_gemini_key|userGeminiKey|userApiKey|apiKey|api_key|eulerpoolToken|finnhubApiKey|secretKey|accessToken)"/i.test(
      jsonText
    ) || /\bAIza[0-9A-Za-z_-]{20,}\b/.test(jsonText)
  );
}

/**
 * Exports a strictly whitelisted, versioned workspace backup snapshot.
 * NEVER includes GEMINI_API_KEY, EULERPOOL_API_KEY, Finnhub keys, or any custom API tokens.
 */
export function exportWorkspaceSnapshot(options?: {
  storage?: StorageLike | null;
  preferencesOverride?: Partial<WorkspaceUiPreferences>;
  recordTimestamp?: boolean;
  nowMs?: number;
}): WorkspaceBackupSnapshot {
  const store = resolveStorage(options?.storage);
  const nowMs = options?.nowMs ?? Date.now();
  const exportedAt = new Date(nowMs).toISOString();

  const paperJournal = readJournalFromStorage(store);
  const tradeMemory = loadTradeMemoryState(store);
  const basePrefs = readWorkspacePreferences(store);
  const ov = options?.preferencesOverride;

  const preferences: WorkspaceUiPreferences = {
    theme: ov?.theme === 'light' || ov?.theme === 'dark' ? ov.theme : basePrefs.theme,
    activeSymbol:
      typeof ov?.activeSymbol === 'string' && /^[A-Z0-9]{4,18}$/.test(ov.activeSymbol)
        ? ov.activeSymbol
        : basePrefs.activeSymbol,
    activeInterval:
      typeof ov?.activeInterval === 'string' && VALID_INTERVALS.has(ov.activeInterval)
        ? (ov.activeInterval as InfernoInterval)
        : basePrefs.activeInterval,
    defaultRiskPct:
      isFiniteNumber(ov?.defaultRiskPct) && ov.defaultRiskPct > 0 && ov.defaultRiskPct <= 25
        ? ov.defaultRiskPct
        : paperJournal.config.defaultRiskPct,
    overlays: {
      orderBlocks: ov?.overlays?.orderBlocks ?? basePrefs.overlays.orderBlocks,
      volumeProfile: ov?.overlays?.volumeProfile ?? basePrefs.overlays.volumeProfile,
      gannSq9: ov?.overlays?.gannSq9 ?? basePrefs.overlays.gannSq9,
      expectedMove: ov?.overlays?.expectedMove ?? basePrefs.overlays.expectedMove,
    },
  };

  if (options?.recordTimestamp) {
    markLastBackupNow(store, nowMs);
  }

  return {
    schemaVersion: WORKSPACE_BACKUP_SCHEMA_VERSION,
    exportedAt,
    app: 'LIQUIDITY_RADAR_INFERNO_V2',
    paperJournal,
    tradeMemory,
    preferences,
  };
}

function countDistinctCampaigns(openLots: PaperLot[], closedTrades: ClosedFifoTrade[]): number {
  const ids = new Set<string>();
  for (const lot of openLots) {
    if (lot.campaignId) ids.add(lot.campaignId);
  }
  for (const t of closedTrades) {
    if (t.campaignId) ids.add(t.campaignId);
  }
  return ids.size;
}

function validatePaperLot(raw: unknown, idx: number): { ok: true; lot: PaperLot } | { ok: false; error: string } {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: `Open lot #${idx + 1} is not a valid object.` };
  }
  if (typeof raw.id !== 'string' || !raw.id.trim()) {
    return { ok: false, error: `Open lot #${idx + 1} is missing a valid id.` };
  }
  if (typeof raw.symbol !== 'string' || !raw.symbol.trim()) {
    return { ok: false, error: `Open lot "${raw.id}" is missing a valid symbol.` };
  }
  if (raw.side !== 'LONG' && raw.side !== 'SHORT') {
    return { ok: false, error: `Open lot "${raw.id}" has an invalid side.` };
  }
  if (!isFiniteNumber(raw.initialQty) || raw.initialQty <= 0) {
    return { ok: false, error: `Open lot "${raw.id}" has an invalid or negative initialQty.` };
  }
  if (!isFiniteNumber(raw.remainingQty) || raw.remainingQty < 0) {
    return { ok: false, error: `Open lot "${raw.id}" has an invalid or negative remainingQty.` };
  }
  if (!isFiniteNumber(raw.entryPrice) || raw.entryPrice <= 0) {
    return { ok: false, error: `Open lot "${raw.id}" has an invalid entryPrice.` };
  }
  if (!isFiniteNumber(raw.entryTimestamp)) {
    return { ok: false, error: `Open lot "${raw.id}" has an invalid entryTimestamp.` };
  }
  if (raw.entryFeeUsd !== undefined && (!isFiniteNumber(raw.entryFeeUsd) || raw.entryFeeUsd < 0)) {
    return { ok: false, error: `Open lot "${raw.id}" has an invalid entryFeeUsd.` };
  }
  if (
    raw.entrySlippageUsd !== undefined &&
    (!isFiniteNumber(raw.entrySlippageUsd) || raw.entrySlippageUsd < 0)
  ) {
    return { ok: false, error: `Open lot "${raw.id}" has an invalid entrySlippageUsd.` };
  }
  if (raw.stopLoss !== null && raw.stopLoss !== undefined && (!isFiniteNumber(raw.stopLoss) || raw.stopLoss <= 0)) {
    return { ok: false, error: `Open lot "${raw.id}" has an invalid stopLoss.` };
  }
  if (
    raw.takeProfit !== null &&
    raw.takeProfit !== undefined &&
    (!isFiniteNumber(raw.takeProfit) || raw.takeProfit <= 0)
  ) {
    return { ok: false, error: `Open lot "${raw.id}" has an invalid takeProfit.` };
  }

  const lot = raw as unknown as PaperLot;
  const executionClass =
    lot.executionClass === 'DISCRETIONARY_OVERRIDE' ? 'DISCRETIONARY_OVERRIDE' : 'DISCIPLINED';
  return {
    ok: true,
    lot: {
      ...lot,
      executionClass,
      entryFeeUsd: isFiniteNumber(lot.entryFeeUsd) ? lot.entryFeeUsd : 0,
      entrySlippageUsd: isFiniteNumber(lot.entrySlippageUsd) ? lot.entrySlippageUsd : 0,
      stopLoss: isFiniteNumber(lot.stopLoss) ? lot.stopLoss : null,
      takeProfit: isFiniteNumber(lot.takeProfit) ? lot.takeProfit : null,
      campaignId: lot.campaignId || `CMP-IMPORT-${lot.symbol}-${lot.side}`,
      sector: lot.sector || resolveTradeSector(lot.symbol),
      playbook: lot.playbook || resolveTradePlaybook(executionClass),
      conditionSnapshot: normalizeConditionSnapshot(lot.conditionSnapshot, {
        symbol: lot.symbol,
        direction: lot.side,
        wasOverride: executionClass === 'DISCRETIONARY_OVERRIDE',
        auditSnapshot: lot.auditSnapshot,
      }),
    },
  };
}

function validateClosedTrade(
  raw: unknown,
  idx: number
): { ok: true; trade: ClosedFifoTrade } | { ok: false; error: string } {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: `Closed trade #${idx + 1} is not a valid object.` };
  }
  if (typeof raw.id !== 'string' || !raw.id.trim()) {
    return { ok: false, error: `Closed trade #${idx + 1} is missing a valid id.` };
  }
  if (typeof raw.symbol !== 'string' || !raw.symbol.trim()) {
    return { ok: false, error: `Closed trade "${raw.id}" is missing a valid symbol.` };
  }
  if (raw.side !== 'LONG' && raw.side !== 'SHORT') {
    return { ok: false, error: `Closed trade "${raw.id}" has an invalid side.` };
  }
  if (!isFiniteNumber(raw.qty) || raw.qty <= 0) {
    return { ok: false, error: `Closed trade "${raw.id}" has an invalid or negative qty.` };
  }
  if (!isFiniteNumber(raw.entryPrice) || raw.entryPrice <= 0) {
    return { ok: false, error: `Closed trade "${raw.id}" has an invalid entryPrice.` };
  }
  if (!isFiniteNumber(raw.exitPrice) || raw.exitPrice <= 0) {
    return { ok: false, error: `Closed trade "${raw.id}" has an invalid exitPrice.` };
  }
  if (!isFiniteNumber(raw.grossPnlUsd) || !isFiniteNumber(raw.netPnlUsd)) {
    return { ok: false, error: `Closed trade "${raw.id}" has non-finite PnL fields.` };
  }
  if (!isFiniteNumber(raw.feeUsd) || raw.feeUsd < 0) {
    return { ok: false, error: `Closed trade "${raw.id}" has an invalid feeUsd.` };
  }
  if (!isFiniteNumber(raw.slippageUsd) || raw.slippageUsd < 0) {
    return { ok: false, error: `Closed trade "${raw.id}" has an invalid slippageUsd.` };
  }
  if (!isFiniteNumber(raw.openedAt) || !isFiniteNumber(raw.closedAt)) {
    return { ok: false, error: `Closed trade "${raw.id}" has invalid timestamps.` };
  }

  const trade = raw as unknown as ClosedFifoTrade;
  const executionClass =
    trade.executionClass === 'DISCRETIONARY_OVERRIDE' ? 'DISCRETIONARY_OVERRIDE' : 'DISCIPLINED';
  return {
    ok: true,
    trade: {
      ...trade,
      lotId: typeof trade.lotId === 'string' && trade.lotId ? trade.lotId : `LOT-${trade.id}`,
      executionClass,
      campaignId: trade.campaignId || `CMP-IMPORT-${trade.symbol}-${trade.side}`,
      sector: trade.sector || resolveTradeSector(trade.symbol),
      playbook: trade.playbook || resolveTradePlaybook(executionClass),
      conditionSnapshot: normalizeConditionSnapshot(trade.conditionSnapshot, {
        symbol: trade.symbol,
        direction: trade.side,
        wasOverride: executionClass === 'DISCRETIONARY_OVERRIDE',
        auditSnapshot: trade.auditSnapshot,
      }),
    },
  };
}

/**
 * Strictly validates an untrusted JSON string or object against schemaVersion === 1.
 * Rejects malformed JSON, NaN/non-finite numbers, negative quantities, and unsupported versions.
 */
export function parseAndValidateBackup(rawInput: string | unknown): BackupValidationResult {
  let parsed: unknown = rawInput;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      return { ok: false, error: 'Backup payload is empty.' };
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { ok: false, error: 'Malformed JSON — unable to parse backup file.' };
    }
  }

  if (!isPlainRecord(parsed)) {
    return { ok: false, error: 'Backup root must be a JSON object.' };
  }
  if (hasUnsafePrototypeKeys(parsed)) {
    return { ok: false, error: 'Backup payload contains disallowed prototype keys.' };
  }
  if (parsed.schemaVersion !== WORKSPACE_BACKUP_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported backup schemaVersion (${String(parsed.schemaVersion ?? 'missing')}). Expected version ${WORKSPACE_BACKUP_SCHEMA_VERSION}.`,
    };
  }

  // Validate paperJournal
  const rawJournal = parsed.paperJournal;
  if (!isPlainRecord(rawJournal) || !isPlainRecord(rawJournal.config)) {
    return { ok: false, error: 'Missing or malformed "paperJournal" section.' };
  }
  const cfg = rawJournal.config;
  if (!isFiniteNumber(cfg.initialEquityUsd) || cfg.initialEquityUsd < 100) {
    return { ok: false, error: 'Invalid paperJournal.config.initialEquityUsd (must be >= 100).' };
  }
  if (!isFiniteNumber(cfg.makerFeeBps) || cfg.makerFeeBps < 0) {
    return { ok: false, error: 'Invalid paperJournal.config.makerFeeBps.' };
  }
  if (!isFiniteNumber(cfg.takerFeeBps) || cfg.takerFeeBps < 0) {
    return { ok: false, error: 'Invalid paperJournal.config.takerFeeBps.' };
  }
  if (!isFiniteNumber(cfg.defaultRiskPct) || cfg.defaultRiskPct <= 0 || cfg.defaultRiskPct > 100) {
    return { ok: false, error: 'Invalid paperJournal.config.defaultRiskPct.' };
  }
  if (!isFiniteNumber(rawJournal.realizedPnlUsd)) {
    return { ok: false, error: 'Invalid paperJournal.realizedPnlUsd.' };
  }
  if (!isFiniteNumber(rawJournal.totalFeesPaidUsd) || rawJournal.totalFeesPaidUsd < 0) {
    return { ok: false, error: 'Invalid paperJournal.totalFeesPaidUsd.' };
  }
  if (!isFiniteNumber(rawJournal.totalSlippagePaidUsd) || rawJournal.totalSlippagePaidUsd < 0) {
    return { ok: false, error: 'Invalid paperJournal.totalSlippagePaidUsd.' };
  }
  if (!Array.isArray(rawJournal.openLots) || !Array.isArray(rawJournal.closedTrades)) {
    return { ok: false, error: 'paperJournal.openLots and paperJournal.closedTrades must be arrays.' };
  }
  if (rawJournal.fills !== undefined && !Array.isArray(rawJournal.fills)) {
    return { ok: false, error: 'paperJournal.fills must be an array.' };
  }
  if (rawJournal.pendingOrders !== undefined && !Array.isArray(rawJournal.pendingOrders)) {
    return { ok: false, error: 'paperJournal.pendingOrders must be an array.' };
  }

  const openLots: PaperLot[] = [];
  for (let i = 0; i < rawJournal.openLots.length; i++) {
    const res = validatePaperLot(rawJournal.openLots[i], i);
    if (!res.ok) return res;
    openLots.push(res.lot);
  }

  const closedTrades: ClosedFifoTrade[] = [];
  for (let i = 0; i < rawJournal.closedTrades.length; i++) {
    const res = validateClosedTrade(rawJournal.closedTrades[i], i);
    if (!res.ok) return res;
    closedTrades.push(res.trade);
  }

  const pendingOrders: PendingStopLimitOrder[] = [];
  if (Array.isArray(rawJournal.pendingOrders)) {
    for (let i = 0; i < rawJournal.pendingOrders.length; i++) {
      const po = rawJournal.pendingOrders[i];
      if (
        !isPlainRecord(po) ||
        typeof po.id !== 'string' ||
        !po.id.trim() ||
        typeof po.symbol !== 'string' ||
        !isFiniteNumber(po.qty) ||
        po.qty <= 0 ||
        !isFiniteNumber(po.stopTriggerPrice) ||
        po.stopTriggerPrice <= 0 ||
        !isFiniteNumber(po.limitPrice) ||
        po.limitPrice <= 0
      ) {
        return { ok: false, error: `Pending order #${i + 1} has invalid fields or negative quantity.` };
      }
      pendingOrders.push(po as unknown as PendingStopLimitOrder);
    }
  }

  const fills: PaperFillRecord[] = [];
  if (Array.isArray(rawJournal.fills)) {
    for (let i = 0; i < rawJournal.fills.length; i++) {
      const f = rawJournal.fills[i];
      if (
        !isPlainRecord(f) ||
        typeof f.id !== 'string' ||
        !f.id.trim() ||
        !isFiniteNumber(f.qty) ||
        f.qty <= 0 ||
        !isFiniteNumber(f.fillPrice) ||
        f.fillPrice <= 0
      ) {
        return { ok: false, error: `Fill record #${i + 1} has invalid fields or negative quantity.` };
      }
      fills.push(f as unknown as PaperFillRecord);
    }
  }

  // Validate tradeMemory
  const rawMemory = parsed.tradeMemory;
  if (!isPlainRecord(rawMemory)) {
    return { ok: false, error: 'Missing or malformed "tradeMemory" section.' };
  }
  if (!Array.isArray(rawMemory.activeRules) || !Array.isArray(rawMemory.recentPostMortems)) {
    return {
      ok: false,
      error: 'tradeMemory.activeRules and tradeMemory.recentPostMortems must be arrays.',
    };
  }

  const activeRules: DeskRuleItem[] = [];
  for (let i = 0; i < rawMemory.activeRules.length; i++) {
    const r = rawMemory.activeRules[i];
    if (
      !isPlainRecord(r) ||
      typeof r.id !== 'string' ||
      !r.id.trim() ||
      typeof r.text !== 'string' ||
      !r.text.trim()
    ) {
      return { ok: false, error: `Desk rule #${i + 1} is malformed.` };
    }
    activeRules.push({
      id: r.id.trim(),
      text: r.text.trim().slice(0, 180),
      createdAt: isFiniteNumber(r.createdAt) ? r.createdAt : Date.now(),
    });
  }

  const recentPostMortems: TradePostMortemItem[] = [];
  for (let i = 0; i < rawMemory.recentPostMortems.length; i++) {
    const pm = rawMemory.recentPostMortems[i];
    if (
      !isPlainRecord(pm) ||
      typeof pm.tradeId !== 'string' ||
      !pm.tradeId.trim() ||
      typeof pm.lesson !== 'string' ||
      !pm.lesson.trim()
    ) {
      return { ok: false, error: `Post-mortem #${i + 1} is malformed.` };
    }
    if (pm.netR !== null && pm.netR !== undefined && !isFiniteNumber(pm.netR)) {
      return { ok: false, error: `Post-mortem "${pm.tradeId}" has a non-finite netR.` };
    }
    recentPostMortems.push({
      tradeId: pm.tradeId.trim(),
      symbol: typeof pm.symbol === 'string' && pm.symbol.trim() ? pm.symbol.trim() : 'ACTIVE',
      netR: isFiniteNumber(pm.netR) ? pm.netR : null,
      lesson: pm.lesson.trim().slice(0, 240),
      createdAt: isFiniteNumber(pm.createdAt) ? pm.createdAt : Date.now(),
    });
  }

  // Normalize non-sensitive UI preferences cleanly (strict whitelist)
  const rawPrefs = isPlainRecord(parsed.preferences) ? parsed.preferences : {};
  const rawOverlays = isPlainRecord(rawPrefs.overlays) ? rawPrefs.overlays : {};
  const preferences: WorkspaceUiPreferences = {
    theme: rawPrefs.theme === 'light' ? 'light' : 'dark',
    activeSymbol:
      typeof rawPrefs.activeSymbol === 'string' && /^[A-Z0-9]{4,18}$/.test(rawPrefs.activeSymbol)
        ? rawPrefs.activeSymbol
        : DEFAULT_WORKSPACE_PREFERENCES.activeSymbol,
    activeInterval:
      typeof rawPrefs.activeInterval === 'string' && VALID_INTERVALS.has(rawPrefs.activeInterval)
        ? (rawPrefs.activeInterval as InfernoInterval)
        : DEFAULT_WORKSPACE_PREFERENCES.activeInterval,
    defaultRiskPct:
      isFiniteNumber(rawPrefs.defaultRiskPct) &&
      rawPrefs.defaultRiskPct > 0 &&
      rawPrefs.defaultRiskPct <= 25
        ? rawPrefs.defaultRiskPct
        : cfg.defaultRiskPct,
    overlays: {
      orderBlocks:
        typeof rawOverlays.orderBlocks === 'boolean'
          ? rawOverlays.orderBlocks
          : DEFAULT_WORKSPACE_PREFERENCES.overlays.orderBlocks,
      volumeProfile:
        typeof rawOverlays.volumeProfile === 'boolean'
          ? rawOverlays.volumeProfile
          : DEFAULT_WORKSPACE_PREFERENCES.overlays.volumeProfile,
      gannSq9:
        typeof rawOverlays.gannSq9 === 'boolean'
          ? rawOverlays.gannSq9
          : DEFAULT_WORKSPACE_PREFERENCES.overlays.gannSq9,
      expectedMove:
        typeof rawOverlays.expectedMove === 'boolean'
          ? rawOverlays.expectedMove
          : DEFAULT_WORKSPACE_PREFERENCES.overlays.expectedMove,
      liqMap:
        typeof rawOverlays.liqMap === 'boolean'
          ? rawOverlays.liqMap
          : false,
      gexOptions:
        typeof rawOverlays.gexOptions === 'boolean'
          ? rawOverlays.gexOptions
          : false,
    },
  };

  const exportedAt =
    typeof parsed.exportedAt === 'string' && Number.isFinite(Date.parse(parsed.exportedAt))
      ? parsed.exportedAt
      : new Date().toISOString();

  const paperJournal: PaperJournalState = {
    config: {
      initialEquityUsd: cfg.initialEquityUsd,
      makerFeeBps: cfg.makerFeeBps,
      takerFeeBps: cfg.takerFeeBps,
      defaultRiskPct: cfg.defaultRiskPct,
    },
    realizedPnlUsd: rawJournal.realizedPnlUsd,
    totalFeesPaidUsd: rawJournal.totalFeesPaidUsd,
    totalSlippagePaidUsd: rawJournal.totalSlippagePaidUsd,
    openLots,
    pendingOrders,
    closedTrades,
    fills,
  };

  const tradeMemory: PersistedTradeMemoryState = {
    activeRules: activeRules.slice(0, MAX_DESK_RULES),
    recentPostMortems: recentPostMortems.slice(0, MAX_POST_MORTEMS),
  };

  const snapshot: WorkspaceBackupSnapshot = {
    schemaVersion: WORKSPACE_BACKUP_SCHEMA_VERSION,
    exportedAt,
    app: 'LIQUIDITY_RADAR_INFERNO_V2',
    paperJournal,
    tradeMemory,
    preferences,
  };

  const summary: WorkspaceBackupSummary = {
    exportedAt,
    openLotsCount: openLots.length,
    closedTradesCount: closedTrades.length,
    campaignsCount: countDistinctCampaigns(openLots, closedTrades),
    rulesCount: tradeMemory.activeRules.length,
    postMortemsCount: tradeMemory.recentPostMortems.length,
    paperBalanceUsd: Number(
      (
        paperJournal.config.initialEquityUsd +
        paperJournal.realizedPnlUsd -
        paperJournal.totalFeesPaidUsd
      ).toFixed(2)
    ),
  };

  return { ok: true, snapshot, summary };
}

/**
 * Pure, idempotent Merge strategy for cross-device Phone <-> Laptop sync:
 * - Deduplicates openLots, pendingOrders, closedTrades, and fills by ID (local preserved first).
 * - Unions Desk Rules by ID + normalized text, keeping newest up to MAX_DESK_RULES (3).
 * - Deduplicates Post-Mortems by tradeId, keeping newest up to MAX_POST_MORTEMS (5).
 * - Preserves local preferences & equity config while adding only newly introduced closed-trade PnL/fees.
 */
export function mergeWorkspaceSnapshots(
  local: WorkspaceBackupSnapshot,
  incoming: WorkspaceBackupSnapshot
): WorkspaceBackupSnapshot {
  // 1. Open lots deduplicated by ID
  const openLotMap = new Map<string, PaperLot>();
  for (const lot of local.paperJournal.openLots) {
    openLotMap.set(lot.id, lot);
  }
  const newlyAddedOpenLots: PaperLot[] = [];
  for (const lot of incoming.paperJournal.openLots) {
    if (!openLotMap.has(lot.id)) {
      openLotMap.set(lot.id, lot);
      newlyAddedOpenLots.push(lot);
    }
  }
  const mergedOpenLots = Array.from(openLotMap.values()).sort(
    (a, b) => a.entryTimestamp - b.entryTimestamp
  );

  // 2. Pending stop-limit orders deduplicated by ID
  const pendingMap = new Map<string, PendingStopLimitOrder>();
  for (const po of local.paperJournal.pendingOrders ?? []) {
    pendingMap.set(po.id, po);
  }
  for (const po of incoming.paperJournal.pendingOrders ?? []) {
    if (!pendingMap.has(po.id)) {
      pendingMap.set(po.id, po);
    }
  }
  const mergedPending = Array.from(pendingMap.values()).sort((a, b) => a.createdAt - b.createdAt);

  // 3. Closed trades deduplicated by ID
  const closedMap = new Map<string, ClosedFifoTrade>();
  for (const t of local.paperJournal.closedTrades) {
    closedMap.set(t.id, t);
  }
  const newlyAddedClosed: ClosedFifoTrade[] = [];
  for (const t of incoming.paperJournal.closedTrades) {
    if (!closedMap.has(t.id)) {
      closedMap.set(t.id, t);
      newlyAddedClosed.push(t);
    }
  }
  const mergedClosed = Array.from(closedMap.values()).sort((a, b) => b.closedAt - a.closedAt);

  // 4. Fills deduplicated by ID
  const fillMap = new Map<string, PaperFillRecord>();
  for (const f of local.paperJournal.fills) {
    fillMap.set(f.id, f);
  }
  for (const f of incoming.paperJournal.fills) {
    if (!fillMap.has(f.id)) {
      fillMap.set(f.id, f);
    }
  }
  const mergedFills = Array.from(fillMap.values())
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 400);

  // 5. Incremental PnL / fee / slippage delta strictly from newly merged records (guarantees idempotency)
  const deltaGrossPnl = newlyAddedClosed.reduce((acc, t) => acc + t.grossPnlUsd, 0);
  const deltaClosedFees = newlyAddedClosed.reduce((acc, t) => acc + t.feeUsd, 0);
  const deltaClosedSlip = newlyAddedClosed.reduce((acc, t) => acc + t.slippageUsd, 0);
  const deltaOpenFees = newlyAddedOpenLots.reduce((acc, l) => acc + (l.entryFeeUsd ?? 0), 0);
  const deltaOpenSlip = newlyAddedOpenLots.reduce((acc, l) => acc + (l.entrySlippageUsd ?? 0), 0);

  // 6. Union Desk Rules (dedup by id and case-insensitive text, newest up to MAX_DESK_RULES = 3)
  const ruleById = new Map<string, DeskRuleItem>();
  const ruleTextSeen = new Set<string>();
  const combinedRules = [
    ...local.tradeMemory.activeRules,
    ...incoming.tradeMemory.activeRules,
  ].sort((a, b) => b.createdAt - a.createdAt);

  const mergedRules: DeskRuleItem[] = [];
  for (const rule of combinedRules) {
    const normText = rule.text.trim().toLowerCase();
    if (!normText || ruleById.has(rule.id) || ruleTextSeen.has(normText)) continue;
    ruleById.set(rule.id, rule);
    ruleTextSeen.add(normText);
    mergedRules.push(rule);
    if (mergedRules.length >= MAX_DESK_RULES) break;
  }

  // 7. Union Post-Mortems (dedup by tradeId, newest up to MAX_POST_MORTEMS = 5)
  const pmMap = new Map<string, TradePostMortemItem>();
  const combinedPms = [
    ...local.tradeMemory.recentPostMortems,
    ...incoming.tradeMemory.recentPostMortems,
  ].sort((a, b) => b.createdAt - a.createdAt);
  for (const pm of combinedPms) {
    if (!pmMap.has(pm.tradeId)) {
      pmMap.set(pm.tradeId, pm);
    }
    if (pmMap.size >= MAX_POST_MORTEMS) break;
  }
  const mergedPostMortems = Array.from(pmMap.values());

  return {
    schemaVersion: WORKSPACE_BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    app: 'LIQUIDITY_RADAR_INFERNO_V2',
    paperJournal: {
      config: { ...local.paperJournal.config },
      realizedPnlUsd: Number((local.paperJournal.realizedPnlUsd + deltaGrossPnl).toFixed(4)),
      totalFeesPaidUsd: Number(
        (local.paperJournal.totalFeesPaidUsd + deltaClosedFees + deltaOpenFees).toFixed(4)
      ),
      totalSlippagePaidUsd: Number(
        (local.paperJournal.totalSlippagePaidUsd + deltaClosedSlip + deltaOpenSlip).toFixed(4)
      ),
      openLots: mergedOpenLots,
      pendingOrders: mergedPending,
      closedTrades: mergedClosed,
      fills: mergedFills,
    },
    tradeMemory: {
      activeRules: mergedRules,
      recentPostMortems: mergedPostMortems,
    },
    preferences: {
      ...local.preferences,
      overlays: { ...local.preferences.overlays },
    },
  };
}

/**
 * Applies a validated backup snapshot in either 'merge' or 'replace' mode.
 * Snapshots existing storage values before writing for automatic rollback if any write fails.
 * Dispatches `inferno:workspace-restored` so live React views rehydrate without interrupting WebSockets.
 */
export function applyWorkspaceBackup(
  snapshot: WorkspaceBackupSnapshot,
  mode: WorkspaceRestoreMode,
  options?: {
    storage?: StorageLike | null;
    dispatchEvent?: boolean;
  }
): { ok: true; applied: WorkspaceBackupSnapshot } | { ok: false; error: string } {
  const store = resolveStorage(options?.storage);
  if (!store) {
    return { ok: false, error: 'Browser localStorage is unavailable in this environment.' };
  }

  // Snapshot existing raw values for automatic rollback
  const touchedKeys = [
    PAPER_JOURNAL_STORAGE_KEY,
    TRADE_MEMORY_STORAGE_KEY,
    THEME_STORAGE_KEY,
    WORKSPACE_PREFS_STORAGE_KEY,
  ] as const;

  const rollbackMap = new Map<string, string | null>();
  for (const key of touchedKeys) {
    rollbackMap.set(key, store.getItem(key));
  }

  const currentLocal = exportWorkspaceSnapshot({ storage: store, recordTimestamp: false });
  const target: WorkspaceBackupSnapshot =
    mode === 'merge' ? mergeWorkspaceSnapshots(currentLocal, snapshot) : snapshot;

  try {
    store.setItem(PAPER_JOURNAL_STORAGE_KEY, JSON.stringify(target.paperJournal));
    store.setItem(TRADE_MEMORY_STORAGE_KEY, JSON.stringify(target.tradeMemory));
    store.setItem(WORKSPACE_PREFS_STORAGE_KEY, JSON.stringify(target.preferences));
    if (mode === 'replace') {
      store.setItem(THEME_STORAGE_KEY, target.preferences.theme);
    }
  } catch (err: unknown) {
    // Automatic rollback on any write failure (e.g. QuotaExceededError)
    for (const [key, prevVal] of rollbackMap.entries()) {
      try {
        if (prevVal === null) {
          store.removeItem(key);
        } else {
          store.setItem(key, prevVal);
        }
      } catch {
        // Best-effort rollback
      }
    }
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Restore failed and rolled back safely: ${err.message}`
          : 'Restore failed and rolled back safely.',
    };
  }

  if (options?.dispatchEvent !== false && typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(WORKSPACE_RESTORED_EVENT, {
        detail: { mode, snapshot: target },
      })
    );
  }

  return { ok: true, applied: target };
}

/**
 * Triggers a clean browser JSON download (`inferno-workspace-YYYY-MM-DD.json`).
 */
export function downloadWorkspaceBackupFile(snapshot: WorkspaceBackupSnapshot): string {
  const datePart = snapshot.exportedAt.slice(0, 10);
  const filename = `inferno-workspace-${datePart}.json`;
  const json = JSON.stringify(snapshot, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return filename;
}
