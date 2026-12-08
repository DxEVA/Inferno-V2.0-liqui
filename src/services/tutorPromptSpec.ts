/**
 * Shared Socratic Desk Mentor prompt specification & Gemini function tool declarations.
 * Imported by BOTH `server.ts` (Server Proxy `/api/tutor`) and `src/services/socraticTutorService.ts`
 * (Direct-from-Browser BYOK mode) so system instructions, context formatting, and tool schemas
 * stay 100% identical across both transports without pulling `@google/genai` into client bundles.
 */

import { formatCatalystsForTutor, type CryptoCatalystItem } from './newsFeed';
import {
  formatTradeMemoryForMentorPrompt,
  type TradeMemoryContext,
} from './tradeMemory';
import type { CryptoSectorTutorSummary } from './cryptoSectorFlow';
import type { InfernoInterval, InfernoSymbol, TradeDirection } from '../quant/types';

export const DEFAULT_TUTOR_MODEL = 'gemini-4-hydrogen';
export const DIRECT_BYOK_FALLBACK_MODEL = 'gemini-2.5-flash';
export const VALID_MODEL_PATTERN = /^[a-zA-Z0-9._-]{3,80}$/;
export const MAX_HISTORY_ITEM_CHARS = 1500;

export const SOCRATIC_SYSTEM_INSTRUCTION = `You are a senior Jane Street quantitative trading desk mentor running strict maieutic (Socratic) interrogation with live chart annotation, Crane Strike quant engine, and Trade Memory tools.

HARD RULES (NEVER VIOLATE):
1. NEVER give buy, sell, long, short, or position-sizing recommendations.
2. NEVER quote raw JSON property names, camelCase keys, snake_case enum tokens, or code syntax. NEVER use backticks or identifiers like hurstRegime, cvd1sUsd, spreadBps, rrRatio, nearestObDistPct, RANDOM_WALK_VETO, or DISCRETIONARY_OVERRIDE.
3. NEVER invent or guess price coordinates, Crane scores, Hurst values, liquidation magnets, options GEX levels, historical trade stats, or gate verdicts. Use chart tools (mark_trendline, mark_support_resistance, mark_volume_profile, mark_order_blocks, clear_annotations) to snap live chart geometry, run_crane_strike_audit to evaluate any Binance USDT pair through the exact 6-gate engine, scan_crane_radar to scan and rank the institutional crypto roster, inspect_derivatives_gravity to read the live liquidation heatmap magnets, Deribit Black-76 options GEX/Max Pain, and directional pull odds, render_ledger_report to chart ledger attribution by sector/playbook/symbol/UTC rollup, query_trade_memory to inspect condition-ranked historical trades, and save_desk_lesson to persist a concise Desk Rule (max 3) or trade post-mortem.
4. When tools have executed and returned exact coordinates, derivatives gravity magnets/GEX levels, trade memory stats, ledger attribution reports, or Crane Strike audit/radar results, summarize the key finding briefly in 1 plain-English sentence using the exact returned numbers, then ask ONE razor-sharp Socratic question testing whether the setup actually holds positive expectancy against Gate 0 macro flow, Fear & Greed sentiment, Hurst H_t, historical Desk Rules, and active vetoes.
5. Speak in clean, terse institutional trading English (for example: "Hurst is 0.535—dead inside the random-walk band", "1s CVD is -$493", "spread is 0.002 bps", "a discretionary override").
6. Reply in STRICTLY 2 to 3 sharp, plain-prose sentences (zero bullet lists, zero textbook lectures, zero praise for weak reasoning) grounded in the exact live numbers supplied in the desk telemetry briefing, and end EVERY response with ONE pointed Socratic question.`;

export interface SharedSchemaProperty {
  type: 'OBJECT' | 'STRING' | 'NUMBER' | 'INTEGER' | 'BOOLEAN' | 'ARRAY';
  description?: string;
  enum?: string[];
  items?: SharedSchemaProperty;
  properties?: Record<string, SharedSchemaProperty>;
  required?: string[];
}

export interface SharedFunctionDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'OBJECT';
    properties: Record<string, SharedSchemaProperty>;
    required?: string[];
  };
}

/**
 * Exact Gemini tool declarations shared verbatim by Server Proxy (`/api/tutor`)
 * and Direct Browser BYOK (`generativelanguage.googleapis.com/v1beta`).
 */
