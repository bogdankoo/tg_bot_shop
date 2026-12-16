// Уся серверна логіка (API, вітрина, адмінка). Працює і локально (server.js), і на Vercel (api/index.js).
// handleRequest(req, res) обробляє один запит. База: див. db.js (локальний SQLite або Turso).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import db from './db.js';
import { reply } from './ai.js';
import { sendTelegram } from './notify.js';
import { parseCsv, rowToProduct, csvColumns } from './csv.js';
import * as access from './access.js';
import * as images from './images.js';
import * as bot from './bot.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(root, 'public');
const BODY_LIMIT = 4 * 1024 * 1024; // Vercel не приймає запити понад 4,5 МБ
const STATUSES = ['new', 'confirmed', 'shipped', 'done', 'canceled'];
const STATUS_LABEL = {
  uk: { new: 'Новий', confirmed: 'Підтверджено', shipped: 'Відправлено', done: 'Виконано', canceled: 'Скасовано' },
  en: { new: 'New', confirmed: 'Confirmed', shipped: 'Shipped', done: 'Completed', canceled: 'Canceled' },
};

// key + params дозволяють вітрині показати помилку обраною мовою; message завжди українською
class HttpError extends Error {
  constructor(code, message, key, params) { super(message); this.code = code; this.key = key; this.params = params; }
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.csv': 'text/csv; charset=utf-8', '.zip': 'application/zip', '.ico': 'image/x-icon',
};

// ---------- утиліти ----------

const send = (res, code, body, type = 'application/json; charset=utf-8', cache = 'no-store') => {
  // після відмови на завеликий запит закриваємо зʼєднання: решту тіла ми не читали, повторно його використовувати не можна
  res.writeHead(code, { 'content-type': type, 'cache-control': cache, ...(code === 413 ? { connection: 'close' } : {}) });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
};

async function readBody(req, limit = BODY_LIMIT) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new HttpError(413, `Запит завеликий (максимум ${Math.round(limit / 1048576)} МБ)`);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'Некоректний JSON'); }
}

// Публічна адреса сайту: зі змінної PUBLIC_URL або із заголовків запиту (на Vercel це ваш домен)
function baseUrlOf(req, { fromRequest = false } = {}) {
  // На Vercel PUBLIC_URL ігноруємо: стара адреса тунелю в змінній ламала кнопки бота. Домен беремо із запиту.
  const env = process.env.VERCEL ? '' : String(process.env.PUBLIC_URL || '').replace(/\/$/, '');
  if (env && !fromRequest) return env;
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  const proto = req.headers['x-forwarded-proto'] || (/^localhost|^127\./.test(host) ? 'http' : 'https');
  return host ? `${String(proto).split(',')[0]}://${String(host).split(',')[0]}` : '';
}

const getShop = slug => db.get('SELECT * FROM shops WHERE slug = ?', String(slug || ''));
const needShop = async slug => {
  const s = await getShop(slug);
  if (!s) throw new HttpError(404, 'Магазин не знайдено', 'SHOP_NOT_FOUND');
  return s;
};

const normLang = l => (l === 'en' ? 'en' : 'uk');
const parseJson = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };

