// Локальний запуск: node server.js
// Сам код сайту лежить в app.js і однаково працює на Vercel (див. api/[...path].js).
// Тут додатково: роздача статичних файлів, бот у режимі опитування та безкоштовний тунель для Telegram.
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(root, '.env')); } catch { /* .env не обовʼязковий */ }

// Модулі імпортуємо після завантаження .env: db.js читає змінні середовища під час імпорту
const { handleRequest } = await import('./app.js');
const { ready, default: db } = await import('./db.js');
const bot = await import('./bot.js');

try { await ready(); } catch (e) { console.error('База даних не запустилась:', e.message); process.exit(1); }

const PORT = Number(process.env.PORT) || 3000;
const server = http.createServer((req, res) => { handleRequest(req, res); });

server.listen(PORT, () => {
  const mock = String(process.env.MOCK_AI).toLowerCase() !== 'false' || !process.env.ANTHROPIC_API_KEY;
  console.log(`Магазин:  http://localhost:${PORT}/?shop=street   |   http://localhost:${PORT}/?shop=istore`);
  console.log(`Адмінка:  http://localhost:${PORT}/admin.html`);
  console.log(`База: ${db.backend === 'turso' ? 'Turso (хмара)' : 'локальний SQLite (data/shop.db)'}`);
  console.log(`ШІ: ${mock ? 'заглушка (MOCK_AI)' : 'Claude API'}`);

  // TELEGRAM_MODE=polling (за замовчуванням): бот сам опитує Telegram. off: локально Telegram вимкнено
  // (потрібно, коли бота вже підключено до сайту на Vercel, інакше локальний запуск зніме вебхук).
  const mode = String(process.env.TELEGRAM_MODE || 'polling').toLowerCase();
  if (mode === 'polling') {
    bot.startPolling().catch(e => console.warn('Бот не запустився:', e.message));
  } else {
    console.log(`Telegram: локально вимкнено (TELEGRAM_MODE=${mode})`);
  }

  import('./tunnel.js').then(({ startTunnel }) => {
    startTunnel({
      port: PORT,
      onUrl: url => {
        process.env.PUBLIC_URL = url;
        return mode === 'polling' ? bot.refreshMenuButton(url) : undefined;
      },
    });
  }).catch(e => console.warn('Тунель не запустився:', e.message));
});
