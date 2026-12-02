/**
 * Budget-Capped Live Crypto RSS Catalyst Feed utilities.
 * - Zero external XML parser dependencies.
 * - Strict hardcoded RSS feed allowlist (CoinDesk, Cointelegraph, Decrypt).
 * - Sanitizes CDATA, HTML tags, entities, and validates https:/http: URLs strictly.
 * - Deduplicates, filters to 36h freshness, and scores relevance for symbol + macro catalysts.
 */

export type CatalystRelevance = 'SYMBOL' | 'MACRO' | 'MARKET';

export interface RawRssCatalystItem {
  title: string;
  source: string;
  publishedAtMs: number;
  url: string;
}

export interface CryptoCatalystItem {
  title: string;
  source: string;
  publishedAt: string;
  ageLabel: string;
  url: string;
  relevance: CatalystRelevance;
}

export interface CryptoCatalystResponse {
  items: CryptoCatalystItem[];
  updatedAt: string;
  cached: boolean;
}

export interface RssFeedDefinition {
  source: string;
  url: string;
}

export const CRYPTO_RSS_FEEDS: readonly RssFeedDefinition[] = [
  { source: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
  { source: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
  { source: 'Decrypt', url: 'https://decrypt.co/feed' },
] as const;

export const MAX_CATALYST_AGE_MS = 36 * 60 * 60 * 1000; // 36 hours
export const NEWS_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

const SYMBOL_ALIASES: Record<string, readonly string[]> = {
  BTC: ['btc', 'bitcoin', 'satoshi'],
  ETH: ['eth', 'ethereum', 'ether', 'vitalik'],
  SOL: ['sol', 'solana'],
  BNB: ['bnb', 'binance coin', 'bnb chain'],
  XRP: ['xrp', 'ripple'],
  AVAX: ['avax', 'avalanche'],
  LINK: ['link', 'chainlink'],
  SUI: ['sui'],
  DOGE: ['doge', 'dogecoin'],
  PAXG: ['paxg', 'pax gold', 'gold', 'bullion', 'xau'],
  ADA: ['ada', 'cardano'],
  TRX: ['trx', 'tron'],
  TON: ['ton', 'toncoin'],
  DOT: ['dot', 'polkadot'],
  NEAR: ['near', 'near protocol'],
  APT: ['apt', 'aptos'],
  ATOM: ['atom', 'cosmos'],
  UNI: ['uni', 'uniswap'],
  AAVE: ['aave'],
  LDO: ['ldo', 'lido'],
  PENDLE: ['pendle'],
  ENA: ['ena', 'ethena'],
  CRV: ['crv', 'curve'],
  JUP: ['jup', 'jupiter'],
  TAO: ['tao', 'bittensor'],
  RENDER: ['render', 'rndr'],
  FET: ['fet', 'fetch.ai', 'asi alliance'],
  WLD: ['wld', 'worldcoin'],
  ARB: ['arb', 'arbitrum'],
  OP: ['op', 'optimism'],
  POL: ['pol', 'polygon', 'matic'],
  ONDO: ['ondo'],
  LTC: ['ltc', 'litecoin'],
  BCH: ['bch', 'bitcoin cash'],
  XLM: ['xlm', 'stellar'],
  PEPE: ['pepe'],
  SHIB: ['shib', 'shiba'],
  WIF: ['wif', 'dogwifhat'],
  BONK: ['bonk'],
};

const MACRO_CATALYST_TERMS: readonly string[] = [
  'fed',
  'fomc',
  'cpi',
  'pce',
  'etf',
  'sec',
  'cftc',
  'liquidation',
  'liquidations',
  'hack',
  'exploit',
  'unlock',
  'powell',
  'treasury',
  'tariff',
  'inflation',
  'rate cut',
  'rate hike',
  'stablecoin',
  'blackrock',
];

export function sanitizeNewsSymbol(raw: unknown): string {
  if (typeof raw !== 'string') return 'BTCUSDT';
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
  if (cleaned.length < 2) return 'BTCUSDT';
  return cleaned.endsWith('USDT') ? cleaned : `${cleaned}USDT`;
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' ';
    })
    .replace(/&#([0-9]+);/g, (_m, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' ';
    })
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&rsquo;/gi, "'")
    .replace(/&lsquo;/gi, "'")
    .replace(/&rdquo;/gi, '"')
    .replace(/&ldquo;/gi, '"')
    .replace(/&hellip;/gi, '...');
}

