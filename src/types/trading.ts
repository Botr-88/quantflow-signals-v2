export type AssetSymbol = 'XAUUSD';
export type Timeframe = '1m' | '5m' | '15m' | '1H' | '4H';
export type VolatilityRegime = 'HIGH' | 'NORMAL' | 'LOW';
export type SignalDirection = 'BUY' | 'SELL';
export type SignalStatus = 'ACTIVE' | 'BE_SECURED' | 'TP1_HIT' | 'TP2_HIT' | 'STOPPED';

export interface Candle {
  time: number; // Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  buyVolume: number;
  sellVolume: number;
  delta: number;
  cvd: number;
}

export interface VwapPoint {
  time: number;
  vwap: number;
  upper1: number;
  lower1: number;
  upper2: number;
  lower2: number;
}

export interface VolumeProfileBin {
  price: number;
  totalVolume: number;
  buyVolume: number;
  sellVolume: number;
  isValueArea: boolean;
  isPoc: boolean;
}

export interface VolumeProfile {
  vah: number;
  val: number;
  poc: number;
  bins: VolumeProfileBin[];
}

export interface GexProfile {
  callWall: number;
  putWall: number;
  gammaFlip: number;
  netGexBillions: number;
  regime: 'POSITIVE_GEX' | 'NEGATIVE_GEX';
  dealerBehavior: string;
}

export interface LiquidityLevel {
  id: string;
  type: 'BSL' | 'SSL';
  price: number;
  time: number;
  swept: boolean;
  sweepTime?: number;
  label: string;
}

export interface FairValueGap {
  id: string;
  direction: 'BULLISH' | 'BEARISH';
  top: number;
  bottom: number;
  ce: number; // Consequent Encroachment (50% midpoint)
  startTime: number;
  mitigated: boolean;
}

export interface DeltaDivergence {
  time: number;
  price: number;
  type: 'BULLISH_ABSORPTION' | 'BEARISH_EXHAUSTION';
  deltaValue: number;
  description: string;
}

export interface DeepchartLevel {
  price: number;
  bidLiquidity: number;
  askLiquidity: number;
  intensity: number; // 0..1 heatmap intensity
  tag?: string;
}

export interface VolatilityMetrics {
  atr: number;
  atrPercent: number;
  dailyRangePercent: number;
  regime: VolatilityRegime;
  adaptations: {
    stopLossRule: string;
    targetRule: string;
    tradeFrequency: string;
    timingRule: string;
    positionSizeMultiplier: number;
  };
}

export interface AdaptabilityPillars {
  volatility: {
    score: number;
    status: string;
    detail: string;
  };
  marketStructure: {
    bias: 'BULLISH' | 'BEARISH' | 'RANGING';
    lastEvent: string;
    detail: string;
  };
  liquidityConditions: {
    depth: 'THIN' | 'BALANCED' | 'THICK';
    nearestPool: string;
    detail: string;
  };
  marketMood: {
    sentiment: 'FEAR / EXPANSION' | 'GREED / SQUEEZE' | 'BALANCED / CHOP';
    cvdTrend: string;
    detail: string;
  };
  riskExposure: {
    riskPerTrade: string;
    maxConcurrent: number;
    beTrigger: string;
  };
}

export interface TradingSignal {
  id: string;
  symbol: AssetSymbol;
  timeframe: Timeframe;
  direction: SignalDirection;
  timestamp: number;
  triggerTime: number; // Matches candle time for chart marker
  entry: number;
  breakeven: number;
  breakevenTrigger: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  riskReward: number;
  confidence: number; // 0-100
  volatilityRegime: VolatilityRegime;
  gexRegime: 'POSITIVE_GEX' | 'NEGATIVE_GEX';
  confluences: string[];
  thesis: string;
  status: SignalStatus;
  author: string;
  isLiveEngine?: boolean;
  isPreview?: boolean;
}

export interface ConfirmationItem {
  layer: string;
  met: boolean;
  detail: string;
}

export interface SignalEvaluation {
  signal: TradingSignal | null;
  score: number;
  requiredScore: number;
  bias: SignalDirection | 'NEUTRAL';
  checklist: ConfirmationItem[];
}

export interface ChartOverlays {
  vwap: boolean;
  vwapBands: boolean;
  volumeProfile: boolean;
  gexLevels: boolean;
  ictLiquidity: boolean;
  deltaDivergence: boolean;
  deepchartHeatmap: boolean;
  signalLevels: boolean;
}
