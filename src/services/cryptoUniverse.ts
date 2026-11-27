/**
 * Expanded Institutional Crypto Roster & Searchable Binance Spot USDT Universe.
 * Fetches keyless 24h Binance tickers every 5 minutes (memory + localStorage cache),
 * strictly filtered to USDT pairs with > $5,000,000 24h quote volume.
 */

export const CURATED_CRYPTO_ROSTER = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'LINKUSDT',
  'AVAXUSDT',
  'SUIUSDT',
  'DOGEUSDT',
  'PAXGUSDT',
] as const;

export type CuratedCryptoSymbol = (typeof CURATED_CRYPTO_ROSTER)[number];

export const QUICK_PICK_SYMBOLS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'PAXGUSDT',
] as const;

export const MIN_QUOTE_VOLUME_USD = 5_000_000;
export const UNIVERSE_CACHE_TTL_MS = 5 * 60 * 1000;
const UNIVERSE_STORAGE_KEY = 'liquidity_radar_binance_usdt_universe_v1';
const BINANCE_24HR_ALL_URL = 'https://data-api.binance.vision/api/v3/ticker/24hr';

const CURATED_SET = new Set<string>(CURATED_CRYPTO_ROSTER);

export interface CryptoTickerItem {
  symbol: string;
  baseAsset: string;
  price: number;
  changePct24h: number;
  quoteVolume24h: number;
  isCurated: boolean;
}

export interface RawBinance24hrTicker {
  symbol?: string;
  lastPrice?: string;
  priceChangePercent?: string;
  quoteVolume?: string;
}

const FALLBACK_CURATED_ITEMS: CryptoTickerItem[] = [
  { symbol: 'BTCUSDT', baseAsset: 'BTC', price: 0, changePct24h: 0, quoteVolume24h: 2_500_000_000, isCurated: true },
  { symbol: 'ETHUSDT', baseAsset: 'ETH', price: 0, changePct24h: 0, quoteVolume24h: 1_400_000_000, isCurated: true },
  { symbol: 'SOLUSDT', baseAsset: 'SOL', price: 0, changePct24h: 0, quoteVolume24h: 650_000_000, isCurated: true },
  { symbol: 'BNBUSDT', baseAsset: 'BNB', price: 0, changePct24h: 0, quoteVolume24h: 320_000_000, isCurated: true },
  { symbol: 'XRPUSDT', baseAsset: 'XRP', price: 0, changePct24h: 0, quoteVolume24h: 410_000_000, isCurated: true },
  { symbol: 'LINKUSDT', baseAsset: 'LINK', price: 0, changePct24h: 0, quoteVolume24h: 145_000_000, isCurated: true },
  { symbol: 'AVAXUSDT', baseAsset: 'AVAX', price: 0, changePct24h: 0, quoteVolume24h: 130_000_000, isCurated: true },
  { symbol: 'SUIUSDT', baseAsset: 'SUI', price: 0, changePct24h: 0, quoteVolume24h: 210_000_000, isCurated: true },
  { symbol: 'DOGEUSDT', baseAsset: 'DOGE', price: 0, changePct24h: 0, quoteVolume24h: 520_000_000, isCurated: true },
  { symbol: 'PAXGUSDT', baseAsset: 'PAXG', price: 0, changePct24h: 0, quoteVolume24h: 45_000_000, isCurated: true },
];

/**
 * Pure transformer: filters raw Binance 24hr tickers strictly to USDT spot pairs
 * with 24h quoteVolume > $5,000,000 (excluding leveraged tokens/stable-to-stable noise),
 * sorted descending by 24h USD quote volume.
 */
export function parseBinanceUsdtUniverse(
  rows: RawBinance24hrTicker[],
  minQuoteVolumeUsd: number = MIN_QUOTE_VOLUME_USD
): CryptoTickerItem[] {
  const parsed: CryptoTickerItem[] = [];
  for (const row of rows) {
    const sym = typeof row.symbol === 'string' ? row.symbol.toUpperCase().trim() : '';
    if (!sym || !sym.endsWith('USDT') || sym.length <= 4) continue;
    const price = parseFloat(row.lastPrice ?? '');
    const changePct24h = parseFloat(row.priceChangePercent ?? '0');
    const quoteVolume24h = parseFloat(row.quoteVolume ?? '0');
    if (!Number.isFinite(price) || price <= 0) continue;
    if (!Number.isFinite(quoteVolume24h) || quoteVolume24h <= minQuoteVolumeUsd) continue;

    parsed.push({
      symbol: sym,
      baseAsset: sym.slice(0, -4),
      price,
      changePct24h: Number.isFinite(changePct24h) ? Number(changePct24h.toFixed(2)) : 0,
      quoteVolume24h,
      isCurated: CURATED_SET.has(sym),
    });
  }

  parsed.sort((a, b) => b.quoteVolume24h - a.quoteVolume24h);
  return parsed;
}

