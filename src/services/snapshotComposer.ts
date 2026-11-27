import type {
  DashboardSnapshot,
  MacroMetric,
  PillarData,
  PillarFlowMode,
  RatioRowData,
  Timeframe,
} from '../types/liquidity';
import type {
  OfficialMacroSnapshot,
  Tier1LiveSnapshot,
  Tier2MacroSnapshot,
} from '../types/market';
import type { FinnhubStatusSnapshot } from './finnhubStream';
import { formatUsdCompact } from './binanceStream';
import { clampZScore } from '../types/market';
import { formatNumericValue, formatZScore, getToneFromZScore } from '../utils/liquidityModel';

const TF_Z_SCALE: Record<Timeframe, { tier1: number; tier2: number; regime: string }> = {
  '15M': { tier1: 1.08, tier2: 0.78, regime: 'Stage 2 · Intraday Bid Impulse' },
  '4H': { tier1: 1.04, tier2: 0.92, regime: 'Stage 2 · Session Rotation Active' },
  '1D': { tier1: 1.0, tier2: 1.0, regime: 'Stage 2 · Early Liquidity Expansion' },
  '1W': { tier1: 1.12, tier2: 1.16, regime: 'Stage 2 · Structural Liquidity Uptrend' },
};

function formatSignedPct(val: number): string {
  const sign = val >= 0 ? '+' : '-';
  return `${sign}${Math.abs(val).toFixed(2)}%`;
}

function formatBillionDelta(deltaB: number, decimals: number = 0): string {
  const sign = deltaB >= 0 ? '+' : '-';
  return `${sign}$${Math.abs(deltaB).toFixed(decimals)}B`;
}

function resolveTradFiFlowMode(
  pillarId: 'usd-cash' | 'sovereign-bonds' | 'equities' | 'ind-metals',
  finnhubStatus?: FinnhubStatusSnapshot
): PillarFlowMode {
  if (!finnhubStatus || !finnhubStatus.configured || !finnhubStatus.connected) {
    return 'MACRO_AMBIENT';
  }
  const lastTradeAt = finnhubStatus.lastTradeAtByPillar[pillarId];
  const hasRecentTick = typeof lastTradeAt === 'number' && Date.now() - lastTradeAt < 60_000;
  if (finnhubStatus.usMarketOpen || hasRecentTick) {
    return 'FINNHUB_LIVE';
  }
  return 'MACRO_AMBIENT';
}

/**
 * Composes strictly clock-isolated Tier-1 (Binance 1s), Tier-2 (Eulerpool 15m/Baseline),
 * optional Finnhub live ETF status, and Official Macro feeds into the UI DashboardSnapshot.
 */
