import {
  assertTier1Clock,
  clampZScore,
  computeVolNormalizedZScore,
  type ClockedQuote,
  type CvdRingPoint,
  type FlowBurstImpulse,
  type OrderFlowPrint,
  type OrderPrintSide,
  type Tier1AllowedFreshness,
  type Tier1LiveSnapshot,
} from '../types/market';

export const BINANCE_SPOT_WS_URL =
  'wss://data-stream.binance.vision/stream?streams=btcusdt@aggTrade/ethusdt@aggTrade/solusdt@aggTrade/paxgusdt@aggTrade/btcusdt@kline_1s';

export const BINANCE_FUTURES_WS_URL =
  'wss://fstream.binance.com/market/stream?streams=btcusdt@markPrice/ethusdt@markPrice';

export const BINANCE_24HR_TICKER_URL =
  'https://data-api.binance.vision/api/v3/ticker/24hr?symbols=%5B%22BTCUSDT%22,%22ETHUSDT%22,%22SOLUSDT%22,%22PAXGUSDT%22%5D';

export const STALENESS_WATCHDOG_MS = 10_000;
export const PROACTIVE_RECONNECT_MS = (23 * 60 + 50) * 60 * 1000; // 23h50m
export const RING_BUFFER_CAPACITY = 120; // 120 seconds

// Calibration parameters for volatility-normalized Z-scores (regime-independent across price levels)
const CALIBRATION = {
  btcDailyVolPct: 1.85,
  paxgDailyVolPct: 0.72,
  btcPaxgRelVolPct: 1.45,
  ethBtcRelVolPct: 1.65,
  fundingMeanPct: 0.0075,
  fundingStdPct: 0.0041,
  baselineBtcPrice: 94_280,
  baselineEthPrice: 3_469.5,
  baselinePaxgPrice: 2_684.5,
  baselineFundingRate: 0.000142,
  baselineBtcCvdUsd: 412_600_000,
  baselinePaxgCvdUsd: 19_400_000,
};

export const CRYPTO_DEDICATED_NOTIONAL_USD = 2_000;
export const GOLD_DEDICATED_NOTIONAL_USD = 1_000;
export const MICRO_PACKET_INTERVAL_MS = 100;

export interface SecondBucket {
  secondEpoch: number;
  buyUsd: number;
  sellUsd: number;
  deltaUsd: number;
  tradeCount: number;
  lastPrice: number;
}

export interface AggTradePayload {
  s: string; // symbol e.g. BTCUSDT
  p: string; // price
  q: string; // quantity
  m: boolean; // true => buyer is maker => aggressive SELL
  T?: number;
}

export interface Kline1sPayload {
  s: string;
  k: {
    o: string;
    c: string;
    h: string;
    l: string;
    v: string;
    q: string;
  };
}

export interface MarkPricePayload {
  s: string;
  p: string; // mark price
  r: string; // funding rate
}

export function formatUsdCompact(usd: number): string {
  const sign = usd >= 0 ? '+' : '-';
  const abs = Math.abs(usd);
  if (abs >= 1_000_000_000) {
    return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  }
  if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    return `${sign}$${(abs / 1_000).toFixed(1)}K`;
  }
  return `${sign}$${abs.toFixed(0)}`;
}

/**
 * Strictly clock-isolated Tier-1 ratio computation.
 * Enforces that only LIVE_TICK (or degraded/baseline same-stream) assets participate.
 */
