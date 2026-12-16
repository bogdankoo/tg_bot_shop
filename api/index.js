// Точка входу для Vercel: усі запити /api/... (API, вебхук Telegram, фото товарів) обробляє app.js.
// vercel.json перенаправляє /api/* сюди й передає початковий шлях параметром __p. Статичні сторінки (public/) Vercel віддає сам.
import { handleRequest } from '../app.js';

export default async function handler(req, res) {
  const u = new URL(req.url, 'http://localhost');
  const original = u.searchParams.get('__p');
  // Початковий шлях беремо з __p. Якщо платформа не підставила його (лишилося «:path*») або не передала,
  // користуємося req.url: на Vercel там зазвичай початкова адреса запиту.
  if (original && original.startsWith('/api/') && !original.includes(':')) {
    u.searchParams.delete('__p');
    req.url = original + u.search;
  }
  await handleRequest(req, res, { serveStatic: false });
}