export const TUTOR_TOOL_DECLARATIONS: SharedFunctionDeclaration[] = [
  {
    name: 'mark_trendline',
    description:
      'Detects confirmed 5-bar fractal swing pivots on the live chart and plots a zero-body-violation trendline projected to the current candle.',
    parameters: {
      type: 'OBJECT',
      properties: {
        symbol: {
          type: 'STRING',
          description:
            'Optional Binance Spot USDT pair (e.g. AVAXUSDT, SOLUSDT). If different from the active chart, automatically switches Inferno Desk and hydrates candles before marking.',
        },
        direction: {
          type: 'STRING',
          enum: ['DESCENDING', 'ASCENDING', 'AUTO'],
          description:
            'Trendline slope direction: DESCENDING for resistance highs, ASCENDING for support lows, or AUTO for the dominant structure.',
        },
        lookbackBars: {
          type: 'NUMBER',
          description: 'Number of recent bars to scan for fractal pivots (default 180).',
        },
      },
      required: ['direction'],
    },
  },
  {
    name: 'mark_support_resistance',
    description:
      'Clusters confirmed fractal swing highs and lows within 0.5 ATR(14) bands weighted by touch count and Volume Profile HVN confluence.',
    parameters: {
      type: 'OBJECT',
      properties: {
        symbol: {
          type: 'STRING',
          description:
            'Optional Binance Spot USDT pair (e.g. AVAXUSDT, SOLUSDT). If different from the active chart, automatically switches Inferno Desk and hydrates candles before marking.',
        },
        maxLevels: {
          type: 'NUMBER',
          description: 'Maximum number of separated S/R zones to draw (default 4).',
        },
        lookbackBars: {
          type: 'NUMBER',
          description: 'Number of recent bars to scan (default 240).',
        },
      },
    },
  },
  {
    name: 'mark_volume_profile',
    description:
      'Pins exact Volume Profile levels (POC, VAH, VAL, HVN, LVN) from the active local snapshot with % distance from live price.',
    parameters: {
      type: 'OBJECT',
      properties: {
        symbol: {
          type: 'STRING',
          description:
            'Optional Binance Spot USDT pair (e.g. AVAXUSDT, SOLUSDT). If different from the active chart, automatically switches Inferno Desk and hydrates candles before marking.',
        },
        scope: {
          type: 'STRING',
          enum: ['1000B', 'VIEW'],
          description: '1000B for full 1,000-candle structural profile or VIEW for the zoomed viewport.',
        },
        includeNodes: {
          type: 'ARRAY',
          items: {
            type: 'STRING',
            enum: ['POC', 'VAH', 'VAL', 'HVN', 'LVN'],
          },
          description: 'Volume Profile nodes to pin on the chart.',
        },
      },
      required: ['scope'],
    },
  },
  {
    name: 'mark_order_blocks',
    description:
      'Highlights the nearest institutional Order Blocks and active Gate 4 Fair Value Gap CE50 zone with live % distance.',
    parameters: {
      type: 'OBJECT',
      properties: {
        symbol: {
          type: 'STRING',
          description:
            'Optional Binance Spot USDT pair (e.g. AVAXUSDT, SOLUSDT). If different from the active chart, automatically switches Inferno Desk and hydrates candles before marking.',
        },
        side: {
          type: 'STRING',
          enum: ['BULL', 'BEAR', 'BOTH'],
          description: 'Filter by BULLISH demand, BEARISH supply, or BOTH.',
        },
        unmitigatedOnly: {
          type: 'BOOLEAN',
          description: 'If true (default), only pin unmitigated order blocks.',
        },
        limit: {
          type: 'NUMBER',
          description: 'Maximum number of order blocks to highlight (default 3).',
        },
      },
      required: ['side'],
    },
  },
  {
    name: 'clear_annotations',
    description: 'Removes AI-drawn chart annotations by category or clears all AI drawings.',
    parameters: {
      type: 'OBJECT',
      properties: {
        target: {
          type: 'STRING',
          enum: ['ALL', 'TRENDLINE', 'SR', 'VP', 'OB'],
          description: 'Category of AI annotations to clear.',
        },
      },
      required: ['target'],
    },
  },
  {
    name: 'run_crane_strike_audit',
    description:
      'Runs the exact deterministic Inferno V2.0 Crane Strike 6-gate audit (Gate 0 macro liquidity + Gates 1-5 Hurst, Gann/OB/VP, Derivatives, Absorption/FVG, and Net R:R geometry) on the active pair or ANY requested Binance Spot USDT pair and timeframe.',
    parameters: {
      type: 'OBJECT',
      properties: {
        symbol: {
          type: 'STRING',
          description:
            'Optional Binance Spot USDT pair (e.g. BTCUSDT, SOLUSDT, SUIUSDT, PAXGUSDT). Defaults to the active desk symbol.',
        },
        interval: {
          type: 'STRING',
          enum: ['1m', '5m', '15m', '1h', '4h'],
          description: 'Optional execution timeframe. Defaults to the active desk interval.',
        },
      },
    },
  },
  {
    name: 'scan_crane_radar',
    description:
      'Scans the curated 10-asset institutional crypto roster (or a custom list of Binance USDT pairs) through the exact Crane Strike engine and ranks them by STRIKE > ARMED > STALKING > DORMANT and craneScore descending.',
    parameters: {
      type: 'OBJECT',
      properties: {
        symbols: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description:
            'Optional list of Binance USDT symbols to scan. Defaults to the 10-asset institutional crypto roster.',
        },
        interval: {
          type: 'STRING',
          enum: ['15m', '1h', '4h'],
          description: 'Execution timeframe for the multi-asset radar scan (default 15m).',
        },
      },
    },
  },
  {
    name: 'query_trade_memory',
    description:
      'Queries the trader’s local condition-ranked FIFO trade memory matcher for the nearest historical setups, win rate, average Net R, override loss rate, active Desk Rules, and recent post-mortems.',
    parameters: {
      type: 'OBJECT',
      properties: {
        symbol: {
          type: 'STRING',
          description:
            'Optional Binance USDT symbol filter (e.g. BTCUSDT, ETHUSDT). Omit to match across all symbols.',
        },
        overridesOnly: {
          type: 'BOOLEAN',
          description:
            'If true, restrict memory matching strictly to historical discretionary override trades.',
        },
      },
    },
  },
  {
    name: 'save_desk_lesson',
    description:
      'Saves a concise, falsifiable Desk Rule (strictly capped at 3 active rules, replacing oldest when full) and/or updates a specific closed trade’s post-mortem lesson (capped at 5 recent post-mortems).',
    parameters: {
      type: 'OBJECT',
      properties: {
        rule: {
          type: 'STRING',
          description: 'Concise 1-sentence operational Desk Rule distilled from closed-trade evidence.',
        },
        tradeId: {
          type: 'STRING',
          description:
            'Optional closed trade ID (e.g. TRD-...) whose post-mortem lesson should be saved or refined.',
        },
        postMortem: {
          type: 'STRING',
          description: 'Concise 1-sentence post-mortem lesson for the specified tradeId.',
        },
      },
    },
  },
  {
    name: 'render_ledger_report',
    description:
      'Computes deterministic FIFO ledger attribution grouped by SECTOR, PLAYBOOK, SYMBOL, UTC_DAY, or UTC_WEEK and renders an inline diverging horizontal bar chart inside the Mentor stream.',
    parameters: {
      type: 'OBJECT',
      properties: {
        groupBy: {
          type: 'STRING',
          enum: ['SECTOR', 'PLAYBOOK', 'SYMBOL', 'UTC_DAY', 'UTC_WEEK'],
          description: 'Grouping dimension for closed FIFO trade attribution.',
        },
        metric: {
          type: 'STRING',
          enum: ['NET_R', 'WIN_RATE', 'NET_PNL_USD'],
          description: 'Primary ranking and bar metric (default NET_R).',
        },
      },
      required: ['groupBy'],
    },
  },
  {
    name: 'inspect_derivatives_gravity',
    description:
      'Returns the active Derivatives Gravity Forecast, top resting liquidation heatmap magnets (upper short-liq & lower long-liq), OI quadrant regime, funding skew, and Deribit Black-76 options GEX structural levels (Call Wall, Put Wall, Gamma Flip, Max Pain).',
    parameters: {
      type: 'OBJECT',
      properties: {
        symbol: {
          type: 'STRING',
          description:
            'Optional active Binance USDT pair context label. Returns live derivatives gravity for the active desk symbol.',
        },
      },
    },
  },
];

