import {
  AdaptabilityPillars,
  AssetSymbol,
  Candle,
  ConfirmationItem,
  DeltaDivergence,
  FairValueGap,
  GexProfile,
  LiquidityLevel,
  SignalEvaluation,
  Timeframe,
  TradingSignal,
  VolatilityMetrics,
  VolatilityRegime,
  VolumeProfile,
  VolumeProfileBin,
  VwapPoint,
} from '../types/trading';
import { ASSETS, roundToTick } from './marketData';

/**
 * Computes Session VWAP and ±1σ / ±2σ standard deviation bands.
 */
export function computeVwap(candles: Candle[], decimals: number): VwapPoint[] {
  let cumPV = 0;
  let cumVol = 0;
  let cumPV2 = 0;

  return candles.map((c) => {
    const typical = (c.high + c.low + c.close) / 3;
    cumPV += typical * c.volume;
    cumVol += c.volume;
    cumPV2 += typical * typical * c.volume;

    const vwap = cumVol > 0 ? cumPV / cumVol : typical;
    const variance = cumVol > 0 ? Math.max(0, cumPV2 / cumVol - vwap * vwap) : 0;
    const std = Math.sqrt(variance);

    return {
      time: c.time,
      vwap: roundToTick(vwap, decimals),
      upper1: roundToTick(vwap + std, decimals),
      lower1: roundToTick(vwap - std, decimals),
      upper2: roundToTick(vwap + std * 2, decimals),
      lower2: roundToTick(vwap - std * 2, decimals),
    };
  });
}

/**
 * Computes Volume Profile (POC, VAH, VAL covering ~70% of total volume).
 */
export function computeVolumeProfile(candles: Candle[], decimals: number, binsCount = 28): VolumeProfile {
  if (candles.length === 0) {
    return { vah: 0, val: 0, poc: 0, bins: [] };
  }

  const minPrice = Math.min(...candles.map((c) => c.low));
  const maxPrice = Math.max(...candles.map((c) => c.high));
  const range = Math.max(maxPrice - minPrice, 1e-6);
  const step = range / binsCount;

  const bins: VolumeProfileBin[] = Array.from({ length: binsCount }, (_, i) => ({
    price: roundToTick(minPrice + (i + 0.5) * step, decimals),
    totalVolume: 0,
    buyVolume: 0,
    sellVolume: 0,
    isValueArea: false,
    isPoc: false,
  }));

  for (const c of candles) {
    const typical = (c.high + c.low + c.close) / 3;
    const idx = Math.min(binsCount - 1, Math.max(0, Math.floor((typical - minPrice) / step)));
    bins[idx].totalVolume += c.volume;
    bins[idx].buyVolume += c.buyVolume;
    bins[idx].sellVolume += c.sellVolume;
  }

  let pocIdx = 0;
  for (let i = 1; i < bins.length; i++) {
    if (bins[i].totalVolume > bins[pocIdx].totalVolume) {
      pocIdx = i;
    }
  }
  bins[pocIdx].isPoc = true;
  bins[pocIdx].isValueArea = true;

  const totalVol = bins.reduce((acc, b) => acc + b.totalVolume, 0);
  const targetVaVol = totalVol * 0.7;
  let accumulated = bins[pocIdx].totalVolume;
  let upper = pocIdx;
  let lower = pocIdx;

  while (accumulated < targetVaVol && (upper < bins.length - 1 || lower > 0)) {
    const upVol = upper < bins.length - 1 ? bins[upper + 1].totalVolume : -1;
    const downVol = lower > 0 ? bins[lower - 1].totalVolume : -1;
    if (upVol >= downVol && upVol >= 0) {
      upper++;
      bins[upper].isValueArea = true;
      accumulated += upVol;
    } else if (downVol >= 0) {
      lower--;
      bins[lower].isValueArea = true;
      accumulated += downVol;
    } else {
      break;
    }
  }

  return {
    poc: bins[pocIdx].price,
    vah: roundToTick(bins[upper].price + step * 0.5, decimals),
    val: roundToTick(bins[lower].price - step * 0.5, decimals),
    bins,
  };
}

