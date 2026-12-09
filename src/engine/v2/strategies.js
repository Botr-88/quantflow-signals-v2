/**
 * Strategy modules.
 *
 * Each module only proposes setups that fit its regime. The engine scores
 * every proposal and rejects anything that fails the hard gates. No strategy
 * is allowed to force a trade: returning an empty array is the normal case.
 */

import { clamp, isNum, mean } from './math.js';

const num = (value, fallback = null) => (isNum(value) ? value : fallback);

function directionFromTrend(regime) {
  if (regime.direction === 'UP') return 'BUY';
  if (regime.direction === 'DOWN') return 'SELL';
  if (regime.regime === 'STRONG_BULL') return 'BUY';
  if (regime.regime === 'STRONG_BEAR') return 'SELL';
  return null;
}

function recent(items, index, bars) {
  return items.filter((item) => item.index >= index - bars && item.index <= index);
}

function recentFvg(ctx, direction, bars = 12) {
  return [...ctx.structure.activeFvgs]
    .reverse()
    .find(
      (gap) =>
        gap.direction === direction &&
        gap.index >= ctx.i - bars &&
        !gap.mitigated,
    );
}

function recentOb(ctx, direction, bars = 20) {
  return [...ctx.structure.activeOrderBlocks]
    .reverse()
    .find((block) => block.direction === direction && block.createdAt >= ctx.i - bars);
}

function recentSweep(ctx, direction, bars = 4) {
  return [...ctx.structure.sweeps]
    .reverse()
    .find((sweep) => sweep.direction === direction && sweep.index >= ctx.i - bars);
}

function recentStructureEvent(ctx, direction, bars = 4) {
  return [...ctx.structure.events]
    .reverse()
    .find((event) => event.direction === direction && event.index >= ctx.i - bars);
}

function nearestSwing(ctx, type, side) {
  const swings = ctx.structure.swings.filter((s) => s.type === type);
  if (!swings.length) return null;
  if (side === 'below') {
    return [...swings].reverse().find((s) => s.price < ctx.close) || swings[0];
  }
  return [...swings].reverse().find((s) => s.price > ctx.close) || swings[swings.length - 1];
}

function stopForLong(ctx, entry, bufferAtr = 0.25) {
  const atr = ctx.atr;
  const swing = nearestSwing(ctx, 'LOW', 'below');
  const ob = recentOb(ctx, 'BULLISH');
  const candidates = [entry - atr * 1.2];
  if (swing) candidates.push(swing.price - atr * bufferAtr);
  if (ob) candidates.push(ob.bottom - atr * bufferAtr);
  // For a long, the tightest (closest to entry) valid stop is the HIGHEST price.
  return Math.max(...candidates);
}

function stopForShort(ctx, entry, bufferAtr = 0.25) {
  const atr = ctx.atr;
  const swing = nearestSwing(ctx, 'HIGH', 'above');
  const ob = recentOb(ctx, 'BEARISH');
  const candidates = [entry + atr * 1.2];
  if (swing) candidates.push(swing.price + atr * bufferAtr);
  if (ob) candidates.push(ob.top + atr * bufferAtr);
  // For a short, the tightest valid stop is the LOWEST price.
  return Math.min(...candidates);
}

function zoneAround(price, atr, widthAtr = 0.15) {
  const width = Math.max(atr * widthAtr, 0.01);
  return [price - width, price + width];
}

function bodyRatio(ctx) {
  const candle = ctx.candles[ctx.i];
  const range = candle.high - candle.low;
  return range > 0 ? Math.abs(candle.close - candle.open) / range : 0;
}

function closePosition(ctx) {
  const candle = ctx.candles[ctx.i];
  const range = candle.high - candle.low;
  return range > 0 ? (candle.close - candle.low) / range : 0.5;
}

function makeSetup(base) {
  return {
    entryType: 'MARKET',
    confluences: [],
    conflicts: [],
    meta: {},
    ...base,
  };
}

