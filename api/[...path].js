// Точка входу для Vercel: усі запити /api/... (API, вебхук Telegram, фото товарів) обробляє app.js.
// Статичні сторінки (public/) Vercel віддає сам.
import { handleRequest } from '../app.js';

export default async function handler(req, res) {
  // Vercel зазвичай залишає в req.url початкову адресу. Якщо ж там шлях самого файлу, відновлюємо його з параметра path.
  const u = new URL(req.url, 'http://localhost');
  if (!u.pathname.startsWith('/api/') || u.pathname.includes('[')) {
    const parts = [].concat(req.query?.path ?? u.searchParams.getAll('path'));
    const rest = new URLSearchParams(u.search);
    rest.delete('path');
    const qs = rest.toString();
    req.url = `/api/${parts.join('/')}${qs ? `?${qs}` : ''}`;
  }
  await handleRequest(req, res, { serveStatic: false });
}
