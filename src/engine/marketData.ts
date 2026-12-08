import { AssetSymbol, Candle, DeepchartLevel, Timeframe, VolatilityRegime } from '../types/trading';

export interface AssetConfig {
  symbol: AssetSymbol;
  name: string;
  category: 'COMMODITY';
  basePrice: number;
  tickSize: number;
  decimals: number;
  binanceSymbol: string;
}

export const ASSETS: Record<AssetSymbol, AssetConfig> = {
  XAUUSD: {
    symbol: 'XAUUSD',
    name: 'Gold Spot / USD (PAXG Live Feed)',
    category: 'COMMODITY',
    basePrice: 3598,
    tickSize: 0.01,
    decimals: 2,
    binanceSymbol: 'PAXGUSDT',
  },
};

const TF_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1H': 3600,
  '4H': 14400,
};

const BINANCE_INTERVAL: Record<Timeframe, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1H': '1h',
  '4H': '4h',
};

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function roundToTick(price: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(price * factor) / factor;
}

/**
 * Fallback deterministic Gold simulation (used only if offline or API blocked).
 */
export function generateSimulatedCandles(
  symbol: AssetSymbol,
  timeframe: Timeframe,
  forcedVolatility?: VolatilityRegime,
  count = 160
): Candle[] {
  const cfg = ASSETS[symbol];
  const stepSec = TF_SECONDS[timeframe];
  const nowSec = Math.floor(Date.now() / 1000);
  const alignedNow = nowSec - (nowSec % stepSec);
  const startSec = alignedNow - count * stepSec;

  const seed =
    timeframe.charCodeAt(0) * 17 +
    (forcedVolatility === 'HIGH' ? 999 : forcedVolatility === 'LOW' ? 333 : 111);

  const rand = seededRandom(seed);
  const volMult =
    forcedVolatility === 'HIGH'
      ? 0.0042
      : forcedVolatility === 'LOW'
      ? 0.0008
      : 0.0018;

  const candles: Candle[] = [];
  let price = cfg.basePrice;
  let cvd = 0;
  const bullScenario = seed % 2 === 0;

  for (let i = 0; i < count; i++) {
    const time = startSec + i * stepSec;
    const baseMove = price * volMult;
    let drift = 0;

    if (i < 60) drift = Math.sin(i * 0.25) * baseMove * 0.4;
    else if (i < 100) drift = (bullScenario ? -0.3 : 0.3) * baseMove;
    else if (i < 130) drift = Math.sin(i * 0.4) * baseMove * 0.35;
    else if (i >= 130 && i <= 136) drift = (bullScenario ? -0.65 : 0.65) * baseMove;
    else if (i >= 137 && i <= 145) drift = (bullScenario ? 0.95 : -0.95) * baseMove;
    else drift = (bullScenario ? -0.18 : 0.18) * baseMove + (rand() - 0.5) * baseMove * 0.4;

    const noise = (rand() - 0.5) * baseMove * 1.3;
    const open = price;
    const close = open + drift + noise;
    const wickUp = rand() * baseMove * (i >= 130 && i <= 136 && !bullScenario ? 2.1 : 0.9);
    const wickDown = rand() * baseMove * (i >= 130 && i <= 136 && bullScenario ? 2.1 : 0.9);

    const high = Math.max(open, close) + wickUp;
    const low = Math.min(open, close) - wickDown;

    const volume = Number((12 + rand() * 35).toFixed(2));
    let buyRatio = close >= open ? 0.55 + rand() * 0.16 : 0.29 + rand() * 0.16;
    if (i >= 132 && i <= 136) {
      buyRatio = bullScenario ? 0.64 : 0.32;
    }

    const buyVolume = Number((volume * buyRatio).toFixed(2));
    const sellVolume = Number((volume - buyVolume).toFixed(2));
    const delta = Number((buyVolume - sellVolume).toFixed(2));
    cvd = Number((cvd + delta).toFixed(2));

    candles.push({
      time,
      open: roundToTick(open, cfg.decimals),
      high: roundToTick(high, cfg.decimals),
      low: roundToTick(low, cfg.decimals),
      close: roundToTick(close, cfg.decimals),
      volume,
      buyVolume,
      sellVolume,
      delta,
      cvd,
    });
    price = close;
  }

  return candles;
}

export type DataSourceLabel = 'FOREX.COM CIAPI' | 'SPOT XAU/USD CALIBRATED' | 'LIVE PAXG/XAU' | 'SIM FALLBACK';

