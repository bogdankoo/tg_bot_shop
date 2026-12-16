// Шар бази даних. Один інтерфейс і два бекенди:
//  - локальний SQLite (файл data/shop.db, вбудований node:sqlite), коли TURSO_DATABASE_URL не задано;
//  - Turso (хмарний SQLite) через HTTP, коли задано TURSO_DATABASE_URL: так працює Vercel, де немає постійного диска.
// SQL однаковий для обох (діалект SQLite). Усі виклики асинхронні.
//   await db.get(sql, ...args)     один рядок або undefined
//   await db.all(sql, ...args)     масив рядків
//   await db.run(sql, ...args)     { changes, lastInsertRowid }
//   await db.batch([{sql, args}])  кілька запитів в одній транзакції (все або нічого)
// Мультитенантність: у кожної таблиці з даними є shop_id, запити завжди фільтруються за ним.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clothing, tech, trOptions, SHOPS } from './seed-data.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const TURSO_URL = process.env.TURSO_DATABASE_URL || '';

// ---------- бекенд 1: локальний SQLite ----------
class LocalBackend {
  name = 'local';
  async init() {
    if (process.env.VERCEL) throw new Error('На Vercel потрібна база Turso: задайте змінні TURSO_DATABASE_URL і TURSO_AUTH_TOKEN.');
    const { DatabaseSync } = await import('node:sqlite');
    const dataDir = path.join(dir, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(path.join(dataDir, 'shop.db'));
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  }
  static arg = v => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);
  static row = r => { const o = { ...r }; for (const k of Object.keys(o)) if (o[k] instanceof Uint8Array) o[k] = Buffer.from(o[k]); return o; };
  async all(sql, args = []) { return this.db.prepare(sql).all(...args.map(LocalBackend.arg)).map(LocalBackend.row); }
  async get(sql, args = []) { const r = this.db.prepare(sql).get(...args.map(LocalBackend.arg)); return r ? LocalBackend.row(r) : undefined; }
  async run(sql, args = []) { const r = this.db.prepare(sql).run(...args.map(LocalBackend.arg)); return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) }; }
  async batch(stmts) {
    this.db.exec('BEGIN');
    try {
      for (const s of stmts) this.db.prepare(s.sql).run(...(s.args || []).map(LocalBackend.arg));
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
}

// ---------- бекенд 2: Turso через HTTP (протокол Hrana, /v2/pipeline), без зовнішніх пакетів ----------
const encodeArg = v => {
  if (v === undefined || v === null) return { type: 'null' };
  if (typeof v === 'boolean') return { type: 'integer', value: v ? '1' : '0' };
  if (typeof v === 'bigint') return { type: 'integer', value: String(v) };
  if (typeof v === 'number') return Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v };
  if (v instanceof Uint8Array) return { type: 'blob', base64: Buffer.from(v).toString('base64') };
  return { type: 'text', value: String(v) };
};
const decodeVal = c => (c.type === 'null' ? null : c.type === 'integer' || c.type === 'float' ? Number(c.value) : c.type === 'blob' ? Buffer.from(c.base64, 'base64') : c.value);
const stmt = (sql, args = []) => ({ sql, args: args.map(encodeArg), want_rows: true });

