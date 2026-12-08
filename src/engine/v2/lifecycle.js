/**
 * Signal lifecycle state machine.
 *
 * Rules:
 *  - historical fields (entry, stop, targets, confirmations) never change;
 *  - only `currentStop` and `status` evolve, and every change is appended to
 *    an immutable history log;
 *  - stop is assumed to fill before target when both are touched in the same
 *    candle (conservative backtest/live assumption);
 *  - a signal expires on time even if nothing happens.
 */

import { hashString, isNum, roundTo } from './math.js';

export const SIGNAL_STATES = Object.freeze([
  'WATCHING',
  'PENDING_CONFIRMATION',
  'CONFIRMED',
  'ENTRY_TRIGGERED',
  'ACTIVE',
  'TP1_HIT',
  'TP2_HIT',
  'TP3_HIT',
  'STOPPED',
  'INVALIDATED',
  'EXPIRED',
]);

const TERMINAL = new Set(['TP3_HIT', 'STOPPED', 'INVALIDATED', 'EXPIRED']);

const ALLOWED = {
  WATCHING: ['PENDING_CONFIRMATION', 'CONFIRMED', 'INVALIDATED', 'EXPIRED'],
  PENDING_CONFIRMATION: ['CONFIRMED', 'INVALIDATED', 'EXPIRED'],
  CONFIRMED: ['ENTRY_TRIGGERED', 'INVALIDATED', 'EXPIRED'],
  ENTRY_TRIGGERED: ['ACTIVE', 'INVALIDATED', 'EXPIRED'],
  ACTIVE: ['TP1_HIT', 'TP2_HIT', 'TP3_HIT', 'STOPPED', 'INVALIDATED', 'EXPIRED'],
  TP1_HIT: ['TP2_HIT', 'TP3_HIT', 'STOPPED', 'EXPIRED'],
  TP2_HIT: ['TP3_HIT', 'STOPPED', 'EXPIRED'],
  TP3_HIT: [],
  STOPPED: [],
  INVALIDATED: [],
  EXPIRED: [],
};

export function isTerminal(status) {
  return TERMINAL.has(status);
}

export function makeSignalId(parts) {
  return `qf_${hashString(JSON.stringify(parts))}`;
}

export function createSignal({ plan, setup, score, regime, mtf, config, candles, confirmed = true, now }) {
  const candle = candles[candles.length - 1];
  const createdAt = now ?? candle.time;
  const id = makeSignalId({
    symbol: config.symbol,
    timeframe: config.timeframe,
    direction: setup.direction,
    strategy: setup.strategy,
    bar: candle.time,
    entry: plan.entry,
  });
  const status = confirmed ? 'CONFIRMED' : 'WATCHING';
  return {
    id,
    version: 1,
    symbol: config.symbol,
    timeframe: config.timeframe,
    direction: setup.direction,
    strategy: setup.strategy,
    entryType: setup.entryType || 'MARKET',
    status,
    confirmed,
    createdAt,
    confirmedAt: confirmed ? createdAt : null,
    confirmationBarTime: candle.time,
    entry: plan.entry,
    entryZone: setup.zone ? [roundTo(setup.zone[0], 2), roundTo(setup.zone[1], 2)] : [plan.entry, plan.entry],
    stopLoss: plan.stop,
    currentStop: plan.stop,
    targets: plan.targets,
    riskDistance: plan.riskDistance,
    rr: plan.rr,
    grossRR: plan.grossRR,
    stopDistanceAtr: plan.stopDistanceAtr,
    qualityScore: score.score,
    grade: score.grade,
    calibration: null,
    regime: { regime: regime.regime, label: regime.label, confidence: regime.confidence, volatility: regime.volatility },
    mtf: { alignment: mtf.alignment, bias: mtf.bias, matrix: mtf.matrix.map((m) => ({ tf: m.tf, role: m.role, trend: m.trend, score: m.score })) },
    confluences: [...new Set(setup.confluences || [])],
    conflicts: [...new Set(setup.conflicts || [])],
    invalidation: plan.invalidation,
    expiresAt: plan.expiresAt,
    expiryBars: plan.expiryBars,
    risk: {
      units: plan.units,
      notional: plan.notional,
      riskAmount: plan.riskAmount,
      costBps: plan.costBps,
    },
    management: plan.management,
    history: [
      {
        at: createdAt,
        status,
        price: candle.close,
        reason: confirmed ? 'Closed-candle confirmation' : 'Intrabar preview (unconfirmed)',
      },
    ],
  };
}

function withHistory(signal, nextStatus, { at, price, reason }) {
  if (!ALLOWED[signal.status]?.includes(nextStatus)) {
    throw new Error(`illegal transition ${signal.status} -> ${nextStatus}`);
  }
  return {
    ...signal,
    status: nextStatus,
    version: signal.version + 1,
    confirmed: nextStatus !== 'WATCHING' && signal.confirmed,
    confirmedAt: signal.confirmedAt ?? (nextStatus === 'CONFIRMED' ? at : null),
    history: [...signal.history, { at, status: nextStatus, price, reason }],
  };
}

