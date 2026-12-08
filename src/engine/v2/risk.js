/**
 * Trade planning: structure-based stop, ATR buffer, scaled targets, net R:R
 * after costs, position size, expiry and invalidation rules.
 */

import { clamp, isNum, roundTo } from './math.js';
import { TIMEFRAME_SECONDS } from './config.js';

function costBps(config, includeFunding = false) {
  const c = config.costs;
  return (
    c.spreadBps +
    c.commissionBps * 2 +
    c.slippageBps * 2 +
    (includeFunding ? c.fundingBpsPerDay : 0)
  );
}

function nearestStructureTarget(ctx, direction) {
  const { structure, close } = ctx;
  const candidates = [];
  for (const swing of structure.swings) {
    if (direction === 'BUY' && swing.type === 'HIGH' && swing.price > close) candidates.push(swing.price);
    if (direction === 'SELL' && swing.type === 'LOW' && swing.price < close) candidates.push(swing.price);
  }
  for (const level of structure.equalLevels) {
    if (direction === 'BUY' && level.type === 'HIGH' && level.price > close) candidates.push(level.price);
    if (direction === 'SELL' && level.type === 'LOW' && level.price < close) candidates.push(level.price);
  }
  if (structure.range) {
    if (direction === 'BUY') candidates.push(structure.range.high);
    else candidates.push(structure.range.low);
  }
  const filtered = candidates.filter((price) => (direction === 'BUY' ? price > close : price < close));
  if (!filtered.length) return null;
  return direction === 'BUY' ? Math.min(...filtered) : Math.max(...filtered);
}

