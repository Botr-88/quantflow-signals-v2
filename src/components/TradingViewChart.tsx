import React, { useEffect, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  HistogramSeries,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  LineSeries,
  LineStyle,
  SeriesMarker,
  Time,
} from 'lightweight-charts';
import {
  AssetSymbol,
  Candle,
  ChartOverlays,
  DeepchartLevel,
  DeltaDivergence,
  FairValueGap,
  GexProfile,
  LiquidityLevel,
  Timeframe,
  TradingSignal,
  VolumeProfile,
  VwapPoint,
} from '../types/trading';
import { ASSETS } from '../engine/marketData';

interface TradingViewChartProps {
  symbol: AssetSymbol;
  timeframe: Timeframe;
  candles: Candle[];
  vwapPoints: VwapPoint[];
  volumeProfile: VolumeProfile;
  gex: GexProfile;
  liquidityLevels: LiquidityLevel[];
  fvgs: FairValueGap[];
  deltaDivergences: DeltaDivergence[];
  deepchartLevels: DeepchartLevel[];
  activeSignal: TradingSignal | null;
  overlays: ChartOverlays;
}

export const TradingViewChart: React.FC<TradingViewChartProps> = ({
  symbol,
  timeframe,
  candles,
  vwapPoints,
  volumeProfile,
  gex,
  liquidityLevels,
  fvgs,
  deltaDivergences,
  deepchartLevels,
  activeSignal,
  overlays,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const vwapSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapUpper1Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapLower1Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapUpper2Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapLower2Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);

  const [hoveredCandle, setHoveredCandle] = useState<Candle | null>(null);
  const decimals = ASSETS[symbol].decimals;

  // Initialize TradingView Lightweight Chart
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0b0f17' },
        textColor: '#94a3b8',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(30, 41, 59, 0.45)' },
        horzLines: { color: 'rgba(30, 41, 59, 0.45)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: 'rgba(34, 211, 238, 0.45)', width: 1, style: LineStyle.Dashed },
        horzLine: { color: 'rgba(34, 211, 238, 0.45)', width: 1, style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderColor: '#1e293b',
        scaleMargins: { top: 0.08, bottom: 0.22 },
      },
      timeScale: {
        borderColor: '#1e293b',
        timeVisible: true,
        secondsVisible: false,
      },
      width: el.clientWidth,
      height: 520,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#f43f5e',
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#f43f5e',
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    const vwapSeries = chart.addSeries(LineSeries, {
      color: '#22d3ee',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: 'VWAP',
    });

    const vwapUpper1 = chart.addSeries(LineSeries, {
      color: 'rgba(34, 211, 238, 0.45)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const vwapLower1 = chart.addSeries(LineSeries, {
      color: 'rgba(34, 211, 238, 0.45)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const vwapUpper2 = chart.addSeries(LineSeries, {
      color: 'rgba(56, 189, 248, 0.25)',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const vwapLower2 = chart.addSeries(LineSeries, {
      color: 'rgba(56, 189, 248, 0.25)',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    markersPluginRef.current = createSeriesMarkers(candleSeries, []);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    vwapSeriesRef.current = vwapSeries;
    vwapUpper1Ref.current = vwapUpper1;
    vwapLower1Ref.current = vwapLower1;
    vwapUpper2Ref.current = vwapUpper2;
    vwapLower2Ref.current = vwapLower2;

    const handleResize = () => {
      if (containerRef.current && chartRef.current) {
        chartRef.current.applyOptions({ width: containerRef.current.clientWidth });
      }
    };

    const observer = new ResizeObserver(handleResize);
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, []);

  // Update data, overlays, price lines, and markers
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chart || !candleSeries || !volumeSeries || candles.length === 0) return;

    candleSeries.applyOptions({
      priceFormat: {
        type: 'price',
        precision: decimals,
        minMove: ASSETS[symbol].tickSize,
      },
    });

    candleSeries.setData(
      candles.map((c) => ({
        time: c.time as Time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    volumeSeries.setData(
      candles.map((c) => ({
        time: c.time as Time,
        value: c.volume,
        color: c.delta >= 0 ? 'rgba(16, 185, 129, 0.38)' : 'rgba(244, 63, 94, 0.38)',
      }))
    );

    // VWAP & Bands
    vwapSeriesRef.current?.setData(
      overlays.vwap
        ? vwapPoints.map((v) => ({ time: v.time as Time, value: v.vwap }))
        : []
    );
    vwapUpper1Ref.current?.setData(
      overlays.vwap && overlays.vwapBands
        ? vwapPoints.map((v) => ({ time: v.time as Time, value: v.upper1 }))
        : []
    );
    vwapLower1Ref.current?.setData(
      overlays.vwap && overlays.vwapBands
        ? vwapPoints.map((v) => ({ time: v.time as Time, value: v.lower1 }))
        : []
    );
    vwapUpper2Ref.current?.setData(
      overlays.vwap && overlays.vwapBands
        ? vwapPoints.map((v) => ({ time: v.time as Time, value: v.upper2 }))
        : []
    );
    vwapLower2Ref.current?.setData(
      overlays.vwap && overlays.vwapBands
        ? vwapPoints.map((v) => ({ time: v.time as Time, value: v.lower2 }))
        : []
    );

    // Clear previous price lines
    for (const pl of priceLinesRef.current) {
      candleSeries.removePriceLine(pl);
    }
    priceLinesRef.current = [];

    const addLine = (
      price: number,
      color: string,
      title: string,
      lineStyle: LineStyle = LineStyle.Dashed,
      lineWidth: 1 | 2 | 3 | 4 = 1
    ) => {
      const pl = candleSeries.createPriceLine({
        price,
        color,
        lineWidth,
        lineStyle,
        axisLabelVisible: true,
        title,
      });
      priceLinesRef.current.push(pl);
    };

    // Volume Profile VAH / POC / VAL
    if (overlays.volumeProfile && volumeProfile.poc > 0) {
      addLine(volumeProfile.vah, 'rgba(245, 158, 11, 0.8)', 'VAH', LineStyle.Dashed, 1);
      addLine(volumeProfile.poc, '#fbbf24', 'POC', LineStyle.Solid, 2);
      addLine(volumeProfile.val, 'rgba(245, 158, 11, 0.8)', 'VAL', LineStyle.Dashed, 1);
    }

    // Gamma GEX Levels
    if (overlays.gexLevels) {
      addLine(gex.callWall, 'rgba(168, 85, 247, 0.85)', 'GEX CALL WALL', LineStyle.Dotted, 1);
      addLine(gex.gammaFlip, '#c084fc', 'GAMMA FLIP', LineStyle.Dashed, 1);
      addLine(gex.putWall, 'rgba(20, 184, 166, 0.85)', 'GEX PUT WALL', LineStyle.Dotted, 1);
    }

    // ICT FVG & Liquidity
    if (overlays.ictLiquidity) {
      fvgs.slice(-2).forEach((fvg) => {
        addLine(
          fvg.ce,
          fvg.direction === 'BULLISH' ? 'rgba(52, 211, 153, 0.6)' : 'rgba(251, 113, 133, 0.6)',
          `${fvg.direction === 'BULLISH' ? 'BULL' : 'BEAR'} FVG 50%`,
          LineStyle.Dotted,
          1
        );
      });
    }

    // Active Signal Price Lines (ENTRY, BE, SL, TP1, TP2, TP3)
    if (overlays.signalLevels && activeSignal) {
      addLine(activeSignal.entry, '#f8fafc', `ENTRY (${activeSignal.direction})`, LineStyle.Solid, 2);
      addLine(activeSignal.breakevenTrigger, '#38bdf8', 'BE TRIGGER', LineStyle.Dashed, 1);
      addLine(activeSignal.stopLoss, '#f43f5e', 'STOP LOSS', LineStyle.Solid, 2);
      addLine(activeSignal.tp1, '#34d399', 'TP1', LineStyle.Dashed, 1);
      addLine(activeSignal.tp2, '#10b981', 'TP2', LineStyle.Solid, 2);
      addLine(activeSignal.tp3, '#059669', 'TP3', LineStyle.Dotted, 1);
    }

    // Series Markers (ICT Sweeps + Delta Divergence + Signal Entry)
    const markers: SeriesMarker<Time>[] = [];
    if (overlays.ictLiquidity) {
      for (const l of liquidityLevels) {
        if (l.swept && l.sweepTime) {
          markers.push({
            time: l.sweepTime as Time,
            position: l.type === 'BSL' ? 'aboveBar' : 'belowBar',
            color: l.type === 'BSL' ? '#fb7185' : '#34d399',
            shape: 'circle',
            text: l.label,
          });
        }
      }
    }

    if (overlays.deltaDivergence) {
      for (const d of deltaDivergences) {
        markers.push({
          time: d.time as Time,
          position: d.type === 'BULLISH_ABSORPTION' ? 'belowBar' : 'aboveBar',
          color: d.type === 'BULLISH_ABSORPTION' ? '#22d3ee' : '#f59e0b',
          shape: d.type === 'BULLISH_ABSORPTION' ? 'arrowUp' : 'arrowDown',
          text: d.type === 'BULLISH_ABSORPTION' ? 'Δ ABSORB' : 'Δ EXHAUST',
        });
      }
    }

    if (overlays.signalLevels && activeSignal) {
      const validTime = candles.some((c) => c.time === activeSignal.triggerTime)
        ? activeSignal.triggerTime
        : candles[candles.length - 1].time;
      markers.push({
        time: validTime as Time,
        position: activeSignal.direction === 'BUY' ? 'belowBar' : 'aboveBar',
        color: activeSignal.direction === 'BUY' ? '#10b981' : '#f43f5e',
        shape: activeSignal.direction === 'BUY' ? 'arrowUp' : 'arrowDown',
        text: `${activeSignal.direction} @ ${activeSignal.entry}`,
      });
    }

    markers.sort((a, b) => Number(a.time) - Number(b.time));
    markersPluginRef.current?.setMarkers(markers);

    // Subscribe crosshair for OHLCV + Delta HUD
    const candleMap = new Map(candles.map((c) => [c.time, c]));
    const onCrosshair = (param: { time?: Time }) => {
      if (param.time) {
        const found = candleMap.get(Number(param.time));
        if (found) setHoveredCandle(found);
      } else {
        setHoveredCandle(null);
      }
    };
    chart.subscribeCrosshairMove(onCrosshair);
    chart.timeScale().fitContent();

    return () => {
      chart.unsubscribeCrosshairMove(onCrosshair);
    };
  }, [
    symbol,
    candles,
    vwapPoints,
    volumeProfile,
    gex,
    liquidityLevels,
    fvgs,
    deltaDivergences,
    activeSignal,
    overlays,
    decimals,
  ]);

  const displayCandle = hoveredCandle || candles[candles.length - 1];
  const maxBinVol = Math.max(1, ...volumeProfile.bins.map((b) => b.totalVolume));

  return (
    <div style={{ position: 'relative', display: 'flex', width: '100%', background: '#0b0f17' }}>
      {/* Top-left TradingView-style OHLCV + Orderflow Delta Legend */}
      {displayCandle && (
        <div
          className="mono"
          style={{
            position: 'absolute',
            top: 10,
            left: 12,
            zIndex: 10,
            display: 'flex',
            flexWrap: 'wrap',
            gap: '10px',
            alignItems: 'center',
            background: 'rgba(11, 15, 23, 0.82)',
            backdropFilter: 'blur(6px)',
            padding: '5px 10px',
            borderRadius: 6,
            border: '1px solid rgba(30, 41, 59, 0.8)',
            fontSize: 11.5,
            pointerEvents: 'none',
          }}
        >
          <span style={{ fontWeight: 700, color: '#fbbf24' }}>
            FOREX.COM · {symbol} · {timeframe}
          </span>
          <span style={{ color: '#94a3b8' }}>
            O <b style={{ color: '#e2e8f0' }}>{displayCandle.open.toFixed(decimals)}</b>
          </span>
          <span style={{ color: '#94a3b8' }}>
            H <b style={{ color: '#10b981' }}>{displayCandle.high.toFixed(decimals)}</b>
          </span>
          <span style={{ color: '#94a3b8' }}>
            L <b style={{ color: '#f43f5e' }}>{displayCandle.low.toFixed(decimals)}</b>
          </span>
          <span style={{ color: '#94a3b8' }}>
            C <b style={{ color: '#e2e8f0' }}>{displayCandle.close.toFixed(decimals)}</b>
          </span>
          <span style={{ color: '#94a3b8' }}>
            Vol <b style={{ color: '#cbd5e1' }}>{displayCandle.volume.toLocaleString()}</b>
          </span>
          <span
            style={{
              color: displayCandle.delta >= 0 ? '#34d399' : '#fb7185',
              fontWeight: 600,
            }}
          >
            Δ {displayCandle.delta >= 0 ? `+${displayCandle.delta}` : displayCandle.delta}
          </span>
          <span style={{ color: '#22d3ee' }}>CVD {displayCandle.cvd.toLocaleString()}</span>
        </div>
      )}

      {/* Main Lightweight Charts Canvas */}
      <div ref={containerRef} style={{ flex: 1, minHeight: 520 }} />

      {/* Right-Side Volume Profile + Deepchart Heatmap Strip */}
      {(overlays.volumeProfile || overlays.deepchartHeatmap) && (
        <div
          style={{
            width: 84,
            borderLeft: '1px solid #1e293b',
            background: '#090d14',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            padding: '28px 4px 44px 4px',
          }}
          title="Volume Profile (VAH/POC/VAL) & Deepchart Resting Liquidity"
        >
          <div style={{ fontSize: 9.5, color: '#64748b', textAlign: 'center', marginBottom: 4 }}>
            VP / BOOK
          </div>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column-reverse', gap: 1.5 }}>
            {volumeProfile.bins.map((bin, idx) => {
              const widthPct = Math.max(8, Math.round((bin.totalVolume / maxBinVol) * 100));
              const deepLevel = deepchartLevels[idx % Math.max(1, deepchartLevels.length)];
              const hasWall = overlays.deepchartHeatmap && deepLevel?.tag;

              return (
                <div
                  key={bin.price}
                  style={{
                    position: 'relative',
                    height: 12,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'flex-end',
                  }}
                >
                  <div
                    style={{
                      width: `${widthPct}%`,
                      height: '100%',
                      background: bin.isPoc
                        ? '#fbbf24'
                        : bin.isValueArea
                        ? 'rgba(34, 211, 238, 0.45)'
                        : 'rgba(100, 116, 139, 0.25)',
                      borderRadius: 2,
                      borderRight: hasWall ? '2px solid #a855f7' : undefined,
                    }}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
