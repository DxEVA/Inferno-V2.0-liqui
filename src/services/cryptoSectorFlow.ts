/**
 * Curated Crypto Sector Registry & Real-Time 1-Second Binance Taker Flow Engine.
 * - 9 institutional crypto sectors covering high-liquidity Binance Spot USDT pairs.
 * - Auto-validates symbols against live Binance Spot /api/v3/ticker/24hr before subscribing.
 * - Single combined keyless WebSocket subscribing to @kline_1d, @kline_1h, and @kline_1s.
 * - Exchange-verified taker buy/sell USD calculation from Binance kline `q` and `Q` fields.
 * - In-memory 900-second 1s ring buffer for rolling 5M/15M net flow, 60s velocity, and Volume Surge detection.
 */

import type { CryptoTickerItem } from './cryptoUniverse';

export type CryptoSectorId =
  | 'layer-1'
  | 'defi'
  | 'ai-compute'
  | 'memes'
  | 'layer-2'
  | 'infra-oracle'
  | 'rwa-gold'
  | 'payments'
  | 'gaming';

export type CryptoFlowWindow = '5M' | '15M' | '1H' | 'UTC_DAY';

export interface CryptoSectorDefinition {
  id: CryptoSectorId;
  name: string;
  shortName: string;
  tickers: readonly string[]; // Base assets (e.g. 'BTC', 'ETH')
}

export const CRYPTO_SECTORS: readonly CryptoSectorDefinition[] = [
  {
    id: 'layer-1',
    name: 'Layer 1',
    shortName: 'L1',
    tickers: ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'AVAX', 'SUI', 'TRX', 'TON', 'DOT', 'NEAR', 'APT', 'ATOM'],
  },
  {
    id: 'defi',
    name: 'DeFi',
    shortName: 'DeFi',
    tickers: ['UNI', 'AAVE', 'LDO', 'PENDLE', 'ENA', 'CRV', 'JUP', 'RAY', 'CAKE', 'SKY'],
  },
  {
    id: 'ai-compute',
    name: 'AI & Compute',
    shortName: 'AI',
    tickers: ['TAO', 'RENDER', 'FET', 'WLD', 'VIRTUAL', 'GRT', 'ARKM'],
  },
  {
    id: 'memes',
    name: 'Memes',
    shortName: 'Memes',
    tickers: ['DOGE', 'SHIB', 'PEPE', 'WIF', 'BONK', 'FLOKI', 'PENGU', 'TRUMP'],
  },
  {
    id: 'layer-2',
    name: 'Layer 2',
    shortName: 'L2',
    tickers: ['ARB', 'OP', 'POL', 'STRK', 'STX', 'IMX'],
  },
  {
    id: 'infra-oracle',
    name: 'Infra & Oracle',
    shortName: 'Infra',
    tickers: ['LINK', 'PYTH', 'FIL', 'AR', 'TIA', 'HBAR'],
  },
  {
    id: 'rwa-gold',
    name: 'RWA & Gold',
    shortName: 'RWA',
    tickers: ['ONDO', 'PAXG', 'OM', 'RSR'],
  },
  {
    id: 'payments',
    name: 'Payments',
    shortName: 'Pay',
    tickers: ['LTC', 'BCH', 'XLM', 'ALGO', 'VET'],
  },
  {
    id: 'gaming',
    name: 'Gaming',
    shortName: 'Game',
    tickers: ['GALA', 'SAND', 'AXS', 'BEAMX'],
  },
] as const;

export const SYMBOL_TO_SECTOR_MAP: ReadonlyMap<string, CryptoSectorDefinition> = (() => {
  const map = new Map<string, CryptoSectorDefinition>();
  for (const sector of CRYPTO_SECTORS) {
    for (const ticker of sector.tickers) {
      map.set(`${ticker}USDT`, sector);
    }
  }
  return map;
})();

export const ALL_CURATED_SECTOR_SYMBOLS: readonly string[] = Array.from(
  SYMBOL_TO_SECTOR_MAP.keys()
);

export function getSectorForSymbol(symbol: string): CryptoSectorDefinition | null {
  const normalized = symbol.toUpperCase().endsWith('USDT')
    ? symbol.toUpperCase()
    : `${symbol.toUpperCase()}USDT`;
  return SYMBOL_TO_SECTOR_MAP.get(normalized) ?? null;
}

/**
 * Intersects curated sector pairs against live Binance Spot USDT symbols so unavailable
 * or delisted pairs are safely omitted before opening the WebSocket.
 */
export function validateSectorSymbols(availableUsdtSymbols: ReadonlySet<string>): string[] {
  if (availableUsdtSymbols.size === 0) {
    return [...ALL_CURATED_SECTOR_SYMBOLS];
  }
  const validated = ALL_CURATED_SECTOR_SYMBOLS.filter((sym) => availableUsdtSymbols.has(sym));
  return validated.length > 0 ? validated : [...ALL_CURATED_SECTOR_SYMBOLS];
}

export interface KlineFrameMetrics {
  symbol: string;
  interval: '1s' | '1h' | '1d';
  openTime: number;
  open: number;
  close: number;
  buyUSD: number;
  sellUSD: number;
  netFlowUSD: number;
  tradedUSD: number;
  pctChange: number;
}