export function computeTier1Ratios(
  btc: ClockedQuote<Tier1AllowedFreshness>,
  eth: ClockedQuote<Tier1AllowedFreshness>,
  paxg: ClockedQuote<Tier1AllowedFreshness>,
  btcFundingRate: number,
  btcCvdSessionUsd: number
): Tier1LiveSnapshot['ratios'] {
  assertTier1Clock([btc, eth, paxg]);

  const btcPaxgVal = paxg.price > 0 ? btc.price / paxg.price : 35.12;
  const ethBtcVal = btc.price > 0 ? eth.price / btc.price : 0.0368;
  const fundingPct = btcFundingRate * 100;

  const btcPaxgRelDelta = btc.changePct - paxg.changePct;
  const ethBtcRelDelta = eth.changePct - btc.changePct;

  const btcPaxgZ = computeVolNormalizedZScore(btcPaxgRelDelta, 0, CALIBRATION.btcPaxgRelVolPct);
  const ethBtcZ = computeVolNormalizedZScore(ethBtcRelDelta, 0, CALIBRATION.ethBtcRelVolPct);

  // Blend funding rate Z-score with live CVD pressure
  const fundingZ = computeVolNormalizedZScore(
    fundingPct,
    CALIBRATION.fundingMeanPct,
    CALIBRATION.fundingStdPct
  );
  const cvdScale = btc.freshness === 'LIVE_TICK' ? 2_500_000 : 450_000_000;
  const cvdBias = clampZScore(btcCvdSessionUsd / cvdScale, 0.85);
  const fundingCvdZ = clampZScore(fundingZ * 0.72 + cvdBias * 0.28);

  return {
    btcPaxg: {
      value: Number(btcPaxgVal.toFixed(2)),
      zScore: btcPaxgZ,
      deltaPct: Number((btc.changePct - paxg.changePct).toFixed(2)),
    },
    ethBtc: {
      value: Number(ethBtcVal.toFixed(4)),
      zScore: ethBtcZ,
      deltaPct: Number((eth.changePct - btc.changePct).toFixed(2)),
    },
    btcFundingCvd: {
      valuePct: Number(fundingPct.toFixed(4)),
      zScore: fundingCvdZ,
      cvdDisplay: formatUsdCompact(btcCvdSessionUsd),
    },
  };
}

/**
 * Pure in-memory 1-second ring buffer for high-frequency Binance trade aggregation.
 * Absorbs arbitrary tick rates with zero React re-renders and flushes once per second.
 */
export class BinanceRingBuffer {
  private readonly capacity: number;
  private btcRing: SecondBucket[] = [];
  private paxgRing: SecondBucket[] = [];
  private cvdHistory: CvdRingPoint[] = [];

  private activeBtc: SecondBucket;
  private activePaxg: SecondBucket;

  private btcPrice = CALIBRATION.baselineBtcPrice;
  private btcOpenPrice = CALIBRATION.baselineBtcPrice / 1.0318;
  private ethPrice = CALIBRATION.baselineEthPrice;
  private ethOpenPrice = CALIBRATION.baselineEthPrice / 1.0236;
  private paxgPrice = CALIBRATION.baselinePaxgPrice;
  private paxgOpenPrice = CALIBRATION.baselinePaxgPrice / 1.0054;

  private btcFundingRate = CALIBRATION.baselineFundingRate;
  private ethFundingRate = 0.000115;

  private btcCvdSessionUsd = CALIBRATION.baselineBtcCvdUsd;
  private paxgCvdSessionUsd = CALIBRATION.baselinePaxgCvdUsd;

  private hasLiveBtc = false;
  private hasLiveEth = false;
  private hasLivePaxg = false;
  private hasSeededBtcOpen = false;
  private hasSeededEthOpen = false;
  private hasSeededPaxgOpen = false;
  private hasLiveBtcTrade = false;
  private hasLivePaxgTrade = false;
  private lastTickAt = 0;
  private printSeq = 0;

  private microPackets = new Map<
    string,
    {
      pillarId: 'crypto' | 'gold';
      symbol: string;
      displayTicker: string;
      side: OrderPrintSide;
      notionalUsd: number;
      qty: number;
      lastPrice: number;
      timestamp: number;
    }
  >();

  constructor(capacity: number = RING_BUFFER_CAPACITY) {
    this.capacity = capacity;
    this.activeBtc = this.createEmptyBucket(0, this.btcPrice);
    this.activePaxg = this.createEmptyBucket(0, this.paxgPrice);
  }

