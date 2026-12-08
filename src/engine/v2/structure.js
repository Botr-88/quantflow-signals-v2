/**
 * Market structure and Smart Money Concepts.
 *
 * Every detector is causal and non-repainting:
 *  - pivots are only used after their right-hand confirmation bars close;
 *  - a break is only recorded on a candle close, never on an intrabar wick;
 *  - zones and gaps keep their original price levels forever.
 */

import { clamp, isNum, mean, safeDiv } from './math.js';

const EPS = 1e-9;

/**
 * Fractal swing detection. A swing is confirmed `right` bars after it forms.
 * Returns newest-last, each with `confirmedIndex`.
 */
export function findSwings(candles, left = 2, right = 2) {
  const swings = [];
  if (candles.length < left + right + 1) return swings;
  for (let i = left; i < candles.length - right; i += 1) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - left; j <= i + right; j += 1) {
      if (j === i) continue;
      if (candles[j].high >= candles[i].high) isHigh = false;
      if (candles[j].low <= candles[i].low) isLow = false;
    }
    if (isHigh) {
      swings.push({
        index: i,
        time: candles[i].time,
        price: candles[i].high,
        type: 'HIGH',
        confirmedIndex: i + right,
      });
    }
    if (isLow) {
      swings.push({
        index: i,
        time: candles[i].time,
        price: candles[i].low,
        type: 'LOW',
        confirmedIndex: i + right,
      });
    }
  }
  return swings.sort((a, b) => a.index - b.index);
}

/** Label swings as HH/HL/LH/LL and derive the prevailing structural trend. */
export function classifyStructure(swings) {
  const labels = [];
  let prevHigh = null;
  let prevLow = null;
  for (const swing of swings) {
    if (swing.type === 'HIGH') {
      if (prevHigh !== null) {
        labels.push({ ...swing, label: swing.price > prevHigh ? 'HH' : 'LH' });
      } else {
        labels.push({ ...swing, label: 'H' });
      }
      prevHigh = swing.price;
    } else {
      if (prevLow !== null) {
        labels.push({ ...swing, label: swing.price > prevLow ? 'HL' : 'LL' });
      } else {
        labels.push({ ...swing, label: 'L' });
      }
      prevLow = swing.price;
    }
  }
  const lastHighLabel = [...labels].reverse().find((s) => s.type === 'HIGH')?.label;
  const lastLowLabel = [...labels].reverse().find((s) => s.type === 'LOW')?.label;
  let trend = 'RANGE';
  if (lastHighLabel === 'HH' && lastLowLabel === 'HL') trend = 'BULLISH';
  else if (lastHighLabel === 'LH' && lastLowLabel === 'LL') trend = 'BEARISH';
  return { labels, trend, lastHighLabel, lastLowLabel };
}

/**
 * Break of Structure / Change of Character / Market Structure Shift.
 * Only confirmed swings are considered at each bar.
 */
export function detectStructureEvents(candles, swings, atrSeries) {
  const events = [];
  if (!candles.length) return events;

  let bias = null;
  const broken = new Set();
  const swingsByConfirm = new Map();
  for (const swing of swings) {
    const bucket = swingsByConfirm.get(swing.confirmedIndex) || [];
    bucket.push(swing);
    swingsByConfirm.set(swing.confirmedIndex, bucket);
  }

  let lastHigh = null;
  let lastLow = null;

  for (let i = 1; i < candles.length; i += 1) {
    const confirmed = swingsByConfirm.get(i) || [];
    for (const swing of confirmed) {
      if (swing.type === 'HIGH') lastHigh = swing;
      else lastLow = swing;
    }

    const candle = candles[i];
    const atrValue = atrSeries[i] || 0;
    const body = Math.abs(candle.close - candle.open);
    const displacement = atrValue > 0 && body >= atrValue * 0.7;

    if (lastHigh && !broken.has(lastHigh) && candle.close > lastHigh.price + EPS) {
      const kind = bias === 'BEARISH' ? 'CHoCH' : 'BOS';
      const strength = atrValue > 0 ? (candle.close - lastHigh.price) / atrValue : 0;
      events.push({
        index: i,
        time: candle.time,
        direction: 'BULLISH',
        kind: displacement && kind === 'CHoCH' ? 'MSS' : kind,
        level: lastHigh.price,
        swingIndex: lastHigh.index,
        close: candle.close,
        displacement,
        strength,
      });
      broken.add(lastHigh);
      bias = 'BULLISH';
    }

    if (lastLow && !broken.has(lastLow) && candle.close < lastLow.price - EPS) {
      const kind = bias === 'BULLISH' ? 'CHoCH' : 'BOS';
      const strength = atrValue > 0 ? (lastLow.price - candle.close) / atrValue : 0;
      events.push({
        index: i,
        time: candle.time,
        direction: 'BEARISH',
        kind: displacement && kind === 'CHoCH' ? 'MSS' : kind,
        level: lastLow.price,
        swingIndex: lastLow.index,
        close: candle.close,
        displacement,
        strength,
      });
      broken.add(lastLow);
      bias = 'BEARISH';
    }
  }

  return events;
}

