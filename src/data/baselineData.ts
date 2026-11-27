import type { DashboardSnapshot, Timeframe } from '../types/liquidity';
import { formatNumericValue } from '../utils/liquidityModel';

const BASELINE_1D: DashboardSnapshot = {
  timeframe: '1D',
  regimeLabel: 'Stage 2 · Early Liquidity Expansion',
  coreLiquidityDisplay: '$6.18T',
  coreLiquidityRaw: 6.18,
  macroStrip: [
    {
      id: 'fed-liq',
      label: 'Fed Net Liq',
      value: '$6.18T',
      delta: '+1.4%',
      tone: 'inflow',
    },
    {
      id: 'tga',
      label: 'Treasury TGA',
      value: '$742B',
      delta: '-$18B',
      tone: 'inflow',
    },
    {
      id: 'curve-10y2y',
      label: '10Y-2Y',
      value: '+0.34%',
      delta: '+3bps',
      tone: 'neutral',
    },
    {
      id: 'stablecoins',
      label: 'Stablecoins',
      value: '$214.6B',
      delta: '+$1.9B',
      tone: 'inflow',
    },
  ],
  pillars: [
    {
      id: 'usd-cash',
      side: 'left',
      name: 'USD / CASH',
      instrumentLabel: 'DXY',
      priceDisplay: '103.42',
      rawPrice: 103.42,
      pricePrefix: '',
      priceDecimals: 2,
      priceSuffix: '',
      zScore: -0.84,
      changePct: '-0.41%',
      flowSharePct: 14.3,
      feedSource: 'Eulerpool 15m',
      summary:
        'Dollar index easing below 20D mean as TGA drawdown releases cash reserves into risk funding channels.',
      drivers: [
        { label: 'DXY Spot Index', value: '103.42', tone: 'outflow' },
        { label: 'ON RRP Facility', value: '$148B (-$12B)', tone: 'outflow' },
        { label: '3M T-Bill Implied', value: '4.48%', tone: 'neutral' },
      ],
    },
    {
      id: 'sovereign-bonds',
      side: 'left',
      name: 'SOVEREIGN BONDS',
      instrumentLabel: 'TLT',
      priceDisplay: '$94.15',
      rawPrice: 94.15,
      pricePrefix: '$',
      priceDecimals: 2,
      priceSuffix: '',
      zScore: 0.62,
      changePct: '+0.54%',
      flowSharePct: 10.6,
      feedSource: 'Eulerpool 15m',
      summary:
        'Long-duration sovereign bids stabilizing collateral velocity as real yields compress from cycle highs.',
      drivers: [
        { label: 'US 10Y Nominal', value: '4.18% (-4bps)', tone: 'inflow' },
        { label: 'MOVE Vol Index', value: '96.4 (-3.1)', tone: 'inflow' },
        { label: '10Y-2Y Steepener', value: '+0.34%', tone: 'neutral' },
      ],
    },
    {
      id: 'net-liquidity-core',
      side: 'core',
      name: 'NET LIQUIDITY CORE',
      instrumentLabel: 'FED - TGA - RRP',
      priceDisplay: '$6.18T',
      rawPrice: 6.18,
      pricePrefix: '$',
      priceDecimals: 2,
      priceSuffix: 'T',
      zScore: 1.18,
      changePct: '+1.40%',
      flowSharePct: 100.0,
      feedSource: 'Federal Reserve H.4.1 · Daily TGA',
      summary:
        'Global dollar liquidity core expanding on Treasury General Account spend-down and net stablecoin minting.',
      drivers: [
        { label: 'Fed Balance Sheet', value: '$7.07T', tone: 'neutral' },
        { label: 'Treasury TGA Drain', value: '-$18.0B (7D)', tone: 'inflow' },
        { label: 'Stablecoin Net Mint', value: '+$1.9B (7D)', tone: 'inflow' },
      ],
    },
    {
      id: 'equities',
      side: 'right',
      name: 'EQUITIES',
      instrumentLabel: 'SPY · QQQ',
      priceDisplay: '$598.40',
      rawPrice: 598.4,
      pricePrefix: '$',
      priceDecimals: 2,
      priceSuffix: '',
      zScore: 1.35,
      changePct: '+0.92%',
      flowSharePct: 20.1,
      feedSource: 'Eulerpool 15m',
      flowMode: 'MACRO_AMBIENT',
      summary:
        'Broad equity duration absorbing systematic inflows with credit spreads tightening across high-yield tiers.',
      drivers: [
        { label: 'SPY / TLT Ratio', value: '6.356 (+1.28σ)', tone: 'inflow' },
        { label: 'HYG / LQD Credit', value: '0.734 (+0.74σ)', tone: 'inflow' },
        { label: 'VIX Term Structure', value: '0.89 Contango', tone: 'neutral' },
      ],
    },
    {
      id: 'gold',
      side: 'right',
      name: 'GOLD 24/7',
      instrumentLabel: 'PAXG · GLD',
      priceDisplay: '$2,684.50',
      rawPrice: 2684.5,
      pricePrefix: '$',
      priceDecimals: 2,
      priceSuffix: '',
      zScore: 0.88,
      changePct: '+0.54%',
      flowSharePct: 13.1,
      feedSource: 'Binance 1s',
      flowMode: 'LIVE_24_7',
      summary:
        '24/7 monetary bullion conduit driven by live Binance PAXGUSDT aggTrade prints.',
      drivers: [
        { label: 'PAXG Live Spot (1s)', value: '$2,684.50', tone: 'inflow' },
        { label: 'PAXG Session CVD', value: '+$19.4M', tone: 'inflow' },
        { label: 'GLD Proxy (15m)', value: '$247.80 (+0.42%)', tone: 'inflow' },
      ],
    },
    {
      id: 'ind-metals',
      side: 'right',
      name: 'IND. METALS',
      instrumentLabel: 'CPER · SLV',
      priceDisplay: '$28.30',
      rawPrice: 28.3,
      pricePrefix: '$',
      priceDecimals: 2,
      priceSuffix: '',
      zScore: 0.94,
      changePct: '+0.96%',
      flowSharePct: 14.0,
      feedSource: 'Eulerpool 15m',
      flowMode: 'MACRO_AMBIENT',
      summary:
        'Copper & Silver industrial reflation pillar advancing against safe-haven bullion.',
      drivers: [
        { label: 'CPER / GLD Ratio', value: '0.114 (+0.86σ)', tone: 'inflow' },
        { label: 'SLV Silver Proxy', value: '$29.45 (+0.88%)', tone: 'inflow' },
      ],
    },
    {
      id: 'crypto',
      side: 'right',
      name: 'CRYPTO 24/7',
      instrumentLabel: 'BTC · ETH',
      priceDisplay: '$94,280',
      rawPrice: 94280,
      pricePrefix: '$',
      priceDecimals: 0,
      priceSuffix: '',
      zScore: 2.14,
      changePct: '+3.18%',
      flowSharePct: 31.8,
      feedSource: 'Binance 1s',
      flowMode: 'LIVE_24_7',
      summary:
        'Highest-beta liquidity sponge leading capital rotation; spot CVD and stablecoin inflow velocity at 90D highs.',
      drivers: [
        { label: 'BTC / PAXG Velocity', value: '35.12 (+2.08σ)', tone: 'inflow' },
        { label: 'BTC Perp Funding', value: '+0.0142% / 8h', tone: 'inflow' },
        { label: '24h Spot CVD', value: '+$412.6M', tone: 'inflow' },
      ],
    },
  ],
  ratios: [
    {
      id: 'btc-paxg',
      tier: 'tier1',
      pair: 'BTC / PAXG',
      descriptor: 'Digital vs Hard Gold Velocity',
      valueDisplay: '35.12',
      rawValue: 35.12,
      valuePrefix: '',
      valueDecimals: 2,
      valueSuffix: '',
      zScore: 2.08,
      deltaDisplay: '+2.64%',
      linkedPillarId: 'crypto',
    },
    {
      id: 'eth-btc',
      tier: 'tier1',
      pair: 'ETH / BTC',
      descriptor: 'Altcoin Risk Curve Beta',
      valueDisplay: '0.0368',
      rawValue: 0.0368,
      valuePrefix: '',
      valueDecimals: 4,
      valueSuffix: '',
      zScore: -0.46,
      deltaDisplay: '-0.82%',
      linkedPillarId: 'crypto',
    },
    {
      id: 'btc-funding-cvd',
      tier: 'tier1',
      pair: 'BTC Perp Funding & CVD',
      descriptor: '8h Basis · +$412.6M Spot CVD',
      valueDisplay: '+0.0142%',
      rawValue: 0.0142,
      valuePrefix: '+',
      valueDecimals: 4,
      valueSuffix: '%',
      zScore: 1.64,
      deltaDisplay: '+4.2bps',
      linkedPillarId: 'crypto',
    },
    {
      id: 'spy-tlt',
      tier: 'tier2',
      pair: 'SPY / TLT',
      descriptor: 'Equity vs Long Duration Risk-On',
      valueDisplay: '6.356',
      rawValue: 6.356,
      valuePrefix: '',
      valueDecimals: 3,
      valueSuffix: '',
      zScore: 1.28,
      deltaDisplay: '+0.84%',
      linkedPillarId: 'equities',
    },
    {
      id: 'cper-gld',
      tier: 'tier2',
      pair: 'CPER / GLD',
      descriptor: 'Industrial Growth vs Safe Haven',
      valueDisplay: '0.1142',
      rawValue: 0.1142,
      valuePrefix: '',
      valueDecimals: 4,
      valueSuffix: '',
      zScore: 0.86,
      deltaDisplay: '+0.61%',
      linkedPillarId: 'ind-metals',
    },
    {
      id: 'hyg-lqd',
      tier: 'tier2',
      pair: 'HYG / LQD',
      descriptor: 'High-Yield Credit Appetite',
      valueDisplay: '0.7340',
      rawValue: 0.734,
      valuePrefix: '',
      valueDecimals: 4,
      valueSuffix: '',
      zScore: 0.74,
      deltaDisplay: '+0.38%',
      linkedPillarId: 'sovereign-bonds',
    },
  ],
};

