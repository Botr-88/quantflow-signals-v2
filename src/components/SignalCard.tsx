import React, { useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Clock,
  Copy,
  Link2,
  Send,
  ShieldCheck,
  Target,
  Zap,
} from 'lucide-react';
import { SignalEvaluation, TradingSignal } from '../types/trading';
import { ASSETS } from '../engine/marketData';

interface SignalCardProps {
  signal: TradingSignal | null;
  evaluation?: SignalEvaluation | null;
  onPublishSignal: (sig: TradingSignal) => void;
}

export const SignalCard: React.FC<SignalCardProps> = ({
  signal,
  evaluation,
  onPublishSignal,
}) => {
  const [copiedText, setCopiedText] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [published, setPublished] = useState(false);
  const [showTgConfig, setShowTgConfig] = useState(false);
  const [tgToken, setTgToken] = useState(() => localStorage.getItem('qf_tg_token') || '');
  const [tgChatId, setTgChatId] = useState(() => localStorage.getItem('qf_tg_chat_id') || '');
  const [tgStatus, setTgStatus] = useState<string | null>(null);

  if (!signal) {
    return (
      <div className="panel">
        <div className="panel-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
            <Clock size={14} color="#f59e0b" />
            <span style={{ color: '#fcd34d' }}>WAIT · AWAITING CONFIRMATION</span>
          </div>
          {evaluation && (
            <span className="mono" style={{ fontSize: 11, color: '#94a3b8' }}>
              {evaluation.score}/{evaluation.requiredScore} MET
            </span>
          )}
        </div>

        <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 11.5, color: '#94a3b8', lineHeight: 1.45 }}>
            QuantFlow v2 evidence engine: trend, structure, momentum, volume, MTF, liquidity and
            risk/reward gates. No random signals. NO TRADE is a valid outcome.
          </div>

          {evaluation?.checklist.map((item) => (
            <div
              key={item.layer}
              style={{
                background: '#151c2a',
                border: `1px solid ${item.met ? 'rgba(16, 185, 129, 0.35)' : '#1e293b'}`,
                borderRadius: 6,
                padding: '6px 9px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: 11,
                  fontWeight: 600,
                }}
              >
                <span style={{ color: item.met ? '#34d399' : '#cbd5e1' }}>{item.layer}</span>
                <span
                  className="mono"
                  style={{ fontSize: 10, color: item.met ? '#34d399' : '#64748b' }}
                >
                  {item.met ? 'CONFIRMED' : 'PENDING'}
                </span>
              </div>
              <div style={{ fontSize: 10.5, color: '#94a3b8', marginTop: 2 }}>{item.detail}</div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const decimals = ASSETS[signal.symbol].decimals;
  const fmt = (n: number) => n.toFixed(decimals);
  const isBuy = signal.direction === 'BUY';

  const buildShareText = () => {
    return [
      `📊 QUANTFLOW XAU/USD SIGNAL | ${signal.symbol} (${signal.timeframe})`,
      `${isBuy ? '🟢 BUY / LONG' : '🔴 SELL / SHORT'} — Status: ${signal.status} | Score: ${signal.confidence}/100 | R:R 1:${signal.riskReward}`,
      `⚡ Regime: ${signal.volatilityRegime} VOL | ${signal.gexRegime.replace('_', ' ')}`,
      ``,
      `🎯 Entry: ${fmt(signal.entry)}`,
      `🛡️ Stop Loss (SL): ${fmt(signal.stopLoss)}`,
      `⚖️ Breakeven (BE): Move SL → ${fmt(signal.breakeven)} when price hits ${fmt(signal.breakevenTrigger)}`,
      `✅ TP1: ${fmt(signal.tp1)}`,
      `✅ TP2: ${fmt(signal.tp2)}`,
      `✅ TP3: ${fmt(signal.tp3)}`,
      ``,
      `🧠 Confluences:`,
      ...signal.confluences.map((c) => `• ${c}`),
    ].join('\n');
  };

  const handleCopyText = async () => {
    await navigator.clipboard.writeText(buildShareText());
    setCopiedText(true);
    setTimeout(() => setCopiedText(false), 2000);
  };

  const handleCopyLink = async () => {
    const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(signal))));
    const url = `${window.location.origin}${window.location.pathname}?signal=${encoded}`;
    await navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handlePublish = () => {
    onPublishSignal({
      ...signal,
      id: `pub-${Date.now()}`,
      timestamp: Date.now(),
      isLiveEngine: false,
      author: 'FOREX.com Shared Signal',
    });
    setPublished(true);
    setTimeout(() => setPublished(false), 2000);
  };

  const handleSendTelegram = async () => {
    if (!tgToken.trim() || !tgChatId.trim()) {
      setShowTgConfig(true);
      setTgStatus('Enter Bot Token & Chat ID');
      return;
    }
    try {
      localStorage.setItem('qf_tg_token', tgToken.trim());
      localStorage.setItem('qf_tg_chat_id', tgChatId.trim());
      setTgStatus('Sending...');
      const res = await fetch(
        `https://api.telegram.org/bot${tgToken.trim()}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: tgChatId.trim(),
            text: buildShareText(),
            disable_web_page_preview: true,
          }),
        }
      );
      const data = await res.json();
      if (data.ok) {
        setTgStatus('Sent to Telegram!');
      } else {
        setTgStatus(data.description || 'Failed');
      }
    } catch {
      setTgStatus('Network error');
    }
    setTimeout(() => setTgStatus(null), 3000);
  };

  return (
    <div className="panel">
      <div className="panel-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className={`badge ${isBuy ? 'badge-buy' : 'badge-sell'}`}>
            {isBuy ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
            {signal.direction} SIGNAL
          </span>
          <span
            className={`badge ${
              signal.volatilityRegime === 'HIGH'
                ? 'badge-high-vol'
                : signal.volatilityRegime === 'LOW'
                ? 'badge-low-vol'
                : 'badge-normal-vol'
            }`}
          >
            {signal.volatilityRegime} VOL
          </span>
          {signal.isPreview && (
            <span
              className="badge"
              style={{
                background: 'rgba(167, 139, 250, 0.2)',
                color: '#a78bfa',
                border: '1px solid rgba(167, 139, 250, 0.45)',
              }}
            >
              PREVIEW
            </span>
          )}
          <span
            className="badge"
            style={{
              background:
                signal.status === 'STOPPED'
                  ? 'rgba(244, 63, 94, 0.2)'
                  : signal.status === 'TP1_HIT' || signal.status === 'TP2_HIT'
                  ? 'rgba(16, 185, 129, 0.2)'
                  : signal.status === 'BE_SECURED'
                  ? 'rgba(56, 189, 248, 0.2)'
                  : 'rgba(251, 191, 36, 0.16)',
              color:
                signal.status === 'STOPPED'
                  ? '#fb7185'
                  : signal.status === 'TP1_HIT' || signal.status === 'TP2_HIT'
                  ? '#34d399'
                  : signal.status === 'BE_SECURED'
                  ? '#38bdf8'
                  : '#fbbf24',
              border: '1px solid rgba(148, 163, 184, 0.25)',
            }}
          >
            {signal.status.replace('_', ' ')}
          </span>
        </div>
        <div className="mono" style={{ fontSize: 12, color: '#22d3ee', fontWeight: 700 }}>
          {signal.confidence}/100 SCORE
        </div>
      </div>

      <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* Core Execution Grid: Entry / SL / Breakeven */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 8,
          }}
        >
          <div
            style={{
              background: '#151c2a',
              padding: '8px 10px',
              borderRadius: 6,
              border: '1px solid #1e293b',
            }}
          >
            <div style={{ fontSize: 10.5, color: '#94a3b8' }}>ENTRY ZONE</div>
            <div className="mono" style={{ fontSize: 15, fontWeight: 700, color: '#f8fafc' }}>
              {fmt(signal.entry)}
            </div>
          </div>

          <div
            style={{
              background: 'rgba(244, 63, 94, 0.08)',
              padding: '8px 10px',
              borderRadius: 6,
              border: '1px solid rgba(244, 63, 94, 0.3)',
            }}
          >
            <div style={{ fontSize: 10.5, color: '#fda4af' }}>STOP LOSS (SL)</div>
            <div className="mono" style={{ fontSize: 15, fontWeight: 700, color: '#fb7185' }}>
              {fmt(signal.stopLoss)}
            </div>
          </div>
        </div>

        {/* Breakeven Rule Box */}
        <div
          style={{
            background: 'rgba(56, 189, 248, 0.08)',
            border: '1px solid rgba(56, 189, 248, 0.3)',
            borderRadius: 6,
            padding: '8px 10px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <ShieldCheck size={15} color="#38bdf8" />
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, color: '#7dd3fc' }}>
                BREAKEVEN (BE) RULE
              </div>
              <div style={{ fontSize: 11, color: '#cbd5e1' }}>
                Move SL → <span className="mono">{fmt(signal.breakeven)}</span> at{' '}
                <span className="mono" style={{ color: '#38bdf8', fontWeight: 600 }}>
                  {fmt(signal.breakevenTrigger)}
                </span>
              </div>
            </div>
          </div>
          <span className="mono" style={{ fontSize: 11, color: '#38bdf8', fontWeight: 700 }}>
            R:R 1:{signal.riskReward}
          </span>
        </div>

        {/* Take Profit Ladder */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: 6,
          }}
        >
          {[
            { label: 'TP1 (Scale)', price: signal.tp1 },
            { label: 'TP2 (Core)', price: signal.tp2 },
            { label: 'TP3 (Runner)', price: signal.tp3 },
          ].map((tp) => (
            <div
              key={tp.label}
              style={{
                background: 'rgba(16, 185, 129, 0.08)',
                border: '1px solid rgba(16, 185, 129, 0.28)',
                borderRadius: 6,
                padding: '6px 8px',
              }}
            >
              <div
                style={{
                  fontSize: 10,
                  color: '#6ee7b7',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 3,
                }}
              >
                <Target size={10} /> {tp.label}
              </div>
              <div className="mono" style={{ fontSize: 13, fontWeight: 700, color: '#34d399' }}>
                {fmt(tp.price)}
              </div>
            </div>
          ))}
        </div>

        {/* Confluences */}
        <div>
          <div
            style={{
              fontSize: 11,
              fontWeight: 600,
              color: '#94a3b8',
              marginBottom: 5,
              display: 'flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            <Zap size={12} color="#22d3ee" /> INSTITUTIONAL CONFLUENCE ({signal.confluences.length}/5)
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {signal.confluences.map((c, idx) => (
              <div
                key={idx}
                style={{
                  fontSize: 11.5,
                  color: '#cbd5e1',
                  background: '#151c2a',
                  padding: '4px 8px',
                  borderRadius: 4,
                  borderLeft: '2px solid #22d3ee',
                }}
              >
                {c}
              </div>
            ))}
          </div>
        </div>

        {/* Share & Publish Actions */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
          <button className="pill-btn" style={{ justifyContent: 'center' }} onClick={handleCopyText}>
            {copiedText ? <Check size={13} color="#10b981" /> : <Copy size={13} />}
            {copiedText ? 'Copied' : 'Copy Card'}
          </button>
          <button className="pill-btn" style={{ justifyContent: 'center' }} onClick={handleCopyLink}>
            {copiedLink ? <Check size={13} color="#10b981" /> : <Link2 size={13} />}
            {copiedLink ? 'Link Ready' : 'Share URL'}
          </button>
          <button
            className="pill-btn active"
            style={{ justifyContent: 'center' }}
            onClick={handlePublish}
          >
            {published ? <Check size={13} /> : <Send size={13} />}
            {published ? 'Shared!' : 'Publish'}
          </button>
        </div>

        {/* Telegram Bot Alert Sender */}
        <div
          style={{
            background: '#151c2a',
            border: '1px solid #1e293b',
            borderRadius: 6,
            padding: '8px 10px',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: '#38bdf8' }}>
              TELEGRAM BOT ALERT
            </span>
            <div style={{ display: 'flex', gap: 5 }}>
              <button
                className="pill-btn"
                style={{ padding: '2px 7px', fontSize: 10.5 }}
                onClick={() => setShowTgConfig((v) => !v)}
              >
                {showTgConfig ? 'Hide Setup' : 'Setup'}
              </button>
              <button
                className="pill-btn active"
                style={{ padding: '2px 9px', fontSize: 10.5 }}
                onClick={handleSendTelegram}
              >
                <Send size={11} /> {tgStatus || 'Send to Telegram'}
              </button>
            </div>
          </div>

          {showTgConfig && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <input
                type="password"
                placeholder="Bot Token (from @BotFather)"
                value={tgToken}
                onChange={(e) => setTgToken(e.target.value)}
                style={{
                  background: '#0b0e14',
                  border: '1px solid #2d3b52',
                  borderRadius: 4,
                  padding: '5px 8px',
                  color: '#f1f5f9',
                  fontSize: 11,
                }}
              />
              <input
                type="text"
                placeholder="Chat ID or @channel_username"
                value={tgChatId}
                onChange={(e) => setTgChatId(e.target.value)}
                style={{
                  background: '#0b0e14',
                  border: '1px solid #2d3b52',
                  borderRadius: 4,
                  padding: '5px 8px',
                  color: '#f1f5f9',
                  fontSize: 11,
                }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