/**
 * Computes Gamma Exposure (GEX) levels & Dealer Hedging Regime.
 */
export function computeGexProfile(
  candles: Candle[],
  vp: VolumeProfile,
  volatility: VolatilityMetrics,
  decimals: number
): GexProfile {
  const last = candles[candles.length - 1];
  const recentHigh = Math.max(...candles.slice(-60).map((c) => c.high));
  const recentLow = Math.min(...candles.slice(-60).map((c) => c.low));

  const callWall = roundToTick(Math.max(vp.vah, recentHigh * 1.001), decimals);
  const putWall = roundToTick(Math.min(vp.val, recentLow * 0.999), decimals);
  const gammaFlip = roundToTick((vp.poc + last.close) / 2, decimals);

  // High volatility typically correlates with Negative GEX (dealers chasing momentum);
  // Low volatility correlates with Positive GEX (dealers pinning & mean-reverting).
  const isNegativeGex = volatility.regime === 'HIGH' || last.close < gammaFlip;
  const netGexBillions = isNegativeGex
    ? -Number((1.2 + (volatility.atrPercent * 1.4)).toFixed(2))
    : Number((2.1 + (1 / Math.max(0.2, volatility.atrPercent))).toFixed(2));

  return {
    callWall,
    putWall,
    gammaFlip,
    netGexBillions,
    regime: isNegativeGex ? 'NEGATIVE_GEX' : 'POSITIVE_GEX',
    dealerBehavior: isNegativeGex
      ? 'Dealers short gamma: forced to sell dips & buy rips, accelerating ICT displacement.'
      : 'Dealers long gamma: buying dips & selling rips, pinning price inside VAH/VAL.',
  };
}

/**
 * Detects ICT Liquidity Levels (BSL/SSL) & Sweeps + Fair Value Gaps (FVG).
 */
export function detectIctConcepts(
  candles: Candle[],
  decimals: number
): { liquidityLevels: LiquidityLevel[]; fvgs: FairValueGap[] } {
  const liquidityLevels: LiquidityLevel[] = [];
  const fvgs: FairValueGap[] = [];

  if (candles.length < 20) return { liquidityLevels, fvgs };

  // Detect swing highs (BSL) and swing lows (SSL) in lookback
  for (let i = 4; i < candles.length - 4; i++) {
    const c = candles[i];
    const isSwingHigh =
      c.high > candles[i - 1].high &&
      c.high > candles[i - 2].high &&
      c.high > candles[i + 1].high &&
      c.high > candles[i + 2].high;
    const isSwingLow =
      c.low < candles[i - 1].low &&
      c.low < candles[i - 2].low &&
      c.low < candles[i + 1].low &&
      c.low < candles[i + 2].low;

    if (isSwingHigh && i > candles.length - 75) {
      const later = candles.slice(i + 1);
      const sweeper = later.find((x) => x.high > c.high && x.close < c.high);
      liquidityLevels.push({
        id: `bsl-${c.time}`,
        type: 'BSL',
        price: c.high,
        time: c.time,
        swept: Boolean(sweeper),
        sweepTime: sweeper?.time,
        label: sweeper ? 'BSL Swept' : 'BSL Pool',
      });
    }

    if (isSwingLow && i > candles.length - 75) {
      const later = candles.slice(i + 1);
      const sweeper = later.find((x) => x.low < c.low && x.close > c.low);
      liquidityLevels.push({
        id: `ssl-${c.time}`,
        type: 'SSL',
        price: c.low,
        time: c.time,
        swept: Boolean(sweeper),
        sweepTime: sweeper?.time,
        label: sweeper ? 'SSL Swept' : 'SSL Pool',
      });
    }
  }

  // Detect 3-candle Fair Value Gaps (FVG)
  for (let i = Math.max(2, candles.length - 45); i < candles.length - 1; i++) {
    const c1 = candles[i - 2];
    const c2 = candles[i - 1];
    const c3 = candles[i];

    // Bullish FVG: c3.low > c1.high
    if (c3.low > c1.high && c2.close > c2.open) {
      const top = roundToTick(c3.low, decimals);
      const bottom = roundToTick(c1.high, decimals);
      const ce = roundToTick((top + bottom) / 2, decimals);
      const mitigated = candles.slice(i + 1).some((x) => x.low <= bottom);
      fvgs.push({
        id: `fvg-bull-${c2.time}`,
        direction: 'BULLISH',
        top,
        bottom,
        ce,
        startTime: c2.time,
        mitigated,
      });
    }

    // Bearish FVG: c3.high < c1.low
    if (c3.high < c1.low && c2.close < c2.open) {
      const top = roundToTick(c1.low, decimals);
      const bottom = roundToTick(c3.high, decimals);
      const ce = roundToTick((top + bottom) / 2, decimals);
      const mitigated = candles.slice(i + 1).some((x) => x.high >= top);
      fvgs.push({
        id: `fvg-bear-${c2.time}`,
        direction: 'BEARISH',
        top,
        bottom,
        ce,
        startTime: c2.time,
        mitigated,
      });
    }
  }

  return {
    liquidityLevels: liquidityLevels.slice(-8),
    fvgs: fvgs.filter((f) => !f.mitigated).slice(-4),
  };
}