export interface RawBinanceKlineEvent {
  s?: string;
  k?: {
    t?: number;
    i?: string;
    o?: string;
    c?: string;
    q?: string; // Quote asset volume (USDT)
    Q?: string; // Taker buy quote asset volume (USDT)
  };
}

/**
 * Computes exact exchange-verified taker buy/sell USD metrics from a Binance kline payload.
 */
export function parseBinanceKlineFlow(event: RawBinanceKlineEvent): KlineFrameMetrics | null {
  const k = event.k;
  const symbol = event.s?.toUpperCase();
  if (!symbol || !k) return null;
  if (k.i !== '1s' && k.i !== '1h' && k.i !== '1d') return null;

  const open = parseFloat(k.o ?? '0');
  const close = parseFloat(k.c ?? '0');
  const q = parseFloat(k.q ?? '0');
  const Q = parseFloat(k.Q ?? '0');
  if (!Number.isFinite(open) || !Number.isFinite(close) || close <= 0) return null;

  const tradedUSD = Number.isFinite(q) && q >= 0 ? q : 0;
  const buyUSD = Number.isFinite(Q) && Q >= 0 ? Math.min(Q, tradedUSD) : 0;
  const sellUSD = Math.max(0, tradedUSD - buyUSD);
  const netFlowUSD = buyUSD - sellUSD;
  const pctChange = open > 0 ? ((close - open) / open) * 100 : 0;

  return {
    symbol,
    interval: k.i,
    openTime: Number(k.t ?? Date.now()),
    open,
    close,
    buyUSD,
    sellUSD,
    netFlowUSD,
    tradedUSD,
    pctChange: Number(pctChange.toFixed(2)),
  };
}

export interface CoinWindowMetrics {
  buyUSD: number;
  sellUSD: number;
  netFlowUSD: number;
  tradedUSD: number;
  pctChange: number;
}

export interface CoinFlowSnapshot {
  symbol: string;
  ticker: string;
  sectorId: CryptoSectorId;
  sectorName: string;
  price: number;
  windows: Record<CryptoFlowWindow, CoinWindowMetrics>;
  /** Live 60s rolling net taker flow USD per minute */
  velocityUsdPerMin: number;
  /** Last 10s traded USD */
  last10sTradedUSD: number;
  /** Trailing 60s average 10s traded USD */
  avg10sTradedUSD: number;
  /** Ratio last10s / avg10s */
  intensityRatio: number;
  /** Volume Surge Flag: last10s > 2.5 * avg10s AND last10s >= $50,000 */
  isSurging: boolean;
  hasLiveKline: boolean;
}

export interface SectorFlowMetrics {
  buyUSD: number;
  sellUSD: number;
  /** Sum of positive coin net flows inside sector */
  inflowUSD: number;
  /** Sum of negative coin net flows inside sector (negative or 0) */
  outflowUSD: number;
  netFlowUSD: number;
  tradedUSD: number;
  /** Volume-weighted % change across coins in sector */
  weightedPctChange: number;
  /** Net flow as % of traded USD */
  netFlowPct: number;
}

export interface SectorFlowSnapshot {
  id: CryptoSectorId;
  name: string;
  shortName: string;
  coins: CoinFlowSnapshot[];
  windows: Record<CryptoFlowWindow, SectorFlowMetrics>;
  hasSurge: boolean;
  surgingTickers: string[];
  /** Live 10s traded USD across sector (drives particle speed on Sankey canvas) */
  intensity10sUSD: number;
  intensityRatio: number;
}

export interface FastestMoverItem {
  symbol: string;
  ticker: string;
  sectorId: CryptoSectorId;
  sectorName: string;
  price: number;
  velocityUsdPerMin: number;
  pctChange: number;
  netFlowUSD: number;
  tradedUSD: number;
  isSurging: boolean;
}

export interface CryptoFlowTotals {
  totalInflowUSD: number;
  totalOutflowUSD: number; // negative or 0
  totalNetFlowUSD: number;
  totalTradedUSD: number;
  topInflows: CoinFlowSnapshot[]; // Top 8 by positive netFlowUSD
  topOutflows: CoinFlowSnapshot[]; // Top 8 by deepest negative netFlowUSD
}

export interface CryptoSectorFlowSnapshot {
  updatedAt: number;
  lastTickAt: number;
  wsStatus: 'CONNECTING' | 'LIVE' | 'RECONNECTING' | 'DISCONNECTED';
  validatedCount: number;
  liveKlineCount: number;
  ring1sActiveSymbols: number;
  sectors: SectorFlowSnapshot[];
  coins: CoinFlowSnapshot[];
  totalsByWindow: Record<CryptoFlowWindow, CryptoFlowTotals>;
  fastestInflows: FastestMoverItem[]; // Top 5
  fastestOutflows: FastestMoverItem[]; // Top 5
}

export interface CryptoSectorImpulse {
  symbol: string;
  sectorId: CryptoSectorId;
  netFlowUSD: number;
  tradedUSD: number;
  isSurging: boolean;
  timestamp: number;
}