// Фото товару зберігаються в одному полі через «|»: перше стає обкладинкою, решта потрапляє в галерею
const imageList = s => String(s || '').split('|').map(x => x.trim()).filter(Boolean);
const cleanImages = s => imageList(s).filter(x => /^(\/api)?\/uploads\/[A-Za-z0-9._-]+$/.test(x) || /^https?:\/\//i.test(x)).slice(0, 8).join('|');

const productOut = p => ({
  id: p.id, title: p.title, category: p.category, brand: p.brand, price: p.price, old_price: p.old_price,
  description: p.description, options: parseJson(p.options, {}), specs: parseJson(p.specs, {}),
  images: imageList(p.image).length ? imageList(p.image) : [0, 1, 2].map(v => `/api/img/${p.id}?v=${v}`),
  image: p.image, stock: p.stock, is_new: !!p.is_new, active: !!p.active,
  tr: parseJson(p.i18n, {}),
});

const shopOut = s => ({
  slug: s.slug, name: s.name, kind: s.kind, currency: s.currency, accent: s.accent, about: s.about,
  delivery_text: s.delivery_text, returns_text: s.returns_text, payment_text: s.payment_text,
  pickup_address: s.pickup_address, tr: parseJson(s.i18n, {}),
});

const shopFull = s => ({ ...s, tr: parseJson(s.i18n, {}) });

const activeProducts = async shopId =>
  (await db.all('SELECT * FROM products WHERE shop_id = ? AND active = 1 ORDER BY id', shopId)).map(productOut);

// ---------- авторизація адмінки ----------
// Два способи входу:
//  1) Telegram: заголовок x-tg-init-data (підпис перевіряється), доступ мають власники магазинів і суперадміни з SUPERADMIN_TG_IDS;
//  2) пароль ADMIN_TOKEN (заголовок x-admin-token) = суперадмін із браузера.

const failLog = []; // часи невдалих спроб пароля: проти підбору (на Vercel діє в межах одного екземпляра)
const tooManyFails = () => {
  const now = Date.now();
  while (failLog.length && now - failLog[0] > 10 * 60 * 1000) failLog.shift();
  return failLog.length >= 15;
};

async function authenticate(req) {
  const pass = req.headers['x-admin-token'];
  const init = req.headers['x-tg-init-data'];

  if (init) {
    const user = access.verifyAnyBot(String(init));
    if (!user) throw new HttpError(401, 'Сесія Telegram недійсна. Відкрийте адмінку з бота ще раз', 'BAD_TG');
    const sup = access.isSuperTg(user.id);
    const shopIds = await access.ownerShopIds(user.id);
    if (!sup && !shopIds.length) throw new HttpError(403, 'У цього акаунта немає доступу до жодного магазину', 'NOT_OWNER');
    const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || String(user.id);
    return { isSuper: sup, via: 'telegram', tgId: String(user.id), name, shopIds };
  }

  if (pass) {
    if (tooManyFails()) throw new HttpError(429, 'Забагато невдалих спроб. Спробуйте за кілька хвилин', 'TOO_MANY');
    const expected = String(process.env.ADMIN_TOKEN || '');
    const a = Buffer.from(String(pass)), b = Buffer.from(expected);
    if (expected && a.length === b.length && crypto.timingSafeEqual(a, b)) return { isSuper: true, via: 'password', tgId: '', name: 'Адміністратор', shopIds: [] };
    failLog.push(Date.now());
    throw new HttpError(401, 'Неправильний пароль адмінки', 'BAD_PASSWORD');
  }

  throw new HttpError(401, 'Потрібен вхід', 'NO_AUTH');
}

const canAccess = (auth, shop) => auth.isSuper || auth.shopIds.includes(shop.id);
async function needAccess(auth, slug) {
  const shop = await needShop(slug);
  if (!canAccess(auth, shop)) throw new HttpError(403, 'Немає доступу до цього магазину', 'NO_ACCESS');
  return shop;
}
const needSuper = auth => { if (!auth.isSuper) throw new HttpError(403, 'Це може лише адміністратор системи', 'SUPER_ONLY'); };

// ---------- товари: очищення вхідних даних ----------

// Англійська версія товару. Варіанти й характеристики перекладаються за позицією, тому їх структура має збігатися з українською.
function cleanEn(b, options, specs) {
  if (b.en === undefined) return null; // не чіпаємо наявний переклад
  const e = b.en && typeof b.en === 'object' ? b.en : {};
  const s = v => String(v ?? '').trim();
  const out = { title: s(e.title), category: s(e.category), brand: s(e.brand), description: s(e.description) };
  for (const k of Object.keys(out)) if (!out[k]) delete out[k];

  const eo = {};
  for (const [k, v] of Object.entries(e.options && typeof e.options === 'object' ? e.options : {})) {
    const list = (Array.isArray(v) ? v : []).map(s).filter(Boolean);
    if (k.trim() && list.length) eo[k.trim()] = list;
  }
  const og = Object.keys(options), eg = Object.keys(eo);
  if (og.length && eg.length === og.length && og.every((g, i) => options[g].length === eo[eg[i]].length)) out.options = eo;

  const es = {};
  for (const [k, v] of Object.entries(e.specs && typeof e.specs === 'object' ? e.specs : {})) if (k.trim() && s(v)) es[k.trim()] = s(v);
  const sk = Object.keys(specs);
  if (sk.length && Object.keys(es).length === sk.length) out.specs = es;

  return Object.keys(out).length ? JSON.stringify({ en: out }) : '{}';
}

function cleanProduct(b) {
  const title = String(b.title || '').trim();
  if (!title) throw new HttpError(400, 'Вкажіть назву');
  const price = Math.round(Number(b.price));
  if (!Number.isFinite(price) || price < 0) throw new HttpError(400, 'Некоректна ціна');
  const old = b.old_price === '' || b.old_price == null ? null : Math.round(Number(b.old_price));
  const stock = b.stock === '' || b.stock == null ? 0 : Math.round(Number(b.stock));
  const obj = o => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
  const options = {};
  for (const [k, v] of Object.entries(obj(b.options))) {
    const list = (Array.isArray(v) ? v : []).map(x => String(x).trim()).filter(Boolean);
    if (k.trim() && list.length) options[k.trim()] = list;
  }
  const specs = {};
  for (const [k, v] of Object.entries(obj(b.specs))) if (k.trim() && String(v).trim()) specs[k.trim()] = String(v).trim();
  return {
    title, price,
    category: String(b.category || '').trim(), brand: String(b.brand || '').trim(),
    old_price: Number.isFinite(old) && old > price ? old : null,
    description: String(b.description || '').trim(),
    options: JSON.stringify(options), specs: JSON.stringify(specs),
    image: cleanImages(b.image),
    stock: Number.isFinite(stock) && stock >= 0 ? stock : 0,
    is_new: b.is_new ? 1 : 0, active: b.active === false || b.active === 0 ? 0 : 1,
    i18n: cleanEn(b, options, specs),
  };
}

const SQL_INSERT_PRODUCT = `INSERT INTO products
  (shop_id, title, category, brand, price, old_price, description, options, specs, image, stock, is_new, active, i18n)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
const SQL_UPDATE_PRODUCT = `UPDATE products SET
  title=?, category=?, brand=?, price=?, old_price=?, description=?, options=?, specs=?, image=?, stock=?, is_new=?, active=?, i18n=COALESCE(?, i18n)
  WHERE id=? AND shop_id=?`;
const pvals = c => [c.title, c.category, c.brand, c.price, c.old_price, c.description, c.options, c.specs, c.image, c.stock, c.is_new, c.active];
const insertArgs = (shopId, c) => [shopId, ...pvals(c), c.i18n ?? '{}'];
const updateArgs = (shopId, id, c) => [...pvals(c), c.i18n, id, shopId];

const orderOut = o => ({ ...o, items: parseJson(o.items, []), status_label: STATUS_LABEL.uk[o.status] });

function placeholderSvg(title, id, v) {
  const palette = ['#e7e3dc', '#d9dfe3', '#dfe5da', '#e8dede', '#dcdfe8', '#e4e0d4'];
  const bg = palette[(id + v) % palette.length];
  const words = String(title).split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > 16 && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const text = lines.slice(0, 3).map((l, i) =>
    `<text x="300" y="${360 + i * 38 - (Math.min(lines.length, 3) - 1) * 19}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="30" fill="#3d3d3a">${esc(l)}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 750"><rect width="600" height="750" fill="${bg}"/>${text}</svg>`;
}