  private createEmptyBucket(secondEpoch: number, lastPrice: number): SecondBucket {
    return {
      secondEpoch,
      buyUsd: 0,
      sellUsd: 0,
      deltaUsd: 0,
      tradeCount: 0,
      lastPrice,
    };
  }

  public seed24hTickers(
    tickers: Array<{ symbol?: string; openPrice?: string; lastPrice?: string }>,
    nowMs: number = Date.now()
  ): void {
    for (const item of tickers) {
      const sym = item.symbol?.toUpperCase();
      const open = parseFloat(item.openPrice ?? '');
      const last = parseFloat(item.lastPrice ?? '');
      if (!Number.isFinite(open) || open <= 0) continue;

      if (sym === 'BTCUSDT') {
        this.btcOpenPrice = open;
        this.hasSeededBtcOpen = true;
        if (!this.hasLiveBtc && Number.isFinite(last) && last > 0) {
          this.btcPrice = last;
          this.lastTickAt = Math.max(this.lastTickAt, nowMs);
        }
      } else if (sym === 'ETHUSDT') {
        this.ethOpenPrice = open;
        this.hasSeededEthOpen = true;
        if (!this.hasLiveEth && Number.isFinite(last) && last > 0) {
          this.ethPrice = last;
          this.lastTickAt = Math.max(this.lastTickAt, nowMs);
        }
      } else if (sym === 'PAXGUSDT') {
        this.paxgOpenPrice = open;
        this.hasSeededPaxgOpen = true;
        if (!this.hasLivePaxg && Number.isFinite(last) && last > 0) {
          this.paxgPrice = last;
          this.lastTickAt = Math.max(this.lastTickAt, nowMs);
        }
      }
    }
  }