export interface CryptoSectorTutorSummary {
  topInflowSectors: Array<{ name: string; netFlowUSD: number; weightedPctChange: number }>;
  topOutflowSectors: Array<{ name: string; netFlowUSD: number; weightedPctChange: number }>;
  fastestInflowCoin: { ticker: string; velocityUsdPerMin: number; pctChange: number } | null;
  fastestOutflowCoin: { ticker: string; velocityUsdPerMin: number; pctChange: number } | null;
  activeCoinSector?: {
    symbol: string;
    sectorName: string;
    sectorNetFlowUSD: number;
    sectorPctChange: number;
    coinNetFlowUSD: number;
    isSurging: boolean;
  } | null;
}

interface SecondFlowPoint {
  secEpoch: number;
  open: number;
  close: number;
  buyUSD: number;
  sellUSD: number;
  netFlowUSD: number;
  tradedUSD: number;
}

interface InternalCoinState {
  symbol: string;
  ticker: string;
  sectorId: CryptoSectorId;
  sectorName: string;
  price: number;
  dayFrame: CoinWindowMetrics;
  hourFrame: CoinWindowMetrics;
  hasLiveDay: boolean;
  hasLiveHour: boolean;
  hasLive1s: boolean;
  ring1s: SecondFlowPoint[]; // Last 900 seconds strictly ordered by secEpoch
}

export const RING_1S_CAPACITY = 900; // 15 minutes
export const SURGE_MULTIPLIER = 2.5;
export const SURGE_MIN_10S_USD = 50_000;

const BINANCE_COMBINED_WS_BASE = 'wss://data-stream.binance.vision/stream';
const BINANCE_24HR_ALL_URL = 'https://data-api.binance.vision/api/v3/ticker/24hr';
const PROACTIVE_RECONNECT_MS = (23 * 60 + 50) * 60 * 1000;

function emptyWindowMetrics(): CoinWindowMetrics {
  return { buyUSD: 0, sellUSD: 0, netFlowUSD: 0, tradedUSD: 0, pctChange: 0 };
}

/**
 * Pure in-memory aggregation engine for 9 crypto sectors and 1-second rolling windows.
 * Decoupled from WebSockets and React so all rolling sums, surge flags, and rankings
 * can be verified deterministically via unit tests.
 */
export class CryptoSectorFlowEngine {
  private readonly coins = new Map<string, InternalCoinState>();
  private validatedSymbols: string[];
  private lastTickAt = 0;

  constructor(validatedSymbols: string[] = [...ALL_CURATED_SECTOR_SYMBOLS]) {
    this.validatedSymbols = validatedSymbols.filter((s) => SYMBOL_TO_SECTOR_MAP.has(s));
    this.initCoins(this.validatedSymbols);
  }

  private initCoins(symbols: string[]): void {
    this.coins.clear();
    for (const sym of symbols) {
      const sector = SYMBOL_TO_SECTOR_MAP.get(sym);
      if (!sector) continue;
      this.coins.set(sym, {
        symbol: sym,
        ticker: sym.slice(0, -4),
        sectorId: sector.id,
        sectorName: sector.name,
        price: 0,
        dayFrame: emptyWindowMetrics(),
        hourFrame: emptyWindowMetrics(),
        hasLiveDay: false,
        hasLiveHour: false,
        hasLive1s: false,
        ring1s: [],
      });
    }
  }

  public setValidatedSymbols(symbols: string[]): void {
    const filtered = symbols.filter((s) => SYMBOL_TO_SECTOR_MAP.has(s));
    if (filtered.length === 0) return;
    const prevMap = new Map(this.coins);
    this.validatedSymbols = filtered;
    this.coins.clear();
    for (const sym of filtered) {
      const existing = prevMap.get(sym);
      if (existing) {
        this.coins.set(sym, existing);
      } else {
        const sector = SYMBOL_TO_SECTOR_MAP.get(sym)!;
        this.coins.set(sym, {
          symbol: sym,
          ticker: sym.slice(0, -4),
          sectorId: sector.id,
          sectorName: sector.name,
          price: 0,
          dayFrame: emptyWindowMetrics(),
          hourFrame: emptyWindowMetrics(),
          hasLiveDay: false,
          hasLiveHour: false,
          hasLive1s: false,
          ring1s: [],
        });
      }
    }
  }

  public getValidatedSymbols(): string[] {
    return this.validatedSymbols.slice();
  }

  /**
   * Seeds initial 24h prices, % change, and traded USD volume from Binance 24h tickers
   * so the treemap and sector meters render immediately on mount before the first @kline_1d frames arrive.
   * Once live @kline_1d frames stream in (within ~1-2s), exact exchange-verified taker buy/sell USD replaces the seed.
   */
  public seedFrom24hTickers(
    tickers: Array<{
      symbol: string;
      price: number;
      changePct24h: number;
      quoteVolume24h: number;
    }>
  ): void {
    for (const t of tickers) {
      const state = this.coins.get(t.symbol.toUpperCase());
      if (!state) continue;
      if (state.price <= 0 && t.price > 0) {
        state.price = t.price;
      }
      if (!state.hasLiveDay && t.quoteVolume24h > 0) {
        // Directional buy/sell tilt only as initial pre-kline estimate (replaced immediately on first @kline_1d tick)
        const tilt = Math.max(-0.14, Math.min(0.14, (t.changePct24h / 100) * 1.4));
        const buyRatio = 0.5 + tilt;
        const buyUSD = t.quoteVolume24h * buyRatio;
        const sellUSD = Math.max(0, t.quoteVolume24h - buyUSD);
        state.dayFrame = {
          buyUSD,
          sellUSD,
          netFlowUSD: buyUSD - sellUSD,
          tradedUSD: t.quoteVolume24h,
          pctChange: Number(t.changePct24h.toFixed(2)),
        };
      }
    }
  }

