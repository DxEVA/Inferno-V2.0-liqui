/**
 * Keyless Deribit Options Dealer Gamma Exposure (GEX) & Max Pain Engine.
 *
 * Implements analytical Black-76 Gamma, dealer GEX per 1% spot move,
 * Call Wall / Put Wall detection, cumulative net-GEX zero-crossing Gamma Flip,
 * and nearest-major-expiry Max Pain calculation in pure TypeScript.
 */

export type DeribitCurrency = 'BTC' | 'ETH';

export type OptionsGexScope = 'DIRECT' | 'BTC_MACRO_SPILLOVER';

export type GammaRegime = 'POSITIVE_PIN' | 'NEGATIVE_ACCEL';

export interface ParsedDeribitOption {
  instrumentName: string;
  currency: DeribitCurrency;
  expiryMs: number;
  expiryLabel: string;
  strike: number;
  type: 'C' | 'P';
  openInterest: number;
  markIv: number; // Percentage, e.g. 58.4 for 58.4%
  underlyingPrice: number;
}

export interface StrikeGexRow {
  strike: number;
  callGexUsd: number;
  putGexUsd: number;
  netGexUsd: number;
  cumulativeNetGexUsd: number;
  callOi: number;
  putOi: number;
}

export interface OptionsGexResult {
  available: boolean;
  currency: DeribitCurrency;
  scope: OptionsGexScope;
  spotPrice: number;
  activeContractsCount: number;
  activeStrikesCount: number;
  callWall: number | null;
  callWallGexUsd: number;
  putWall: number | null;
  putWallGexUsd: number;
  gammaFlip: number | null;
  netGexUsd: number;
  gammaRegime: GammaRegime;
  maxPain: number | null;
  nextExpiryLabel: string | null;
  daysToExpiry: number | null;
  putCallOiRatio: number | null;
  strikes: StrikeGexRow[];
  note: string;
  fetchedAt: number;
  reason?: string;
}

export const DERIBIT_OI_DELAY_NOTE =
  'Deribit OI summary carries an 8h exchange reporting delay';

const MONTH_MAP: Record<string, number> = {
  JAN: 0,
  FEB: 1,
  MAR: 2,
  APR: 3,
  MAY: 4,
  JUN: 5,
  JUL: 6,
  AUG: 7,
  SEP: 8,
  OCT: 9,
  NOV: 10,
  DEC: 11,
};

const YEAR_MS = 365 * 86400 * 1000;
const DAY_MS = 86400 * 1000;
const TACTICAL_MAX_DAYS = 45;
const SQRT_2_PI = Math.sqrt(2 * Math.PI);
const CLIENT_OPTIONS_CACHE_TTL_MS = 3 * 60 * 1000; // 3m client cache

interface CachedClientOptionsResponse {
  currency: DeribitCurrency;
  contracts: ParsedDeribitOption[];
  fetchedAt: number;
}

const clientOptionsCache = new Map<DeribitCurrency, CachedClientOptionsResponse>();

function roundPrice(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (Math.abs(v) >= 100) return Number(v.toFixed(2));
  if (Math.abs(v) >= 1) return Number(v.toFixed(4));
  return Number(v.toFixed(6));
}

/**
 * Parses a Deribit option instrument name such as `BTC-27DEC26-95000-C`
 * or `ETH-4APR25-2800-P` into expiry UTC ms (08:00 UTC), strike, and type.
 */