/**
 * Fair Value Gaps: a three-candle imbalance. The gap is only registered when
 * the middle candle closes; mitigation is tracked strictly afterwards.
 */
export function detectFVGs(candles, atrSeries, minGapAtr = 0.05) {
  const gaps = [];
  for (let i = 2; i < candles.length; i += 1) {
    const a = candles[i - 2];
    const b = candles[i - 1];
    const c = candles[i];
    const atrValue = atrSeries[i] || 0;
    const minGap = atrValue * minGapAtr;
    const bullishDisplacement = b.close > b.open;
    const bearishDisplacement = b.close < b.open;

    if (c.low > a.high && c.low - a.high >= minGap && bullishDisplacement) {
      gaps.push({
        index: i,
        time: c.time,
        direction: 'BULLISH',
        top: c.low,
        bottom: a.high,
        ce: (c.low + a.high) / 2,
        size: c.low - a.high,
        mitigated: false,
        partial: false,
        mitigatedIndex: null,
      });
    }
    if (c.high < a.low && a.low - c.high >= minGap && bearishDisplacement) {
      gaps.push({
        index: i,
        time: c.time,
        direction: 'BEARISH',
        top: a.low,
        bottom: c.high,
        ce: (a.low + c.high) / 2,
        size: a.low - c.high,
        mitigated: false,
        partial: false,
        mitigatedIndex: null,
      });
    }
  }

  for (const gap of gaps) {
    for (let j = gap.index + 1; j < candles.length; j += 1) {
      const candle = candles[j];
      if (gap.direction === 'BULLISH') {
        if (candle.low <= gap.bottom) {
          gap.mitigated = true;
          gap.partial = true;
          gap.mitigatedIndex = j;
          break;
        }
        if (candle.low <= gap.top) gap.partial = true;
      } else {
        if (candle.high >= gap.top) {
          gap.mitigated = true;
          gap.partial = true;
          gap.mitigatedIndex = j;
          break;
        }
        if (candle.high >= gap.bottom) gap.partial = true;
      }
    }
  }

  return gaps;
}

/**
 * Order blocks: the last opposing candle before the displacement leg that
 * broke structure. Zone is the full candle range (conservative).
 */
export function detectOrderBlocks(candles, structureEvents, atrSeries) {
  const blocks = [];
  for (const event of structureEvents) {
    const start = Math.max(0, event.swingIndex);
    let originIndex = null;
    for (let j = event.index - 1; j >= start; j -= 1) {
      const candle = candles[j];
      const opposing = event.direction === 'BULLISH' ? candle.close < candle.open : candle.close > candle.open;
      if (opposing) {
        originIndex = j;
        break;
      }
    }
    if (originIndex === null) continue;
    const candle = candles[originIndex];
    const block = {
      index: originIndex,
      time: candle.time,
      direction: event.direction,
      top: candle.high,
      bottom: candle.low,
      mid: (candle.high + candle.low) / 2,
      createdAt: event.index,
      mitigated: false,
      mitigatedIndex: null,
      structureLevel: event.level,
    };
    for (let j = event.index; j < candles.length; j += 1) {
      const c = candles[j];
      const breached = event.direction === 'BULLISH' ? c.close < block.bottom : c.close > block.top;
      if (breached) {
        block.mitigated = true;
        block.mitigatedIndex = j;
        break;
      }
    }
    if (!blocks.some((b) => b.index === block.index && b.direction === block.direction)) {
      blocks.push(block);
    }
  }
  return blocks;
}

/**
 * Liquidity sweeps: a wick takes a confirmed swing by at least a buffer and
 * the candle closes back inside. This is the non-repainting definition.
 */
