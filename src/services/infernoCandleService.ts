import type {
  Candle,
  HtfInterval,
  InfernoInterval,
  InfernoSymbol,
  OrderBookLevel,
  OrderBookSnapshot,
} from '../quant/types';

export const INFERNO_SYMBOLS: readonly InfernoSymbol[] = [
  'BTCUSDT',
  'ETHUSDT',
  'PAXGUSDT',
];

export const INFERNO_INTERVALS: readonly InfernoInterval[] = [
  '1m',
  '5m',
  '15m',
  '1h',
  '4h',
];

export function getHtfIntervalForLtf(ltf: InfernoInterval): HtfInterval {
  switch (ltf) {
    case '1m':
      return '15m';
    case '5m':
      return '1h';
    case '15m':
      return '1h';
    case '1h':
      return '4h';
    case '4h':
      return '1d';
  }
}

const BINANCE_REST_BASE = 'https://data-api.binance.vision/api/v3/klines';
const BINANCE_WS_BASE = 'wss://data-stream.binance.vision/stream';
const BINANCE_FAPI_PREMIUM = 'https://fapi.binance.com/fapi/v1/premiumIndex';
const BINANCE_FAPI_FUNDING_HIST = 'https://fapi.binance.com/fapi/v1/fundingRate';
const BINANCE_FAPI_OI_HIST = 'https://fapi.binance.com/futures/data/openInterestHist';
const TARGET_CANDLE_COUNT = 1000;

type RawKlineTuple = [
  number, // 0: openTime
  string, // 1: open
  string, // 2: high
  string, // 3: low
  string, // 4: close
  string, // 5: volume
  number, // 6: closeTime
  string?, // 7: quote asset volume
  number?, // 8: number of trades
  string?, // 9: taker buy base asset volume
];

export function parseBinanceRestKline(raw: RawKlineTuple): Candle {
  const takerBuyRaw = raw[9] !== undefined ? parseFloat(raw[9]) : undefined;
  return {
    openTime: Number(raw[0]),
    open: parseFloat(raw[1]),
    high: parseFloat(raw[2]),
    low: parseFloat(raw[3]),
    close: parseFloat(raw[4]),
    volume: parseFloat(raw[5]),
    takerBuyVolume:
      typeof takerBuyRaw === 'number' && Number.isFinite(takerBuyRaw)
        ? takerBuyRaw
        : undefined,
    closeTime: Number(raw[6]),
    isClosed: true,
  };
}

/**
 * Fetches historical candles (with Binance index-9 takerBuyVolume) from Binance's keyless public REST endpoint.
 */
export async function fetchHistoricalCandles(
  symbol: InfernoSymbol,
  interval: InfernoInterval | HtfInterval,
  signal?: AbortSignal,
  limit: number = TARGET_CANDLE_COUNT
): Promise<Candle[]> {
  const url = `${BINANCE_REST_BASE}?symbol=${symbol}&interval=${interval}&limit=${limit}`;
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`Binance klines HTTP ${res.status} for ${symbol} ${interval}`);
  }
  const rows = (await res.json()) as RawKlineTuple[];
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error(`Empty Binance klines response for ${symbol} ${interval}`);
  }

  const parsed = rows.map(parseBinanceRestKline);
  if (parsed.length > 0) {
    // Most recent candle from REST is still forming until closeTime passes
    parsed[parsed.length - 1].isClosed = Date.now() >= parsed[parsed.length - 1].closeTime;
  }
  return parsed;
}

/**
 * Fetches paired BTCUSDT and PAXGUSDT historical candles to bootstrap the
 * BTC/PAXG ratio series for dual Hurst exponent computation without altering Lens 1 streams.
 */