  public ingestAggTrade(
    payload: AggTradePayload,
    nowMs: number = Date.now()
  ): OrderFlowPrint | null {
    const symbol = payload.s?.toUpperCase();
    const price = parseFloat(payload.p);
    const qty = parseFloat(payload.q);
    if (!Number.isFinite(price) || !Number.isFinite(qty) || price <= 0 || qty <= 0) {
      return null;
    }

    const notionalUsd = price * qty;
    // Binance aggTrade: m === false => aggressive taker BUY; m === true => aggressive taker SELL
    const isBuy = !payload.m;
    const side: OrderPrintSide = isBuy ? 'BUY' : 'SELL';
    const signedDelta = isBuy ? notionalUsd : -notionalUsd;
    const ts = typeof payload.T === 'number' && Number.isFinite(payload.T) ? payload.T : nowMs;
    this.lastTickAt = nowMs;

    let pillarId: 'crypto' | 'gold' | null = null;
    let displayTicker = '';
    let dedicatedMin = CRYPTO_DEDICATED_NOTIONAL_USD;

    if (symbol === 'BTCUSDT') {
      pillarId = 'crypto';
      displayTicker = 'BTC';
      dedicatedMin = CRYPTO_DEDICATED_NOTIONAL_USD;
      if (!this.hasLiveBtc) {
        if (!this.hasSeededBtcOpen) this.btcOpenPrice = price;
        this.hasLiveBtc = true;
      }
      if (!this.hasLiveBtcTrade) {
        this.btcCvdSessionUsd = 0;
        this.hasLiveBtcTrade = true;
      }
      this.btcPrice = price;
      this.activeBtc.lastPrice = price;
      if (isBuy) this.activeBtc.buyUsd += notionalUsd;
      else this.activeBtc.sellUsd += notionalUsd;
      this.activeBtc.deltaUsd += signedDelta;
      this.activeBtc.tradeCount += 1;
      this.btcCvdSessionUsd += signedDelta;
    } else if (symbol === 'ETHUSDT') {
      pillarId = 'crypto';
      displayTicker = 'ETH';
      dedicatedMin = CRYPTO_DEDICATED_NOTIONAL_USD;
      if (!this.hasLiveEth) {
        if (!this.hasSeededEthOpen) this.ethOpenPrice = price;
        this.hasLiveEth = true;
      }
      this.ethPrice = price;
    } else if (symbol === 'SOLUSDT') {
      pillarId = 'crypto';
      displayTicker = 'SOL';
      dedicatedMin = CRYPTO_DEDICATED_NOTIONAL_USD;
    } else if (symbol === 'PAXGUSDT') {
      pillarId = 'gold';
      displayTicker = 'GOLD';
      dedicatedMin = GOLD_DEDICATED_NOTIONAL_USD;
      if (!this.hasLivePaxg) {
        if (!this.hasSeededPaxgOpen) this.paxgOpenPrice = price;
        this.hasLivePaxg = true;
      }
      if (!this.hasLivePaxgTrade) {
        this.paxgCvdSessionUsd = 0;
        this.hasLivePaxgTrade = true;
      }
      this.paxgPrice = price;
      this.activePaxg.lastPrice = price;
      if (isBuy) this.activePaxg.buyUsd += notionalUsd;
      else this.activePaxg.sellUsd += notionalUsd;
      this.activePaxg.deltaUsd += signedDelta;
      this.activePaxg.tradeCount += 1;
      this.paxgCvdSessionUsd += signedDelta;
    }

    if (!pillarId) return null;

    if (notionalUsd >= dedicatedMin) {
      return {
        id: `bn-${ts}-${++this.printSeq}`,
        pillarId,
        symbol,
        displayTicker,
        side,
        price,
        qty,
        notionalUsd,
        timestamp: ts,
        source: 'BINANCE',
      };
    }

    // Aggregate sub-$2K (Crypto) / sub-$1K (Gold) micro-fills into smooth 100ms pulse packets
    const bucketKey = `${pillarId}:${side}`;
    const existing = this.microPackets.get(bucketKey);
    if (existing) {
      existing.notionalUsd += notionalUsd;
      existing.qty += qty;
      existing.lastPrice = price;
      existing.timestamp = ts;
    } else {
      this.microPackets.set(bucketKey, {
        pillarId,
        symbol,
        displayTicker,
        side,
        notionalUsd,
        qty,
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
        id: `bn-pkt-${nowMs}-${++this.printSeq}`,
        pillarId: pkt.pillarId,
        symbol: pkt.symbol,
        displayTicker: pkt.displayTicker,
        side: pkt.side,
        price: pkt.lastPrice,
        qty: pkt.qty,
        notionalUsd: pkt.notionalUsd,
        timestamp: pkt.timestamp,
        source: 'BINANCE',
        isPacket: true,
      });
    }
    this.microPackets.clear();
    return emitted;
  }

  public ingestKline1s(payload: Kline1sPayload, nowMs: number = Date.now()): void {
    const close = parseFloat(payload.k?.c);
    if (!Number.isFinite(close) || close <= 0) return;
    this.lastTickAt = nowMs;
    if (payload.s?.toUpperCase() === 'BTCUSDT') {
      if (!this.hasLiveBtc) {
        if (!this.hasSeededBtcOpen) this.btcOpenPrice = close;
        this.hasLiveBtc = true;
      }
      this.btcPrice = close;
    }
  }

  public ingestMarkPrice(payload: MarkPricePayload, nowMs: number = Date.now()): void {
    const symbol = payload.s?.toUpperCase();
    const rate = parseFloat(payload.r);
    if (!Number.isFinite(rate)) return;
    this.lastTickAt = nowMs;

    if (symbol === 'BTCUSDT') {
      this.btcFundingRate = rate;
    } else if (symbol === 'ETHUSDT') {
      this.ethFundingRate = rate;
    }
  }