export function detectLiquiditySweeps(candles, swings, atrSeries, lookback = 12) {
  const sweeps = [];
  for (const swing of swings) {
    const from = swing.confirmedIndex;
    const to = Math.min(candles.length - 1, from + lookback);
    for (let j = from; j <= to; j += 1) {
      const candle = candles[j];
      const atrValue = atrSeries[j] || 0;
      const buffer = Math.max(atrValue * 0.05, 0.01);
      if (swing.type === 'HIGH') {
        if (candle.high > swing.price + buffer && candle.close < swing.price) {
          sweeps.push({
            index: j,
            time: candle.time,
            direction: 'BEARISH',
            type: 'BSL',
            level: swing.price,
            swingIndex: swing.index,
            wick: candle.high - swing.price,
            reclaimed: true,
            delta: isNum(candle.delta) ? candle.delta : null,
            displacementAtr: atrValue > 0 ? Math.abs(candle.close - candle.open) / atrValue : null,
          });
          break;
        }
      } else if (candle.low < swing.price - buffer && candle.close > swing.price) {
        sweeps.push({
          index: j,
          time: candle.time,
          direction: 'BULLISH',
          type: 'SSL',
          level: swing.price,
          swingIndex: swing.index,
          wick: swing.price - candle.low,
          reclaimed: true,
          delta: isNum(candle.delta) ? candle.delta : null,
          displacementAtr: atrValue > 0 ? Math.abs(candle.close - candle.open) / atrValue : null,
        });
        break;
      }
    }
  }
  return sweeps;
}

/** Cluster equal highs/lows within an ATR-scaled tolerance. */
export function equalLevels(swings, atrValue, toleranceAtr = 0.2) {
  const tolerance = Math.max((atrValue || 0) * toleranceAtr, 0.01);
  const clusters = [];
  for (const type of ['HIGH', 'LOW']) {
    const filtered = swings.filter((s) => s.type === type);
    const used = new Set();
    for (let i = 0; i < filtered.length; i += 1) {
      if (used.has(i)) continue;
      const group = [filtered[i]];
      used.add(i);
      for (let j = i + 1; j < filtered.length; j += 1) {
        if (used.has(j)) continue;
        if (Math.abs(filtered[j].price - filtered[i].price) <= tolerance) {
          group.push(filtered[j]);
          used.add(j);
        }
      }
      if (group.length >= 2) {
        clusters.push({
          type,
          price: mean(group.map((s) => s.price)),
          count: group.length,
          indices: group.map((s) => s.index),
        });
      }
    }
  }
  return clusters.sort((a, b) => b.count - a.count);
}

/** Recent dealing range, equilibrium and premium/discount position. */
export function dealingRange(candles, lookback = 60) {
  const window = candles.slice(-lookback);
  if (!window.length) return null;
  let high = -Infinity;
  let low = Infinity;
  for (const candle of window) {
    high = Math.max(high, candle.high);
    low = Math.min(low, candle.low);
  }
  const close = window[window.length - 1].close;
  const span = high - low;
  const position = span > 0 ? clamp((close - low) / span, 0, 1) : 0.5;
  return {
    high,
    low,
    equilibrium: low + span / 2,
    position,
    premium: position > 0.5,
    discount: position < 0.5,
    extremePremium: position >= 0.85,
    extremeDiscount: position <= 0.15,
    span,
  };
}

/**
 * Range breakout / retest / false-breakout detection.
 * `lookback` bars are used as the range; the current bar is excluded.
 */
export function detectBreakouts(candles, atrSeries, lookback = 20) {
  const events = [];
  for (let i = lookback; i < candles.length; i += 1) {
    let high = -Infinity;
    let low = Infinity;
    for (let j = i - lookback; j < i; j += 1) {
      high = Math.max(high, candles[j].high);
      low = Math.min(low, candles[j].low);
    }
    const candle = candles[i];
    const atrValue = atrSeries[i] || 0;
    const buffer = Math.max(atrValue * 0.1, 0.01);
    const volume = candles[i].volume || 0;
    let avgVolume = 0;
    for (let j = i - lookback; j < i; j += 1) avgVolume += candles[j].volume || 0;
    avgVolume /= lookback;
    const rvol = avgVolume > 0 ? volume / avgVolume : null;

    if (candle.close > high + buffer) {
      events.push({
        index: i,
        time: candle.time,
        direction: 'BULLISH',
        kind: 'BREAKOUT',
        level: high,
        close: candle.close,
        rvol,
      });
    } else if (candle.close < low - buffer) {
      events.push({
        index: i,
        time: candle.time,
        direction: 'BEARISH',
        kind: 'BREAKOUT',
        level: low,
        close: candle.close,
        rvol,
      });
    } else if (candle.high > high + buffer && candle.close < high) {
      events.push({
        index: i,
        time: candle.time,
        direction: 'BEARISH',
        kind: 'FALSE_BREAKOUT',
        level: high,
        close: candle.close,
        rvol,
      });
    } else if (candle.low < low - buffer && candle.close > low) {
      events.push({
        index: i,
        time: candle.time,
        direction: 'BULLISH',
        kind: 'FALSE_BREAKOUT',
        level: low,
        close: candle.close,
        rvol,
      });
    }
  }
  return events;
}

