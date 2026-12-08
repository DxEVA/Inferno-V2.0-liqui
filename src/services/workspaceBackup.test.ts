import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyWorkspaceBackup,
  containsSensitiveSecretKeys,
  exportWorkspaceSnapshot,
  formatRelativeBackupTime,
  getLastBackupTimestamp,
  mergeWorkspaceSnapshots,
  parseAndValidateBackup,
  WORKSPACE_BACKUP_SCHEMA_VERSION,
  type StorageLike,
} from './workspaceBackup';
import {
  createInitialPaperJournalState,
  PAPER_JOURNAL_STORAGE_KEY,
  type ClosedFifoTrade,
  type PaperLot,
} from './paperJournal';
import { TRADE_MEMORY_STORAGE_KEY } from './tradeMemory';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  data: Map<string, string>;
  failOnKey?: string;
} {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string) {
      if (this.failOnKey && key === this.failOnKey) {
        throw new Error('QuotaExceededError');
      }
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
  };
}

const DUMMY_AUDIT = {
  capturedAt: 1_700_000_000_000,
  symbol: 'BTCUSDT',
  interval: '15m' as const,
  direction: 'LONG' as const,
  macroRegimeLabel: 'Stage 2',
  assetZScore: 0.9,
  hurstAsset: 0.62,
  hurstRegime: 'PERSISTENT_TREND',
  nearestObDistPct: 0.25,
  vpPoc: 64000,
  vpVah: 66000,
  vpVal: 62000,
  gannConfluence: null,
  fundingRate: 0.0001,
  cvd1sUsd: 1200,
  rrRatio: 3.2,
  verdict: 'EXECUTE' as const,
  vetoedByGate: null,
  gates: [],
};

function makeLot(id: string, symbol = 'BTCUSDT'): PaperLot {
  return {
    id,
    campaignId: `CMP-${id}`,
    symbol,
    side: 'LONG',
    initialQty: 0.5,
    remainingQty: 0.5,
    entryPrice: 64000,
    entryTimestamp: 1_700_000_000_000,
    stopLoss: 62500,
    takeProfit: 68500,
    orderType: 'LIMIT_MAKER',
    entryFeeUsd: 6.4,
    entrySlippageUsd: 0,
    executionClass: 'DISCIPLINED',
    auditSnapshot: DUMMY_AUDIT,
  };
}

function makeClosed(id: string, netPnlUsd: number, closedAt: number): ClosedFifoTrade {
  return {
    id,
    lotId: `LOT-${id}`,
    campaignId: `CMP-${id}`,
    symbol: 'BTCUSDT',
    side: 'LONG',
    qty: 0.25,
    entryPrice: 64000,
    exitPrice: netPnlUsd >= 0 ? 66000 : 63000,
    grossPnlUsd: netPnlUsd + 8,
    feeUsd: 6,
    slippageUsd: 2,
    netPnlUsd,
    grossR: netPnlUsd >= 0 ? 2.1 : -0.95,
    netR: netPnlUsd >= 0 ? 2.0 : -1.0,
    openedAt: closedAt - 3600_000,
    closedAt,
    entryOrderType: 'LIMIT_MAKER',
    exitOrderType: 'MARKET_TAKER',
    executionClass: 'DISCIPLINED',
    auditSnapshot: DUMMY_AUDIT,
  };
}

test('exportWorkspaceSnapshot excludes API keys and records timestamp only when requested', () => {
  const store = createMemoryStorage({
    eulerpool_api_token: 'secret-ep-token',
    finnhub_api_key: 'secret-fh-key',
    GEMINI_API_KEY: 'secret-gemini-key',
    inferno_user_gemini_key: 'AIzaSyWorkspaceBackupExclusionTest12345',
  });

  const drySnap = exportWorkspaceSnapshot({ storage: store, recordTimestamp: false });
  assert.equal(drySnap.schemaVersion, WORKSPACE_BACKUP_SCHEMA_VERSION);
  assert.equal(getLastBackupTimestamp(store), null);

  const rawJson = JSON.stringify(drySnap);
  assert.equal(containsSensitiveSecretKeys(rawJson), false);
  assert.equal(rawJson.includes('secret-ep-token'), false);
  assert.equal(rawJson.includes('secret-fh-key'), false);
  assert.equal(rawJson.includes('secret-gemini-key'), false);
  assert.equal(rawJson.includes('AIzaSyWorkspaceBackupExclusionTest12345'), false);
  assert.equal(rawJson.includes('inferno_user_gemini_key'), false);

  const recordedSnap = exportWorkspaceSnapshot({
    storage: store,
    recordTimestamp: true,
    nowMs: 1_750_000_000_000,
  });
  assert.equal(recordedSnap.exportedAt, new Date(1_750_000_000_000).toISOString());
  assert.equal(getLastBackupTimestamp(store), new Date(1_750_000_000_000).toISOString());
});

test('parseAndValidateBackup rejects malformed JSON, wrong schemaVersion, NaN, and negative quantities', () => {
  assert.equal(parseAndValidateBackup('{not json').ok, false);
  assert.equal(parseAndValidateBackup(JSON.stringify({ schemaVersion: 2 })).ok, false);

  const base = exportWorkspaceSnapshot({ storage: createMemoryStorage() });
  const badLot = {
    ...base,
    paperJournal: {
      ...base.paperJournal,
      openLots: [{ ...makeLot('L1'), remainingQty: -1 }],
    },
  };
  assert.equal(parseAndValidateBackup(JSON.stringify(badLot)).ok, false);

  const badClosed = {
    ...base,
    paperJournal: {
      ...base.paperJournal,
      closedTrades: [{ ...makeClosed('T1', 250, 1_700_001_000_000), qty: -0.5 }],
    },
  };
  assert.equal(parseAndValidateBackup(JSON.stringify(badClosed)).ok, false);

  const nanEquity = {
    ...base,
    paperJournal: {
      ...base.paperJournal,
      config: { ...base.paperJournal.config, initialEquityUsd: Number.NaN },
    },
  };
  assert.equal(parseAndValidateBackup(nanEquity).ok, false);
});

