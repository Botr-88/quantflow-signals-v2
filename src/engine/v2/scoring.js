/**
 * Signal quality scoring.
 *
 * The score is an *evidence score*, not a win probability. It is only allowed
 * to be presented as a probability after an out-of-sample calibration model
 * has been fitted and stored (see `calibration` in the signal output).
 */

import { bandScore, clamp, idealScore, isNum, mean, scale } from './math.js';

const COMPONENT_WEIGHTS = ['trend', 'structure', 'momentum', 'volume', 'mtf', 'liquidity', 'riskReward'];

function signFor(direction) {
  return direction === 'BUY' ? 1 : -1;
}

function componentTrend(setup, ctx) {
  const s = ctx.ind.snapshot;
  const sign = signFor(setup.direction);
  let score = 0;
  let weight = 0;

  const emaFast = s.emaFast;
  const emaMid = s.emaMid;
  const emaSlow = s.emaSlow;
  if (isNum(emaFast) && isNum(emaMid) && isNum(emaSlow)) {
    const stack = emaFast > emaMid && emaMid > emaSlow ? 1 : emaFast < emaMid && emaMid < emaSlow ? -1 : 0;
    score += ((stack * sign) + 1) * 20; // 0..40
    weight += 40;
  }

  if (isNum(s.emaTrend)) {
    score += (s.close > s.emaTrend ? sign > 0 : sign < 0) ? 20 : 0;
    weight += 20;
  }

  if (isNum(s.adx)) {
    const diAligned = sign > 0 ? s.plusDI > s.minusDI : s.minusDI > s.plusDI;
    const adxQuality = scale(s.adx, 12, 35) / 100;
    score += adxQuality * 25 * (diAligned ? 1 : 0.15);
    weight += 25;
  }

  if (isNum(s.slopeSlow)) {
    const aligned = s.slopeSlow * sign > 0;
    score += aligned ? 15 * clamp(Math.abs(s.slopeSlow) / 0.6, 0, 1) : 0;
    weight += 15;
  }

  return weight > 0 ? clamp((score / weight) * 100, 0, 100) : 50;
}

function componentStructure(setup, ctx) {
  const { structure } = ctx;
  const sign = signFor(setup.direction);
  let score = 0;
  let weight = 0;

  if (structure.trend === 'BULLISH' || structure.trend === 'BEARISH') {
    const aligned = (structure.trend === 'BULLISH' && sign > 0) || (structure.trend === 'BEARISH' && sign < 0);
    score += aligned ? 30 : 0;
    weight += 30;
  }

  if (structure.lastEvent) {
    const aligned = structure.lastEvent.direction === setup.direction;
    const kindBonus = structure.lastEvent.kind === 'BOS' ? 1 : structure.lastEvent.kind === 'MSS' ? 1.1 : 1;
    score += aligned ? 25 * kindBonus : 0;
    weight += 25;
  }

  if (structure.range) {
    const { position } = structure.range;
    if (setup.direction === 'BUY') {
      score += (1 - position) * 25;
    } else {
      score += position * 25;
    }
    weight += 25;
  }

  const alignedFvg = structure.activeFvgs.some((gap) => gap.direction === setup.direction);
  const alignedOb = structure.activeOrderBlocks.some((block) => block.direction === setup.direction);
  if (alignedFvg || alignedOb) {
    score += (alignedFvg ? 10 : 0) + (alignedOb ? 10 : 0);
    weight += 20;
  }

  return weight > 0 ? clamp((score / weight) * 100, 0, 100) : 50;
}