// ---------- імпорт каталогу ----------
// Колонка «фото»: імена файлів із ZIP (браузер сам завантажує їх і передає photoMap) та/або посилання на картинки, кілька значень через «|».

const imageTokens = s => String(s || '').split(/[|\n]/).map(x => x.trim()).filter(Boolean);
const UPLOAD_URL = /^(\/api)?\/uploads\/[0-9a-f]{16}\.(png|jpg|webp)$/;

// Видаляє з бази фото, якими більше не користується жоден товар (після заміни фото або повторного імпорту)
async function dropUnreferenced(urls) {
  for (const u of new Set(urls)) {
    if (!UPLOAD_URL.test(u)) continue;
    const name = u.split('/').pop();
    const used = await db.get("SELECT 1 AS x FROM products WHERE ('|' || image || '|') LIKE ?", `%/uploads/${name}|%`);
    if (!used) await db.run('DELETE FROM images WHERE name = ?', name);
  }
}

// Таблиця за посиланням (наприклад, Google Sheets як CSV)
async function fetchSheet(urlStr) {
  try { new URL(String(urlStr)); } catch { throw new HttpError(400, 'Некоректне посилання'); }
  try { return await images.fetchText(String(urlStr)); }
  catch (e) { throw new HttpError(400, `Не вдалося завантажити таблицю: ${e.message}. Відкрийте доступ «усім за посиланням» і візьміть посилання виду …/export?format=csv.`); }
}