  private detectSpike(
    bucket: SecondBucket,
    history: SecondBucket[],
    pillarId: 'crypto' | 'gold',
    symbol: 'BTCUSDT' | 'PAXGUSDT',
    minNotionalUsd: number,
    nowMs: number
  ): FlowBurstImpulse | null {
    const absDelta = Math.abs(bucket.deltaUsd);
    if (absDelta < minNotionalUsd) return null;

    // Adaptive baseline over recent ring buckets so spikes respond to real orderbook aggression
    const recent = history.slice(-20);
    const meanAbs =
      recent.length >= 4
        ? recent.reduce((acc, b) => acc + Math.abs(b.deltaUsd), 0) / recent.length
        : minNotionalUsd * 0.65;

    const threshold = Math.max(minNotionalUsd, meanAbs * 1.65);
    if (absDelta < threshold) return null;

    const ratio = absDelta / threshold;
    const intensity = Math.min(1, Math.max(0.4, 0.45 + (ratio - 1) * 0.28));
    const particleCount = Math.min(18, Math.max(5, Math.round(5 + ratio * 4)));

    return {
      pillarId,
      tone: bucket.deltaUsd >= 0 ? 'inflow' : 'outflow',
      intensity,
      particleCount,
      notionalUsd: absDelta,
      symbol,
      timestamp: nowMs,
    };
  }