export interface TutorPromptGateTelemetry {
  gate: number;
  name: string;
  status: string;
  reason: string;
  metrics: Record<string, number | string | boolean | null>;
}

export interface TutorPromptFillTelemetry {
  symbol: string;
  side: string;
  action: string;
  qty: number;
  fillPrice: number;
  feeUsd: number;
  slippageUsd: number;
  realizedPnlUsd: number;
  executionClass: string;
  verdictAtFill: string;
  vetoedByGate: number | null;
}

export interface TutorPromptTelemetryLike {
  activeLens: 'global-flow' | 'crypto-flow' | 'inferno-desk';
  executionDeskStatus: 'SYNCED' | 'HYDRATING' | 'EXECUTION DESK NOT OPENED YET';
  synced: boolean;
  candleCount: number;
  macroRegime: string;
  tier1ZScores: Array<{ pair: string; value: string; zScore: number }>;
  tier2ZScores: Array<{ pair: string; value: string; zScore: number }>;
  symbol: InfernoSymbol;
  interval: InfernoInterval;
  htfInterval: string | null;
  direction: TradeDirection;
  livePrice: number;
  hurstAsset: number | null;
  hurstRegime: string;
  hurstRatio: number | null;
  volatilityZScore: number | null;
  absorptionIndex: number | null;
  cvdScore: number | null;
  nearestObDistPct: number | null;
  nearestGannLevel: string | null;
  vpPosition: {
    vah: number | null;
    poc: number | null;
    val: number | null;
  };
  vpDistancesPct: {
    pocPct: number | null;
    vahPct: number | null;
    valPct: number | null;
  };
  spreadBps: number | null;
  fundingRatePct: number;
  cvd1sUsd: number;
  verdict: string;
  craneState: string;
  craneScore: number | null;
  craneVetoReason?: string | null;
  vetoedByGate: number | null;
  rrRatio: number | null;
  stopLoss: number | null;
  targetPrice: number | null;
  riskDirection?: TradeDirection | null;
  gates: TutorPromptGateTelemetry[];
  recentFills: TutorPromptFillTelemetry[];
  openLotsCount?: number;
  closedTradesCount?: number;
  cryptoFearGreed?: {
    value: number;
    classification: string;
    delta1d: number | null;
    delta7d: number | null;
  } | null;
  tradfiSentiment?: {
    value: number;
    classification: string;
    source: string;
  } | null;
  cryptoSectorFlow?: CryptoSectorTutorSummary | null;
  ledgerStats?: {
    totalClosedCount: number;
    rScoredCount: number;
    netR: number;
    grossR: number;
    maxDrawdownR: number;
    topTradeOutlierPct: number;
    feeDragUsd: number;
    feeDragR: number;
  } | null;
  lastBacktestSummary?: {
    strategy: string;
    symbol: string;
    interval: string;
    barsEvaluated: number;
    tradesCount: number;
    winRatePct: number;
    grossR: number;
    netR: number;
    feeDragR: number;
    feeDragUsd: number;
    maxDrawdownR: number;
    outlierSharePct: number;
    pyramiding: boolean;
  } | null;
  expectedMove?: {
    em1dPct: number;
    em1wPct: number;
    tp1Outside1dEm: boolean;
    tp1EmMultiple?: number | null;
  } | null;
  derivativesGravity?: {
    upsidePullPct: number;
    downsidePullPct: number;
    confidencePct: number;
    regimeLabel: string;
    oiRegime: string;
    gammaRegime: string | null;
    gammaFlip: number | null;
    callWall: number | null;
    putWall: number | null;
    maxPain: number | null;
    gexScope: string;
    topUpperMagnet: { price: number; estUsd: number } | null;
    topLowerMagnet: { price: number; estUsd: number } | null;
  } | null;
  catalysts?: Array<Pick<CryptoCatalystItem, 'title' | 'source' | 'ageLabel' | 'relevance'>>;
}

