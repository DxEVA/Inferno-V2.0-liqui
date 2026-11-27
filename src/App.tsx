/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { CryptoFlowWorkspace } from './components/CryptoFlowWorkspace';
import type { CryptoSectorFlowCanvasHandle } from './components/CryptoSectorFlowCanvas';
import { FearGreedPanel } from './components/FearGreedPanel';
import { GlobalSessionsMap } from './components/GlobalSessionsMap';
import { InfernoDeskWorkspace } from './components/InfernoDeskWorkspace';
import {
  LiquidityFlowCanvas,
  type AnchorWhaleFlash,
  type LiquidityFlowCanvasHandle,
} from './components/LiquidityFlowCanvas';
import { LiveWhaleRibbon } from './components/LiveWhaleRibbon';
import { MobileBottomNav } from './components/MobileBottomNav';
import { SettingsModal } from './components/SettingsModal';
import { SocraticTutorDrawer } from './components/SocraticTutorDrawer';
import { TelemetryDeck } from './components/TelemetryDeck';
import { TopHeader, type TerminalLens } from './components/TopHeader';
import {
  computeLatestWilderN,
  type BacktestRunResult,
} from './quant/backtestEngine';
import {
  candlesToInfernoCandles,
  executeChartAnnotationTool,
  volumeProfileResultToSnapshot,
  type AiChartAnnotation,
} from './quant/chartAnnotations';
import {
  auditCardToFunctionResponse,
  runCraneStrikeAudit,
  scanCraneRadar,
  type CraneAuditMacroBridge,
} from './quant/craneAuditRunner';
import { evaluateCraneStrike } from './quant/craneStrike';
import { computeGannSquareOf9 } from './quant/gann';
import { computeDualHurst } from './quant/hurst';
import type { OrderBlockZone } from './quant/infernoCore';
import { detectOrderBlocks } from './quant/orderBlocks';
import type {
  Candle,
  InfernoInterval,
  InfernoSymbol,
  OrderBookSnapshot,
  TradeDirection,
} from './quant/types';
import { computeVolumeProfile } from './quant/volumeProfile';
import {
  BinanceStreamManager,
  createInitialTier1Snapshot,
  formatUsdCompact,
} from './services/binanceStream';
import {
  buildCryptoSectorTutorSummary,
  createInitialCryptoSectorFlowSnapshot,
  CryptoSectorFlowManager,
  type CryptoSectorFlowSnapshot,
} from './services/cryptoSectorFlow';
import {
  fetchBinanceUsdtUniverse,
  getInitialCryptoUniverse,
  UNIVERSE_CACHE_TTL_MS,
  type CryptoTickerItem,
} from './services/cryptoUniverse';
import {
  createBaselineTier2Snapshot,
  fetchEulerpoolMacroSnapshot,
  getStoredEulerpoolToken,
  saveEulerpoolToken,
} from './services/eulerpoolAdapter';
import {
  FinnhubStreamManager,
  getStoredFinnhubApiKey,
  getStoredWhaleThresholds,
  isUsMarketOpen,
  saveFinnhubApiKey,
  saveWhaleThresholds,
  type FinnhubStatusSnapshot,
} from './services/finnhubStream';
import {
  fetchBtcPaxgRatioHistory,
  fetchFuturesDerivativesMetrics,
  fetchHistoricalCandles,
  fetchInitialOrderBook,
  fetchPerpMarkBasisPct,
  getHtfIntervalForLtf,
  InfernoMarketFeed,
  mergeLiveKline,
} from './services/infernoCandleService';
import {
  BASELINE_MACRO_SNAPSHOT,
  loadOfficialMacroSnapshot,
  readMacroCache,
} from './services/macroService';
import {
  armStopLimitOrder,
  buildGateAuditSnapshot,
  cancelPendingOrder,
  computeDisciplineAnalytics,
  createInitialPaperJournalState,
  evaluatePendingStopLimits,
  executeFifoPaperOrder,
  loadPaperJournalState,
  processLiveTrailingStops,
  savePaperJournalState,
  updateLotTrailingConfig,
  type ExecutionClass,
  type PaperJournalState,
  type PaperLot,
  type PaperOrderType,
  type TrailingStopMode,
} from './services/paperJournal';
import {
  buildTutorTelemetryContext,
  fetchTutorServerStatus,
  getStoredTutorModel,
  saveTutorModel,
  type TutorChatMessage,
  type TutorRichAttachment,
  type TutorToolCallItem,
  type TutorToolExecutionBundle,
  type TutorToolResponseItem,
} from './services/socraticTutorService';
import { composeDashboardSnapshot } from './services/snapshotComposer';
import type { PillarId, TelemetryTabId, Timeframe, TrailContrast } from './types/liquidity';
import {
  getWhaleThresholdForPillar,
  type OfficialMacroSnapshot,
  type OrderFlowPrint,
  type Tier1LiveSnapshot,
  type Tier2MacroSnapshot,
  type WhalePrintEvent,
  type WhaleThresholds,
} from './types/market';
import { applySurgeTransform, formatZScore } from './utils/liquidityModel';
import {
  computeTradfiMacroSentiment,
  FALLBACK_SENTIMENT_RESPONSE,
  fetchSentimentSnapshot,
  type SentimentApiResponse,
} from './utils/sentimentModel';
import {
  installSessionErrorCollector,
  runFullSystemAudit,
  type SystemAuditReport,
} from './utils/systemAudit';

const EULERPOOL_POLL_INTERVAL_MS = 15 * 60 * 1000; // 15m cadence
const SENTIMENT_POLL_INTERVAL_MS = 60 * 60 * 1000; // 1h cadence
const WHALE_RIBBON_MAX_ITEMS = 12;
const ANCHOR_FLASH_HOLD_MS = 1800;
const ANCHOR_FLASH_FADE_MS = 320;

