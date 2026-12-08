/**
 * @quantflow/engine
 *
 * Public API. Everything is dependency-free ESM so it can be imported by the
 * existing Vite/React front end or run under Node for research.
 */

export {
  DEFAULT_CONFIG,
  TRADING_STYLES,
  TIMEFRAME_SECONDS,
  createConfig,
  mergeConfig,
  validateConfig,
  timeframeSeconds,
} from './config.js';

export {
  clamp,
  isNum,
  mean,
  stdev,
  quantile,
  percentileRank,
  roundTo,
  linreg,
  correlation,
  efficiencyRatio,
  seededRandom,
  hashString,
  safeDiv,
  scale,
  bandScore,
  idealScore,
} from './math.js';

export {
  sma,
  ema,
  emaNullable,
  rsi,
  trueRange,
  atr,
  adx,
  bollinger,
  macd,
  vwap,
  volumeProfile,
  relativeVolume,
  realizedVolatility,
  volumeCoverage,
  computeIndicators,
} from './indicators.js';

export {
  findSwings,
  classifyStructure,
  detectStructureEvents,
  detectFVGs,
  detectOrderBlocks,
  detectLiquiditySweeps,
  equalLevels,
  dealingRange,
  detectBreakouts,
  candlePatterns,
  fibonacciLevels,
  analyzeStructure,
  distanceAtr,
} from './structure.js';

export { detectRegime, detectDivergence, REGIME_LABELS } from './regime.js';

export { resampleCandles, closedBars, timeframeTrend, analyzeMtf } from './mtf.js';

export {
  trendContinuation,
  pullback,
  breakoutRetest,
  momentum,
  meanReversion,
  sweepReversal,
  range,
  STRATEGY_MODULES,
  generateSetups,
} from './strategies.js';

export { scoreSetup, gradeForScore, COMPONENT_WEIGHTS } from './scoring.js';

export { buildTradePlan } from './risk.js';

export {
  SIGNAL_STATES,
  isTerminal,
  makeSignalId,
  createSignal,
  advanceSignal,
  previewSignal,
  statusLabel,
} from './lifecycle.js';

export { createEngine, inspectData } from './engine.js';

export {
  parseBarDate,
  fromForexcomBars,
  fromGoldCandles,
  fromBinanceKlines,
  fromBinanceAggTrades,
  fromBinanceDepth,
  splitClosed,
  applyLiveTick,
  tradesToCandles,
  estimateBasis,
} from './adapters.js';

export {
  runBacktest,
  computeMetrics,
  runWalkForward,
  monteCarlo,
  sensitivity,
} from './backtest.js';

export { legacyEvaluate, createLegacyEngine } from './legacy.js';