export async function fetchBtcPaxgRatioHistory(
  interval: InfernoInterval,
  signal?: AbortSignal
): Promise<number[]> {
  const limit = 300;
  const [btcRes, paxgRes] = await Promise.all([
    fetch(`${BINANCE_REST_BASE}?symbol=BTCUSDT&interval=${interval}&limit=${limit}`, { signal }),
    fetch(`${BINANCE_REST_BASE}?symbol=PAXGUSDT&interval=${interval}&limit=${limit}`, { signal }),
  ]);

  if (!btcRes.ok || !paxgRes.ok) {
    throw new Error(`Failed to fetch BTC/PAXG paired klines (${btcRes.status}/${paxgRes.status})`);
  }

  const btcRows = (await btcRes.json()) as RawKlineTuple[];
  const paxgRows = (await paxgRes.json()) as RawKlineTuple[];

  const paxgByTime = new Map<number, number>();
  for (const row of paxgRows) {
    const close = parseFloat(row[4]);
    if (Number.isFinite(close) && close > 0) {
      paxgByTime.set(Number(row[0]), close);
    }
  }

  const ratios: number[] = [];
  for (const row of btcRows) {
    const btcClose = parseFloat(row[4]);
    const paxgClose = paxgByTime.get(Number(row[0]));
    if (Number.isFinite(btcClose) && paxgClose && paxgClose > 0) {
      ratios.push(Number((btcClose / paxgClose).toFixed(6)));
    }
  }
  return ratios;
}

const BINANCE_DEPTH_REST = 'https://data-api.binance.vision/api/v3/depth';

/**
 * Fetches live Binance perp mark/index basis percentage for BTCUSDT / ETHUSDT.
 * Returns 0 for spot-only PAXGUSDT or if endpoint is unreachable.
 */
export async function fetchPerpMarkBasisPct(
  symbol: InfernoSymbol,
  signal?: AbortSignal
): Promise<number> {
  if (symbol === 'PAXGUSDT') return 0;
  try {
    const res = await fetch(`${BINANCE_FAPI_PREMIUM}?symbol=${symbol}`, { signal });
    if (!res.ok) return 0;
    const data = (await res.json()) as { markPrice?: string; indexPrice?: string };
    const mark = parseFloat(data.markPrice ?? '0');
    const index = parseFloat(data.indexPrice ?? '0');
    if (mark > 0 && index > 0) {
      return Number((((mark - index) / index) * 100).toFixed(4));
    }
  } catch {
    // Graceful zero basis fallback on network restriction
  }
  return 0;
}

/**
 * Fetches an immediate top-20 spot order-book snapshot via keyless Binance REST
 * so spread and wall telemetry are populated immediately alongside the 1,000-candle bootstrap.
 */
export async function fetchInitialOrderBook(
  symbol: InfernoSymbol,
  signal?: AbortSignal
): Promise<OrderBookSnapshot | null> {
  try {
    const res = await fetch(`${BINANCE_DEPTH_REST}?symbol=${symbol}&limit=20`, { signal });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      bids?: Array<[string, string]>;
      asks?: Array<[string, string]>;
    };
    if (!Array.isArray(data.bids) || !Array.isArray(data.asks)) return null;
    return parseDepth20Snapshot(symbol, data.bids, data.asks, Date.now());
  } catch {
    return null;
  }
}

const DERIVATIVES_CACHE_TTL_MS = 60_000;
const derivativesCache = new Map<
  InfernoSymbol,
  { fetchedAt: number; data: { fundingRateZScore?: number; oiDeltaFlushPct?: number } }
>();

/**
 * Fetches live Binance Futures funding Z-score (over last 30 prints) and recent 15m OI delta flush %
 * (over last 10 prints, cached 60s) for Gate 3 derivatives positioning. Returns undefined fields for
 * spot-only PAXGUSDT or unreachable endpoints so infernoCore.buildCraneConfluenceInputs runs its built-in sweep fallback.
 */