/* ------------------------------------------------------------------ */
/* 1. Trend continuation                                               */
/* ------------------------------------------------------------------ */
export function trendContinuation(ctx) {
  const { regime, mtf, ind, structure, config } = ctx;
  const direction = directionFromTrend(regime);
  if (!direction) return [];
  if (mtf.scoreFor(direction) < 50) return [];

  const atr = ctx.atr;
  const emaMid = num(ind.emaMid[ctx.i]);
  const emaSlow = num(ind.emaSlow[ctx.i]);
  const rsi = num(ind.snapshot.rsi, 50);
  const close = ctx.close;
  const candle = ctx.candles[ctx.i];
  const prev = ctx.candles[ctx.i - 1];

  const pullback =
    (emaMid !== null && Math.abs(close - emaMid) <= atr * 1.2) ||
    (emaSlow !== null && Math.abs(close - emaSlow) <= atr * 1.2) ||
    Boolean(recentFvg(ctx, direction)) ||
    (direction === 'BUY' && rsi >= 28 && rsi <= 72) ||
    (direction === 'SELL' && rsi >= 28 && rsi <= 72);

  const resumption =
    direction === 'BUY'
      ? candle.close > prev.low || ctx.structure.pattern?.bullishEngulfing
      : candle.close < prev.high || ctx.structure.pattern?.bearishEngulfing;

  if (!pullback || !resumption) return [];

  const entry = close;
  const stop = direction === 'BUY' ? stopForLong(ctx, entry) : stopForShort(ctx, entry);
  const confluences = [
    `Regime: ${regime.label}`,
    `HTF alignment ${mtf.scoreFor(direction).toFixed(0)}/100`,
    'EMA stack aligned with trade direction',
  ];
  if (structure.lastEvent?.direction === direction) {
    confluences.push(`${structure.lastEvent.kind} ${structure.lastEvent.direction.toLowerCase()}`);
  }
  if (recentFvg(ctx, direction)) confluences.push('Price interacting with an unmitigated FVG');
  if (structure.range?.discount && direction === 'BUY') confluences.push('Entry in discount half of dealing range');
  if (structure.range?.premium && direction === 'SELL') confluences.push('Entry in premium half of dealing range');

  return [
    makeSetup({
      strategy: 'trendContinuation',
      direction,
      entry,
      entryType: 'MARKET',
      zone: zoneAround(entry, atr),
      stop,
      confluences,
      conflicts: mtf.conflictFor(direction),
      meta: { rsi, emaMid, emaSlow, pullback, resumption },
    }),
  ];
}

/* ------------------------------------------------------------------ */
/* 2. Pullback entry                                                   */
/* ------------------------------------------------------------------ */
export function pullback(ctx) {
  const { regime, mtf, ind, structure } = ctx;
  const direction = directionFromTrend(regime);
  if (!direction) return [];

  const atr = ctx.atr;
  const close = ctx.close;
  const rsi = num(ind.snapshot.rsi, 50);
  const emaMid = num(ind.emaMid[ctx.i]);
  const emaSlow = num(ind.emaSlow[ctx.i]);
  const fib = structure.fib;

  if (direction === 'BUY' && (rsi < 30 || rsi > 72)) return [];
  if (direction === 'SELL' && (rsi > 70 || rsi < 28)) return [];

  const nearEma =
    (emaMid !== null && Math.abs(close - emaMid) <= atr * 1.0) ||
    (emaSlow !== null && Math.abs(close - emaSlow) <= atr * 1.0);
  let nearFib = false;
  const fibAligned =
    (direction === 'BUY' && fib?.direction === 'BULLISH') ||
    (direction === 'SELL' && fib?.direction === 'BEARISH');
  if (fibAligned) {
    const levels = Object.values(fib.levels);
    nearFib = levels.some((level) => Math.abs(close - level) <= atr * 0.7);
  }
  if (!nearEma && !nearFib) return [];

  const pattern = structure.pattern;
  const confirmed =
    direction === 'BUY'
      ? pattern?.bullishEngulfing || pattern?.bullishPin || ctx.candles[ctx.i].close > ctx.candles[ctx.i - 1].high
      : pattern?.bearishEngulfing || pattern?.bearishPin || ctx.candles[ctx.i].close < ctx.candles[ctx.i - 1].low;
  if (!confirmed) return [];

  const entry = close;
  const stop = direction === 'BUY' ? stopForLong(ctx, entry) : stopForShort(ctx, entry);
  const confluences = [
    'Pullback into dynamic support/resistance',
    `RSI ${rsi.toFixed(1)} in pullback zone`,
    'Candlestick confirmation',
  ];
  if (nearFib) confluences.push('Fibonacci retracement confluence');
  if (recentOb(ctx, direction)) confluences.push('Order block confluence');

  return [
    makeSetup({
      strategy: 'pullback',
      direction,
      entry,
      zone: zoneAround(entry, atr),
      stop,
      confluences,
      conflicts: mtf.conflictFor(direction),
      meta: { rsi, nearEma, nearFib },
    }),
  ];
}

