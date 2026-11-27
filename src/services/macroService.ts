import type { OfficialMacroItem, OfficialMacroSnapshot } from '../types/market';

export const TREASURY_TGA_URL =
  'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/dts/operating_cash_balance?sort=-record_date&page[size]=5';

export const DEFILLAMA_STABLECOINS_URL =
  'https://stablecoins.llama.fi/stablecoincharts/all';

export const MACRO_SWR_CACHE_KEY = 'liquidity_radar_macro_swr_v1';
export const MACRO_SWR_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

export const BASELINE_MACRO_SNAPSHOT: OfficialMacroSnapshot = {
  fedNetLiqTrillions: 6.18,
  fedNetLiqDeltaPct: 1.4,
  fedNetLiqFreshness: 'BASELINE_SIM',
  tga: {
    valueBillions: 742,
    deltaBillions: -18,
    recordDate: 'baseline',
    freshness: 'BASELINE_SIM',
  },
  stablecoins: {
    valueBillions: 214.6,
    deltaBillions: 1.9,
    recordDate: 'baseline',
    freshness: 'BASELINE_SIM',
  },
  fetchedAt: 0,
  fromCache: false,
};

interface FiscalDataRow {
  record_date?: string;
  account_type?: string;
  close_today_bal?: string | null;
  open_today_bal?: string | null;
}

interface FiscalDataResponse {
  data?: FiscalDataRow[];
}

/**
 * Pure parser for Treasury Fiscal Data DTS Operating Cash Balance endpoint.
 * Fiscal Data reports values in millions of dollars (e.g. "742000" => $742B).
 */
export function parseTgaResponse(json: unknown): OfficialMacroItem | null {
  const payload = json as FiscalDataResponse | null;
  const rows = payload?.data;
  if (!Array.isArray(rows) || rows.length === 0) return null;

  // Prefer explicit TGA Closing Balance rows; fall back to any row with numeric close_today_bal or open_today_bal
  const tgaClosingRows = rows.filter((r) => {
    const type = (r.account_type ?? '').toLowerCase();
    return type.includes('closing') && type.includes('general account');
  });

  const candidateRows = tgaClosingRows.length > 0 ? tgaClosingRows : rows;

  const parsedEntries: Array<{ date: string; millions: number; openMillions: number | null }> = [];
  for (const row of candidateRows) {
    const closeVal = parseFloat(String(row.close_today_bal ?? ''));
    const openVal = parseFloat(String(row.open_today_bal ?? ''));
    const validClose = Number.isFinite(closeVal) && closeVal > 0 ? closeVal : null;
    const validOpen = Number.isFinite(openVal) && openVal > 0 ? openVal : null;
    const primary = validClose ?? validOpen;
    if (primary !== null && row.record_date) {
      parsedEntries.push({
        date: row.record_date,
        millions: primary,
        openMillions: validOpen,
      });
    }
  }

  if (parsedEntries.length === 0) return null;

  const latest = parsedEntries[0];
  let deltaMillions = 0;

  if (parsedEntries.length >= 2 && parsedEntries[1].date !== latest.date) {
    deltaMillions = latest.millions - parsedEntries[1].millions;
  } else if (latest.openMillions !== null && latest.openMillions !== latest.millions) {
    deltaMillions = latest.millions - latest.openMillions;
  } else {
    // Check if an Opening Balance row exists for the same date in the full response
    const openingSameDay = rows.find(
      (r) =>
        r.record_date === latest.date &&
        (r.account_type ?? '').toLowerCase().includes('opening')
    );
    const openSameDayVal = parseFloat(String(openingSameDay?.open_today_bal ?? ''));
    if (Number.isFinite(openSameDayVal) && openSameDayVal > 0) {
      deltaMillions = latest.millions - openSameDayVal;
    }
  }

  return {
    valueBillions: Math.round(latest.millions / 1000),
    deltaBillions: Math.round(deltaMillions / 1000),
    recordDate: latest.date,
    freshness: 'DAILY_OFFICIAL',
  };
}

interface StablecoinChartPoint {
  date?: string | number;
  totalCirculatingUSD?: Record<string, number>;
  totalCirculating?: Record<string, number>;
}

function sumCirculatingUsd(point: StablecoinChartPoint): number | null {
  const bag = point.totalCirculatingUSD ?? point.totalCirculating;
  if (!bag || typeof bag !== 'object') return null;
  if (typeof bag.peggedUSD === 'number' && Number.isFinite(bag.peggedUSD) && bag.peggedUSD > 0) {
    // Sum all USD-denominated pegged totals if present, defaulting cleanly to peggedUSD + major pegs
    let total = 0;
    for (const val of Object.values(bag)) {
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        total += val;
      }
    }
    return total > 0 ? total : bag.peggedUSD;
  }
  return null;
}

/**
 * Pure parser for DefiLlama global stablecoin supply chart.
 * Computes latest total supply (in $B) and exact 7-day delta (in $B).
 */
