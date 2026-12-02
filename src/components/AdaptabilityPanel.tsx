import React from 'react';
import { Activity, Brain, Compass, Gauge, Layers, ShieldAlert } from 'lucide-react';
import { AdaptabilityPillars, VolatilityMetrics, VolatilityRegime } from '../types/trading';

interface AdaptabilityPanelProps {
  volatility: VolatilityMetrics;
  pillars: AdaptabilityPillars;
  forcedRegime: VolatilityRegime | undefined;
  onChangeRegime: (regime: VolatilityRegime | undefined) => void;
}

export const AdaptabilityPanel: React.FC<AdaptabilityPanelProps> = ({
  volatility,
  pillars,
  forcedRegime,
  onChangeRegime,
}) => {
  return (
    <div className="panel">
      <div className="panel-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600 }}>
          <Activity size={15} color="#22d3ee" />
          <span>VOLATILITY-ADAPTIVE ENGINE</span>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          {(['AUTO', 'HIGH', 'LOW'] as const).map((mode) => {
            const active =
              (mode === 'AUTO' && !forcedRegime) || forcedRegime === mode;
            return (
              <button
                key={mode}
                className={`pill-btn ${active ? 'active' : ''}`}
                style={{ padding: '2px 7px', fontSize: 10.5 }}
                onClick={() => onChangeRegime(mode === 'AUTO' ? undefined : mode)}
              >
                {mode}
              </button>
            );
          })}
        </div>
      </div>

      <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* Current Regime Summary */}
        <div
          style={{
            background:
              volatility.regime === 'HIGH'
                ? 'rgba(244, 63, 94, 0.08)'
                : volatility.regime === 'LOW'
                ? 'rgba(56, 189, 248, 0.08)'
                : 'rgba(245, 158, 11, 0.08)',
            border: `1px solid ${
              volatility.regime === 'HIGH'
                ? 'rgba(244, 63, 94, 0.3)'
                : volatility.regime === 'LOW'
                ? 'rgba(56, 189, 248, 0.3)'
                : 'rgba(245, 158, 11, 0.3)'
            }`,
            borderRadius: 6,
            padding: 10,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
            <span style={{ fontWeight: 700, fontSize: 12 }}>
              {volatility.regime} VOLATILITY ADAPTATION
            </span>
            <span className="mono" style={{ fontSize: 11, color: '#cbd5e1' }}>
              ATR {volatility.atrPercent}% · 24h {volatility.dailyRangePercent}%
            </span>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 6,
              fontSize: 11,
              color: '#cbd5e1',
            }}
          >
            <div>• {volatility.adaptations.stopLossRule}</div>
            <div>• {volatility.adaptations.targetRule}</div>
            <div>• {volatility.adaptations.tradeFrequency}</div>
            <div>• {volatility.adaptations.timingRule}</div>
          </div>
        </div>

        {/* 5 Areas of Adaptability */}
        <div>
          <div style={{ fontSize: 11, fontWeight: 600, color: '#94a3b8', marginBottom: 6 }}>
            5 AREAS OF ADAPTABILITY
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {[
              {
                icon: <Gauge size={13} color="#f43f5e" />,
                title: '1. Volatility',
                badge: pillars.volatility.status,
                desc: pillars.volatility.detail,
              },
              {
                icon: <Layers size={13} color="#22d3ee" />,
                title: '2. Market Structure',
                badge: `${pillars.marketStructure.bias} · ${pillars.marketStructure.lastEvent}`,
                desc: pillars.marketStructure.detail,
              },
              {
                icon: <Compass size={13} color="#a855f7" />,
                title: '3. Liquidity Conditions',
                badge: `${pillars.liquidityConditions.depth} · ${pillars.liquidityConditions.nearestPool}`,
                desc: pillars.liquidityConditions.detail,
              },
              {
                icon: <Brain size={13} color="#f59e0b" />,
                title: '4. Market Mood',
                badge: `${pillars.marketMood.sentiment} · ${pillars.marketMood.cvdTrend}`,
                desc: pillars.marketMood.detail,
              },
              {
                icon: <ShieldAlert size={13} color="#10b981" />,
                title: '5. Risk Exposure',
                badge: `${pillars.riskExposure.riskPerTrade} · Max ${pillars.riskExposure.maxConcurrent} Pos`,
                desc: pillars.riskExposure.beTrigger,
              },
            ].map((item) => (
              <div
                key={item.title}
                style={{
                  background: '#151c2a',
                  border: '1px solid #1e293b',
                  borderRadius: 6,
                  padding: '7px 9px',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    marginBottom: 2,
                  }}
                >
                  <span
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 5,
                      fontWeight: 600,
                      fontSize: 11.5,
                    }}
                  >
                    {item.icon}
                    {item.title}
                  </span>
                  <span className="mono" style={{ fontSize: 10.5, color: '#22d3ee' }}>
                    {item.badge}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: '#94a3b8' }}>{item.desc}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Discretionary Trader's Edge Note */}
        <div
          style={{
            fontSize: 11,
            color: '#94a3b8',
            background: '#0b0e14',
            padding: 9,
            borderRadius: 6,
            border: '1px solid #1e293b',
            lineHeight: 1.5,
          }}
        >
          <strong style={{ color: '#e2e8f0' }}>Discretionary Trader&apos;s Edge:</strong> Unlike
          institutions constrained by fixed models &amp; position inertia, you can fluidly shift
          SL, TP, and execution timing in real time as volatility, GEX, and orderflow evolve.
        </div>
      </div>
    </div>
  );
};