/* ------------------------------------------------------------------ */
/* 3. Breakout and retest                                              */
/* ------------------------------------------------------------------ */
export function breakoutRetest(ctx) {
  const { regime, mtf, structure, ind } = ctx;
  if (!['BREAKOUT_WATCH', 'RANGE', 'TRANSITION', 'STRONG_BULL', 'STRONG_BEAR'].includes(regime.regime)) {
    return [];
  }
  const atr = ctx.atr;
  const close = ctx.close;
  const breakout = structure.lastBreakout;
  if (!breakout || breakout.index < ctx.i - 3) return [];

  const direction = breakout.direction === 'BULLISH' ? 'BUY' : 'SELL';
  const level = breakout.level;
  const retest =
    direction === 'BUY'
      ? close >= level - atr * 0.25 && close <= level + atr * 0.9
      : close <= level + atr * 0.25 && close >= level - atr * 0.9;
  if (!retest) return [];

  const rvol = num(ind.snapshot.rvol, 1);
  const confluences = [
    `Range ${breakout.kind.toLowerCase()} at ${level.toFixed(2)}`,
    'Price retesting the broken level',
  ];
  if (rvol >= 1.2) confluences.push(`Relative volume ${rvol.toFixed(2)}x`);
  if (mtf.scoreFor(direction) >= 55) confluences.push('HTF alignment supports continuation');

  const entry = level;
  const stop =
    direction === 'BUY'
      ? Math.min(level - atr * 0.8, stopForLong(ctx, level))
      : Math.max(level + atr * 0.8, stopForShort(ctx, level));

  return [
    makeSetup({
      strategy: 'breakoutRetest',
      direction,
      entry,
      entryType: 'LIMIT',
      zone: zoneAround(level, atr, 0.2),
      stop,
      confluences,
      conflicts: mtf.conflictFor(direction),
      meta: { level, rvol, kind: breakout.kind },
    }),
  ];
}

