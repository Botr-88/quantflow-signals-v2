/**
 * Market regime classification.
 *
 * The engine never applies one strategy to every tape. Regime is derived from
 * trend strength, path efficiency, volatility percentiles, range position and
 * the latest structural event. It is deterministic and uses closed candles.
 */

import { clamp, isNum, mean, percentileRank } from './math.js';
import { findSwings } from './structure.js';

const REGIME_LABELS = {
  STRONG_BULL: 'Strong bullish trend',
  STRONG_BEAR: 'Strong bearish trend',
  RANGE: 'Sideways / ranging',
  HIGH_VOL: 'High-volatility expansion',
  LOW_VOL: 'Low-volatility consolidation',
  BREAKOUT_WATCH: 'Potential breakout',
  REVERSAL_WATCH: 'Potential trend reversal',
  TRANSITION: 'Transition / no clear edge',
};

/** Simple RSI/price divergence using confirmed swings only. */
export function detectDivergence(candles, rsiSeries, lookback = 30) {
  const swings = findSwings(candles, 2, 2).filter((s) => s.index >= candles.length - lookback);
  const highs = swings.filter((s) => s.type === 'HIGH');
  const lows = swings.filter((s) => s.type === 'LOW');

  const compare = (items, kind) => {
    if (items.length < 2) return null;
    const last = items[items.length - 1];
    const prev = items[items.length - 2];
    const lastRsi = rsiSeries[last.index];
    const prevRsi = rsiSeries[prev.index];
    if (!isNum(lastRsi) || !isNum(prevRsi)) return null;
    if (kind === 'BEARISH' && last.price > prev.price && lastRsi < prevRsi - 1) {
      return {
        type: 'BEARISH',
        price: last.price,
        previousPrice: prev.price,
        rsi: lastRsi,
        previousRsi: prevRsi,
        index: last.index,
      };
    }
    if (kind === 'BULLISH' && last.price < prev.price && lastRsi > prevRsi + 1) {
      return {
        type: 'BULLISH',
        price: last.price,
        previousPrice: prev.price,
        rsi: lastRsi,
        previousRsi: prevRsi,
        index: last.index,
      };
    }
    return null;
  };

  return {
    bearish: compare(highs, 'BEARISH'),
    bullish: compare(lows, 'BULLISH'),
  };
}

function trendDirection(snapshot, structure, config) {
  const { close, emaFast, emaMid, emaSlow, emaTrend, adx, plusDI, minusDI, efficiency, slopeSlow } =
    snapshot;
  let score = 0;
  const reasons = [];

  if (isNum(emaFast) && isNum(emaMid) && isNum(emaSlow)) {
    if (close > emaFast && emaFast > emaMid && emaMid > emaSlow) {
      score += 30;
      reasons.push('EMA 9 > 21 > 50 stack is bullish');
    } else if (close < emaFast && emaFast < emaMid && emaMid < emaSlow) {
      score -= 30;
      reasons.push('EMA 9 < 21 < 50 stack is bearish');
    }
  }

  if (isNum(emaTrend)) {
    if (close > emaTrend) {
      score += 15;
      reasons.push('Price above EMA 200');
    } else {
      score -= 15;
      reasons.push('Price below EMA 200');
    }
  }

  if (isNum(adx) && adx >= config.regime.adxTrend) {
    if (plusDI > minusDI) {
      score += 25;
      reasons.push(`ADX ${adx.toFixed(1)} with +DI dominant`);
    } else {
      score -= 25;
      reasons.push(`ADX ${adx.toFixed(1)} with -DI dominant`);
    }
  }

  if (isNum(efficiency) && efficiency >= config.regime.efficiencyTrend) {
    score += 15 * Math.sign(slopeSlow || 0);
    reasons.push(`Efficiency ratio ${efficiency.toFixed(2)} shows directional path`);
  }

  if (isNum(slopeSlow)) {
    score += clamp(slopeSlow * 20, -10, 10);
  }

  if (structure.trend === 'BULLISH') {
    score += 10;
    reasons.push('Structure printing higher highs and higher lows');
  } else if (structure.trend === 'BEARISH') {
    score -= 10;
    reasons.push('Structure printing lower highs and lower lows');
  }

  const direction = score >= 25 ? 'UP' : score <= -25 ? 'DOWN' : 'FLAT';
  return { direction, score: clamp(score, -100, 100), reasons };
}