test('mergeWorkspaceSnapshots deduplicates IDs idempotently and enforces 3-rule cap', () => {
  const localStore = createMemoryStorage();
  const localJournal = createInitialPaperJournalState(100_000);
  localJournal.openLots = [makeLot('LOT-1')];
  localJournal.closedTrades = [makeClosed('TRD-1', 420, 1_700_001_000_000)];
  localJournal.realizedPnlUsd = 428;
  localStore.setItem(PAPER_JOURNAL_STORAGE_KEY, JSON.stringify(localJournal));
  localStore.setItem(
    TRADE_MEMORY_STORAGE_KEY,
    JSON.stringify({
      activeRules: [
        { id: 'R1', text: 'Never override Gate 2 VETO.', createdAt: 1000 },
        { id: 'R2', text: 'Scale only above H=0.55.', createdAt: 2000 },
      ],
      recentPostMortems: [
        { tradeId: 'TRD-1', symbol: 'BTCUSDT', netR: 2.0, lesson: 'Clean trend hold.', createdAt: 1_700_001_000_000 },
      ],
    })
  );

  const localSnap = exportWorkspaceSnapshot({ storage: localStore });

  const incomingSnap = structuredClone(localSnap);
  incomingSnap.paperJournal.openLots.push(makeLot('LOT-2', 'ETHUSDT'));
  incomingSnap.paperJournal.closedTrades.push(makeClosed('TRD-2', -180, 1_700_002_000_000));
  incomingSnap.tradeMemory.activeRules.push(
    { id: 'R3', text: 'Avoid thin spreads below 0.1 bps.', createdAt: 3000 },
    { id: 'R4', text: 'Respect UTC daily EM ceiling.', createdAt: 4000 }
  );
  incomingSnap.tradeMemory.recentPostMortems.push({
    tradeId: 'TRD-2',
    symbol: 'BTCUSDT',
    netR: -1.0,
    lesson: 'Stopped cleanly.',
    createdAt: 1_700_002_000_000,
  });

  const mergedOnce = mergeWorkspaceSnapshots(localSnap, incomingSnap);
  assert.equal(mergedOnce.paperJournal.openLots.length, 2);
  assert.equal(mergedOnce.paperJournal.closedTrades.length, 2);
  assert.equal(mergedOnce.tradeMemory.activeRules.length, 3); // strictly capped at 3
  assert.equal(mergedOnce.tradeMemory.recentPostMortems.length, 2);

  // Repeated merge MUST be 100% idempotent (zero duplicate IDs, zero PnL drift)
  const mergedTwice = mergeWorkspaceSnapshots(mergedOnce, incomingSnap);
  assert.equal(mergedTwice.paperJournal.openLots.length, 2);
  assert.equal(mergedTwice.paperJournal.closedTrades.length, 2);
  assert.equal(mergedTwice.paperJournal.realizedPnlUsd, mergedOnce.paperJournal.realizedPnlUsd);
  assert.equal(mergedTwice.tradeMemory.activeRules.length, 3);
  assert.equal(mergedTwice.tradeMemory.recentPostMortems.length, 2);
});

test('applyWorkspaceBackup rolls back cleanly if localStorage write throws', () => {
  const store = createMemoryStorage();
  const initialJournal = createInitialPaperJournalState(100_000);
  initialJournal.openLots = [makeLot('LOCAL-ORIG')];
  store.setItem(PAPER_JOURNAL_STORAGE_KEY, JSON.stringify(initialJournal));
  store.setItem(
    TRADE_MEMORY_STORAGE_KEY,
    JSON.stringify({
      activeRules: [{ id: 'R-LOCAL', text: 'Keep local rule.', createdAt: 500 }],
      recentPostMortems: [],
    })
  );

  const replacement = exportWorkspaceSnapshot({ storage: createMemoryStorage() });
  replacement.paperJournal.config.initialEquityUsd = 250_000;
  replacement.tradeMemory.activeRules = [{ id: 'R-NEW', text: 'Replaced rule.', createdAt: 999 }];

  // Force failure on second key write
  store.failOnKey = TRADE_MEMORY_STORAGE_KEY;
  const res = applyWorkspaceBackup(replacement, 'replace', { storage: store, dispatchEvent: false });
  assert.equal(res.ok, false);

  // Verify original paper journal was rolled back intact
  store.failOnKey = undefined;
  const after = exportWorkspaceSnapshot({ storage: store });
  assert.equal(after.paperJournal.openLots.length, 1);
  assert.equal(after.paperJournal.openLots[0].id, 'LOCAL-ORIG');
  assert.equal(after.paperJournal.config.initialEquityUsd, 100_000);
});

test('formatRelativeBackupTime formats Never, Just now, minutes, hours, and days cleanly', () => {
  const now = 1_750_000_000_000;
  assert.equal(formatRelativeBackupTime(null, now), 'Never');
  assert.equal(formatRelativeBackupTime(new Date(now - 15_000).toISOString(), now), 'Just now');
  assert.equal(formatRelativeBackupTime(new Date(now - 7 * 60_000).toISOString(), now), '7m ago');
  assert.equal(formatRelativeBackupTime(new Date(now - 3 * 3_600_000).toISOString(), now), '3h ago');
  assert.equal(formatRelativeBackupTime(new Date(now - 2 * 86_400_000).toISOString(), now), '2d ago');
});
