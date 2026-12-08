/**
 * Multi-timeframe analysis.
 *
 * Higher-timeframe candles are resampled causally and only *closed* buckets
 * are used. This is the most common source of look-ahead bias in MTF systems:
 * feeding the still-forming 4H candle into a 15M decision.
 */

import { clamp, isNum, mean } from './math.js';
import { TIMEFRAME_SECONDS } from './config.js';
import { computeIndicators } from './indicators.js';
import { analyzeStructure } from './structure.js';

export function resampleCandles(candles, fromTf, toTf) {
  const fromSeconds = TIMEFRAME_SECONDS[fromTf];
  const toSeconds = TIMEFRAME_SECONDS[toTf];
  if (!fromSeconds || !toSeconds) throw new Error(`unknown timeframe ${fromTf} -> ${toTf}`);
  if (toSeconds < fromSeconds) throw new Error('cannot downsample a higher timeframe');
  if (toSeconds === fromSeconds) return candles.slice();

  const buckets = new Map();
  for (const candle of candles) {
    const bucket = Math.floor(candle.time / toSeconds) * toSeconds;
    const current = buckets.get(bucket);
    if (!current) {
      buckets.set(bucket, {
        time: bucket,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume || 0,
        buyVolume: candle.buyVolume || 0,
        sellVolume: candle.sellVolume || 0,
        delta: candle.delta || 0,
        cvd: candle.cvd || 0,
        trades: 1,
      });
    } else {
      current.high = Math.max(current.high, candle.high);
      current.low = Math.min(current.low, candle.low);
      current.close = candle.close;
      current.volume += candle.volume || 0;
      current.buyVolume += candle.buyVolume || 0;
      current.sellVolume += candle.sellVolume || 0;
      current.delta += candle.delta || 0;
      current.cvd = candle.cvd || current.cvd;
      current.trades += 1;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

/** Keep only bars whose full interval has closed by `now` (seconds). */
export function closedBars(candles, tf, now) {
  const seconds = TIMEFRAME_SECONDS[tf];
  if (!seconds) return candles.slice();
  return candles.filter((candle) => candle.time + seconds <= now + 1e-6);
}

/** Trend score in [-100, 100] for a single timeframe. */
export function timeframeTrend(candles, config) {
  if (!candles.length) {
    return { tf: null, trend: 'FLAT', score: 0, adx: null, bars: 0, reasons: ['no data'] };
  }
  const ind = computeIndicators(candles, config.indicators);
  const structure = analyzeStructure(candles, ind.atr, {
    left: config.indicators.swingLeft,
    right: config.indicators.swingRight,
    minGapAtr: 0.05,
    sweepLookback: 12,
    rangeLookback: 60,
    breakoutLookback: 20,
  });
  const s = ind.snapshot;
  let score = 0;
  const reasons = [];

  if (isNum(s.emaMid) && isNum(s.emaSlow) && isNum(s.emaTrend)) {
    if (s.close > s.emaMid && s.emaMid > s.emaSlow && s.emaSlow > s.emaTrend) {
      score += 30;
      reasons.push('bullish EMA stack');
    } else if (s.close < s.emaMid && s.emaMid < s.emaSlow && s.emaSlow < s.emaTrend) {
      score -= 30;
      reasons.push('bearish EMA stack');
    }
  } else if (isNum(s.emaMid) && isNum(s.emaSlow)) {
    if (s.close > s.emaMid && s.emaMid > s.emaSlow) score += 22;
    else if (s.close < s.emaMid && s.emaMid < s.emaSlow) score -= 22;
  }

  if (isNum(s.emaTrend)) score += s.close > s.emaTrend ? 15 : -15;
  if (isNum(s.slopeSlow)) score += clamp(s.slopeSlow * 20, -20, 20);

  if (isNum(s.adx) && s.adx >= 18) {
    if (s.plusDI > s.minusDI) score += 20;
    else if (s.minusDI > s.plusDI) score -= 20;
  }

  if (structure.trend === 'BULLISH') score += 15;
  else if (structure.trend === 'BEARISH') score -= 15;

  score = clamp(score, -100, 100);
  const trend = score >= 25 ? 'UP' : score <= -25 ? 'DOWN' : 'FLAT';
  return {
    trend,
    score,
    adx: s.adx,
    bars: candles.length,
    lastClose: s.close,
    structure: structure.trend,
    reasons,
  };
}

function roleScore(matrix, role) {
  const items = matrix.filter((item) => item.role === role && item.bars > 0);
  if (!items.length) return null;
  return mean(items.map((item) => item.score));
}

function availableCandles(candlesByTf, baseTf, targetTf) {
  if (candlesByTf[targetTf]?.length) return candlesByTf[targetTf];
  const base = candlesByTf[baseTf];
  if (!base?.length) return null;
  const from = TIMEFRAME_SECONDS[baseTf];
  const to = TIMEFRAME_SECONDS[targetTf];
  if (!from || !to) return null;
  if (to % from !== 0) return null;
  return resampleCandles(base, baseTf, targetTf);
}

/**
 * Build the timeframe matrix and alignment score.
 * `now` is the evaluation time in seconds (last closed base bar + tf).
 */
export function analyzeMtf({ candlesByTf, baseTf, config, now }) {
  const roles = [
    ['entry', config.mtf.entry],
    ['confirm', config.mtf.confirm],
    ['trend', config.mtf.trend],
    ['bias', config.mtf.bias],
  ];
  const matrix = [];
  const seen = new Set();

  for (const [role, timeframes] of roles) {
    for (const tf of timeframes) {
      const key = `${role}:${tf}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const source = availableCandles(candlesByTf, baseTf, tf);
      if (!source?.length) continue;
      const closed = closedBars(source, tf, now);
      if (!closed.length) continue;
      const trend = timeframeTrend(closed, config);
      matrix.push({ tf, role, ...trend });
    }
  }

  const weights = config.mtf.weights;
  const roleAverages = {
    bias: roleScore(matrix, 'bias'),
    trend: roleScore(matrix, 'trend'),
    confirm: roleScore(matrix, 'confirm'),
    entry: roleScore(matrix, 'entry'),
  };

  let totalWeight = 0;
  let weighted = 0;
  for (const [role, score] of Object.entries(roleAverages)) {
    if (score === null) continue;
    const weight = weights[role] || 0;
    weighted += score * weight;
    totalWeight += weight;
  }
  const alignment = totalWeight > 0 ? clamp(weighted / totalWeight, -100, 100) : 0;

  const scoreFor = (direction) => {
    const sign = direction === 'BUY' ? 1 : -1;
    const raw = alignment * sign;
    return clamp((raw + 100) / 2, 0, 100);
  };

  const conflictFor = (direction) => {
    const sign = direction === 'BUY' ? 1 : -1;
    const trendScore = roleAverages.trend;
    const confirmScore = roleAverages.confirm;
    const threshold = config.mtf.conflictThreshold;
    const conflicts = [];
    if (isNum(trendScore) && trendScore * sign <= -threshold) {
      conflicts.push(`Higher-timeframe trend opposes ${direction} (${trendScore.toFixed(0)})`);
    }
    if (isNum(confirmScore) && confirmScore * sign <= -threshold) {
      conflicts.push(`Confirmation timeframe opposes ${direction} (${confirmScore.toFixed(0)})`);
    }
    return conflicts;
  };

  const bias =
    alignment >= 25 ? 'BULLISH' : alignment <= -25 ? 'BEARISH' : 'NEUTRAL';

  return {
    alignment,
    bias,
    matrix,
    roleAverages,
    scoreFor,
    conflictFor,
    htfTrend: roleAverages.trend,
    htfBias: roleAverages.bias,
  };
}