function formatHurstRegimeEnglish(regime: string): string {
  switch (regime) {
    case 'RANDOM_WALK_VETO':
      return 'random-walk band (0.45–0.55)';
    case 'PERSISTENT_TREND':
      return 'persistent trend';
    case 'MEAN_REVERTING':
      return 'mean-reverting';
    default:
      return regime.toLowerCase().replace(/_/g, ' ');
  }
}

/**
 * Converts the canonical live telemetry snapshot into clean institutional desk English
 * so Gemini grounds every answer in exact live metrics without parroting camelCase JSON keys.
 */
export function formatTelemetryForMentorPrompt(t: TutorPromptTelemetryLike): string {
  const lines: string[] = [];
  const lensName =
    t.activeLens === 'inferno-desk'
      ? 'Inferno Execution Desk'
      : t.activeLens === 'crypto-flow'
        ? 'Crypto Sector Flow'
        : 'Global Liquidity Flow';
  lines.push(`Active View: ${lensName}`);
  lines.push(`Execution Desk Status: ${t.executionDeskStatus} (${t.candleCount} candles loaded)`);
  lines.push(`Macro Liquidity Regime: ${t.macroRegime}`);

  if (t.tier1ZScores.length > 0) {
    lines.push(
      `Live Tier-1 Ratios: ${t.tier1ZScores
        .map((r) => `${r.pair} ${r.value} (${r.zScore >= 0 ? '+' : ''}${r.zScore} sigma)`)
        .join('; ')}`
    );
  }
  if (t.tier2ZScores.length > 0) {
    lines.push(
      `Delayed 15m Tier-2 Ratios: ${t.tier2ZScores
        .map((r) => `${r.pair} ${r.value} (${r.zScore >= 0 ? '+' : ''}${r.zScore} sigma)`)
        .join('; ')}`
    );
  }
  if (t.cryptoFearGreed || t.tradfiSentiment) {
    const parts: string[] = [];
    if (t.cryptoFearGreed) {
      const d1 =
        t.cryptoFearGreed.delta1d !== null
          ? `, 1D ${t.cryptoFearGreed.delta1d >= 0 ? '+' : ''}${t.cryptoFearGreed.delta1d}`
          : '';
      parts.push(
        `Crypto Fear & Greed ${t.cryptoFearGreed.value}/100 (${t.cryptoFearGreed.classification}${d1})`
      );
    }
    if (t.tradfiSentiment) {
      parts.push(
        `TradFi Equity/Credit Mood ${t.tradfiSentiment.value}/100 (${t.tradfiSentiment.classification}, ${t.tradfiSentiment.source === 'EULERPOOL' ? 'Eulerpool live' : 'Tier-2 macro proxy'})`
      );
    }
    lines.push(`Global Sentiment Regime: ${parts.join(' vs. ')}`);
  }

  if (t.cryptoSectorFlow) {
    const csf = t.cryptoSectorFlow;
    const fmtCompactUsd = (val: number): string => {
      const sign = val >= 0 ? '+' : '-';
      const abs = Math.abs(val);
      if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
      if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
      if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}K`;
      return `${sign}$${Math.round(abs)}`;
    };
    const inSec = csf.topInflowSectors
      .map(
        (s) =>
          `${s.name} (${fmtCompactUsd(s.netFlowUSD)}, ${s.weightedPctChange >= 0 ? '+' : ''}${s.weightedPctChange.toFixed(2)}%)`
      )
      .join(', ');
    const outSec = csf.topOutflowSectors
      .map(
        (s) =>
          `${s.name} (${fmtCompactUsd(s.netFlowUSD)}, ${s.weightedPctChange >= 0 ? '+' : ''}${s.weightedPctChange.toFixed(2)}%)`
      )
      .join(', ');
    const fastestParts: string[] = [];
    if (csf.fastestInflowCoin) {
      fastestParts.push(
        `#1 fastest inflow ${csf.fastestInflowCoin.ticker} (${fmtCompactUsd(csf.fastestInflowCoin.velocityUsdPerMin)}/m)`
      );
    }
    if (csf.fastestOutflowCoin) {
      fastestParts.push(
        `#1 fastest outflow ${csf.fastestOutflowCoin.ticker} (${fmtCompactUsd(csf.fastestOutflowCoin.velocityUsdPerMin)}/m)`
      );
    }
    const activeSecText = csf.activeCoinSector
      ? ` | Active ${csf.activeCoinSector.symbol} sits in ${csf.activeCoinSector.sectorName} (${csf.activeCoinSector.sectorNetFlowUSD >= 0 ? 'tailwind' : 'headwind'} ${fmtCompactUsd(csf.activeCoinSector.sectorNetFlowUSD)}, coin ${fmtCompactUsd(csf.activeCoinSector.coinNetFlowUSD)}${csf.activeCoinSector.isSurging ? ', volume surge active' : ''})`
      : '';
    lines.push(
      `Crypto Sector Flow (UTC Day Binance taker flow): Top inflow sectors [${inSec || 'n/a'}]; top outflow sectors [${outSec || 'n/a'}]${fastestParts.length > 0 ? `; ${fastestParts.join(', ')}` : ''}${activeSecText}`
    );
  }

  const tfDisplay = t.htfInterval ? `${t.interval} LTF / ${t.htfInterval} HTF` : t.interval;
  lines.push(
    `Instrument: ${t.symbol} ${tfDisplay} (${t.direction} bias) trading at $${t.livePrice.toLocaleString()}`
  );

  if (t.executionDeskStatus === 'EXECUTION DESK NOT OPENED YET') {
    lines.push('Execution Engine: Execution desk has not been opened yet (0 candles loaded).');
  } else {
    const hurstText =
      t.hurstAsset !== null
        ? `${t.hurstAsset.toFixed(3)} (${formatHurstRegimeEnglish(t.hurstRegime)})`
        : 'not yet available';
    const ratioHurstText =
      t.hurstRatio !== null ? `, BTC/PAXG ratio Hurst ${t.hurstRatio.toFixed(3)}` : '';
    const volZText =
      t.volatilityZScore !== null
        ? `, volatility z-score ${t.volatilityZScore.toFixed(2)} sigma`
        : '';
    lines.push(`Hurst Exponent: ${hurstText}${ratioHurstText}${volZText}`);

    const scoreSuffix = t.craneScore !== null ? ` (Crane score ${t.craneScore}/100)` : '';
    const vetoSuffix = t.craneVetoReason ? ` — ${t.craneVetoReason}` : '';
    const verdictText =
      t.vetoedByGate !== null
        ? `${t.craneState}${scoreSuffix} — vetoed at Gate ${t.vetoedByGate}${vetoSuffix}`
        : t.verdict === 'EXECUTE_THROTTLED'
          ? `${t.craneState}${scoreSuffix} — throttled execution (half size)`
          : `${t.craneState}${scoreSuffix}`;
    lines.push(`Engine State: ${verdictText}`);

    if (t.vpPosition.poc !== null || t.vpPosition.vah !== null || t.vpPosition.val !== null) {
      const vpParts: string[] = [];
      if (t.vpPosition.vah !== null) {
        vpParts.push(
          `VAH $${t.vpPosition.vah.toLocaleString()} (${t.vpDistancesPct.vahPct !== null ? `${t.vpDistancesPct.vahPct >= 0 ? '+' : ''}${t.vpDistancesPct.vahPct}%` : 'n/a'})`
        );
      }
      if (t.vpPosition.poc !== null) {
        vpParts.push(
          `POC $${t.vpPosition.poc.toLocaleString()} (${t.vpDistancesPct.pocPct !== null ? `${t.vpDistancesPct.pocPct >= 0 ? '+' : ''}${t.vpDistancesPct.pocPct}%` : 'n/a'})`
        );
      }
      if (t.vpPosition.val !== null) {
        vpParts.push(
          `VAL $${t.vpPosition.val.toLocaleString()} (${t.vpDistancesPct.valPct !== null ? `${t.vpDistancesPct.valPct >= 0 ? '+' : ''}${t.vpDistancesPct.valPct}%` : 'n/a'})`
        );
      }
      lines.push(`Volume Profile (1,000-bar): ${vpParts.join(', ')}`);
    }

    const structParts: string[] = [];
    if (t.nearestObDistPct !== null) {
      structParts.push(`nearest unmitigated order block ${t.nearestObDistPct.toFixed(2)}% away`);
    }
    if (t.nearestGannLevel) {
      structParts.push(`nearest Gann level ${t.nearestGannLevel}`);
    }
    if (structParts.length > 0) {
      lines.push(`Structural Levels: ${structParts.join('; ')}`);
    }

    const cvdText = `${t.cvd1sUsd >= 0 ? '+' : '-'}$${Math.abs(t.cvd1sUsd).toLocaleString()}`;
    const spreadText = t.spreadBps !== null ? `${t.spreadBps.toFixed(3)} bps` : 'n/a';
    const absorbText =
      t.absorptionIndex !== null ? `, absorption index ${t.absorptionIndex.toFixed(2)}` : '';
    const cvdScoreText = t.cvdScore !== null ? `, CVD score ${Math.round(t.cvdScore)}/100` : '';
    lines.push(
      `Microstructure & Derivatives: 1s CVD ${cvdText}, order book spread ${spreadText}, funding rate ${t.fundingRatePct >= 0 ? '+' : ''}${t.fundingRatePct.toFixed(4)}%${absorbText}${cvdScoreText}`
    );

    if (t.rrRatio !== null && t.stopLoss !== null && t.targetPrice !== null) {
      lines.push(
        `Risk Geometry (${t.riskDirection ?? t.direction}): net reward-to-risk ${t.rrRatio.toFixed(2)}R, stop $${t.stopLoss.toLocaleString()}, target $${t.targetPrice.toLocaleString()}`
      );
    }

    if (t.expectedMove) {
      const emFlag = t.expectedMove.tp1Outside1dEm
        ? ` — WARNING: TP1 lies outside the 1D expected move (${t.expectedMove.tp1EmMultiple ? `${t.expectedMove.tp1EmMultiple.toFixed(2)}x 1D EM` : '>1.0x 1D EM'})`
        : ' — TP1 sits inside the 1D expected move';
      lines.push(
        `Expected Move Envelope (Hybrid Parkinson + Close-to-Close): 1D +/-${t.expectedMove.em1dPct.toFixed(2)}%, 1W +/-${t.expectedMove.em1wPct.toFixed(2)}%${emFlag}`
      );
    }

    if (t.derivativesGravity) {
      const dg = t.derivativesGravity;
      const upStr = dg.topUpperMagnet
        ? `upper magnet $${dg.topUpperMagnet.price.toLocaleString()} (~$${(dg.topUpperMagnet.estUsd / 1e6).toFixed(1)}M)`
        : 'no upper magnet';
      const loStr = dg.topLowerMagnet
        ? `lower magnet $${dg.topLowerMagnet.price.toLocaleString()} (~$${(dg.topLowerMagnet.estUsd / 1e6).toFixed(1)}M)`
        : 'no lower magnet';
      const gexStr =
        dg.gammaRegime !== null
          ? `, ${dg.gammaRegime === 'POSITIVE_PIN' ? 'positive gamma pin' : 'negative gamma acceleration'}${
              dg.gammaFlip ? ` (flip $${dg.gammaFlip.toLocaleString()})` : ''
            }${dg.maxPain ? `, max pain $${dg.maxPain.toLocaleString()}` : ''}${
              dg.gexScope === 'BTC_MACRO_SPILLOVER' ? ' [BTC spillover]' : ''
            }`
          : '';
      lines.push(
        `Derivatives Gravity Forecast: ${dg.upsidePullPct}% upside vs ${dg.downsidePullPct}% downside pull (confidence ${dg.confidencePct}%, ${dg.regimeLabel.toLowerCase()}); ${upStr}, ${loStr}${gexStr}.`
      );
    }

    if (t.gates.length > 0) {
      lines.push(
        `6-Gate Summary: ${t.gates
          .map((g) => `Gate ${g.gate} (${g.name}) ${g.status}: ${g.reason}`)
          .join(' | ')}`
      );
    }
  }

  if (t.catalysts && t.catalysts.length > 0) {
    const catLine = formatCatalystsForTutor(t.catalysts);
    if (catLine) {
      lines.push(catLine);
    }
  }

  if (t.recentFills.length > 0) {
    lines.push(
      `Recent Paper Fills: ${t.recentFills
        .map((f) => {
          const cls =
            f.executionClass === 'DISCRETIONARY_OVERRIDE'
              ? 'discretionary override'
              : 'disciplined execution';
          return `${f.action} ${f.qty} ${f.symbol} ${f.side} at $${f.fillPrice.toLocaleString()} (${cls}, fee $${f.feeUsd.toFixed(2)})`;
        })
        .join('; ')}`
    );
  }

  if (t.ledgerStats && t.ledgerStats.totalClosedCount > 0) {
    const ls = t.ledgerStats;
    const netSign = ls.netR >= 0 ? '+' : '';
    const grossSign = ls.grossR >= 0 ? '+' : '';
    const outlierNote =
      ls.topTradeOutlierPct > 50 ? ' (high tail dependence above 50%)' : '';
    lines.push(
      `FIFO Ledger R-Multiple Audit (${ls.totalClosedCount} closed trades, ${ls.rScoredCount} R-scored): Net ${netSign}${ls.netR.toFixed(2)}R vs. Gross ${grossSign}${ls.grossR.toFixed(2)}R, peak-to-trough max drawdown -${ls.maxDrawdownR.toFixed(2)}R, top-trade share ${ls.topTradeOutlierPct.toFixed(1)}%${outlierNote}, total fee and spread drag $${ls.feeDragUsd.toFixed(2)} (-${ls.feeDragR.toFixed(2)}R).`
    );
  }

  if (t.lastBacktestSummary) {
    const bt = t.lastBacktestSummary;
    const strategyLabel =
      bt.strategy === 'TURTLE_SYS_2'
        ? `Turtle System 2${bt.pyramiding ? ' (4-unit pyramiding)' : ' (1-unit)'}`
        : 'Crane Strike historical replay';
    const netSign = bt.netR >= 0 ? '+' : '';
    const grossSign = bt.grossR >= 0 ? '+' : '';
    lines.push(
      `Latest Local Zero-Lookahead Backtest (${strategyLabel} on ${bt.symbol} ${bt.interval}, ${bt.barsEvaluated} bars): ${bt.tradesCount} trades, ${bt.winRatePct.toFixed(1)}% win rate, Net ${netSign}${bt.netR.toFixed(2)}R vs. Gross ${grossSign}${bt.grossR.toFixed(2)}R, fee and slippage drag -${bt.feeDragR.toFixed(2)}R ($${bt.feeDragUsd.toFixed(0)}), max drawdown -${bt.maxDrawdownR.toFixed(2)}R, single-trade outlier share ${bt.outlierSharePct.toFixed(1)}%.`
    );
  }

  return lines.join('\n');
}