export default function App() {
  const canvasRef = useRef<LiquidityFlowCanvasHandle | null>(null);
  const cryptoFlowCanvasRef = useRef<CryptoSectorFlowCanvasHandle | null>(null);
  const cryptoSectorFlowManagerRef = useRef<CryptoSectorFlowManager | null>(null);

  // Tri-lens navigation state (defaults to GLOBAL FLOW so Lens 1 stays primary on load)
  const [activeLens, setActiveLens] = useState<TerminalLens>('global-flow');
  const [tutorOpen, setTutorOpen] = useState<boolean>(false);

  // Install lightweight global session error collector once for System Diagnostics Suite D
  useEffect(() => {
    installSessionErrorCollector();
  }, []);

  // Lens 1 state
  const [timeframe, setTimeframe] = useState<Timeframe>('1D');
  const [selectedAnchor, setSelectedAnchor] = useState<PillarId | null>(null);
  const [activeTab, setActiveTab] = useState<TelemetryTabId>('btc-gold-cvd');
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [surgeEnabled, setSurgeEnabled] = useState<boolean>(false);
  const [trailContrast, setTrailContrast] = useState<TrailContrast>('standard');

  // Strictly clock-isolated state slices
  const [tier1, setTier1] = useState<Tier1LiveSnapshot>(() => createInitialTier1Snapshot());
  const [tier2, setTier2] = useState<Tier2MacroSnapshot>(() => createBaselineTier2Snapshot());
  const [macro, setMacro] = useState<OfficialMacroSnapshot>(
    () => readMacroCache() ?? BASELINE_MACRO_SNAPSHOT
  );
  const [eulerpoolToken, setEulerpoolToken] = useState<string>(() => getStoredEulerpoolToken());
  const [finnhubApiKey, setFinnhubApiKey] = useState<string>(() => getStoredFinnhubApiKey());
  const [finnhubStatus, setFinnhubStatus] = useState<FinnhubStatusSnapshot>(() => ({
    configured: getStoredFinnhubApiKey().length > 0,
    connected: false,
    usMarketOpen: isUsMarketOpen(),
    lastTradeAtByPillar: {},
  }));
  const [whaleThresholds, setWhaleThresholds] = useState<WhaleThresholds>(() =>
    getStoredWhaleThresholds()
  );
  const [whalePrints, setWhalePrints] = useState<WhalePrintEvent[]>([]);
  const [anchorFlashes, setAnchorFlashes] = useState<
    Partial<Record<Exclude<PillarId, 'net-liquidity-core'>, AnchorWhaleFlash>>
  >({});

  // Lens 2 (Inferno Desk) state — stays hydrated once opened even when switching back to GLOBAL FLOW
  const [infernoHydrated, setInfernoHydrated] = useState<boolean>(false);
  const [infernoSymbol, setInfernoSymbol] = useState<InfernoSymbol>('BTCUSDT');
  const [infernoInterval, setInfernoInterval] = useState<InfernoInterval>('15m');
  const [infernoDirection, setInfernoDirection] = useState<TradeDirection>('LONG');
  const [infernoCandles, setInfernoCandles] = useState<Candle[]>([]);
  const [infernoHtfCandles, setInfernoHtfCandles] = useState<Candle[]>([]);
  const [btcPaxgRatioHistory, setBtcPaxgRatioHistory] = useState<number[]>([]);
  const [infernoOrderBook, setInfernoOrderBook] = useState<OrderBookSnapshot | null>(null);
  const [infernoMarkBasisPct, setInfernoMarkBasisPct] = useState<number>(0);
  const [infernoDerivativesMetrics, setInfernoDerivativesMetrics] = useState<{
    fundingRateZScore?: number;
    oiDeltaFlushPct?: number;
  }>({});
  const [infernoLoading, setInfernoLoading] = useState<boolean>(false);
  const [infernoError, setInfernoError] = useState<string | null>(null);
  const [infernoWsStatus, setInfernoWsStatus] = useState<
    'CONNECTING' | 'LIVE' | 'RECONNECTING' | 'DISCONNECTED'
  >('DISCONNECTED');

  // Expanded Crypto Universe (5m cached), Global Sentiment (1h cached), & Crypto Sector Flow (1s combined WS)
  const [cryptoUniverse, setCryptoUniverse] = useState<CryptoTickerItem[]>(() =>
    getInitialCryptoUniverse()
  );
  const [cryptoSectorFlow, setCryptoSectorFlow] = useState<CryptoSectorFlowSnapshot>(() =>
    createInitialCryptoSectorFlowSnapshot(getInitialCryptoUniverse())
  );
  const [sentiment, setSentiment] = useState<SentimentApiResponse>(
    () => FALLBACK_SENTIMENT_RESPONSE
  );

  const infernoHtfInterval = getHtfIntervalForLtf(infernoInterval);

  useEffect(() => {
    if (activeLens === 'inferno-desk' && !infernoHydrated) {
      setInfernoHydrated(true);
    }
  }, [activeLens, infernoHydrated]);

  // FIFO Paper-Trading Journal + Local Lab Backtest + Socratic Tutor state (persisted across lens/dock switches)
  const [journalState, setJournalState] = useState<PaperJournalState>(() =>
    loadPaperJournalState()
  );
  const [lastBacktest, setLastBacktest] = useState<BacktestRunResult | null>(null);
  const [tutorModel, setTutorModel] = useState<string>(() => getStoredTutorModel());
  const [tutorMessages, setTutorMessages] = useState<TutorChatMessage[]>([]);
  const [tutorEngineMode, setTutorEngineMode] = useState<'GEMINI' | 'OFFLINE'>('GEMINI');
  const [tutorServerConfigured, setTutorServerConfigured] = useState<boolean | null>(null);
  const userToggledTutorModeRef = useRef<boolean>(false);

  // Dedicated AI chart annotations state (auto-cleared on symbol or interval switch)
  const [aiAnnotations, setAiAnnotations] = useState<AiChartAnnotation[]>([]);
  const aiAnnotationsRef = useRef<AiChartAnnotation[]>(aiAnnotations);
  aiAnnotationsRef.current = aiAnnotations;
  const visibleCandleRangeRef = useRef<{ startIdx: number; endIdx: number }>({
    startIdx: 0,
    endIdx: 0,
  });

  useEffect(() => {
    setAiAnnotations([]);
    aiAnnotationsRef.current = [];
  }, [infernoSymbol, infernoInterval]);

  useEffect(() => {
    let active = true;
    fetchTutorServerStatus().then((status) => {
      if (!active) return;
      setTutorServerConfigured(status.configured);
      if (!userToggledTutorModeRef.current) {
        setTutorEngineMode(status.configured ? 'GEMINI' : 'OFFLINE');
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleTutorEngineModeChange = (
    nextMode: 'GEMINI' | 'OFFLINE',
    userInitiated = false
  ) => {
    if (userInitiated) {
      userToggledTutorModeRef.current = true;
    }
    setTutorEngineMode(nextMode);
  };

  useEffect(() => {
    savePaperJournalState(journalState);
  }, [journalState]);

  // Live refs for zero-restart order-flow routing and clean flash timer cleanup
  const whaleThresholdsRef = useRef<WhaleThresholds>(whaleThresholds);
  whaleThresholdsRef.current = whaleThresholds;

  const flashTimersRef = useRef<
    Partial<
      Record<
        Exclude<PillarId, 'net-liquidity-core'>,
        { fadeTimer: number; removeTimer: number }
      >
    >
  >({});

  const burstTimersRef = useRef<number[]>([]);

  useEffect(() => {
    const timersMap = flashTimersRef.current;
    const burstTimers = burstTimersRef.current;
    return () => {
      for (const entry of Object.values(timersMap)) {
        if (entry) {
          window.clearTimeout(entry.fadeTimer);
          window.clearTimeout(entry.removeTimer);
        }
      }
      for (const tid of burstTimers) {
        window.clearTimeout(tid);
      }
    };
  }, []);

  const triggerAnchorWhaleFlash = (event: WhalePrintEvent) => {
    const existing = flashTimersRef.current[event.pillarId];
    if (existing) {
      window.clearTimeout(existing.fadeTimer);
      window.clearTimeout(existing.removeTimer);
    }

    setAnchorFlashes((prev) => ({
      ...prev,
      [event.pillarId]: { event, visible: true },
    }));

    const fadeTimer = window.setTimeout(() => {
      setAnchorFlashes((prev) => {
        const cur = prev[event.pillarId];
        if (!cur || cur.event.id !== event.id) return prev;
        return {
          ...prev,
          [event.pillarId]: { ...cur, visible: false },
        };
      });
    }, ANCHOR_FLASH_HOLD_MS);

    const removeTimer = window.setTimeout(() => {
      setAnchorFlashes((prev) => {
        const cur = prev[event.pillarId];
        if (!cur || cur.event.id !== event.id) return prev;
        const next = { ...prev };
        delete next[event.pillarId];
        return next;
      });
    }, ANCHOR_FLASH_HOLD_MS + ANCHOR_FLASH_FADE_MS);

    flashTimersRef.current[event.pillarId] = { fadeTimer, removeTimer };
  };

  const handleOrderPrintRef = useRef<(print: OrderFlowPrint) => void>(() => {});
  handleOrderPrintRef.current = (print: OrderFlowPrint) => {
    const threshold = getWhaleThresholdForPillar(print.pillarId, whaleThresholdsRef.current);

    // Imperatively emit order-sized particle on 60fps canvas (zero React setState on retail ticks)
    canvasRef.current?.emitOrderPrint(print, threshold);

    // Only real dedicated fills (or explicit Test Whale Burst) crossing the pillar whale threshold
    // trigger anchor flashes & append to the 1-line Live Block Tape
    if (!print.isPacket && print.notionalUsd >= threshold) {
      const whaleEvent: WhalePrintEvent = {
        id: print.id,
        pillarId: print.pillarId,
        symbol: print.symbol,
        displayTicker: print.displayTicker,
        side: print.side,
        price: print.price,
        notionalUsd: print.notionalUsd,
        timestamp: print.timestamp,
        source: print.source,
      };
      triggerAnchorWhaleFlash(whaleEvent);
      setWhalePrints((prev) => [whaleEvent, ...prev].slice(0, WHALE_RIBBON_MAX_ITEMS));
    }
  };

  // 1. Live 24/7 Binance Spot + Futures WebSocket Manager (1s ring-buffer flush + real order-sized prints)
  useEffect(() => {
    const manager = new BinanceStreamManager({
      onSnapshot: (nextTier1) => {
        setTier1(nextTier1);
      },
      onFlowBurst: (impulse) => {
        canvasRef.current?.spawnBurst(impulse);
      },
      onOrderPrint: (print) => {
        handleOrderPrintRef.current(print);
      },
    });
    manager.start();
    return () => manager.stop();
  }, []);

  // 1b. Optional Finnhub Free WebSocket for live TradFi ETF order-flow (SPY, QQQ, TLT, GLD, CPER, SLV, UUP)
  useEffect(() => {
    const fhManager = new FinnhubStreamManager(finnhubApiKey, {
      onOrderPrint: (print) => {
        handleOrderPrintRef.current(print);
      },
      onStatusChange: (status) => {
        setFinnhubStatus(status);
      },
    });
    fhManager.start();
    return () => fhManager.stop();
  }, [finnhubApiKey]);

  // 2. Zero-key Official Macro Fetchers (Treasury TGA + DefiLlama Stablecoins, 4h SWR cache)
  useEffect(() => {
    let active = true;
    loadOfficialMacroSnapshot()
      .then((nextMacro) => {
        if (active) setMacro(nextMacro);
      })
      .catch(() => {
        // Graceful fallback retained inside state
      });
    return () => {
      active = false;
    };
  }, []);

  // 3. Eulerpool 15m Adapter (Serverless proxy /api/eulerpool -> optional localStorage token -> BASELINE)
  useEffect(() => {
    let active = true;

    const refreshEulerpool = () => {
      fetchEulerpoolMacroSnapshot(eulerpoolToken)
        .then((nextTier2) => {
          if (active) setTier2(nextTier2);
        })
        .catch(() => {
          if (active) setTier2(createBaselineTier2Snapshot());
        });
    };

    refreshEulerpool();
    const intervalId = window.setInterval(refreshEulerpool, EULERPOOL_POLL_INTERVAL_MS);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [eulerpoolToken]);

  // 3b. Active Binance Spot USDT Universe (5-minute cached) for searchable picker & mark prices
  useEffect(() => {
    let active = true;
    const refreshUniverse = () => {
      fetchBinanceUsdtUniverse()
        .then((items) => {
          if (active && items.length > 0) {
            setCryptoUniverse(items);
            cryptoSectorFlowManagerRef.current?.seedFromUniverse(items);
          }
        })
        .catch(() => {
          // Keep fallback/cached universe
        });
    };
    refreshUniverse();
    const id = window.setInterval(refreshUniverse, UNIVERSE_CACHE_TTL_MS);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  // 3b-ii. Real-Time Crypto Sector Flow Engine (single combined Binance Spot @kline_1d/@kline_1h/@kline_1s WS)
  useEffect(() => {
    const manager = new CryptoSectorFlowManager({
      onSnapshot: (nextSnapshot) => {
        setCryptoSectorFlow(nextSnapshot);
      },
      onImpulse: (impulse) => {
        cryptoFlowCanvasRef.current?.pushImpulse(impulse);
      },
    });
    cryptoSectorFlowManagerRef.current = manager;
    manager.start(getInitialCryptoUniverse());
    return () => {
      manager.stop();
      if (cryptoSectorFlowManagerRef.current === manager) {
        cryptoSectorFlowManagerRef.current = null;
      }
    };
  }, []);

  // 3c. Global Crypto & Market Fear & Greed Sentiment (/api/sentiment, 1-hour cadence)
  useEffect(() => {
    let active = true;
    const refreshSentiment = () => {
      fetchSentimentSnapshot()
        .then((next) => {
          if (active) setSentiment(next);
        })
        .catch(() => {
          // Retain cached/fallback sentiment
        });
    };
    refreshSentiment();
    const id = window.setInterval(refreshSentiment, SENTIMENT_POLL_INTERVAL_MS);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  // 4. Inferno Desk dual HTF/LTF 1,000-candle REST bootstrap + isolated kline/depth20 live WebSocket
  // Remains hydrated across GLOBAL FLOW <-> INFERNO DESK switches once opened.
  useEffect(() => {
    if (!infernoHydrated) return;

    const controller = new AbortController();
    let active = true;
    setInfernoLoading(true);
    setInfernoError(null);
    setInfernoOrderBook((prev) => (prev && prev.symbol === infernoSymbol ? prev : null));
    setInfernoDerivativesMetrics({});

    Promise.all([
      fetchHistoricalCandles(infernoSymbol, infernoInterval, controller.signal, 1000),
      fetchHistoricalCandles(infernoSymbol, infernoHtfInterval, controller.signal, 300).catch(
        () => [] as Candle[]
      ),
      fetchBtcPaxgRatioHistory(infernoInterval, controller.signal).catch(() => []),
      fetchPerpMarkBasisPct(infernoSymbol, controller.signal).catch(() => 0),
      fetchInitialOrderBook(infernoSymbol, controller.signal).catch(() => null),
      fetchFuturesDerivativesMetrics(infernoSymbol, controller.signal).catch(() => ({})),
    ])
      .then(([ltfCandles, htfCandles, ratioSeries, basisPct, initialBook, derivMetrics]) => {
        if (!active) return;
        setInfernoCandles(ltfCandles);
        setInfernoHtfCandles(htfCandles.length > 0 ? htfCandles : ltfCandles);
        setBtcPaxgRatioHistory(ratioSeries);
        setInfernoMarkBasisPct(basisPct);
        setInfernoDerivativesMetrics(derivMetrics);
        if (initialBook) {
          setInfernoOrderBook((prev) =>
            prev && prev.symbol === infernoSymbol ? prev : initialBook
          );
        }
        setInfernoLoading(false);
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) return;
        setInfernoLoading(false);
        setInfernoError(
          err instanceof Error ? err.message : 'Failed to load Binance historical candles.'
        );
      });

    const feed = new InfernoMarketFeed(
      infernoSymbol,
      infernoInterval,
      {
        onCandleUpdate: (incoming) => {
          if (!active) return;
          setInfernoCandles((prev) => (prev.length > 0 ? mergeLiveKline(prev, incoming) : prev));
        },
        onHtfCandleUpdate: (incoming) => {
          if (!active) return;
          setInfernoHtfCandles((prev) => (prev.length > 0 ? mergeLiveKline(prev, incoming) : prev));
        },
        onOrderBookUpdate: (book) => {
          if (!active) return;
          setInfernoOrderBook(book);
        },
        onStatusChange: (status) => {
          if (!active) return;
          setInfernoWsStatus(status);
        },
      },
      infernoHtfInterval
    );
    feed.start();

    return () => {
      active = false;
      controller.abort();
      feed.stop();
    };
  }, [infernoHydrated, infernoSymbol, infernoInterval, infernoHtfInterval]);

  // Allow Escape key to dismiss floating anchor breakdown card
  useEffect(() => {
    if (!selectedAnchor || settingsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedAnchor(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedAnchor, settingsOpen]);

  const snapshot = useMemo(() => {
    const composed = composeDashboardSnapshot({
      timeframe,
      tier1,
      tier2,
      macro,
      finnhubStatus,
    });
    return applySurgeTransform(composed, surgeEnabled);
  }, [timeframe, tier1, tier2, macro, finnhubStatus, surgeEnabled]);

  const liveDeckReadouts = useMemo(() => {
    const tgaSign = macro.tga.deltaBillions >= 0 ? '+' : '-';
    return {
      btcCvdDisplay: formatUsdCompact(tier1.btcCvdSessionUsd),
      paxgCvdDisplay: formatUsdCompact(tier1.paxgCvdSessionUsd),
      dxyZScoreDisplay: formatZScore(tier2.pillarZScores['usd-cash']),
      tgaDeltaDisplay: `${tgaSign}$${Math.abs(Math.round(macro.tga.deltaBillions))}B (24h)`,
    };
  }, [tier1.btcCvdSessionUsd, tier1.paxgCvdSessionUsd, tier2.pillarZScores, macro.tga.deltaBillions]);

  // Inferno V2.0 Quant Computations (memoized over 1,000-candle array + live Lens 1 Gate 0 bridge)
  const infernoLiveRatioSeries = useMemo(() => {
    const liveVal = tier1.ratios.btcPaxg.value;
    if (btcPaxgRatioHistory.length === 0) return [];
    if (!Number.isFinite(liveVal) || liveVal <= 0) return btcPaxgRatioHistory;
    const next = btcPaxgRatioHistory.slice();
    next[next.length - 1] = liveVal;
    return next;
  }, [btcPaxgRatioHistory, tier1.ratios.btcPaxg.value]);

  const infernoCurrentPrice = useMemo(() => {
    if (infernoCandles.length > 0) {
      return infernoCandles[infernoCandles.length - 1].close;
    }
    if (infernoSymbol === 'BTCUSDT') return tier1.btc.price;
    if (infernoSymbol === 'ETHUSDT') return tier1.eth.price;
    if (infernoSymbol === 'PAXGUSDT') return tier1.paxg.price;
    const ticker = cryptoUniverse.find((u) => u.symbol === infernoSymbol);
    return ticker && ticker.price > 0 ? ticker.price : 0;
  }, [infernoCandles, infernoSymbol, tier1.btc.price, tier1.eth.price, tier1.paxg.price, cryptoUniverse]);

  const infernoDualHurst = useMemo(() => {
    const htfSource = infernoHtfCandles.length >= 97 ? infernoHtfCandles : infernoCandles;
    if (htfSource.length < 30) return null;
    return computeDualHurst(htfSource, infernoLiveRatioSeries);
  }, [infernoHtfCandles, infernoCandles, infernoLiveRatioSeries]);

  const infernoGann = useMemo(() => {
    const gannSource = infernoHtfCandles.length > 0 ? infernoHtfCandles : infernoCandles;
    if (gannSource.length === 0) return null;
    return computeGannSquareOf9(gannSource, undefined, infernoCurrentPrice);
  }, [infernoHtfCandles, infernoCandles, infernoCurrentPrice]);

  const infernoOrderBlocks = useMemo(() => {
    if (infernoCandles.length === 0) return null;
    return detectOrderBlocks(infernoCandles);
  }, [infernoCandles]);

  const infernoVolumeProfile = useMemo(() => {
    if (infernoCandles.length === 0) return null;
    return computeVolumeProfile(infernoCandles, 80);
  }, [infernoCandles]);

  const infernoCraneStrike = useMemo(() => {
    if (
      !infernoDualHurst ||
      !infernoGann ||
      !infernoOrderBlocks ||
      !infernoVolumeProfile ||
      infernoCurrentPrice <= 0
    ) {
      return null;
    }

    const pillarId: PillarId = infernoSymbol === 'PAXGUSDT' ? 'gold' : 'crypto';
    const bridgedPillar = snapshot.pillars.find((p) => p.id === pillarId);
    const assetZScore = bridgedPillar ? bridgedPillar.zScore : 0;

    const fundingRate =
      infernoSymbol === 'BTCUSDT'
        ? tier1.btcFundingRate
        : infernoSymbol === 'ETHUSDT'
          ? tier1.ethFundingRate
          : 0;

    const cvd1sUsd =
      infernoSymbol === 'PAXGUSDT' ? tier1.paxgCvd1sUsd : tier1.btcCvd1sUsd;

    return evaluateCraneStrike({
      symbol: infernoSymbol,
      interval: infernoInterval,
      htfInterval: infernoHtfInterval,
      htfCandles: infernoHtfCandles.length > 0 ? infernoHtfCandles : infernoCandles,
      ltfCandles: infernoCandles,
      direction: infernoDirection,
      currentPrice: infernoCurrentPrice,
      macroRegimeLabel: snapshot.regimeLabel,
      fedNetLiqDeltaPct: macro.fedNetLiqDeltaPct,
      assetZScore,
      dualHurst: infernoDualHurst,
      orderBlocks: infernoOrderBlocks,
      volumeProfile: infernoVolumeProfile,
      gann: infernoGann,
      fundingRate,
      markSpotBasisPct: infernoMarkBasisPct,
      fundingRateZScore: infernoDerivativesMetrics.fundingRateZScore,
      oiDeltaFlushPct: infernoDerivativesMetrics.oiDeltaFlushPct,
      cvd1sUsd,
      orderBook: infernoOrderBook,
    });
  }, [
    infernoDualHurst,
    infernoGann,
    infernoOrderBlocks,
    infernoVolumeProfile,
    infernoCurrentPrice,
    infernoSymbol,
    infernoInterval,
    infernoHtfInterval,
    infernoHtfCandles,
    infernoCandles,
    infernoDirection,
    snapshot.pillars,
    snapshot.regimeLabel,
    macro.fedNetLiqDeltaPct,
    tier1.btcFundingRate,
    tier1.ethFundingRate,
    tier1.btcCvd1sUsd,
    tier1.paxgCvd1sUsd,
    infernoMarkBasisPct,
    infernoDerivativesMetrics.fundingRateZScore,
    infernoDerivativesMetrics.oiDeltaFlushPct,
    infernoOrderBook,
  ]);

  const infernoActiveFundingRate =
    infernoSymbol === 'BTCUSDT'
      ? tier1.btcFundingRate
      : infernoSymbol === 'ETHUSDT'
        ? tier1.ethFundingRate
        : 0;

  const infernoActiveCvd1sUsd =
    infernoSymbol === 'PAXGUSDT' ? tier1.paxgCvd1sUsd : tier1.btcCvd1sUsd;

  const liveMarkPrices = useMemo<Partial<Record<InfernoSymbol, number>>>(() => {
    const prices: Partial<Record<InfernoSymbol, number>> = {};
    for (const item of cryptoUniverse) {
      if (item.price > 0) prices[item.symbol] = item.price;
    }
    prices.BTCUSDT =
      infernoSymbol === 'BTCUSDT' && infernoCurrentPrice > 0
        ? infernoCurrentPrice
        : tier1.btc.price;
    prices.ETHUSDT =
      infernoSymbol === 'ETHUSDT' && infernoCurrentPrice > 0
        ? infernoCurrentPrice
        : tier1.eth.price;
    prices.PAXGUSDT =
      infernoSymbol === 'PAXGUSDT' && infernoCurrentPrice > 0
        ? infernoCurrentPrice
        : tier1.paxg.price;
    if (infernoCurrentPrice > 0) {
      prices[infernoSymbol] = infernoCurrentPrice;
    }
    return prices;
  }, [
    cryptoUniverse,
    infernoSymbol,
    infernoCurrentPrice,
    tier1.btc.price,
    tier1.eth.price,
    tier1.paxg.price,
  ]);

  const tradfiMacroProxy = useMemo(
    () => computeTradfiMacroSentiment(snapshot.ratios),
    [snapshot.ratios]
  );

  const activeTradfiSentiment = sentiment.tradfi ?? tradfiMacroProxy;

  const cryptoSectorTutorSummary = useMemo(
    () => buildCryptoSectorTutorSummary(cryptoSectorFlow, infernoSymbol),
    [cryptoSectorFlow, infernoSymbol]
  );

  const infernoWilderN = useMemo(
    () => computeLatestWilderN(infernoCandles, 20),
    [infernoCandles]
  );

  // Live tick evaluation for armed STOP-LIMIT orders and ratcheting Trailing Stops (mutates state only on fill/ratchet)
  useEffect(() => {
    if (!Number.isFinite(infernoCurrentPrice) || infernoCurrentPrice <= 0) return;
    setJournalState((prev) => {
      const hasPending = (prev.pendingOrders ?? []).some((o) => o.symbol === infernoSymbol);
      const hasTrailing = prev.openLots.some(
        (l) =>
          l.symbol === infernoSymbol &&
          (l.trailingMode === 'PCT' || l.trailingMode === 'VOL_2N')
      );
      if (!hasPending && !hasTrailing) return prev;

      let working = prev;
      let mutated = false;

      if (hasPending) {
        const stopLimitRes = evaluatePendingStopLimits(working, {
          symbol: infernoSymbol,
          livePrice: infernoCurrentPrice,
          orderBook: infernoOrderBook,
        });
        if (stopLimitRes.changed) {
          working = stopLimitRes.nextState;
          mutated = true;
        }
      }

      const trailingRes = processLiveTrailingStops(working, {
        symbol: infernoSymbol,
        livePrice: infernoCurrentPrice,
        wilderN: infernoWilderN,
        orderBook: infernoOrderBook,
      });
      if (trailingRes.changed) {
        working = trailingRes.nextState;
        mutated = true;
      }

      return mutated ? working : prev;
    });
  }, [infernoSymbol, infernoCurrentPrice, infernoWilderN, infernoOrderBook]);

  const ledgerDisciplineAnalytics = useMemo(
    () => computeDisciplineAnalytics(journalState.closedTrades),
    [journalState.closedTrades]
  );

  const liveTelemetrySnapshot = useMemo(
    () =>
      buildTutorTelemetryContext({
        activeLens,
        infernoHydrated,
        candleCount: infernoCandles.length,
        snapshot,
        symbol: infernoSymbol,
        interval: infernoInterval,
        direction: infernoDirection,
        livePrice: infernoCurrentPrice,
        dualHurst: infernoDualHurst,
        orderBlocks: infernoOrderBlocks,
        volumeProfile: infernoVolumeProfile,
        gann: infernoGann,
        orderBook: infernoOrderBook,
        fundingRate: infernoActiveFundingRate,
        cvd1sUsd: infernoActiveCvd1sUsd,
        craneStrike: infernoCraneStrike,
        fills: journalState.fills,
        cryptoFearGreed: {
          value: sentiment.crypto.value,
          classification: sentiment.crypto.classification,
          delta1d:
            sentiment.crypto.yesterday !== null
              ? Math.round(sentiment.crypto.value - sentiment.crypto.yesterday)
              : null,
          delta7d:
            sentiment.crypto.weekAgo !== null
              ? Math.round(sentiment.crypto.value - sentiment.crypto.weekAgo)
              : null,
        },
        tradfiSentiment: {
          value: activeTradfiSentiment.value,
          classification: activeTradfiSentiment.classification,
          source: activeTradfiSentiment.source,
        },
        cryptoSectorFlow: cryptoSectorTutorSummary,
        ledgerStats: {
          totalClosedCount: ledgerDisciplineAnalytics.totalClosedCount,
          rScoredCount: ledgerDisciplineAnalytics.rScoredCount,
          netR: ledgerDisciplineAnalytics.totalNetR,
          grossR: ledgerDisciplineAnalytics.totalGrossR,
          maxDrawdownR: ledgerDisciplineAnalytics.maxDrawdownR,
          topTradeOutlierPct: ledgerDisciplineAnalytics.topTradeOutlierPct,
          feeDragUsd: ledgerDisciplineAnalytics.totalDragUsd,
          feeDragR: ledgerDisciplineAnalytics.totalFeeDragR,
        },
        lastBacktestSummary: lastBacktest
          ? {
              strategy: lastBacktest.strategy,
              symbol: lastBacktest.symbol,
              interval: lastBacktest.interval,
              barsEvaluated: lastBacktest.barsEvaluated,
              tradesCount: lastBacktest.metrics.tradesCount,
              winRatePct: lastBacktest.metrics.winRatePct,
              grossR: lastBacktest.metrics.grossR,
              netR: lastBacktest.metrics.netR,
              feeDragR: lastBacktest.metrics.feeDragR,
              feeDragUsd: lastBacktest.metrics.feeDragUsd,
              maxDrawdownR: lastBacktest.metrics.maxDrawdownR,
              outlierSharePct: lastBacktest.metrics.outlierSharePct,
              pyramiding: lastBacktest.options.pyramiding,
            }
          : null,
      }),
    [
      activeLens,
      infernoHydrated,
      infernoCandles.length,
      snapshot,
      infernoSymbol,
      infernoInterval,
      infernoDirection,
      infernoCurrentPrice,
      infernoDualHurst,
      infernoOrderBlocks,
      infernoVolumeProfile,
      infernoGann,
      infernoOrderBook,
      infernoActiveFundingRate,
      infernoActiveCvd1sUsd,
      infernoCraneStrike,
      journalState.fills,
      sentiment.crypto,
      activeTradfiSentiment,
      cryptoSectorTutorSummary,
      ledgerDisciplineAnalytics,
      lastBacktest,
    ]
  );

  const infernoCandlesRef = useRef(infernoCandles);
  infernoCandlesRef.current = infernoCandles;
  const infernoCurrentPriceRef = useRef(infernoCurrentPrice);
  infernoCurrentPriceRef.current = infernoCurrentPrice;
  const infernoVolumeProfileRef = useRef(infernoVolumeProfile);
  infernoVolumeProfileRef.current = infernoVolumeProfile;
  const infernoOrderBlocksRef = useRef(infernoOrderBlocks);
  infernoOrderBlocksRef.current = infernoOrderBlocks;
  const infernoCraneStrikeRef = useRef(infernoCraneStrike);
  infernoCraneStrikeRef.current = infernoCraneStrike;
  const infernoSymbolRef = useRef(infernoSymbol);
  infernoSymbolRef.current = infernoSymbol;
  const infernoIntervalRef = useRef(infernoInterval);
  infernoIntervalRef.current = infernoInterval;
  const infernoDirectionRef = useRef(infernoDirection);
  infernoDirectionRef.current = infernoDirection;
  const infernoOrderBookRef = useRef(infernoOrderBook);
  infernoOrderBookRef.current = infernoOrderBook;
  const macroBridgeRef = useRef<CraneAuditMacroBridge>({
    macroRegimeLabel: snapshot.regimeLabel,
    fedNetLiqDeltaPct: macro.fedNetLiqDeltaPct,
    cryptoAssetZScore: 0,
    goldAssetZScore: 0,
    btcFundingRate: tier1.btcFundingRate,
    ethFundingRate: tier1.ethFundingRate,
    btcCvd1sUsd: tier1.btcCvd1sUsd,
    paxgCvd1sUsd: tier1.paxgCvd1sUsd,
    btcPaxgRatioHistory: infernoLiveRatioSeries,
  });
  macroBridgeRef.current = {
    macroRegimeLabel: snapshot.regimeLabel,
    fedNetLiqDeltaPct: macro.fedNetLiqDeltaPct,
    cryptoAssetZScore: snapshot.pillars.find((p) => p.id === 'crypto')?.zScore ?? 0,
    goldAssetZScore: snapshot.pillars.find((p) => p.id === 'gold')?.zScore ?? 0,
    btcFundingRate: tier1.btcFundingRate,
    ethFundingRate: tier1.ethFundingRate,
    btcCvd1sUsd: tier1.btcCvd1sUsd,
    paxgCvd1sUsd: tier1.paxgCvd1sUsd,
    btcPaxgRatioHistory: infernoLiveRatioSeries,
    activeSymbol: infernoSymbol,
    activeInterval: infernoInterval,
    activeDirection: infernoDirection,
    activeCraneStrike: infernoCraneStrike,
    activeOrderBook: infernoOrderBook,
  };

  const handleLoadSymbolFromTutor = (symbol: string, interval?: InfernoInterval) => {
    setInfernoSymbol(symbol);
    if (interval) {
      setInfernoInterval(interval);
    }
    setInfernoHydrated(true);
    setActiveLens('inferno-desk');
  };

  const handleExecuteChartTools = async (
    calls: TutorToolCallItem[]
  ): Promise<TutorToolExecutionBundle> => {
    const liveCandles = infernoCandlesRef.current;
    const livePrice = infernoCurrentPriceRef.current;
    const liveVp = infernoVolumeProfileRef.current;
    const liveOb = infernoOrderBlocksRef.current;
    const liveCrane = infernoCraneStrikeRef.current;

    const functionResponses: TutorToolResponseItem[] = [];
    const summaries: string[] = [];
    const richAttachments: TutorRichAttachment[] = [];

    let workingAnnotations = aiAnnotationsRef.current;
    let annotationsMutated = false;

    const coreCandles = liveCandles.length > 0 ? candlesToInfernoCandles(liveCandles) : [];
    const vpFull = volumeProfileResultToSnapshot(liveVp);
    const range = visibleCandleRangeRef.current;
    let vpView = vpFull;
    if (
      liveCandles.length > 0 &&
      range.endIdx > range.startIdx &&
      range.endIdx < liveCandles.length
    ) {
      const visibleSlice = liveCandles.slice(range.startIdx, range.endIdx + 1);
      if (visibleSlice.length >= 10) {
        vpView = volumeProfileResultToSnapshot(computeVolumeProfile(visibleSlice, 80));
      }
    }

    const obZones: OrderBlockZone[] = (liveOb?.blocks ?? []).map((b) => ({
      id: b.id,
      top: b.high,
      bottom: b.low,
      type: b.direction === 'BULLISH' ? 'BULL' : 'BEAR',
      mitigated: b.status !== 'UNMITIGATED',
      isDisplacement: b.displacementAtrMultiple >= 1.5,
    }));
    const fvgZone = liveCrane?.coreEvaluation?.gates.g4Microstructure.fvgZone ?? null;

    for (const call of calls) {
      if (call.name === 'run_crane_strike_audit') {
        try {
          const args = call.args ?? {};
          const auditCard = await runCraneStrikeAudit({
            symbol: typeof args.symbol === 'string' ? args.symbol : infernoSymbolRef.current,
            interval:
              typeof args.interval === 'string'
                ? (args.interval as InfernoInterval)
                : infernoIntervalRef.current,
            direction: infernoDirectionRef.current,
            bridge: macroBridgeRef.current,
          });
          richAttachments.push({ kind: 'crane_audit', audit: auditCard });
          functionResponses.push({
            id: call.id,
            name: call.name,
            response: auditCardToFunctionResponse(auditCard),
          });
          summaries.push(
            `Audited ${auditCard.symbol} ${auditCard.interval}/${auditCard.htfInterval}: ${auditCard.state} (${auditCard.craneScore}/100, H=${auditCard.hurst.toFixed(3)}).`
          );
        } catch (err: unknown) {
          const errMsg = err instanceof Error ? err.message : 'Crane Strike audit failed.';
          functionResponses.push({
            id: call.id,
            name: call.name,
            response: { ok: false, error: errMsg },
          });
          summaries.push(`Crane audit error: ${errMsg}`);
        }
        continue;
      }

      if (call.name === 'scan_crane_radar') {
        try {
          const args = call.args ?? {};
          const symbolsArg = Array.isArray(args.symbols)
            ? args.symbols.filter((s): s is string => typeof s === 'string')
            : undefined;
          const intervalArg =
            typeof args.interval === 'string'
              ? (args.interval as InfernoInterval)
              : '15m';
          const radarData = await scanCraneRadar({
            symbols: symbolsArg,
            interval: intervalArg,
            direction: infernoDirectionRef.current,
            bridge: macroBridgeRef.current,
          });
          richAttachments.push({ kind: 'crane_radar', radar: radarData });
          functionResponses.push({
            id: call.id,
            name: call.name,
            response: {
              ok: true,
              interval: radarData.interval,
              htfInterval: radarData.htfInterval,
              scannedCount: radarData.scannedCount,
              rankings: radarData.rows.map((r) => ({
                rank: r.rank,
                symbol: r.symbol,
                state: r.state,
                craneScore: r.craneScore,
                hurst: r.hurst,
                note: r.vetoOrTriggerNote,
              })),
            },
          });
          const leader = radarData.rows[0];
          summaries.push(
            leader
              ? `Scanned ${radarData.scannedCount} pairs (${radarData.interval}): #1 ${leader.symbol} ${leader.state} (${leader.craneScore}/100).`
              : `Scanned ${radarData.interval} radar with 0 hydrated results.`
          );
        } catch (err: unknown) {
          const errMsg = err instanceof Error ? err.message : 'Crane radar scan failed.';
          functionResponses.push({
            id: call.id,
            name: call.name,
            response: { ok: false, error: errMsg },
          });
          summaries.push(`Crane radar error: ${errMsg}`);
        }
        continue;
      }

      if (liveCandles.length === 0) {
        functionResponses.push({
          id: call.id,
          name: call.name,
          response: {
            ok: false,
            error:
              'Inferno Desk has 0 hydrated candles. Switch to INFERNO DESK to load 1,000 live candles before marking chart geometry.',
          },
        });
        summaries.push(
          'Inferno Desk has not hydrated candles yet; open INFERNO DESK to mark chart levels.'
        );
        continue;
      }

      const result = executeChartAnnotationTool(workingAnnotations, call, {
        candles: coreCandles,
        livePrice: livePrice > 0 ? livePrice : liveCandles[liveCandles.length - 1].close,
        vpFull,
        vpView,
        orderBlocks: obZones,
        fvgZone,
      });
      workingAnnotations = result.nextAnnotations;
      annotationsMutated = true;
      functionResponses.push({
        id: call.id,
        name: call.name,
        response: result.responsePayload,
      });
      summaries.push(result.summaryText);
    }

    if (annotationsMutated) {
      aiAnnotationsRef.current = workingAnnotations;
      setAiAnnotations(workingAnnotations);
    }

    return {
      functionResponses,
      summaries,
      richAttachments: richAttachments.length > 0 ? richAttachments : undefined,
    };
  };

  const handleRemoveAiAnnotation = (id: string) => {
    setAiAnnotations((prev) => {
      const next = prev.filter((a) => a.id !== id);
      aiAnnotationsRef.current = next;
      return next;
    });
  };

  const handleClearAiAnnotations = () => {
    aiAnnotationsRef.current = [];
    setAiAnnotations([]);
  };

  const handleExecutePaperOrder = (params: {
    symbol: InfernoSymbol;
    side: TradeDirection;
    qty: number;
    orderType: PaperOrderType;
    stopLoss: number | null;
    takeProfit: number | null;
    executionClass: ExecutionClass;
    stopTriggerPrice?: number | null;
    limitPrice?: number | null;
  }) => {
    const pillarId: PillarId = params.symbol === 'PAXGUSDT' ? 'gold' : 'crypto';
    const bridgedPillar = snapshot.pillars.find((p) => p.id === pillarId);
    const assetZScore = bridgedPillar ? bridgedPillar.zScore : 0;

    const auditSnapshot = buildGateAuditSnapshot({
      symbol: params.symbol,
      interval: infernoInterval,
      direction: params.side,
      macroRegimeLabel: snapshot.regimeLabel,
      assetZScore,
      dualHurst: infernoDualHurst,
      orderBlocks: infernoOrderBlocks,
      volumeProfile: infernoVolumeProfile,
      gann: infernoGann,
      fundingRate: infernoActiveFundingRate,
      cvd1sUsd: infernoActiveCvd1sUsd,
      craneStrike: infernoCraneStrike,
    });

    const refPrice = liveMarkPrices[params.symbol] ?? infernoCurrentPrice;
    const book = params.symbol === infernoSymbol ? infernoOrderBook : null;

    if (
      params.orderType === 'STOP_LIMIT' &&
      typeof params.stopTriggerPrice === 'number' &&
      typeof params.limitPrice === 'number'
    ) {
      setJournalState((prev) => {
        const { nextState } = armStopLimitOrder(prev, {
          symbol: params.symbol,
          side: params.side,
          qty: params.qty,
          stopTriggerPrice: params.stopTriggerPrice!,
          limitPrice: params.limitPrice!,
          currentPrice: refPrice,
          stopLoss: params.stopLoss,
          takeProfit: params.takeProfit,
          executionClass: params.executionClass,
          auditSnapshot,
        });
        return nextState;
      });
      return;
    }

    setJournalState((prev) => {
      const { nextState } = executeFifoPaperOrder(prev, {
        symbol: params.symbol,
        side: params.side,
        qty: params.qty,
        orderType: params.orderType,
        referencePrice: refPrice,
        orderBook: book,
        stopLoss: params.stopLoss,
        takeProfit: params.takeProfit,
        executionClass: params.executionClass,
        auditSnapshot,
      });
      return nextState;
    });
  };

  const handleCancelPendingOrder = (orderId: string) => {
    setJournalState((prev) => cancelPendingOrder(prev, orderId));
  };

  const handleUpdateLotTrailing = (
    lotId: string,
    mode: TrailingStopMode,
    trailingPct?: number
  ) => {
    setJournalState((prev) => {
      const lot = prev.openLots.find((l) => l.id === lotId);
      const px = lot ? (liveMarkPrices[lot.symbol] ?? infernoCurrentPrice) : infernoCurrentPrice;
      return updateLotTrailingConfig(prev, {
        lotId,
        mode,
        trailingPct,
        currentPrice: px,
        wilderN: lot && lot.symbol === infernoSymbol ? infernoWilderN : null,
      });
    });
  };

  const handleClosePaperLot = (lot: PaperLot, fraction: number) => {
    const closeQty = fraction >= 1 ? lot.remainingQty : Number((lot.remainingQty * fraction).toFixed(6));
    if (closeQty <= 0) return;
    const oppositeSide: TradeDirection = lot.side === 'LONG' ? 'SHORT' : 'LONG';
    const refPrice = liveMarkPrices[lot.symbol] ?? lot.entryPrice;
    const book = lot.symbol === infernoSymbol ? infernoOrderBook : null;

    setJournalState((prev) => {
      const { nextState } = executeFifoPaperOrder(prev, {
        symbol: lot.symbol,
        side: oppositeSide,
        qty: closeQty,
        orderType: 'MARKET_TAKER',
        referencePrice: refPrice,
        orderBook: book,
        stopLoss: null,
        takeProfit: null,
        executionClass: lot.executionClass,
        auditSnapshot: lot.auditSnapshot,
      });
      return nextState;
    });
  };

  const handleSavePaperEquity = (equityUsd: number) => {
    setJournalState((prev) => ({
      ...prev,
      config: {
        ...prev.config,
        initialEquityUsd: equityUsd,
      },
    }));
  };

  const handleResetPaperJournal = () => {
    setJournalState((prev) => createInitialPaperJournalState(prev.config.initialEquityUsd));
  };

  const handleSaveTutorModel = (nextModel: string) => {
    const saved = saveTutorModel(nextModel);
    setTutorModel(saved);
  };

  const handleSaveFinnhubApiKey = (nextKey: string) => {
    const saved = saveFinnhubApiKey(nextKey);
    setFinnhubApiKey(saved);
  };

  const handleSaveWhaleThresholds = (next: WhaleThresholds) => {
    const saved = saveWhaleThresholds(next);
    setWhaleThresholds(saved);
  };

  const handleTestWhaleBurst = () => {
    // Switch to GLOBAL FLOW if currently in INFERNO DESK so user sees the burst directly
    if (activeLens !== 'global-flow') {
      setActiveLens('global-flow');
    }
    const now = Date.now();
    const thresh = whaleThresholdsRef.current;
    const btcPx = tier1.btc.price > 0 ? tier1.btc.price : 68_420;
    const goldPx = tier1.paxg.price > 0 ? tier1.paxg.price : 2_384;
    const spyPx = tier2.quotes.SPY.price > 0 ? tier2.quotes.SPY.price : 548.2;
    const cperPx = tier2.quotes.CPER.price > 0 ? tier2.quotes.CPER.price : 28.4;
    const tltPx = tier2.quotes.TLT.price > 0 ? tier2.quotes.TLT.price : 92.4;

    const samples: OrderFlowPrint[] = [
      {
        id: `test-btc-${now}`,
        pillarId: 'crypto',
        symbol: 'BTCUSDT',
        displayTicker: 'BTC',
        side: 'BUY',
        price: btcPx,
        qty: Math.max(thresh.crypto * 2.84, 284_000) / btcPx,
        notionalUsd: Math.max(thresh.crypto * 2.84, 284_000),
        timestamp: now,
        source: 'TEST_BURST',
      },
      {
        id: `test-gold-${now + 1}`,
        pillarId: 'gold',
        symbol: 'PAXGUSDT',
        displayTicker: 'GOLD',
        side: 'SELL',
        price: goldPx,
        qty: Math.max(thresh.gold * 1.92, 48_000) / goldPx,
        notionalUsd: Math.max(thresh.gold * 1.92, 48_000),
        timestamp: now + 120,
        source: 'TEST_BURST',
      },
      {
        id: `test-spy-${now + 2}`,
        pillarId: 'equities',
        symbol: 'SPY',
        displayTicker: 'SPY',
        side: 'BUY',
        price: spyPx,
        qty: Math.max(thresh.equitiesBonds * 1.64, 410_000) / spyPx,
        notionalUsd: Math.max(thresh.equitiesBonds * 1.64, 410_000),
        timestamp: now + 240,
        source: 'TEST_BURST',
      },
      {
        id: `test-cper-${now + 3}`,
        pillarId: 'ind-metals',
        symbol: 'CPER',
        displayTicker: 'CPER',
        side: 'BUY',
        price: cperPx,
        qty: Math.max(thresh.indMetals * 1.72, 86_000) / cperPx,
        notionalUsd: Math.max(thresh.indMetals * 1.72, 86_000),
        timestamp: now + 360,
        source: 'TEST_BURST',
      },
      {
        id: `test-tlt-${now + 4}`,
        pillarId: 'sovereign-bonds',
        symbol: 'TLT',
        displayTicker: 'TLT',
        side: 'SELL',
        price: tltPx,
        qty: Math.max(thresh.equitiesBonds * 1.26, 315_000) / tltPx,
        notionalUsd: Math.max(thresh.equitiesBonds * 1.26, 315_000),
        timestamp: now + 480,
        source: 'TEST_BURST',
      },
    ];

    samples.forEach((sample, idx) => {
      const tid = window.setTimeout(() => {
        handleOrderPrintRef.current({ ...sample, timestamp: Date.now() });
      }, idx * 140);
      burstTimersRef.current.push(tid);
    });
  };

  const handleOpenInfernoDesk = (symbol: 'BTCUSDT' | 'PAXGUSDT') => {
    setInfernoSymbol(symbol);
    setSelectedAnchor(null);
    setActiveLens('inferno-desk');
  };

  const handleSaveEulerpoolToken = (nextToken: string) => {
    const cleaned = nextToken.trim();
    saveEulerpoolToken(cleaned);
    setEulerpoolToken(cleaned);
  };

  const handleResetBaseline = () => {
    setTimeframe('1D');
    setSurgeEnabled(false);
    setTrailContrast('standard');
    setSelectedAnchor(null);
  };

  const handleRunSystemAudit = (): Promise<SystemAuditReport> => {
    return runFullSystemAudit({
      activeLens,
      tier1,
      tier2,
      macro,
      finnhubStatus,
      cryptoSectorFlow,
      infernoCandles,
      infernoVolumeProfile,
    });
  };

  return (
    <div className="flex min-h-[100dvh] w-full max-w-[100vw] flex-col overflow-x-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Band 1: Top Minimal Header (56px desktop, 48px + 36px macro sub-strip mobile) */}
      <TopHeader
        regimeLabel={snapshot.regimeLabel}
        macroStrip={snapshot.macroStrip}
        timeframe={timeframe}
        onTimeframeChange={setTimeframe}
        surgeEnabled={surgeEnabled}
        onOpenSettings={() => setSettingsOpen(true)}
        binanceFreshness={tier1.freshness}
        eulerpoolFreshness={tier2.freshness}
        activeLens={activeLens}
        onLensChange={setActiveLens}
        tutorOpen={tutorOpen}
        onToggleTutor={() => setTutorOpen((prev) => !prev)}
      />

      {/* Main Editorial Vertical Stack (Zero Sidebar) */}
      <main className="flex flex-1 flex-col pb-[68px] md:pb-0">
        {activeLens === 'global-flow' ? (
          <>
            {/* Band 2: Full-Width Hero Stage (<LiquidityFlowCanvas />, 510px desktop, responsive mobile) */}
            <LiquidityFlowCanvas
              ref={canvasRef}
              pillars={snapshot.pillars}
              coreLiquidityDisplay={snapshot.coreLiquidityDisplay}
              selectedAnchor={selectedAnchor}
              onSelectAnchor={setSelectedAnchor}
              surgeEnabled={surgeEnabled}
              trailContrast={trailContrast}
              activeWhaleFlashes={anchorFlashes}
              onOpenInfernoDesk={handleOpenInfernoDesk}
            />

            {/* Band 2b: Slim 1-Line Live Whale Print Ribbon (32px) */}
            <LiveWhaleRibbon prints={whalePrints} thresholds={whaleThresholds} />

            {/* Band 3: Bottom 50/50 Telemetry Deck */}
            <TelemetryDeck
              ratios={snapshot.ratios}
              timeframe={timeframe}
              activeTab={activeTab}
              onTabChange={setActiveTab}
              selectedAnchor={selectedAnchor}
              onSelectAnchor={setSelectedAnchor}
              liveReadouts={liveDeckReadouts}
              cvdHistory={tier1.cvdHistory}
            />

            {/* Band 4: Full-Width 65/35 Global Sessions Map + Fear & Greed Editorial Band */}
            <section
              aria-label="Global Market Sessions and Sentiment Regime"
              data-testid="global-sessions-sentiment-band"
              className="grid w-full grid-cols-1 border-t border-[var(--border-hairline)] bg-[var(--bg-app)] lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)]"
            >
              <div className="min-w-0 border-b border-[var(--border-hairline)] lg:border-r lg:border-b-0">
                <GlobalSessionsMap />
              </div>
              <div className="min-w-0">
                <FearGreedPanel
                  sentiment={sentiment}
                  tradfiMacroProxy={tradfiMacroProxy}
                />
              </div>
            </section>
          </>
        ) : activeLens === 'crypto-flow' ? (
          <CryptoFlowWorkspace
            snapshot={cryptoSectorFlow}
            canvasRef={cryptoFlowCanvasRef}
            onSelectSymbol={(sym) => handleLoadSymbolFromTutor(sym)}
          />
        ) : (
          <InfernoDeskWorkspace
            symbol={infernoSymbol}
            interval={infernoInterval}
            direction={infernoDirection}
            onSymbolChange={setInfernoSymbol}
            onIntervalChange={setInfernoInterval}
            onDirectionChange={setInfernoDirection}
            cryptoUniverse={cryptoUniverse}
            candles={infernoCandles}
            loading={infernoLoading}
            errorMessage={infernoError}
            wsStatus={infernoWsStatus}
            currentPrice={infernoCurrentPrice}
            markPrices={liveMarkPrices}
            wilderN={infernoWilderN}
            cryptoFearGreedValue={sentiment.crypto.value}
            orderBook={infernoOrderBook}
            cvd1sUsd={infernoActiveCvd1sUsd}
            fundingRate={infernoActiveFundingRate}
            markSpotBasisPct={infernoMarkBasisPct}
            dualHurst={infernoDualHurst}
            gann={infernoGann}
            orderBlocks={infernoOrderBlocks}
            volumeProfile={infernoVolumeProfile}
            craneStrike={infernoCraneStrike}
            journalState={journalState}
            onExecuteOrder={handleExecutePaperOrder}
            onCancelPendingOrder={handleCancelPendingOrder}
            onUpdateLotTrailing={handleUpdateLotTrailing}
            onCloseLot={handleClosePaperLot}
            lastBacktest={lastBacktest}
            onBacktestComplete={setLastBacktest}
            aiAnnotations={aiAnnotations}
            onRemoveAnnotation={handleRemoveAiAnnotation}
            onClearAnnotations={handleClearAiAnnotations}
            onViewportRangeChange={(range) => {
              visibleCandleRangeRef.current = range;
            }}
            tutorSlot={
              tutorOpen ? (
                <SocraticTutorDrawer
                  open={tutorOpen}
                  docked
                  onClose={() => setTutorOpen(false)}
                  telemetry={liveTelemetrySnapshot}
                  tutorModel={tutorModel}
                  messages={tutorMessages}
                  onMessagesChange={setTutorMessages}
                  engineMode={tutorEngineMode}
                  onEngineModeChange={handleTutorEngineModeChange}
                  serverConfigured={tutorServerConfigured}
                  onExecuteChartTools={handleExecuteChartTools}
                  onLoadSymbolOnDesk={handleLoadSymbolFromTutor}
                />
              ) : undefined
            }
          />
        )}
      </main>

      {/* Slide-Over Jane Street Socratic Tutor Drawer (GLOBAL FLOW & CRYPTO FLOW; docks inside right column on INFERNO DESK) */}
      {activeLens !== 'inferno-desk' && (
        <SocraticTutorDrawer
          open={tutorOpen}
          onClose={() => setTutorOpen(false)}
          telemetry={liveTelemetrySnapshot}
          tutorModel={tutorModel}
          messages={tutorMessages}
          onMessagesChange={setTutorMessages}
          engineMode={tutorEngineMode}
          onEngineModeChange={handleTutorEngineModeChange}
          serverConfigured={tutorServerConfigured}
          onExecuteChartTools={handleExecuteChartTools}
          onLoadSymbolOnDesk={handleLoadSymbolFromTutor}
        />
      )}

      {/* Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        surgeEnabled={surgeEnabled}
        onToggleSurge={() => setSurgeEnabled((prev) => !prev)}
        onTestWhaleBurst={handleTestWhaleBurst}
        trailContrast={trailContrast}
        onTrailContrastChange={setTrailContrast}
        eulerpoolToken={eulerpoolToken}
        eulerpoolSourceMode={tier2.sourceMode}
        onSaveEulerpoolToken={handleSaveEulerpoolToken}
        finnhubApiKey={finnhubApiKey}
        finnhubStatus={finnhubStatus}
        onSaveFinnhubApiKey={handleSaveFinnhubApiKey}
        whaleThresholds={whaleThresholds}
        onSaveWhaleThresholds={handleSaveWhaleThresholds}
        paperEquityUsd={journalState.config.initialEquityUsd}
        onSavePaperEquity={handleSavePaperEquity}
        onResetPaperJournal={handleResetPaperJournal}
        tutorModel={tutorModel}
        onSaveTutorModel={handleSaveTutorModel}
        onResetBaseline={handleResetBaseline}
        onRunSystemAudit={handleRunSystemAudit}
      />

      {/* Mobile Fixed Bottom Navigation Bar (< 768px only) */}
      <MobileBottomNav
        activeLens={activeLens}
        onLensChange={setActiveLens}
        tutorOpen={tutorOpen}
        onToggleTutor={() => setTutorOpen((prev) => !prev)}
      />
    </div>
  );
}