  public ingestKline(frame: KlineFrameMetrics): CryptoSectorImpulse | null {
    const state = this.coins.get(frame.symbol);
    if (!state) return null;

    this.lastTickAt = Date.now();
    state.price = frame.close;

    if (frame.interval === '1d') {
      state.hasLiveDay = true;
      state.dayFrame = {
        buyUSD: frame.buyUSD,
        sellUSD: frame.sellUSD,
        netFlowUSD: frame.netFlowUSD,
        tradedUSD: frame.tradedUSD,
        pctChange: frame.pctChange,
      };
      return null;
    }

    if (frame.interval === '1h') {
      state.hasLiveHour = true;
      state.hourFrame = {
        buyUSD: frame.buyUSD,
        sellUSD: frame.sellUSD,
        netFlowUSD: frame.netFlowUSD,
        tradedUSD: frame.tradedUSD,
        pctChange: frame.pctChange,
      };
      return null;
    }

    // 1-second kline -> update 900s ring buffer
    state.hasLive1s = true;
    const secEpoch = Math.floor(frame.openTime / 1000);
    const pt: SecondFlowPoint = {
      secEpoch,
      open: frame.open,
      close: frame.close,
      buyUSD: frame.buyUSD,
      sellUSD: frame.sellUSD,
      netFlowUSD: frame.netFlowUSD,
      tradedUSD: frame.tradedUSD,
    };

    const ring = state.ring1s;
    const last = ring[ring.length - 1];
    if (last && last.secEpoch === secEpoch) {
      ring[ring.length - 1] = pt;
    } else if (!last || secEpoch > last.secEpoch) {
      ring.push(pt);
      if (ring.length > RING_1S_CAPACITY) {
        ring.shift();
      }
    }

    // Compute live surge state for immediate canvas spark impulse
    const surgeCheck = this.computeRolling1sStats(ring, secEpoch);
    return {
      symbol: state.symbol,
      sectorId: state.sectorId,
      netFlowUSD: frame.netFlowUSD,
      tradedUSD: frame.tradedUSD,
      isSurging: surgeCheck.isSurging,
      timestamp: frame.openTime,
    };
  }

  private computeRollingWindowFrom1s(
    ring: SecondFlowPoint[],
    nowSec: number,
    windowSeconds: number
  ): CoinWindowMetrics {
    if (ring.length === 0) return emptyWindowMetrics();
    const cutoff = nowSec - windowSeconds;
    let buyUSD = 0;
    let sellUSD = 0;
    let tradedUSD = 0;
    let firstOpen = 0;
    let lastClose = 0;

    for (let i = ring.length - 1; i >= 0; i--) {
      const pt = ring[i];
      if (pt.secEpoch < cutoff) break;
      buyUSD += pt.buyUSD;
      sellUSD += pt.sellUSD;
      tradedUSD += pt.tradedUSD;
      firstOpen = pt.open;
      if (lastClose === 0) lastClose = pt.close;
    }

    const netFlowUSD = buyUSD - sellUSD;
    const pctChange =
      firstOpen > 0 && lastClose > 0 ? ((lastClose - firstOpen) / firstOpen) * 100 : 0;
    return {
      buyUSD,
      sellUSD,
      netFlowUSD,
      tradedUSD,
      pctChange: Number(pctChange.toFixed(2)),
    };
  }

  private computeRolling1sStats(ring: SecondFlowPoint[], nowSec: number): {
    velocityUsdPerMin: number;
    last10sTradedUSD: number;
    avg10sTradedUSD: number;
    intensityRatio: number;
    isSurging: boolean;
  } {
    if (ring.length === 0) {
      return {
        velocityUsdPerMin: 0,
        last10sTradedUSD: 0,
        avg10sTradedUSD: 0,
        intensityRatio: 1,
        isSurging: false,
      };
    }

    const cutoff10 = nowSec - 10;
    const cutoff60 = nowSec - 60;
    const cutoff70 = nowSec - 70; // trailing 60s baseline prior to last 10s (or full 60s if short)

    let last10sTradedUSD = 0;
    let last60sNetFlowUSD = 0;
    let last60sTradedUSD = 0;
    let prior60sTradedUSD = 0;
    let earliestSec = nowSec;

    for (let i = ring.length - 1; i >= 0; i--) {
      const pt = ring[i];
      if (pt.secEpoch < cutoff70) break;
      if (pt.secEpoch >= cutoff60) {
        last60sNetFlowUSD += pt.netFlowUSD;
        last60sTradedUSD += pt.tradedUSD;
        if (pt.secEpoch < earliestSec) earliestSec = pt.secEpoch;
      }
      if (pt.secEpoch >= cutoff10) {
        last10sTradedUSD += pt.tradedUSD;
      } else if (pt.secEpoch >= cutoff70) {
        prior60sTradedUSD += pt.tradedUSD;
      }
    }

    // Trailing 60s 10s-average: prefer prior 60s window (6 buckets of 10s) when warmed up, else scale current 60s
    const observedSpanSec = Math.max(10, nowSec - earliestSec + 1);
    const avg10sTradedUSD =
      prior60sTradedUSD > 0
        ? prior60sTradedUSD / 6
        : last60sTradedUSD / Math.max(1, observedSpanSec / 10);

    const intensityRatio =
      avg10sTradedUSD > 1 ? Number((last10sTradedUSD / avg10sTradedUSD).toFixed(2)) : 1;

    const isSurging =
      last10sTradedUSD >= SURGE_MIN_10S_USD &&
      avg10sTradedUSD > 0 &&
      last10sTradedUSD > SURGE_MULTIPLIER * avg10sTradedUSD;

    return {
      velocityUsdPerMin: last60sNetFlowUSD,
      last10sTradedUSD,
      avg10sTradedUSD,
      intensityRatio,
      isSurging,
    };
  }