export function parseDeribitInstrumentName(name: string): {
  currency: DeribitCurrency;
  expiryMs: number;
  expiryLabel: string;
  strike: number;
  type: 'C' | 'P';
} | null {
  if (typeof name !== 'string') return null;
  const match = /^(BTC|ETH)-(\d{1,2})([A-Z]{3})(\d{2})-(\d+(?:\.\d+)?)-([CP])$/i.exec(
    name.trim()
  );
  if (!match) return null;

  const currency = match[1].toUpperCase() as DeribitCurrency;
  const day = Number(match[2]);
  const monStr = match[3].toUpperCase();
  const yrShort = Number(match[4]);
  const strike = Number(match[5]);
  const type = match[6].toUpperCase() as 'C' | 'P';

  const monthIdx = MONTH_MAP[monStr];
  if (monthIdx === undefined || !Number.isFinite(day) || day < 1 || day > 31) return null;
  if (!Number.isFinite(strike) || strike <= 0) return null;

  const year = 2000 + yrShort;
  // Deribit options settle at 08:00 UTC on expiry date
  const expiryMs = Date.UTC(year, monthIdx, day, 8, 0, 0, 0);
  if (!Number.isFinite(expiryMs)) return null;

  const expiryLabel = `${day}${monStr}${String(yrShort).padStart(2, '0')}`;
  return { currency, expiryMs, expiryLabel, strike, type };
}

/**
 * Analytical Black-76 Gamma:
 *   d1 = (ln(F / K) + 0.5 * sigma^2 * T) / (sigma * sqrt(T))
 *   phi(d1) = exp(-0.5 * d1^2) / sqrt(2 * pi)
 *   gamma = phi(d1) / (F * sigma * sqrt(T))
 */
export function computeBlack76Gamma(
  forwardPrice: number,
  strike: number,
  timeToExpiryYears: number,
  sigma: number
): number {
  if (
    !Number.isFinite(forwardPrice) ||
    !Number.isFinite(strike) ||
    !Number.isFinite(timeToExpiryYears) ||
    !Number.isFinite(sigma) ||
    forwardPrice <= 0 ||
    strike <= 0 ||
    timeToExpiryYears <= 0.001 ||
    sigma <= 0.01
  ) {
    return 0;
  }

  const sqrtT = Math.sqrt(timeToExpiryYears);
  const volSqrtT = sigma * sqrtT;
  const d1 = (Math.log(forwardPrice / strike) + 0.5 * sigma * sigma * timeToExpiryYears) / volSqrtT;
  const phi = Math.exp(-0.5 * d1 * d1) / SQRT_2_PI;
  const gamma = phi / (forwardPrice * volSqrtT);

  return Number.isFinite(gamma) && gamma > 0 ? gamma : 0;
}

export function resolveOptionsCurrencyAndScope(symbol: string): {
  currency: DeribitCurrency;
  scope: OptionsGexScope;
} {
  const upper = symbol.trim().toUpperCase();
  if (upper.startsWith('BTC')) {
    return { currency: 'BTC', scope: 'DIRECT' };
  }
  if (upper.startsWith('ETH')) {
    return { currency: 'ETH', scope: 'DIRECT' };
  }
  return { currency: 'BTC', scope: 'BTC_MACRO_SPILLOVER' };
}

export function buildUnavailableOptionsGex(
  currency: DeribitCurrency,
  scope: OptionsGexScope,
  spotPrice = 0,
  reason = 'Options GEX telemetry unavailable'
): OptionsGexResult {
  return {
    available: false,
    currency,
    scope,
    spotPrice,
    activeContractsCount: 0,
    activeStrikesCount: 0,
    callWall: null,
    callWallGexUsd: 0,
    putWall: null,
    putWallGexUsd: 0,
    gammaFlip: null,
    netGexUsd: 0,
    gammaRegime: 'POSITIVE_PIN',
    maxPain: null,
    nextExpiryLabel: null,
    daysToExpiry: null,
    putCallOiRatio: null,
    strikes: [],
    note: DERIBIT_OI_DELAY_NOTE,
    fetchedAt: Date.now(),
    reason,
  };
}

/**
 * Pure deterministic Black-76 Dealer Gamma & Structural Levels calculator.
 */
