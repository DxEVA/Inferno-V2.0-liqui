/**
 * Pure Global Sentiment & Fear/Greed Model.
 * Combines live Alternative.me Crypto Fear & Greed (via /api/sentiment) with
 * either Eulerpool Market Fear & Greed or a transparent Tier-2 TradFi Macro Proxy
 * mapped from SPY/TLT, HYG/LQD, and CPER/GLD Z-scores.
 */

import type { RatioRowData } from '../types/liquidity';

export type FearGreedBand =
  | 'Extreme Fear'
  | 'Fear'
  | 'Neutral'
  | 'Greed'
  | 'Extreme Greed';

export interface FearGreedHistoryPoint {
  value: number;
  classification: FearGreedBand;
  timestamp: number;
}

export interface CryptoFearGreedData {
  value: number;
  classification: FearGreedBand;
  timestamp: number;
  yesterday: number | null;
  weekAgo: number | null;
  history7d: FearGreedHistoryPoint[];
}

export interface TradfiSentimentData {
  value: number;
  classification: FearGreedBand;
  source: 'EULERPOOL' | 'MACRO_PROXY';
  detail: string;
}

export interface SentimentApiResponse {
  crypto: CryptoFearGreedData;
  tradfi: TradfiSentimentData | null;
  source: 'ALTERNATIVE.ME' | 'FALLBACK';
  fetchedAt: number;
}

export interface SentimentDivergence {
  spread: number; // tradfi - crypto
  divergent: boolean;
  label: string;
  tone: 'emerald' | 'coral' | 'gold' | 'muted';
}

export function classifyFearGreed(value: number): FearGreedBand {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  if (clamped <= 24) return 'Extreme Fear';
  if (clamped <= 44) return 'Fear';
  if (clamped <= 54) return 'Neutral';
  if (clamped <= 74) return 'Greed';
  return 'Extreme Greed';
}

export function getFearGreedToneColor(value: number): string {
  const clamped = Math.max(0, Math.min(100, value));
  if (clamped <= 24) return '#F43F5E';
  if (clamped <= 44) return '#D97757';
  if (clamped <= 54) return '#8B92A3';
  if (clamped <= 74) return '#2EA37A';
  return '#10B981';
}

/**
 * Pure transparent 0–100 TradFi Equity & Credit Sentiment Proxy mapped from
 * live Tier-2 SPY/TLT (equity vs duration), HYG/LQD (credit appetite), and CPER/GLD (cyclical growth).
 */
export function computeTradfiMacroSentiment(ratios: RatioRowData[]): TradfiSentimentData {
  const findZ = (id: string, pairHint: string): number | null => {
    const match = ratios.find(
      (r) => r.id === id || r.pair.toUpperCase().includes(pairHint.toUpperCase())
    );
    return match && Number.isFinite(match.zScore) ? match.zScore : null;
  };

  const spyTlt = findZ('spy-tlt', 'SPY / TLT');
  const hygLqd = findZ('hyg-lqd', 'HYG / LQD');
  const cperGld = findZ('cper-gld', 'CPER / GLD');

  const weighted: Array<{ label: string; z: number; weight: number }> = [];
  if (spyTlt !== null) weighted.push({ label: 'SPY/TLT', z: spyTlt, weight: 0.45 });
  if (hygLqd !== null) weighted.push({ label: 'HYG/LQD', z: hygLqd, weight: 0.35 });
  if (cperGld !== null) weighted.push({ label: 'CPER/GLD', z: cperGld, weight: 0.2 });

  if (weighted.length === 0) {
    return {
      value: 50,
      classification: 'Neutral',
      source: 'MACRO_PROXY',
      detail: 'Awaiting Tier-2 macro ratios',
    };
  }

  const totalWeight = weighted.reduce((acc, item) => acc + item.weight, 0);
  const compositeZ = weighted.reduce((acc, item) => acc + item.z * item.weight, 0) / totalWeight;
  // Map [-2.5σ, +2.5σ] smoothly into [5, 95] centered at 50
  const normalized = Math.max(0, Math.min(100, Math.round(50 + (compositeZ / 2.5) * 45)));
  const detail = weighted
    .map((w) => `${w.label} ${w.z >= 0 ? '+' : ''}${w.z.toFixed(1)}σ`)
    .join(' · ');

  return {
    value: normalized,
    classification: classifyFearGreed(normalized),
    source: 'MACRO_PROXY',
    detail,
  };
}

