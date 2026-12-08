/**
 * Event-driven backtester.
 *
 * Causality contract:
 *  - signals are evaluated on candles[0..i] only;
 *  - fills happen on candle i+1 (never the signal bar);
 *  - stop is assumed to fill before target when both are touched in one bar;
 *  - costs are charged on entry and every exit.
 *
 * The backtester is intentionally conservative. It is a validation tool, not
 * a marketing generator: synthetic-data results prove mechanics, not edge.
 */

import { clamp, isNum, mean, percentileRank, seededRandom, stdev } from './math.js';
import { TIMEFRAME_SECONDS } from './config.js';
import { createEngine } from './engine.js';

function applySlippage(price, direction, isEntry, costs) {
  const bps = (costs.slippageBps + costs.spreadBps / 2) / 10000;
  const sign = isEntry ? (direction === 'BUY' ? 1 : -1) : direction === 'BUY' ? -1 : 1;
  return price * (1 + sign * bps);
}

function costPerUnit(price, costs) {
  return (price * costs.commissionBps) / 10000;
}

function implicitCostPerUnit(price, costs) {
  return (price * (costs.slippageBps + costs.spreadBps / 2)) / 10000;
}

function closePosition(position, price, time, reason, costs) {
  const sign = position.direction === 'BUY' ? 1 : -1;
  const exitPrice = applySlippage(price, position.direction, false, costs);
  const gross = (exitPrice - position.entry) * sign * position.remaining;
  const exitCost = costPerUnit(exitPrice, costs) * position.remaining;
  const implicitCost = implicitCostPerUnit(exitPrice, costs) * position.remaining;
  const pnl = gross - exitCost;
  return {
    pnl,
    exitPrice,
    exitCost,
    implicitCost,
    exitTime: time,
    reason,
    remaining: position.remaining,
  };
}

function finalizeTrade(position, exit, initialRisk, config) {
  // Every exit (including the final one) is added to realizedPnl before this
  // function is called. Do not add exit.pnl again.
  const totalPnl = position.realizedPnl;
  const totalCosts = position.entryCost + position.exitCost + position.implicitCost;
  return {
    id: position.signal.id,
    symbol: position.signal.symbol,
    timeframe: config.timeframe,
    direction: position.direction,
    strategy: position.signal.strategy,
    regime: position.signal.regime?.regime || null,
    qualityScore: position.signal.qualityScore,
    grade: position.signal.grade,
    entryTime: position.entryTime,
    exitTime: exit.exitTime,
    entry: position.entry,
    exit: exit.exitPrice,
    stop: position.initialStop,
    units: position.units,
    exitQty: exit.remaining,
    initialRisk: position.initialRisk,
    riskDistance: position.units > 0 ? position.initialRisk / position.units : null,
    targets: position.targets,
    barsHeld: Math.max(1, Math.round((exit.exitTime - position.entryTime) / TIMEFRAME_SECONDS[config.timeframe])),
    rMultiple: initialRisk > 0 ? totalPnl / initialRisk : 0,
    pnl: totalPnl,
    pnlPct: (totalPnl / config.risk.accountEquity) * 100,
    costs: totalCosts,
    maeR: position.initialRisk > 0 ? position.mae / initialRisk : 0,
    mfeR: position.initialRisk > 0 ? position.mfe / initialRisk : 0,
    exitReason: exit.reason,
    partials: position.partials,
  };
}

/**
 * Run one backtest.
 * @param {object} options
 * @param {Array} options.candles entry-timeframe candles
 * @param {object} [options.candlesByTf] optional HTF candles
 * @param {object} options.config engine config
 * @param {number} [options.maxBars]
 * @param {number} [options.warmupBars]
 * @param {number} [options.step]
 */