// Перевірка файлу перед імпортом: нічого не записує і не скачує, лише показує, що вийде.
// fileNames: імена картинок з ZIP (їх знає браузер), null якщо архіву немає.
async function checkImport(shop, csvText, fileNames = null, zipInfo = null) {
  const rows = parseCsv(csvText);
  const columns = csvColumns(csvText);
  const fields = new Set(columns.map(c => c.field).filter(Boolean));
  const out = {
    total: rows.length, valid: 0, willCreate: 0, willUpdate: 0, errors: [], duplicates: [],
    columns, missingRequired: ['title', 'price'].filter(f => !fields.has(f)),
    photos: { found: 0, urls: 0, missing: [], noArchive: 0 }, unused: [], preview: [], zip: zipInfo, matched: [],
  };
  const existing = new Set((await db.all('SELECT title FROM products WHERE shop_id = ?', shop.id)).map(r => r.title));
  const seen = new Map();

  // імʼя файлу в архіві шукаємо спершу за повним шляхом, потім лише за імʼям
  const keys = fileNames ? fileNames.map(n => images.normName(n)) : null;
  const byBase = new Map();
  if (keys) for (const k of keys) { const b = path.posix.basename(k); if (!byBase.has(b)) byBase.set(b, k); }
  const find = tok => { if (!keys) return null; const k = images.normName(tok); return keys.includes(k) ? k : byBase.get(path.posix.basename(k)) || null; };
  const used = new Set();
  const matched = new Map(); // key -> Set(tokens): один файл може бути названий у таблиці по-різному

  rows.forEach((row, i) => {
    try {
      const p = rowToProduct(row);
      out.valid++;
      if (existing.has(p.title)) out.willUpdate++; else out.willCreate++;
      seen.set(p.title, (seen.get(p.title) || 0) + 1);
      const photos = imageTokens(row.image).map(token => {
        if (/^https?:\/\//i.test(token)) { out.photos.urls++; return { token, status: 'url' }; }
        if (!keys) { out.photos.noArchive++; return { token, status: 'noarchive' }; }
        const key = find(token);
        if (key) { out.photos.found++; used.add(key); if (!matched.has(key)) matched.set(key, new Set()); matched.get(key).add(token); return { token, status: 'ok' }; }
        out.photos.missing.push(`Рядок ${i + 2}: «${token}»`);
        return { token, status: 'missing' };
      });
      if (out.preview.length < 6) out.preview.push({ row: i + 2, title: p.title, category: p.category, price: p.price, stock: p.stock, options: Object.keys(p.options).length, photos });
    } catch (e) { out.errors.push(`Рядок ${i + 2}: ${e.message}`); }
  });
  out.duplicates = [...seen].filter(([, n]) => n > 1).map(([t, n]) => `«${t}» (${n} рази)`);
  if (keys) {
    out.unused = [...new Set(keys)].filter(k => !used.has(k)).slice(0, 20);
    out.matched = [...matched].map(([key, tokens]) => ({ key, tokens: [...tokens] }));
  }
  return out;
}

async function runImport(shop, csvText, { photoMap = null, download = true } = {}) {
  const rows = parseCsv(csvText);
  if (!rows.length) throw new HttpError(400, 'У таблиці немає рядків із товарами');
  if (rows.length > 1000) throw new HttpError(400, 'Забагато рядків за один імпорт (максимум 1000)');
  const result = { created: 0, updated: 0, errors: [], warnings: [], images: 0 };

  // 1) Картинки: кожне унікальне посилання чи імʼя файлу перетворюємо на адресу /uploads/…
  const tokenUrl = new Map();
  const tokenWhy = new Map();
  const tokens = [...new Set(rows.flatMap(r => imageTokens(r.image)))].slice(0, 400);
  const resolveToken = async tok => {
    try {
      if (/^https?:\/\//i.test(tok)) {
        tokenUrl.set(tok, download ? await images.downloadImage(tok) : tok);
      } else if (photoMap && UPLOAD_URL.test(String(photoMap[tok] || ''))) {
        tokenUrl.set(tok, photoMap[tok]);
      } else if (photoMap) {
        throw new Error('фото не вдалося завантажити');
      } else {
        throw new Error('вкажіть посилання або завантажте ZIP разом із картинками');
      }
    } catch (e) { tokenUrl.set(tok, null); tokenWhy.set(tok, e.message); }
  };
  const queue = [...tokens];
  await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await resolveToken(queue.shift()); }));

  // 2) Товари: нові додаємо, з такою самою назвою оновлюємо (фото не стираємо, якщо в рядку їх немає)
  const existing = new Map((await db.all('SELECT * FROM products WHERE shop_id = ?', shop.id)).map(r => [r.title, r]));
  const present = new Set(csvColumns(csvText).map(c => c.field).filter(Boolean)); // які колонки є у файлі
  const final = new Map(); // title -> { c, ex }: якщо назва повторюється, лишається останній рядок
  rows.forEach((row, i) => {
    try {
      const prod = rowToProduct(row);
      const toks = imageTokens(row.image);
      const urls = toks.map(t => tokenUrl.get(t)).filter(Boolean);
      for (const t of toks) if (!tokenUrl.get(t)) result.warnings.push(`Рядок ${i + 2}: фото «${t}» не завантажено (${tokenWhy.get(t) || 'невідома причина'})`);
      const ex = existing.get(prod.title);
      // Для наявного товару змінюємо лише колонки, які є у файлі: таблиця «назва, ціна» не стирає варіанти й опис
      const data = ex ? {
        title: prod.title, price: prod.price,
        category: present.has('category') ? prod.category : ex.category,
        brand: present.has('brand') ? prod.brand : ex.brand,
        old_price: present.has('old_price') ? prod.old_price : ex.old_price,
        description: present.has('description') ? prod.description : ex.description,
        options: present.has('options') ? prod.options : parseJson(ex.options, {}),
        specs: present.has('specs') ? prod.specs : parseJson(ex.specs, {}),
        stock: present.has('stock') ? prod.stock : ex.stock,
        is_new: !!ex.is_new, active: !!ex.active,
        image: urls.join('|'),
      } : { ...prod, image: urls.join('|'), active: true };
      const c = cleanProduct(data);
      final.set(c.title, { c, ex, urls: urls.length });
    } catch (e) { result.errors.push(`Рядок ${i + 2}: ${e.message}`); }
  });

  const stmts = [];
  const replaced = []; // старі фото, які замінили новими
  for (const { c, ex, urls } of final.values()) {
    if (ex) {
      if (!c.image) c.image = ex.image; else if (c.image !== ex.image) replaced.push(...imageList(ex.image));
      stmts.push({ sql: SQL_UPDATE_PRODUCT, args: updateArgs(shop.id, ex.id, c) });
      result.updated++;
    } else {
      stmts.push({ sql: SQL_INSERT_PRODUCT, args: insertArgs(shop.id, c) });
      result.created++;
    }
    result.images += urls;
  }
  await db.batch(stmts); // усе або нічого
  await dropUnreferenced(replaced);
  result.warnings_total = result.warnings.length;
  result.warnings = result.warnings.slice(0, 30);
  return result;
}

// ---------- налаштування магазину ----------

const SETTINGS_TEXT = ['name', 'about', 'delivery_text', 'returns_text', 'payment_text', 'pickup_address'];

function settingsOut(shop) {
  const en = parseJson(shop.i18n, {}).en || {};
  return {
    slug: shop.slug, kind: shop.kind, currency: shop.currency, accent: shop.accent,
    uk: Object.fromEntries(SETTINGS_TEXT.map(k => [k, shop[k]])),
    en: Object.fromEntries(SETTINGS_TEXT.map(k => [k, en[k] || ''])),
    manager_connected: !!shop.manager_chat,
  };
}

async function saveSettings(shop, b) {
  const uk = b.uk || {}, en = b.en || {};
  const s = (v, max = 600) => String(v ?? '').trim().slice(0, max);
  const name = s(uk.name, 80);
  if (!name) throw new HttpError(400, 'Вкажіть назву магазину');
  const accent = /^#[0-9a-fA-F]{6}$/.test(String(b.accent)) ? String(b.accent) : shop.accent;
  const currency = s(b.currency, 4) || shop.currency;
  const prev = parseJson(shop.i18n, {});
  const enOut = {};
  for (const k of SETTINGS_TEXT) { const v = s(en[k], k === 'name' ? 80 : 600); if (v) enOut[k] = v; }
  const i18n = { ...prev, en: enOut };
  await db.run(`UPDATE shops SET name=?, about=?, delivery_text=?, returns_text=?, payment_text=?, pickup_address=?, accent=?, currency=?, i18n=? WHERE id=?`,
    name, s(uk.about), s(uk.delivery_text), s(uk.returns_text), s(uk.payment_text), s(uk.pickup_address, 200), accent, currency, JSON.stringify(i18n), shop.id);
}