export function parseStablecoinCharts(json: unknown): OfficialMacroItem | null {
  if (!Array.isArray(json) || json.length === 0) return null;

  const points = json as StablecoinChartPoint[];
  let latestIdx = points.length - 1;
  let latestUsd: number | null = null;

  while (latestIdx >= 0 && latestUsd === null) {
    latestUsd = sumCirculatingUsd(points[latestIdx]);
    if (latestUsd === null) latestIdx -= 1;
  }

  if (latestUsd === null || latestIdx < 0) return null;

  const priorIdx = Math.max(0, latestIdx - 7);
  const priorUsd = sumCirculatingUsd(points[priorIdx]) ?? latestUsd;
  const latestPoint = points[latestIdx];
  const rawDate = Number(latestPoint.date);
  const recordDate =
    Number.isFinite(rawDate) && rawDate > 0
      ? new Date(rawDate * 1000).toISOString().slice(0, 10)
      : String(latestPoint.date ?? 'latest');

  return {
    valueBillions: Number((latestUsd / 1_000_000_000).toFixed(1)),
    deltaBillions: Number(((latestUsd - priorUsd) / 1_000_000_000).toFixed(1)),
    recordDate,
    freshness: 'DAILY_OFFICIAL',
  };
}

export function readMacroCache(
  storage?: Pick<Storage, 'getItem'> | null
): OfficialMacroSnapshot | null {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return null;
    const raw = store.getItem(MACRO_SWR_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfficialMacroSnapshot;
    if (!parsed || !parsed.tga || !parsed.stablecoins) return null;
    return { ...parsed, fromCache: true };
  } catch {
    return null;
  }
}

export function writeMacroCache(
  snapshot: OfficialMacroSnapshot,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return;
    store.setItem(MACRO_SWR_CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export function isCacheFresh(snapshot: OfficialMacroSnapshot, nowMs: number = Date.now()): boolean {
  return snapshot.fetchedAt > 0 && nowMs - snapshot.fetchedAt < MACRO_SWR_TTL_MS;
}

async function fetchJsonWithTimeout(url: string, timeoutMs: number = 8000): Promise<unknown> {
  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    globalThis.clearTimeout(timeoutId);
  }
}

/**
 * Fetches official zero-key macro series (Treasury TGA + DefiLlama Stablecoins)
 * using a 4-hour localStorage SWR cache. Gracefully retains cached or baseline data
 * if CORS or temporary outages occur.
 */
export async function loadOfficialMacroSnapshot(
  options: { forceRefresh?: boolean } = {}
): Promise<OfficialMacroSnapshot> {
  const now = Date.now();
  const cached = readMacroCache();

  if (cached && !options.forceRefresh && isCacheFresh(cached, now)) {
    return cached;
  }

  const fallback = cached ?? BASELINE_MACRO_SNAPSHOT;

  let nextTga: OfficialMacroItem = fallback.tga;
  let nextStablecoins: OfficialMacroItem = fallback.stablecoins;
  let anyLiveUpdated = false;

  const [tgaResult, stableResult] = await Promise.allSettled([
    fetchJsonWithTimeout(TREASURY_TGA_URL),
    fetchJsonWithTimeout(DEFILLAMA_STABLECOINS_URL),
  ]);

  if (tgaResult.status === 'fulfilled') {
    const parsedTga = parseTgaResponse(tgaResult.value);
    if (parsedTga) {
      nextTga = parsedTga;
      anyLiveUpdated = true;
    }
  }

  if (stableResult.status === 'fulfilled') {
    const parsedStables = parseStablecoinCharts(stableResult.value);
    if (parsedStables) {
      nextStablecoins = parsedStables;
      anyLiveUpdated = true;
    }
  }

  // Derive Fed Net Liquidity approximation from TGA shift vs baseline $742B
  // (Fed Balance Sheet $7.07T - TGA - RRP $0.148T)
  const fedBalanceTrillions = 7.07;
  const rrpTrillions = 0.148;
  const derivedNetLiq =
    nextTga.freshness === 'DAILY_OFFICIAL'
      ? Number((fedBalanceTrillions - nextTga.valueBillions / 1000 - rrpTrillions).toFixed(2))
      : fallback.fedNetLiqTrillions;

  const snapshot: OfficialMacroSnapshot = {
    fedNetLiqTrillions: derivedNetLiq,
    fedNetLiqDeltaPct: fallback.fedNetLiqDeltaPct,
    fedNetLiqFreshness:
      nextTga.freshness === 'DAILY_OFFICIAL' ? 'WEEKLY_OFFICIAL' : fallback.fedNetLiqFreshness,
    tga: nextTga,
    stablecoins: nextStablecoins,
    fetchedAt: anyLiveUpdated ? now : fallback.fetchedAt,
    fromCache: !anyLiveUpdated && cached !== null,
  };

  if (anyLiveUpdated) {
    writeMacroCache(snapshot);
  }

  return snapshot;
}