export async function fetchFuturesDerivativesMetrics(
  symbol: InfernoSymbol,
  signal?: AbortSignal
): Promise<{ fundingRateZScore?: number; oiDeltaFlushPct?: number }> {
  if (symbol === 'PAXGUSDT') return {};

  const cached = derivativesCache.get(symbol);
  if (cached && Date.now() - cached.fetchedAt < DERIVATIVES_CACHE_TTL_MS) {
    return cached.data;
  }

  try {
    const [fundRes, oiRes] = await Promise.all([
      fetch(`${BINANCE_FAPI_FUNDING_HIST}?symbol=${symbol}&limit=30`, { signal }).catch(() => null),
      fetch(`${BINANCE_FAPI_OI_HIST}?symbol=${symbol}&period=15m&limit=10`, { signal }).catch(() => null),
    ]);

    let fundingRateZScore: number | undefined;
    if (fundRes && fundRes.ok) {
      const rows = (await fundRes.json()) as Array<{ fundingRate?: string }>;
      const rates = rows
        .map((r) => parseFloat(r.fundingRate ?? ''))
        .filter((v) => Number.isFinite(v));
      if (rates.length >= 6) {
        const latest = rates[rates.length - 1];
        const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
        const std = Math.sqrt(
          rates.reduce((acc, v) => acc + (v - mean) ** 2, 0) / rates.length
        );
        fundingRateZScore = std > 1e-8 ? Number(((latest - mean) / std).toFixed(2)) : 0;
      }
    }

    let oiDeltaFlushPct: number | undefined;
    if (oiRes && oiRes.ok) {
      const rows = (await oiRes.json()) as Array<{ sumOpenInterest?: string }>;
      const ois = rows
        .map((r) => parseFloat(r.sumOpenInterest ?? ''))
        .filter((v) => Number.isFinite(v) && v > 0);
      if (ois.length >= 2) {
        const prev = ois[ois.length - 2];
        const curr = ois[ois.length - 1];
        oiDeltaFlushPct = Number((((curr - prev) / prev) * 100).toFixed(2));
      }
    }

    const data = { fundingRateZScore, oiDeltaFlushPct };
    derivativesCache.set(symbol, { fetchedAt: Date.now(), data });
    return data;
  } catch {
    return {};
  }
}

/**
 * Merges a live Binance kline event into the rolling 1,000-candle array.
 */
export function mergeLiveKline(candles: Candle[], incoming: Candle): Candle[] {
  if (candles.length === 0) return [incoming];
  const last = candles[candles.length - 1];

  if (incoming.openTime === last.openTime) {
    const next = candles.slice();
    next[next.length - 1] = incoming;
    return next;
  }

  if (incoming.openTime > last.openTime) {
    const next = candles.slice();
    next[next.length - 1] = { ...last, isClosed: true };
    next.push(incoming);
    if (next.length > TARGET_CANDLE_COUNT) {
      next.shift();
    }
    return next;
  }

  return candles;
}

/**
 * Parses Binance depth20@100ms payload into a structured OrderBookSnapshot
 * with bid/ask spread, imbalance, and largest absorption walls.
 */
