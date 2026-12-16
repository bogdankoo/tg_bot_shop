// Перенос даних з локальної бази (data/shop.db) у Turso, щоб на Vercel одразу були ваші магазини, товари, фото та замовлення.
//
//   1) У .env (або в оточенні) задайте TURSO_DATABASE_URL і TURSO_AUTH_TOKEN
//   2) Спершу перегляд (нічого не змінює):   node scripts/migrate-local-to-turso.mjs
//   3) Сам перенос:                           node scripts/migrate-local-to-turso.mjs --yes
//
// УВАГА: --yes СПЕРШУ ОЧИЩАЄ таблиці в Turso (включно з демо-даними, які створив сам сайт), а потім копіює локальні дані.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile(path.join(root, '.env')); } catch { /* .env не обовʼязковий */ }

if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
  console.error('Задайте TURSO_DATABASE_URL і TURSO_AUTH_TOKEN (у .env або в оточенні) і запустіть ще раз.');
  process.exit(1);
}
const file = path.join(root, 'data', 'shop.db');
if (!fs.existsSync(file)) { console.error(`Локальної бази немає: ${file}`); process.exit(1); }

const { DatabaseSync } = await import('node:sqlite');
const src = new DatabaseSync(file, { readOnly: true });
const { default: db } = await import(pathToFileURL(path.join(root, 'db.js')).href);

// Порядок для запису (спершу батьківські таблиці). Для очищення порядок зворотний.
const TABLES = ['shops', 'products', 'owners', 'orders', 'chat_log', 'images'];
const CHUNK = { images: 4 }; // фото важкі: невеликими пачками
const toTurso = await db.get('SELECT COUNT(*) AS n FROM shops'); // заодно створює схему в Turso

console.log(`Turso: ${process.env.TURSO_DATABASE_URL}`);
console.log(`Зараз у Turso магазинів: ${toTurso.n}`);
for (const t of TABLES) {
  const n = src.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  console.log(`  локально ${t}: ${n}`);
}

if (!process.argv.includes('--yes')) {
  console.log('\nЦе лише перегляд. Щоб перенести, запустіть з --yes (таблиці в Turso буде очищено).');
} else {

  await db.batch([...TABLES].reverse().map(t => ({ sql: `DELETE FROM ${t}` })));
  for (const t of TABLES) {
    const rows = src.prepare(`SELECT * FROM ${t}`).all();
    const size = CHUNK[t] || 50;
    for (let i = 0; i < rows.length; i += size) {
      const stmts = rows.slice(i, i + size).map(r => {
        const cols = Object.keys(r);
        const args = cols.map(c => (r[c] instanceof Uint8Array ? Buffer.from(r[c]) : r[c]));
        return { sql: `INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, args };
      });
      await db.batch(stmts);
    }
    console.log(`  перенесено ${t}: ${rows.length}`);
  }
  console.log('\nГотово. Дані з локальної бази тепер у Turso.');
}