// Сповіщення не повинні ламати основну дію: помилка Telegram лише потрапляє в лог
const notify = async (chatId, text) => { try { await sendTelegram(chatId, text); } catch (e) { console.warn('Сповіщення не надіслано:', e.message); } };

// ---------- віддача картинок ----------

async function serveUpload(res, name) {
  const img = await images.getImage(decodeURIComponent(name));
  if (!img) return send(res, 404, 'Не знайдено', 'text/plain; charset=utf-8');
  res.writeHead(200, { 'content-type': img.mime, 'cache-control': 'public, max-age=31536000, immutable' });
  res.end(img.data);
}

async function servePlaceholder(res, id, url) {
  const row = await db.get('SELECT title, i18n FROM products WHERE id = ?', Number(id));
  const title = url.searchParams.get('l') === 'en' ? (parseJson(row?.i18n, {}).en?.title || row?.title) : row?.title;
  send(res, 200, placeholderSvg(title || '', Number(id), Number(url.searchParams.get('v')) || 0), 'image/svg+xml', 'public, max-age=300');
}

// ---------- API ----------

async function api(req, res, url, p) {
  const q = url.searchParams;
  const m = req.method;

  // Фото товарів і сірі заглушки. Адреси /api/..., щоб на Vercel усе йшло через один маршрут.
  const upm = p.match(/^\/api\/uploads\/([^/]+)$/);
  if (upm && m === 'GET') return serveUpload(res, upm[1]);
  const imm = p.match(/^\/api\/img\/(\d+)$/);
  if (imm && m === 'GET') return servePlaceholder(res, imm[1], url);

  // ---- службове ----
  if (p === '/api/health' && m === 'GET') {
    let ok = false, error = '';
    try { await db.get('SELECT 1 AS ok'); ok = true; } catch (e) { error = e.message; }
    return send(res, ok ? 200 : 500, {
      ok, db: db.backend, error,
      env: { turso_url: !!process.env.TURSO_DATABASE_URL, turso_token: !!process.env.TURSO_AUTH_TOKEN, admin_token: !!process.env.ADMIN_TOKEN, telegram_token: !!process.env.TELEGRAM_BOT_TOKEN },
      vercel: !!process.env.VERCEL,
    });
  }

  // Вебхук Telegram: оновлення приходять сюди, секрет у заголовку перевіряється
  if (p === '/api/telegram' && m === 'POST') {
    const got = Buffer.from(String(req.headers['x-telegram-bot-api-secret-token'] || ''));
    const want = Buffer.from(bot.webhookSecret());
    if (!process.env.TELEGRAM_BOT_TOKEN || got.length !== want.length || !crypto.timingSafeEqual(got, want)) throw new HttpError(401, 'Невірний секрет вебхука');
    const update = await readJson(req);
    try { await bot.handleUpdate(update, { baseUrl: baseUrlOf(req) }); } catch (e) { console.warn('Вебхук Telegram:', e.message); }
    return send(res, 200, { ok: true }); // завжди 200, щоб Telegram не повторював оновлення
  }

  // ---- публічне ----
  const CATALOG_CACHE = 'public, s-maxage=10, stale-while-revalidate=30';
  if (p === '/api/shop' && m === 'GET') return send(res, 200, shopOut(await needShop(q.get('shop'))), undefined, CATALOG_CACHE);
  if (p === '/api/products' && m === 'GET') return send(res, 200, await activeProducts((await needShop(q.get('shop'))).id), undefined, CATALOG_CACHE);

  if (p === '/api/order' && m === 'POST') {
    const b = await readJson(req);
    const shop = await needShop(b.shop);
    const lang = normLang(b.lang);
    const name = String(b.name || '').trim();
    const phone = String(b.phone || '').trim();
    const delivery = b.delivery === 'pickup' ? 'pickup' : 'nova';
    const address = String(b.address || '').trim();
    if (!name) throw new HttpError(400, 'Вкажіть імʼя', 'NAME_REQUIRED');
    if (phone.replace(/\D/g, '').length < 9) throw new HttpError(400, 'Вкажіть телефон', 'PHONE_REQUIRED');
    if (delivery === 'nova' && !address) throw new HttpError(400, 'Вкажіть місто та відділення Нової пошти', 'ADDRESS_REQUIRED');
    if (!Array.isArray(b.items) || !b.items.length) throw new HttpError(400, 'Кошик порожній', 'CART_EMPTY');

    // Telegram-акаунт покупця беремо лише з підписаних даних, щоб ніхто не міг підставити чужий id
    const tgUser = b.init_data ? access.verifyAnyBot(String(b.init_data)) : null;

    const lines = [];
    let total = 0;
    for (const it of b.items) {
      const row = await db.get('SELECT * FROM products WHERE id = ? AND shop_id = ? AND active = 1', Number(it.id), shop.id);
      if (!row) throw new HttpError(400, 'Товар більше не продається', 'ITEM_GONE');
      const prod = productOut(row);
      const qty = Math.max(1, Math.min(10, Math.round(Number(it.qty) || 1)));
      if (prod.stock < qty) throw new HttpError(400, `Немає в наявності: ${prod.title}`, 'OUT_OF_STOCK', { id: prod.id, title: prod.title });
      const chosen = {};
      for (const [group, values] of Object.entries(prod.options)) {
        const v = it.options?.[group];
        if (!values.includes(v)) throw new HttpError(400, `Оберіть «${group}» для ${prod.title}`, 'CHOOSE_OPTION', { id: prod.id, title: prod.title, group });
        chosen[group] = v;
      }
      lines.push({ id: prod.id, title: prod.title, price: prod.price, qty, options: chosen });
      total += prod.price * qty;
    }

    const r = await db.run(`INSERT INTO orders (shop_id, name, phone, delivery, address, comment, items, total, tg_user_id, lang)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      shop.id, name, phone, delivery, delivery === 'pickup' ? '' : address,
      String(b.comment || '').trim().slice(0, 500), JSON.stringify(lines), total, tgUser ? String(tgUser.id) : '', lang);
    const id = r.lastInsertRowid;

    // повідомлення менеджеру: українською. На Vercel дочекаємося відправки, інакше функція зупиниться раніше.
    const text = `Нове замовлення №${id} («${shop.name}»)\n` +
      lines.map(l => `• ${l.title}${Object.values(l.options).length ? ` (${Object.values(l.options).join(', ')})` : ''} × ${l.qty}`).join('\n') +
      `\nРазом: ${total.toLocaleString('uk-UA')} ${shop.currency}\n${name}, ${phone}\n` +
      (delivery === 'pickup' ? 'Самовивіз' : `Нова пошта: ${address}`) +
      (b.comment ? `\nКоментар: ${String(b.comment).slice(0, 500)}` : '');
    await notify(shop.manager_chat || process.env.DEFAULT_MANAGER_CHAT, text);

    return send(res, 201, { id, total });
  }

  if (p === '/api/chat' && m === 'POST') {
    const b = await readJson(req);
    const shop = await needShop(b.shop);
    const lang = normLang(b.lang);
    const message = String(b.message || '').trim().slice(0, 500);
    if (!message) throw new HttpError(400, 'Порожнє повідомлення', 'EMPTY_MESSAGE');
    const products = await activeProducts(shop.id);
    const out = await reply(shopFull(shop), products, message, Array.isArray(b.history) ? b.history : [], lang);
    await db.run('INSERT INTO chat_log (shop_id, message, answered) VALUES (?, ?, ?)', shop.id, message, out.answered ? 1 : 0);
    const byId = new Map(products.map(x => [x.id, x]));
    return send(res, 200, {
      text: out.text,
      products: (out.productIds || []).map(id => byId.get(id)).filter(Boolean),
      quick: out.quick || [],
    });
  }

  // ---------- адмінка ----------
  if (p.startsWith('/api/admin/')) {
    const auth = await authenticate(req);

    if (p === '/api/admin/me' && m === 'GET')
      return send(res, 200, { super: auth.isSuper, via: auth.via, name: auth.name, tg_id: auth.tgId, bot: await bot.botUsername() });

    // магазини, до яких є доступ
    if (p === '/api/admin/shops' && m === 'GET') {
      const rows = (await db.all('SELECT * FROM shops ORDER BY id')).filter(s => canAccess(auth, s));
      const count = Object.fromEntries((await db.all('SELECT shop_id, COUNT(*) AS n FROM owners GROUP BY shop_id')).map(o => [o.shop_id, o.n]));
      return send(res, 200, rows.map(s => ({ slug: s.slug, name: s.name, kind: s.kind, owners: count[s.id] || 0, manager_connected: !!s.manager_chat })));
    }

    // новий магазин: лише суперадмін
    if (p === '/api/admin/shops' && m === 'POST') {
      needSuper(auth);
      const b = await readJson(req);
      const slug = String(b.slug || '').trim().toLowerCase();
      const name = String(b.name || '').trim().slice(0, 80);
      const kind = b.kind === 'tech' ? 'tech' : 'clothing';
      if (!/^[a-z0-9][a-z0-9-]{2,31}$/.test(slug)) throw new HttpError(400, 'Адреса магазину: 3-32 символи, латиниця, цифри та дефіс');
      if (!name) throw new HttpError(400, 'Вкажіть назву магазину');
      if (await getShop(slug)) throw new HttpError(400, 'Магазин з такою адресою вже є');
      const accent = /^#[0-9a-fA-F]{6}$/.test(String(b.accent)) ? String(b.accent) : (kind === 'tech' ? '#0a64d8' : '#1f6f50');
      const i18n = { en: {
        name,
        delivery_text: 'We ship with Nova Poshta. Ask the manager for terms and timing.',
        returns_text: 'Returns and exchanges: please ask the manager.',
        payment_text: 'Pay on delivery.',
        pickup_address: 'Ask the manager.',
      } };
      await db.run(`INSERT INTO shops (slug, name, kind, currency, accent, about, delivery_text, returns_text, payment_text, pickup_address, i18n)
        VALUES (?, ?, ?, '₴', ?, '', ?, ?, ?, ?, ?)`,
        slug, name, kind, accent,
        'Відправляємо Новою поштою. Умови та терміни уточнюйте в менеджера.',
        'Умови повернення та обміну уточнюйте в менеджера.',
        'Оплата при отриманні.',
        'Уточнюйте в менеджера.',
        JSON.stringify(i18n));
      return send(res, 201, { slug });
    }

    // Підключення Telegram (лише суперадмін): стан і одноразове налаштування вебхука на адресу цього сайту
    if (p === '/api/admin/telegram-status' && m === 'GET') {
      needSuper(auth);
      return send(res, 200, await bot.webhookStatus(baseUrlOf(req, { fromRequest: true })));
    }
    if (p === '/api/admin/telegram-setup' && m === 'POST') {
      needSuper(auth);
      const base = baseUrlOf(req, { fromRequest: true });
      if (!/^https:\/\//.test(base)) throw new HttpError(400, 'Вебхук Telegram потребує адреси https. Відкрийте адмінку за адресою вашого сайту на Vercel.');
      try { return send(res, 200, await bot.setupWebhook(base)); }
      catch (e) { throw new HttpError(400, e.message); }
    }

    // налаштування магазину
    if (p === '/api/admin/settings' && m === 'GET') return send(res, 200, settingsOut(await needAccess(auth, q.get('shop'))));
    if (p === '/api/admin/settings' && m === 'PUT') {
      const b = await readJson(req);
      const shop = await needAccess(auth, b.shop);
      await saveSettings(shop, b);
      return send(res, 200, { ok: true });
    }

    // власники та запрошення
    if (p === '/api/admin/owners' && m === 'GET') {
      const shop = await needAccess(auth, q.get('shop'));
      return send(res, 200, await db.all('SELECT id, tg_user_id, name, created_at FROM owners WHERE shop_id = ? ORDER BY id', shop.id));
    }
    const dm = p.match(/^\/api\/admin\/owners\/(\d+)$/);
    if (dm && m === 'DELETE') {
      const shop = await needAccess(auth, q.get('shop'));
      const owner = await db.get('SELECT * FROM owners WHERE id = ? AND shop_id = ?', Number(dm[1]), shop.id);
      if (!owner) throw new HttpError(404, 'Власника не знайдено');
      const n = (await db.get('SELECT COUNT(*) AS n FROM owners WHERE shop_id = ?', shop.id)).n;
      if (n <= 1 && !auth.isSuper) throw new HttpError(400, 'Не можна видалити останнього власника');
      await db.run('DELETE FROM owners WHERE id = ?', owner.id);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/invite' && m === 'POST') {
      const b = await readJson(req);
      const shop = await needAccess(auth, b.shop);
      const code = await access.createInvite(shop.id);
      const username = await bot.botUsername();
      return send(res, 201, { code, link: username ? `https://t.me/${username}?start=owner_${code}` : null, bot: username });
    }
    if (p === '/api/admin/test-notify' && m === 'POST') {
      const b = await readJson(req);
      const shop = await needAccess(auth, b.shop);
      if (!shop.manager_chat) return send(res, 200, { sent: false, connected: false });
      const sent = await sendTelegram(shop.manager_chat, `Тест: сповіщення про замовлення магазину «${shop.name}» працюють.`);
      return send(res, 200, { sent, connected: true });
    }

    // товари
    if (p === '/api/admin/products' && m === 'GET') {
      const shop = await needAccess(auth, q.get('shop'));
      return send(res, 200, (await db.all('SELECT * FROM products WHERE shop_id = ? ORDER BY id DESC', shop.id)).map(productOut));
    }
    if (p === '/api/admin/products' && m === 'POST') {
      const b = await readJson(req);
      const shop = await needAccess(auth, b.shop);
      const c = cleanProduct(b);
      const r = await db.run(SQL_INSERT_PRODUCT, ...insertArgs(shop.id, c));
      return send(res, 201, { id: r.lastInsertRowid });
    }
    const pm = p.match(/^\/api\/admin\/products\/(\d+)$/);
    if (pm && m === 'PUT') {
      const b = await readJson(req);
      const shop = await needAccess(auth, b.shop);
      const c = cleanProduct(b);
      const before = await db.get('SELECT image FROM products WHERE id = ? AND shop_id = ?', Number(pm[1]), shop.id);
      if (!before) throw new HttpError(404, 'Товар не знайдено');
      await db.run(SQL_UPDATE_PRODUCT, ...updateArgs(shop.id, Number(pm[1]), c));
      await dropUnreferenced(imageList(before.image)); // фото, які прибрали з товару, більше не займають місце
      return send(res, 200, { ok: true });
    }
    // Видалення назавжди. Минулі замовлення не зачіпаються: вони зберігають власну копію назви й ціни.
    if (pm && m === 'DELETE') {
      const shop = await needAccess(auth, q.get('shop'));
      const row = await db.get('SELECT id, image FROM products WHERE id = ? AND shop_id = ?', Number(pm[1]), shop.id);
      if (!row) throw new HttpError(404, 'Товар не знайдено');
      await db.run('DELETE FROM products WHERE id = ? AND shop_id = ?', row.id, shop.id);
      await dropUnreferenced(imageList(row.image));
      return send(res, 200, { ok: true });
    }

    // замовлення
    if (p === '/api/admin/orders' && m === 'GET') {
      const shop = await needAccess(auth, q.get('shop'));
      return send(res, 200, (await db.all('SELECT * FROM orders WHERE shop_id = ? ORDER BY id DESC LIMIT 200', shop.id)).map(orderOut));
    }
    const om = p.match(/^\/api\/admin\/orders\/(\d+)$/);
    if (om && m === 'PUT') {
      const b = await readJson(req);
      const shop = await needAccess(auth, b.shop);
      if (!STATUSES.includes(b.status)) throw new HttpError(400, 'Невідомий статус');
      const order = await db.get('SELECT * FROM orders WHERE id = ? AND shop_id = ?', Number(om[1]), shop.id);
      if (!order) throw new HttpError(404, 'Замовлення не знайдено');
      await db.run('UPDATE orders SET status = ? WHERE id = ?', b.status, order.id);
      if (order.status !== b.status) {
        // повідомлення покупцеві тією мовою, якою він оформлював замовлення
        const l = normLang(order.lang);
        const tr = parseJson(shop.i18n, {}).en || {};
        const shopName = l === 'en' ? (tr.name || shop.name) : shop.name;
        await notify(order.tg_user_id, l === 'en'
          ? `Order #${order.id} at ${shopName}: ${STATUS_LABEL.en[b.status].toLowerCase()}.`
          : `Замовлення №${order.id} у «${shopName}»: ${STATUS_LABEL.uk[b.status].toLowerCase()}.`);
      }
      return send(res, 200, { ok: true });
    }

    // імпорт каталогу. ZIP розбирає браузер: фото завантажуються по одному (/api/admin/upload), сюди приходить лише таблиця.
    if ((p === '/api/admin/import' || p === '/api/admin/import-check') && m === 'POST') {
      const b = await readJson(req);
      const shop = await needAccess(auth, b.shop);
      let text = String(b.csv || '');
      if (!text && b.url) text = await fetchSheet(b.url);
      if (!text.trim()) throw new HttpError(400, 'Вставте CSV або посилання на таблицю');
      if (p === '/api/admin/import-check') {
        const names = Array.isArray(b.files) ? b.files.map(String).slice(0, 700) : null;
        return send(res, 200, await checkImport(shop, text, names, b.zip && typeof b.zip === 'object' ? { csv: String(b.zip.csv || ''), images: Number(b.zip.images) || 0 } : null));
      }
      return send(res, 200, await runImport(shop, text, { photoMap: b.photoMap && typeof b.photoMap === 'object' ? b.photoMap : null, download: b.download !== false }));
    }

    // Окреме фото товару. Формат перевіряється за вмістом файлу, а не за розширенням. Зберігається в базі.
    if (p === '/api/admin/upload' && m === 'POST') {
      const buf = await readBody(req);
      if (!buf.length) throw new HttpError(400, 'Порожній файл');
      try { return send(res, 201, { url: await images.saveImage(buf) }); }
      catch (e) { throw new HttpError(400, `Фото не прийнято: ${e.message}`); }
    }

    if (p === '/api/admin/stats' && m === 'GET') {
      const shop = await needAccess(auth, q.get('shop'));
      const orders = (await db.all('SELECT * FROM orders WHERE shop_id = ?', shop.id)).map(orderOut);
      const valid = orders.filter(o => o.status !== 'canceled');
      const revenue = valid.reduce((s, o) => s + o.total, 0);
      const byStatus = Object.fromEntries(STATUSES.map(s => [s, orders.filter(o => o.status === s).length]));
      const top = new Map();
      for (const o of valid) for (const it of o.items) {
        const t = top.get(it.title) || { title: it.title, qty: 0, sum: 0 };
        t.qty += it.qty; t.sum += it.qty * it.price; top.set(it.title, t);
      }
      const since = Date.now() - 7 * 24 * 3600 * 1000;
      const last7 = valid.filter(o => new Date(o.created_at.replace(' ', 'T') + 'Z').getTime() >= since);
      const chats = (await db.get('SELECT COUNT(*) AS n FROM chat_log WHERE shop_id = ?', shop.id)).n;
      const unanswered = await db.all('SELECT message, created_at FROM chat_log WHERE shop_id = ? AND answered = 0 ORDER BY id DESC LIMIT 20', shop.id);
      return send(res, 200, {
        currency: shop.currency,
        orders: orders.length, revenue, avg: valid.length ? Math.round(revenue / valid.length) : 0,
        last7: { orders: last7.length, revenue: last7.reduce((s, o) => s + o.total, 0) },
        byStatus, top: [...top.values()].sort((a, b) => b.qty - a.qty).slice(0, 5),
        chats, unanswered,
      });
    }
  }

  throw new HttpError(404, 'Не знайдено');
}

