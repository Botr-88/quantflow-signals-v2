/**
 * Optional Vercel Serverless Proxy for FOREX.com (City Index / GAIN Capital) REST API.
 * Set FOREXCOM_USERNAME, FOREXCOM_PASSWORD, and FOREXCOM_APPKEY in Vercel Environment Variables
 * to stream authenticated XAU/USD OHLC bars directly from FOREX.com.
 */
declare const process: { env: Record<string, string | undefined> };

export default async function handler(req: any, res: any) {
  const username = process.env.FOREXCOM_USERNAME;
  const password = process.env.FOREXCOM_PASSWORD;
  const appKey = process.env.FOREXCOM_APPKEY;

  if (!username || !password || !appKey) {
    return res.status(501).json({
      configured: false,
      error:
        'FOREX.com CIAPI credentials not configured. Set FOREXCOM_USERNAME, FOREXCOM_PASSWORD, and FOREXCOM_APPKEY in Vercel Environment Variables.',
    });
  }

  try {
    const intervalMap: Record<string, { interval: string; span: number }> = {
      '1m': { interval: 'MINUTE', span: 1 },
      '5m': { interval: 'MINUTE', span: 5 },
      '15m': { interval: 'MINUTE', span: 15 },
      '1H': { interval: 'HOUR', span: 1 },
      '4H': { interval: 'HOUR', span: 4 },
    };

    const tf = String(req.query?.tf || '15m');
    const cfg = intervalMap[tf] || intervalMap['15m'];

    // 1. Authenticate session
    const sessionRes = await fetch('https://ciapi.cityindex.com/TradingAPI/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        UserName: username,
        Password: password,
        AppKey: appKey,
      }),
    });

    if (!sessionRes.ok) {
      return res.status(401).json({ configured: true, error: 'FOREX.com authentication failed' });
    }
    const sessionData = await sessionRes.json();
    const session = sessionData.Session;

    // 2. Lookup XAU/USD MarketId
    const searchRes = await fetch(
      'https://ciapi.cityindex.com/TradingAPI/market/fullsearchwithtags?searchTerm=XAU/USD&maxResults=5',
      {
        headers: { Session: session, UserName: username },
      }
    );
    const searchData = await searchRes.json();
    const market = searchData?.Markets?.[0];
    if (!market?.MarketId) {
      return res.status(404).json({ configured: true, error: 'XAU/USD MarketId not found' });
    }

    // 3. Fetch OHLC PriceBars
    const barsRes = await fetch(
      `https://ciapi.cityindex.com/TradingAPI/market/${market.MarketId}/barhistory?interval=${cfg.interval}&span=${cfg.span}&PriceBars=160`,
      {
        headers: { Session: session, UserName: username },
      }
    );
    const barsData = await barsRes.json();

    return res.status(200).json({
      configured: true,
      broker: 'FOREX.com',
      symbol: 'XAU/USD',
      marketId: market.MarketId,
      bars: barsData?.PriceBars || [],
    });
  } catch (err: any) {
    return res.status(500).json({ configured: true, error: err?.message || 'Proxy error' });
  }
}