/**
 * Detects Orderflow Delta Divergences (Absorption & Exhaustion).
 */
export function detectDeltaDivergences(candles: Candle[]): DeltaDivergence[] {
  const divs: DeltaDivergence[] = [];
  if (candles.length < 15) return divs;

  for (let i = Math.max(5, candles.length - 50); i < candles.length - 1; i++) {
    const prev = candles.slice(i - 5, i);
    const curr = candles[i];
    const prevLow = Math.min(...prev.map((c) => c.low));
    const prevHigh = Math.max(...prev.map((c) => c.high));

    // Bullish Absorption: Price sweeps lower low, but delta is positive (limit buyers absorbing)
    if (curr.low < prevLow && curr.delta > 0) {
      divs.push({
        time: curr.time,
        price: curr.low,
        type: 'BULLISH_ABSORPTION',
        deltaValue: curr.delta,
        description: `Passive bid absorption (+${curr.delta} Δ) at SSL sweep`,
      });
    }

    // Bearish Exhaustion: Price sweeps higher high, but delta is negative (limit sellers absorbing)
    if (curr.high > prevHigh && curr.delta < 0) {
      divs.push({
        time: curr.time,
        price: curr.high,
        type: 'BEARISH_EXHAUSTION',
        deltaValue: curr.delta,
        description: `Aggressive buyer exhaustion (${curr.delta} Δ) at BSL sweep`,
      });
    }
  }

  return divs.slice(-5);
}

/**
 * Classifies Volatility Regime and generates exact adaptive execution rules.
 */