/**
 * Fetches Gold candles with priority:
 * 1. Native FOREX.com CIAPI (/api/forexcom) when configured on Vercel
 * 2. Live Binance PAXGUSDT Orderflow calibrated to live Spot XAU/USD (api.gold-api.com/price/XAU)
 * 3. Deterministic simulation fallback if offline
 */
export async function fetchLiveOrSimulatedCandles(
  symbol: AssetSymbol,
  timeframe: Timeframe,
  forcedVolatility?: VolatilityRegime
): Promise<{ candles: Candle[]; isLive: boolean; sourceLabel: DataSourceLabel; basisOffset: number }> {
  const cfg = ASSETS[symbol];

  // 1. Try native FOREX.com CIAPI serverless proxy first
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const fxRes = await fetch(`/api/forexcom?tf=${timeframe}`, { signal: controller.signal });
    clearTimeout(timer);

    if (fxRes.ok) {
      const fxData = await fxRes.json();
      if (fxData?.configured && Array.isArray(fxData.bars) && fxData.bars.length > 20) {
        let cvd = 0;
        const candles: Candle[] = fxData.bars.map((b: any) => {
          const open = Number(b.Open);
          const high = Number(b.High);
          const low = Number(b.Low);
          const close = Number(b.Close);
          const barRange = Math.max(high - low, 0.01);
          const clv = (close - low) / barRange; // Close Location Value 0..1 for orderflow delta estimation
          const volume = Number((10 + barRange * 8).toFixed(2));
          const buyVolume = Number((volume * (0.25 + clv * 0.5)).toFixed(2));
          const sellVolume = Number((volume - buyVolume).toFixed(2));
          const delta = Number((buyVolume - sellVolume).toFixed(2));
          cvd = Number((cvd + delta).toFixed(2));
          const tsMs = typeof b.BarDate === 'string' && b.BarDate.includes('/Date(')
            ? parseInt(b.BarDate.replace(/\D/g, ''), 10)
            : Date.parse(b.BarDate);

          return {
            time: Math.floor(tsMs / 1000),
            open: roundToTick(open, cfg.decimals),
            high: roundToTick(high, cfg.decimals),
            low: roundToTick(low, cfg.decimals),
            close: roundToTick(close, cfg.decimals),
            volume,
            buyVolume,
            sellVolume,
            delta,
            cvd,
          };
        });

        return { candles, isLive: true, sourceLabel: 'FOREX.COM CIAPI', basisOffset: 0 };
      }
    }
  } catch {
    // Not hosted on Vercel or FOREX.com credentials not set; continue to Spot-calibrated live feed
  }

  // 2. Live Binance PAXGUSDT Orderflow + Live Spot XAU/USD Basis Calibration
  try {
    const interval = BINANCE_INTERVAL[timeframe];
    const url = `https://api.binance.com/api/v3/klines?symbol=${cfg.binanceSymbol}&interval=${interval}&limit=1000`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

    const [klineRes, spotRes] = await Promise.all([
      fetch(url, { signal: controller.signal }),
      fetch('https://api.gold-api.com/price/XAU', { signal: controller.signal }).catch(() => null),
    ]);
    clearTimeout(timer);

    if (!klineRes.ok) throw new Error('Binance HTTP error');
    const raw: Array<[number, string, string, string, string, string, number, string, number, string]> =
      await klineRes.json();

    let spotPrice: number | null = null;
    if (spotRes && spotRes.ok) {
      const spotJson = await spotRes.json();
      if (typeof spotJson?.price === 'number' && spotJson.price > 500) {
        spotPrice = spotJson.price;
      }
    }

    const lastRawClose = parseFloat(raw[raw.length - 1][4]);
    const basisOffset = spotPrice ? roundToTick(spotPrice - lastRawClose, cfg.decimals) : 0;

    let cvd = 0;
    const candles: Candle[] = raw.map((k) => {
      const open = parseFloat(k[1]) + basisOffset;
      const high = parseFloat(k[2]) + basisOffset;
      const low = parseFloat(k[3]) + basisOffset;
      const close = parseFloat(k[4]) + basisOffset;
      const volume = Number(parseFloat(k[5]).toFixed(2));
      const takerBuyVol = Number(parseFloat(k[9]).toFixed(2));
      const sellVol = Number(Math.max(0, volume - takerBuyVol).toFixed(2));
      const delta = Number((takerBuyVol - sellVol).toFixed(2));
      cvd = Number((cvd + delta).toFixed(2));

      return {
        time: Math.floor(k[0] / 1000),
        open: roundToTick(open, cfg.decimals),
        high: roundToTick(high, cfg.decimals),
        low: roundToTick(low, cfg.decimals),
        close: roundToTick(close, cfg.decimals),
        volume,
        buyVolume: takerBuyVol,
        sellVolume: sellVol,
        delta,
        cvd,
      };
    });

    return {
      candles,
      isLive: true,
      sourceLabel: spotPrice ? 'SPOT XAU/USD CALIBRATED' : 'LIVE PAXG/XAU',
      basisOffset,
    };
  } catch {
    return {
      candles: generateSimulatedCandles(symbol, timeframe, forcedVolatility),
      isLive: false,
      sourceLabel: 'SIM FALLBACK',
      basisOffset: 0,
    };
  }
}