export function runBacktest(options) {
  const config = options.config;
  const engine = options.engine || createEngine(config);
  engine.reset();
  const allCandles = options.candles.slice().sort((a, b) => a.time - b.time);
  const maxBars = options.maxBars ?? config.backtest.maxBars;
  const candles = allCandles.slice(-maxBars);
  const warmupBars = Math.min(options.warmupBars ?? config.backtest.warmupBars, Math.max(30, candles.length - 10));
  const step = Math.max(1, options.step ?? config.backtest.step);
  const tf = TIMEFRAME_SECONDS[config.timeframe];
  const costs = config.costs;

  const trades = [];
  let equity = config.risk.accountEquity;
  const equityCurve = [{ time: candles[0]?.time ?? 0, equity }];
  let position = null;
  let pending = null;
  let lastExitTime = null;

  const openTrade = (signal, fillPrice, fillTime, barIndex) => {
    const riskAmount = (equity * config.risk.riskPct) / 100;
    const stopDistance = Math.abs(fillPrice - signal.stopLoss);
    if (!(stopDistance > 0)) return null;
    const units = riskAmount / stopDistance;
    const entryPrice = applySlippage(fillPrice, signal.direction, true, costs);
    const entryCost = costPerUnit(entryPrice, costs) * units;
    return {
      signal,
      direction: signal.direction,
      entry: entryPrice,
      entryTime: fillTime,
      entryBar: barIndex,
      initialStop: signal.stopLoss,
      currentStop: signal.stopLoss,
      targets: signal.targets,
      units,
      remaining: units,
      realizedPnl: 0,
      entryCost,
      implicitCost: implicitCostPerUnit(entryPrice, costs) * units,
      exitCost: 0,
      initialRisk: riskAmount,
      partials: [],
      mae: 0,
      mfe: 0,
      beSecured: false,
      trailArmed: false,
    };
  };

  const managePosition = (bar, barIndex) => {
    if (!position) return;
    const long = position.direction === 'BUY';
    const adverse = long ? position.entry - bar.low : bar.high - position.entry;
    const favorable = long ? bar.high - position.entry : position.entry - bar.low;
    position.mae = Math.min(position.mae, -Math.abs(adverse));
    position.mfe = Math.max(position.mfe, favorable);

    const stopHit = long ? bar.low <= position.currentStop : bar.high >= position.currentStop;
    const tp1Hit = long ? bar.high >= position.targets.tp1 : bar.low <= position.targets.tp1;
    const tp2Hit = long ? bar.high >= position.targets.tp2 : bar.low <= position.targets.tp2;
    const tp3Hit = long ? bar.high >= position.targets.tp3 : bar.low <= position.targets.tp3;

    if (stopHit) {
      const exit = closePosition(position, position.currentStop, bar.time, position.beSecured ? 'BE_STOP' : 'STOP', costs);
      position.exitCost += exit.exitCost;
      position.implicitCost += exit.implicitCost;
      position.realizedPnl += exit.pnl;
      position.remaining = 0;
      trades.push(finalizeTrade(position, exit, position.initialRisk, config));
      equity += position.realizedPnl;
      equityCurve.push({ time: bar.time, equity });
      lastExitTime = bar.time;
      position = null;
      return;
    }

    // Scale out: 50% at TP1, 30% at TP2, 20% at TP3.
    if (tp1Hit && position.remaining > 0) {
      const qty = position.units * 0.5;
      const exit = closePosition({ ...position, remaining: qty }, position.targets.tp1, bar.time, 'TP1', costs);
      position.realizedPnl += exit.pnl;
      position.exitCost += exit.exitCost;
      position.implicitCost += exit.implicitCost;
      position.remaining -= qty;
      position.partials.push({ price: position.targets.tp1, qty, reason: 'TP1' });
      position.currentStop = position.entry;
      position.beSecured = true;
    }
    if (tp2Hit && position.remaining > 0) {
      const qty = position.units * 0.3;
      const exit = closePosition({ ...position, remaining: qty }, position.targets.tp2, bar.time, 'TP2', costs);
      position.realizedPnl += exit.pnl;
      position.exitCost += exit.exitCost;
      position.implicitCost += exit.implicitCost;
      position.remaining -= qty;
      position.partials.push({ price: position.targets.tp2, qty, reason: 'TP2' });
    }
    if (tp3Hit && position.remaining > 0) {
      const qty = position.remaining;
      const exit = closePosition({ ...position, remaining: qty }, position.targets.tp3, bar.time, 'TP3', costs);
      position.realizedPnl += exit.pnl;
      position.exitCost += exit.exitCost;
      position.implicitCost += exit.implicitCost;
      position.remaining = 0;
      position.partials.push({ price: position.targets.tp3, qty, reason: 'TP3' });
      trades.push(finalizeTrade(position, exit, position.initialRisk, config));
      equity += position.realizedPnl;
      equityCurve.push({ time: bar.time, equity });
      lastExitTime = bar.time;
      position = null;
      return;
    }

    // Signal expiry only cancels an unfilled entry (handled in the pending
    // block). Once filled, the position is managed to stop/target, not cut by
    // the entry-expiry clock.
  };

  for (let i = warmupBars; i < candles.length - 1; i += 1) {
    const bar = candles[i];

    // Fill a pending signal on this bar.
    if (pending && !position) {
      const signal = pending.signal;
      const long = signal.direction === 'BUY';
      const isMarket = signal.entryType === 'MARKET';
      const limit = signal.entry;
      const fillable = isMarket || (long ? bar.low <= limit : bar.high >= limit);
      if (fillable) {
        // Market orders fill at the next open; limits fill at the limit unless
        // the open already gapped to a better price.
        const fillPrice = isMarket
          ? bar.open
          : long
            ? Math.min(bar.open, limit)
            : Math.max(bar.open, limit);
        position = openTrade(signal, fillPrice, bar.time, i);
        pending = null;
      } else if (i - pending.signalBar >= signal.expiryBars) {
        pending = null;
      }
    }

    if (position) managePosition(bar, i);

    if (!position && !pending && i % step === 0) {
      const result = engine.evaluate({
        candles: candles.slice(0, i + 1),
        candlesByTf: options.candlesByTf,
        now: bar.time + tf,
        spreadBps: options.spreadBps ?? config.costs.spreadBps,
        book: options.book,
        news: options.news,
      });
      if (result.action !== 'NO_TRADE' && result.signal) {
        pending = { signal: result.signal, signalBar: i };
      }
    }
  }

  // Close any open position at the last close.
  if (position) {
    const last = candles[candles.length - 1];
    const exit = closePosition(position, last.close, last.time, 'EOD', costs);
    position.realizedPnl += exit.pnl;
    position.exitCost += exit.exitCost;
    position.remaining = 0;
    trades.push(finalizeTrade(position, exit, position.initialRisk, config));
    equity += position.realizedPnl;
    equityCurve.push({ time: last.time, equity });
  }

  return {
    trades,
    equityCurve,
    metrics: computeMetrics(trades, equityCurve, config, candles),
    config,
    engine,
  };
}