export function parseDepth20Snapshot(
  symbol: InfernoSymbol,
  rawBids: Array<[string, string]>,
  rawAsks: Array<[string, string]>,
  updatedAt: number = Date.now()
): OrderBookSnapshot | null {
  const parseSide = (rows: Array<[string, string]>): OrderBookLevel[] =>
    rows
      .map(([p, q]) => {
        const price = parseFloat(p);
        const quantity = parseFloat(q);
        return {
          price,
          quantity,
          notionalUsd: Number((price * quantity).toFixed(2)),
        };
      })
      .filter((lvl) => Number.isFinite(lvl.price) && lvl.price > 0 && lvl.quantity > 0);

  const bids = parseSide(rawBids);
  const asks = parseSide(rawAsks);
  if (bids.length === 0 || asks.length === 0) return null;

  const bestBid = bids[0].price;
  const bestAsk = asks[0].price;
  const mid = (bestBid + bestAsk) / 2;
  const spreadUsd = Number(Math.max(0, bestAsk - bestBid).toFixed(4));
  const spreadBps = mid > 0 ? Number(((spreadUsd / mid) * 10_000).toFixed(4)) : 0;

  let totalBidNotionalUsd = 0;
  let largestBidWall: OrderBookLevel | null = null;
  for (const b of bids) {
    totalBidNotionalUsd += b.notionalUsd;
    if (!largestBidWall || b.notionalUsd > largestBidWall.notionalUsd) {
      largestBidWall = b;
    }
  }

  let totalAskNotionalUsd = 0;
  let largestAskWall: OrderBookLevel | null = null;
  for (const a of asks) {
    totalAskNotionalUsd += a.notionalUsd;
    if (!largestAskWall || a.notionalUsd > largestAskWall.notionalUsd) {
      largestAskWall = a;
    }
  }

  const totalNotional = totalBidNotionalUsd + totalAskNotionalUsd;
  const imbalance =
    totalNotional > 0
      ? Number(((totalBidNotionalUsd - totalAskNotionalUsd) / totalNotional).toFixed(4))
      : 0;

  return {
    symbol,
    updatedAt,
    bestBid,
    bestAsk,
    spreadUsd,
    spreadBps,
    bids,
    asks,
    totalBidNotionalUsd: Number(totalBidNotionalUsd.toFixed(2)),
    totalAskNotionalUsd: Number(totalAskNotionalUsd.toFixed(2)),
    imbalance,
    largestBidWall,
    largestAskWall,
  };
}

/**
 * Formats live top-of-book spread with USD + 3-decimal bps precision
 * (e.g. "$0.01 (0.002 bps)") so tight BTC/ETH books never round to 0.00 bps.
 */
export function formatSpreadReadout(book: OrderBookSnapshot | null): string {
  if (!book) return '--';
  const usdStr =
    book.spreadUsd >= 0.01
      ? `$${book.spreadUsd.toFixed(2)}`
      : `$${book.spreadUsd.toFixed(4)}`;
  const bpsStr =
    book.spreadBps < 1 ? book.spreadBps.toFixed(3) : book.spreadBps.toFixed(2);
  return `${usdStr} (${bpsStr} bps)`;
}

export interface InfernoFeedCallbacks {
  onCandleUpdate: (kline: Candle) => void;
  onHtfCandleUpdate?: (kline: Candle) => void;
  onOrderBookUpdate: (book: OrderBookSnapshot) => void;
  onStatusChange: (status: 'CONNECTING' | 'LIVE' | 'RECONNECTING' | 'DISCONNECTED') => void;
}

/**
 * Isolated WebSocket manager for Inferno Desk:
 * subscribes to LTF `${symbol}@kline_${interval}`, HTF `${symbol}@kline_${htfInterval}`,
 * and `${symbol}@depth20@100ms` (with Binance taker buy volume `k.V`)
 * without interfering with Lens 1's BinanceStreamManager sockets.
 */
export class InfernoMarketFeed {
  private readonly symbol: InfernoSymbol;
  private readonly interval: InfernoInterval;
  private readonly htfInterval: HtfInterval;
  private readonly callbacks: InfernoFeedCallbacks;

  private ws: WebSocket | null = null;
  private stopped = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private flushTimer: number | null = null;
  private hasEmittedBook = false;

  private pendingCandle: Candle | null = null;
  private pendingHtfCandle: Candle | null = null;
  private pendingBook: OrderBookSnapshot | null = null;

  constructor(
    symbol: InfernoSymbol,
    interval: InfernoInterval,
    callbacks: InfernoFeedCallbacks,
    htfInterval: HtfInterval = getHtfIntervalForLtf(interval)
  ) {
    this.symbol = symbol;
    this.interval = interval;
    this.htfInterval = htfInterval;
    this.callbacks = callbacks;
  }

  public start(): void {
    this.stopped = false;
    this.hasEmittedBook = false;
    this.connect();
    this.flushTimer = window.setInterval(() => {
      if (this.pendingCandle) {
        const candle = this.pendingCandle;
        this.pendingCandle = null;
        this.callbacks.onCandleUpdate(candle);
      }
      if (this.pendingHtfCandle) {
        const htfCandle = this.pendingHtfCandle;
        this.pendingHtfCandle = null;
        this.callbacks.onHtfCandleUpdate?.(htfCandle);
      }
      if (this.pendingBook) {
        const book = this.pendingBook;
        this.pendingBook = null;
        this.callbacks.onOrderBookUpdate(book);
      }
    }, 350);
  }

