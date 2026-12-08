/**
 * Default configuration for the QuantFlow signal engine.
 *
 * Every threshold is explicit and overridable. Nothing here is a promise of
 * profitability: these are starting points that must be validated on
 * out-of-sample data with the included backtester before being trusted.
 */

export const TIMEFRAME_SECONDS = Object.freeze({
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
});

export const TRADING_STYLES = Object.freeze({
  scalp: {
    entry: ['1m', '5m'],
    confirm: ['15m'],
    trend: ['1h'],
    bias: ['4h'],
    cooldownBars: 3,
    expiryBars: 8,
    minRR: 1.5,
    maxStopAtr: 2.0,
    rMultiples: [1.2, 2.0, 3.0],
  },
  intraday: {
    entry: ['5m', '15m'],
    confirm: ['30m', '1h'],
    trend: ['4h'],
    bias: ['1d'],
    cooldownBars: 3,
    expiryBars: 6,
    minRR: 2.0,
    maxStopAtr: 2.5,
    rMultiples: [1.5, 2.5, 4.0],
  },
  swing: {
    entry: ['1h', '4h'],
    confirm: ['4h', '1d'],
    trend: ['1d'],
    bias: ['1d'],
    cooldownBars: 2,
    expiryBars: 5,
    minRR: 2.0,
    maxStopAtr: 3.0,
    rMultiples: [1.5, 2.5, 4.5],
  },
});

export const DEFAULT_CONFIG = Object.freeze({
  symbol: 'XAUUSD',
  timeframe: '15m',
  style: 'intraday',

  /**
   * Provisional weights supplied by the product brief. They are normalised
   * at scoring time, so they always sum to 100 even if you edit them.
   * Validate with `runWalkForward` before changing them in production.
   */
  weights: {
    trend: 20,
    structure: 20,
    momentum: 15,
    volume: 10,
    mtf: 15,
    liquidity: 10,
    riskReward: 10,
  },

  /** A signal needs this weighted score AND all hard gates below. */
  minScore: 70,
  minRR: 2.0,
  minConfluences: 3,

  /** Closed-candle confirmation is the default. Intrabar is opt-in only. */
  closedOnly: true,
  allowIntrabarPreview: true,

  /** Signal discipline. */
  cooldownBars: 3,
  expiryBars: 6,
  maxSignalsPerDay: 6,
  maxSignalsPerSession: 4,
  dedupeWindowBars: 20,

  /** Data quality gates. */
  data: {
    minBars: 80,
    maxGapMultiplier: 3,
    /** Freshness is measured from the last bar's *start*, not its close. */
    staleAfterBars: 2,
    staleAfterSeconds: 180,
    maxBasisDeviationAtr: 0.75,
    minVolumeCoverage: 0.8,
  },

  /** Cost / execution assumptions, in basis points of notional. */
  costs: {
    spreadBps: 2.0,
    commissionBps: 1.0,
    slippageBps: 1.5,
    fundingBpsPerDay: 0.0,
  },

  /** Hard rejection filters. */
  filters: {
    maxSpreadBps: 6.0,
    minBookNotional: 250000,
    maxAtrPercentile: 0.97,
    minAtrPercentile: 0.02,
    maxExtensionAtr: 3.0,
    maxRangePositionForLong: 0.88,
    minRangePositionForShort: 0.12,
    maxCandlesSinceStructure: 30,
    newsBlackoutMinutes: 30,
    sessions: null, // e.g. [['07:00','20:00']] in UTC; null = 24h
  },

  /** Risk model. */
  risk: {
    accountEquity: 10000,
    riskPct: 0.5,
    maxPositions: 2,
    leverage: 20,
    contractSize: 1,
    maxNotionalPct: 300,
    minStopDistanceAtr: 0.6,
    maxStopDistanceAtr: 2.5,
    stopBufferAtr: 0.15,
    beAtR: 1.0,
    trailAfterR: 1.5,
    trailAtrMultiple: 1.2,
    rMultiples: [1.5, 2.5, 4.0],
  },

  /** Regime thresholds. */
  regime: {
    adxTrend: 22,
    adxStrong: 30,
    efficiencyTrend: 0.32,
    efficiencyRange: 0.18,
    atrHighPercentile: 0.8,
    atrLowPercentile: 0.2,
    /** Absolute ATR as % of price; timeframe-specific, override per style. */
    atrHighPct: 0.4,
    atrLowPct: 0.02,
    bbWidthHighPercentile: 0.85,
    bbWidthLowPercentile: 0.2,
    squeezePercentile: 0.2,
    reversalDistanceAtr: 1.0,
  },

  /** Multi-timeframe layout. */
  mtf: {
    entry: ['5m', '15m'],
    confirm: ['30m', '1h'],
    trend: ['4h'],
    bias: ['1d'],
    conflictThreshold: 35,
    weights: { bias: 0.15, trend: 0.35, confirm: 0.25, entry: 0.25 },
  },

  /** Strategy toggles and per-strategy guards. */
  strategies: {
    trendContinuation: { enabled: true, weight: 1.0 },
    pullback: { enabled: true, weight: 1.0 },
    breakoutRetest: { enabled: true, weight: 1.0 },
    momentum: { enabled: true, weight: 0.9 },
    meanReversion: { enabled: true, weight: 0.8 },
    sweepReversal: { enabled: true, weight: 1.1 },
    range: { enabled: true, weight: 0.8 },
  },

  /** Indicator parameters. */
  indicators: {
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
    swingLeft: 2,
    swingRight: 2,
    structureLookback: 60,
  },

  /** Backtester defaults. */
  backtest: {
    warmupBars: 220,
    maxBars: 4000,
    step: 1,
    conservativeSameBar: true, // assume stop is hit before target if both are touched
    includeCosts: true,
    monteCarloRuns: 1000,
    seed: 42,
  },
});

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Deep-merge user config over defaults without mutating either input. */
export function mergeConfig(base, override) {
  if (!isPlainObject(override)) return structuredClone(base);
  const out = structuredClone(base);
  for (const [key, value] of Object.entries(override)) {
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = mergeConfig(out[key], value);
    } else if (value !== undefined) {
      out[key] = structuredClone(value);
    }
  }
  return out;
}