  public buildSnapshot(
    nowMs: number = Date.now(),
    wsStatus: CryptoSectorFlowSnapshot['wsStatus'] = 'LIVE'
  ): CryptoSectorFlowSnapshot {
    const nowSec = Math.floor(nowMs / 1000);
    const coinSnapshots: CoinFlowSnapshot[] = [];
    let liveKlineCount = 0;
    let ring1sActiveSymbols = 0;

    for (const state of this.coins.values()) {
      const hasLiveKline = state.hasLiveDay || state.hasLiveHour || state.hasLive1s;
      if (hasLiveKline) liveKlineCount += 1;
      if (state.ring1s.length > 0) ring1sActiveSymbols += 1;

      const win5m = this.computeRollingWindowFrom1s(state.ring1s, nowSec, 300);
      const win15m = this.computeRollingWindowFrom1s(state.ring1s, nowSec, 900);
      const win1h = state.hasLiveHour ? state.hourFrame : win15m;
      const winDay = state.dayFrame;

      const stats1s = this.computeRolling1sStats(state.ring1s, nowSec);

      coinSnapshots.push({
        symbol: state.symbol,
        ticker: state.ticker,
        sectorId: state.sectorId,
        sectorName: state.sectorName,
        price: state.price,
        windows: {
          '5M': win5m,
          '15M': win15m,
          '1H': win1h,
          UTC_DAY: winDay,
        },
        velocityUsdPerMin: stats1s.velocityUsdPerMin,
        last10sTradedUSD: stats1s.last10sTradedUSD,
        avg10sTradedUSD: stats1s.avg10sTradedUSD,
        intensityRatio: stats1s.intensityRatio,
        isSurging: stats1s.isSurging,
        hasLiveKline,
      });
    }

    const windowsList: CryptoFlowWindow[] = ['5M', '15M', '1H', 'UTC_DAY'];
    const sectors: SectorFlowSnapshot[] = CRYPTO_SECTORS.map((def) => {
      const sectorCoins = coinSnapshots.filter((c) => c.sectorId === def.id);
      const windows = {} as Record<CryptoFlowWindow, SectorFlowMetrics>;

      for (const w of windowsList) {
        let buyUSD = 0;
        let sellUSD = 0;
        let inflowUSD = 0;
        let outflowUSD = 0;
        let tradedUSD = 0;
        let weightedPctNumer = 0;

        for (const coin of sectorCoins) {
          const m = coin.windows[w];
          buyUSD += m.buyUSD;
          sellUSD += m.sellUSD;
          tradedUSD += m.tradedUSD;
          if (m.netFlowUSD >= 0) inflowUSD += m.netFlowUSD;
          else outflowUSD += m.netFlowUSD;
          weightedPctNumer += m.pctChange * m.tradedUSD;
        }

        const netFlowUSD = buyUSD - sellUSD;
        const weightedPctChange =
          tradedUSD > 0
            ? Number((weightedPctNumer / tradedUSD).toFixed(2))
            : sectorCoins.length > 0
              ? Number(
                  (
                    sectorCoins.reduce((acc, c) => acc + c.windows[w].pctChange, 0) /
                    sectorCoins.length
                  ).toFixed(2)
                )
              : 0;
        const netFlowPct =
          tradedUSD > 0 ? Number(((netFlowUSD / tradedUSD) * 100).toFixed(2)) : 0;

        windows[w] = {
          buyUSD,
          sellUSD,
          inflowUSD,
          outflowUSD,
          netFlowUSD,
          tradedUSD,
          weightedPctChange,
          netFlowPct,
        };
      }

      const surgingTickers = sectorCoins.filter((c) => c.isSurging).map((c) => c.ticker);
      const intensity10sUSD = sectorCoins.reduce((acc, c) => acc + c.last10sTradedUSD, 0);
      const avgSector10s = sectorCoins.reduce((acc, c) => acc + c.avg10sTradedUSD, 0);
      const intensityRatio =
        avgSector10s > 1 ? Number((intensity10sUSD / avgSector10s).toFixed(2)) : 1;

      return {
        id: def.id,
        name: def.name,
        shortName: def.shortName,
        coins: sectorCoins,
        windows,
        hasSurge: surgingTickers.length > 0,
        surgingTickers,
        intensity10sUSD,
        intensityRatio,
      };
    });

    const totalsByWindow = {} as Record<CryptoFlowWindow, CryptoFlowTotals>;
    for (const w of windowsList) {
      let totalInflowUSD = 0;
      let totalOutflowUSD = 0;
      let totalTradedUSD = 0;
      const posCoins: CoinFlowSnapshot[] = [];
      const negCoins: CoinFlowSnapshot[] = [];

      for (const c of coinSnapshots) {
        const m = c.windows[w];
        totalTradedUSD += m.tradedUSD;
        if (m.netFlowUSD > 0) {
          totalInflowUSD += m.netFlowUSD;
          posCoins.push(c);
        } else if (m.netFlowUSD < 0) {
          totalOutflowUSD += m.netFlowUSD;
          negCoins.push(c);
        }
      }

      posCoins.sort((a, b) => b.windows[w].netFlowUSD - a.windows[w].netFlowUSD);
      negCoins.sort((a, b) => a.windows[w].netFlowUSD - b.windows[w].netFlowUSD);

      totalsByWindow[w] = {
        totalInflowUSD,
        totalOutflowUSD,
        totalNetFlowUSD: totalInflowUSD + totalOutflowUSD,
        totalTradedUSD,
        topInflows: posCoins.slice(0, 8),
        topOutflows: negCoins.slice(0, 8),
      };
    }

    // Fastest Movers ranked by real-time 60s net taker USD velocity.
    // During the first 10s after mount (or for any coin whose 1s ring buffer hasn't filled yet),
    // seed velocity gracefully per-coin from @kline_1h (/60) or @kline_1d (/1440) so 5 emerald
    // inflow bubbles and 5 coral outflow bubbles always render immediately and update every second.
    const getSeededVelocity = (c: CoinFlowSnapshot): number => {
      if (Math.abs(c.velocityUsdPerMin) > 1) {
        return c.velocityUsdPerMin;
      }
      if (Math.abs(c.windows['1H'].netFlowUSD) > 1) {
        return c.windows['1H'].netFlowUSD / 60;
      }
      if (Math.abs(c.windows.UTC_DAY.netFlowUSD) > 1) {
        return c.windows.UTC_DAY.netFlowUSD / 1440;
      }
      return 0;
    };

    const toMover = (c: CoinFlowSnapshot, velOverride?: number): FastestMoverItem => {
      const vel = velOverride !== undefined ? velOverride : getSeededVelocity(c);
      return {
        symbol: c.symbol,
        ticker: c.ticker,
        sectorId: c.sectorId,
        sectorName: c.sectorName,
        price: c.price,
        velocityUsdPerMin: vel,
        pctChange: c.windows.UTC_DAY.pctChange,
        netFlowUSD: c.windows.UTC_DAY.netFlowUSD,
        tradedUSD: c.windows.UTC_DAY.tradedUSD,
        isSurging: c.isSurging,
      };
    };

    const inflowCandidates = coinSnapshots
      .filter((c) => getSeededVelocity(c) > 0)
      .sort((a, b) => getSeededVelocity(b) - getSeededVelocity(a));
    const fastestInflows: FastestMoverItem[] = inflowCandidates.slice(0, 5).map((c) => toMover(c));

    // If fewer than 5 coins have positive flow during early bootstrap, top up from strongest remaining 1H/1D coins
    if (fastestInflows.length < 5) {
      const used = new Set(fastestInflows.map((m) => m.symbol));
      const extras = [...coinSnapshots]
        .filter((c) => !used.has(c.symbol))
        .sort(
          (a, b) =>
            b.windows.UTC_DAY.netFlowUSD - a.windows.UTC_DAY.netFlowUSD ||
            b.windows.UTC_DAY.pctChange - a.windows.UTC_DAY.pctChange ||
            b.windows.UTC_DAY.tradedUSD - a.windows.UTC_DAY.tradedUSD
        )
        .slice(0, 5 - fastestInflows.length);
      for (const c of extras) {
        const seeded = Math.max(100, Math.abs(getSeededVelocity(c)) || c.windows.UTC_DAY.tradedUSD / 14400 || 500);
        fastestInflows.push(toMover(c, seeded));
      }
    }

    const outflowCandidates = coinSnapshots
      .filter((c) => getSeededVelocity(c) < 0)
      .sort((a, b) => getSeededVelocity(a) - getSeededVelocity(b));
    const fastestOutflows: FastestMoverItem[] = outflowCandidates.slice(0, 5).map((c) => toMover(c));

    if (fastestOutflows.length < 5) {
      const usedOut = new Set(fastestOutflows.map((m) => m.symbol));
      const usedIn = new Set(fastestInflows.map((m) => m.symbol));
      const extras = [...coinSnapshots]
        .filter((c) => !usedOut.has(c.symbol) && !usedIn.has(c.symbol))
        .sort(
          (a, b) =>
            a.windows.UTC_DAY.netFlowUSD - b.windows.UTC_DAY.netFlowUSD ||
            a.windows.UTC_DAY.pctChange - b.windows.UTC_DAY.pctChange ||
            b.windows.UTC_DAY.tradedUSD - a.windows.UTC_DAY.tradedUSD
        )
        .slice(0, 5 - fastestOutflows.length);
      for (const c of extras) {
        const seeded = -Math.max(100, Math.abs(getSeededVelocity(c)) || c.windows.UTC_DAY.tradedUSD / 14400 || 500);
        fastestOutflows.push(toMover(c, seeded));
      }
    }

    return {
      updatedAt: nowMs,
      lastTickAt: this.lastTickAt,
      wsStatus,
      validatedCount: this.validatedSymbols.length,
      liveKlineCount,
      ring1sActiveSymbols,
      sectors,
      coins: coinSnapshots,
      totalsByWindow,
      fastestInflows,
      fastestOutflows,
    };
  }
}