  /**
   * Flushes the active 1-second ring buckets, emits any aggressive volume spike bursts,
   * and returns a consolidated clock-isolated Tier1LiveSnapshot.
   */
  public flushSecond(
    nowMs: number = Date.now(),
    socketConnected: boolean = true
  ): { snapshot: Tier1LiveSnapshot; bursts: FlowBurstImpulse[] } {
    const secondEpoch = Math.floor(nowMs / 1000);
    const btcCommitted = { ...this.activeBtc, secondEpoch };
    const paxgCommitted = { ...this.activePaxg, secondEpoch };

    const bursts: FlowBurstImpulse[] = [];
    const btcBurst = this.detectSpike(
      btcCommitted,
      this.btcRing,
      'crypto',
      'BTCUSDT',
      95_000,
      nowMs
    );
    if (btcBurst) bursts.push(btcBurst);

    const paxgBurst = this.detectSpike(
      paxgCommitted,
      this.paxgRing,
      'gold',
      'PAXGUSDT',
      14_000,
      nowMs
    );
    if (paxgBurst) bursts.push(paxgBurst);

    // Append into fixed-size ring buffers
    this.btcRing.push(btcCommitted);
    if (this.btcRing.length > this.capacity) {
      this.btcRing.shift();
    }
    this.paxgRing.push(paxgCommitted);
    if (this.paxgRing.length > this.capacity) {
      this.paxgRing.shift();
    }

    // Reset active 1-second accumulators
    this.activeBtc = this.createEmptyBucket(secondEpoch + 1, this.btcPrice);
    this.activePaxg = this.createEmptyBucket(secondEpoch + 1, this.paxgPrice);

    // 10-second staleness watchdog
    const hasReceivedTicks = this.lastTickAt > 0;
    const isStale = hasReceivedTicks && nowMs - this.lastTickAt > STALENESS_WATCHDOG_MS;
    const freshness: Tier1AllowedFreshness =
      !socketConnected || isStale
        ? 'DEGRADED'
        : hasReceivedTicks
          ? 'LIVE_TICK'
          : 'BASELINE_SIM';

    const btcChangePct =
      this.btcOpenPrice > 0 ? ((this.btcPrice - this.btcOpenPrice) / this.btcOpenPrice) * 100 : 3.18;
    const ethChangePct =
      this.ethOpenPrice > 0 ? ((this.ethPrice - this.ethOpenPrice) / this.ethOpenPrice) * 100 : 2.36;
    const paxgChangePct =
      this.paxgOpenPrice > 0
        ? ((this.paxgPrice - this.paxgOpenPrice) / this.paxgOpenPrice) * 100
        : 0.54;

    const btcQuote: ClockedQuote<Tier1AllowedFreshness> = {
      symbol: 'BTCUSDT',
      price: this.btcPrice,
      changePct: Number(btcChangePct.toFixed(2)),
      updatedAt: this.lastTickAt || nowMs,
      freshness,
    };
    const ethQuote: ClockedQuote<Tier1AllowedFreshness> = {
      symbol: 'ETHUSDT',
      price: this.ethPrice,
      changePct: Number(ethChangePct.toFixed(2)),
      updatedAt: this.lastTickAt || nowMs,
      freshness,
    };
    const paxgQuote: ClockedQuote<Tier1AllowedFreshness> = {
      symbol: 'PAXGUSDT',
      price: this.paxgPrice,
      changePct: Number(paxgChangePct.toFixed(2)),
      updatedAt: this.lastTickAt || nowMs,
      freshness,
    };

    const ratios = computeTier1Ratios(
      btcQuote,
      ethQuote,
      paxgQuote,
      this.btcFundingRate,
      this.btcCvdSessionUsd
    );

    const btcReturnZ = computeVolNormalizedZScore(btcChangePct, 0, CALIBRATION.btcDailyVolPct);
    const liveCvdPulse =
      freshness === 'LIVE_TICK' ? clampZScore(this.btcCvdSessionUsd / 4_000_000, 0.35) : 0;
    const btcPriceZScore = clampZScore(btcReturnZ + liveCvdPulse);

    const paxgReturnZ = computeVolNormalizedZScore(paxgChangePct, 0, CALIBRATION.paxgDailyVolPct);
    const paxgCvdPulse =
      freshness === 'LIVE_TICK' ? clampZScore(this.paxgCvdSessionUsd / 350_000, 0.3) : 0;
    const paxgPriceZScore = clampZScore(paxgReturnZ + paxgCvdPulse);

    // Append strictly ascending 1-second CVD point into ring history
    const lastPoint = this.cvdHistory[this.cvdHistory.length - 1];
    if (this.cvdHistory.length === 0) {
      // Seed a quiet 20-second zero lead-in so the chart renders a crisp horizontal zero baseline immediately
      const leadInPoints = 20;
      const startSec = secondEpoch - leadInPoints;
      for (let i = 0; i < leadInPoints; i++) {
        this.cvdHistory.push({
          time: startSec + i,
          btcCvdUsd: 0,
          paxgCvdUsd: 0,
        });
      }
    }
    const nextTime = lastPoint ? Math.max(lastPoint.time + 1, secondEpoch) : secondEpoch;
    const liveBtcCvd = this.hasLiveBtcTrade ? this.btcCvdSessionUsd : 0;
    const livePaxgCvd = this.hasLivePaxgTrade ? this.paxgCvdSessionUsd : 0;
    this.cvdHistory.push({
      time: nextTime,
      btcCvdUsd: Number(liveBtcCvd.toFixed(2)),
      paxgCvdUsd: Number(livePaxgCvd.toFixed(2)),
    });
    if (this.cvdHistory.length > this.capacity) {
      this.cvdHistory.shift();
    }

    return {
      snapshot: {
        freshness,
        connected: socketConnected && !isStale && hasReceivedTicks,
        lastTickAt: this.lastTickAt,
        btc: btcQuote,
        eth: ethQuote,
        paxg: paxgQuote,
        btcFundingRate: this.btcFundingRate,
        ethFundingRate: this.ethFundingRate,
        btcCvd1sUsd: btcCommitted.deltaUsd,
        btcCvdSessionUsd: this.btcCvdSessionUsd,
        paxgCvd1sUsd: paxgCommitted.deltaUsd,
        paxgCvdSessionUsd: this.paxgCvdSessionUsd,
        cvdHistory: this.cvdHistory.slice(),
        btcPriceZScore,
        paxgPriceZScore,
        ratios,
      },
      bursts,
    };
  }

  public getRingLength(): number {
    return this.btcRing.length;
  }
}

export function createInitialTier1Snapshot(): Tier1LiveSnapshot {
  const buffer = new BinanceRingBuffer();
  return buffer.flushSecond(Date.now(), true).snapshot;
}

export interface BinanceStreamCallbacks {
  onSnapshot: (snapshot: Tier1LiveSnapshot) => void;
  onFlowBurst: (impulse: FlowBurstImpulse) => void;
  onOrderPrint?: (print: OrderFlowPrint) => void;
}