/**
 * Fetches REAL live L2 Orderbook Depth for Gold (PAXGUSDT) to power the Deepchart Liquidity Heatmap.
 */
export async function fetchLiveDeepchartOrderbook(
  candles: Candle[],
  decimals: number,
  vah: number,
  val: number,
  callWall: number,
  putWall: number,
  basisOffset = 0
): Promise<{ levels: DeepchartLevel[]; isLiveBook: boolean }> {
  try {
    const url = 'https://api.binance.com/api/v3/depth?symbol=PAXGUSDT&limit=50';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) throw new Error('Orderbook HTTP error');
    const data: { bids: [string, string][]; asks: [string, string][] } = await res.json();

    // Group bids & asks into $0.50 institutional price levels (calibrated to Spot XAU/USD)
    const bucketSize = 0.5;
    const buckets = new Map<number, { bid: number; ask: number }>();

    for (const [pStr, qStr] of data.bids) {
      const bucket = roundToTick(Math.floor((parseFloat(pStr) + basisOffset) / bucketSize) * bucketSize, decimals);
      const curr = buckets.get(bucket) || { bid: 0, ask: 0 };
      curr.bid += parseFloat(qStr);
      buckets.set(bucket, curr);
    }

    for (const [pStr, qStr] of data.asks) {
      const bucket = roundToTick(Math.ceil((parseFloat(pStr) + basisOffset) / bucketSize) * bucketSize, decimals);
      const curr = buckets.get(bucket) || { bid: 0, ask: 0 };
      curr.ask += parseFloat(qStr);
      buckets.set(bucket, curr);
    }

    const entries = Array.from(buckets.entries()).sort((a, b) => b[0] - a[0]);
    const maxQty = Math.max(1, ...entries.map(([, v]) => Math.max(v.bid, v.ask)));

    const levels: DeepchartLevel[] = entries.map(([price, v]) => {
      const qty = Math.max(v.bid, v.ask);
      const intensity = Math.min(1, qty / maxQty);
      let tag: string | undefined;
      if (intensity > 0.72) tag = v.ask > v.bid ? 'ASK WALL' : 'BID WALL';
      else if (Math.abs(price - vah) < 1.5) tag = 'VAH';
      else if (Math.abs(price - val) < 1.5) tag = 'VAL';

      return {
        price,
        bidLiquidity: Number(v.bid.toFixed(2)),
        askLiquidity: Number(v.ask.toFixed(2)),
        intensity,
        tag,
      };
    });

    return { levels, isLiveBook: true };
  } catch {
    return {
      levels: generateDeepchartLevels(candles, decimals, vah, val, callWall, putWall),
      isLiveBook: false,
    };
  }
}

export function generateDeepchartLevels(
  candles: Candle[],
  decimals: number,
  vah: number,
  val: number,
  callWall: number,
  putWall: number
): DeepchartLevel[] {
  if (candles.length === 0) return [];
  const last = candles[candles.length - 1];
  const minP = Math.min(...candles.slice(-60).map((c) => c.low));
  const maxP = Math.max(...candles.slice(-60).map((c) => c.high));
  const range = Math.max(maxP - minP, last.close * 0.005);
  const levels = 20;
  const step = range / levels;

  const result: DeepchartLevel[] = [];
  for (let i = 0; i <= levels; i++) {
    const price = roundToTick(minP + i * step, decimals);
    const isAsk = price >= last.close;
    const baseDepth = Number((2 + ((i * 1.7) % 9)).toFixed(2));
    result.push({
      price,
      bidLiquidity: isAsk ? 0 : baseDepth,
      askLiquidity: isAsk ? baseDepth : 0,
      intensity: Math.min(1, baseDepth / 12),
      tag: Math.abs(price - callWall) < step ? 'CALL WALL' : Math.abs(price - putWall) < step ? 'PUT WALL' : undefined,
    });
  }
  return result.reverse();
}