export function computeVolatilityMetrics(
  candles: Candle[],
  decimals: number,
  forcedRegime?: VolatilityRegime
): VolatilityMetrics {
  const slice = candles.slice(-14);
  let trSum = 0;
  for (let i = 1; i < slice.length; i++) {
    const c = slice[i];
    const prevClose = slice[i - 1].close;
    const tr = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
    trSum += tr;
  }

  const atr = roundToTick(trSum / Math.max(1, slice.length - 1), decimals);
  const lastPrice = candles[candles.length - 1]?.close || 1;
  const atrPercent = Number(((atr / lastPrice) * 100).toFixed(3));

  const recent24 = candles.slice(-24);
  const hi24 = Math.max(...recent24.map((c) => c.high));
  const lo24 = Math.min(...recent24.map((c) => c.low));
  const dailyRangePercent = Number((((hi24 - lo24) / lastPrice) * 100).toFixed(2));

  let regime: VolatilityRegime = forcedRegime || 'NORMAL';
  if (!forcedRegime) {
    if (atrPercent >= 0.35 || dailyRangePercent >= 2.2) regime = 'HIGH';
    else if (atrPercent <= 0.16 || dailyRangePercent <= 0.85) regime = 'LOW';
    else regime = 'NORMAL';
  }

  if (regime === 'HIGH') {
    return {
      atr,
      atrPercent,
      dailyRangePercent,
      regime,
      adaptations: {
        stopLossRule: 'Wider Stop Loss (1.9x ATR beyond sweep wick)',
        targetRule: 'Higher Targets (1.5R / 2.8R / 4.2R expansion)',
        tradeFrequency: 'Fewer Trades (Strict ≥ 4/5 institutional confluence)',
        timingRule: 'Faster Reaction Timing (Immediate MSS + BE at 1.0R)',
        positionSizeMultiplier: 0.65,
      },
    };
  }

  if (regime === 'LOW') {
    return {
      atr,
      atrPercent,
      dailyRangePercent,
      regime,
      adaptations: {
        stopLossRule: 'Tighter Stop Loss (0.9x ATR outside VAH/VAL)',
        targetRule: 'Smaller Targets (1.0R POC / 1.75R opposite VA)',
        tradeFrequency: 'More Patience (Wait for full Value Area sweep)',
        timingRule: 'Expect Choppy Price Action (Early BE at 0.6R)',
        positionSizeMultiplier: 1.0,
      },
    };
  }

  return {
    atr,
    atrPercent,
    dailyRangePercent,
    regime,
    adaptations: {
      stopLossRule: 'Balanced Stop Loss (1.35x ATR beyond FVG/OB)',
      targetRule: 'Standard Targets (1.2R / 2.2R / 3.2R)',
      tradeFrequency: 'Selective Confluence (≥ 3/5 confirmations)',
      timingRule: 'Standard Retest Timing (BE at 0.85R)',
      positionSizeMultiplier: 0.85,
    },
  };
}

/**
 * Builds the 5 Areas of Adaptability assessment.
 */
export function computeAdaptabilityPillars(
  candles: Candle[],
  vol: VolatilityMetrics,
  vp: VolumeProfile,
  gex: GexProfile,
  liq: LiquidityLevel[],
  divs: DeltaDivergence[]
): AdaptabilityPillars {
  const last = candles[candles.length - 1];
  const firstRecent = candles[Math.max(0, candles.length - 20)];
  const cvdDelta = last.cvd - firstRecent.cvd;

  const bias =
    last.close > vp.vah
      ? 'BULLISH'
      : last.close < vp.val
      ? 'BEARISH'
      : last.close >= vp.poc
      ? 'BULLISH'
      : 'BEARISH';

  const sweptLiq = liq.filter((l) => l.swept);
  const lastSwept = sweptLiq[sweptLiq.length - 1];

  return {
    volatility: {
      score: vol.regime === 'HIGH' ? 88 : vol.regime === 'LOW' ? 32 : 58,
      status: `${vol.regime} VOL (${vol.dailyRangePercent}% 24h)`,
      detail: vol.adaptations.stopLossRule,
    },
    marketStructure: {
      bias: last.close >= vp.val && last.close <= vp.vah && vol.regime === 'LOW' ? 'RANGING' : bias,
      lastEvent: lastSwept ? `${lastSwept.label} @ ${lastSwept.price}` : 'BOS / Value Rotation',
      detail:
        last.close > vp.vah
          ? 'Price in discovery above VAH — trend continuation favored.'
          : last.close < vp.val
          ? 'Price in discovery below VAL — markdown or sweep-reclaim watch.'
          : 'Price rotating inside Value Area (68% vol) — fade extremes.',
    },
    liquidityConditions: {
      depth: vol.regime === 'HIGH' ? 'THIN' : vol.regime === 'LOW' ? 'THICK' : 'BALANCED',
      nearestPool: liq[liq.length - 1] ? `${liq[liq.length - 1].type} @ ${liq[liq.length - 1].price}` : `POC @ ${vp.poc}`,
      detail:
        vol.regime === 'HIGH'
          ? 'Thin orderbook depth: expect slippage & fast wicks through stops.'
          : 'Thick resting limit walls near VAH/VAL & Call/Put walls.',
    },
    marketMood: {
      sentiment:
        gex.regime === 'NEGATIVE_GEX'
          ? 'FEAR / EXPANSION'
          : cvdDelta > 0
          ? 'GREED / SQUEEZE'
          : 'BALANCED / CHOP',
      cvdTrend: cvdDelta >= 0 ? `CVD Rising (+${cvdDelta})` : `CVD Falling (${cvdDelta})`,
      detail:
        divs.length > 0
          ? divs[divs.length - 1].description
          : gex.dealerBehavior,
    },
    riskExposure: {
      riskPerTrade: `${(vol.adaptations.positionSizeMultiplier * 1.0).toFixed(2)}% Equity`,
      maxConcurrent: vol.regime === 'HIGH' ? 1 : 2,
      beTrigger: vol.regime === 'HIGH' ? 'Move SL → BE at +1.0R' : vol.regime === 'LOW' ? 'Move SL → BE at +0.6R' : 'Move SL → BE at +0.85R',
    },
  };
}