/**
 * Live 24/7 Binance Spot + Futures WebSocket manager with:
 * - In-memory 1-second ring buffer (flushes to React once per second)
 * - Direct order-sized trade print emission + 100ms micro-packet aggregation
 * - Exponential-backoff auto-reconnect
 * - Proactive 23h50m reconnect timer
 * - 10-second staleness watchdog -> DEGRADED
 */
export class BinanceStreamManager {
  private readonly buffer = new BinanceRingBuffer();
  private readonly callbacks: BinanceStreamCallbacks;

  private spotSocket: WebSocket | null = null;
  private futuresSocket: WebSocket | null = null;
  private spotConnected = false;
  private futuresConnected = false;

  private spotReconnectAttempt = 0;
  private futuresReconnectAttempt = 0;
  private spotReconnectTimer: number | null = null;
  private futuresReconnectTimer: number | null = null;

  private flushIntervalId: number | null = null;
  private microPacketIntervalId: number | null = null;
  private proactiveReconnectTimerId: number | null = null;
  private disposed = false;

  constructor(callbacks: BinanceStreamCallbacks) {
    this.callbacks = callbacks;
  }

  public start(): void {
    if (this.disposed) return;
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') {
      return;
    }

    void this.hydrate24hTickers();
    this.connectSpot();
    this.connectFutures();

    // Flush ring buffer once per second (never setState on raw ticks)
    this.flushIntervalId = window.setInterval(() => {
      if (this.disposed) return;
      const anyConnected = this.spotConnected || this.futuresConnected;
      const { snapshot, bursts } = this.buffer.flushSecond(Date.now(), anyConnected);
      for (const burst of bursts) {
        this.callbacks.onFlowBurst(burst);
      }
      this.callbacks.onSnapshot(snapshot);
    }, 1000);

    // Flush aggregated sub-threshold micro-fills every 100ms into smooth imperative pulse packets
    this.microPacketIntervalId = window.setInterval(() => {
      if (this.disposed || !this.callbacks.onOrderPrint) return;
      const packets = this.buffer.flushMicroPackets(Date.now());
      for (const pkt of packets) {
        this.callbacks.onOrderPrint(pkt);
      }
    }, MICRO_PACKET_INTERVAL_MS);