function stripCdataAndHtml(raw: string): string {
  const withoutCdata = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1');
  const withoutTags = withoutCdata.replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withoutTags).replace(/\s+/g, ' ').trim();
}

export function validateSafeHttpUrl(raw: string): string | null {
  const cleaned = stripCdataAndHtml(raw).trim();
  if (!cleaned) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function extractXmlTag(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = re.exec(block);
  return match ? match[1] : '';
}

function extractAtomLinkHref(block: string): string {
  const match = /<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?>/i.exec(block);
  return match ? match[1] : '';
}

/**
 * Zero-dependency XML RSS / Atom `<item>` parser with CDATA/HTML stripping and strict HTTP(S) URL validation.
 */
export function parseRssXml(xml: string, fallbackSource: string): RawRssCatalystItem[] {
  if (!xml || typeof xml !== 'string') return [];
  const items: RawRssCatalystItem[] = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? xml.match(/<entry\b[\s\S]*?<\/entry>/gi) ?? [];

  for (const block of itemMatches) {
    const rawTitle = extractXmlTag(block, 'title');
    const title = stripCdataAndHtml(rawTitle).slice(0, 220);
    if (!title || title.length < 6) continue;

    const rawLink = extractXmlTag(block, 'link') || extractAtomLinkHref(block);
    const url = validateSafeHttpUrl(rawLink);
    if (!url) continue;

    const rawDate =
      extractXmlTag(block, 'pubDate') ||
      extractXmlTag(block, 'dc:date') ||
      extractXmlTag(block, 'published') ||
      extractXmlTag(block, 'updated');
    const parsedMs = rawDate ? Date.parse(stripCdataAndHtml(rawDate)) : NaN;
    const publishedAtMs = Number.isFinite(parsedMs) ? parsedMs : 0;

    const rawSource = extractXmlTag(block, 'source');
    const source = stripCdataAndHtml(rawSource) || fallbackSource;

    items.push({
      title,
      source,
      publishedAtMs,
      url,
    });
  }

  return items;
}

export function formatCatalystAgeLabel(publishedAtMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - publishedAtMs) / 1000));
  if (diffSec < 60) return 'now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d`;
}

function matchesWholeTerm(lowerText: string, term: string): boolean {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
  return re.test(lowerText);
}

/**
 * Deduplicates by normalized title, drops items older than 36h, scores relevance for `symbol` + macro catalysts,
 * and returns the top `limit` (default 8) catalyst items.
 */
