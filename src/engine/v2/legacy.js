/**
 * Reconstruction of the *deployed* QuantFlow scoring logic, for fair
 * before/after comparison only.
 *
 * This is not the production source. It mirrors the five binary layers found
 * in the deployed bundle (VWAP/Value, ICT sweep, orderflow divergence, FVG,
 * GEX proxy) and the same "3 of 4 + confirmation" rule. It intentionally keeps
 * the old weaknesses: equal-weight counting, no MTF gate, no cooldown, no
 * data-quality gate, fixed 2R target.
 */

import { computeIndicators } from './indicators.js';
import { analyzeStructure } from './structure.js';
import { percentileRank } from './math.js';

export function legacyEvaluate({ candles, config }) {
  const ind = computeIndicators(candles, config.indicators);
  const structure = analyzeStructure(candles, ind.atr, config.indicators);
  const i = candles.length - 1;
  const s = ind.snapshot;
  const close = s.close;
  const atr = s.atr;
  const reasons = [];
  const layers = { value: null, sweep: null, flow: null, fvg: null, gex: null };

  const val = s.profile?.val;
  const vah = s.profile?.vah;
  const poc = s.profile?.poc;
  const vwap = s.vwap;

  let bull = 0;
  let bear = 0;

  // Layer 1: VWAP / value area (same conditions as the deployed fS).
  if (val !== null && vah !== null && vwap !== null) {
    if (close >= vwap || close <= val * 1.003) {
      bull += 1;
      layers.value = 'BULL';
      reasons.push('Price above VWAP or at VAL support');
    }
    if (close < vwap || close >= vah * 0.997) {
      bear += 1;
      layers.value = 'BEAR';
      reasons.push('Price below VWAP or at VAH rejection');
    }
  }

  // Layer 2: liquidity sweep in the last 6 bars.
  const sweep = [...structure.sweeps].reverse().find((item) => item.index >= i - 6);
  if (sweep?.type === 'SSL') {
    bull += 1;
    layers.sweep = 'BULL';
    reasons.push('SSL sweep & reclaim');
  } else if (sweep?.type === 'BSL') {
    bear += 1;
    layers.sweep = 'BEAR';
    reasons.push('BSL sweep & rejection');
  }

  // Layer 3: orderflow delta divergence proxy.
  const recent = candles.slice(Math.max(0, i - 2), i + 1);
  const deltaSum = recent.reduce((acc, candle) => acc + (candle.delta || 0), 0);
  const lastDelta = candles[i].delta || 0;
  if (deltaSum > 0 && lastDelta > 0) {
    bull += 1;
    layers.flow = 'BULL';
    reasons.push('Positive delta absorption');
  } else if (deltaSum < 0 && lastDelta < 0) {
    bear += 1;
    layers.flow = 'BEAR';
    reasons.push('Negative delta exhaustion');
  }

  // Layer 4: unmitigated FVG in the last 12 bars.
  const fvg = [...structure.activeFvgs].reverse().find((gap) => gap.index >= i - 12);
  if (fvg?.direction === 'BULLISH') {
    bull += 1;
    layers.fvg = 'BULL';
    reasons.push('Bullish FVG open');
  } else if (fvg?.direction === 'BEARISH') {
    bear += 1;
    layers.fvg = 'BEAR';
    reasons.push('Bearish FVG open');
  }

  // Layer 5: GEX proxy (positive gamma pins, negative gamma expands).
  const atrRank = percentileRank(ind.atrHistory, atr);
  if (atrRank !== null && poc !== null) {
    if (atrRank < 0.5 && close > poc) {
      bull += 1;
      layers.gex = 'BULL';
      reasons.push('Positive-gamma proxy above POC');
    } else if (atrRank >= 0.5 && close < s.emaMid) {
      bear += 1;
      layers.gex = 'BEAR';
      reasons.push('Negative-gamma proxy below EMA21');
    }
  }

  const direction = bull >= bear ? 'BUY' : 'SELL';
  const score = Math.max(bull, bear);
  const margin = Math.abs(bull - bear);
  const confirmation = direction === 'BUY' ? layers.sweep === 'BULL' || layers.flow === 'BULL' : layers.sweep === 'BEAR' || layers.flow === 'BEAR';
  const required = 3;

  if (score < required || margin < 1 || !confirmation) {
    return {
      action: 'NO_TRADE',
      score,
      direction,
      layers,
      reasons: [
        ...reasons,
        score < required ? `only ${score}/${required} layers` : null,
        margin < 1 ? 'no directional margin' : null,
        !confirmation ? 'no sweep/flow confirmation' : null,
      ].filter(Boolean),
    };
  }

  const entry = close;
  const risk = atr * 1.2;
  const sign = direction === 'BUY' ? 1 : -1;
  return {
    action: direction,
    score,
    direction,
    layers,
    reasons,
    entry,
    stop: entry - sign * risk,
    targets: {
      tp1: entry + sign * risk * 2,
      tp2: entry + sign * risk * 3,
      tp3: entry + sign * risk * 4,
    },
    rr: 2,
  };
}

/** Adapter so the shared backtester can run the legacy logic. */
export function createLegacyEngine(config) {
  let lastBar = null;
  return {
    config,
    reset() {
      lastBar = null;
    },
    evaluate(input) {
      const candles = input.candles;
      if (!candles.length) return { action: 'NO_TRADE', signal: null, reasons: ['no candles'] };
      const candle = candles[candles.length - 1];
      const result = legacyEvaluate({ candles, config });
      if (result.action === 'NO_TRADE') {
        return { action: 'NO_TRADE', signal: null, reasons: result.reasons };
      }
      lastBar = candle.time;
      const signal = {
        id: `legacy_${candle.time}_${result.direction}`,
        symbol: config.symbol,
        timeframe: config.timeframe,
        direction: result.direction,
        strategy: 'legacy_5_layer',
        entryType: 'MARKET',
        status: 'CONFIRMED',
        entry: result.entry,
        stopLoss: result.stop,
        targets: result.targets,
        rr: result.rr,
        expiryBars: config.expiryBars,
        qualityScore: result.score * 20,
        grade: 'LEGACY',
        regime: { regime: 'LEGACY' },
        confluences: result.reasons,
        history: [{ at: candle.time, status: 'CONFIRMED', price: candle.close, reason: 'legacy reconstruction' }],
      };
      return { action: result.action, signal, reasons: [] };
    },
  };
}