  public stop(): void {
    this.stopped = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.flushTimer !== null) {
      window.clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      if (socket.readyState === WebSocket.CONNECTING) {
        socket.onopen = () => {
          try {
            socket.close();
          } catch {
            // Ignore close error
          }
        };
      } else {
        socket.onopen = null;
        try {
          socket.close();
        } catch {
          // Ignore close error
        }
      }
    }
    this.callbacks.onStatusChange('DISCONNECTED');
  }

  private connect(): void {
    if (this.stopped) return;
    this.callbacks.onStatusChange(
      this.reconnectAttempts === 0 ? 'CONNECTING' : 'RECONNECTING'
    );

    const lower = this.symbol.toLowerCase();
    const ltfStream = `${lower}@kline_${this.interval}`;
    const htfStream = `${lower}@kline_${this.htfInterval}`;
    const streams =
      ltfStream === htfStream
        ? [ltfStream, `${lower}@depth20@100ms`]
        : [ltfStream, htfStream, `${lower}@depth20@100ms`];
    const url = `${BINANCE_WS_BASE}?streams=${streams.join('/')}`;

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        if (this.stopped) return;
        this.reconnectAttempts = 0;
        this.callbacks.onStatusChange('LIVE');
      };

      ws.onmessage = (event) => {
        if (this.stopped) return;
        try {
          const payload = JSON.parse(String(event.data)) as {
            stream?: string;
            data?: Record<string, unknown>;
          };
          const stream = payload.stream ?? '';
          const data = payload.data;
          if (!data) return;

          if (stream.includes('@kline_')) {
            const k = data.k as
              | {
                  t: number;
                  T: number;
                  o: string;
                  h: string;
                  l: string;
                  c: string;
                  v: string;
                  V?: string;
                  x: boolean;
                }
              | undefined;
            if (k) {
              const takerBuy = k.V !== undefined ? parseFloat(k.V) : undefined;
              const parsedCandle: Candle = {
                openTime: Number(k.t),
                closeTime: Number(k.T),
                open: parseFloat(k.o),
                high: parseFloat(k.h),
                low: parseFloat(k.l),
                close: parseFloat(k.c),
                volume: parseFloat(k.v),
                takerBuyVolume:
                  typeof takerBuy === 'number' && Number.isFinite(takerBuy)
                    ? takerBuy
                    : undefined,
                isClosed: Boolean(k.x),
              };
              if (stream === htfStream) {
                this.pendingHtfCandle = parsedCandle;
              }
              if (stream === ltfStream) {
                this.pendingCandle = parsedCandle;
              }
            }
          } else if (stream.includes('@depth20')) {
            const bids = (data.bids ?? data.b) as Array<[string, string]> | undefined;
            const asks = (data.asks ?? data.a) as Array<[string, string]> | undefined;
            if (Array.isArray(bids) && Array.isArray(asks)) {
              const snapshot = parseDepth20Snapshot(this.symbol, bids, asks);
              if (snapshot) {
                if (!this.hasEmittedBook) {
                  this.hasEmittedBook = true;
                  this.callbacks.onOrderBookUpdate(snapshot);
                } else {
                  this.pendingBook = snapshot;
                }
              }
            }
          }
        } catch {
          // Ignore malformed WS frame
        }
      };

      ws.onerror = () => {
        // Handled cleanly in onclose
      };

      ws.onclose = () => {
        if (this.stopped) return;
        this.scheduleReconnect();
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    this.reconnectAttempts += 1;
    const delayMs = Math.min(30_000, 1_000 * Math.pow(2, Math.min(this.reconnectAttempts - 1, 5)));
    this.callbacks.onStatusChange('RECONNECTING');
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delayMs);
  }
}