interface TimeframeProfile {
  regimeLabel: string;
  zMultipliers: Record<string, number>;
  ratioZOffsets: Record<string, number>;
  priceOffsets: Record<string, number>;
}

const TIMEFRAME_PROFILES: Record<Timeframe, TimeframeProfile> = {
  '15M': {
    regimeLabel: 'Stage 2 · Intraday Bid Impulse',
    zMultipliers: {
      'usd-cash': 0.72,
      'sovereign-bonds': 0.55,
      'net-liquidity-core': 1.0,
      equities: 0.82,
      gold: 0.78,
      'ind-metals': 0.68,
      crypto: 1.12,
    },
    ratioZOffsets: {
      'btc-paxg': 0.24,
      'eth-btc': 0.18,
      'btc-funding-cvd': 0.31,
      'spy-tlt': -0.22,
      'cper-gld': -0.14,
      'hyg-lqd': -0.18,
    },
    priceOffsets: {
      'usd-cash': -0.06,
      'sovereign-bonds': 0.08,
      equities: 0.75,
      crypto: 310,
    },
  },
  '4H': {
    regimeLabel: 'Stage 2 · Session Rotation Active',
    zMultipliers: {
      'usd-cash': 0.9,
      'sovereign-bonds': 0.84,
      'net-liquidity-core': 1.0,
      equities: 0.94,
      gold: 0.92,
      'ind-metals': 0.88,
      crypto: 1.05,
    },
    ratioZOffsets: {
      'btc-paxg': 0.12,
      'eth-btc': 0.09,
      'btc-funding-cvd': 0.14,
      'spy-tlt': -0.08,
      'cper-gld': 0.06,
      'hyg-lqd': -0.05,
    },
    priceOffsets: {
      'usd-cash': -0.03,
      'sovereign-bonds': 0.04,
      equities: 0.35,
      crypto: 140,
    },
  },
  '1D': {
    regimeLabel: 'Stage 2 · Early Liquidity Expansion',
    zMultipliers: {
      'usd-cash': 1,
      'sovereign-bonds': 1,
      'net-liquidity-core': 1,
      equities: 1,
      gold: 1,
      'ind-metals': 1,
      crypto: 1,
    },
    ratioZOffsets: {},
    priceOffsets: {},
  },
  '1W': {
    regimeLabel: 'Stage 2 · Structural Liquidity Uptrend',
    zMultipliers: {
      'usd-cash': 1.24,
      'sovereign-bonds': 1.18,
      'net-liquidity-core': 1.15,
      equities: 1.16,
      gold: 1.18,
      'ind-metals': 1.22,
      crypto: 1.14,
    },
    ratioZOffsets: {
      'btc-paxg': 0.32,
      'eth-btc': -0.26,
      'btc-funding-cvd': 0.22,
      'spy-tlt': 0.38,
      'cper-gld': 0.29,
      'hyg-lqd': 0.34,
    },
    priceOffsets: {
      'usd-cash': -0.28,
      'sovereign-bonds': 0.42,
      equities: 2.1,
      crypto: 940,
    },
  },
};

