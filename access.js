// Доступ до адмінки: перевірка даних Telegram Mini App, власники магазинів, коди запрошення.
import crypto from 'node:crypto';
import db from './db.js';

// Спільний стан бота: імʼя бота потрібне для посилань-запрошень. Кешується на час життя екземпляра.
export const state = { botUsername: '' };

// Перевірка підпису initData за документацією Telegram: HMAC-SHA256 від рядка даних, ключ = HMAC("WebAppData", токен бота).
// Повертає обʼєкт користувача або null, якщо підпис невірний чи дані застарілі.
export function verifyInitData(initData, token, maxAgeSec = 24 * 3600) {
  if (!initData || !token) return null;
  let params;
  try { params = new URLSearchParams(initData); } catch { return null; }
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) return null;
  params.delete('hash');
  const data = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const calc = crypto.createHmac('sha256', secret).update(data).digest();
  const given = Buffer.from(hash, 'hex');
  if (given.length !== calc.length || !crypto.timingSafeEqual(given, calc)) return null;
  const authDate = Number(params.get('auth_date'));
  if (!authDate || Date.now() / 1000 - authDate > maxAgeSec) return null;
  try {
    const user = JSON.parse(params.get('user') || 'null');
    return user && user.id ? user : null;
  } catch { return null; }
}

// Перевірка проти токенів усіх ботів (зараз один; пізніше можна додати токен бота кожного магазину)
export function verifyAnyBot(initData) {
  for (const token of [process.env.TELEGRAM_BOT_TOKEN].filter(Boolean)) {
    const user = verifyInitData(initData, token);
    if (user) return user;
  }
  return null;
}

export const superIds = () => String(process.env.SUPERADMIN_TG_IDS || '').split(/[,\s]+/).filter(Boolean);
export const isSuperTg = id => superIds().includes(String(id));
export const ownerShopIds = async tgId => (await db.all('SELECT shop_id FROM owners WHERE tg_user_id = ?', String(tgId))).map(r => r.shop_id);

// Код без схожих символів (0/O, 1/I), 8 знаків
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export async function createInvite(shopId) {
  const bytes = crypto.randomBytes(8);
  const code = Array.from(bytes, b => ALPHABET[b % ALPHABET.length]).join('');
  await db.run('UPDATE shops SET invite_code = ? WHERE id = ?', code, shopId);
  return code;
}

// Привʼязує Telegram-акаунт до магазину за кодом. Код одноразовий. Чат власника стає чатом для замовлень.
export async function redeemInvite(code, tgId, name, chatId) {
  const clean = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{8}$/.test(clean)) return null;
  const shop = await db.get("SELECT * FROM shops WHERE invite_code = ? AND invite_code <> ''", clean);
  if (!shop) return null;
  await db.batch([
    { sql: 'INSERT OR IGNORE INTO owners (shop_id, tg_user_id, name) VALUES (?, ?, ?)', args: [shop.id, String(tgId), String(name || '')] },
    { sql: "UPDATE shops SET invite_code = '', manager_chat = ? WHERE id = ?", args: [String(chatId), shop.id] },
  ]);
  return shop;
}
