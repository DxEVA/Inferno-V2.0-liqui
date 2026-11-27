import type { PillarId } from '../types/liquidity';
import {
  DEFAULT_WHALE_THRESHOLDS,
  type OrderFlowPrint,
  type OrderPrintSide,
  type WhaleThresholds,
} from '../types/market';

export const FINNHUB_API_KEY_STORAGE_KEY = 'liquidity_radar_finnhub_api_key_v1';
export const WHALE_THRESHOLDS_STORAGE_KEY = 'liquidity_radar_whale_thresholds_v1';

export const FINNHUB_SYMBOLS = [
  'SPY',
  'QQQ',
  'TLT',
  'GLD',
  'CPER',
  'SLV',
  'UUP',
] as const;

export type FinnhubSymbol = (typeof FINNHUB_SYMBOLS)[number];

export interface FinnhubTradeTick {
  s: string; // symbol
  p: number; // last price
  v: number; // volume (shares)
  t?: number; // unix ms timestamp
}

export interface FinnhubStatusSnapshot {
  configured: boolean;
  connected: boolean;
  usMarketOpen: boolean;
  lastTradeAtByPillar: Partial<Record<Exclude<PillarId, 'net-liquidity-core'>, number>>;
}

const FINNHUB_PILLAR_MAP: Record<FinnhubSymbol, Exclude<PillarId, 'net-liquidity-core'>> = {
  SPY: 'equities',
  QQQ: 'equities',
  TLT: 'sovereign-bonds',
  GLD: 'gold',
  CPER: 'ind-metals',
  SLV: 'ind-metals',
  UUP: 'usd-cash',
};

const FINNHUB_DISPLAY_TICKER: Record<FinnhubSymbol, string> = {
  SPY: 'SPY',
  QQQ: 'QQQ',
  TLT: 'TLT',
  GLD: 'GOLD',
  CPER: 'CPER',
  SLV: 'SLV',
  UUP: 'UUP',
};

const MICRO_PACKET_FLUSH_MS = 100;
const DEDICATED_FINNHUB_NOTIONAL_USD = 2_000;