export function buildTradePlan(setup, ctx) {
  const { config, atr } = ctx;
  const direction = setup.direction;
  const sign = direction === 'BUY' ? 1 : -1;
  const reasons = [];
  let valid = true;

  const entry = isNum(setup.entry) ? setup.entry : ctx.close;
  let stop = isNum(setup.stop) ? setup.stop : null;
  if (stop === null) {
    stop = entry - sign * atr * 1.2;
    reasons.push('Stop derived from ATR because no structure stop was supplied');
  }

  // Enforce correct side.
  if (direction === 'BUY' && stop >= entry) {
    stop = entry - atr * 1.2;
    reasons.push('Stop was on the wrong side; reset to 1.2 ATR');
  }
  if (direction === 'SELL' && stop <= entry) {
    stop = entry + atr * 1.2;
    reasons.push('Stop was on the wrong side; reset to 1.2 ATR');
  }

  let stopDistance = Math.abs(entry - stop);
  const minDistance = atr * config.risk.minStopDistanceAtr;
  const maxDistance = atr * config.risk.maxStopDistanceAtr;
  if (stopDistance < minDistance) {
    stopDistance = minDistance;
    stop = entry - sign * stopDistance;
    reasons.push(`Stop widened to minimum ${config.risk.minStopDistanceAtr} ATR`);
  }
  if (stopDistance > maxDistance) {
    valid = false;
    reasons.push(`Stop distance ${(stopDistance / atr).toFixed(2)} ATR exceeds max ${config.risk.maxStopDistanceAtr} ATR`);
  }

  const stopDistanceAtr = atr > 0 ? stopDistance / atr : null;
  const costPrice = (entry * costBps(config)) / 10000;
  const netRisk = stopDistance + costPrice;

  const rMultiples = config.risk.rMultiples;
  let tp1 = entry + sign * stopDistance * rMultiples[0];
  let tp2 = entry + sign * stopDistance * rMultiples[1];
  let tp3 = entry + sign * stopDistance * rMultiples[2];

  // Respect a nearby structural target for TP1 if it still gives >= 1.2R.
  const structural = nearestStructureTarget(ctx, direction);
  if (structural !== null) {
    const structuralR = Math.abs(structural - entry) / stopDistance;
    if (structuralR >= 1.2 && structuralR <= rMultiples[2] * 1.5) {
      if (structuralR < rMultiples[1]) {
        tp1 = structural;
        reasons.push(`TP1 capped at nearest structure (${structuralR.toFixed(2)}R)`);
      } else if (structuralR < rMultiples[2]) {
        tp2 = structural;
        reasons.push(`TP2 capped at nearest structure (${structuralR.toFixed(2)}R)`);
      } else {
        tp3 = structural;
        reasons.push(`TP3 aligned with structural liquidity (${structuralR.toFixed(2)}R)`);
      }
    }
  }

  // Guarantee ordering and minimum distances.
  const minTp1 = entry + sign * stopDistance * 1.2;
  if (direction === 'BUY') {
    tp1 = Math.max(tp1, minTp1);
    tp2 = Math.max(tp2, tp1 + stopDistance * 0.5);
    tp3 = Math.max(tp3, tp2 + stopDistance * 0.5);
  } else {
    tp1 = Math.min(tp1, minTp1);
    tp2 = Math.min(tp2, tp1 - stopDistance * 0.5);
    tp3 = Math.min(tp3, tp2 - stopDistance * 0.5);
  }

  const grossReward = Math.abs(tp2 - entry);
  const netReward = grossReward - costPrice;
  const rr = netRisk > 0 ? netReward / netRisk : 0;
  const grossRR = stopDistance > 0 ? grossReward / stopDistance : 0;

  const equity = config.risk.accountEquity;
  const riskAmount = (equity * config.risk.riskPct) / 100;
  const contractSize = config.risk.contractSize || 1;
  let units = stopDistance > 0 ? riskAmount / (stopDistance * contractSize) : 0;
  let notional = units * entry * contractSize;
  const maxNotional = (equity * config.risk.maxNotionalPct) / 100;
  if (notional > maxNotional) {
    notional = maxNotional;
    units = notional / (entry * contractSize);
    reasons.push('Position size capped by max notional exposure');
  }
  if (config.risk.leverage > 0 && notional > equity * config.risk.leverage) {
    notional = equity * config.risk.leverage;
    units = notional / (entry * contractSize);
    reasons.push('Position size capped by leverage');
  }

  const expiryBars = config.expiryBars;
  const tfSeconds = TIMEFRAME_SECONDS[config.timeframe];
  const expiresAt = (ctx.candles[ctx.i]?.time || 0) + expiryBars * tfSeconds;

  const invalidation = [
    `Close beyond stop ${roundTo(stop, 2)}`,
    `Momentum flip: MACD histogram crosses against the trade`,
    `Structure invalidated by an opposing ${direction === 'BUY' ? 'CHoCH bearish' : 'CHoCH bullish'} on the entry timeframe`,
    `Data stale for more than ${config.data.staleAfterSeconds}s`,
  ];
  if (setup.strategy === 'breakoutRetest') {
    invalidation.push(`Close back inside the broken range (${roundTo(setup.meta?.level, 2)})`);
  }

  return {
    valid,
    reasons,
    direction,
    entry: roundTo(entry, 2),
    stop: roundTo(stop, 2),
    targets: { tp1: roundTo(tp1, 2), tp2: roundTo(tp2, 2), tp3: roundTo(tp3, 2) },
    riskDistance: roundTo(stopDistance, 2),
    stopDistanceAtr: isNum(stopDistanceAtr) ? Number(stopDistanceAtr.toFixed(2)) : null,
    grossRR: Number(grossRR.toFixed(2)),
    rr: Number(rr.toFixed(2)),
    costBps: Number(costBps(config).toFixed(2)),
    costPerUnit: roundTo(costPrice, 2),
    units: Number(units.toFixed(4)),
    notional: roundTo(notional, 2),
    riskAmount: roundTo(riskAmount, 2),
    expiryBars,
    expiresAt,
    management: {
      beAtR: config.risk.beAtR,
      bePrice: roundTo(entry + sign * stopDistance * config.risk.beAtR, 2),
      trailAfterR: config.risk.trailAfterR,
      trailDistance: roundTo(atr * config.risk.trailAtrMultiple, 2),
    },
    invalidation,
  };
}
