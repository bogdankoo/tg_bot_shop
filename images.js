// Картинки: перевірка формату, збереження в базі та безпечне завантаження за посиланням.
// Фото лежать у таблиці images (на Vercel немає постійних файлів) і віддаються як /api/uploads/<name>.
import dns from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';
import db from './db.js';

// Одне фото в базі: до 3 МБ. Адмінка стискає великі фото в браузері до завантаження.
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

// ---------- формат картинки за вмістом, а не за іменем файлу ----------
// Дозволені лише растрові формати: SVG не приймаємо, бо він може містити скрипти.
export function sniffImage(buf) {
  if (buf.length > 12 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

// Зберігає картинку в базі, повертає адресу виду /api/uploads/<name>
export async function saveImage(buf) {
  const ext = sniffImage(buf);
  if (!ext) throw new Error('це не PNG, JPG або WEBP');
  if (buf.length > MAX_IMAGE_BYTES) throw new Error(`файл більший за ${Math.round(MAX_IMAGE_BYTES / 1048576)} МБ`);
  const name = `${crypto.randomBytes(8).toString('hex')}.${ext}`;
  await db.run('INSERT INTO images (name, mime, data) VALUES (?, ?, ?)', name, MIME[ext], buf);
  return `/api/uploads/${name}`;
}

export async function getImage(name) {
  if (!/^[0-9a-f]{16}\.(png|jpg|webp)$/.test(name)) return null;
  return (await db.get('SELECT mime, data FROM images WHERE name = ?', name)) || null;
}

// Кодування CSV: Excel часто зберігає в Windows-1251, а не в UTF-8
export function decodeText(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { /* не UTF-8 */ }
  return new TextDecoder('windows-1251').decode(buf);
}

export const normName = s => String(s).replace(/\\/g, '/').replace(/^\.\//, '').trim().toLowerCase();

// ---------- завантаження за посиланням (із захистом від запитів у внутрішню мережу) ----------
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v === '::1' || v === '::') return true;
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  return v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb');
}

async function safeFetch(urlStr) {
  let u = new URL(urlStr);
  for (let hop = 0; hop <= 3; hop++) {
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error('потрібне посилання http або https');
    const addrs = await dns.lookup(u.hostname, { all: true });
    if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) throw new Error('адреса не дозволена');
    const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'ShopImporter/1.0' } });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = new URL(r.headers.get('location'), u); continue; }
    if (!r.ok) throw new Error(`сервер відповів ${r.status}`);
    return r;
  }
  throw new Error('забагато перенаправлень');
}

async function readLimited(r, limit, message) {
  if (Number(r.headers.get('content-length') || 0) > limit) throw new Error(message);
  const chunks = [];
  let size = 0;
  for await (const c of r.body) {
    size += c.length;
    if (size > limit) throw new Error(message);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

// Текст таблиці за посиланням (Google Sheets та інше), з тим самим захистом і лімітом 5 МБ
export async function fetchText(urlStr) {
  const r = await safeFetch(urlStr);
  return decodeText(await readLimited(r, 5 * 1024 * 1024, 'таблиця більша за 5 МБ'));
}

export async function downloadImage(urlStr) {
  const r = await safeFetch(urlStr);
  return saveImage(await readLimited(r, MAX_IMAGE_BYTES, `файл більший за ${Math.round(MAX_IMAGE_BYTES / 1048576)} МБ`));
}