export function computeOptionsGex(
  contracts: readonly ParsedDeribitOption[],
  spotPrice: number,
  nowMs: number = Date.now(),
  options?: {
    currency?: DeribitCurrency;
    scope?: OptionsGexScope;
    fetchedAt?: number;
  }
): OptionsGexResult {
  const currency: DeribitCurrency =
    options?.currency ?? contracts[0]?.currency ?? 'BTC';
  const scope: OptionsGexScope = options?.scope ?? 'DIRECT';
  const fetchedAt = options?.fetchedAt ?? nowMs;

  const activeContracts = contracts.filter(
    (c) =>
      Number.isFinite(c.expiryMs) &&
      c.expiryMs > nowMs &&
      Number.isFinite(c.strike) &&
      c.strike > 0 &&
      Number.isFinite(c.openInterest) &&
      c.openInterest > 0 &&
      Number.isFinite(c.markIv) &&
      c.markIv > 1
  );

  if (activeContracts.length === 0) {
    return buildUnavailableOptionsGex(
      currency,
      scope,
      spotPrice,
      'No active non-zero OI contracts found'
    );
  }

  // Resolve spot from live input or median underlyingPrice in contracts
  let resolvedSpot =
    Number.isFinite(spotPrice) && spotPrice > 0 ? spotPrice : 0;
  if (resolvedSpot <= 0) {
    const validUnderlyings = activeContracts
      .map((c) => c.underlyingPrice)
      .filter((u) => Number.isFinite(u) && u > 0)
      .sort((a, b) => a - b);
    resolvedSpot =
      validUnderlyings.length > 0
        ? validUnderlyings[Math.floor(validUnderlyings.length / 2)]
        : activeContracts[0].strike;
  }

  // Focus GEX aggregation on tactical expiries (<= 45 days); fall back to all if none <= 45d
  const maxTacticalMs = nowMs + TACTICAL_MAX_DAYS * DAY_MS;
  const tacticalContracts = activeContracts.filter((c) => c.expiryMs <= maxTacticalMs);
  const gexPool = tacticalContracts.length > 0 ? tacticalContracts : activeContracts;

  const strikeMap = new Map<
    number,
    { callGexUsd: number; putGexUsd: number; callOi: number; putOi: number }
  >();

  let totalCallOi = 0;
  let totalPutOi = 0;

  for (const c of gexPool) {
    const T = (c.expiryMs - nowMs) / YEAR_MS;
    const sigma = c.markIv / 100;
    const F = c.underlyingPrice > 0 ? c.underlyingPrice : resolvedSpot;

    if (T <= 0.001 || sigma <= 0.01 || F <= 0) continue;

    const gamma = computeBlack76Gamma(F, c.strike, T, sigma);
    const gexUsd =
      gamma * c.openInterest * F * F * 0.01 * (c.type === 'C' ? 1 : -1);

    let entry = strikeMap.get(c.strike);
    if (!entry) {
      entry = { callGexUsd: 0, putGexUsd: 0, callOi: 0, putOi: 0 };
      strikeMap.set(c.strike, entry);
    }

    if (c.type === 'C') {
      entry.callGexUsd += gexUsd;
      entry.callOi += c.openInterest;
      totalCallOi += c.openInterest;
    } else {
      entry.putGexUsd += gexUsd;
      entry.putOi += c.openInterest;
      totalPutOi += c.openInterest;
    }
  }

  const sortedStrikes = Array.from(strikeMap.keys()).sort((a, b) => a - b);
  if (sortedStrikes.length === 0) {
    return buildUnavailableOptionsGex(
      currency,
      scope,
      resolvedSpot,
      'No valid Black-76 strikes within horizon'
    );
  }

  let runningCum = 0;
  let netGexUsd = 0;
  let callWall: number | null = null;
  let callWallGexUsd = 0;
  let putWall: number | null = null;
  let putWallGexUsd = 0; // negative

  const strikes: StrikeGexRow[] = sortedStrikes.map((strike) => {
    const agg = strikeMap.get(strike)!;
    const rowNet = agg.callGexUsd + agg.putGexUsd;
    runningCum += rowNet;
    netGexUsd += rowNet;

    if (agg.callGexUsd > callWallGexUsd) {
      callWallGexUsd = agg.callGexUsd;
      callWall = strike;
    }
    if (agg.putGexUsd < putWallGexUsd) {
      putWallGexUsd = agg.putGexUsd;
      putWall = strike;
    }

    return {
      strike: roundPrice(strike),
      callGexUsd: Math.round(agg.callGexUsd),
      putGexUsd: Math.round(agg.putGexUsd),
      netGexUsd: Math.round(rowNet),
      cumulativeNetGexUsd: Math.round(runningCum),
      callOi: Number(agg.callOi.toFixed(2)),
      putOi: Number(agg.putOi.toFixed(2)),
    };
  });

  // Interpolated zero-crossing of cumulative net GEX (null if monotonic in sign)
  const flipCandidates: number[] = [];
  for (let i = 1; i < strikes.length; i++) {
    const prev = strikes[i - 1];
    const curr = strikes[i];
    const c0 = prev.cumulativeNetGexUsd;
    const c1 = curr.cumulativeNetGexUsd;
    if ((c0 < 0 && c1 >= 0) || (c0 > 0 && c1 <= 0)) {
      const denom = c1 - c0;
      if (denom !== 0) {
        const frac = (0 - c0) / denom;
        const flip = prev.strike + frac * (curr.strike - prev.strike);
        if (Number.isFinite(flip) && flip > 0) {
          flipCandidates.push(flip);
        }
      }
    }
  }

  let gammaFlip: number | null = null;
  if (flipCandidates.length > 0) {
    gammaFlip = roundPrice(
      flipCandidates.reduce((best, cand) =>
        Math.abs(cand - resolvedSpot) < Math.abs(best - resolvedSpot) ? cand : best
      )
    );
  }

  const gammaRegime: GammaRegime =
    gammaFlip !== null
      ? resolvedSpot >= gammaFlip
        ? 'POSITIVE_PIN'
        : 'NEGATIVE_ACCEL'
      : netGexUsd >= 0
        ? 'POSITIVE_PIN'
        : 'NEGATIVE_ACCEL';

  // Nearest major expiry Max Pain calculation
  const expiryGroups = new Map<
    number,
    { label: string; totalOi: number; contracts: ParsedDeribitOption[] }
  >();
  for (const c of activeContracts) {
    let grp = expiryGroups.get(c.expiryMs);
    if (!grp) {
      grp = { label: c.expiryLabel, totalOi: 0, contracts: [] };
      expiryGroups.set(c.expiryMs, grp);
    }
    grp.totalOi += c.openInterest;
    grp.contracts.push(c);
  }

  const sortedExpiries = Array.from(expiryGroups.entries()).sort((a, b) => a[0] - b[0]);
  // Pick the nearest expiry with meaningful OI (>= 3% of max expiry OI) and at least 2 strikes
  const maxExpiryOi = sortedExpiries.reduce((m, [, g]) => Math.max(m, g.totalOi), 0);
  const majorExpiryEntry =
    sortedExpiries.find(([, g]) => {
      const uniqStrikes = new Set(g.contracts.map((c) => c.strike)).size;
      return uniqStrikes >= 2 && g.totalOi >= maxExpiryOi * 0.03;
    }) ?? sortedExpiries[0];

  let maxPain: number | null = null;
  let nextExpiryLabel: string | null = null;
  let daysToExpiry: number | null = null;

  if (majorExpiryEntry) {
    const [expiryMs, grp] = majorExpiryEntry;
    nextExpiryLabel = grp.label;
    daysToExpiry = Number(Math.max(0.1, (expiryMs - nowMs) / DAY_MS).toFixed(1));

    const candidateStrikes = Array.from(new Set(grp.contracts.map((c) => c.strike))).sort(
      (a, b) => a - b
    );
    let minPayout = Infinity;
    let bestStrike: number | null = null;

    for (const settleStrike of candidateStrikes) {
      let totalBuyerPayout = 0;
      for (const c of grp.contracts) {
        if (c.type === 'C') {
          if (settleStrike > c.strike) {
            totalBuyerPayout += (settleStrike - c.strike) * c.openInterest;
          }
        } else {
          if (c.strike > settleStrike) {
            totalBuyerPayout += (c.strike - settleStrike) * c.openInterest;
          }
        }
      }
      if (totalBuyerPayout < minPayout) {
        minPayout = totalBuyerPayout;
        bestStrike = settleStrike;
      }
    }

    maxPain = bestStrike !== null ? roundPrice(bestStrike) : null;
  }

  const putCallOiRatio =
    totalCallOi > 0 ? Number((totalPutOi / totalCallOi).toFixed(3)) : null;

  return {
    available: true,
    currency,
    scope,
    spotPrice: roundPrice(resolvedSpot),
    activeContractsCount: gexPool.length,
    activeStrikesCount: strikes.length,
    callWall: callWall !== null ? roundPrice(callWall) : null,
    callWallGexUsd: Math.round(callWallGexUsd),
    putWall: putWall !== null ? roundPrice(putWall) : null,
    putWallGexUsd: Math.round(putWallGexUsd),
    gammaFlip,
    netGexUsd: Math.round(netGexUsd),
    gammaRegime,
    maxPain,
    nextExpiryLabel,
    daysToExpiry,
    putCallOiRatio,
    strikes,
    note: DERIBIT_OI_DELAY_NOTE,
    fetchedAt,
  };
}