    // Proactive 23h50m reconnect before Binance's 24h connection limit
    this.scheduleProactiveReconnect();
  }

  private async hydrate24hTickers(): Promise<void> {
    if (typeof fetch === 'undefined') return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(BINANCE_24HR_TICKER_URL, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok || this.disposed) return;
      const json = (await res.json()) as Array<{
        symbol?: string;
        openPrice?: string;
        lastPrice?: string;
      }>;
      if (Array.isArray(json)) {
        this.buffer.seed24hTickers(json, Date.now());
      }
    } catch {
      // Graceful fallback: live ticks still anchor openPrice cleanly
    } finally {
      window.clearTimeout(timer);
    }
  }

  public stop(): void {
    this.disposed = true;
    if (this.flushIntervalId !== null) {
      window.clearInterval(this.flushIntervalId);
      this.flushIntervalId = null;
    }
    if (this.microPacketIntervalId !== null) {
      window.clearInterval(this.microPacketIntervalId);
      this.microPacketIntervalId = null;
    }
    if (this.proactiveReconnectTimerId !== null) {
      window.clearTimeout(this.proactiveReconnectTimerId);
      this.proactiveReconnectTimerId = null;
    }
    if (this.spotReconnectTimer !== null) {
      window.clearTimeout(this.spotReconnectTimer);
      this.spotReconnectTimer = null;
    }
    if (this.futuresReconnectTimer !== null) {
      window.clearTimeout(this.futuresReconnectTimer);
      this.futuresReconnectTimer = null;
    }
    this.closeSocket(this.spotSocket);
    this.closeSocket(this.futuresSocket);
    this.spotSocket = null;
    this.futuresSocket = null;
    this.spotConnected = false;
    this.futuresConnected = false;
  }

  private scheduleProactiveReconnect(): void {
    if (this.proactiveReconnectTimerId !== null) {
      window.clearTimeout(this.proactiveReconnectTimerId);
    }
    this.proactiveReconnectTimerId = window.setTimeout(() => {
      if (this.disposed) return;
      this.spotReconnectAttempt = 0;
      this.futuresReconnectAttempt = 0;
      this.closeSocket(this.spotSocket);
      this.closeSocket(this.futuresSocket);
      this.connectSpot();
      this.connectFutures();
      this.scheduleProactiveReconnect();
    }, PROACTIVE_RECONNECT_MS);
  }

  private closeSocket(ws: WebSocket | null): void {
    if (!ws) return;
    try {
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

  private computeBackoffMs(attempt: number): number {
    const exp = Math.min(30_000, 1000 * Math.pow(2, Math.min(attempt, 5)));
    const jitter = Math.round(exp * 0.15 * Math.random());
    return exp + jitter;
  }

  private connectSpot(): void {
    if (this.disposed) return;
    this.closeSocket(this.spotSocket);

    try {
      const ws = new WebSocket(BINANCE_SPOT_WS_URL);
      this.spotSocket = ws;

      ws.onopen = () => {
        if (this.disposed) return;
        this.spotConnected = true;
        this.spotReconnectAttempt = 0;
      };

      ws.onmessage = (event) => {
        if (this.disposed || typeof event.data !== 'string') return;
        try {
          const parsed = JSON.parse(event.data) as { stream?: string; data?: Record<string, unknown> };
          const stream = parsed.stream ?? '';
          const data = parsed.data;
          if (!data) return;

          if (stream.endsWith('@aggTrade')) {
            const dedicatedPrint = this.buffer.ingestAggTrade(
              data as unknown as AggTradePayload,
              Date.now()
            );
            if (dedicatedPrint && this.callbacks.onOrderPrint) {
              this.callbacks.onOrderPrint(dedicatedPrint);
            }
          } else if (stream.endsWith('@kline_1s')) {
            this.buffer.ingestKline1s(data as unknown as Kline1sPayload, Date.now());
          }
        } catch {
          // Drop malformed frame silently
        }
      };

      ws.onerror = () => {
        this.spotConnected = false;
      };

      ws.onclose = () => {
        this.spotConnected = false;
        if (this.disposed) return;
        const delay = this.computeBackoffMs(this.spotReconnectAttempt++);
        this.spotReconnectTimer = window.setTimeout(() => this.connectSpot(), delay);
      };
    } catch {
      this.spotConnected = false;
      const delay = this.computeBackoffMs(this.spotReconnectAttempt++);
      this.spotReconnectTimer = window.setTimeout(() => this.connectSpot(), delay);
    }
  }

  private connectFutures(): void {
    if (this.disposed) return;
    this.closeSocket(this.futuresSocket);

    try {
      const ws = new WebSocket(BINANCE_FUTURES_WS_URL);
      this.futuresSocket = ws;

      ws.onopen = () => {
        if (this.disposed) return;
        this.futuresConnected = true;
        this.futuresReconnectAttempt = 0;
      };

      ws.onmessage = (event) => {
        if (this.disposed || typeof event.data !== 'string') return;
        try {
          const parsed = JSON.parse(event.data) as { stream?: string; data?: Record<string, unknown> };
          const stream = parsed.stream ?? '';
          const data = parsed.data;
          if (!data) return;

          if (stream.endsWith('@markPrice')) {
            this.buffer.ingestMarkPrice(data as unknown as MarkPricePayload, Date.now());
          }
        } catch {
          // Drop malformed frame silently
        }
      };

      ws.onerror = () => {
        this.futuresConnected = false;
      };

      ws.onclose = () => {
        this.futuresConnected = false;
        if (this.disposed) return;
        const delay = this.computeBackoffMs(this.futuresReconnectAttempt++);
        this.futuresReconnectTimer = window.setTimeout(() => this.connectFutures(), delay);
      };
    } catch {
      this.futuresConnected = false;
      const delay = this.computeBackoffMs(this.futuresReconnectAttempt++);
      this.futuresReconnectTimer = window.setTimeout(() => this.connectFutures(), delay);
    }
  }
}
