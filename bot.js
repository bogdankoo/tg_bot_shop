// Бот Telegram. Два режими отримання повідомлень:
//  - вебхук (Vercel): Telegram сам надсилає оновлення на /api/telegram, їх обробляє handleUpdate;
//  - long polling (локально): startPolling() сам опитує Telegram, зовнішня адреса не потрібна.
//
//  /start [магазин]      відкрити магазин покупцеві
//  /start owner_КОД      привʼязати власника магазину за кодом-запрошенням (посилання генерується в адмінці)
//  /owner КОД            те саме командою
//  /admin                відкрити адмінку (лише власникам і суперадмінам)
//  /manager [магазин]    отримувати замовлення в цей чат (лише власникам)
//  /id                   показати свій Telegram ID
import crypto from 'node:crypto';
import db from './db.js';
import { state, redeemInvite, ownerShopIds, isSuperTg } from './access.js';

const token = () => process.env.TELEGRAM_BOT_TOKEN;

async function call(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(30000),
  });
  return r.json();
}

// Секрет вебхука: Telegram додає його в заголовок X-Telegram-Bot-Api-Secret-Token, ми перевіряємо його на кожному запиті
export const webhookSecret = () => process.env.TELEGRAM_WEBHOOK_SECRET || crypto.createHash('sha256').update(`webhook:${token()}`).digest('hex').slice(0, 32);

export async function botUsername() {
  if (state.botUsername) return state.botUsername;
  if (!token()) return '';
  try { const me = await call('getMe'); if (me.ok) state.botUsername = me.result.username; } catch { /* немає звʼязку */ }
  return state.botUsername;
}

const shopBySlug = slug => db.get('SELECT * FROM shops WHERE slug = ?', String(slug || ''));
const defaultSlug = () => process.env.DEFAULT_SHOP || 'street';
const envBase = () => (process.env.VERCEL ? '' : process.env.PUBLIC_URL || '');
const baseOf = ctx => String(ctx?.baseUrl || envBase()).replace(/\/$/, '');

// Мова повідомлень бота: українська для uk/ru, інакше англійська. У самому застосунку мову обирає користувач.
const botLang = msg => (/^(uk|ru)/i.test(msg.from?.language_code || '') ? 'uk' : 'en');
const say = (lang, uk, en) => (lang === 'en' ? en : uk);
const reply = (chatId, text, extra) => call('sendMessage', { chat_id: chatId, text, ...extra });

const adminButton = (lang, ctx) => {
  const base = baseOf(ctx);
  if (!base) return undefined;
  return { reply_markup: { inline_keyboard: [[{ text: say(lang, 'Відкрити адмінку', 'Open admin'), web_app: { url: `${base}/admin.html` } }]] } };
};

// Магазини, якими користувач може керувати
async function managedShops(userId) {
  if (isSuperTg(userId)) return db.all('SELECT * FROM shops ORDER BY id');
  const ids = await ownerShopIds(userId);
  return ids.length ? db.all(`SELECT * FROM shops WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id`, ...ids) : [];
}

async function redeem(msg, code, ctx) {
  const lang = botLang(msg);
  const name = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ');
  const shop = await redeemInvite(code, msg.from.id, name, msg.chat.id);
  if (!shop) {
    return reply(msg.chat.id, say(lang,
      'Код запрошення недійсний або вже використаний. Попросіть нове посилання в того, хто підключає ваш магазин.',
      'The invitation code is invalid or has already been used. Ask for a new link.'));
  }
  return reply(msg.chat.id, say(lang,
    `Готово! Ви власник магазину «${shop.name}». Нові замовлення надходитимуть у цей чат.\nАдмінка відкривається кнопкою нижче або командою /admin.`,
    `Done! You are now an owner of "${shop.name}". New orders will arrive in this chat.\nOpen the admin with the button below or with /admin.`), adminButton(lang, ctx));
}

async function onMessage(msg, ctx) {
  const chatId = msg.chat.id;
  const text = String(msg.text || '').trim();
  const lang = botLang(msg);
  const [cmdRaw, ...args] = text.split(/\s+/);
  const cmd = cmdRaw.replace(/@\w+$/, '').toLowerCase(); // /start@mybot -> /start

  if (cmd === '/start') {
    const arg = args[0] || '';
    if (arg.startsWith('owner_')) return redeem(msg, arg.slice(6), ctx);
    const shop = (await shopBySlug(arg)) || (await shopBySlug(defaultSlug()));
    const base = baseOf(ctx);
    if (!shop) return;
    let tr = {};
    try { tr = JSON.parse(shop.i18n || '{}').en || {}; } catch { /* без перекладу */ }
    if (!base) return reply(chatId, say(lang, 'Магазин поки що недоступний.', 'The store is not available yet.'));
    const name = lang === 'en' ? (tr.name || shop.name) : shop.name;
    const about = lang === 'en' ? (tr.about || shop.about) : shop.about;
    return reply(chatId, lang === 'en' ? `${name}. ${about}\nOpen the store with the button below.` : `«${name}». ${about}\nВідкрийте магазин кнопкою нижче.`, {
      reply_markup: { inline_keyboard: [[{ text: say(lang, 'Відкрити магазин', 'Open store'), web_app: { url: `${base}/?shop=${shop.slug}` } }]] },
    });
  }

  if (cmd === '/owner') return redeem(msg, args[0], ctx);

  if (cmd === '/id') {
    return reply(chatId, say(lang, `Ваш Telegram ID: ${msg.from.id}`, `Your Telegram ID: ${msg.from.id}`));
  }

  if (cmd === '/admin') {
    if (!(await managedShops(msg.from.id)).length) {
      return reply(chatId, say(lang,
        'У вас немає доступу до адмінки. Щоб стати власником магазину, відкрийте посилання-запрошення, яке вам надіслали.',
        'You have no access to the admin. To become a shop owner, open the invitation link you were sent.'));
    }
    if (!baseOf(ctx)) return reply(chatId, say(lang, 'Адмінка поки що недоступна.', 'The admin is not available yet.'));
    return reply(chatId, say(lang, 'Адмінка магазину:', 'Shop admin:'), adminButton(lang, ctx));
  }

  if (cmd === '/manager') {
    const shops = await managedShops(msg.from.id);
    if (!shops.length) return reply(chatId, say(lang, 'Ця команда лише для власників магазинів.', 'This command is for shop owners only.'));
    const shop = args[0] ? shops.find(s => s.slug === args[0]) : (shops.length === 1 ? shops[0] : null);
    if (!shop) {
      return reply(chatId, say(lang,
        `Вкажіть магазин: /manager ${shops.map(s => s.slug).join(' або /manager ')}`,
        `Specify the shop: /manager ${shops.map(s => s.slug).join(' or /manager ')}`));
    }
    await db.run('UPDATE shops SET manager_chat = ? WHERE id = ?', String(chatId), shop.id);
    return reply(chatId, say(lang, `Готово. Замовлення магазину «${shop.name}» надходитимуть у цей чат.`, `Done. Orders of "${shop.name}" will arrive in this chat.`));
  }
}