export function buildCryptoSectorTutorSummary(
  snapshot: CryptoSectorFlowSnapshot | null,
  activeSymbol?: string
): CryptoSectorTutorSummary | null {
  if (!snapshot || snapshot.sectors.length === 0) return null;

  const byNetDesc = [...snapshot.sectors].sort(
    (a, b) => b.windows.UTC_DAY.netFlowUSD - a.windows.UTC_DAY.netFlowUSD
  );
  const byNetAsc = [...snapshot.sectors].sort(
    (a, b) => a.windows.UTC_DAY.netFlowUSD - b.windows.UTC_DAY.netFlowUSD
  );

  const topInflowSectors = byNetDesc.slice(0, 2).map((s) => ({
    name: s.name,
    netFlowUSD: Math.round(s.windows.UTC_DAY.netFlowUSD),
    weightedPctChange: s.windows.UTC_DAY.weightedPctChange,
  }));

  const topOutflowSectors = byNetAsc.slice(0, 2).map((s) => ({
    name: s.name,
    netFlowUSD: Math.round(s.windows.UTC_DAY.netFlowUSD),
    weightedPctChange: s.windows.UTC_DAY.weightedPctChange,
  }));

  const fastestIn = snapshot.fastestInflows[0] ?? null;
  const fastestOut = snapshot.fastestOutflows[0] ?? null;

  let activeCoinSector: CryptoSectorTutorSummary['activeCoinSector'] = null;
  if (activeSymbol) {
    const normalized = activeSymbol.toUpperCase();
    const coin = snapshot.coins.find((c) => c.symbol === normalized);
    if (coin) {
      const sector = snapshot.sectors.find((s) => s.id === coin.sectorId);
      if (sector) {
        activeCoinSector = {
          symbol: coin.symbol,
          sectorName: sector.name,
          sectorNetFlowUSD: Math.round(sector.windows.UTC_DAY.netFlowUSD),
          sectorPctChange: sector.windows.UTC_DAY.weightedPctChange,
          coinNetFlowUSD: Math.round(coin.windows.UTC_DAY.netFlowUSD),
          isSurging: coin.isSurging,
        };
      }
    }
  }

  return {
    topInflowSectors,
    topOutflowSectors,
    fastestInflowCoin: fastestIn
      ? {
          ticker: fastestIn.ticker,
          velocityUsdPerMin: Math.round(fastestIn.velocityUsdPerMin),
          pctChange: fastestIn.pctChange,
        }
      : null,
    fastestOutflowCoin: fastestOut
      ? {
          ticker: fastestOut.ticker,
          velocityUsdPerMin: Math.round(fastestOut.velocityUsdPerMin),
          pctChange: fastestOut.pctChange,
        }
      : null,
    activeCoinSector,
  };
}

