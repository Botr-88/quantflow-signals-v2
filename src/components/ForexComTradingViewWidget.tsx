import React, { useEffect, useRef } from 'react';
import { Timeframe } from '../types/trading';

interface ForexComTradingViewWidgetProps {
  timeframe: Timeframe;
}

const TV_INTERVAL: Record<Timeframe, string> = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '1H': '60',
  '4H': '240',
};

export const ForexComTradingViewWidget: React.FC<ForexComTradingViewWidgetProps> = ({
  timeframe,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    container.innerHTML = '';

    const widgetDiv = document.createElement('div');
    widgetDiv.className = 'tradingview-widget-container__widget';
    widgetDiv.style.height = '520px';
    widgetDiv.style.width = '100%';
    container.appendChild(widgetDiv);

    const script = document.createElement('script');
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.type = 'text/javascript';
    script.async = true;
    script.innerHTML = JSON.stringify({
      autosize: true,
      symbol: 'FOREXCOM:XAUUSD',
      interval: TV_INTERVAL[timeframe],
      timezone: 'Etc/UTC',
      theme: 'dark',
      style: '1',
      locale: 'en',
      backgroundColor: '#0b0f17',
      gridColor: 'rgba(30, 41, 59, 0.45)',
      allow_symbol_change: false,
      calendar: false,
      studies: ['STD;VWAP', 'STD;Volume', 'STD;RSI', 'STD;MACD'],
      support_host: 'https://www.tradingview.com',
    });

    container.appendChild(script);

    return () => {
      container.innerHTML = '';
    };
  }, [timeframe]);

  return (
    <div
      ref={containerRef}
      className="tradingview-widget-container"
      style={{ width: '100%', height: 520, background: '#0b0f17' }}
    />
  );
};