// ---------- статичні файли (лише локально; на Vercel їх віддає сама платформа) ----------

function serveStaticFile(res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep) && file !== PUBLIC) return send(res, 403, 'Forbidden', 'text/plain; charset=utf-8');
  return new Promise(resolve => {
    fs.readFile(file, (err, data) => {
      if (err) { send(res, 404, 'Не знайдено', 'text/plain; charset=utf-8'); return resolve(); }
      res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(data);
      resolve();
    });
  });
}

// ---------- вхід: один запит ----------

export async function handleRequest(req, res, { serveStatic = true } = {}) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;

    if (pathname.startsWith('/api/')) return await api(req, res, url, pathname);

    // старі адреси /uploads/… та /img/… (сумісність із раніше збереженими посиланнями)
    const up = pathname.match(/^\/uploads\/([^/]+)$/);
    if (up) return await serveUpload(res, up[1]);
    const im = pathname.match(/^\/img\/(\d+)$/);
    if (im) return await servePlaceholder(res, im[1], url);

    if (serveStatic) return await serveStaticFile(res, pathname);
    return send(res, 404, 'Не знайдено', 'text/plain; charset=utf-8');
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.code, { error: e.message, key: e.key, params: e.params });
    console.error(e);
    return send(res, 500, { error: 'Помилка сервера' });
  }
}
