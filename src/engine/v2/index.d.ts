export interface V2Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  buyVolume?: number;
  sellVolume?: number;
  delta?: number;
  cvd?: number;
  forming?: boolean;
}

export interface V2EvaluateInput {
  candles: V2Candle[];
  candlesByTf?: Record<string, V2Candle[]>;
  forming?: V2Candle | null;
  now?: number;
  spreadBps?: number;
  book?: unknown;
  trades?: unknown[];
  news?: unknown[];
  basisOffset?: number;
  referencePrice?: number;
}

export interface V2Result {
  action: 'BUY' | 'SELL' | 'NO_TRADE';
  signal: any | null;
  preview: any | null;
  reasons: string[];
  data: any;
  regime: any;
  mtf: any;
  score: any;
  plan?: any;
  candidates: any[];
  diagnostics?: any;
}

export interface V2Engine {
  config: any;
  evaluate(input: V2EvaluateInput): V2Result;
  reset(): void;
}

export function createConfig(overrides?: any): any;
export function createEngine(overrides?: any): V2Engine;
export function splitClosed(candles: V2Candle[], tf: string, now: number): { closed: V2Candle[]; forming: V2Candle | null };
export function applyLiveTick(input: any): { closed: V2Candle[]; forming: V2Candle | null };
export function fromGoldCandles(candles: any[], decimals?: number): V2Candle[];
export function fromBinanceKlines(klines: any[], options?: any): V2Candle[];
export function fromBinanceAggTrades(trades: any[], options?: any): any[];
export function fromBinanceDepth(depth: any, options?: any): any;
export function advanceSignal(signal: any, candle: V2Candle, now: number, config: any): any;
export function isTerminal(status: string): boolean;
export const TIMEFRAME_SECONDS: Record<string, number>;
