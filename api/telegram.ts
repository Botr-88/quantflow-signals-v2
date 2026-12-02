/**
 * Optional Vercel Serverless Endpoint for sending FOREX.com XAU/USD signals to Telegram.
 * Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in Vercel Environment Variables,
 * or pass botToken/chatId from the authenticated client settings.
 */
declare const process: { env: Record<string, string | undefined> };

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const botToken = body.botToken || process.env.TELEGRAM_BOT_TOKEN;
    const chatId = body.chatId || process.env.TELEGRAM_CHAT_ID;
    const text = body.text;

    if (!botToken || !chatId || !text) {
      return res.status(400).json({ error: 'Missing botToken, chatId, or text' });
    }

    const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
    });

    const data = await tgRes.json();
    if (!tgRes.ok || !data.ok) {
      return res.status(400).json({ error: data.description || 'Telegram API error' });
    }

    return res.status(200).json({ ok: true, messageId: data.result?.message_id });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Telegram proxy error' });
  }
}