// Точка входу для обох режимів: одне оновлення від Telegram. ctx.baseUrl = публічна адреса сайту (для кнопок web_app).
export async function handleUpdate(update, ctx = {}) {
  if (update?.message) await onMessage(update.message, ctx);
}

// ---------- налаштування Telegram ----------

// Кнопка «Магазин» біля поля вводу ведёт на магазин за замовчуванням
export async function refreshMenuButton(baseUrl) {
  if (!token()) return;
  const base = String(baseUrl || envBase()).replace(/\/$/, '');
  if (!base) { console.log('Бот: адреса сайту не задана, кнопка магазину не налаштована'); return; }
  const r = await call('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Магазин / Shop', web_app: { url: `${base}/?shop=${defaultSlug()}` } } });
  console.log(r.ok ? `Бот: кнопка меню веде на ${base}/?shop=${defaultSlug()}` : `Бот: кнопка меню не налаштувалась: ${r.description}`);
  return r;
}

async function setCommands() {
  await call('setMyCommands', { commands: [
    { command: 'start', description: 'Open the store' },
    { command: 'admin', description: 'Open the admin (owners)' },
    { command: 'manager', description: 'Receive orders in this chat' },
    { command: 'id', description: 'Show my Telegram ID' },
  ] });
  await call('setMyCommands', { language_code: 'uk', commands: [
    { command: 'start', description: 'Відкрити магазин' },
    { command: 'admin', description: 'Адмінка (для власників)' },
    { command: 'manager', description: 'Отримувати замовлення в цей чат' },
    { command: 'id', description: 'Мій Telegram ID' },
  ] });
}

// Підключення бота до сайту на Vercel: вебхук, кнопка меню, команди. Викликається з адмінки одним натисканням.
export async function setupWebhook(baseUrl) {
  if (!token()) throw new Error('Не задано TELEGRAM_BOT_TOKEN у змінних середовища.');
  const base = String(baseUrl).replace(/\/$/, '');
  const me = await call('getMe');
  if (!me.ok) throw new Error(`Telegram не прийняв токен бота: ${me.description || 'невідома помилка'}`);
  state.botUsername = me.result.username;
  const hook = await call('setWebhook', { url: `${base}/api/telegram`, secret_token: webhookSecret(), allowed_updates: ['message'], max_connections: 20 });
  if (!hook.ok) throw new Error(`Не вдалося встановити вебхук: ${hook.description}`);
  await refreshMenuButton(base);
  await setCommands();
  return { bot: me.result.username, webhook: `${base}/api/telegram` };
}

export async function webhookStatus(baseUrl) {
  if (!token()) return { configured: false, reason: 'Не задано TELEGRAM_BOT_TOKEN' };
  const me = await call('getMe');
  if (!me.ok) return { configured: false, reason: `Токен не прийнято: ${me.description}` };
  const info = (await call('getWebhookInfo')).result || {};
  const expected = `${String(baseUrl).replace(/\/$/, '')}/api/telegram`;
  return {
    configured: true, bot: me.result.username, webhook_url: info.url || '', expected_url: expected,
    connected: info.url === expected, pending: info.pending_update_count || 0, last_error: info.last_error_message || '',
  };
}

// ---------- локальний режим: long polling ----------
export async function startPolling({ onReady } = {}) {
  if (!token()) { console.log('Бот: TELEGRAM_BOT_TOKEN не задано, Telegram вимкнено'); return; }
  const me = await call('getMe').catch(() => null);
  if (!me?.ok) { console.warn('Бот: токен не прийнято Telegram'); return; }
  state.botUsername = me.result.username;
  console.log(`Бот: @${me.result.username} (локальний режим опитування)`);
  // Вебхук і опитування несумісні: знімаємо вебхук, якщо він був
  await call('deleteWebhook').catch(() => {});
  if (process.env.TUNNEL !== 'localhost.run') await refreshMenuButton();
  await setCommands();
  onReady?.();

  let offset = 0;
  for (;;) {
    try {
      const r = await call('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] });
      if (!r.ok) { await new Promise(res => setTimeout(res, 5000)); continue; }
      for (const u of r.result) {
        offset = u.update_id + 1;
        await handleUpdate(u).catch(e => console.warn('Бот:', e.message));
      }
    } catch {
      await new Promise(res => setTimeout(res, 5000));
    }
  }
}
