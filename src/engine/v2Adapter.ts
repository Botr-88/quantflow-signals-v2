import { createEngine, splitClosed } from './v2/index';
import type { V2Candle, V2Result } from './v2/index';
import {
  AssetSymbol,
  Candle,
  ConfirmationItem,
  SignalEvaluation,
  SignalStatus,
  Timeframe,
  TradingSignal,
  VolatilityRegime,
} from '../types/trading';

const API_TF: Record<Timeframe, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1H': '1h',
  '4H': '4h',
};

const HIGHER: Record<string, string[]> = {
  '1m': ['5m', '15m', '1h'],
  '5m': ['15m', '1h', '4h'],
  '15m': ['1h', '4h', '1d'],
  '1h': ['4h', '1d'],
  '4h': ['1d'],
};

const engines = new Map<string, ReturnType<typeof createEngine>>();

function engineFor(timeframe: Timeframe) {
  const apiTf = API_TF[timeframe];
  const cached = engines.get(apiTf);
  if (cached) return cached;
  const higher = HIGHER[apiTf] || [];
  const confirm = higher.length ? [higher[0]] : [apiTf];
  const trend = higher.length > 1 ? [higher[higher.length - 2]] : confirm;
  const bias = higher.length ? [higher[higher.length - 1]] : [apiTf];
  const style = apiTf === '1m' || apiTf === '5m' ? 'scalp' : apiTf === '15m' || apiTf === '1h' ? 'intraday' : 'swing';
  const engine = createEngine({
    timeframe: apiTf,
    style,
    minScore: 55,
    minRR: 1.3,
    minConfluences: 1,
    cooldownBars: 2,
    mtf: { entry: [apiTf], confirm, trend, bias, conflictThreshold: 60 },
    risk: { minStopDistanceAtr: 0.3, maxStopDistanceAtr: 4 },
    data: { minBars: 80 },
  });
  engines.set(apiTf, engine);
  return engine;
}

function mapStatus(status: string): SignalStatus {
  switch (status) {
    case 'TP1_HIT':
      return 'TP1_HIT';
    case 'TP2_HIT':
    case 'TP3_HIT':
      return 'TP2_HIT';
    case 'STOPPED':
    case 'INVALIDATED':
    case 'EXPIRED':
      return 'STOPPED';
    case 'BE_SECURED':
      return 'BE_SECURED';
    default:
      return 'ACTIVE';
  }
}

function mapSignal(
  raw: any,
  context: {
    symbol: AssetSymbol;
    timeframe: Timeframe;
    forcedRegime?: VolatilityRegime;
    gexRegime: 'POSITIVE_GEX' | 'NEGATIVE_GEX';
  },
): TradingSignal {
  const direction = raw.direction as 'BUY' | 'SELL';
  const risk = Math.abs(raw.entry - raw.stopLoss);
  const breakevenTrigger = raw.management?.bePrice ?? (direction === 'BUY' ? raw.entry + risk : raw.entry - risk);
  const confluences = (raw.confluences || []).slice(0, 7);
  const regimeLabel = raw.regime?.label || raw.regime?.regime || 'UNKNOWN';
  const mtf = raw.mtf?.alignment;
  const thesis = [
    `${direction} ${context.symbol} ${context.timeframe} · ${raw.strategy}`,
    `Regime ${regimeLabel}${mtf !== undefined ? ` · MTF ${Number(mtf).toFixed(1)}` : ''} · score ${Number(raw.qualityScore).toFixed(1)} (${raw.grade})`,
    `Entry ${raw.entry} · SL ${raw.stopLoss} · TP1 ${raw.targets.tp1} / TP2 ${raw.targets.tp2} / TP3 ${raw.targets.tp3} · R:R ${raw.rr}`,
    confluences.length ? `Confluences: ${confluences.join(' · ')}` : '',
    raw.invalidation?.length ? `Invalidation: ${raw.invalidation[0]}` : '',
  ].filter(Boolean).join('. ');

  return {
    id: raw.id,
    symbol: context.symbol,
    timeframe: context.timeframe,
    direction,
    timestamp: Date.now(),
    triggerTime: raw.confirmationBarTime,
    entry: raw.entry,
    breakeven: raw.entry,
    breakevenTrigger,
    stopLoss: raw.stopLoss,
    tp1: raw.targets.tp1,
    tp2: raw.targets.tp2,
    tp3: raw.targets.tp3,
    riskReward: raw.rr,
    confidence: Math.round(raw.qualityScore),
    volatilityRegime: context.forcedRegime || raw.regime?.volatility || 'NORMAL',
    gexRegime: context.gexRegime,
    confluences: [
      ...confluences,
      `Regime: ${regimeLabel}`,
      ...(mtf !== undefined ? [`MTF alignment: ${Number(mtf).toFixed(1)}`] : []),
    ].slice(0, 9),
    thesis,
    status: mapStatus(raw.status),
    author: 'QuantFlow v2 Engine',
    isLiveEngine: true,
  };
}