interface OptionsProxyResponse {
  ok?: boolean;
  currency?: DeribitCurrency;
  contracts?: ParsedDeribitOption[];
  fetchedAt?: number;
  error?: string;
}

/**
 * Fetches keyless Deribit options chain via `/api/options?currency=BTC|ETH`
 * and computes Black-76 Dealer GEX & Max Pain. For non-BTC/ETH symbols,
 * loads BTC GEX and tags `scope: 'BTC_MACRO_SPILLOVER'`.
 */
export async function fetchOptionsGex(
  symbol: string,
  spotPrice: number,
  signal?: AbortSignal
): Promise<OptionsGexResult> {
  const { currency, scope } = resolveOptionsCurrencyAndScope(symbol);
  const now = Date.now();

  let cached = clientOptionsCache.get(currency);
  if (!cached || now - cached.fetchedAt > CLIENT_OPTIONS_CACHE_TTL_MS) {
    try {
      const res = await fetch(`/api/options?currency=${currency}`, { signal });
      if (!res.ok) {
        return buildUnavailableOptionsGex(
          currency,
          scope,
          scope === 'DIRECT' ? spotPrice : 0,
          `Options proxy HTTP ${res.status}`
        );
      }
      const payload = (await res.json()) as OptionsProxyResponse;
      const contracts = Array.isArray(payload.contracts) ? payload.contracts : [];
      cached = {
        currency,
        contracts,
        fetchedAt: typeof payload.fetchedAt === 'number' ? payload.fetchedAt : now,
      };
      clientOptionsCache.set(currency, cached);
    } catch {
      return buildUnavailableOptionsGex(
        currency,
        scope,
        scope === 'DIRECT' ? spotPrice : 0,
        'Options proxy unreachable'
      );
    }
  }

  // For BTC_MACRO_SPILLOVER on altcoins, let computeOptionsGex use BTC's underlying price
  const effectiveSpot = scope === 'DIRECT' ? spotPrice : 0;

  return computeOptionsGex(cached.contracts, effectiveSpot, Date.now(), {
    currency,
    scope,
    fetchedAt: cached.fetchedAt,
  });
}
