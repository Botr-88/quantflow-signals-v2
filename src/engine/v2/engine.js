/**
 * QuantFlow signal engine — orchestration layer.
 *
 * Pipeline:
 *   validate data -> indicators -> structure -> regime -> MTF -> strategies
 *   -> trade plan -> weighted score -> hard gates -> lifecycle signal
 *
 * The engine returns NO_TRADE far more often than a trade. That is a feature.
 */

import { createConfig, timeframeSeconds } from './config.js';
import { isNum } from './math.js';
import { computeIndicators } from './indicators.js';
import { analyzeStructure } from './structure.js';
import { detectRegime } from './regime.js';
import { analyzeMtf } from './mtf.js';
import { generateSetups } from './strategies.js';
import { buildTradePlan } from './risk.js';
import { scoreSetup } from './scoring.js';
import { createSignal, isTerminal } from './lifecycle.js';

function normalizeCandles(candles) {
  if (!Array.isArray(candles)) return [];
  const byTime = new Map();
  for (const candle of candles) {
    if (!candle || !isNum(candle.time) || !isNum(candle.open) || !isNum(candle.high) || !isNum(candle.low) || !isNum(candle.close)) {
      continue;
    }
    if (candle.high < candle.low) continue;
    byTime.set(candle.time, {
      ...candle,
      volume: isNum(candle.volume) ? candle.volume : 0,
      buyVolume: isNum(candle.buyVolume) ? candle.buyVolume : 0,
      sellVolume: isNum(candle.sellVolume) ? candle.sellVolume : 0,
      delta: isNum(candle.delta) ? candle.delta : 0,
      cvd: isNum(candle.cvd) ? candle.cvd : 0,
    });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

function isWeekendGap(previousTime, nextTime) {
  const previousDay = Math.floor(previousTime / 86400);
  const nextDay = Math.floor(nextTime / 86400);
  for (let day = previousDay + 1; day < nextDay; day += 1) {
    const weekday = new Date(day * 86400000).getUTCDay();
    if (weekday === 6) return true;
  }
  return false;
}

export function inspectData(candles, config, now) {
  const tf = timeframeSeconds(config.timeframe);
  const reasons = [];
  let gaps = 0;
  let recentGaps = 0;
  let worstGap = 0;
  const recentWindow = 20;
  for (let i = 1; i < candles.length; i += 1) {
    const gap = candles[i].time - candles[i - 1].time;
    if (gap > tf * config.data.maxGapMultiplier && !isWeekendGap(candles[i - 1].time, candles[i].time)) {
      gaps += 1;
      if (i >= candles.length - recentWindow) recentGaps += 1;
      worstGap = Math.max(worstGap, gap);
    }
  }
  const last = candles[candles.length - 1];
  const lastCloseTime = last ? last.time + tf : null;
  // Measure freshness from the last bar's start. A 15m bar that started 13
  // minutes ago is current; a 1m bar that started 10 minutes ago is stale.
  const ageSeconds = last ? Math.max(0, now - last.time) : null;
  const maxAgeSeconds = Math.max(tf * config.data.staleAfterBars, config.data.staleAfterSeconds);
  const volumeCoverage = candles.length
    ? candles.filter((c) => c.volume > 0).length / candles.length
    : 0;

  if (candles.length < config.data.minBars) {
    reasons.push(`Insufficient history: ${candles.length}/${config.data.minBars} bars`);
  }
  if (ageSeconds !== null && ageSeconds > maxAgeSeconds) {
    reasons.push(`Stale data: last bar started ${Math.round(ageSeconds)}s ago (limit ${maxAgeSeconds}s)`);
  }
  if (recentGaps > 0) {
    reasons.push(`Detected ${recentGaps} recent gap(s) in the last ${recentWindow} bars; worst ${Math.round(worstGap / tf)} bars`);
  }
  if (volumeCoverage < config.data.minVolumeCoverage) {
    reasons.push(`Volume coverage ${(volumeCoverage * 100).toFixed(0)}% below ${(config.data.minVolumeCoverage * 100).toFixed(0)}%`);
  }

  return {
    ok: reasons.length === 0,
    reasons,
    bars: candles.length,
    lastBarTime: last?.time ?? null,
    lastCloseTime,
    ageSeconds,
    maxAgeSeconds,
    gaps,
    recentGaps,
    worstGap,
    volumeCoverage,
  };
}

function inSession(now, sessions) {
  if (!sessions || !sessions.length) return true;
  const date = new Date(now * 1000);
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  return sessions.some(([start, end]) => {
    const [sh, sm] = start.split(':').map(Number);
    const [eh, em] = end.split(':').map(Number);
    const startMinutes = sh * 60 + sm;
    const endMinutes = eh * 60 + em;
    if (endMinutes >= startMinutes) return minutes >= startMinutes && minutes <= endMinutes;
    return minutes >= startMinutes || minutes <= endMinutes;
  });
}

function bookNotional(book) {
  if (!book) return null;
  if (Array.isArray(book.levels)) {
    return book.levels.reduce((acc, level) => {
      const price = level.price || 0;
      const size = (level.bidLiquidity || 0) + (level.askLiquidity || 0);
      return acc + price * size;
    }, 0);
  }
  if (Array.isArray(book.bids) && Array.isArray(book.asks)) {
    return [...book.bids, ...book.asks].reduce((acc, [price, qty]) => acc + Number(price) * Number(qty), 0);
  }
  return null;
}

function newsBlackout(news, now, minutes) {
  if (!Array.isArray(news) || !news.length) return null;
  const windowSeconds = minutes * 60;
  for (const event of news) {
    if (!isNum(event.time)) continue;
    if (event.impact && event.impact !== 'HIGH') continue;
    if (Math.abs(now - event.time) <= windowSeconds) {
      return `High-impact event "${event.title || event.name || 'economic release'}" within ${minutes} minutes`;
    }
  }
  return null;
}

function dedupeCandidates(candidates) {
  const byKey = new Map();
  for (const candidate of candidates) {
    if (candidate.error) continue;
    const key = `${candidate.setup.strategy}:${candidate.setup.direction}`;
    const existing = byKey.get(key);
    if (!existing || candidate.score.score > existing.score.score) byKey.set(key, candidate);
  }
  return [...byKey.values()].sort((a, b) => b.score.score - a.score.score);
}

export function createEngine(overrides = {}) {
  const config = createConfig(overrides);
  let lastSignal = null;
  let lastSignalBarTime = null;
  let lastDirection = null;
  const dailyCounts = new Map();

  function reset() {
    lastSignal = null;
    lastSignalBarTime = null;
    lastDirection = null;
    dailyCounts.clear();
  }

  function buildContext({ candles, candlesByTf, now, spreadBps, trades, book }) {
    const indicators = computeIndicators(candles, config.indicators);
    const structure = analyzeStructure(candles, indicators.atr, {
      left: config.indicators.swingLeft,
      right: config.indicators.swingRight,
      minGapAtr: 0.05,
      sweepLookback: 12,
      rangeLookback: config.indicators.structureLookback,
      breakoutLookback: 20,
    });
    const regime = detectRegime({ candles, indicators, structure, config });
    const map = { ...(candlesByTf || {}), [config.timeframe]: candles };
    const mtf = analyzeMtf({ candlesByTf: map, baseTf: config.timeframe, config, now });
    const i = candles.length - 1;
    const atr = indicators.atr[i];
    return {
      i,
      candles,
      close: candles[i].close,
      atr,
      ind: indicators,
      structure,
      regime,
      mtf,
      config,
      trades,
      book,
      spreadBps,
      now,
    };
  }

  function evaluateCandidate(setup, ctx) {
    const plan = buildTradePlan(setup, ctx);
    const score = scoreSetup(setup, plan, ctx);
    return { setup, plan, score };
  }

  function engineGates(ctx, candidates) {
    const gates = [];
    const gate = (name, passed, detail) => gates.push({ name, passed, detail });

    gate('session', inSession(ctx.now, config.filters.sessions), config.filters.sessions ? 'inside configured session' : '24h');
    gate('spread', ctx.spreadBps <= config.filters.maxSpreadBps, `${ctx.spreadBps} <= ${config.filters.maxSpreadBps} bps`);

    const notional = bookNotional(ctx.book);
    if (notional !== null && ctx.book?.isLiveBook !== false) {
      gate('liquidity', notional >= config.filters.minBookNotional, `$${Math.round(notional).toLocaleString()} >= $${config.filters.minBookNotional.toLocaleString()}`);
    }

    const blackout = newsBlackout(ctx.news, ctx.now, config.filters.newsBlackoutMinutes);
    gate('news', !blackout, blackout || 'no high-impact event in window');

    if (lastSignalBarTime !== null) {
      const barsSince = Math.floor((ctx.candles[ctx.i].time - lastSignalBarTime) / timeframeSeconds(config.timeframe));
      gate('cooldown', barsSince >= config.cooldownBars, `${barsSince} bars since last signal (cooldown ${config.cooldownBars})`);
    }

    const day = Math.floor(ctx.now / 86400);
    const count = dailyCounts.get(day) || 0;
    gate('dailyLimit', count < config.maxSignalsPerDay, `${count}/${config.maxSignalsPerDay} signals today`);

    const duplicate = lastSignal && lastSignal.status !== 'INVALIDATED' && lastSignal.status !== 'EXPIRED' && lastSignal.strategy === candidates[0]?.setup.strategy && lastSignal.direction === candidates[0]?.setup.direction
      ? `Duplicate ${lastSignal.strategy} ${lastSignal.direction} still open`
      : null;
    gate('duplicate', !duplicate, duplicate || 'no open duplicate');

    return gates;
  }

  /**
   * Evaluate the market.
   *
   * @param {object} input
   * @param {Array} input.candles closed entry-timeframe candles
   * @param {object} [input.candlesByTf] higher-timeframe candles, keyed by tf
   * @param {number} [input.now] evaluation time (seconds)
   * @param {number} [input.spreadBps]
   * @param {object} [input.book] live L2 book
   * @param {Array} [input.trades] recent executed trades
   * @param {Array} [input.news] economic events
   * @param {object} [input.forming] optional forming candle for intrabar preview
   */
  function evaluate(input = {}) {
    const raw = normalizeCandles(input.candles);
    if (!raw.length) {
      return {
        action: 'NO_TRADE',
        signal: null,
        preview: null,
        reasons: ['No candles supplied'],
        data: { bars: 0 },
        regime: null,
        mtf: null,
        candidates: [],
      };
    }
    const tf = timeframeSeconds(config.timeframe);
    const now = isNum(input.now) ? input.now : raw[raw.length - 1].time + tf;
    // Hard causality guard: never use a bar whose interval has not closed.
    const candles = raw.filter((candle) => candle.time + tf <= now + 1e-6);
    if (!candles.length) {
      return {
        action: 'NO_TRADE',
        signal: null,
        preview: null,
        reasons: ['No closed candles at the evaluation time'],
        data: { bars: 0 },
        regime: null,
        mtf: null,
        candidates: [],
      };
    }
    const data = inspectData(candles, config, now);

    if (!data.ok) {
      return {
        action: 'NO_TRADE',
        signal: null,
        preview: null,
        reasons: data.reasons,
        data,
        regime: null,
        mtf: null,
        candidates: [],
      };
    }

    const spreadBps = isNum(input.spreadBps) ? input.spreadBps : config.costs.spreadBps;
    const ctx = buildContext({
      candles,
      candlesByTf: input.candlesByTf,
      now,
      spreadBps,
      trades: input.trades,
      book: input.book,
    });
    ctx.news = input.news;

    if (isNum(input.basisOffset) && isNum(input.referencePrice) && ctx.atr > 0) {
      const deviation = Math.abs(input.basisOffset) / ctx.atr;
      if (deviation > config.data.maxBasisDeviationAtr) {
        return {
          action: 'NO_TRADE',
          signal: null,
          preview: null,
          reasons: [`Basis deviation ${deviation.toFixed(2)} ATR exceeds ${config.data.maxBasisDeviationAtr} ATR`],
          data,
          regime: ctx.regime,
          mtf: ctx.mtf,
          candidates: [],
        };
      }
    }

    const rawSetups = generateSetups(ctx);
    const candidates = rawSetups
      .filter((setup) => !setup.error)
      .map((setup) => evaluateCandidate(setup, ctx));

    const ranked = dedupeCandidates(candidates);
    const gateResults = engineGates(ctx, ranked);
    const failedEngineGates = gateResults.filter((g) => !g.passed);

    const best = ranked.find((candidate) => candidate.score.passed) || null;

    const diagnostics = {
      regime: ctx.regime,
      mtf: {
        alignment: ctx.mtf.alignment,
        bias: ctx.mtf.bias,
        matrix: ctx.mtf.matrix,
        roleAverages: ctx.mtf.roleAverages,
      },
      candidates: ranked.map((c) => ({
        strategy: c.setup.strategy,
        direction: c.setup.direction,
        score: Number(c.score.score.toFixed(1)),
        grade: c.score.grade,
        rr: c.plan.rr,
        passed: c.score.passed,
        rejections: c.score.rejections,
        confluences: c.setup.confluences,
      })),
      engineGates: gateResults,
      setupErrors: rawSetups.filter((s) => s.error),
    };

    // Intrabar preview is computed even when the confirmed setup is rejected.
    // This is what lets the local server show a fast, clearly-labelled
    // preliminary idea without weakening the closed-candle rules.
    let preview = null;
    if (input.forming && config.allowIntrabarPreview) {
      const previewCandles = normalizeCandles([...candles, input.forming]);
      if (previewCandles.length > candles.length) {
        const previewNow = isNum(input.now) ? input.now : input.forming.time + tf;
        const previewData = inspectData(
          previewCandles,
          { ...config, data: { ...config.data, staleAfterSeconds: Number.MAX_SAFE_INTEGER } },
          previewNow,
        );
        if (previewData.ok) {
          const previewCtx = buildContext({
            candles: previewCandles,
            candlesByTf: input.candlesByTf,
            now: previewNow,
            spreadBps,
            trades: input.trades,
            book: input.book,
          });
          previewCtx.news = input.news;
          const previewCandidates = generateSetups(previewCtx)
            .filter((setup) => !setup.error)
            .map((setup) => evaluateCandidate(setup, previewCtx));
          const previewBest = dedupeCandidates(previewCandidates).find((c) => c.score.passed);
          if (previewBest) {
            preview = {
              preliminary: true,
              direction: previewBest.setup.direction,
              strategy: previewBest.setup.strategy,
              score: previewBest.score,
              plan: previewBest.plan,
              setup: previewBest.setup,
              warning: 'Intrabar preview only. Not confirmed until the candle closes.',
            };
          }
        }
      }
    }

    if (!best || failedEngineGates.length) {
      const reasons = [
        ...failedEngineGates.map((g) => `${g.name}: ${g.detail}`),
        ...(best ? best.score.rejections : []),
        ...(ranked.length === 0 ? ['No strategy met its regime and confirmation conditions'] : []),
      ];
      return {
        action: 'NO_TRADE',
        signal: null,
        preview,
        reasons: [...new Set(reasons)],
        data,
        regime: ctx.regime,
        mtf: diagnostics.mtf,
        score: best ? best.score : null,
        candidates: diagnostics.candidates,
        diagnostics,
      };
    }

    const signal = createSignal({
      plan: best.plan,
      setup: best.setup,
      score: best.score,
      regime: ctx.regime,
      mtf: ctx.mtf,
      config,
      candles,
      confirmed: true,
      now,
    });

    lastSignal = signal;
    lastSignalBarTime = candles[ctx.i].time;
    lastDirection = best.setup.direction;
    const day = Math.floor(now / 86400);
    dailyCounts.set(day, (dailyCounts.get(day) || 0) + 1);

    return {
      action: best.setup.direction,
      signal,
      preview,
      reasons: [],
      data,
      regime: ctx.regime,
      mtf: diagnostics.mtf,
      score: best.score,
      plan: best.plan,
      candidates: diagnostics.candidates,
      diagnostics,
    };
  }

  return {
    config,
    evaluate,
    reset,
    get lastSignal() {
      return lastSignal;
    },
    get lastDirection() {
      return lastDirection;
    },
    isTerminal,
  };
}