export function composeDashboardSnapshot(params: {
  timeframe: Timeframe;
  tier1: Tier1LiveSnapshot;
  tier2: Tier2MacroSnapshot;
  macro: OfficialMacroSnapshot;
  finnhubStatus?: FinnhubStatusSnapshot;
}): DashboardSnapshot {
  const { timeframe, tier1, tier2, macro, finnhubStatus } = params;
  const tf = TF_Z_SCALE[timeframe];

  const t1FeedLabel =
    tier1.freshness === 'LIVE_TICK'
      ? 'Binance 1s · LIVE'
      : tier1.freshness === 'DEGRADED'
        ? 'Binance 1s · DEGRADED'
        : 'Binance 1s · BASELINE';

  const t2FeedLabel =
    tier2.freshness === 'DELAYED_15M'
      ? 'Eulerpool 15m'
      : tier2.freshness === 'DEGRADED'
        ? 'Eulerpool 15m · DEGRADED'
        : 'Eulerpool 15m · BASELINE';

  const usdFlowMode = resolveTradFiFlowMode('usd-cash', finnhubStatus);
  const bondsFlowMode = resolveTradFiFlowMode('sovereign-bonds', finnhubStatus);
  const equitiesFlowMode = resolveTradFiFlowMode('equities', finnhubStatus);
  const indMetalsFlowMode = resolveTradFiFlowMode('ind-metals', finnhubStatus);

  // Official macro strip
  const tgaDeltaTone = macro.tga.deltaBillions <= 0 ? 'inflow' : 'outflow';
  const stableDeltaTone = macro.stablecoins.deltaBillions >= 0 ? 'inflow' : 'outflow';
  const spread10y2y = tier2.quotes.US10Y_2Y.price;
  const spreadDisplay = `${spread10y2y >= 0 ? '+' : '-'}${Math.abs(spread10y2y).toFixed(2)}%`;

  const coreLiqDisplay = `$${macro.fedNetLiqTrillions.toFixed(2)}T`;

  const macroStrip: MacroMetric[] = [
    {
      id: 'fed-liq',
      label: 'Fed Net Liq',
      value: coreLiqDisplay,
      delta: `${macro.fedNetLiqDeltaPct >= 0 ? '+' : ''}${macro.fedNetLiqDeltaPct.toFixed(1)}%`,
      tone: macro.fedNetLiqDeltaPct >= 0 ? 'inflow' : 'outflow',
    },
    {
      id: 'tga',
      label: 'Treasury TGA',
      value: `$${Math.round(macro.tga.valueBillions)}B`,
      delta: formatBillionDelta(macro.tga.deltaBillions, 0),
      tone: tgaDeltaTone,
    },
    {
      id: 'curve-10y2y',
      label: '10Y-2Y',
      value: spreadDisplay,
      delta: `${tier2.quotes.US10Y_2Y.changePct >= 0 ? '+' : ''}${Math.round(tier2.quotes.US10Y_2Y.changePct * 100)}bps`,
      tone: 'neutral',
    },
    {
      id: 'stablecoins',
      label: 'Stablecoins',
      value: `$${macro.stablecoins.valueBillions.toFixed(1)}B`,
      delta: formatBillionDelta(macro.stablecoins.deltaBillions, 1),
      tone: stableDeltaTone,
    },
  ];

  // Clock-isolated Z-scores (Tier-2 from Eulerpool clock; Tier-1 Crypto & Gold 24/7 from Binance clock)
  const usdZ = clampZScore(tier2.pillarZScores['usd-cash'] * tf.tier2);
  const bondsZ = clampZScore(tier2.pillarZScores['sovereign-bonds'] * tf.tier2);
  const equitiesZ = clampZScore(tier2.pillarZScores.equities * tf.tier2);
  const goldZ = clampZScore(tier1.paxgPriceZScore * tf.tier1);
  const indMetalsZ = clampZScore(tier2.pillarZScores['ind-metals'] * tf.tier2);
  const cryptoZ = clampZScore(tier1.btcPriceZScore * tf.tier1);

  const flowWeightSum =
    Math.abs(usdZ) +
      Math.abs(bondsZ) +
      Math.abs(equitiesZ) +
      Math.abs(goldZ) +
      Math.abs(indMetalsZ) +
      Math.abs(cryptoZ) || 1;
  const shareOf = (z: number) => Number(((Math.abs(z) / flowWeightSum) * 100).toFixed(1));

  const btcCvdCompact = formatUsdCompact(tier1.btcCvdSessionUsd);
  const paxgCvdCompact = formatUsdCompact(tier1.paxgCvdSessionUsd);
  const fundingDisplay = `${tier1.ratios.btcFundingCvd.valuePct >= 0 ? '+' : ''}${tier1.ratios.btcFundingCvd.valuePct.toFixed(4)}%`;

  const pillars: PillarData[] = [
    {
      id: 'usd-cash',
      side: 'left',
      name: 'USD / CASH',
      instrumentLabel: 'DXY · UUP',
      priceDisplay: formatNumericValue(tier2.quotes.DXY.price, '', 2, ''),
      rawPrice: tier2.quotes.DXY.price,
      pricePrefix: '',
      priceDecimals: 2,
      priceSuffix: '',
      zScore: usdZ,
      changePct: formatSignedPct(tier2.quotes.DXY.changePct),
      flowSharePct: shareOf(usdZ),
      feedSource: usdFlowMode === 'FINNHUB_LIVE' ? 'Finnhub WS · LIVE' : t2FeedLabel,
      flowMode: usdFlowMode,
      summary:
        'Dollar funding index tracked on the 15m TradFi clock alongside Treasury General Account cash releases and optional live UUP prints.',
      drivers: [
        {
          label: 'DXY / UUP Proxy',
          value: `${tier2.quotes.DXY.price.toFixed(2)} (UUP $${tier2.quotes.UUP.price.toFixed(2)})`,
          tone: getToneFromZScore(usdZ),
        },
        {
          label: `Treasury TGA (${macro.tga.freshness === 'DAILY_OFFICIAL' ? macro.tga.recordDate : 'Baseline'})`,
          value: `$${Math.round(macro.tga.valueBillions)}B (${formatBillionDelta(macro.tga.deltaBillions, 0)})`,
          tone: tgaDeltaTone,
        },
        { label: '10Y-2Y Curve', value: spreadDisplay, tone: 'neutral' },
      ],
    },
    {
      id: 'sovereign-bonds',
      side: 'left',
      name: 'SOVEREIGN BONDS',
      instrumentLabel: 'TLT',
      priceDisplay: formatNumericValue(tier2.quotes.TLT.price, '$', 2, ''),
      rawPrice: tier2.quotes.TLT.price,
      pricePrefix: '$',
      priceDecimals: 2,
      priceSuffix: '',
      zScore: bondsZ,
      changePct: formatSignedPct(tier2.quotes.TLT.changePct),
      flowSharePct: shareOf(bondsZ),
      feedSource: bondsFlowMode === 'FINNHUB_LIVE' ? 'Finnhub WS · LIVE' : t2FeedLabel,
      flowMode: bondsFlowMode,
      summary:
        'Long-duration sovereign collateral channel tracked on the 15m macro proxy clock and live Finnhub TLT prints during US cash hours.',
      drivers: [
        {
          label: 'TLT 20Y+ Treasury',
          value: `$${tier2.quotes.TLT.price.toFixed(2)}`,
          tone: getToneFromZScore(bondsZ),
        },
        {
          label: 'HYG / LQD Credit',
          value: `${tier2.ratios.hygLqd.value.toFixed(4)} (${formatZScore(tier2.ratios.hygLqd.zScore)})`,
          tone: getToneFromZScore(tier2.ratios.hygLqd.zScore),
        },
        { label: '10Y-2Y Steepener', value: spreadDisplay, tone: 'neutral' },
      ],
    },
    {
      id: 'net-liquidity-core',
      side: 'core',
      name: 'NET LIQUIDITY CORE',
      instrumentLabel: 'FED - TGA - RRP',
      priceDisplay: coreLiqDisplay,
      rawPrice: macro.fedNetLiqTrillions,
      pricePrefix: '$',
      priceDecimals: 2,
      priceSuffix: 'T',
      zScore: 1.18,
      changePct: `+${macro.fedNetLiqDeltaPct.toFixed(2)}%`,
      flowSharePct: 100.0,
      feedSource:
        macro.tga.freshness === 'DAILY_OFFICIAL'
          ? `Treasury DTS · ${macro.tga.recordDate}`
          : 'Federal Reserve H.4.1 · Baseline',
      summary:
        'Global dollar liquidity hub synthesizing daily Treasury TGA cash balances and DefiLlama stablecoin net issuance.',
      drivers: [
        { label: 'Fed Balance Sheet', value: '$7.07T', tone: 'neutral' },
        {
          label: 'Treasury TGA Delta',
          value: `${formatBillionDelta(macro.tga.deltaBillions, 0)} (24h)`,
          tone: tgaDeltaTone,
        },
        {
          label: 'Stablecoin 7D Supply',
          value: `${formatBillionDelta(macro.stablecoins.deltaBillions, 1)} (7D)`,
          tone: stableDeltaTone,
        },
      ],
    },
    {
      id: 'equities',
      side: 'right',
      name: 'EQUITIES',
      instrumentLabel: 'SPY · QQQ',
      priceDisplay: formatNumericValue(tier2.quotes.SPY.price, '$', 2, ''),
      rawPrice: tier2.quotes.SPY.price,
      pricePrefix: '$',
      priceDecimals: 2,
      priceSuffix: '',
      zScore: equitiesZ,
      changePct: formatSignedPct(tier2.quotes.SPY.changePct),
      flowSharePct: shareOf(equitiesZ),
      feedSource: equitiesFlowMode === 'FINNHUB_LIVE' ? 'Finnhub WS · LIVE' : t2FeedLabel,
      flowMode: equitiesFlowMode,
      summary:
        'Broad US equity risk absorption measured via clock-matched SPY/TLT and HYG/LQD proxies, upgrading to real SPY & QQQ prints with Finnhub.',
      drivers: [
        {
          label: 'SPY / QQQ Spot (15m)',
          value: `$${tier2.quotes.SPY.price.toFixed(2)} / $${tier2.quotes.QQQ.price.toFixed(2)}`,
          tone: tier2.quotes.SPY.changePct >= 0 ? 'inflow' : 'outflow',
        },
        {
          label: 'SPY / TLT Ratio',
          value: `${tier2.ratios.spyTlt.value.toFixed(3)} (${formatZScore(tier2.ratios.spyTlt.zScore)})`,
          tone: getToneFromZScore(tier2.ratios.spyTlt.zScore),
        },
        {
          label: 'HYG / LQD Credit',
          value: `${tier2.ratios.hygLqd.value.toFixed(4)} (${formatZScore(tier2.ratios.hygLqd.zScore)})`,
          tone: getToneFromZScore(tier2.ratios.hygLqd.zScore),
        },
      ],
    },
    {
      id: 'gold',
      side: 'right',
      name: 'GOLD 24/7',
      instrumentLabel: 'PAXG · GLD',
      priceDisplay: formatNumericValue(tier1.paxg.price, '$', 2, ''),
      rawPrice: tier1.paxg.price,
      pricePrefix: '$',
      priceDecimals: 2,
      priceSuffix: '',
      zScore: goldZ,
      changePct: formatSignedPct(tier1.paxg.changePct),
      flowSharePct: shareOf(goldZ),
      feedSource: t1FeedLabel,
      flowMode: 'LIVE_24_7',
      summary:
        '24/7 hard monetary bullion conduit driven continuously by live Binance PAXGUSDT aggTrade prints, plus GLD session context.',
      drivers: [
        {
          label: 'PAXG Live Spot (1s)',
          value: `$${tier1.paxg.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
          tone: tier1.paxg.changePct >= 0 ? 'inflow' : 'outflow',
        },
        {
          label: 'PAXG Session CVD',
          value: paxgCvdCompact,
          tone: tier1.paxgCvdSessionUsd >= 0 ? 'inflow' : 'outflow',
        },
        {
          label: 'GLD ETF Proxy (15m)',
          value: `$${tier2.quotes.GLD.price.toFixed(2)} (${formatSignedPct(tier2.quotes.GLD.changePct)})`,
          tone: tier2.quotes.GLD.changePct >= 0 ? 'inflow' : 'outflow',
        },
      ],
    },
    {
      id: 'ind-metals',
      side: 'right',
      name: 'IND. METALS',
      instrumentLabel: 'CPER · SLV',
      priceDisplay: formatNumericValue(tier2.quotes.CPER.price, '$', 2, ''),
      rawPrice: tier2.quotes.CPER.price,
      pricePrefix: '$',
      priceDecimals: 2,
      priceSuffix: '',
      zScore: indMetalsZ,
      changePct: formatSignedPct((tier2.quotes.CPER.changePct + tier2.quotes.SLV.changePct) / 2),
      flowSharePct: shareOf(indMetalsZ),
      feedSource: indMetalsFlowMode === 'FINNHUB_LIVE' ? 'Finnhub WS · LIVE' : t2FeedLabel,
      flowMode: indMetalsFlowMode,
      summary:
        'Copper & Silver global growth/reflation pillar measuring cyclical demand against monetary bullion via CPER/GLD.',
      drivers: [
        {
          label: 'CPER / SLV Proxy (15m)',
          value: `$${tier2.quotes.CPER.price.toFixed(2)} / $${tier2.quotes.SLV.price.toFixed(2)}`,
          tone: tier2.quotes.CPER.changePct >= 0 ? 'inflow' : 'outflow',
        },
        {
          label: 'CPER / GLD Ratio',
          value: `${tier2.ratios.cperGld.value.toFixed(4)} (${formatZScore(tier2.ratios.cperGld.zScore)})`,
          tone: getToneFromZScore(tier2.ratios.cperGld.zScore),
        },
        {
          label: 'SLV Session Delta',
          value: formatSignedPct(tier2.quotes.SLV.changePct),
          tone: tier2.quotes.SLV.changePct >= 0 ? 'inflow' : 'outflow',
        },
      ],
    },
    {
      id: 'crypto',
      side: 'right',
      name: 'CRYPTO 24/7',
      instrumentLabel: 'BTC · ETH',
      priceDisplay: formatNumericValue(Math.round(tier1.btc.price), '$', 0, ''),
      rawPrice: tier1.btc.price,
      pricePrefix: '$',
      priceDecimals: 0,
      priceSuffix: '',
      zScore: cryptoZ,
      changePct: formatSignedPct(tier1.btc.changePct),
      flowSharePct: shareOf(cryptoZ),
      feedSource: t1FeedLabel,
      flowMode: 'LIVE_24_7',
      summary:
        '24/7 live liquidity sponge aggregated via Binance BTCUSDT & ETHUSDT aggTrade prints and perpetual markPrice funding.',
      drivers: [
        {
          label: 'BTC / PAXG (Live 1s)',
          value: `${tier1.ratios.btcPaxg.value.toFixed(2)} (${formatZScore(tier1.ratios.btcPaxg.zScore)})`,
          tone: getToneFromZScore(tier1.ratios.btcPaxg.zScore),
        },
        {
          label: 'ETH Live Spot (1s)',
          value: `$${tier1.eth.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
          tone: tier1.eth.changePct >= 0 ? 'inflow' : 'outflow',
        },
        {
          label: 'BTC Perp Funding · CVD',
          value: `${fundingDisplay} · ${btcCvdCompact}`,
          tone: tier1.btcCvdSessionUsd >= 0 ? 'inflow' : 'outflow',
        },
      ],
    },
  ];

  // Strictly clock-isolated Ratio Matrix:
  // Tier 1 ONLY from Binance LIVE_TICK stream; Tier 2 ONLY from Eulerpool 15m/Baseline stream
  const ratios: RatioRowData[] = [
    {
      id: 'btc-paxg',
      tier: 'tier1',
      pair: 'BTC / PAXG',
      descriptor: 'Digital vs Hard Gold Velocity',
      valueDisplay: tier1.ratios.btcPaxg.value.toFixed(2),
      rawValue: tier1.ratios.btcPaxg.value,
      valuePrefix: '',
      valueDecimals: 2,
      valueSuffix: '',
      zScore: clampZScore(tier1.ratios.btcPaxg.zScore * tf.tier1),
      deltaDisplay: formatSignedPct(tier1.ratios.btcPaxg.deltaPct),
      linkedPillarId: 'crypto',
    },
    {
      id: 'eth-btc',
      tier: 'tier1',
      pair: 'ETH / BTC',
      descriptor: 'Altcoin Risk Curve Beta',
      valueDisplay: tier1.ratios.ethBtc.value.toFixed(4),
      rawValue: tier1.ratios.ethBtc.value,
      valuePrefix: '',
      valueDecimals: 4,
      valueSuffix: '',
      zScore: clampZScore(tier1.ratios.ethBtc.zScore * tf.tier1),
      deltaDisplay: formatSignedPct(tier1.ratios.ethBtc.deltaPct),
      linkedPillarId: 'crypto',
    },
    {
      id: 'btc-funding-cvd',
      tier: 'tier1',
      pair: 'BTC Perp Funding & CVD',
      descriptor: `8h Basis · ${tier1.ratios.btcFundingCvd.cvdDisplay} Spot CVD`,
      valueDisplay: fundingDisplay,
      rawValue: tier1.ratios.btcFundingCvd.valuePct,
      valuePrefix: tier1.ratios.btcFundingCvd.valuePct >= 0 ? '+' : '',
      valueDecimals: 4,
      valueSuffix: '%',
      zScore: clampZScore(tier1.ratios.btcFundingCvd.zScore * tf.tier1),
      deltaDisplay: tier1.ratios.btcFundingCvd.cvdDisplay,
      linkedPillarId: 'crypto',
    },
    {
      id: 'spy-tlt',
      tier: 'tier2',
      pair: 'SPY / TLT',
      descriptor: 'Equity vs Long Duration Risk-On',
      valueDisplay: tier2.ratios.spyTlt.value.toFixed(3),
      rawValue: tier2.ratios.spyTlt.value,
      valuePrefix: '',
      valueDecimals: 3,
      valueSuffix: '',
      zScore: clampZScore(tier2.ratios.spyTlt.zScore * tf.tier2),
      deltaDisplay: formatSignedPct(tier2.ratios.spyTlt.deltaPct),
      linkedPillarId: 'equities',
    },
    {
      id: 'cper-gld',
      tier: 'tier2',
      pair: 'CPER / GLD',
      descriptor: 'Industrial Growth vs Safe Haven',
      valueDisplay: tier2.ratios.cperGld.value.toFixed(4),
      rawValue: tier2.ratios.cperGld.value,
      valuePrefix: '',
      valueDecimals: 4,
      valueSuffix: '',
      zScore: clampZScore(tier2.ratios.cperGld.zScore * tf.tier2),
      deltaDisplay: formatSignedPct(tier2.ratios.cperGld.deltaPct),
      linkedPillarId: 'ind-metals',
    },
    {
      id: 'hyg-lqd',
      tier: 'tier2',
      pair: 'HYG / LQD',
      descriptor: 'High-Yield Credit Appetite',
      valueDisplay: tier2.ratios.hygLqd.value.toFixed(4),
      rawValue: tier2.ratios.hygLqd.value,
      valuePrefix: '',
      valueDecimals: 4,
      valueSuffix: '',
      zScore: clampZScore(tier2.ratios.hygLqd.zScore * tf.tier2),
      deltaDisplay: formatSignedPct(tier2.ratios.hygLqd.deltaPct),
      linkedPillarId: 'sovereign-bonds',
    },
  ];

  return {
    timeframe,
    regimeLabel: tf.regime,
    coreLiquidityDisplay: coreLiqDisplay,
    coreLiquidityRaw: macro.fedNetLiqTrillions,
    macroStrip,
    pillars,
    ratios,
  };
}