function componentMomentum(setup, ctx) {
  const s = ctx.ind.snapshot;
  const sign = signFor(setup.direction);
  const rsi = s.rsi;
  let score = 0;
  let weight = 0;

  if (isNum(rsi)) {
    const ideal = sign > 0 ? 60 : 40;
    score += idealScore(rsi, ideal, 35);
    weight += 35;
  }

  if (isNum(s.macdHist)) {
    const histPrev = ctx.ind.macd.hist[ctx.i - 1];
    const aligned = s.macdHist * sign > 0;
    const expanding = isNum(histPrev) ? Math.abs(s.macdHist) >= Math.abs(histPrev) : true;
    score += (aligned ? 30 : 0) + (aligned && expanding ? 10 : 0);
    weight += 40;
  }

  const candle = ctx.candles[ctx.i];
  const range = candle.high - candle.low;
  if (range > 0) {
    const body = Math.abs(candle.close - candle.open) / range;
    const directionAligned = (candle.close > candle.open) === (sign > 0);
    score += body * 25 * (directionAligned ? 1 : 0.25);
    weight += 25;
  }

  const divergence = ctx.regime.divergence;
  if (sign > 0 && divergence?.bearish) score *= 0.65;
  if (sign < 0 && divergence?.bullish) score *= 0.65;

  return weight > 0 ? clamp((score / weight) * 100, 0, 100) : 50;
}

function componentVolume(setup, ctx) {
  const s = ctx.ind.snapshot;
  const sign = signFor(setup.direction);
  let score = 0;
  let weight = 0;

  if (isNum(s.rvol)) {
    score += bandScore(s.rvol, 0.7, 2.0) * 0.5;
    weight += 50;
  }

  const candle = ctx.candles[ctx.i];
  if (isNum(candle.delta)) {
    score += (candle.delta * sign > 0 ? 25 : 0);
    weight += 25;
  }

  const recent = ctx.candles.slice(Math.max(0, ctx.i - 4), ctx.i + 1);
  const deltas = recent.map((c) => c.delta).filter(isNum);
  if (deltas.length >= 3) {
    const slope = mean(deltas.slice(-2)) - mean(deltas.slice(0, -2));
    score += slope * sign > 0 ? 25 : 0;
    weight += 25;
  }

  if (ctx.ind.volumeCoverage < ctx.config.data.minVolumeCoverage) {
    return 50; // do not reward synthetic / missing volume
  }

  return weight > 0 ? clamp((score / weight) * 100, 0, 100) : 50;
}

function componentLiquidity(setup, ctx) {
  const { structure } = ctx;
  const sign = signFor(setup.direction);
  let score = 0;
  let weight = 0;

  const sweep = [...structure.sweeps].reverse().find((s) => s.direction === setup.direction && s.index >= ctx.i - 6);
  if (sweep) {
    score += 30;
    weight += 30;
  }

  const fvg = structure.activeFvgs.find((gap) => gap.direction === setup.direction);
  if (fvg) {
    score += 20;
    weight += 20;
  }

  const ob = structure.activeOrderBlocks.find((block) => block.direction === setup.direction);
  if (ob) {
    score += 20;
    weight += 20;
  }

  const equal = structure.equalLevels.filter((level) => (sign > 0 ? level.type === 'HIGH' : level.type === 'LOW'));
  if (equal.length) {
    score += 15;
    weight += 15;
  }

  const range = structure.range;
  if (range) {
    const room = sign > 0 ? range.high - ctx.close : ctx.close - range.low;
    const roomAtr = ctx.atr > 0 ? room / ctx.atr : 0;
    score += bandScore(roomAtr, 0.4, 3.0) * 0.15;
    weight += 15;
  }

  return weight > 0 ? clamp((score / weight) * 100, 0, 100) : 50;
}

function componentRiskReward(plan, ctx) {
  if (!plan || !isNum(plan.rr)) return 0;
  const target = ctx.config.minRR;
  if (plan.rr < target) return clamp((plan.rr / target) * 45, 0, 45);
  return clamp(50 + ((plan.rr - target) / 2) * 50, 50, 100);
}