class TursoBackend {
  name = 'turso';
  constructor(url, token) {
    this.base = url.replace(/^libsql:\/\//, 'https://').replace(/\/+$/, '');
    this.token = token;
  }
  async init() {
    if (!this.token) throw new Error('Не задано TURSO_AUTH_TOKEN.');
  }
  async post(requests) {
    let lastErr;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await fetch(`${this.base}/v2/pipeline`, {
          method: 'POST',
          headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ requests: [...requests, { type: 'close' }] }),
          signal: AbortSignal.timeout(25000),
        });
        if (r.status >= 500) { lastErr = new Error(`Turso HTTP ${r.status}`); await new Promise(s => setTimeout(s, 250 * (attempt + 1))); continue; }
        if (!r.ok) throw new Error(`Turso HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
        return (await r.json()).results;
      } catch (e) {
        lastErr = e;
        if (!/fetch failed|timeout|abort|network/i.test(String(e.message))) throw e; // повторюємо лише мережеві збої
        await new Promise(s => setTimeout(s, 250 * (attempt + 1)));
      }
    }
    throw lastErr;
  }
  async execute(sql, args) {
    const [res] = await this.post([{ type: 'execute', stmt: stmt(sql, args) }]);
    if (res.type === 'error') throw new Error(res.error?.message || 'Помилка бази даних');
    return res.response.result;
  }
  static rows(result) {
    const cols = result.cols.map(c => c.name);
    return result.rows.map(r => Object.fromEntries(cols.map((c, i) => [c, decodeVal(r[i])])));
  }
  async all(sql, args = []) { return TursoBackend.rows(await this.execute(sql, args)); }
  async get(sql, args = []) { return (await this.all(sql, args))[0]; }
  async run(sql, args = []) {
    const r = await this.execute(sql, args);
    return { changes: Number(r.affected_row_count || 0), lastInsertRowid: r.last_insert_rowid == null ? 0 : Number(r.last_insert_rowid) };
  }
  // Транзакція одним запитом: BEGIN, кроки (кожен лише якщо попередній успішний), COMMIT, а при збої ROLLBACK
  async batch(stmts) {
    if (!stmts.length) return;
    const steps = [{ stmt: stmt('BEGIN') }];
    stmts.forEach((s, i) => steps.push({ stmt: stmt(s.sql, s.args), condition: { type: 'ok', step: i } }));
    const commit = steps.length;
    steps.push({ stmt: stmt('COMMIT'), condition: { type: 'ok', step: commit - 1 } });
    steps.push({ stmt: stmt('ROLLBACK'), condition: { type: 'not', cond: { type: 'ok', step: commit } } });
    const [res] = await this.post([{ type: 'batch', batch: { steps } }]);
    if (res.type === 'error') throw new Error(res.error?.message || 'Помилка бази даних');
    const errors = res.response.result.step_errors || [];
    const bad = errors.find((e, i) => e && i !== steps.length - 1);
    if (bad) throw new Error(bad.message || 'Помилка бази даних');
    if (errors[commit]) throw new Error(errors[commit].message);
  }
}

const backend = TURSO_URL ? new TursoBackend(TURSO_URL, process.env.TURSO_AUTH_TOKEN || '') : new LocalBackend();

// ---------- схема ----------
const DDL = [
  `CREATE TABLE IF NOT EXISTS shops (
    id INTEGER PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT '₴',
    accent TEXT NOT NULL DEFAULT '#1f6f50',
    about TEXT NOT NULL DEFAULT '',
    delivery_text TEXT NOT NULL DEFAULT '',
    returns_text TEXT NOT NULL DEFAULT '',
    payment_text TEXT NOT NULL DEFAULT '',
    pickup_address TEXT NOT NULL DEFAULT '',
    manager_chat TEXT NOT NULL DEFAULT '',
    i18n TEXT NOT NULL DEFAULT '{}',
    invite_code TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY,
    shop_id INTEGER NOT NULL REFERENCES shops(id),
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    brand TEXT NOT NULL DEFAULT '',
    price INTEGER NOT NULL,
    old_price INTEGER,
    description TEXT NOT NULL DEFAULT '',
    options TEXT NOT NULL DEFAULT '{}',
    specs TEXT NOT NULL DEFAULT '{}',
    image TEXT NOT NULL DEFAULT '',
    stock INTEGER NOT NULL DEFAULT 10,
    is_new INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    i18n TEXT NOT NULL DEFAULT '{}'
  )`,
  'CREATE INDEX IF NOT EXISTS idx_products_shop ON products(shop_id)',
  `CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY,
    shop_id INTEGER NOT NULL REFERENCES shops(id),
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    delivery TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '',
    comment TEXT NOT NULL DEFAULT '',
    items TEXT NOT NULL,
    total INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    tg_user_id TEXT NOT NULL DEFAULT '',
    lang TEXT NOT NULL DEFAULT 'uk',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  'CREATE INDEX IF NOT EXISTS idx_orders_shop ON orders(shop_id)',
  `CREATE TABLE IF NOT EXISTS chat_log (
    id INTEGER PRIMARY KEY,
    shop_id INTEGER NOT NULL REFERENCES shops(id),
    message TEXT NOT NULL,
    answered INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  'CREATE INDEX IF NOT EXISTS idx_chat_shop ON chat_log(shop_id)',
  `CREATE TABLE IF NOT EXISTS owners (
    id INTEGER PRIMARY KEY,
    shop_id INTEGER NOT NULL REFERENCES shops(id),
    tg_user_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (shop_id, tg_user_id)
  )`,
  'CREATE INDEX IF NOT EXISTS idx_owners_user ON owners(tg_user_id)',
  // Фото товарів зберігаються в базі (на Vercel немає постійних файлів). Віддаються як /api/uploads/<name> із довгим кешем.
  `CREATE TABLE IF NOT EXISTS images (
    name TEXT PRIMARY KEY,
    mime TEXT NOT NULL,
    data BLOB NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
];

async function seedDemo() {
  const n = (await backend.get('SELECT COUNT(*) AS n FROM shops')).n;
  if (n > 0 || process.env.SEED_DEMO === '0') return;
  const stmts = [];
  for (const s of SHOPS) {
    stmts.push({
      sql: `INSERT INTO shops (id, slug, name, kind, currency, accent, about, delivery_text, returns_text, payment_text, pickup_address, i18n)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [s.id, s.slug, s.name, s.kind, s.currency, s.accent, s.about, s.delivery_text, s.returns_text, s.payment_text, s.pickup_address, JSON.stringify({ en: s.en })],
    });
    for (const [t, c, b, p, op, d, o, sp, nw, en] of s.products === 'clothing' ? clothing : tech) {
      const i18n = { en: { title: en.t, category: en.c, brand: b, description: en.d, options: trOptions(o), specs: en.s } };
      stmts.push({
        sql: `INSERT INTO products (shop_id, title, category, brand, price, old_price, description, options, specs, stock, is_new, i18n)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [s.id, t, c, b, p, op, d, JSON.stringify(o), JSON.stringify(sp), s.stock, nw, JSON.stringify(i18n)],
      });
    }
  }
  await backend.batch(stmts);
}

let readyPromise = null;
// Ініціалізація один раз на запущений екземпляр: схема, міграції, демо-дані, прибирання фото-сиріт.
export function ready() {
  if (!readyPromise) {
    readyPromise = (async () => {
      await backend.init();
      await backend.batch(DDL.map(sql => ({ sql })));
      // Колонка для старих баз, створених до появи запрошень. Якщо вона вже є, помилку ігноруємо.
      try { await backend.run("ALTER TABLE shops ADD COLUMN invite_code TEXT NOT NULL DEFAULT ''"); } catch { /* вже є */ }
      try { await seedDemo(); } catch (e) {
        // Два екземпляри могли сідити одночасно: якщо дані вже зʼявились, це не помилка
        if (!(await backend.get('SELECT COUNT(*) AS n FROM shops')).n) throw e;
      }
      try { await dropOrphanImages(); } catch { /* не критично */ }
    })().catch(e => { readyPromise = null; throw e; });
  }
  return readyPromise;
}

// Фото, на які не посилається жоден товар і яким понад годину
async function dropOrphanImages() {
  await backend.run(
    `DELETE FROM images WHERE created_at < datetime('now', '-1 hour')
     AND NOT EXISTS (SELECT 1 FROM products WHERE ('|' || products.image || '|') LIKE '%/uploads/' || images.name || '|%')`);
}

export const db = {
  get backend() { return backend.name; },
  async get(sql, ...args) { await ready(); return backend.get(sql, args); },
  async all(sql, ...args) { await ready(); return backend.all(sql, args); },
  async run(sql, ...args) { await ready(); return backend.run(sql, args); },
  async batch(stmts) { await ready(); return backend.batch(stmts); },
};
export default db;