/* ------------------------------------------------------------------ */
/* 4. Momentum / displacement                                          */
/* ------------------------------------------------------------------ */
export function momentum(ctx) {
  const { regime, mtf, ind, structure } = ctx;
  const direction = directionFromTrend(regime);
  if (!direction) return [];

  const atr = ctx.atr;
  const candle = ctx.candles[ctx.i];
  const body = Math.abs(candle.close - candle.open);
  if (atr <= 0 || body < atr * 1.0) return [];

  const rsi = num(ind.snapshot.rsi, 50);
  const hist = num(ind.snapshot.macdHist);
  const histPrev = num(ind.macd.hist[ctx.i - 1]);
  const closePos = closePosition(ctx);
  const emaMid = num(ind.emaMid[ctx.i]);
  const extended = emaMid !== null && Math.abs(ctx.close - emaMid) > atr * 2.8;
  if (extended) return [];

  const aligned =
    direction === 'BUY'
      ? candle.close > candle.open && closePos >= 0.7 && rsi >= 52 && rsi <= 82 && (hist === null || hist >= 0)
      : candle.close < candle.open && closePos <= 0.3 && rsi <= 48 && rsi >= 18 && (hist === null || hist <= 0);
  if (!aligned) return [];
  const accelerating = hist === null || histPrev === null || (direction === 'BUY' ? hist >= histPrev : hist <= histPrev);
  if (!accelerating) return [];

  const entry = ctx.close;
  const stop = direction === 'BUY' ? Math.min(candle.low - atr * 0.2, stopForLong(ctx, entry)) : Math.max(candle.high + atr * 0.2, stopForShort(ctx, entry));
  const confluences = [
    `Displacement candle ${(body / atr).toFixed(2)}x ATR`,
    `RSI ${rsi.toFixed(1)} confirms momentum`,
  ];
  if (hist !== null) confluences.push('MACD histogram expanding');
  if (structure.lastEvent?.direction === direction) confluences.push(`${structure.lastEvent.kind} ${direction.toLowerCase()}`);

  return [
    makeSetup({
      strategy: 'momentum',
      direction,
      entry,
      zone: zoneAround(entry, atr),
      stop,
      confluences,
      conflicts: mtf.conflictFor(direction),
      meta: { bodyAtr: body / atr, rsi, closePos },
    }),
  ];
}

/* ------------------------------------------------------------------ */
/* 5. Mean reversion                                                   */
/* ------------------------------------------------------------------ */
export function meanReversion(ctx) {
  const { regime, mtf, ind, structure } = ctx;
  if (!['RANGE', 'HIGH_VOL', 'LOW_VOL', 'TRANSITION'].includes(regime.regime)) return [];
  if (Math.abs(mtf.alignment) > 40) return [];

  const atr = ctx.atr;
  const s = ind.snapshot;
  const percentB = num(s.bbPercentB, 0.5);
  const rsi = num(s.rsi, 50);
  const position = structure.range?.position ?? 0.5;

  let direction = null;
  if ((percentB <= 0.12 || rsi <= 35) && position <= 0.35) direction = 'BUY';
  if ((percentB >= 0.88 || rsi >= 65) && position >= 0.65) direction = 'SELL';
  if (!direction) return [];

  const pattern = structure.pattern;
  const candle = ctx.candles[ctx.i];
  const confirmed =
    direction === 'BUY'
      ? pattern?.bullishPin || pattern?.bullishEngulfing || candle.close > candle.open
      : pattern?.bearishPin || pattern?.bearishEngulfing || candle.close < candle.open;
  if (!confirmed) return [];

  const entry = ctx.close;
  const band = direction === 'BUY' ? num(ind.bb.lower[ctx.i]) : num(ind.bb.upper[ctx.i]);
  const stop = direction === 'BUY' ? Math.min(entry - atr * 0.8, (band ?? entry) - atr * 0.4) : Math.max(entry + atr * 0.8, (band ?? entry) + atr * 0.4);

  return [
    makeSetup({
      strategy: 'meanReversion',
      direction,
      entry,
      zone: zoneAround(entry, atr),
      stop,
      confluences: [
        `Range position ${(position * 100).toFixed(0)}%`,
        `RSI ${rsi.toFixed(1)} at an extreme`,
        `Bollinger %B ${percentB.toFixed(2)}`,
      ],
      conflicts: mtf.conflictFor(direction),
      meta: { percentB, rsi, position, targetHint: s.vwap },
    }),
  ];
}