export function getStoredFinnhubApiKey(storage?: Pick<Storage, 'getItem'> | null): string {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return '';
    return (store.getItem(FINNHUB_API_KEY_STORAGE_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function saveFinnhubApiKey(
  key: string,
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null
): string {
  const cleaned = key.trim();
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (store) {
      if (cleaned) {
        store.setItem(FINNHUB_API_KEY_STORAGE_KEY, cleaned);
      } else {
        store.removeItem(FINNHUB_API_KEY_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage errors
  }
  return cleaned;
}

export function getStoredWhaleThresholds(
  storage?: Pick<Storage, 'getItem'> | null
): WhaleThresholds {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return { ...DEFAULT_WHALE_THRESHOLDS };
    const raw = store.getItem(WHALE_THRESHOLDS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_WHALE_THRESHOLDS };
    const parsed = JSON.parse(raw) as Partial<WhaleThresholds>;
    const sanitize = (v: unknown, fallback: number): number => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 1_000 ? Math.round(n) : fallback;
    };
    return {
      crypto: sanitize(parsed.crypto, DEFAULT_WHALE_THRESHOLDS.crypto),
      gold: sanitize(parsed.gold, DEFAULT_WHALE_THRESHOLDS.gold),
      equitiesBonds: sanitize(parsed.equitiesBonds, DEFAULT_WHALE_THRESHOLDS.equitiesBonds),
      indMetals: sanitize(parsed.indMetals, DEFAULT_WHALE_THRESHOLDS.indMetals),
    };
  } catch {
    return { ...DEFAULT_WHALE_THRESHOLDS };
  }
}

export function saveWhaleThresholds(
  thresholds: WhaleThresholds,
  storage?: Pick<Storage, 'setItem'> | null
): WhaleThresholds {
  const clean: WhaleThresholds = {
    crypto: Math.max(1_000, Math.round(thresholds.crypto || DEFAULT_WHALE_THRESHOLDS.crypto)),
    gold: Math.max(1_000, Math.round(thresholds.gold || DEFAULT_WHALE_THRESHOLDS.gold)),
    equitiesBonds: Math.max(
      1_000,
      Math.round(thresholds.equitiesBonds || DEFAULT_WHALE_THRESHOLDS.equitiesBonds)
    ),
    indMetals: Math.max(
      1_000,
      Math.round(thresholds.indMetals || DEFAULT_WHALE_THRESHOLDS.indMetals)
    ),
  };
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (store) {
      store.setItem(WHALE_THRESHOLDS_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // Ignore storage errors
  }
  return clean;
}

/**
 * Checks whether regular US equity/ETF cash session hours (Mon-Fri 09:30-16:00 America/New_York)
 * are currently open so non-live pillars stay honestly tagged MACRO AMBIENT after hours.
 */
export function isUsMarketOpen(nowMs: number = Date.now()): boolean {
  try {
    const dt = new Date(nowMs);
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(dt);

    const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
    if (weekday === 'Sat' || weekday === 'Sun') return false;

    const hour = Number.parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10);
    const minute = Number.parseInt(parts.find((p) => p.type === 'minute')?.value ?? '0', 10);
    const totalMinutes = hour * 60 + minute;
    return totalMinutes >= 9 * 60 + 30 && totalMinutes < 16 * 60;
  } catch {
    return false;
  }
}

export function mapFinnhubSymbolToPillar(
  symbol: string
): { pillarId: Exclude<PillarId, 'net-liquidity-core'>; displayTicker: string } | null {
  const sym = symbol.toUpperCase() as FinnhubSymbol;
  const pillarId = FINNHUB_PILLAR_MAP[sym];
  if (!pillarId) return null;
  return {
    pillarId,
    displayTicker: FINNHUB_DISPLAY_TICKER[sym],
  };
}

/**
 * Pure tick-rule Buy/Sell classifier + 100ms micro-packet aggregator for Finnhub ETF trades.
 */
export class FinnhubTradeProcessor {
  private prevPrices = new Map<string, number>();
  private microPackets = new Map<
    string,
    {
      pillarId: Exclude<PillarId, 'net-liquidity-core'>;
      symbol: string;
      displayTicker: string;
      side: OrderPrintSide;
      notionalUsd: number;
      qty: number;
      lastPrice: number;
      timestamp: number;
    }
  >();
  private seq = 0;

  public processTrade(tick: FinnhubTradeTick, nowMs: number = Date.now()): OrderFlowPrint | null {
    const sym = String(tick.s || '').toUpperCase();
    const mapping = mapFinnhubSymbolToPillar(sym);
    if (!mapping) return null;

    const price = Number(tick.p);
    const volume = Number(tick.v);
    if (!Number.isFinite(price) || !Number.isFinite(volume) || price <= 0 || volume <= 0) {
      return null;
    }

    const prevPrice = this.prevPrices.get(sym);
    const side: OrderPrintSide =
      prevPrice === undefined || price >= prevPrice ? 'BUY' : 'SELL';
    this.prevPrices.set(sym, price);

    const notionalUsd = price * volume;
    const ts = typeof tick.t === 'number' && Number.isFinite(tick.t) ? tick.t : nowMs;

    if (notionalUsd >= DEDICATED_FINNHUB_NOTIONAL_USD) {
      return {
        id: `fh-${ts}-${++this.seq}`,
        pillarId: mapping.pillarId,
        symbol: sym,
        displayTicker: mapping.displayTicker,
        side,
        price,
        qty: volume,
        notionalUsd,
        timestamp: ts,
        source: 'FINNHUB',
      };
    }

    // Aggregate tiny sub-$2K micro-fills into smooth 100ms pulse packets
    const bucketKey = `${mapping.pillarId}:${side}`;
    const existing = this.microPackets.get(bucketKey);
    if (existing) {
      existing.notionalUsd += notionalUsd;
      existing.qty += volume;
      existing.lastPrice = price;
      existing.timestamp = ts;
    } else {
      this.microPackets.set(bucketKey, {
        pillarId: mapping.pillarId,
        symbol: sym,
        displayTicker: mapping.displayTicker,
        side,
        notionalUsd,
        qty: volume,
        lastPrice: price,
        timestamp: ts,
      });
    }
    return null;
  }

  public flushMicroPackets(nowMs: number = Date.now()): OrderFlowPrint[] {
    if (this.microPackets.size === 0) return [];
    const emitted: OrderFlowPrint[] = [];
    for (const pkt of this.microPackets.values()) {
      if (pkt.notionalUsd <= 0) continue;
      emitted.push({
        id: `fh-pkt-${nowMs}-${++this.seq}`,
        pillarId: pkt.pillarId,
        symbol: pkt.symbol,
        displayTicker: pkt.displayTicker,
        side: pkt.side,
        price: pkt.lastPrice,
        qty: pkt.qty,
        notionalUsd: pkt.notionalUsd,
        timestamp: pkt.timestamp,
        source: 'FINNHUB',
        isPacket: true,
      });
    }
    this.microPackets.clear();
    return emitted;
  }
}

export interface FinnhubStreamCallbacks {
  onOrderPrint: (print: OrderFlowPrint) => void;
  onStatusChange?: (status: FinnhubStatusSnapshot) => void;
}

/**
 * Optional Finnhub Free WebSocket client subscribing to SPY, QQQ, TLT, GLD, CPER, SLV, UUP.
 * Only connects when a user API key is configured; stays completely silent otherwise.
 */
export class FinnhubStreamManager {
  private readonly apiKey: string;
  private readonly callbacks: FinnhubStreamCallbacks;
  private readonly processor = new FinnhubTradeProcessor();

  private socket: WebSocket | null = null;
  private connected = false;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private microFlushTimer: number | null = null;
  private statusTimer: number | null = null;
  private disposed = false;
  private lastTradeAtByPillar: Partial<Record<Exclude<PillarId, 'net-liquidity-core'>, number>> = {};

  constructor(apiKey: string, callbacks: FinnhubStreamCallbacks) {
    this.apiKey = apiKey.trim();
    this.callbacks = callbacks;
  }

  public start(): void {
    if (this.disposed) return;
    this.emitStatus();

    if (!this.apiKey || typeof window === 'undefined' || typeof WebSocket === 'undefined') {
      return;
    }

    this.connect();

    this.microFlushTimer = window.setInterval(() => {
      if (this.disposed) return;
      const packets = this.processor.flushMicroPackets(Date.now());
      for (const pkt of packets) {
        this.callbacks.onOrderPrint(pkt);
      }
    }, MICRO_PACKET_FLUSH_MS);

    this.statusTimer = window.setInterval(() => {
      if (!this.disposed) this.emitStatus();
    }, 5_000);
  }

  public stop(): void {
    this.disposed = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.microFlushTimer !== null) {
      window.clearInterval(this.microFlushTimer);
      this.microFlushTimer = null;
    }
    if (this.statusTimer !== null) {
      window.clearInterval(this.statusTimer);
      this.statusTimer = null;
    }
    this.closeSocket();
    this.connected = false;
  }

  private emitStatus(): void {
    this.callbacks.onStatusChange?.({
      configured: this.apiKey.length > 0,
      connected: this.connected,
      usMarketOpen: isUsMarketOpen(Date.now()),
      lastTradeAtByPillar: { ...this.lastTradeAtByPillar },
    });
  }

  private closeSocket(): void {
    const ws = this.socket;
    this.socket = null;
    if (!ws) return;
    try {
      if (ws.readyState === WebSocket.OPEN) {
        for (const sym of FINNHUB_SYMBOLS) {
          ws.send(JSON.stringify({ type: 'unsubscribe', symbol: sym }));
        }
      }
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    } catch {
      // Ignore clean close errors
    }
  }

  private connect(): void {
    if (this.disposed || !this.apiKey) return;
    this.closeSocket();

    try {
      const ws = new WebSocket(`wss://ws.finnhub.io?token=${encodeURIComponent(this.apiKey)}`);
      this.socket = ws;

      ws.onopen = () => {
        if (this.disposed) return;
        this.connected = true;
        this.reconnectAttempt = 0;
        for (const sym of FINNHUB_SYMBOLS) {
          try {
            ws.send(JSON.stringify({ type: 'subscribe', symbol: sym }));
          } catch {
            // Ignore send failure
          }
        }
        this.emitStatus();
      };

      ws.onmessage = (event) => {
        if (this.disposed || typeof event.data !== 'string') return;
        try {
          const parsed = JSON.parse(event.data) as {
            type?: string;
            data?: FinnhubTradeTick[];
          };
          if (parsed.type !== 'trade' || !Array.isArray(parsed.data)) return;
          const nowMs = Date.now();
          for (const tick of parsed.data) {
            const dedicated = this.processor.processTrade(tick, nowMs);
            const mapping = mapFinnhubSymbolToPillar(String(tick.s || ''));
            if (mapping) {
              this.lastTradeAtByPillar[mapping.pillarId] = nowMs;
            }
            if (dedicated) {
              this.callbacks.onOrderPrint(dedicated);
            }
          }
        } catch {
          // Drop malformed frame silently
        }
      };

      ws.onerror = () => {
        this.connected = false;
      };

      ws.onclose = () => {
        this.connected = false;
        this.emitStatus();
        if (this.disposed) return;
        const exp = Math.min(30_000, 1500 * Math.pow(2, Math.min(this.reconnectAttempt++, 4)));
        this.reconnectTimer = window.setTimeout(() => this.connect(), exp);
      };
    } catch {
      this.connected = false;
      this.emitStatus();
    }
  }
}
