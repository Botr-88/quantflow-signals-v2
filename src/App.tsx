import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CandlestickChart,
  Layers,
  RefreshCw,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  AssetSymbol,
  Candle,
  ChartOverlays,
  DeepchartLevel,
  Timeframe,
  TradingSignal,
  VolatilityRegime,
} from './types/trading';
import {
  ASSETS,
  DataSourceLabel,
  fetchLiveDeepchartOrderbook,
  fetchLiveOrSimulatedCandles,
  generateDeepchartLevels,
} from './engine/marketData';
import {
  computeAdaptabilityPillars,
  computeGexProfile,
  computeVolatilityMetrics,
  computeVolumeProfile,
  computeVwap,
  detectDeltaDivergences,
  detectIctConcepts,
  generateAdaptiveSignal,
} from './engine/signalEngine';
import { TradingViewChart } from './components/TradingViewChart';
import { SignalCard } from './components/SignalCard';
import { AdaptabilityPanel } from './components/AdaptabilityPanel';
import { OrderflowGexPanel } from './components/OrderflowGexPanel';
import { SignalFeed } from './components/SignalFeed';

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1H', '4H'];

export function App() {
  const [symbol] = ['XAUUSD' as AssetSymbol];
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const [forcedRegime, setForcedRegime] = useState<VolatilityRegime | undefined>(undefined);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [liveBookLevels, setLiveBookLevels] = useState<DeepchartLevel[] | null>(null);
  const [isLiveFeed, setIsLiveFeed] = useState(false);
  const [sourceLabel, setSourceLabel] = useState<DataSourceLabel>('SPOT XAU/USD CALIBRATED');
  const [basisOffset, setBasisOffset] = useState(0);
  const [isLiveBook, setIsLiveBook] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sharedSignals, setSharedSignals] = useState<TradingSignal[]>([]);
  const [lockedSignal, setLockedSignal] = useState<TradingSignal | null>(() => {
    try {
      const saved = localStorage.getItem('quantflow_locked_signal_15m');
      return saved ? (JSON.parse(saved) as TradingSignal) : null;
    } catch {
      return null;
    }
  });
  const [overrideSignal, setOverrideSignal] = useState<TradingSignal | null>(null);

  const [overlays, setOverlays] = useState<ChartOverlays>({
    vwap: true,
    vwapBands: true,
    volumeProfile: true,
    gexLevels: true,
    ictLiquidity: true,
    deltaDivergence: true,
    deepchartHeatmap: true,
    signalLevels: true,
  });

  // Load shared signal from URL query param (?signal=...) if present
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const raw = params.get('signal');
      if (raw) {
        const parsed = JSON.parse(decodeURIComponent(escape(atob(raw)))) as TradingSignal;
        if (parsed && parsed.symbol === 'XAUUSD' && parsed.entry) {
          setTimeframe(parsed.timeframe);
          setOverrideSignal(parsed);
          setSharedSignals((prev) => [parsed, ...prev]);
        }
      }
    } catch {
      // Ignore malformed query param
    }
  }, []);

  const loadMarketData = async () => {
    setLoading(true);
    const res = await fetchLiveOrSimulatedCandles(symbol, timeframe, forcedRegime);
    setCandles(res.candles);
    setIsLiveFeed(res.isLive);
    setSourceLabel(res.sourceLabel);
    setBasisOffset(res.basisOffset);
    setLoading(false);
  };

  useEffect(() => {
    loadMarketData();
    const interval = setInterval(loadMarketData, 10000);
    return () => clearInterval(interval);
  }, [timeframe, forcedRegime]);

  const analysis = useMemo(() => {
    if (candles.length === 0) return null;
    const decimals = ASSETS[symbol].decimals;
    const vwapPoints = computeVwap(candles, decimals);
    const volumeProfile = computeVolumeProfile(candles, decimals);
    const volatility = computeVolatilityMetrics(candles, decimals, forcedRegime);
    const gex = computeGexProfile(candles, volumeProfile, volatility, decimals);
    const { liquidityLevels, fvgs } = detectIctConcepts(candles, decimals);
    const deltaDivergences = detectDeltaDivergences(candles);
    const pillars = computeAdaptabilityPillars(
      candles,
      volatility,
      volumeProfile,
      gex,
      liquidityLevels,
      deltaDivergences
    );
    const fallbackLevels = generateDeepchartLevels(
      candles,
      decimals,
      volumeProfile.vah,
      volumeProfile.val,
      gex.callWall,
      gex.putWall
    );
    const evaluation = generateAdaptiveSignal(
      symbol,
      timeframe,
      candles,
      vwapPoints,
      volumeProfile,
      gex,
      liquidityLevels,
      fvgs,
      deltaDivergences,
      volatility
    );

    return {
      vwapPoints,
      volumeProfile,
      volatility,
      gex,
      liquidityLevels,
      fvgs,
      deltaDivergences,
      pillars,
      fallbackLevels,
      evaluation,
      engineSignal: evaluation.signal,
    };
  }, [candles, timeframe, forcedRegime]);

  // Fetch real L2 Orderbook depth for Gold whenever analysis updates
  useEffect(() => {
    if (!analysis || candles.length === 0) return;
    let cancelled = false;
    fetchLiveDeepchartOrderbook(
      candles,
      ASSETS[symbol].decimals,
      analysis.volumeProfile.vah,
      analysis.volumeProfile.val,
      analysis.gex.callWall,
      analysis.gex.putWall,
      basisOffset
    ).then((res) => {
      if (!cancelled) {
        setLiveBookLevels(res.levels);
        setIsLiveBook(res.isLiveBook);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [candles, analysis]);

  const deepchartLevels = liveBookLevels || analysis?.fallbackLevels || [];

  // Lock the generated signal in state + localStorage so Entry, SL, BE, and TP numbers NEVER change.
  // Only update status (ACTIVE -> BE_SECURED -> TP1_HIT -> TP2_HIT or STOPPED) when live price hits SL or TP.
  useEffect(() => {
    if (!analysis || candles.length === 0) return;
    const last = candles[candles.length - 1];

    setLockedSignal((prev) => {
      let next = prev;

      // Only adopt a new signal if we don't have one for this timeframe yet
      if (!prev || prev.timeframe !== timeframe) {
        try {
          const saved = localStorage.getItem(`quantflow_locked_signal_${timeframe}`);
          if (saved) {
            const parsed = JSON.parse(saved) as TradingSignal;
            if (parsed && parsed.timeframe === timeframe) {
              next = parsed;
            }
          }
        } catch {
          // ignore
        }
        if (!next || next.timeframe !== timeframe) {
          next = analysis.engineSignal;
        }
      }

      if (!next) return null;

      // Never change numbers once locked; only update status if SL or TP is hit
      if (next.status !== 'STOPPED' && next.status !== 'TP2_HIT') {
        let nextStatus: TradingSignal['status'] = next.status;
        if (next.direction === 'BUY') {
          if (last.low <= next.stopLoss && next.status === 'ACTIVE') nextStatus = 'STOPPED';
          else if (last.high >= next.tp2) nextStatus = 'TP2_HIT';
          else if (last.high >= next.tp1) nextStatus = 'TP1_HIT';
          else if (last.high >= next.breakevenTrigger && next.status === 'ACTIVE') nextStatus = 'BE_SECURED';
        } else {
          if (last.high >= next.stopLoss && next.status === 'ACTIVE') nextStatus = 'STOPPED';
          else if (last.low <= next.tp2) nextStatus = 'TP2_HIT';
          else if (last.low <= next.tp1) nextStatus = 'TP1_HIT';
          else if (last.low <= next.breakevenTrigger && next.status === 'ACTIVE') nextStatus = 'BE_SECURED';
        }
        if (nextStatus !== next.status) {
          next = { ...next, status: nextStatus };
        }
      }

      try {
        localStorage.setItem(`quantflow_locked_signal_${timeframe}`, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, [analysis, candles, timeframe]);

  const activeSignal = overrideSignal || lockedSignal || analysis?.engineSignal || null;

  const allFeedSignals = useMemo(() => {
    if (!lockedSignal) return sharedSignals;
    const exists = sharedSignals.some((s) => s.id === lockedSignal.id);
    return exists ? sharedSignals : [lockedSignal, ...sharedSignals];
  }, [lockedSignal, sharedSignals]);

  const toggleOverlay = (key: keyof ChartOverlays) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const lastCandle = candles[candles.length - 1];

  return (
    <div className="terminal-shell">
      {/* Top Navigation & Gold Live Ticker */}
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <CandlestickChart size={20} color="#fbbf24" />
            <span style={{ fontWeight: 700, fontSize: 15, letterSpacing: '-0.01em' }}>
              QUANTFLOW GOLD
            </span>
            <span
              style={{
                fontSize: 10,
                padding: '2px 7px',
                borderRadius: 4,
                background: 'rgba(251, 191, 36, 0.16)',
                color: '#fbbf24',
                fontWeight: 700,
                border: '1px solid rgba(251, 191, 36, 0.35)',
              }}
            >
              XAU / USD ONLY
            </span>
          </div>

          {lastCandle && (
            <div
              className="mono"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                background: '#151c2a',
                padding: '4px 10px',
                borderRadius: 6,
                border: '1px solid #1e293b',
              }}
            >
              <span style={{ fontSize: 11, color: '#94a3b8' }}>SPOT GOLD</span>
              <span style={{ fontSize: 14, fontWeight: 700, color: '#fbbf24' }}>
                ${lastCandle.close.toFixed(2)}
              </span>
              <span
                style={{
                  fontSize: 11,
                  color: lastCandle.close >= lastCandle.open ? '#34d399' : '#fb7185',
                }}
              >
                {lastCandle.close >= lastCandle.open ? '▲' : '▼'}{' '}
                {(((lastCandle.close - lastCandle.open) / lastCandle.open) * 100).toFixed(2)}%
              </span>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 3 }}>
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                className={`pill-btn ${timeframe === tf ? 'active' : ''}`}
                onClick={() => {
                  setOverrideSignal(null);
                  setTimeframe(tf);
                }}
              >
                {tf}
              </button>
            ))}
          </div>

          <span
            className="pill-btn"
            style={{
              cursor: 'default',
              color: isLiveFeed ? '#34d399' : '#94a3b8',
              borderColor: isLiveFeed ? 'rgba(16, 185, 129, 0.35)' : undefined,
            }}
            title={`Signal Engine Data Source: ${sourceLabel} (Basis offset: ${basisOffset >= 0 ? '+' : ''}${basisOffset})`}
          >
            {isLiveFeed ? <Wifi size={12} /> : <WifiOff size={12} />}
            {sourceLabel}
          </span>

          {isLiveBook && (
            <span
              className="pill-btn"
              style={{
                cursor: 'default',
                color: '#fbbf24',
                borderColor: 'rgba(251, 191, 36, 0.35)',
              }}
              title="Live L2 Orderbook Depth for Deepchart Heatmap"
            >
              LIVE L2 BOOK
            </span>
          )}

          <button className="pill-btn" onClick={loadMarketData} title="Refresh live Gold data">
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            Sync
          </button>

          <button
            className="pill-btn active"
            onClick={() => {
              setOverrideSignal(null);
              if (analysis?.engineSignal) {
                setLockedSignal(analysis.engineSignal);
                try {
                  localStorage.setItem(
                    `quantflow_locked_signal_${timeframe}`,
                    JSON.stringify(analysis.engineSignal)
                  );
                } catch {
                  // ignore
                }
              } else {
                setLockedSignal(null);
                try {
                  localStorage.removeItem(`quantflow_locked_signal_${timeframe}`);
                } catch {
                  // ignore
                }
              }
            }}
            title="Scan for a fresh FOREX.com XAU/USD signal"
          >
            New Scan
          </button>
        </div>
      </header>

      {/* Indicator Overlay Toolbar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '7px 16px',
          background: '#0c1018',
          borderBottom: '1px solid #1e293b',
          flexWrap: 'wrap',
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            fontSize: 11,
            color: '#64748b',
            marginRight: 4,
          }}
        >
          <Layers size={12} /> OVERLAYS:
        </span>
        {(
          [
            ['vwap', 'VWAP'],
            ['vwapBands', 'VWAP ±1/2σ'],
            ['volumeProfile', 'VAH / POC / VAL'],
            ['gexLevels', 'Gamma GEX'],
            ['ictLiquidity', 'ICT FVG / BSL / SSL'],
            ['deltaDivergence', 'Delta Divergence'],
            ['deepchartHeatmap', 'Deepchart L2 Book'],
            ['signalLevels', 'Entry / BE / SL / TP'],
          ] as [keyof ChartOverlays, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            className={`pill-btn ${overlays[key] ? 'active' : ''}`}
            style={{ padding: '3px 8px', fontSize: 11 }}
            onClick={() => toggleOverlay(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Main Workspace Grid */}
      <main className="main-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="panel">
            {analysis ? (
              <TradingViewChart
                symbol={symbol}
                timeframe={timeframe}
                candles={candles}
                vwapPoints={analysis.vwapPoints}
                volumeProfile={analysis.volumeProfile}
                gex={analysis.gex}
                liquidityLevels={analysis.liquidityLevels}
                fvgs={analysis.fvgs}
                deltaDivergences={analysis.deltaDivergences}
                deepchartLevels={deepchartLevels}
                activeSignal={activeSignal}
                overlays={overlays}
              />
            ) : (
              <div
                style={{
                  height: 520,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#64748b',
                }}
              >
                <Activity size={18} style={{ marginRight: 8 }} /> Loading live Gold data...
              </div>
            )}
          </div>

          {analysis && (
            <OrderflowGexPanel
              symbol={symbol}
              gex={analysis.gex}
              volumeProfile={analysis.volumeProfile}
              deepchartLevels={deepchartLevels}
              liquidityLevels={analysis.liquidityLevels}
              fvgs={analysis.fvgs}
              deltaDivergences={analysis.deltaDivergences}
            />
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <SignalCard
            signal={activeSignal}
            evaluation={analysis?.evaluation || null}
            onPublishSignal={(sig) => setSharedSignals((prev) => [sig, ...prev])}
          />

          {analysis && (
            <AdaptabilityPanel
              volatility={analysis.volatility}
              pillars={analysis.pillars}
              forcedRegime={forcedRegime}
              onChangeRegime={setForcedRegime}
            />
          )}

          <SignalFeed
            signals={allFeedSignals}
            selectedSignalId={activeSignal?.id || null}
            onSelectSignal={(sig) => {
              setTimeframe(sig.timeframe);
              setOverrideSignal(sig);
            }}
          />
        </div>
      </main>
    </div>
  );
}

export default App;