export function getBaselineSnapshot(timeframe: Timeframe): DashboardSnapshot {
  if (timeframe === '1D') {
    return BASELINE_1D;
  }

  const profile = TIMEFRAME_PROFILES[timeframe];

  return {
    ...BASELINE_1D,
    timeframe,
    regimeLabel: profile.regimeLabel,
    pillars: BASELINE_1D.pillars.map((p) => {
      const zMult = profile.zMultipliers[p.id] ?? 1;
      const nextZ = Number(Math.max(-3.0, Math.min(3.0, p.zScore * zMult)).toFixed(2));
      const offset = profile.priceOffsets[p.id] ?? 0;
      const nextRaw = p.rawPrice > 0 ? p.rawPrice + offset : p.rawPrice;
      const nextDisplay =
        p.rawPrice > 0
          ? formatNumericValue(nextRaw, p.pricePrefix, p.priceDecimals, p.priceSuffix)
          : p.priceDisplay;

      return {
        ...p,
        zScore: nextZ,
        rawPrice: nextRaw,
        priceDisplay: nextDisplay,
      };
    }),
    ratios: BASELINE_1D.ratios.map((r) => {
      const zOffset = profile.ratioZOffsets[r.id] ?? 0;
      const nextZ = Number(Math.max(-3.0, Math.min(3.0, r.zScore + zOffset)).toFixed(2));
      const drift = 1 + zOffset * 0.008;
      const nextRaw = r.rawValue * drift;
      return {
        ...r,
        zScore: nextZ,
        rawValue: nextRaw,
        valueDisplay: formatNumericValue(nextRaw, r.valuePrefix, r.valueDecimals, r.valueSuffix),
      };
    }),
  };
}

