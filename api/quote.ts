/**
 * Lightweight TradingView quote proxy.
 *
 * The browser cannot always call scanner.tradingview.com directly because of
 * CORS. This endpoint keeps the last-mile quote same-origin and falls back to
 * gold-api if TradingView rate-limits the request.
 */

export default async function handler(_req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');

  try {
    const response = await fetch(
      'https://scanner.tradingview.com/symbol?symbol=FOREXCOM%3AXAUUSD&fields=close',
      {
        headers: {
          accept: 'application/json',
          'user-agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122 Safari/537.36',
          referer: 'https://www.tradingview.com/',
        },
      }
    );
    if (!response.ok) throw new Error(`TradingView HTTP ${response.status}`);
    const payload = await response.json();
    const close = Number(payload?.close);
    if (!Number.isFinite(close) || close <= 0) throw new Error('TradingView invalid close');
    return res.status(200).json({ close, source: 'tradingview', time: Date.now() });
  } catch (primaryError: any) {
    try {
      const response = await fetch('https://api.gold-api.com/price/XAU');
      if (!response.ok) throw new Error(`gold-api HTTP ${response.status}`);
      const payload = await response.json();
      const close = Number(payload?.price);
      if (!Number.isFinite(close) || close <= 0) throw new Error('gold-api invalid price');
      return res.status(200).json({
        close,
        source: 'gold-api',
        warning: primaryError?.message || 'TradingView unavailable',
        time: Date.now(),
      });
    } catch (fallbackError: any) {
      return res.status(502).json({
        error: primaryError?.message || 'quote unavailable',
        fallbackError: fallbackError?.message || 'fallback unavailable',
      });
    }
  }
}
