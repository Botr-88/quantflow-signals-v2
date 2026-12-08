import React from 'react';
import { Radio, Share2 } from 'lucide-react';
import { TradingSignal } from '../types/trading';
import { ASSETS } from '../engine/marketData';

interface SignalFeedProps {
  signals: TradingSignal[];
  selectedSignalId: string | null;
  onSelectSignal: (sig: TradingSignal) => void;
}

export const SignalFeed: React.FC<SignalFeedProps> = ({
  signals,
  selectedSignalId,
  onSelectSignal,
}) => {
  return (
    <div className="panel">
      <div className="panel-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
          <Share2 size={14} color="#22d3ee" />
          <span>SHARED SIGNAL FEED</span>
        </div>
        <span style={{ fontSize: 10.5, color: '#94a3b8' }}>
          {signals.length} SIGNALS
        </span>
      </div>

      <div
        style={{
          padding: 10,
          display: 'flex',
          flexDirection: 'column',
          gap: 7,
          maxHeight: 280,
          overflowY: 'auto',
        }}
      >
        {signals.map((sig) => {
          const dec = ASSETS[sig.symbol].decimals;
          const isSelected = sig.id === selectedSignalId;
          const isBuy = sig.direction === 'BUY';

          return (
            <button
              key={sig.id}
              onClick={() => onSelectSignal(sig)}
              style={{
                textAlign: 'left',
                width: '100%',
                background: isSelected ? 'rgba(34, 211, 238, 0.1)' : '#151c2a',
                border: `1px solid ${isSelected ? 'rgba(34, 211, 238, 0.55)' : '#1e293b'}`,
                borderRadius: 6,
                padding: '8px 10px',
                cursor: 'pointer',
                color: '#f1f5f9',
                transition: 'all 0.15s ease',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 4,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontWeight: 700, fontSize: 12.5 }}>
                    {sig.symbol} · {sig.timeframe}
                  </span>
                  <span className={`badge ${isBuy ? 'badge-buy' : 'badge-sell'}`}>
                    {sig.direction}
                  </span>
                </div>
                <span className="mono" style={{ fontSize: 10.5, color: '#22d3ee' }}>
                  {sig.confidence}/100 · 1:{sig.riskReward}
                </span>
              </div>

              <div
                className="mono"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 11,
                  color: '#94a3b8',
                }}
              >
                <span>Entry {sig.entry.toFixed(dec)}</span>
                <span style={{ color: '#38bdf8' }}>BE {sig.breakevenTrigger.toFixed(dec)}</span>
                <span style={{ color: '#fb7185' }}>SL {sig.stopLoss.toFixed(dec)}</span>
                <span style={{ color: '#34d399' }}>TP2 {sig.tp2.toFixed(dec)}</span>
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginTop: 4,
                  fontSize: 10,
                  color: '#64748b',
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Radio size={10} color={sig.isLiveEngine ? '#10b981' : '#38bdf8'} />
                  {sig.author}
                </span>
                <span>{sig.volatilityRegime} VOL</span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