export function computeMetrics(trades, equityCurve, config, candles = []) {
  const startingEquity = config.risk.accountEquity;
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const grossProfit = wins.reduce((acc, t) => acc + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((acc, t) => acc + t.pnl, 0));
  const netProfit = trades.reduce((acc, t) => acc + t.pnl, 0);
  const rMultiples = trades.map((t) => t.rMultiple);

  let peak = startingEquity;
  let maxDrawdown = 0;
  let maxDrawdownPct = 0;
  for (const point of equityCurve) {
    peak = Math.max(peak, point.equity);
    const dd = peak - point.equity;
    if (dd > maxDrawdown) {
      maxDrawdown = dd;
      maxDrawdownPct = peak > 0 ? dd / peak : 0;
    }
  }

  let consecutiveLosses = 0;
  let worstLossStreak = 0;
  for (const trade of trades) {
    if (trade.pnl <= 0) {
      consecutiveLosses += 1;
      worstLossStreak = Math.max(worstLossStreak, consecutiveLosses);
    } else {
      consecutiveLosses = 0;
    }
  }

  const daily = new Map();
  for (const trade of trades) {
    const day = Math.floor(trade.exitTime / 86400);
    daily.set(day, (daily.get(day) || 0) + trade.pnl);
  }
  const dailyReturns = [];
  let running = startingEquity;
  for (const [, pnl] of [...daily.entries()].sort((a, b) => a[0] - b[0])) {
    dailyReturns.push(pnl / running);
    running += pnl;
  }
  const dailyMean = mean(dailyReturns);
  const dailySd = stdev(dailyReturns);
  const downside = dailyReturns.filter((r) => r < 0);
  const downsideSd = stdev(downside);
  const sharpe = dailySd && dailySd > 0 ? (dailyMean / dailySd) * Math.sqrt(252) : null;
  const sortino = downsideSd && downsideSd > 0 ? (dailyMean / downsideSd) * Math.sqrt(252) : null;

  const days = candles.length ? Math.max(1, (candles[candles.length - 1].time - candles[0].time) / 86400) : 1;

  const group = (key) => {
    const map = new Map();
    for (const trade of trades) {
      const value = trade[key] || 'unknown';
      const bucket = map.get(value) || { trades: 0, wins: 0, pnl: 0, rSum: 0 };
      bucket.trades += 1;
      bucket.wins += trade.pnl > 0 ? 1 : 0;
      bucket.pnl += trade.pnl;
      bucket.rSum += trade.rMultiple;
      map.set(value, bucket);
    }
    return Object.fromEntries(
      [...map.entries()].map(([keyName, bucket]) => [
        keyName,
        {
          trades: bucket.trades,
          winRate: bucket.trades ? bucket.wins / bucket.trades : 0,
          netPnl: bucket.pnl,
          avgR: bucket.trades ? bucket.rSum / bucket.trades : 0,
        },
      ]),
    );
  };

  return {
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length ? wins.length / trades.length : null,
    netProfit,
    netReturnPct: (netProfit / startingEquity) * 100,
    grossProfit,
    grossLoss,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : null,
    expectancyR: rMultiples.length ? mean(rMultiples) : null,
    avgWin: wins.length ? mean(wins.map((t) => t.pnl)) : null,
    avgLoss: losses.length ? mean(losses.map((t) => t.pnl)) : null,
    maxDrawdown,
    maxDrawdownPct,
    sharpe,
    sortino,
    worstLossStreak,
    avgBarsHeld: trades.length ? mean(trades.map((t) => t.barsHeld)) : null,
    signalFrequencyPerDay: trades.length / days,
    totalCosts: trades.reduce((acc, t) => acc + t.costs, 0),
    finalEquity: startingEquity + netProfit,
    byRegime: group('regime'),
    byStrategy: group('strategy'),
    byTimeframe: group('timeframe'),
    byDirection: group('direction'),
    startingEquity,
  };
}