function hit(signal, candle) {
  const long = signal.direction === 'BUY';
  return {
    stop: long ? candle.low <= signal.currentStop : candle.high >= signal.currentStop,
    tp1: long ? candle.high >= signal.targets.tp1 : candle.low <= signal.targets.tp1,
    tp2: long ? candle.high >= signal.targets.tp2 : candle.low <= signal.targets.tp2,
    tp3: long ? candle.high >= signal.targets.tp3 : candle.low <= signal.targets.tp3,
  };
}

/**
 * Advance a signal with one closed candle.
 * Returns a new immutable signal object.
 */
export function advanceSignal(signal, candle, now, config) {
  if (isTerminal(signal.status)) return signal;
  const at = now ?? candle.time;
  const long = signal.direction === 'BUY';

  const entryExpiryStates = new Set(['WATCHING', 'PENDING_CONFIRMATION', 'CONFIRMED', 'ENTRY_TRIGGERED']);
  if (at >= signal.expiresAt && entryExpiryStates.has(signal.status)) {
    return withHistory(signal, 'EXPIRED', { at, price: candle.close, reason: 'Signal expired before entry/activation' });
  }

  if (signal.status === 'WATCHING' || signal.status === 'PENDING_CONFIRMATION') {
    const confirmedClose = long ? candle.close >= signal.entry : candle.close <= signal.entry;
    const invalidated = long ? candle.close <= signal.stopLoss : candle.close >= signal.stopLoss;
    if (invalidated) {
      return withHistory(signal, 'INVALIDATED', { at, price: candle.close, reason: 'Invalidated before confirmation' });
    }
    if (confirmedClose) {
      return withHistory(signal, 'CONFIRMED', { at, price: candle.close, reason: 'Closed-candle confirmation' });
    }
    return signal;
  }

  if (signal.status === 'CONFIRMED') {
    const entered = long ? candle.low <= signal.entryZone[1] : candle.high >= signal.entryZone[0];
    const invalidated = long ? candle.close <= signal.stopLoss : candle.close >= signal.stopLoss;
    if (invalidated) {
      return withHistory(signal, 'INVALIDATED', { at, price: candle.close, reason: 'Invalidated before entry' });
    }
    if (entered) {
      return withHistory(signal, 'ENTRY_TRIGGERED', { at, price: signal.entry, reason: 'Price entered the entry zone' });
    }
    return signal;
  }

  if (signal.status === 'ENTRY_TRIGGERED') {
    return withHistory(signal, 'ACTIVE', { at, price: candle.close, reason: 'Entry filled' });
  }

  if (signal.status === 'ACTIVE' || signal.status === 'TP1_HIT' || signal.status === 'TP2_HIT') {
    const touches = hit(signal, candle);
    const conservativeStopFirst = config.backtest?.conservativeSameBar !== false;

    if (touches.stop && (conservativeStopFirst || !touches.tp1)) {
      return withHistory(signal, 'STOPPED', { at, price: signal.currentStop, reason: 'Stop loss reached' });
    }
    if (signal.status === 'ACTIVE' && touches.tp1) {
      const next = withHistory(signal, 'TP1_HIT', { at, price: signal.targets.tp1, reason: 'TP1 reached' });
      const bePrice = next.entry;
      return {
        ...next,
        currentStop: long ? Math.max(next.currentStop, bePrice) : Math.min(next.currentStop, bePrice),
      };
    }
    if (signal.status === 'TP1_HIT' && touches.tp2) {
      return withHistory(signal, 'TP2_HIT', { at, price: signal.targets.tp2, reason: 'TP2 reached' });
    }
    if (signal.status === 'TP2_HIT' && touches.tp3) {
      return withHistory(signal, 'TP3_HIT', { at, price: signal.targets.tp3, reason: 'TP3 reached' });
    }

    // Trailing stop after the configured R multiple.
    if (signal.status === 'TP1_HIT' && signal.management) {
      const favorable = long
        ? candle.close - signal.entry
        : signal.entry - candle.close;
      const risk = signal.riskDistance || 1;
      if (favorable / risk >= signal.management.trailAfterR) {
        const trail = long
          ? candle.close - signal.management.trailDistance
          : candle.close + signal.management.trailDistance;
        const nextStop = long
          ? Math.max(signal.currentStop, trail)
          : Math.min(signal.currentStop, trail);
        if (nextStop !== signal.currentStop) {
          return {
            ...signal,
            currentStop: roundTo(nextStop, 2),
            version: signal.version + 1,
            history: [
              ...signal.history,
              { at, status: signal.status, price: candle.close, reason: `Trailing stop moved to ${roundTo(nextStop, 2)}` },
            ],
          };
        }
      }
    }
    return signal;
  }

  return signal;
}

/** Update a signal with a live price (intrabar) without changing history. */
export function previewSignal(signal, price) {
  if (!isNum(price) || isTerminal(signal.status)) return signal;
  return { ...signal, lastPrice: price };
}

export function statusLabel(status) {
  return {
    WATCHING: 'Watching',
    PENDING_CONFIRMATION: 'Pending confirmation',
    CONFIRMED: 'Confirmed',
    ENTRY_TRIGGERED: 'Entry triggered',
    ACTIVE: 'Active',
    TP1_HIT: 'TP1 reached',
    TP2_HIT: 'TP2 reached',
    TP3_HIT: 'TP3 reached',
    STOPPED: 'Stop loss',
    INVALIDATED: 'Invalidated',
    EXPIRED: 'Expired',
  }[status] || status;
}