function mapPreview(raw: any, context: {
  symbol: AssetSymbol;
  timeframe: Timeframe;
  forcedRegime?: VolatilityRegime;
  gexRegime: 'POSITIVE_GEX' | 'NEGATIVE_GEX';
}): TradingSignal {
  const direction = raw.direction as 'BUY' | 'SELL';
  const plan = raw.plan;
  const score = Number(raw.score?.score ?? 0);
  return {
    id: `preview-${context.symbol}-${context.timeframe}-${raw.strategy}-${Math.floor(Date.now() / 1000)}`,
    symbol: context.symbol,
    timeframe: context.timeframe,
    direction,
    timestamp: Date.now(),
    triggerTime: Math.floor(Date.now() / 1000),
    entry: plan.entry,
    breakeven: plan.entry,
    breakevenTrigger: plan.management?.bePrice ?? plan.entry,
    stopLoss: plan.stop,
    tp1: plan.targets.tp1,
    tp2: plan.targets.tp2,
    tp3: plan.targets.tp3,
    riskReward: plan.rr,
    confidence: Math.round(score),
    volatilityRegime: context.forcedRegime || 'NORMAL',
    gexRegime: context.gexRegime,
    confluences: [...(raw.setup?.confluences || []), 'INTRABAR PREVIEW — not confirmed'],
    thesis: `${direction} ${context.symbol} ${context.timeframe} · PREVIEW (${raw.strategy}) · score ${score.toFixed(1)}. ${raw.warning || 'Unconfirmed until the candle closes.'}`,
    status: 'ACTIVE',
    author: 'QuantFlow v2 Preview',
    isLiveEngine: true,
    isPreview: true,
  };
}

function buildChecklist(raw: V2Result): ConfirmationItem[] {
  const checklist: ConfirmationItem[] = [];
  for (const gate of raw.score?.gates || []) {
    checklist.push({
      layer: gate.name,
      met: Boolean(gate.passed),
      detail: gate.detail,
    });
  }
  for (const [name, value] of Object.entries(raw.score?.breakdown || {})) {
    checklist.push({
      layer: `score · ${name}`,
      met: Number(value) >= 60,
      detail: `${Number(value).toFixed(0)}/100`,
    });
  }
  for (const candidate of (raw.candidates || []).slice(0, 6)) {
    checklist.push({
      layer: `${candidate.strategy} ${candidate.direction}`,
      met: Boolean(candidate.passed),
      detail: `score ${Number(candidate.score).toFixed(1)}/100 · R:R ${candidate.rr}${
        candidate.rejections?.length ? ` · ${candidate.rejections.join('; ')}` : ''
      }`,
    });
  }
  if (raw.preview) {
    checklist.push({
      layer: 'intrabar preview (unconfirmed)',
      met: false,
      detail: `${raw.preview.direction} ${raw.preview.strategy} · score ${Number(raw.preview.score?.score || 0).toFixed(1)}`,
    });
  }
  if (!checklist.length) {
    for (const reason of (raw.reasons || []).slice(0, 6)) {
      checklist.push({ layer: 'gate', met: false, detail: reason });
    }
  }
  return checklist;
}

export interface V2Evaluation {
  evaluation: SignalEvaluation;
  signal: TradingSignal | null;
  preview: TradingSignal | null;
  raw: V2Result;
}

export function evaluateV2(input: {
  symbol: AssetSymbol;
  timeframe: Timeframe;
  candles: Candle[];
  forcedRegime?: VolatilityRegime;
  gexRegime: 'POSITIVE_GEX' | 'NEGATIVE_GEX';
  book?: unknown;
  spreadBps?: number;
}): V2Evaluation {
  const { symbol, timeframe, candles, forcedRegime, gexRegime, book, spreadBps = 2 } = input;
  const engine = engineFor(timeframe);
  const apiTf = API_TF[timeframe];
  const now = Math.floor(Date.now() / 1000);
  const { closed, forming } = splitClosed(candles as V2Candle[], apiTf, now);
  const raw = engine.evaluate({
    candles: closed,
    forming,
    candlesByTf: { [apiTf]: candles as V2Candle[] },
    now,
    spreadBps,
    book,
    basisOffset: 0,
  });

  const signal = raw.signal
    ? mapSignal(raw.signal, { symbol, timeframe, forcedRegime, gexRegime })
    : null;
  const preview = raw.preview && !raw.signal
    ? mapPreview(raw.preview, { symbol, timeframe, forcedRegime, gexRegime })
    : null;

  const score = Number(raw.score?.score ?? raw.candidates?.[0]?.score ?? 0);
  const evaluation: SignalEvaluation = {
    signal: signal || preview,
    score,
    requiredScore: 55,
    bias: raw.action !== 'NO_TRADE' ? (raw.action as 'BUY' | 'SELL') : raw.preview?.direction || 'NEUTRAL',
    checklist: buildChecklist(raw),
  };

  return { evaluation, signal, preview, raw };
}
