import React from 'react';
import { BarChart3, Flame, Waves } from 'lucide-react';
import {
  AssetSymbol,
  DeepchartLevel,
  DeltaDivergence,
  FairValueGap,
  GexProfile,
  LiquidityLevel,
  VolumeProfile,
} from '../types/trading';
import { ASSETS } from '../engine/marketData';

interface OrderflowGexPanelProps {
  symbol: AssetSymbol;
  gex: GexProfile;
  volumeProfile: VolumeProfile;
  deepchartLevels: DeepchartLevel[];
  liquidityLevels: LiquidityLevel[];
  fvgs: FairValueGap[];
  deltaDivergences: DeltaDivergence[];
}

export const OrderflowGexPanel: React.FC<OrderflowGexPanelProps> = ({
  symbol,
  gex,
  volumeProfile,
  deepchartLevels,
  liquidityLevels,
  fvgs,
  deltaDivergences,
}) => {
  const decimals = ASSETS[symbol].decimals;
  const fmt = (n: number) => n.toFixed(decimals);
  const maxDepth = Math.max(
    1,
    ...deepchartLevels.map((l) => Math.max(l.bidLiquidity, l.askLiquidity))
  );

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
        gap: 10,
      }}
    >
      {/* GEX & Volume Profile Card */}
      <div className="panel">
        <div className="panel-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
            <Waves size={14} color="#a855f7" />
            <span>GAMMA (GEX) &amp; VOLUME PROFILE</span>
          </div>
          <span
            className="mono"
            style={{
              fontSize: 11,
              color: gex.regime === 'NEGATIVE_GEX' ? '#fb7185' : '#34d399',
              fontWeight: 700,
            }}
          >
            {gex.netGexBillions > 0 ? `+${gex.netGexBillions}B` : `${gex.netGexBillions}B`}
          </span>
        </div>

        <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
            <div style={{ background: '#151c2a', padding: 7, borderRadius: 5 }}>
              <div style={{ fontSize: 10, color: '#c084fc' }}>CALL WALL</div>
              <div className="mono" style={{ fontSize: 12.5, fontWeight: 700 }}>
                {fmt(gex.callWall)}
              </div>
            </div>
            <div style={{ background: '#151c2a', padding: 7, borderRadius: 5 }}>
              <div style={{ fontSize: 10, color: '#e879f9' }}>GAMMA FLIP</div>
              <div className="mono" style={{ fontSize: 12.5, fontWeight: 700 }}>
                {fmt(gex.gammaFlip)}
              </div>
            </div>
            <div style={{ background: '#151c2a', padding: 7, borderRadius: 5 }}>
              <div style={{ fontSize: 10, color: '#2dd4bf' }}>PUT WALL</div>
              <div className="mono" style={{ fontSize: 12.5, fontWeight: 700 }}>
                {fmt(gex.putWall)}
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
            <div style={{ background: '#151c2a', padding: 7, borderRadius: 5 }}>
              <div style={{ fontSize: 10, color: '#fbbf24' }}>VAH (70%)</div>
              <div className="mono" style={{ fontSize: 12.5, fontWeight: 700 }}>
                {fmt(volumeProfile.vah)}
              </div>
            </div>
            <div style={{ background: '#151c2a', padding: 7, borderRadius: 5 }}>
              <div style={{ fontSize: 10, color: '#f59e0b' }}>POC</div>
              <div className="mono" style={{ fontSize: 12.5, fontWeight: 700 }}>
                {fmt(volumeProfile.poc)}
              </div>
            </div>
            <div style={{ background: '#151c2a', padding: 7, borderRadius: 5 }}>
              <div style={{ fontSize: 10, color: '#fbbf24' }}>VAL (70%)</div>
              <div className="mono" style={{ fontSize: 12.5, fontWeight: 700 }}>
                {fmt(volumeProfile.val)}
              </div>
            </div>
          </div>

          <div style={{ fontSize: 11, color: '#94a3b8' }}>{gex.dealerBehavior}</div>
        </div>
      </div>

      {/* Deepchart / Bookmap Resting Liquidity Heatmap */}
      <div className="panel">
        <div className="panel-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
            <Flame size={14} color="#f59e0b" />
            <span>DEEPCHART LIQUIDITY HEATMAP</span>
          </div>
          <span style={{ fontSize: 10.5, color: '#94a3b8' }}>RESTING BIDS / ASKS</span>
        </div>

        <div style={{ padding: 10, maxHeight: 190, overflowY: 'auto' }}>
          {deepchartLevels.slice(0, 12).map((lvl, idx) => {
            const isAsk = lvl.askLiquidity > 0;
            const qty = isAsk ? lvl.askLiquidity : lvl.bidLiquidity;
            const pct = Math.round((qty / maxDepth) * 100);
            return (
              <div
                key={`${lvl.price}-${idx}`}
                className="mono"
                style={{
                  display: 'grid',
                  gridTemplateColumns: '76px 1fr 48px',
                  alignItems: 'center',
                  gap: 8,
                  padding: '2.5px 4px',
                  fontSize: 11,
                }}
              >
                <span style={{ color: isAsk ? '#fda4af' : '#6ee7b7' }}>{fmt(lvl.price)}</span>
                <div
                  style={{
                    height: 10,
                    background: '#151c2a',
                    borderRadius: 3,
                    overflow: 'hidden',
                    position: 'relative',
                  }}
                >
                  <div
                    style={{
                      width: `${pct}%`,
                      height: '100%',
                      background: isAsk
                        ? `rgba(244, 63, 94, ${0.35 + lvl.intensity * 0.5})`
                        : `rgba(16, 185, 129, ${0.35 + lvl.intensity * 0.5})`,
                    }}
                  />
                </div>
                <span style={{ textAlign: 'right', color: '#94a3b8' }}>
                  {lvl.tag ? lvl.tag.split(' ')[0] : qty}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* ICT Sweeps, FVGs & Delta Divergence Log */}
      <div className="panel">
        <div className="panel-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
            <BarChart3 size={14} color="#22d3ee" />
            <span>ICT &amp; DELTA DIVERGENCE SCANNER</span>
          </div>
          <span style={{ fontSize: 10.5, color: '#94a3b8' }}>LIVE FLOW</span>
        </div>

        <div
          style={{
            padding: 10,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            maxHeight: 190,
            overflowY: 'auto',
          }}
        >
          {deltaDivergences.map((d, i) => (
            <div
              key={`div-${i}`}
              style={{
                fontSize: 11,
                background: '#151c2a',
                padding: '5px 8px',
                borderRadius: 5,
                borderLeft: `2px solid ${
                  d.type === 'BULLISH_ABSORPTION' ? '#22d3ee' : '#f59e0b'
                }`,
              }}
            >
              <span className="mono" style={{ fontWeight: 600, color: '#f8fafc' }}>
                {fmt(d.price)}
              </span>{' '}
              — {d.description}
            </div>
          ))}

          {fvgs.map((f) => (
            <div
              key={f.id}
              style={{
                fontSize: 11,
                background: '#151c2a',
                padding: '5px 8px',
                borderRadius: 5,
                borderLeft: `2px solid ${f.direction === 'BULLISH' ? '#10b981' : '#f43f5e'}`,
              }}
            >
              <strong>{f.direction} ICT FVG</strong> · Zone {fmt(f.bottom)} – {fmt(f.top)} (50% CE:{' '}
              <span className="mono">{fmt(f.ce)}</span>)
            </div>
          ))}

          {liquidityLevels
            .filter((l) => l.swept)
            .slice(-3)
            .map((l) => (
              <div
                key={l.id}
                style={{
                  fontSize: 11,
                  background: '#151c2a',
                  padding: '5px 8px',
                  borderRadius: 5,
                  borderLeft: '2px solid #a855f7',
                }}
              >
                <strong>{l.label}</strong> @ <span className="mono">{fmt(l.price)}</span>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
};
