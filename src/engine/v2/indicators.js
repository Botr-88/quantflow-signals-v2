/**
 * Indicator library.
 *
 * All functions are causal: output at index i only depends on inputs at
 * indices <= i. No centred windows, no future data, no repainting.
 */

import { clamp, efficiencyRatio, isNum, mean, safeDiv, stdev } from './math.js';

const num = (value) => (isNum(value) ? value : null);

export function sma(values, period) {
  const out = new Array(values.length).fill(null);
  if (period <= 0) return out;
  let total = 0;
  let count = 0;
  for (let i = 0; i < values.length; i += 1) {
    const value = num(values[i]);
    if (value !== null) {
      total += value;
      count += 1;
    }
    if (i >= period) {
      const old = num(values[i - period]);
      if (old !== null) {
        total -= old;
        count -= 1;
      }
    }
    if (i >= period - 1 && count === period) out[i] = total / period;
  }
  return out;
}

/** EMA seeded with an SMA at index period-1. Null during warmup. */
export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (period <= 0) return out;
  const seedValues = values.slice(0, period).map(num);
  if (seedValues.length < period || seedValues.some((v) => v === null)) return out;
  let prev = mean(seedValues);
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i += 1) {
    const value = num(values[i]);
    if (value === null) {
      out[i] = prev;
      continue;
    }
    prev = value * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** EMA that tolerates leading nulls (used for MACD signal line). */
export function emaNullable(values, period) {
  const out = new Array(values.length).fill(null);
  const first = values.findIndex(isNum);
  if (first === -1 || first + period > values.length) return out;
  let total = 0;
  for (let i = first; i < first + period; i += 1) {
    if (!isNum(values[i])) return out;
    total += values[i];
  }
  let prev = total / period;
  out[first + period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = first + period; i < values.length; i += 1) {
    if (!isNum(values[i])) {
      out[i] = prev;
      continue;
    }
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder RSI. */
export function rsi(values, period = 14) {
  const out = new Array(values.length).fill(null);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const change = values[i] - values[i - 1];
    if (change >= 0) gain += change;
    else loss -= change;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i += 1) {
    const change = values[i] - values[i - 1];
    const up = change > 0 ? change : 0;
    const down = change < 0 ? -change : 0;
    avgGain = (avgGain * (period - 1) + up) / period;
    avgLoss = (avgLoss * (period - 1) + down) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function trueRange(candles) {
  const out = new Array(candles.length).fill(null);
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (i === 0) {
      out[i] = c.high - c.low;
      continue;
    }
    const prevClose = candles[i - 1].close;
    out[i] = Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
  }
  return out;
}

/** Wilder ATR. */
export function atr(candles, period = 14) {
  const tr = trueRange(candles);
  const out = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;
  let seed = 0;
  for (let i = 1; i <= period; i += 1) seed += tr[i];
  let prev = seed / period;
  out[period] = prev;
  for (let i = period + 1; i < candles.length; i += 1) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}

/** Wilder ADX / DMI. */
export function adx(candles, period = 14) {
  const length = candles.length;
  const result = {
    adx: new Array(length).fill(null),
    plusDI: new Array(length).fill(null),
    minusDI: new Array(length).fill(null),
  };
  if (length <= period * 2) return result;

  const plusDM = new Array(length).fill(0);
  const minusDM = new Array(length).fill(0);
  for (let i = 1; i < length; i += 1) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDM[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDM[i] = downMove > upMove && downMove > 0 ? downMove : 0;
  }

  const tr = trueRange(candles);
  const smooth = (series) => {
    const out = new Array(length).fill(null);
    let total = 0;
    for (let i = 1; i <= period; i += 1) total += series[i] || 0;
    out[period] = total;
    for (let i = period + 1; i < length; i += 1) {
      out[i] = out[i - 1] - out[i - 1] / period + (series[i] || 0);
    }
    return out;
  };

  const trSmooth = smooth(tr);
  const plusSmooth = smooth(plusDM);
  const minusSmooth = smooth(minusDM);
  const dx = new Array(length).fill(null);

  for (let i = period; i < length; i += 1) {
    const trValue = trSmooth[i];
    if (!trValue) continue;
    const plus = (100 * plusSmooth[i]) / trValue;
    const minus = (100 * minusSmooth[i]) / trValue;
    result.plusDI[i] = plus;
    result.minusDI[i] = minus;
    const denominator = plus + minus;
    dx[i] = denominator === 0 ? 0 : (100 * Math.abs(plus - minus)) / denominator;
  }

  let seedSum = 0;
  let seedCount = 0;
  for (let i = period; i < period * 2; i += 1) {
    if (isNum(dx[i])) {
      seedSum += dx[i];
      seedCount += 1;
    }
  }
  if (seedCount === 0) return result;
  let prev = seedSum / seedCount;
  result.adx[period * 2 - 1] = prev;
  for (let i = period * 2; i < length; i += 1) {
    if (!isNum(dx[i])) continue;
    prev = (prev * (period - 1) + dx[i]) / period;
    result.adx[i] = prev;
  }
  return result;
}

export function bollinger(values, period = 20, mult = 2) {
  const middle = sma(values, period);
  const upper = new Array(values.length).fill(null);
  const lower = new Array(values.length).fill(null);
  const width = new Array(values.length).fill(null);
  const percentB = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i += 1) {
    const window = values.slice(i - period + 1, i + 1);
    const sd = stdev(window);
    if (sd === null || middle[i] === null) continue;
    upper[i] = middle[i] + mult * sd;
    lower[i] = middle[i] - mult * sd;
    width[i] = middle[i] === 0 ? null : (upper[i] - lower[i]) / middle[i];
    const span = upper[i] - lower[i];
    percentB[i] = span === 0 ? 0.5 : (values[i] - lower[i]) / span;
  }
  return { middle, upper, lower, width, percentB };
}

export function macd(values, fast = 12, slow = 26, signalPeriod = 9) {
  const fastEma = ema(values, fast);
  const slowEma = ema(values, slow);
  const line = values.map((_, i) =>
    isNum(fastEma[i]) && isNum(slowEma[i]) ? fastEma[i] - slowEma[i] : null,
  );
  const signal = emaNullable(line, signalPeriod);
  const hist = line.map((value, i) => (isNum(value) && isNum(signal[i]) ? value - signal[i] : null));
  return { macd: line, signal, hist };
}

/**
 * Anchored or rolling VWAP with volume-weighted standard deviation bands.
 * Falls back to equal weights when volume is missing or zero.
 */
export function vwap(candles, options = {}) {
  const { anchor = 'session', period = 96, bandMult = 1 } = options;
  const length = candles.length;
  const value = new Array(length).fill(null);
  const upper1 = new Array(length).fill(null);
  const lower1 = new Array(length).fill(null);
  const upper2 = new Array(length).fill(null);
  const lower2 = new Array(length).fill(null);

  let cumPV = 0;
  let cumV = 0;
  let cumPV2 = 0;
  let currentDay = null;

  for (let i = 0; i < length; i += 1) {
    const candle = candles[i];
    const day = Math.floor(candle.time / 86400);
    if (anchor === 'session' && day !== currentDay) {
      currentDay = day;
      cumPV = 0;
      cumV = 0;
      cumPV2 = 0;
    }
    const typical = (candle.high + candle.low + candle.close) / 3;
    const volume = isNum(candle.volume) && candle.volume > 0 ? candle.volume : 1;
    cumPV += typical * volume;
    cumV += volume;
    cumPV2 += typical * typical * volume;

    if (anchor === 'rolling' && i >= period) {
      const old = candles[i - period];
      const oldTypical = (old.high + old.low + old.close) / 3;
      const oldVolume = isNum(old.volume) && old.volume > 0 ? old.volume : 1;
      cumPV -= oldTypical * oldVolume;
      cumV -= oldVolume;
      cumPV2 -= oldTypical * oldTypical * oldVolume;
    }

    if (cumV <= 0) continue;
    const avg = cumPV / cumV;
    const variance = Math.max(0, cumPV2 / cumV - avg * avg);
    const sd = Math.sqrt(variance);
    value[i] = avg;
    upper1[i] = avg + bandMult * sd;
    lower1[i] = avg - bandMult * sd;
    upper2[i] = avg + 2 * bandMult * sd;
    lower2[i] = avg - 2 * bandMult * sd;
  }

  return { value, upper1, lower1, upper2, lower2 };
}

/**
 * Volume profile over a rolling window.
 * Allocates each candle's volume to the bins its high-low range overlaps.
 */
export function volumeProfile(candles, bins = 24, lookback = 96) {
  if (!candles.length) return null;
  const window = candles.slice(-lookback);
  let low = Infinity;
  let high = -Infinity;
  let totalVolume = 0;
  for (const candle of window) {
    low = Math.min(low, candle.low);
    high = Math.max(high, candle.high);
    if (isNum(candle.volume) && candle.volume > 0) totalVolume += candle.volume;
  }
  if (!Number.isFinite(low) || !Number.isFinite(high) || high <= low) return null;
  const step = (high - low) / bins;
  const volumes = new Array(bins).fill(0);
  for (const candle of window) {
    const volume = isNum(candle.volume) && candle.volume > 0 ? candle.volume : 0;
    if (volume === 0) continue;
    const start = clamp(Math.floor((candle.low - low) / step), 0, bins - 1);
    const end = clamp(Math.floor((candle.high - low) / step), 0, bins - 1);
    const span = end - start + 1;
    for (let bin = start; bin <= end; bin += 1) volumes[bin] += volume / span;
  }
  let pocIndex = 0;
  for (let i = 1; i < bins; i += 1) if (volumes[i] > volumes[pocIndex]) pocIndex = i;

  const target = totalVolume * 0.7;
  let covered = volumes[pocIndex];
  let lowerIndex = pocIndex;
  let upperIndex = pocIndex;
  while (covered < target && (lowerIndex > 0 || upperIndex < bins - 1)) {
    const below = lowerIndex > 0 ? volumes[lowerIndex - 1] : -1;
    const above = upperIndex < bins - 1 ? volumes[upperIndex + 1] : -1;
    if (above >= below) {
      upperIndex += 1;
      covered += volumes[upperIndex];
    } else {
      lowerIndex -= 1;
      covered += volumes[lowerIndex];
    }
  }
  const priceAt = (index) => low + (index + 0.5) * step;
  return {
    low,
    high,
    step,
    bins: volumes.map((volume, index) => ({
      price: priceAt(index),
      volume,
      inValueArea: index >= lowerIndex && index <= upperIndex,
    })),
    poc: priceAt(pocIndex),
    vah: priceAt(upperIndex),
    val: priceAt(lowerIndex),
    totalVolume,
    lookback: window.length,
  };
}

export function relativeVolume(candles, lookback = 20) {
  if (candles.length < lookback + 1) return null;
  const current = candles[candles.length - 1].volume;
  if (!isNum(current) || current <= 0) return null;
  const previous = candles.slice(-lookback - 1, -1).map((c) => c.volume);
  const avg = mean(previous);
  if (!avg || avg <= 0) return null;
  return current / avg;
}

export function realizedVolatility(closes, period = 20) {
  if (closes.length <= period) return null;
  const returns = [];
  for (let i = closes.length - period; i < closes.length; i += 1) {
    const prev = closes[i - 1];
    const curr = closes[i];
    if (prev > 0 && curr > 0) returns.push(Math.log(curr / prev));
  }
  const sd = stdev(returns);
  return sd === null ? null : sd * Math.sqrt(period);
}

export function volumeCoverage(candles) {
  if (!candles.length) return 0;
  const withVolume = candles.filter((c) => isNum(c.volume) && c.volume > 0).length;
  return withVolume / candles.length;
}

/** Compute every indicator the engine needs, aligned to candle index. */
export function computeIndicators(candles, params = {}) {
  const p = {
    emaFast: 9,
    emaMid: 21,
    emaSlow: 50,
    emaTrend: 200,
    rsiPeriod: 14,
    macd: { fast: 12, slow: 26, signal: 9 },
    atrPeriod: 14,
    adxPeriod: 14,
    bbPeriod: 20,
    bbMult: 2,
    rvolLookback: 20,
    profileBins: 24,
    profileLookback: 96,
    ...params,
  };
  const closes = candles.map((c) => c.close);
  const emaFast = ema(closes, p.emaFast);
  const emaMid = ema(closes, p.emaMid);
  const emaSlow = ema(closes, p.emaSlow);
  const emaTrend = ema(closes, p.emaTrend);
  const atrSeries = atr(candles, p.atrPeriod);
  const adxSeries = adx(candles, p.adxPeriod);
  const bb = bollinger(closes, p.bbPeriod, p.bbMult);
  const vwapSeries = vwap(candles, { anchor: 'session', bandMult: 1 });
  const profile = volumeProfile(candles, p.profileBins, p.profileLookback);
  const rvol = relativeVolume(candles, p.rvolLookback);
  const rsiSeries = rsi(closes, p.rsiPeriod);
  const macdSeries = macd(closes, p.macd.fast, p.macd.slow, p.macd.signal);
  const er = efficiencyRatio(closes, 20);

  const last = candles.length - 1;
  const atrPct = atrSeries[last] && closes[last] ? (atrSeries[last] / closes[last]) * 100 : null;
  const slopeLookback = Math.min(10, last);
  const slopeSlow =
    isNum(emaSlow[last]) && isNum(emaSlow[last - slopeLookback]) && atrSeries[last]
      ? (emaSlow[last] - emaSlow[last - slopeLookback]) / (atrSeries[last] * Math.sqrt(slopeLookback))
      : null;

  const atrHistory = atrSeries.filter(isNum).slice(-100);
  const bbWidthHistory = bb.width.filter(isNum).slice(-100);

  return {
    closes,
    emaFast,
    emaMid,
    emaSlow,
    emaTrend,
    rsi: rsiSeries,
    macd: macdSeries,
    atr: atrSeries,
    atrPct,
    adx: adxSeries,
    bb,
    vwap: vwapSeries,
    profile,
    rvol,
    er,
    slopeSlow,
    realizedVol: realizedVolatility(closes, 20),
    volumeCoverage: volumeCoverage(candles),
    atrHistory,
    bbWidthHistory,
    snapshot: {
      close: closes[last],
      emaFast: emaFast[last],
      emaMid: emaMid[last],
      emaSlow: emaSlow[last],
      emaTrend: emaTrend[last],
      rsi: rsiSeries[last],
      macd: macdSeries.macd[last],
      macdSignal: macdSeries.signal[last],
      macdHist: macdSeries.hist[last],
      atr: atrSeries[last],
      atrPct,
      adx: adxSeries.adx[last],
      plusDI: adxSeries.plusDI[last],
      minusDI: adxSeries.minusDI[last],
      bbWidth: bb.width[last],
      bbPercentB: bb.percentB[last],
      vwap: vwapSeries.value[last],
      vwapUpper1: vwapSeries.upper1[last],
      vwapLower1: vwapSeries.lower1[last],
      vwapUpper2: vwapSeries.upper2[last],
      vwapLower2: vwapSeries.lower2[last],
      rvol,
      efficiency: er,
      slopeSlow,
      profile,
      volumeCoverage: volumeCoverage(candles),
    },
  };
}

/** Safe ratio helper re-exported for strategy modules. */
export { safeDiv };