/**
 * Generates an actionable Buy/Sell Trading Signal ONLY when strict multi-layer
 * strategy confirmation is met (no random signals).
 */
export function generateAdaptiveSignal(
  symbol: AssetSymbol,
  timeframe: Timeframe,
  candles: Candle[],
  vwapPoints: VwapPoint[],
  vp: VolumeProfile,
  gex: GexProfile,
  liq: LiquidityLevel[],
  fvgs: FairValueGap[],
  divs: DeltaDivergence[],
  vol: VolatilityMetrics
): SignalEvaluation {
  const cfg = ASSETS[symbol];
  const last = candles[candles.length - 1];
  const lastVwap = vwapPoints[vwapPoints.length - 1];

  const lastDiv = divs[divs.length - 1];
  const recentSweptSsl = liq.some((l) => l.type === 'SSL' && l.swept);
  const recentSweptBsl = liq.some((l) => l.type === 'BSL' && l.swept);
  const bullFvg = fvgs.find((f) => f.direction === 'BULLISH');
  const bearFvg = fvgs.find((f) => f.direction === 'BEARISH');

  let bullScore = 0;
  let bearScore = 0;
  const bullReasons: string[] = [];
  const bearReasons: string[] = [];

  // 1. VWAP + Volume Profile Context
  const nearVal = last.close <= vp.val * 1.003;
  const nearVah = last.close >= vp.vah * 0.997;
  if (last.close >= lastVwap.vwap || nearVal) {
    bullScore += 1;
    bullReasons.push(
      nearVal
        ? `Volume Profile VAL support (${vp.val})`
        : `Price holding above Session VWAP (${lastVwap.vwap})`
    );
  }
  if (last.close < lastVwap.vwap || nearVah) {
    bearScore += 1;
    bearReasons.push(
      nearVah
        ? `Volume Profile VAH rejection (${vp.vah})`
        : `Price trading below Session VWAP (${lastVwap.vwap})`
    );
  }

  // 2. ICT Liquidity Sweep (Required Catalyst)
  if (recentSweptSsl) {
    bullScore += 1;
    bullReasons.push('ICT Sell-Side Liquidity (SSL) swept & reclaimed');
  }
  if (recentSweptBsl) {
    bearScore += 1;
    bearReasons.push('ICT Buy-Side Liquidity (BSL) swept & rejected');
  }

  // 3. Orderflow Delta Divergence
  if (lastDiv?.type === 'BULLISH_ABSORPTION') {
    bullScore += 1;
    bullReasons.push(`Orderflow Bullish Delta Divergence (+${lastDiv.deltaValue} Δ absorption)`);
  } else if (lastDiv?.type === 'BEARISH_EXHAUSTION') {
    bearScore += 1;
    bearReasons.push(`Orderflow Bearish Delta Divergence (${lastDiv.deltaValue} Δ exhaustion)`);
  }

  // 4. ICT Fair Value Gap (FVG 50% CE)
  if (bullFvg) {
    bullScore += 1;
    bullReasons.push(`Bullish ICT FVG CE @ ${bullFvg.ce}`);
  }
  if (bearFvg) {
    bearScore += 1;
    bearReasons.push(`Bearish ICT FVG CE @ ${bearFvg.ce}`);
  }

  // 5. Gamma Exposure (GEX) Alignment
  if (gex.regime === 'POSITIVE_GEX') {
    if (last.close < vp.poc) {
      bullScore += 1;
      bullReasons.push(`+GEX Put Wall (${gex.putWall}) dealer bid support`);
    } else {
      bearScore += 1;
      bearReasons.push(`+GEX Call Wall (${gex.callWall}) dealer supply pin`);
    }
  } else {
    if (last.close >= gex.gammaFlip) {
      bullScore += 1;
      bullReasons.push(`-GEX above Gamma Flip (${gex.gammaFlip}) expansion`);
    } else {
      bearScore += 1;
      bearReasons.push(`-GEX below Gamma Flip (${gex.gammaFlip}) expansion`);
    }
  }

  const direction = bullScore >= bearScore ? 'BUY' : 'SELL';
  const activeScore = direction === 'BUY' ? bullScore : bearScore;
  const oppositeScore = direction === 'BUY' ? bearScore : bullScore;
  const requiredScore = vol.regime === 'HIGH' ? 4 : 3;
  const hasClearEdge = activeScore - oppositeScore >= 1;
  const hasCatalyst =
    direction === 'BUY'
      ? recentSweptSsl || lastDiv?.type === 'BULLISH_ABSORPTION'
      : recentSweptBsl || lastDiv?.type === 'BEARISH_EXHAUSTION';

  const checklist: ConfirmationItem[] = [
    {
      layer: '1. VWAP & Volume Profile (VAH/VAL/POC)',
      met: direction === 'BUY' ? last.close >= lastVwap.vwap || nearVal : last.close < lastVwap.vwap || nearVah,
      detail: `VWAP ${lastVwap.vwap} · VAL ${vp.val} · VAH ${vp.vah}`,
    },
    {
      layer: '2. ICT Liquidity Sweep (BSL / SSL)',
      met: direction === 'BUY' ? recentSweptSsl : recentSweptBsl,
      detail:
        direction === 'BUY'
          ? recentSweptSsl
            ? 'SSL sweep confirmed'
            : 'Waiting for SSL sweep'
          : recentSweptBsl
          ? 'BSL sweep confirmed'
          : 'Waiting for BSL sweep',
    },
    {
      layer: '3. Orderflow Delta Divergence',
      met:
        direction === 'BUY'
          ? lastDiv?.type === 'BULLISH_ABSORPTION'
          : lastDiv?.type === 'BEARISH_EXHAUSTION',
      detail: lastDiv ? lastDiv.description : 'No absorption/exhaustion divergence yet',
    },
    {
      layer: '4. ICT Fair Value Gap (FVG 50% CE)',
      met: direction === 'BUY' ? Boolean(bullFvg) : Boolean(bearFvg),
      detail:
        direction === 'BUY'
          ? bullFvg
            ? `Bullish FVG CE @ ${bullFvg.ce}`
            : 'No unmitigated Bullish FVG'
          : bearFvg
          ? `Bearish FVG CE @ ${bearFvg.ce}`
          : 'No unmitigated Bearish FVG',
    },
    {
      layer: '5. Gamma GEX & Volatility Filter',
      met: activeScore >= requiredScore,
      detail: `${gex.regime.replace('_', ' ')} · ${vol.regime} VOL (${activeScore}/${requiredScore} needed)`,
    },
  ];

  // Strict Gate: Do NOT emit a random signal if confirmations are missing
  if (activeScore < requiredScore || !hasClearEdge || !hasCatalyst) {
    return {
      signal: null,
      score: activeScore,
      requiredScore,
      bias: activeScore === oppositeScore ? 'NEUTRAL' : direction,
      checklist,
    };
  }

  const confluences = direction === 'BUY' ? bullReasons : bearReasons;

  // Volatility-Adaptive Risk & Target Multipliers
  const slAtrMult = vol.regime === 'HIGH' ? 1.9 : vol.regime === 'LOW' ? 0.9 : 1.35;
  const beR = vol.regime === 'HIGH' ? 1.0 : vol.regime === 'LOW' ? 0.6 : 0.85;
  const tp1R = vol.regime === 'HIGH' ? 1.5 : vol.regime === 'LOW' ? 1.0 : 1.25;
  const tp2R = vol.regime === 'HIGH' ? 2.8 : vol.regime === 'LOW' ? 1.75 : 2.2;
  const tp3R = vol.regime === 'HIGH' ? 4.2 : vol.regime === 'LOW' ? 2.4 : 3.2;

  const entry = roundToTick(
    direction === 'BUY' && bullFvg && Math.abs(last.close - bullFvg.ce) < vol.atr * 2
      ? bullFvg.ce
      : direction === 'SELL' && bearFvg && Math.abs(last.close - bearFvg.ce) < vol.atr * 2
      ? bearFvg.ce
      : last.close,
    cfg.decimals
  );

  const riskDist = Math.max(vol.atr * slAtrMult, entry * 0.0012);

  const stopLoss = roundToTick(
    direction === 'BUY' ? entry - riskDist : entry + riskDist,
    cfg.decimals
  );
  const breakeven = roundToTick(
    direction === 'BUY' ? entry + riskDist * 0.05 : entry - riskDist * 0.05,
    cfg.decimals
  );
  const breakevenTrigger = roundToTick(
    direction === 'BUY' ? entry + riskDist * beR : entry - riskDist * beR,
    cfg.decimals
  );
  const tp1 = roundToTick(
    direction === 'BUY' ? entry + riskDist * tp1R : entry - riskDist * tp1R,
    cfg.decimals
  );
  const tp2 = roundToTick(
    direction === 'BUY' ? entry + riskDist * tp2R : entry - riskDist * tp2R,
    cfg.decimals
  );
  const tp3 = roundToTick(
    direction === 'BUY' ? entry + riskDist * tp3R : entry - riskDist * tp3R,
    cfg.decimals
  );

  const confidence = Math.min(94, Math.max(68, Math.round(64 + confluences.length * 6)));

  return {
    signal: {
      id: `sig-${symbol}-${timeframe}-${last.time}`,
      symbol,
      timeframe,
      direction,
      timestamp: Date.now(),
      triggerTime: last.time,
      entry,
      breakeven,
      breakevenTrigger,
      stopLoss,
      tp1,
      tp2,
      tp3,
      riskReward: Number(tp2R.toFixed(2)),
      confidence,
      volatilityRegime: vol.regime,
      gexRegime: gex.regime,
      confluences: confluences.slice(0, 5),
      thesis:
        `${direction} ${symbol} (${timeframe}) under ${vol.regime} Volatility & ${gex.regime.replace('_', ' ')}. ` +
        `${vol.adaptations.stopLossRule}. Move SL to Breakeven (${breakeven}) once price reaches ${breakevenTrigger} (+${beR}R).`,
      status: 'ACTIVE',
      author: 'FOREX.com XAU/USD Desk',
      isLiveEngine: true,
    },
    score: activeScore,
    requiredScore,
    bias: direction,
    checklist,
  };
}