export function scoreAndFilterCatalysts(
  rawItems: readonly RawRssCatalystItem[],
  symbol: string,
  nowMs = Date.now(),
  limit = 8
): CryptoCatalystItem[] {
  const cleanSym = sanitizeNewsSymbol(symbol);
  const baseTicker = cleanSym.replace(/USDT$/, '');
  const baseTerms = SYMBOL_ALIASES[baseTicker] ?? [baseTicker.toLowerCase()];

  const seenTitles = new Set<string>();
  const scored: Array<{ item: CryptoCatalystItem; score: number; publishedAtMs: number }> = [];

  for (const raw of rawItems) {
    if (!raw.publishedAtMs || !Number.isFinite(raw.publishedAtMs)) continue;
    const ageMs = nowMs - raw.publishedAtMs;
    // Drop items older than 36 hours or bogus far-future timestamps (> 2h ahead)
    if (ageMs > MAX_CATALYST_AGE_MS || ageMs < -2 * 60 * 60 * 1000) continue;

    const normKey = raw.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 72);
    if (!normKey || seenTitles.has(normKey)) continue;
    seenTitles.add(normKey);

    const lowerTitle = raw.title.toLowerCase();
    const isSymbolHit = baseTerms.some((term) => matchesWholeTerm(lowerTitle, term));
    const isMacroHit = MACRO_CATALYST_TERMS.some((term) => matchesWholeTerm(lowerTitle, term));

    let relevance: CatalystRelevance = 'MARKET';
    let baseScore = 10;
    if (isSymbolHit) {
      relevance = 'SYMBOL';
      baseScore = 100 + (isMacroHit ? 20 : 0);
    } else if (isMacroHit) {
      relevance = 'MACRO';
      baseScore = 55;
    }

    // Recency bonus: up to +36 points for fresh headlines
    const ageHours = Math.max(0, ageMs / (60 * 60 * 1000));
    const recencyScore = Math.max(0, 36 - ageHours);

    scored.push({
      item: {
        title: raw.title,
        source: raw.source,
        publishedAt: new Date(raw.publishedAtMs).toISOString(),
        ageLabel: formatCatalystAgeLabel(raw.publishedAtMs, nowMs),
        url: raw.url,
        relevance,
      },
      score: baseScore + recencyScore,
      publishedAtMs: raw.publishedAtMs,
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.publishedAtMs - a.publishedAtMs;
  });

  return scored.slice(0, limit).map((s) => s.item);
}

/**
 * Formats ONLY the top 3 relevant headlines strictly truncated to <= 120 chars each and <= 400 chars total
 * for injection into compact `/api/tutor` context.
 */
export function formatCatalystsForTutor(
  items: readonly Pick<CryptoCatalystItem, 'title' | 'source' | 'ageLabel' | 'relevance'>[]
): string {
  if (!items || items.length === 0) return '';
  const selected = items.slice(0, 3);
  const parts: string[] = [];
  let totalLen = 0;

  for (const item of selected) {
    const prefix = `[${item.relevance}/${item.ageLabel}] `;
    const maxTitleLen = Math.max(24, 120 - prefix.length - item.source.length - 4);
    const cleanTitle = item.title.replace(/\s+/g, ' ').trim();
    const truncTitle =
      cleanTitle.length > maxTitleLen
        ? `${cleanTitle.slice(0, maxTitleLen - 1).trimEnd()}…`
        : cleanTitle;
    const entry = `${prefix}${truncTitle} (${item.source})`.slice(0, 120);
    const sepLen = parts.length > 0 ? 3 : 0;
    if (totalLen + sepLen + entry.length > 400) break;
    parts.push(entry);
    totalLen += sepLen + entry.length;
  }

  return parts.join(' | ');
}

const clientNewsCache = new Map<string, { fetchedAt: number; data: CryptoCatalystResponse }>();

/**
 * Client-side helper hitting GET /api/news?symbol=... with a 10-minute in-memory cache.
 */
export async function fetchCryptoCatalystsClient(
  symbol: string,
  signal?: AbortSignal
): Promise<CryptoCatalystResponse> {
  const cleanSymbol = sanitizeNewsSymbol(symbol);
  const now = Date.now();
  const cached = clientNewsCache.get(cleanSymbol);
  if (cached && now - cached.fetchedAt < NEWS_CACHE_TTL_MS) {
    return { ...cached.data, cached: true };
  }

  const res = await fetch(`/api/news?symbol=${encodeURIComponent(cleanSymbol)}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) {
    throw new Error(`Catalyst feed HTTP ${res.status}`);
  }
  const data = (await res.json()) as CryptoCatalystResponse;
  const normalized: CryptoCatalystResponse = {
    items: Array.isArray(data.items) ? data.items : [],
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : new Date(now).toISOString(),
    cached: Boolean(data.cached),
  };
  clientNewsCache.set(cleanSymbol, { fetchedAt: now, data: normalized });
  return normalized;
}