/**
 * Formats any crypto asset price cleanly from $100,000 BTC down to $0.0001 micro-caps.
 */
export function formatCryptoPrice(price: number | null | undefined): string {
  if (price === null || price === undefined || !Number.isFinite(price) || price <= 0) {
    return '--';
  }
  if (price >= 1000) {
    return `$${price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (price >= 10) {
    return `$${price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 })}`;
  }
  if (price >= 1) {
    return `$${price.toFixed(4)}`;
  }
  if (price >= 0.01) {
    return `$${price.toFixed(4)}`;
  }
  return `$${price.toFixed(6)}`;
}

export function formatCompactQuoteVolume(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return '--';
  if (usd >= 1_000_000_000) return `$${(usd / 1_000_000_000).toFixed(2)}B`;
  if (usd >= 1_000_000) return `$${(usd / 1_000_000).toFixed(1)}M`;
  if (usd >= 1_000) return `$${(usd / 1_000).toFixed(0)}K`;
  return `$${usd.toFixed(0)}`;
}

/**
 * Pure search filter for the searchable Binance USDT dropdown.
 */
export function filterCryptoUniverse(
  items: CryptoTickerItem[],
  rawQuery: string,
  limit: number = 80
): CryptoTickerItem[] {
  const q = rawQuery.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!q) {
    // Show curated roster first, then top volume pairs
    const curated = items.filter((i) => i.isCurated);
    const others = items.filter((i) => !i.isCurated);
    return [...curated, ...others].slice(0, limit);
  }

  const exactPrefix: CryptoTickerItem[] = [];
  const partial: CryptoTickerItem[] = [];
  for (const item of items) {
    if (item.baseAsset === q || item.symbol === q || item.symbol.startsWith(q)) {
      exactPrefix.push(item);
    } else if (item.symbol.includes(q)) {
      partial.push(item);
    }
  }
  return [...exactPrefix, ...partial].slice(0, limit);
}

let memoryCache: { fetchedAt: number; items: CryptoTickerItem[] } | null = null;
let inflightPromise: Promise<CryptoTickerItem[]> | null = null;

function readStorageCache(nowMs: number): CryptoTickerItem[] | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(UNIVERSE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { fetchedAt?: number; items?: CryptoTickerItem[] };
    if (
      typeof parsed.fetchedAt === 'number' &&
      nowMs - parsed.fetchedAt < UNIVERSE_CACHE_TTL_MS &&
      Array.isArray(parsed.items) &&
      parsed.items.length > 0
    ) {
      return parsed.items;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function writeStorageCache(fetchedAt: number, items: CryptoTickerItem[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(UNIVERSE_STORAGE_KEY, JSON.stringify({ fetchedAt, items }));
  } catch {
    // Ignore quota / privacy mode errors
  }
}

export function getInitialCryptoUniverse(): CryptoTickerItem[] {
  const now = Date.now();
  if (memoryCache && now - memoryCache.fetchedAt < UNIVERSE_CACHE_TTL_MS) {
    return memoryCache.items;
  }
  const stored = readStorageCache(now);
  if (stored) {
    memoryCache = { fetchedAt: now, items: stored };
    return stored;
  }
  return FALLBACK_CURATED_ITEMS;
}

/**
 * Fetches the full active Binance Spot USDT universe (cached 5m in memory & localStorage).
 */
export async function fetchBinanceUsdtUniverse(
  forceRefresh = false,
  signal?: AbortSignal
): Promise<CryptoTickerItem[]> {
  const now = Date.now();
  if (!forceRefresh && memoryCache && now - memoryCache.fetchedAt < UNIVERSE_CACHE_TTL_MS) {
    return memoryCache.items;
  }
  if (!forceRefresh) {
    const stored = readStorageCache(now);
    if (stored) {
      memoryCache = { fetchedAt: now, items: stored };
      return stored;
    }
  }
  if (inflightPromise && !forceRefresh) {
    return inflightPromise;
  }

  const req = (async () => {
    try {
      const res = await fetch(BINANCE_24HR_ALL_URL, {
        signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        throw new Error(`Binance 24h ticker HTTP ${res.status}`);
      }
      const rows = (await res.json()) as RawBinance24hrTicker[];
      const items = parseBinanceUsdtUniverse(rows, MIN_QUOTE_VOLUME_USD);
      if (items.length > 0) {
        const ts = Date.now();
        memoryCache = { fetchedAt: ts, items };
        writeStorageCache(ts, items);
        return items;
      }
    } catch {
      // Fallback to existing cache or curated baseline
    } finally {
      inflightPromise = null;
    }
    return memoryCache?.items ?? FALLBACK_CURATED_ITEMS;
  })();

  inflightPromise = req;
  return req;
}