/**
 * Applies a calm deterministic micro-tick to Tier 1 live instruments (BTC, BTC/PAXG, ETH/BTC)
 * so the mechanical OdometerNumber transitions breathe gently without jitter.
 */
export function applyMicroTick(snapshot: DashboardSnapshot, tickStep: number): DashboardSnapshot {
  if (tickStep === 0) return snapshot;

  const waveA = Math.sin(tickStep * 0.9);
  const waveB = Math.cos(tickStep * 0.65);

  return {
    ...snapshot,
    pillars: snapshot.pillars.map((p) => {
      if (p.id === 'crypto') {
        const nextRaw = Math.round(p.rawPrice + waveA * 38);
        const nextZ = Number((p.zScore + waveA * 0.03).toFixed(2));
        return {
          ...p,
          rawPrice: nextRaw,
          priceDisplay: formatNumericValue(nextRaw, p.pricePrefix, p.priceDecimals, p.priceSuffix),
          zScore: nextZ,
        };
      }
      if (p.id === 'equities') {
        const nextRaw = Number((p.rawPrice + waveB * 0.14).toFixed(2));
        return {
          ...p,
          rawPrice: nextRaw,
          priceDisplay: formatNumericValue(nextRaw, p.pricePrefix, p.priceDecimals, p.priceSuffix),
        };
      }
      if (p.id === 'usd-cash') {
        const nextRaw = Number((p.rawPrice - waveB * 0.02).toFixed(2));
        return {
          ...p,
          rawPrice: nextRaw,
          priceDisplay: formatNumericValue(nextRaw, p.pricePrefix, p.priceDecimals, p.priceSuffix),
        };
      }
      return p;
    }),
    ratios: snapshot.ratios.map((r) => {
      if (r.tier !== 'tier1') return r;
      if (r.id === 'btc-paxg') {
        const nextRaw = Number((r.rawValue + waveA * 0.04).toFixed(2));
        return {
          ...r,
          rawValue: nextRaw,
          valueDisplay: formatNumericValue(nextRaw, r.valuePrefix, r.valueDecimals, r.valueSuffix),
          zScore: Number((r.zScore + waveA * 0.02).toFixed(2)),
        };
      }
      if (r.id === 'eth-btc') {
        const nextRaw = Number((r.rawValue + waveB * 0.0001).toFixed(4));
        return {
          ...r,
          rawValue: nextRaw,
          valueDisplay: formatNumericValue(nextRaw, r.valuePrefix, r.valueDecimals, r.valueSuffix),
        };
      }
      return r;
    }),
  };
}