/* ------------------------------------------------------------------ */
/* 6. Liquidity sweep reversal                                         */
/* ------------------------------------------------------------------ */
export function sweepReversal(ctx) {
  const { structure, mtf, ind } = ctx;
  const sweep = recentSweep(ctx, 'BULLISH', 8) || recentSweep(ctx, 'BEARISH', 8);
  if (!sweep) return [];
  const direction = sweep.direction === 'BULLISH' ? 'BUY' : 'SELL';
  const event = recentStructureEvent(ctx, sweep.direction, 8);
  if (!event) return [];

  const atr = ctx.atr;
  const entry = ctx.close;
  const candle = ctx.candles[ctx.i];
  const stop =
    direction === 'BUY'
      ? Math.min(candle.low - atr * 0.2, sweep.level - atr * 0.5, stopForLong(ctx, entry))
      : Math.max(candle.high + atr * 0.2, sweep.level + atr * 0.5, stopForShort(ctx, entry));

  const confluences = [
    `${sweep.type} liquidity sweep at ${sweep.level.toFixed(2)}`,
    `${event.kind} confirms the shift`,
  ];
  if (structure.range?.extremeDiscount && direction === 'BUY') confluences.push('Sweep at discount extreme');
  if (structure.range?.extremePremium && direction === 'SELL') confluences.push('Sweep at premium extreme');
  if (recentFvg(ctx, sweep.direction)) confluences.push('Unmitigated FVG above/below the sweep');
  if (sweep.delta !== null) confluences.push(`Sweep delta ${sweep.delta.toFixed(2)}`);

  return [
    makeSetup({
      strategy: 'sweepReversal',
      direction,
      entry,
      zone: zoneAround(entry, atr),
      stop,
      confluences,
      conflicts: mtf.conflictFor(direction),
      meta: { sweep, event, rsi: num(ind.snapshot.rsi) },
    }),
  ];
}

/* ------------------------------------------------------------------ */
/* 7. Range fade                                                       */
/* ------------------------------------------------------------------ */
export function range(ctx) {
  const { regime, structure, ind, mtf } = ctx;
  if (regime.regime !== 'RANGE' && regime.regime !== 'TRANSITION') return [];
  const rangeInfo = structure.range;
  if (!rangeInfo) return [];

  const atr = ctx.atr;
  const position = rangeInfo.position;
  const rsi = num(ind.snapshot.rsi, 50);
  const pattern = structure.pattern;

  let direction = null;
  if (position <= 0.25 && (rsi <= 45 || pattern?.bullishPin)) direction = 'BUY';
  if (position >= 0.75 && (rsi >= 55 || pattern?.bearishPin)) direction = 'SELL';
  if (!direction) return [];
  if (Math.abs(mtf.alignment) > 55) return [];

  const entry = ctx.close;
  const stop =
    direction === 'BUY'
      ? Math.min(rangeInfo.low - atr * 0.4, entry - atr * 1.0)
      : Math.max(rangeInfo.high + atr * 0.4, entry + atr * 1.0);

  return [
    makeSetup({
      strategy: 'range',
      direction,
      entry,
      zone: zoneAround(entry, atr),
      stop,
      confluences: [
        `Range position ${(position * 100).toFixed(0)}%`,
        `Range high ${rangeInfo.high.toFixed(2)} / low ${rangeInfo.low.toFixed(2)}`,
        direction === 'BUY' ? 'Rejection at range low' : 'Rejection at range high',
      ],
      conflicts: mtf.conflictFor(direction),
      meta: { position, rsi, targetHint: rangeInfo.equilibrium },
    }),
  ];
}

export const STRATEGY_MODULES = {
  trendContinuation,
  pullback,
  breakoutRetest,
  momentum,
  meanReversion,
  sweepReversal,
  range,
};

export function generateSetups(ctx) {
  const setups = [];
  for (const [name, module] of Object.entries(STRATEGY_MODULES)) {
    if (ctx.config.strategies[name]?.enabled === false) continue;
    try {
      const proposals = module(ctx) || [];
      for (const proposal of proposals) {
        const weight = ctx.config.strategies[name]?.weight ?? 1;
        setups.push({ ...proposal, strategyWeight: weight });
      }
    } catch (error) {
      setups.push({
        strategy: name,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return setups;
}

export { mean };