/** Candlestick confirmation patterns (body/wick ratios, engulfing, pin). */
export function candlePatterns(candles) {
  const out = [];
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    const body = Math.abs(c.close - c.open);
    const range = c.high - c.low;
    const upperWick = c.high - Math.max(c.open, c.close);
    const lowerWick = Math.min(c.open, c.close) - c.low;
    const bullish = c.close > c.open;
    const prev = i > 0 ? candles[i - 1] : null;
    const bullishEngulfing =
      prev && prev.close < prev.open && bullish && c.close > prev.open && c.open < prev.close;
    const bearishEngulfing =
      prev && prev.close > prev.open && !bullish && c.close < prev.open && c.open > prev.close;
    out.push({
      bullish,
      body,
      range,
      bodyRatio: range > 0 ? body / range : 0,
      upperWickRatio: range > 0 ? upperWick / range : 0,
      lowerWickRatio: range > 0 ? lowerWick / range : 0,
      bullishEngulfing,
      bearishEngulfing,
      bullishPin: range > 0 && lowerWick / range >= 0.6 && body / range <= 0.35,
      bearishPin: range > 0 && upperWick / range >= 0.6 && body / range <= 0.35,
    });
  }
  return out;
}

/** Fibonacci retracement of the most recent impulse leg. */
export function fibonacciLevels(candles, swings, lookback = 40) {
  const recent = swings.filter((s) => s.index >= candles.length - lookback);
  if (recent.length < 2) return null;
  const lastHigh = [...recent].reverse().find((s) => s.type === 'HIGH');
  const lastLow = [...recent].reverse().find((s) => s.type === 'LOW');
  if (!lastHigh || !lastLow) return null;
  const bullish = lastLow.index < lastHigh.index;
  const from = bullish ? lastLow.price : lastHigh.price;
  const to = bullish ? lastHigh.price : lastLow.price;
  const span = to - from;
  const level = (ratio) => to - span * ratio;
  return {
    direction: bullish ? 'BULLISH' : 'BEARISH',
    from,
    to,
    span,
    levels: {
      '0.236': level(0.236),
      '0.382': level(0.382),
      '0.5': level(0.5),
      '0.618': level(0.618),
      '0.786': level(0.786),
    },
  };
}

/** Build the full structure snapshot used by strategies and scoring. */
export function analyzeStructure(candles, atrSeries, options = {}) {
  const {
    left = 2,
    right = 2,
    minGapAtr = 0.05,
    sweepLookback = 12,
    rangeLookback = 60,
    breakoutLookback = 20,
  } = options;

  const swings = findSwings(candles, left, right);
  const classified = classifyStructure(swings);
  const events = detectStructureEvents(candles, swings, atrSeries);
  const fvgs = detectFVGs(candles, atrSeries, minGapAtr);
  const orderBlocks = detectOrderBlocks(candles, events, atrSeries);
  const sweeps = detectLiquiditySweeps(candles, swings, atrSeries, sweepLookback);
  const last = candles.length - 1;
  const atrValue = atrSeries[last] || 0;
  const equal = equalLevels(swings, atrValue);
  const range = dealingRange(candles, rangeLookback);
  const breakouts = detectBreakouts(candles, atrSeries, breakoutLookback);
  const patterns = candlePatterns(candles);
  const fib = fibonacciLevels(candles, swings);

  return {
    swings,
    labels: classified.labels,
    trend: classified.trend,
    lastHighLabel: classified.lastHighLabel,
    lastLowLabel: classified.lastLowLabel,
    events,
    lastEvent: events.length ? events[events.length - 1] : null,
    fvgs,
    activeFvgs: fvgs.filter((gap) => !gap.mitigated).slice(-8),
    orderBlocks,
    activeOrderBlocks: orderBlocks.filter((block) => !block.mitigated).slice(-8),
    sweeps,
    lastSweep: sweeps.length ? sweeps[sweeps.length - 1] : null,
    equalLevels: equal,
    range,
    breakouts,
    lastBreakout: breakouts.length ? breakouts[breakouts.length - 1] : null,
    patterns,
    pattern: patterns[last],
    fib,
  };
}

/** Distance from price to a level in ATR units (safe for zero ATR). */
export function distanceAtr(price, level, atrValue) {
  return safeDiv(Math.abs(price - level), atrValue, null);
}
