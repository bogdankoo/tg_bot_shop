// Імпорт каталогу з CSV (експорт з Excel або Google Sheets).
// Колонки: назва, категорія, бренд, ціна, стара ціна, опис, опції, характеристики, фото, залишок.
// Опції:           Розмір:S|M|L;Колір:Чорний|Білий
// Характеристики:  Склад:бавовна;Щільність:240 г/м²
// Фото:            імена файлів із ZIP та/або посилання, кілька через «|»

const ALIASES = {
  title: ['title', 'назва', 'товар', 'название'],
  category: ['category', 'категорія', 'категория'],
  brand: ['brand', 'бренд'],
  price: ['price', 'ціна', 'цена'],
  old_price: ['old_price', 'стара ціна', 'ціна до знижки', 'старая цена'],
  description: ['description', 'опис', 'описание'],
  options: ['options', 'опції', 'варіанти', 'опции', 'варианты'],
  specs: ['specs', 'характеристики'],
  image: ['image', 'фото', 'картинка'],
  stock: ['stock', 'залишок', 'наявність', 'остаток', 'наличие'],
};

const keyFor = h => Object.keys(ALIASES).find(k => ALIASES[k].includes(h));

// Розбір тексту на таблицю: масив рядків, кожен рядок масив клітинок. Розділювач кома або крапка з комою.
function readTable(text) {
  text = String(text).replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';

  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(c => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some(c => c.trim() !== '')) rows.push(row);
  return rows;
}

export function parseCsv(text) {
  const rows = readTable(text);
  if (rows.length < 2) return [];
  const header = rows[0].map(h => h.trim().toLowerCase());
  return rows.slice(1).map(r => {
    const o = {};
    header.forEach((h, i) => { const k = keyFor(h); if (k) o[k] = (r[i] ?? '').trim(); });
    return o;
  });
}

// Які колонки з першого рядка розпізнано: [{header, field}], field = null, якщо колонку буде пропущено
export function csvColumns(text) {
  const rows = readTable(text);
  if (!rows.length) return [];
  return rows[0].map(h => ({ header: h.trim(), field: keyFor(h.trim().toLowerCase()) || null })).filter(c => c.header);
}

function parsePairs(str, listValues) {
  const out = {};
  for (const part of String(str || '').split(';')) {
    const i = part.indexOf(':');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (!k || !v) continue;
    out[k] = listValues ? v.split('|').map(s => s.trim()).filter(Boolean) : v;
  }
  return out;
}

export function rowToProduct(r) {
  const price = parseInt(String(r.price || '').replace(/\s/g, ''), 10);
  if (!r.title) throw new Error('немає назви');
  if (!Number.isFinite(price) || price < 0) throw new Error('некоректна ціна');
  const old = parseInt(String(r.old_price || '').replace(/\s/g, ''), 10);
  const stock = parseInt(r.stock, 10);
  return {
    title: r.title,
    category: r.category || '',
    brand: r.brand || '',
    price,
    old_price: Number.isFinite(old) && old > price ? old : null,
    description: r.description || '',
    options: parsePairs(r.options, true),
    specs: parsePairs(r.specs, false),
    image: r.image || '',
    stock: Number.isFinite(stock) ? stock : 10,
  };
}