export function computeSentimentDivergence(
  cryptoValue: number,
  tradfiValue: number
): SentimentDivergence {
  const cryptoBand = classifyFearGreed(cryptoValue);
  const tradfiBand = classifyFearGreed(tradfiValue);
  const spread = Math.round(tradfiValue - cryptoValue);
  const absSpread = Math.abs(spread);

  if (absSpread >= 18) {
    if (cryptoValue <= 44 && tradfiValue >= 55) {
      return {
        spread,
        divergent: true,
        label: `Divergence: Crypto ${cryptoBand} (${Math.round(cryptoValue)}) vs. Equity ${tradfiBand} (${Math.round(tradfiValue)})`,
        tone: 'gold',
      };
    }
    if (cryptoValue >= 55 && tradfiValue <= 44) {
      return {
        spread,
        divergent: true,
        label: `Divergence: Crypto ${cryptoBand} (${Math.round(cryptoValue)}) vs. Equity ${tradfiBand} (${Math.round(tradfiValue)})`,
        tone: 'coral',
      };
    }
    return {
      spread,
      divergent: true,
      label: `Cross-asset spread ${absSpread} pts (Crypto ${Math.round(cryptoValue)} · TradFi ${Math.round(tradfiValue)})`,
      tone: 'gold',
    };
  }

  const alignedTone: SentimentDivergence['tone'] =
    cryptoValue >= 55 ? 'emerald' : cryptoValue <= 44 ? 'coral' : 'muted';
  return {
    spread,
    divergent: false,
    label: `Aligned Regime · Crypto ${Math.round(cryptoValue)} / TradFi ${Math.round(tradfiValue)}`,
    tone: alignedTone,
  };
}

export const FALLBACK_SENTIMENT_RESPONSE: SentimentApiResponse = {
  crypto: {
    value: 46,
    classification: 'Neutral',
    timestamp: Date.now(),
    yesterday: 44,
    weekAgo: 51,
    history7d: [
      { value: 51, classification: 'Neutral', timestamp: Date.now() - 6 * 86400_000 },
      { value: 49, classification: 'Neutral', timestamp: Date.now() - 5 * 86400_000 },
      { value: 45, classification: 'Neutral', timestamp: Date.now() - 4 * 86400_000 },
      { value: 42, classification: 'Fear', timestamp: Date.now() - 3 * 86400_000 },
      { value: 43, classification: 'Fear', timestamp: Date.now() - 2 * 86400_000 },
      { value: 44, classification: 'Fear', timestamp: Date.now() - 1 * 86400_000 },
      { value: 46, classification: 'Neutral', timestamp: Date.now() },
    ],
  },
  tradfi: null,
  source: 'FALLBACK',
  fetchedAt: Date.now(),
};

export async function fetchSentimentSnapshot(
  signal?: AbortSignal
): Promise<SentimentApiResponse> {
  try {
    const res = await fetch('/api/sentiment', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    const ct = res.headers.get('content-type') ?? '';
    if (!res.ok || !ct.toLowerCase().includes('application/json')) {
      return FALLBACK_SENTIMENT_RESPONSE;
    }
    const json = (await res.json()) as Partial<SentimentApiResponse>;
    if (!json.crypto || typeof json.crypto.value !== 'number') {
      return FALLBACK_SENTIMENT_RESPONSE;
    }
    return {
      crypto: json.crypto,
      tradfi: json.tradfi ?? null,
      source: json.source === 'ALTERNATIVE.ME' ? 'ALTERNATIVE.ME' : 'FALLBACK',
      fetchedAt: typeof json.fetchedAt === 'number' ? json.fetchedAt : Date.now(),
    };
  } catch {
    return FALLBACK_SENTIMENT_RESPONSE;
  }
}