export function detectRegime({ candles, indicators, structure, config }) {
  const snapshot = indicators.snapshot;
  const atrRank = percentileRank(indicators.atrHistory, snapshot.atr);
  const bbRank = percentileRank(indicators.bbWidthHistory, snapshot.bbWidth);
  const divergence = detectDivergence(candles, indicators.rsi);
  const trend = trendDirection(snapshot, structure, config);
  const position = structure.range ? structure.range.position : 0.5;

  const absoluteHigh = isNum(snapshot.atrPct) && snapshot.atrPct >= config.regime.atrHighPct;
  const absoluteLow = isNum(snapshot.atrPct) && snapshot.atrPct <= config.regime.atrLowPct;
  const volatility =
    (isNum(atrRank) && atrRank >= config.regime.atrHighPercentile) ||
    (isNum(bbRank) && bbRank >= config.regime.bbWidthHighPercentile) ||
    absoluteHigh
      ? 'HIGH'
      : ((isNum(atrRank) && atrRank <= config.regime.atrLowPercentile) &&
            (isNum(bbRank) && bbRank <= config.regime.bbWidthLowPercentile)) ||
          absoluteLow
        ? 'LOW'
        : 'NORMAL';

  const isRange =
    isNum(snapshot.adx) &&
    snapshot.adx < config.regime.adxTrend &&
    isNum(snapshot.efficiency) &&
    snapshot.efficiency < config.regime.efficiencyRange;

  const squeeze =
    isNum(bbRank) &&
    bbRank <= config.regime.squeezePercentile &&
    isNum(atrRank) &&
    atrRank <= 0.45;

  const nearBoundary = position >= 0.82 || position <= 0.18;
  const volumeExpansion = isNum(snapshot.rvol) && snapshot.rvol >= 1.25;
  const breakoutWatch =
    (squeeze && nearBoundary) ||
    (structure.lastBreakout && structure.lastBreakout.kind === 'BREAKOUT' &&
      structure.lastBreakout.index >= candles.length - 3);

  const lastEvent = structure.lastEvent;
  const reversalWatch =
    Boolean(lastEvent) &&
    (lastEvent.kind === 'CHoCH' || lastEvent.kind === 'MSS') &&
    lastEvent.index >= candles.length - 4 &&
    ((lastEvent.direction === 'BEARISH' && (position >= 0.7 || divergence.bearish)) ||
      (lastEvent.direction === 'BULLISH' && (position <= 0.3 || divergence.bullish)));

  let regime;
  const reasons = [...trend.reasons];
  let confidence = 0.4;

  if (reversalWatch) {
    regime = 'REVERSAL_WATCH';
    confidence = 0.55 + (lastEvent.displacement ? 0.2 : 0) + (divergence.bearish || divergence.bullish ? 0.15 : 0);
    reasons.push(`${lastEvent.kind} against the prior leg near a range extreme`);
  } else if (breakoutWatch) {
    regime = 'BREAKOUT_WATCH';
    confidence = 0.55 + (squeeze ? 0.15 : 0) + (volumeExpansion ? 0.15 : 0);
    reasons.push(
      squeeze
        ? 'Bollinger/ATR squeeze with price at a range boundary'
        : 'Fresh range break with follow-through',
    );
  } else if (isRange) {
    regime = 'RANGE';
    confidence = clamp(0.55 + (config.regime.adxTrend - snapshot.adx) / 50, 0.5, 0.9);
    reasons.push(`ADX ${snapshot.adx?.toFixed(1)} and efficiency ${snapshot.efficiency?.toFixed(2)} indicate balance`);
  } else if (trend.direction === 'UP' && (snapshot.adx >= config.regime.adxTrend || snapshot.efficiency >= config.regime.efficiencyTrend)) {
    regime = 'STRONG_BULL';
    confidence = clamp(0.55 + (snapshot.adx || 0) / 100 + (snapshot.efficiency || 0) / 4, 0.55, 0.95);
  } else if (trend.direction === 'DOWN' && (snapshot.adx >= config.regime.adxTrend || snapshot.efficiency >= config.regime.efficiencyTrend)) {
    regime = 'STRONG_BEAR';
    confidence = clamp(0.55 + (snapshot.adx || 0) / 100 + (snapshot.efficiency || 0) / 4, 0.55, 0.95);
  } else if (volatility === 'HIGH') {
    regime = 'HIGH_VOL';
    confidence = clamp(0.55 + (atrRank || 0) / 4, 0.55, 0.9);
    reasons.push('ATR and/or Bollinger width in the top volatility percentile');
  } else if (volatility === 'LOW') {
    regime = 'LOW_VOL';
    confidence = 0.6;
    reasons.push('ATR and Bollinger width compressed into the bottom percentiles');
  } else {
    regime = 'TRANSITION';
    confidence = 0.35;
    reasons.push('Mixed trend, momentum and volatility signals');
  }

  const tags = [regime];
  if (volatility !== 'NORMAL') tags.push(`VOL_${volatility}`);
  if (trend.direction !== 'FLAT') tags.push(`TREND_${trend.direction}`);
  if (isRange) tags.push('RANGE');
  if (squeeze) tags.push('SQUEEZE');

  return {
    regime,
    label: REGIME_LABELS[regime],
    confidence: clamp(confidence, 0, 1),
    direction: trend.direction,
    trendScore: trend.score,
    volatility,
    tags,
    reasons,
    divergence,
    metrics: {
      adx: snapshot.adx,
      efficiency: snapshot.efficiency,
      atrRank,
      bbRank,
      position,
      rvol: snapshot.rvol,
      squeeze,
      nearBoundary,
    },
  };
}

export { REGIME_LABELS };