/** Build a validated config for a given trading style. */
export function createConfig(overrides = {}) {
  const style = overrides.style || DEFAULT_CONFIG.style;
  const styleDefaults = TRADING_STYLES[style] || TRADING_STYLES.intraday;
  const base = mergeConfig(DEFAULT_CONFIG, {
    style,
    cooldownBars: styleDefaults.cooldownBars,
    expiryBars: styleDefaults.expiryBars,
    minRR: styleDefaults.minRR,
    mtf: {
      entry: styleDefaults.entry,
      confirm: styleDefaults.confirm,
      trend: styleDefaults.trend,
      bias: styleDefaults.bias,
    },
    risk: {
      maxStopDistanceAtr: styleDefaults.maxStopAtr,
      rMultiples: styleDefaults.rMultiples,
    },
  });
  const config = mergeConfig(base, overrides);
  validateConfig(config);
  return config;
}

export function validateConfig(config) {
  const weightSum = Object.values(config.weights).reduce((a, b) => a + b, 0);
  if (!(weightSum > 0)) throw new Error('weights must sum to a positive number');
  if (!TIMEFRAME_SECONDS[config.timeframe]) {
    throw new Error(`unknown timeframe: ${config.timeframe}`);
  }
  if (config.minScore < 0 || config.minScore > 100) {
    throw new Error('minScore must be between 0 and 100');
  }
  if (!(config.minRR > 0)) throw new Error('minRR must be positive');
  if (config.risk.riskPct <= 0 || config.risk.riskPct > 10) {
    throw new Error('risk.riskPct must be in (0, 10]');
  }
  if (config.costs.spreadBps < 0 || config.costs.slippageBps < 0) {
    throw new Error('costs cannot be negative');
  }
  return true;
}

export function timeframeSeconds(tf) {
  const seconds = TIMEFRAME_SECONDS[tf];
  if (!seconds) throw new Error(`unknown timeframe: ${tf}`);
  return seconds;
}