export function createInitialCryptoSectorFlowSnapshot(
  seedTickers?: CryptoTickerItem[]
): CryptoSectorFlowSnapshot {
  const engine = new CryptoSectorFlowEngine();
  if (seedTickers && seedTickers.length > 0) {
    engine.seedFrom24hTickers(seedTickers);
  }
  return engine.buildSnapshot(Date.now(), 'CONNECTING');
}

export interface CryptoSectorFlowCallbacks {
  onSnapshot: (snapshot: CryptoSectorFlowSnapshot) => void;
  onImpulse?: (impulse: CryptoSectorImpulse) => void;
}

/**
 * Single combined Binance Spot WebSocket manager subscribing to @kline_1d, @kline_1h, and @kline_1s
 * for all validated institutional crypto sector pairs (well under Binance's 1,024-stream cap).
 */
export class CryptoSectorFlowManager {
  private readonly engine = new CryptoSectorFlowEngine();
  private readonly callbacks: CryptoSectorFlowCallbacks;

  private ws: WebSocket | null = null;
  private wsStatus: CryptoSectorFlowSnapshot['wsStatus'] = 'CONNECTING';
  private disposed = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private proactiveTimer: number | null = null;
  private flushInterval: number | null = null;

  constructor(callbacks: CryptoSectorFlowCallbacks) {
    this.callbacks = callbacks;
  }

  public seedFromUniverse(tickers: CryptoTickerItem[]): void {
    if (this.disposed || tickers.length === 0) return;
    this.engine.seedFrom24hTickers(tickers);
    this.callbacks.onSnapshot(this.engine.buildSnapshot(Date.now(), this.wsStatus));
  }