/**
 * Chronological train / validation / test split with a small parameter grid.
 * The test segment is touched once, after selection.
 */
export function runWalkForward(options) {
  const { candles, baseConfig, grid = [], trainRatio = 0.5, validateRatio = 0.25 } = options;
  const total = candles.length;
  const trainEnd = Math.floor(total * trainRatio);
  const validateEnd = Math.floor(total * (trainRatio + validateRatio));
  const train = candles.slice(0, trainEnd);
  const validate = candles.slice(trainEnd, validateEnd);
  const test = candles.slice(validateEnd);

  const results = [];
  for (const overrides of grid) {
    const config = { ...baseConfig, ...overrides, weights: { ...baseConfig.weights, ...(overrides.weights || {}) } };
    const trainResult = runBacktest({ candles: train, config, maxBars: train.length, warmupBars: Math.min(120, train.length - 10) });
    const validateResult = runBacktest({ candles: validate, config, maxBars: validate.length, warmupBars: Math.min(120, validate.length - 10) });
    results.push({
      overrides,
      config,
      train: trainResult.metrics,
      validate: validateResult.metrics,
      score: (validateResult.metrics.expectancyR || 0) * Math.sqrt(Math.max(1, validateResult.metrics.trades)),
    });
  }

  results.sort((a, b) => b.score - a.score);
  const best = results[0];
  const testResult = best
    ? runBacktest({ candles: test, config: best.config, maxBars: test.length, warmupBars: Math.min(120, test.length - 10) })
    : null;

  return {
    folds: results.map((r) => ({
      overrides: r.overrides,
      train: r.train,
      validate: r.validate,
      selectionScore: r.score,
    })),
    best: best?.overrides ?? null,
    test: testResult?.metrics ?? null,
    note: 'Test metrics are reported once. Do not re-tune on them.',
  };
}

/** Bootstrap Monte Carlo over trade R multiples. */
export function monteCarlo({ trades, config, runs = 1000, seed = 42 }) {
  const rMultiples = trades.map((t) => t.rMultiple);
  if (!rMultiples.length) {
    return { runs: 0, note: 'No trades to resample' };
  }
  const random = seededRandom(seed);
  const startingEquity = config.risk.accountEquity;
  const riskPerTrade = (startingEquity * config.risk.riskPct) / 100;
  const finals = [];
  const drawdowns = [];
  let profitable = 0;

  for (let run = 0; run < runs; run += 1) {
    let equity = startingEquity;
    let peak = startingEquity;
    let maxDd = 0;
    for (let i = 0; i < rMultiples.length; i += 1) {
      const r = rMultiples[Math.floor(random() * rMultiples.length)];
      equity += r * riskPerTrade;
      peak = Math.max(peak, equity);
      maxDd = Math.max(maxDd, (peak - equity) / peak);
    }
    finals.push(equity);
    drawdowns.push(maxDd);
    if (equity > startingEquity) profitable += 1;
  }

  finals.sort((a, b) => a - b);
  drawdowns.sort((a, b) => a - b);
  const pick = (arr, q) => arr[clamp(Math.floor(q * (arr.length - 1)), 0, arr.length - 1)];

  return {
    runs,
    finalEquity: {
      p5: pick(finals, 0.05),
      p50: pick(finals, 0.5),
      p95: pick(finals, 0.95),
    },
    maxDrawdown: {
      p5: pick(drawdowns, 0.05),
      p50: pick(drawdowns, 0.5),
      p95: pick(drawdowns, 0.95),
    },
    probabilityOfProfit: profitable / runs,
    note: 'Bootstrap assumes i.i.d. trade outcomes. It is a stress test, not a forecast.',
  };
}

/** Simple parameter sensitivity: report metrics for each value. */
export function sensitivity({ candles, baseConfig, parameter, values }) {
  return values.map((value) => {
    const config = structuredClone(baseConfig);
    const parts = parameter.split('.');
    let target = config;
    for (let i = 0; i < parts.length - 1; i += 1) target = target[parts[i]];
    target[parts[parts.length - 1]] = value;
    const result = runBacktest({ candles, config, maxBars: candles.length, warmupBars: Math.min(150, candles.length - 10) });
    return { value, metrics: result.metrics };
  });
}

export { percentileRank };
