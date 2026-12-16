// Уведомления в Telegram. Без токена бота сообщения просто печатаются в консоль сервера.
export async function sendTelegram(chatId, text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId) {
    console.log(`[уведомление, заглушка] -> ${chatId || '(чат не задан)'}:\n${text}\n`);
    return false;
  }
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    if (!r.ok) console.warn('Telegram ответил:', r.status, await r.text());
    return r.ok;
  } catch (e) {
    console.warn('Не удалось отправить в Telegram:', e.message);
    return false;
  }
}