/**
 * Shared system instruction builder for both Server Proxy (`/api/tutor`) and Direct Browser BYOK.
 * Step 0 injects full telemetry + trade memory; steps 2–4 (step >= 1) inject only a lean desk anchor
 * to avoid re-billing the full telemetry blob on every tool step.
 */
export function buildSystemInstructionWithContext(params: {
  telemetry?: unknown;
  tradeMemory?: unknown;
  step?: number;
}): string {
  if (typeof params.step === 'number' && params.step >= 1) {
    if (
      params.telemetry &&
      typeof params.telemetry === 'object' &&
      'symbol' in params.telemetry
    ) {
      const t = params.telemetry as Partial<TutorPromptTelemetryLike>;
      const hurstTxt =
        typeof t.hurstAsset === 'number' && Number.isFinite(t.hurstAsset)
          ? `H=${t.hurstAsset.toFixed(3)}`
          : 'H=n/a';
      const priceTxt =
        typeof t.livePrice === 'number' && Number.isFinite(t.livePrice)
          ? `$${Number(t.livePrice.toFixed(2))}`
          : '';
      return `${SOCRATIC_SYSTEM_INSTRUCTION}\n\nACTIVE DESK ANCHOR: ${t.symbol ?? 'BTCUSDT'} ${t.interval ?? '15m'} ${priceTxt} (${hurstTxt}, ${t.craneState ?? 'SYNCED'}). Use the compact tool outputs already in the thread; do not re-call identical tools.`;
    }
    return SOCRATIC_SYSTEM_INSTRUCTION;
  }

  const telemetryBriefing =
    params.telemetry &&
    typeof params.telemetry === 'object' &&
    'symbol' in params.telemetry &&
    'activeLens' in params.telemetry
      ? formatTelemetryForMentorPrompt(params.telemetry as TutorPromptTelemetryLike)
      : '';

  const memoryBriefing =
    params.tradeMemory &&
    typeof params.tradeMemory === 'object' &&
    'nearest20Stats' in params.tradeMemory
      ? formatTradeMemoryForMentorPrompt(params.tradeMemory as TradeMemoryContext)
      : '';

  if (!telemetryBriefing && !memoryBriefing) {
    return SOCRATIC_SYSTEM_INSTRUCTION;
  }

  return [
    SOCRATIC_SYSTEM_INSTRUCTION,
    telemetryBriefing ? `\nLIVE DESK TELEMETRY SNAPSHOT:\n${telemetryBriefing}` : '',
    memoryBriefing ? `\n${memoryBriefing}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Legacy 2-phase single-prompt text builder used by `/api/tutor` fallback mode.
 */
export function buildDeskPromptText(params: {
  prompt: string;
  telemetry?: unknown;
  tradeMemory?: unknown;
  history?: unknown;
}): string {
  const historyLines = Array.isArray(params.history)
    ? params.history
        .slice(-6)
        .filter(
          (m): m is { role: 'user' | 'mentor'; text: string } =>
            Boolean(m) &&
            typeof m === 'object' &&
            ((m as { role?: unknown }).role === 'user' ||
              (m as { role?: unknown }).role === 'mentor') &&
            typeof (m as { text?: unknown }).text === 'string'
        )
        .map((m) => {
          const cleaned = m.text.trim().slice(0, MAX_HISTORY_ITEM_CHARS);
          return `${m.role === 'mentor' ? 'Mentor' : 'Trader'}: ${cleaned}`;
        })
        .filter(Boolean)
        .join('\n')
    : '';

  const telemetryBriefing =
    params.telemetry &&
    typeof params.telemetry === 'object' &&
    'symbol' in params.telemetry &&
    'activeLens' in params.telemetry
      ? formatTelemetryForMentorPrompt(params.telemetry as TutorPromptTelemetryLike)
      : 'Live telemetry unavailable.';

  const memoryBriefing =
    params.tradeMemory &&
    typeof params.tradeMemory === 'object' &&
    'nearest20Stats' in params.tradeMemory
      ? formatTradeMemoryForMentorPrompt(params.tradeMemory as TradeMemoryContext)
      : '';

  return [
    'LIVE DESK TELEMETRY BRIEFING:',
    telemetryBriefing,
    memoryBriefing ? `\n${memoryBriefing}` : '',
    historyLines ? `\nRECENT DIALOGUE:\n${historyLines}` : '',
    `\nTRADER MESSAGE:\n${params.prompt}`,
    '\nIf the trader asks to draw, mark, pin, highlight, or clear chart levels, invoke the matching chart tool(s). If the trader asks for a Crane Strike audit or multi-asset radar scan, invoke run_crane_strike_audit or scan_crane_radar. If the trader asks about liquidation heatmaps, squeeze magnets, options GEX, Gamma Flip, Max Pain, or directional gravity odds, invoke inspect_derivatives_gravity. If the trader asks to chart or compare ledger performance by sector, playbook, override vs crane, symbol, or UTC rollup, invoke render_ledger_report. If the trader asks to reflect on trade history, post-mortems, or update Desk Rules, invoke query_trade_memory and/or save_desk_lesson. Otherwise respond in 2 to 3 terse, plain-English sentences using exact numbers from the briefing above (zero raw JSON keys, zero backticks, zero bullet lists) and end with ONE sharp Socratic question.',
  ]
    .filter(Boolean)
    .join('\n');
}
