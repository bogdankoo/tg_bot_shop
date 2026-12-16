// Читання ZIP у браузері (та в Node для тестів), без зовнішніх бібліотек.
// Архів розбирається на стороні клієнта: на Vercel запит до сервера обмежений 4,5 МБ, а архіви з фото бувають більші.
// Підтримує звичайні архіви Windows, macOS і Linux (методи stored і deflate). ZIP64 не підтримується.

function decodeName(raw, flags) {
  if (flags & 0x800) return new TextDecoder('utf-8').decode(raw);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch { /* не UTF-8 */ }
  try { return new TextDecoder('ibm866').decode(raw); } catch { return new TextDecoder('latin1').decode(raw); } // старі архіви Windows із кирилицею
}

async function inflateRaw(raw, limit) {
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { reader.cancel(); throw new Error('Файл в архіві завеликий'); }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out;
}

// Повертає [{name, data: Uint8Array}] для всіх файлів архіву (папки та зашифровані файли пропускаються)
export async function readZip(input, { maxEntries = 700, maxEntryBytes = 40 * 1024 * 1024 } = {}) {
  const buf = input instanceof Uint8Array ? input : new Uint8Array(input);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Це не ZIP-архів або він пошкоджений');
  const total = dv.getUint16(eocd + 10, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (total === 0xffff || cdOffset === 0xffffffff) throw new Error('ZIP64 не підтримується: зробіть архів меншого розміру');
  if (total > maxEntries) throw new Error(`В архіві забагато файлів (максимум ${maxEntries})`);

  const entries = [];
  let p = cdOffset;
  for (let n = 0; n < total; n++) {
    if (p + 46 > buf.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error('Архів пошкоджений');
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOffset = dv.getUint32(p + 42, true);
    const name = decodeName(buf.subarray(p + 46, p + 46 + nameLen), flags);
    p += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/') || flags & 1) continue;
    if (size > maxEntryBytes) throw new Error(`Файл «${name}» завеликий`);
    if (dv.getUint32(localOffset, true) !== 0x04034b50) throw new Error('Архів пошкоджений');
    const dataStart = localOffset + 30 + dv.getUint16(localOffset + 26, true) + dv.getUint16(localOffset + 28, true);
    const raw = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) entries.push({ name, data: new Uint8Array(raw) });
    else if (method === 8) entries.push({ name, data: await inflateRaw(raw, maxEntryBytes) });
    // інші методи стиснення пропускаємо
  }
  return entries;
}

// Формат картинки за вмістом файлу (SVG та інше не приймаємо)
export function sniffImage(b) {
  if (b.length > 12 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
  return null;
}

// CSV з Excel часто зберігається в Windows-1251, а не в UTF-8
export function decodeText(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1251').decode(bytes); }
}

export const normName = s => String(s).replace(/\\/g, '/').replace(/^\.\//, '').trim().toLowerCase();