export function scoreSetup(setup, plan, ctx) {
  const direction = setup.direction;
  const breakdown = {
    trend: componentTrend(setup, ctx),
    structure: componentStructure(setup, ctx),
    momentum: componentMomentum(setup, ctx),
    volume: componentVolume(setup, ctx),
    mtf: ctx.mtf.scoreFor(direction),
    liquidity: componentLiquidity(setup, ctx),
    riskReward: componentRiskReward(plan, ctx),
  };

  const weights = ctx.config.weights;
  let weightSum = 0;
  let weighted = 0;
  const available = [];
  for (const key of COMPONENT_WEIGHTS) {
    const weight = weights[key] ?? 0;
    if (weight <= 0) continue;
    weightSum += weight;
    weighted += breakdown[key] * weight;
    available.push(key);
  }
  let score = weightSum > 0 ? weighted / weightSum : 0;

  const penalties = [];
  const s = ctx.ind.snapshot;
  const emaMid = s.emaMid;
  if (isNum(emaMid) && ctx.atr > 0) {
    const extension = Math.abs(ctx.close - emaMid) / ctx.atr;
    if (extension > ctx.config.filters.maxExtensionAtr) {
      score -= 10;
      penalties.push(`Overextended ${extension.toFixed(1)} ATR from EMA21`);
    }
  }
  if (setup.conflicts?.length) {
    score -= 10;
    penalties.push(...setup.conflicts);
  }
  if (ctx.ind.volumeCoverage < ctx.config.data.minVolumeCoverage) {
    score -= 5;
    penalties.push('Volume coverage below threshold');
  }
  if (ctx.regime.regime === 'HIGH_VOL' && plan && plan.rr < ctx.config.minRR + 0.5) {
    score -= 5;
    penalties.push('High volatility requires a larger R:R buffer');
  }

  score = clamp(score, 0, 100);
  const grade =
    score >= 90 ? 'EXCEPTIONAL' : score >= 80 ? 'STRONG' : score >= 70 ? 'MODERATE' : score >= 60 ? 'WATCHLIST' : 'NO_TRADE';

  const gates = [];
  const gate = (name, passed, detail) => gates.push({ name, passed, detail });

  gate('score', score >= ctx.config.minScore, `${score.toFixed(1)} >= ${ctx.config.minScore}`);
  gate('riskReward', Boolean(plan && plan.rr >= ctx.config.minRR), `${plan?.rr?.toFixed(2) ?? 'n/a'} >= ${ctx.config.minRR}`);
  const uniqueConfluences = [...new Set(setup.confluences || [])];
  gate('confluences', uniqueConfluences.length >= ctx.config.minConfluences, `${uniqueConfluences.length} >= ${ctx.config.minConfluences}`);

  const isCounterTrend = ['sweepReversal', 'meanReversion', 'range'].includes(setup.strategy);
  if (!isCounterTrend) {
    gate('htfConflict', !(setup.conflicts?.length), setup.conflicts?.join('; ') || 'aligned');
  } else {
    gate('htfConflict', true, 'counter-trend strategy allowed');
  }

  if (plan) {
    gate('planValid', plan.valid, plan.reasons?.join('; ') || 'valid');
    gate('stopDistance', plan.stopDistanceAtr >= ctx.config.risk.minStopDistanceAtr && plan.stopDistanceAtr <= ctx.config.risk.maxStopDistanceAtr,
      `${plan.stopDistanceAtr.toFixed(2)} ATR within [${ctx.config.risk.minStopDistanceAtr}, ${ctx.config.risk.maxStopDistanceAtr}]`);
    gate('expiry', plan.expiryBars > 0, `${plan.expiryBars} bars`);
  } else {
    gate('planValid', false, 'no trade plan');
    gate('stopDistance', false, 'no trade plan');
  }

  const atrRank = ctx.regime.metrics.atrRank;
  if (isNum(atrRank)) {
    gate('volatility', atrRank <= ctx.config.filters.maxAtrPercentile && atrRank >= ctx.config.filters.minAtrPercentile,
      `ATR percentile ${(atrRank * 100).toFixed(0)}`);
  }

  const passed = gates.every((g) => g.passed);
  const rejections = gates.filter((g) => !g.passed).map((g) => `${g.name}: ${g.detail}`);

  return {
    score,
    grade,
    breakdown,
    penalties,
    gates,
    passed,
    rejections,
    coverage: available.length / COMPONENT_WEIGHTS.length,
  };
}

export function gradeForScore(score) {
  if (score >= 90) return 'EXCEPTIONAL';
  if (score >= 80) return 'STRONG';
  if (score >= 70) return 'MODERATE';
  if (score >= 60) return 'WATCHLIST';
  return 'NO_TRADE';
}

export { COMPONENT_WEIGHTS };