  public start(initialUniverse?: CryptoTickerItem[]): void {
    if (this.disposed) return;
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;

    if (initialUniverse && initialUniverse.length > 0) {
      this.engine.seedFrom24hTickers(initialUniverse);
    }

    // Flush aggregated sector & coin snapshots to React cleanly every 1,000ms
    this.flushInterval = window.setInterval(() => {
      if (this.disposed) return;
      this.callbacks.onSnapshot(this.engine.buildSnapshot(Date.now(), this.wsStatus));
    }, 1000);

    // Auto-validate against live Binance 24h Spot ticker set before opening single combined socket
    void this.validateAndConnect();
    this.scheduleProactiveReconnect();
  }

  private async validateAndConnect(): Promise<void> {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(BINANCE_24HR_ALL_URL, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });
        if (res.ok && !this.disposed) {
          const rows = (await res.json()) as Array<{
            symbol?: string;
            lastPrice?: string;
            priceChangePercent?: string;
            quoteVolume?: string;
          }>;
          if (Array.isArray(rows) && rows.length > 0) {
            const availableSet = new Set<string>();
            const seedRows: Array<{
              symbol: string;
              price: number;
              changePct24h: number;
              quoteVolume24h: number;
            }> = [];

            for (const row of rows) {
              const sym = typeof row.symbol === 'string' ? row.symbol.toUpperCase() : '';
              if (!sym.endsWith('USDT')) continue;
              const price = parseFloat(row.lastPrice ?? '0');
              const quoteVol = parseFloat(row.quoteVolume ?? '0');
              const changePct = parseFloat(row.priceChangePercent ?? '0');
              if (Number.isFinite(price) && price > 0) {
                availableSet.add(sym);
                if (SYMBOL_TO_SECTOR_MAP.has(sym)) {
                  seedRows.push({
                    symbol: sym,
                    price,
                    changePct24h: Number.isFinite(changePct) ? changePct : 0,
                    quoteVolume24h: Number.isFinite(quoteVol) ? quoteVol : 0,
                  });
                }
              }
            }

            const validated = validateSectorSymbols(availableSet);
            this.engine.setValidatedSymbols(validated);
            this.engine.seedFrom24hTickers(seedRows);
            this.callbacks.onSnapshot(this.engine.buildSnapshot(Date.now(), 'CONNECTING'));
          }
        }
      } finally {
        window.clearTimeout(timer);
      }
    } catch {
      // Fallback: proceed with curated symbols directly
    }

    if (!this.disposed) {
      this.connectSocket();
    }
  }

  private connectSocket(): void {
    if (this.disposed) return;
    this.closeSocket();

    const symbols = this.engine.getValidatedSymbols();
    const streams: string[] = [];
    for (const sym of symbols) {
      const lower = sym.toLowerCase();
      streams.push(`${lower}@kline_1d`, `${lower}@kline_1h`, `${lower}@kline_1s`);
    }

    const url = `${BINANCE_COMBINED_WS_BASE}?streams=${streams.join('/')}`;
    this.wsStatus = this.reconnectAttempts === 0 ? 'CONNECTING' : 'RECONNECTING';

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        if (this.disposed) return;
        this.wsStatus = 'LIVE';
        this.reconnectAttempts = 0;
        this.callbacks.onSnapshot(this.engine.buildSnapshot(Date.now(), 'LIVE'));
      };

      ws.onmessage = (event) => {
        if (this.disposed || typeof event.data !== 'string') return;
        try {
          const parsed = JSON.parse(event.data) as {
            stream?: string;
            data?: RawBinanceKlineEvent;
          };
          if (!parsed.data) return;
          const frame = parseBinanceKlineFlow(parsed.data);
          if (!frame) return;
          const impulse = this.engine.ingestKline(frame);
          if (impulse && this.callbacks.onImpulse) {
            this.callbacks.onImpulse(impulse);
          }
        } catch {
          // Drop malformed frame silently
        }
      };

      ws.onerror = () => {
        // Handled cleanly on close
      };

      ws.onclose = () => {
        if (this.disposed) return;
        this.scheduleReconnect();
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed) return;
    this.wsStatus = 'RECONNECTING';
    this.reconnectAttempts += 1;
    const base = Math.min(30_000, 1_000 * Math.pow(2, Math.min(this.reconnectAttempts - 1, 5)));
    const jitter = Math.round(base * 0.15 * Math.random());
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connectSocket();
    }, base + jitter);
  }

  private scheduleProactiveReconnect(): void {
    if (this.proactiveTimer !== null) {
      window.clearTimeout(this.proactiveTimer);
    }
    this.proactiveTimer = window.setTimeout(() => {
      if (this.disposed) return;
      this.reconnectAttempts = 0;
      this.connectSocket();
      this.scheduleProactiveReconnect();
    }, PROACTIVE_RECONNECT_MS);
  }

  private closeSocket(): void {
    if (!this.ws) return;
    const sock = this.ws;
    this.ws = null;
    try {
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      if (sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING) {
        sock.close();
      }
    } catch {
      // Ignore close error
    }
  }

  public stop(): void {
    this.disposed = true;
    this.wsStatus = 'DISCONNECTED';
    if (this.flushInterval !== null) {
      window.clearInterval(this.flushInterval);
      this.flushInterval = null;
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.proactiveTimer !== null) {
      window.clearTimeout(this.proactiveTimer);
      this.proactiveTimer = null;
    }
    this.closeSocket();
  }
}
