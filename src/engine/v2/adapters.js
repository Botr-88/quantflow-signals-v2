/**
 * Adapters for the data shapes already used by the QuantFlow front end.
 *
 * The important fix here is `applyLiveTick`: it never mutates a closed candle
 * and never invents volume. The forming candle is returned separately so the
 * signal engine can keep `closedOnly` confirmation honest.
 */

import { isNum, roundTo } from './math.js';
import { TIMEFRAME_SECONDS } from './config.js';

export function parseBarDate(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
  if (typeof value !== 'string') return null;
  const match = value.match(/\/Date\((\d+)([+-]\d+)?\)\//);
  if (match) return Math.floor(Number(match[1]) / 1000);
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
}

export function fromForexcomBars(bars, decimals = 2) {
  if (!Array.isArray(bars)) return [];
  return bars
    .map((bar) => {
      const time = parseBarDate(bar.BarDate);
      if (!time) return null;
      const open = Number(bar.Open);
      const high = Number(bar.High);
      const low = Number(bar.Low);
      const close = Number(bar.Close);
      if (![open, high, low, close].every(Number.isFinite)) return null;
      const volume = Number(bar.Volume);
      return {
        time,
        open: roundTo(open, decimals),
        high: roundTo(high, decimals),
        low: roundTo(low, decimals),
        close: roundTo(close, decimals),
        volume: Number.isFinite(volume) ? volume : 0,
        buyVolume: 0,
        sellVolume: 0,
        delta: 0,
        cvd: 0,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.time - b.time);
}

export function fromGoldCandles(candles, decimals = 2) {
  if (!Array.isArray(candles)) return [];
  return candles
    .map((candle) => ({
      time: Number(candle.time),
      open: roundTo(Number(candle.open), decimals),
      high: roundTo(Number(candle.high), decimals),
      low: roundTo(Number(candle.low), decimals),
      close: roundTo(Number(candle.close), decimals),
      volume: Number(candle.volume) || 0,
      buyVolume: Number(candle.buyVolume) || 0,
      sellVolume: Number(candle.sellVolume) || 0,
      delta: Number(candle.delta) || 0,
      cvd: Number(candle.cvd) || 0,
    }))
    .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.close > 0)
    .sort((a, b) => a.time - b.time);
}

export function fromBinanceKlines(klines, { priceOffset = 0, decimals = 2 } = {}) {
  if (!Array.isArray(klines)) return [];
  let cvd = 0;
  return klines.map((k) => {
    const open = Number(k[1]) + priceOffset;
    const high = Number(k[2]) + priceOffset;
    const low = Number(k[3]) + priceOffset;
    const close = Number(k[4]) + priceOffset;
    const volume = Number(k[5]) || 0;
    const takerBuy = Number(k[9]) || 0;
    const sellVolume = Math.max(0, volume - takerBuy);
    const delta = takerBuy - sellVolume;
    cvd += delta;
    return {
      time: Math.floor(Number(k[0]) / 1000),
      open: roundTo(open, decimals),
      high: roundTo(high, decimals),
      low: roundTo(low, decimals),
      close: roundTo(close, decimals),
      volume: roundTo(volume, 4),
      buyVolume: roundTo(takerBuy, 4),
      sellVolume: roundTo(sellVolume, 4),
      delta: roundTo(delta, 4),
      cvd: roundTo(cvd, 4),
    };
  });
}

export function fromBinanceAggTrades(trades, { priceOffset = 0, decimals = 2 } = {}) {
  if (!Array.isArray(trades)) return [];
  return trades
    .map((trade) => {
      const price = roundTo(Number(trade.p) + priceOffset, decimals);
      const qty = Number(trade.q);
      if (!Number.isFinite(price) || !Number.isFinite(qty) || qty <= 0) return null;
      return {
        id: Number(trade.a),
        time: Math.floor(Number(trade.T) / 1000),
        price,
        qty,
        notional: price * qty,
        isBuy: !trade.m,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.time - b.time);
}

export function fromBinanceDepth(depth, { priceOffset = 0, tickSize = 0.5, decimals = 2 } = {}) {
  if (!depth?.bids || !depth?.asks) return null;
  const bucket = (price) => roundTo(Math.round((price + priceOffset) / tickSize) * tickSize, decimals);
  const map = new Map();
  for (const [rawPrice, rawQty] of depth.bids) {
    const price = bucket(Number(rawPrice));
    const level = map.get(price) || { price, bidLiquidity: 0, askLiquidity: 0 };
    level.bidLiquidity += Number(rawQty);
    map.set(price, level);
  }
  for (const [rawPrice, rawQty] of depth.asks) {
    const price = bucket(Number(rawPrice));
    const level = map.get(price) || { price, bidLiquidity: 0, askLiquidity: 0 };
    level.askLiquidity += Number(rawQty);
    map.set(price, level);
  }
  const levels = [...map.values()].sort((a, b) => b.price - a.price);
  const max = Math.max(1, ...levels.map((l) => Math.max(l.bidLiquidity, l.askLiquidity)));
  return {
    levels: levels.map((level) => ({
      ...level,
      intensity: Math.max(level.bidLiquidity, level.askLiquidity) / max,
    })),
    isLiveBook: true,
    notional: levels.reduce((acc, level) => acc + level.price * (level.bidLiquidity + level.askLiquidity), 0),
  };
}

/**
 * Split a mixed candle list into closed bars and the currently forming bar.
 * A bar is closed when `time + tf <= now`.
 */
export function splitClosed(candles, tf, now) {
  const seconds = TIMEFRAME_SECONDS[tf];
  if (!seconds) throw new Error(`unknown timeframe ${tf}`);
  const sorted = [...candles].sort((a, b) => a.time - b.time);
  const closed = sorted.filter((c) => c.time + seconds <= now + 1e-6);
  const forming = sorted.length && sorted[sorted.length - 1].time + seconds > now
    ? sorted[sorted.length - 1]
    : null;
  return { closed, forming };
}

/**
 * Update/create the forming candle from a live price tick.
 * Returns `{ closed, forming }`; `closed` is never modified.
 */
export function applyLiveTick({ candles, price, tf, now, decimals = 2 }) {
  const seconds = TIMEFRAME_SECONDS[tf];
  if (!seconds) throw new Error(`unknown timeframe ${tf}`);
  if (!isNum(price) || price <= 0) return { closed: candles, forming: null };
  const sorted = [...candles].sort((a, b) => a.time - b.time);
  const last = sorted[sorted.length - 1];
  const bucket = Math.floor(now / seconds) * seconds;

  if (!last || last.time + seconds <= now) {
    return {
      closed: sorted,
      forming: {
        time: bucket,
        open: last ? last.close : price,
        high: Math.max(last ? last.close : price, price),
        low: Math.min(last ? last.close : price, price),
        close: roundTo(price, decimals),
        volume: 0,
        buyVolume: 0,
        sellVolume: 0,
        delta: 0,
        cvd: last ? last.cvd : 0,
        forming: true,
      },
    };
  }

  const closed = sorted.slice(0, -1);
  const forming = {
    ...last,
    high: Math.max(last.high, price),
    low: Math.min(last.low, price),
    close: roundTo(price, decimals),
    forming: true,
  };
  return { closed, forming };
}

/** Aggregate executed trades into candles (used when no REST candles exist). */
export function tradesToCandles(trades, tf, { fromTime = null, decimals = 2 } = {}) {
  const seconds = TIMEFRAME_SECONDS[tf];
  if (!seconds) throw new Error(`unknown timeframe ${tf}`);
  const buckets = new Map();
  for (const trade of trades) {
    if (fromTime !== null && trade.time < fromTime) continue;
    const bucket = Math.floor(trade.time / seconds) * seconds;
    const candle = buckets.get(bucket);
    const notional = trade.notional ?? trade.price * trade.qty;
    if (!candle) {
      buckets.set(bucket, {
        time: bucket,
        open: trade.price,
        high: trade.price,
        low: trade.price,
        close: trade.price,
        volume: trade.qty,
        buyVolume: trade.isBuy ? trade.qty : 0,
        sellVolume: trade.isBuy ? 0 : trade.qty,
        delta: trade.isBuy ? trade.qty : -trade.qty,
        cvd: trade.isBuy ? trade.qty : -trade.qty,
        notional,
      });
    } else {
      candle.high = Math.max(candle.high, trade.price);
      candle.low = Math.min(candle.low, trade.price);
      candle.close = trade.price;
      candle.volume += trade.qty;
      if (trade.isBuy) candle.buyVolume += trade.qty;
      else candle.sellVolume += trade.qty;
      candle.delta += trade.isBuy ? trade.qty : -trade.qty;
      candle.cvd += trade.isBuy ? trade.qty : -trade.qty;
      candle.notional += notional;
    }
  }
  return [...buckets.values()]
    .sort((a, b) => a.time - b.time)
    .map((c) => ({
      ...c,
      open: roundTo(c.open, decimals),
      high: roundTo(c.high, decimals),
      low: roundTo(c.low, decimals),
      close: roundTo(c.close, decimals),
    }));
}

/** Estimate the PAXG -> XAU basis from two simultaneous prices. */
export function estimateBasis(referencePrice, proxyPrice) {
  if (!isNum(referencePrice) || !isNum(proxyPrice)) return 0;
  return roundTo(referencePrice - proxyPrice, 4);
}
