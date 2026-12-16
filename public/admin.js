// Адмінка магазину. Інтерфейс лише українською: нею користуються власники магазинів.
// Вхід: у Telegram автоматично (за підписаними даними Mini App), у браузері за паролем суперадміна.
import { h, fmt, api as rawApi, toast, utcToLocal } from '/common.js';
import { readZip, sniffImage, decodeText as decodeBytes, normName } from '/zip.js';

const root = document.getElementById('root');

// ---------- Telegram (підвантажуємо лише всередині Telegram) ----------
let tg = null;
if (location.hash.includes('tgWebAppData') || location.search.includes('tgWebApp')) {
  await new Promise(resolve => {
    const s = document.createElement('script');
    s.src = 'https://telegram.org/js/telegram-web-app.js';
    s.onload = s.onerror = resolve;
    document.head.append(s);
    setTimeout(resolve, 2000);
  });
  tg = window.Telegram?.WebApp || null;
  tg?.ready();
  tg?.expand();
}
// sessionStorage-ключ потрібен лише для перевірок у браузері без Telegram
const initData = () => tg?.initData || sessionStorage.getItem('admin-init-data') || '';

let token = sessionStorage.getItem('admin-token') || '';
let me = null;
let shops = [];
let slug = sessionStorage.getItem('admin-shop') || '';
let tab = 'orders';
let currency = '₴';
let refreshTab = () => {}; // оновлює поточну вкладку; задається в shell()

// Власне вікно підтвердження: у Telegram Mini App системний confirm() працює нестабільно
function confirmDialog(text, okLabel = 'Видалити') {
  return new Promise(resolve => {
    const dlg = h('dialog', null,
      h('p', { style: 'margin-top:0' }, text),
      h('div', { style: 'display:flex;gap:8px' },
        h('button', { class: 'btn danger', type: 'button', onclick: () => dlg.close('ok') }, okLabel),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => dlg.close('no') }, 'Скасувати')));
    document.body.append(dlg);
    dlg.addEventListener('close', () => { resolve(dlg.returnValue === 'ok'); dlg.remove(); });
    dlg.showModal();
  });
}

const authHeaders = () => (initData() ? { 'x-tg-init-data': initData() } : token ? { 'x-admin-token': token } : {});
const api = (url, opts = {}) => rawApi(url, { ...opts, headers: { ...authHeaders(), ...(opts.headers || {}) } });

const STATUS = { new: 'Новий', confirmed: 'Підтверджено', shipped: 'Відправлено', done: 'Виконано', canceled: 'Скасовано' };

// ---------- фото: стискання в браузері та завантаження ----------
// На Vercel запит до сервера не може бути більшим за 4,5 МБ, а фото зберігаються в базі, тому великі фото
// зменшуємо до 1600 px і перекодовуємо в JPEG ще в браузері. Це також пришвидшує вітрину.
const IMG_MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

async function prepareImage(blob) {
  const MAX = 1.2 * 1024 * 1024;
  const known = /^image\/(png|jpeg|webp)$/.test(blob.type);
  if (known && blob.size <= MAX) return blob;
  let bmp;
  try { bmp = await createImageBitmap(blob); } catch { if (known) return blob; throw new Error('не вдалося прочитати картинку'); }
  const encode = async (side, quality) => {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k)), hgt = Math.max(1, Math.round(bmp.height * k));
    const c = document.createElement('canvas');
    c.width = w; c.height = hgt;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, hgt); // JPEG без прозорості
    g.drawImage(bmp, 0, 0, w, hgt);
    return new Promise(r => c.toBlob(r, 'image/jpeg', quality));
  };
  let out = await encode(1600, 0.85);
  if (out && out.size > 2.8 * 1024 * 1024) out = await encode(1200, 0.7);
  if (!out) throw new Error('не вдалося стиснути картинку');
  return out;
}

const uploadImage = async blob => (await api('/api/admin/upload', { method: 'POST', body: await prepareImage(blob) })).url;

// ---------- вхід ----------
async function start() {
  if (!initData() && !token) return login();
  try {
    me = await api('/api/admin/me');
    shops = await api('/api/admin/shops');
  } catch (e) {
    if (initData()) return noAccess(e);
    token = ''; sessionStorage.removeItem('admin-token');
    return login(e.message);
  }
  if (!shops.some(s => s.slug === slug)) slug = shops[0]?.slug || '';
  if (!slug) tab = 'shops';
  shell();
}

function login(error = '') {
  const input = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', 'aria-label': 'Пароль' });
  const err = h('div', { class: 'err', role: 'alert' }, error);
  root.replaceChildren(h('form', { class: 'login', onsubmit: e => {
    e.preventDefault();
    token = input.value;
    sessionStorage.setItem('admin-token', token);
    start();
  } },
    h('h1', null, 'Адмінка магазину'),
    h('p', { class: 'hint' }, 'У Telegram вхід відбувається автоматично: відкрийте адмінку командою /admin у боті. Пароль потрібен лише адміністратору системи в браузері.'),
    h('label', { class: 'field' }, h('span', null, 'Пароль'), input),
    err,
    h('button', { class: 'btn', type: 'submit' }, 'Увійти')));
  input.focus();
}

function noAccess(e) {
  const id = tg?.initDataUnsafe?.user?.id;
  root.replaceChildren(h('div', { class: 'login' },
    h('h1', null, 'Немає доступу'),
    h('p', null, e?.key === 'NOT_OWNER' ? 'Цей акаунт Telegram ще не привʼязаний до жодного магазину.' : (e?.message || 'Не вдалося увійти.')),
    h('p', { class: 'hint' }, 'Щоб стати власником, відкрийте посилання-запрошення, яке вам надіслали, і натисніть Start у боті. Потім відкрийте адмінку командою /admin.'),
    id ? h('p', { class: 'hint' }, `Ваш Telegram ID: ${id}`) : null));
}

// ---------- каркас ----------
function shell() {
  const body = h('div', { class: 'view', style: 'padding-top:16px' });
  const tabsEl = h('div', { class: 'tabs', role: 'tablist' });

  const tabsList = () => [
    ...(slug ? [['orders', 'Замовлення'], ['products', 'Товари'], ['import', 'Імпорт'], ['stats', 'Статистика'], ['settings', 'Налаштування']] : []),
    ...(me.super ? [['shops', 'Магазини']] : []),
  ];

  const show = async () => {
    const list = tabsList();
    if (!list.some(([k]) => k === tab)) tab = list[0][0];
    tabsEl.replaceChildren(...list.map(([k, label]) => h('button', { role: 'tab', 'aria-selected': String(tab === k), onclick: () => { tab = k; show(); } }, label)));
    body.replaceChildren(h('p', { class: 'hint' }, 'Завантаження…'));
    try {
      const view = { orders: viewOrders, products: viewProducts, import: viewImport, stats: viewStats, settings: viewSettings, shops: viewShops }[tab];
      body.replaceChildren(await view());
      body.classList.remove('enter'); void body.offsetWidth; body.classList.add('enter');
    } catch (e) {
      body.replaceChildren(h('div', { class: 'err' }, e.message));
    }
  };

  const select = shops.length > 1
    ? h('select', { class: 'input', 'aria-label': 'Магазин', onchange: e => { slug = e.target.value; sessionStorage.setItem('admin-shop', slug); show(); } },
      shops.map(s => h('option', { value: s.slug, selected: s.slug === slug }, s.name)))
    : (shops[0] ? h('b', null, shops[0].name) : null);

  root.replaceChildren(h('div', { class: 'app wide' },
    h('div', { class: 'bar' }, select,
      slug ? h('a', { href: `/?shop=${slug}`, target: '_blank', rel: 'noopener', class: 'btn ghost small' }, 'Відкрити вітрину') : null,
      h('span', { class: 'spacer' }),
      h('span', { class: 'hint' }, `${me.name}${me.super ? ' · адміністратор' : ''}`),
      !initData() ? h('button', { class: 'btn ghost small', onclick: () => { sessionStorage.removeItem('admin-token'); token = ''; start(); } }, 'Вийти') : null),
    tabsEl, body));
  refreshTab = show;
  show();
  window.__adminRefresh = async () => { shops = await api('/api/admin/shops'); if (!shops.some(s => s.slug === slug)) slug = shops[0]?.slug || ''; shell(); };
}

// ---------- запрошення власника ----------
async function showInvite(forSlug) {
  const r = await api('/api/admin/invite', { method: 'POST', body: { shop: forSlug } });
  const value = r.link || r.code;
  const dlg = h('dialog', null,
    h('h2', { style: 'margin-top:0' }, 'Запрошення власника'),
    h('p', null, r.link
      ? 'Надішліть це посилання людині, яка керуватиме магазином. Вона відкриє його в Telegram і натисне Start, після цього отримає доступ до адмінки, а замовлення почнуть надходити їй у чат.'
      : 'Бот зараз не запущений, тому посилання немає. Власник може написати боту команду з цим кодом.'),
    h('input', { class: 'input mono', readonly: true, value: value, 'aria-label': 'Посилання', onfocus: e => e.target.select() }),
    r.link ? null : h('p', { class: 'hint' }, `Команда: /owner ${r.code}`),
    h('p', { class: 'hint' }, 'Посилання одноразове. Нове запрошення робить попереднє недійсним.'),
    h('div', { style: 'display:flex;gap:8px;margin-top:12px' },
      h('button', { class: 'btn', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(value); toast('Скопійовано'); } catch { toast('Виділіть і скопіюйте вручну'); } } }, 'Скопіювати'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => dlg.close() }, 'Закрити')));
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.showModal();
}

// ---------- замовлення ----------
async function viewOrders() {
  const orders = await api(`/api/admin/orders?shop=${slug}`);
  if (!orders.length) return h('div', { class: 'empty' }, 'Замовлень поки немає. Оформте тестове замовлення на вітрині.');
  return h('div', { class: 'scroll' }, h('table', null,
    h('thead', null, h('tr', null, ['№', 'Дата', 'Покупець', 'Склад', 'Отримання', 'Сума', 'Статус'].map(t => h('th', { class: t === 'Сума' ? 'num' : '' }, t)))),
    h('tbody', null, orders.map(o => h('tr', null,
      h('td', null, o.id),
      h('td', null, utcToLocal(o.created_at)),
      h('td', null, h('div', null, o.name), h('div', { class: 'hint' }, o.phone), o.comment ? h('div', { class: 'hint' }, `«${o.comment}»`) : null),
      h('td', null, o.items.map(i => h('div', null, `${i.title}${Object.values(i.options).length ? ` (${Object.values(i.options).join(', ')})` : ''} × ${i.qty}`))),
      h('td', null, o.delivery === 'pickup' ? 'Самовивіз' : `НП: ${o.address}`),
      h('td', { class: 'num' }, `${fmt(o.total)} ${currency}`),
      h('td', null, h('select', { class: 'input', 'aria-label': `Статус замовлення ${o.id}`, style: 'min-width:140px',
        onchange: async e => {
          try { await api(`/api/admin/orders/${o.id}`, { method: 'PUT', body: { shop: slug, status: e.target.value } }); toast('Статус оновлено'); }
          catch (ex) { toast(ex.message); }
        } }, Object.entries(STATUS).map(([k, v]) => h('option', { value: k, selected: o.status === k }, v)))),
    )))));
}

// ---------- товари ----------
const pairsToText = (o, join) => Object.entries(o || {}).map(([k, v]) => `${k}: ${join ? v.join(', ') : v}`).join('\n');
const textToPairs = (t, list) => {
  const out = {};
  for (const line of t.split('\n')) {
    const i = line.indexOf(':');
    if (i < 1) continue;
    const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim();
    if (k && v) out[k] = list ? v.split(',').map(s => s.trim()).filter(Boolean) : v;
  }
  return out;
};

async function viewProducts() {
  const items = await api(`/api/admin/products?shop=${slug}`);

  const removeProduct = async (p, after) => {
    const ok = await confirmDialog(`Видалити товар «${p.title}»? Відновити його буде неможливо, а його фото теж видаляться. Минулі замовлення збережуться. Якщо треба лише прибрати товар з вітрини, зніміть у його картці позначку «Показувати на вітрині».`);
    if (!ok) return;
    try {
      await api(`/api/admin/products/${p.id}?shop=${encodeURIComponent(slug)}`, { method: 'DELETE' });
      toast('Товар видалено');
      after?.();
      refreshTab();
    } catch (ex) { toast(ex.message); }
  };

  const wrap = h('div', null,
    h('div', { style: 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px' },
      h('button', { class: 'btn small', onclick: () => edit(null) }, '+ Додати товар'),
      h('button', { class: 'btn ghost small', onclick: () => [...document.querySelectorAll('.tabs button')].find(b => b.textContent === 'Імпорт')?.click() }, 'Імпортувати з файлу (таблиця або ZIP з фото)'),
      h('span', { class: 'hint' }, items.length ? `Товарів: ${items.length}` : '')),
    items.length ? h('div', { class: 'scroll' }, h('table', null,
      h('thead', null, h('tr', null, ['', 'Назва', 'Категорія', 'Ціна', 'Залишок', ''].map((t, i) => h('th', { class: i === 3 || i === 4 ? 'num' : '' }, t)))),
      h('tbody', null, items.map(p => h('tr', { class: p.active ? '' : 'off' },
        h('td', null, h('img', { src: p.images[0], alt: '', width: 40, style: 'border-radius:6px;aspect-ratio:4/5;object-fit:cover' })),
        h('td', null, p.title, p.active ? null : h('div', { class: 'hint' }, 'Прихований на вітрині'), p.tr?.en?.title ? h('div', { class: 'hint' }, p.tr.en.title) : null),
        h('td', null, p.category),
        h('td', { class: 'num' }, `${fmt(p.price)} ${currency}`),
        h('td', { class: 'num' }, p.stock),
        h('td', { class: 'num' }, h('div', { class: 'row-actions' },
          h('button', { class: 'btn ghost small', onclick: () => edit(p) }, 'Змінити'),
          h('button', { class: 'btn danger small', onclick: () => removeProduct(p), 'aria-label': `Видалити товар ${p.title}` }, 'Видалити'))),
      ))))) : h('div', { class: 'empty' }, 'Товарів немає. Натисніть «+ Додати товар» або завантажте їх з таблиці на вкладці «Імпорт».'));

  function edit(p) {
    const f = p ? { ...p } : { title: '', category: '', brand: '', price: '', old_price: '', description: '', options: {}, specs: {}, image: '', stock: 5, is_new: false, active: true };
    const en = { title: '', category: '', brand: '', description: '', options: {}, specs: {}, ...(p?.tr?.en || {}) };
    const err = h('div', { class: 'err', role: 'alert' });
    const field = (label, key, attrs = {}) => h('label', { class: 'field' }, h('span', null, label), h('input', { class: 'input', value: f[key] ?? '', oninput: e => (f[key] = e.target.value), ...attrs }));
    const enField = (label, key) => h('label', { class: 'field' }, h('span', null, label), h('input', { class: 'input', value: en[key] ?? '', oninput: e => (en[key] = e.target.value) }));
    // Фото товару: кілька штук, перше є обкладинкою. Їх можна завантажити пачкою, прибрати та поміняти місцями.
    const imgs = String(f.image || '').split('|').map(s => s.trim()).filter(Boolean);
    const thumbs = h('div', { class: 'thumbs' });
    const drawThumbs = () => {
      f.image = imgs.join('|');
      thumbs.replaceChildren(...imgs.map((src, i) => h('div', { class: 'thumb' },
        h('img', { src, alt: '' }),
        i === 0 ? h('span', { class: 'cover' }, 'Обкладинка') : h('button', { type: 'button', class: 'mk', onclick: () => { const [s] = imgs.splice(i, 1); imgs.unshift(s); drawThumbs(); } }, 'Зробити першим'),
        h('button', { type: 'button', class: 'x', 'aria-label': 'Прибрати фото', onclick: () => { imgs.splice(i, 1); drawThumbs(); } }, '×'))));
    };
    drawThumbs();

    // Завантаження фото: перетягуванням або вибором, кілька разом, з показом прогресу
    const uploadStatus = h('div', { class: 'hint', style: 'margin-top:6px' });
    let uploading = 0;
    const addFiles = async files => {
      err.textContent = '';
      const list = files.filter(x => /^image\/(png|jpeg|webp)$/.test(x.type) || /\.(png|jpe?g|webp)$/i.test(x.name));
      if (!list.length) { err.textContent = 'Потрібні файли PNG, JPG або WEBP.'; return; }
      uploading++;
      let n = 0;
      for (const file of list) {
        if (imgs.length >= 8) { err.textContent = 'Максимум 8 фото на товар.'; break; }
        uploadStatus.textContent = `Завантажую фото ${++n} з ${list.length}…`;
        try { imgs.push(await uploadImage(file)); drawThumbs(); }
        catch (ex) { err.textContent = `${file.name}: ${ex.message}`; }
      }
      uploadStatus.textContent = '';
      uploading--;
    };
    const picker = h('input', { type: 'file', multiple: true, hidden: true, accept: 'image/png,image/jpeg,image/webp', 'aria-label': 'Додати фото', onchange: e => { addFiles([...e.target.files]); e.target.value = ''; } });
    const zone = h('label', { class: 'imp-drop small', tabindex: '0' }, picker,
      h('b', null, 'Перетягніть фото сюди'), h('span', { class: 'hint' }, 'або натисніть, щоб вибрати (можна одразу кілька)'));
    zone.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); picker.click(); } });
    zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('over'); addFiles([...e.dataTransfer.files]); });

    const dlg = h('dialog', null,
      h('form', { method: 'dialog', onsubmit: async e => {
        e.preventDefault();
        err.textContent = '';
        if (uploading) { err.textContent = 'Зачекайте, фото ще завантажуються.'; return; }
        try {
          const body = { ...f, shop: slug, en };
          if (p) await api(`/api/admin/products/${p.id}`, { method: 'PUT', body });
          else await api('/api/admin/products', { method: 'POST', body });
          dlg.close(); toast(p ? 'Збережено' : 'Товар додано'); refreshTab();
        } catch (ex) { err.textContent = ex.message; }
      } },
        h('h2', { style: 'margin-top:0' }, p ? 'Змінити товар' : 'Новий товар'),
        field('Назва', 'title'),
        h('div', { class: 'row' }, field('Категорія', 'category'), field('Бренд', 'brand')),
        h('div', { class: 'row' }, field('Ціна', 'price', { type: 'number', min: '0' }), field('Стара ціна', 'old_price', { type: 'number', min: '0' }), field('Залишок', 'stock', { type: 'number', min: '0' })),
        h('label', { class: 'field' }, h('span', null, 'Опис'), h('textarea', { class: 'input', oninput: e => (f.description = e.target.value) }, f.description)),
        h('label', { class: 'field' }, h('span', null, 'Варіанти на вибір (по рядку на групу)'),
          h('textarea', { class: 'input mono', placeholder: 'Розмір: S, M, L\nКолір: Чорний, Сірий', oninput: e => (f.options = textToPairs(e.target.value, true)) }, pairsToText(f.options, true))),
        h('label', { class: 'field' }, h('span', null, 'Характеристики (по рядку)'),
          h('textarea', { class: 'input mono', placeholder: 'Склад: бавовна', oninput: e => (f.specs = textToPairs(e.target.value, false)) }, pairsToText(f.specs, false))),
        h('details', { class: 'en-box', open: !!p?.tr?.en },
          h('summary', null, 'Англійська версія (необовʼязково)'),
          h('p', { class: 'hint' }, 'Показується покупцям, які обрали English. Якщо поле порожнє, на вітрині буде український текст.'),
          enField('Name', 'title'),
          h('div', { class: 'row' }, enField('Category', 'category'), enField('Brand', 'brand')),
          h('label', { class: 'field' }, h('span', null, 'Description'), h('textarea', { class: 'input', oninput: e => (en.description = e.target.value) }, en.description)),
          h('label', { class: 'field' }, h('span', null, 'Options (той самий порядок і кількість значень, що в українській версії)'),
            h('textarea', { class: 'input mono', placeholder: 'Size: S, M, L\nColor: Black, Grey', oninput: e => (en.options = textToPairs(e.target.value, true)) }, pairsToText(en.options, true))),
          h('label', { class: 'field' }, h('span', null, 'Specs (стільки ж рядків, що й в українській версії)'),
            h('textarea', { class: 'input mono', placeholder: 'Material: cotton', oninput: e => (en.specs = textToPairs(e.target.value, false)) }, pairsToText(en.specs, false)))),
        h('div', { class: 'field' }, h('span', null, 'Фото'),
          thumbs, zone, uploadStatus,
          h('div', { class: 'hint', style: 'margin-top:6px' }, 'PNG, JPG або WEBP, до 8 фото. Великі фото стискаються автоматично. Перше фото стане обкладинкою, його можна змінити. Без фото на вітрині показується сіра заглушка.')),
        h('label', { class: 'radio' }, h('input', { type: 'checkbox', checked: !!f.is_new, onchange: e => (f.is_new = e.target.checked) }), 'Показувати мітку «Новинка»'),
        h('label', { class: 'radio' }, h('input', { type: 'checkbox', checked: !!f.active, onchange: e => (f.active = e.target.checked) }), 'Показувати на вітрині'),
        err,
        h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
          h('button', { class: 'btn', type: 'submit', style: 'flex:1 1 140px' }, p ? 'Зберегти' : 'Додати товар'),
          h('button', { class: 'btn ghost', type: 'button', style: 'flex:1 1 120px', onclick: () => dlg.close() }, 'Скасувати'),
          p ? h('button', { class: 'btn danger', type: 'button', style: 'flex:1 1 120px', onclick: () => removeProduct(p, () => dlg.close()) }, 'Видалити') : null)));
    document.body.append(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    dlg.showModal();
  }
  return wrap;
}

// ---------- імпорт ----------
// CSV із Excel часто зберігається в Windows-1251: якщо це не UTF-8, читаємо як 1251, щоб кирилиця не ламалась
const decodeText = buf => {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1251').decode(buf); }
};

// 1 товар, 2-4 товари, 5+ товарів
const goods = n => {
  const a = n % 10, b = n % 100;
  return `${n} ${a === 1 && b !== 11 ? 'товар' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'товари' : 'товарів'}`;
};

const FIELD_UK = { title: 'назва', category: 'категорія', brand: 'бренд', price: 'ціна', old_price: 'стара ціна', description: 'опис', options: 'опції', specs: 'характеристики', image: 'фото', stock: 'залишок' };

// Довідка по колонках: [назва, обов'язкова, що писати, приклад]
const COLUMN_DOCS = [
  ['назва', 'так', 'Назва товару. За нею система розуміє, що товар уже є: тоді він оновиться, а не задублюється.', 'Худі Cloud'],
  ['ціна', 'так', 'Число без пробілів і знака валюти.', '1990'],
  ['категорія', 'ні', 'Розділ каталогу. Однакові категорії обʼєднуються в одну кнопку на вітрині.', 'Худі'],
  ['бренд', 'ні', 'Назва бренду.', 'Street Wear'],
  ['стара ціна', 'ні', 'Більша за ціну: тоді на вітрині буде знижка із закресленою ціною.', '2390'],
  ['опис', 'ні', 'Короткий текст про товар. Якщо в тексті є коми, візьміть його в лапки.', 'Мʼякий футер, капюшон'],
  ['опції', 'ні', 'Що обирає покупець. Група:значення|значення. Кілька груп через «;».', 'Розмір:S|M|L;Колір:Чорний|Сірий'],
  ['характеристики', 'ні', 'Довідкова інформація, яку покупець лише читає. Ключ:значення через «;».', 'Склад:100% бавовна;Щільність:340 г/м²'],
  ['фото', 'ні', 'Імена файлів із ZIP-архіву або посилання на картинки. Кілька фото через «|», перше стане обкладинкою.', 'cloud-1.jpg|cloud-2.jpg'],
  ['залишок', 'ні', 'Скільки штук є в наявності. 0 = «Немає в наявності», порожньо = 10.', '12'],
];

const ZIP_TREE = `мій-каталог.zip
├─ products.csv        ← таблиця з товарами (одна на весь архів)
└─ photos/             ← папка з картинками (можна без папки)
   ├─ cloud-1.jpg
   ├─ cloud-2.jpg
   └─ cap-1.png`;

const CSV_EXAMPLE = `назва,ціна,категорія,опції,фото,залишок
Худі Cloud,1990,Худі,"Розмір:S|M|L;Колір:Чорний|Сірий","cloud-1.jpg|cloud-2.jpg",12
Кепка Classic,590,Аксесуари,Колір:Чорний|Бежевий,cap-1.png,30`;

async function viewImport() {
  let source = null;   // { kind: 'zip' | 'csv' | 'url', ... }: що саме імпортуємо
  let ready = null;    // результат останньої перевірки

  const kindLabel = { zip: 'ZIP-архів із фото', csv: 'Таблиця CSV', url: 'Google Таблиця за посиланням' };
  const badge = (text, cls = '') => h('span', { class: `imp-badge ${cls}` }, text);
  const card = (title, ...kids) => h('section', { class: 'imp-card' }, h('h3', null, title), ...kids);
  const code = text => h('pre', { class: 'code' }, text);

  const fileNote = h('div');
  const chosen = h('div');
  const checkBox = h('div');
  const result = h('div');
  const download = h('input', { type: 'checkbox', checked: true });
  const runBtn = h('button', { class: 'btn', disabled: true, style: 'max-width:340px' }, 'Імпортувати');
  const input = h('input', { type: 'file', accept: '.zip,.csv,.txt,application/zip,text/csv', hidden: true, 'aria-label': 'Файл для імпорту' });
  const pasteBox = h('textarea', { class: 'input mono', placeholder: 'назва,ціна,категорія,…', style: 'min-height:120px' });
  const urlInput = h('input', { class: 'input', placeholder: 'https://docs.google.com/spreadsheets/d/…/export?format=csv' });

  // ---------- запити ----------
  // ZIP читається прямо в браузері: таблиця йде на сервер текстом, а фото завантажуються по одному
  const parseZip = async src => {
    if (src.parsed) return src.parsed;
    const entries = await readZip(await src.file.arrayBuffer());
    const hidden = key => /(^|\/)(__macosx\/|\.)/.test(key);
    const csvEntry = entries
      .filter(e => /\.csv$/i.test(e.name) && !hidden(normName(e.name)))
      .sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
    if (!csvEntry) throw new Error('В архіві немає файлу .csv з товарами');
    const imgs = new Map(); // нормалізований шлях -> { data, type }
    for (const e of entries) {
      const key = normName(e.name);
      if (e === csvEntry || hidden(key)) continue;
      const type = sniffImage(e.data);
      if (type) imgs.set(key, { data: e.data, type });
    }
    src.parsed = { csvText: decodeBytes(csvEntry.data), csvName: csvEntry.name, images: imgs };
    return src.parsed;
  };

  const send = async (src, dry, onProgress) => {
    const dl = download.checked;
    if (src.kind === 'zip') {
      const z = await parseZip(src);
      const check = () => api('/api/admin/import-check', { method: 'POST', body: { shop: slug, csv: z.csvText, files: [...z.images.keys()], zip: { csv: z.csvName, images: z.images.size } } });
      if (dry) return check();
      // які файли з архіву справді потрібні таблиці: завантажуємо лише їх, по 3 одночасно
      const need = (ready && source === src ? ready : await check()).matched || [];
      const photoMap = {};
      const failed = [];
      let done = 0;
      const queue = [...need];
      await Promise.all(Array.from({ length: 3 }, async () => {
        while (queue.length) {
          const { key, tokens } = queue.shift();
          const img = z.images.get(key);
          try {
            const url = await uploadImage(new Blob([img.data], { type: IMG_MIME[img.type] }));
            for (const t of tokens) photoMap[t] = url;
          } catch (e) { failed.push(`«${key}»: ${e.message}`); }
          onProgress?.(++done, need.length);
        }
      }));
      const r = await api('/api/admin/import', { method: 'POST', body: { shop: slug, csv: z.csvText, photoMap, download: dl } });
      if (failed.length) { r.warnings = [...failed.map(f => `Фото не завантажено ${f}`), ...(r.warnings || [])]; r.warnings_total = (r.warnings_total || 0) + failed.length; }
      return r;
    }
    return api(`/api/admin/import${dry ? '-check' : ''}`, { method: 'POST', body: { shop: slug, csv: src.kind === 'csv' ? src.text : '', url: src.kind === 'url' ? src.url : '', download: dl } });
  };

  // ---------- звіт перевірки ----------
  const line = (cls, text) => h('p', { class: `imp-line ${cls}` }, text);

  const renderCheck = c => {
    const parts = [];
    if (c.zip) parts.push(line('ok', `✓ Архів прочитано: таблиця «${c.zip.csv}», картинок в архіві: ${c.zip.images}.`));

    parts.push(h('div', { class: 'imp-cols' }, h('span', { class: 'hint' }, 'Колонки: '),
      ...c.columns.map(col => h('span', {
        class: col.field ? 'imp-chip ok' : 'imp-chip skip',
        title: col.field ? 'Розпізнано' : 'Цієї колонки система не знає, її буде пропущено',
      }, col.field ? `${col.header} ✓` : `${col.header} (пропущено)`))));

    if (c.missingRequired.length) {
      parts.push(line('bad', `✗ У таблиці немає обовʼязкових колонок: ${c.missingRequired.map(f => FIELD_UK[f]).join(', ')}. Перший рядок файлу має містити назви колонок, дивіться таблицю в кроці 1.`));
    } else {
      parts.push(line(c.valid ? 'ok' : 'bad', `${c.valid ? '✓' : '✗'} Рядків у таблиці: ${c.total}. Буде додано нових: ${c.willCreate}, оновлено наявних: ${c.willUpdate}.`));
    }
    if (c.errors.length) {
      parts.push(line('warn', `! Рядки з помилками (їх пропустять, решта імпортується): ${c.errors.length}`));
      parts.push(h('ul', { class: 'imp-list' }, c.errors.slice(0, 10).map(e => h('li', null, e)), c.errors.length > 10 ? h('li', null, `…і ще ${c.errors.length - 10}`) : null));
    }
    if (c.duplicates.length) parts.push(line('warn', `! Однакові назви в таблиці: ${c.duplicates.slice(0, 5).join(', ')}. Для таких товарів залишиться останній рядок.`));

    const ph = c.photos;
    if (ph.found) parts.push(line('ok', `✓ Фото з архіву знайдено: ${ph.found}.`));
    if (ph.urls) parts.push(line('', `Фото за посиланнями: ${ph.urls}. ${download.checked ? 'Їх буде завантажено на ваш сервер.' : 'Їх буде збережено як посилання.'}`));
    if (ph.noArchive) parts.push(line('warn', `! У таблиці вказані імена файлів з фото (${ph.noArchive}), але ZIP-архів не завантажено. Щоб додати ці фото, імпортуйте ZIP.`));
    if (ph.missing.length) {
      parts.push(line('warn', `! Фото, яких немає в архіві: ${ph.missing.length}. Такі товари додадуться без цих картинок.`));
      parts.push(h('ul', { class: 'imp-list' }, ph.missing.slice(0, 8).map(m => h('li', null, m)), ph.missing.length > 8 ? h('li', null, `…і ще ${ph.missing.length - 8}`) : null));
    }
    if (c.unused.length) parts.push(line('', `В архіві є картинки, яких немає в таблиці (не використаються): ${c.unused.slice(0, 5).join(', ')}${c.unused.length > 5 ? '…' : ''}`));

    if (c.preview.length) {
      const photoCell = photos => photos.length ? photos.map(p => h('span', { class: `imp-ph ${p.status}` }, p.status === 'ok' ? `✓ ${p.token}` : p.status === 'missing' ? `✗ ${p.token}` : p.status === 'url' ? 'посилання' : `? ${p.token}`)) : [h('span', { class: 'hint' }, 'без фото')];
      parts.push(h('p', { class: 'hint', style: 'margin:12px 0 4px' }, c.preview.length === 1 ? 'Так виглядатиме цей товар:' : `Так виглядатимуть перші ${goods(c.preview.length)}:`));
      parts.push(h('div', { class: 'scroll' }, h('table', { class: 'imp-table' },
        h('thead', null, h('tr', null, ['Рядок', 'Назва', 'Категорія', 'Ціна', 'Залишок', 'Опції', 'Фото'].map(t => h('th', null, t)))),
        h('tbody', null, c.preview.map(p => h('tr', null,
          h('td', null, p.row), h('td', null, p.title), h('td', null, p.category || '—'), h('td', null, `${fmt(p.price)} ${currency}`),
          h('td', null, p.stock), h('td', null, p.options ? `груп: ${p.options}` : '—'), h('td', null, ...photoCell(p.photos))))))));
    }

    checkBox.replaceChildren(h('div', { class: 'imp-report' }, h('b', null, 'Перевірка файлу'), ...parts));
    const blocked = !!c.missingRequired.length || !c.valid;
    runBtn.disabled = blocked;
    runBtn.textContent = blocked ? 'Імпортувати' : `Імпортувати ${goods(c.valid)}`;
  };

  const check = async () => {
    if (!source) return;
    runBtn.disabled = true;
    checkBox.replaceChildren(h('p', { class: 'hint' }, 'Перевіряю файл…'));
    try { ready = await send(source, true); renderCheck(ready); }
    catch (e) { ready = null; checkBox.replaceChildren(h('div', { class: 'err' }, e.message)); }
  };

  const setSource = src => {
    source = src; result.replaceChildren(); fileNote.replaceChildren();
    chosen.replaceChildren(h('div', { class: 'imp-chosen' },
      badge(kindLabel[src.kind], 'on'),
      h('span', null, src.name || src.url || 'вставлений текст'),
      src.size ? h('span', { class: 'hint' }, `${(src.size / 1048576).toFixed(1)} МБ`) : null,
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => { source = null; ready = null; chosen.replaceChildren(); checkBox.replaceChildren(); runBtn.disabled = true; runBtn.textContent = 'Імпортувати'; input.value = ''; } }, 'Прибрати')));
    check();
  };

  const note = (cls, text) => fileNote.replaceChildren(line(cls, text));

  const handleFile = async f => {
    const name = f.name, low = name.toLowerCase();
    if (low.endsWith('.zip')) setSource({ kind: 'zip', file: f, name, size: f.size });
    else if (/\.(csv|txt)$/.test(low)) setSource({ kind: 'csv', text: decodeText(await f.arrayBuffer()), name, size: f.size });
    else if (/\.(png|jpe?g|webp|gif|svg)$/.test(low)) note('warn', 'Окремі картинки імпортувати не можна. Покладіть їх в один ZIP-архів разом із таблицею (див. крок 1) або додайте фото в картці товару.');
    else if (/\.(xlsx?|ods|numbers)$/.test(low)) note('warn', 'Файли Excel не підходять. Відкрийте їх у Excel і збережіть як CSV: Файл → Зберегти як → «CSV UTF-8». Потім завантажте CSV сюди.');
    else note('warn', `Формат файлу «${name}» не підтримується. Підходять ZIP-архів (з таблицею й картинками) або таблиця CSV.`);
  };

  const drop = h('label', { class: 'imp-drop', tabindex: '0' },
    input,
    h('b', null, 'Перетягніть сюди ZIP-архів або CSV'),
    h('span', { class: 'hint' }, 'або натисніть, щоб вибрати файл на компʼютері'));
  input.addEventListener('change', () => { if (input.files[0]) handleFile(input.files[0]); });
  drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => {
    e.preventDefault(); drop.classList.remove('over');
    const files = [...e.dataTransfer.files];
    const target = files.find(f => /\.(zip|csv|txt)$/i.test(f.name)) || files[0];
    if (target) handleFile(target);
  });

  download.addEventListener('change', () => { if (ready && source) renderCheck(ready); });

  runBtn.addEventListener('click', async () => {
    if (!source) return;
    runBtn.disabled = true;
    result.replaceChildren(h('p', { class: 'hint' }, 'Імпортую… Якщо фото багато, це може зайняти хвилину.'));
    result.scrollIntoView({ block: 'center', behavior: 'smooth' });
    try {
      const r = await send(source, false, (n, total) => result.replaceChildren(h('p', { class: 'hint' }, `Завантажую фото ${n} з ${total}…`)));
      const summary = `Додано: ${r.created}, оновлено: ${r.updated}, фото: ${r.images}${r.errors.length ? `, пропущено рядків з помилками: ${r.errors.length}` : ''}.`;
      result.replaceChildren(h('div', { class: 'imp-card imp-done' },
        h('b', { style: 'font-size:17px' }, 'Імпорт завершено'),
        h('p', { style: 'margin:6px 0 0' }, summary),
        r.errors.length ? h('ul', { class: 'imp-list' }, r.errors.slice(0, 10).map(e => h('li', null, e))) : null,
        r.warnings?.length ? h('div', null, h('p', { class: 'hint', style: 'margin:10px 0 4px' }, `Не вдалося додати деякі фото (${r.warnings_total || r.warnings.length}). Товари при цьому додано без них:`),
          h('ul', { class: 'imp-list' }, r.warnings.map(w => h('li', null, w)))) : null,
        h('div', { style: 'margin-top:12px' }, h('button', { class: 'btn small', onclick: () => [...document.querySelectorAll('.tabs button')].find(b => b.textContent === 'Товари')?.click() }, 'Перейти до товарів'))));
      toast(summary);
      check();
    } catch (e) {
      result.replaceChildren(h('div', { class: 'err' }, e.message));
      toast(e.message);
      runBtn.disabled = false;
    }
    result.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });

  return h('div', { class: 'imp', style: 'max-width:760px' },
    h('p', { style: 'margin-top:0' }, 'Додайте або оновіть багато товарів одним файлом. Спершу система перевірить файл і покаже, що вийде, і лише потім запише товари.'),

    card('Які файли можна імпортувати',
      h('div', { class: 'scroll' }, h('table', { class: 'imp-table' },
        h('thead', null, h('tr', null, ['Файл', 'Що всередині', 'Коли вибрати'].map(t => h('th', null, t)))),
        h('tbody', null,
          h('tr', null, h('td', null, badge('ZIP')), h('td', null, 'Таблиця .csv і картинки (PNG, JPG, WEBP)'), h('td', null, 'Є фото. Найзручніший спосіб: усе за один раз.')),
          h('tr', null, h('td', null, badge('CSV')), h('td', null, 'Лише таблиця. Фото можна вказати посиланнями.'), h('td', null, 'Фото немає або вони вже лежать в інтернеті.')),
          h('tr', null, h('td', null, badge('Google')), h('td', null, 'Посилання на Google Таблицю'), h('td', null, 'Каталог ведеться в Google Таблицях.')),
          h('tr', null, h('td', null, badge('PNG JPG', 'no')), h('td', null, 'Окремі картинки'), h('td', null, 'Самі по собі не імпортуються: покладіть їх у ZIP або додайте фото в картці товару.')),
          h('tr', null, h('td', null, badge('XLSX', 'no')), h('td', null, 'Файл Excel'), h('td', null, 'Не підходить. Збережіть його в Excel як CSV UTF-8.'))))),
      h('p', { class: 'hint', style: 'margin:8px 0 0' }, 'Імпорт нічого не видаляє: товари, яких немає у файлі, лишаються на місці. Товар із такою самою назвою оновлюється, а не дублюється.')),

    card('Крок 1. Підготуйте файл',
      h('details', { open: true }, h('summary', null, 'Як зібрати ZIP-архів із фото'),
        h('p', { class: 'hint' }, 'Покладіть таблицю та картинки в одну папку й заархівуйте. У колонці «фото» впишіть імена файлів.'),
        code(ZIP_TREE),
        h('p', { class: 'hint' }, 'Windows: виділіть файли, права кнопка миші → «Надіслати» → «Стиснута ZIP-папка». Mac: права кнопка → «Стиснути». Назви файлів у таблиці й в архіві мають збігатися (регістр не важливий).')),
      h('details', { open: true }, h('summary', null, 'Які колонки має мати таблиця'),
        h('p', { class: 'hint' }, 'Перший рядок таблиці це назви колонок. Порядок колонок не важливий, зайві колонки пропускаються. Розділювач: кома або крапка з комою.'),
        h('div', { class: 'scroll' }, h('table', { class: 'imp-table' },
          h('thead', null, h('tr', null, ['Колонка', 'Обовʼязкова', 'Що писати', 'Приклад'].map(t => h('th', null, t)))),
          h('tbody', null, COLUMN_DOCS.map(([name, req, what, ex]) => h('tr', null,
            h('td', null, h('b', null, name)), h('td', null, req === 'так' ? badge('так', 'on') : badge('ні')), h('td', null, what), h('td', { class: 'mono' }, ex))))))),
      h('details', null, h('summary', null, 'Приклад таблиці'),
        code(CSV_EXAMPLE),
        h('p', { class: 'hint' }, 'Excel: Файл → Зберегти як → «CSV UTF-8». Кодування Windows-1251 теж розпізнається автоматично.')),
      h('p', { style: 'margin:10px 0 0' }, h('a', { href: '/sample-with-photos.zip', download: 'sample-with-photos.zip' }, 'Завантажити приклад ZIP із фото'), ' · ', h('a', { href: '/sample.csv', download: 'sample.csv' }, 'приклад таблиці без фото'))),

    card('Крок 2. Виберіть файл',
      drop, fileNote, chosen, checkBox,
      h('label', { class: 'radio', style: 'margin:12px 0 0' }, download, h('div', null, 'Завантажувати картинки за посиланнями на мій сервер',
        h('div', { class: 'hint' }, 'Діє, якщо у «фото» стоять посилання http(s). Так фото не зникнуть, коли їх приберуть на чужому сайті. Потрібні прямі посилання на файл картинки, а не на сторінку Google Drive чи Dropbox.')))),

    card('Крок 3. Імпортуйте',
      h('p', { class: 'hint', style: 'margin:0 0 10px' }, 'Кнопка стане активною, коли файл пройде перевірку.'),
      runBtn),
    result,

    h('details', { class: 'imp-card' }, h('summary', null, 'Інші способи: вставити текст CSV або посилання на Google Таблицю'),
      h('p', { class: 'hint' }, 'Вставте текст таблиці. Фото в такому варіанті можуть бути лише посиланнями.'),
      pasteBox,
      h('div', { style: 'margin:8px 0 16px' }, h('button', { class: 'btn small', type: 'button', onclick: () => { if (!pasteBox.value.trim()) return toast('Вставте текст таблиці'); setSource({ kind: 'csv', text: pasteBox.value, name: 'вставлений текст' }); } }, 'Перевірити текст')),
      h('p', { class: 'hint' }, 'Google Таблиця: Файл → Поділитися → доступ «усім, хто має посилання». Потім візьміть посилання виду …/export?format=csv.'),
      urlInput,
      h('div', { style: 'margin-top:8px' }, h('button', { class: 'btn small', type: 'button', onclick: () => { if (!urlInput.value.trim()) return toast('Вставте посилання'); setSource({ kind: 'url', url: urlInput.value.trim() }); } }, 'Перевірити посилання'))),

    h('p', { class: 'hint' }, 'Англійські версії товарів з імпорту не завантажуються: їх додають у картці товару, блок «Англійська версія».'));
}

// ---------- статистика ----------
async function viewStats() {
  const s = await api(`/api/admin/stats?shop=${slug}`);
  currency = s.currency;
  const stat = (label, value) => h('div', { class: 'stat' }, h('span', { class: 'hint' }, label), h('b', null, value));
  return h('div', null,
    h('div', { class: 'row' },
      stat('Усього замовлень', s.orders),
      stat('Виторг', `${fmt(s.revenue)} ${s.currency}`),
      stat('Середній чек', `${fmt(s.avg)} ${s.currency}`),
      stat('За 7 днів', `${s.last7.orders} · ${fmt(s.last7.revenue)} ${s.currency}`)),
    h('h2', null, 'За статусами'),
    h('div', { class: 'row' }, Object.entries(STATUS).map(([k, v]) => stat(v, s.byStatus[k] || 0))),
    h('h2', null, 'Що купують найчастіше'),
    s.top.length ? h('table', null, h('tbody', null, s.top.map(t => h('tr', null, h('td', null, t.title), h('td', { class: 'num' }, `${t.qty} шт.`), h('td', { class: 'num' }, `${fmt(t.sum)} ${s.currency}`)))))
      : h('p', { class: 'hint' }, 'Поки немає даних.'),
    h('h2', null, `Питання в чаті без відповіді (усього повідомлень: ${s.chats})`),
    s.unanswered.length ? h('table', null, h('tbody', null, s.unanswered.map(u => h('tr', null, h('td', null, u.message), h('td', { class: 'num hint' }, utcToLocal(u.created_at))))))
      : h('p', { class: 'hint' }, 'Усі питання отримали відповідь.'));
}

// ---------- налаштування магазину ----------
async function viewSettings() {
  const [s, owners] = await Promise.all([api(`/api/admin/settings?shop=${slug}`), api(`/api/admin/owners?shop=${slug}`)]);
  const f = { accent: s.accent, currency: s.currency, uk: { ...s.uk }, en: { ...s.en } };
  const err = h('div', { class: 'err', role: 'alert' });

  const text = (lang, key, label, big) => h('label', { class: 'field' }, h('span', null, label),
    big ? h('textarea', { class: 'input', oninput: e => (f[lang][key] = e.target.value) }, f[lang][key])
      : h('input', { class: 'input', value: f[lang][key], oninput: e => (f[lang][key] = e.target.value) }));

  const form = h('form', { style: 'max-width:680px', onsubmit: async e => {
    e.preventDefault();
    err.textContent = '';
    try {
      await api('/api/admin/settings', { method: 'PUT', body: { shop: slug, accent: f.accent, currency: f.currency, uk: f.uk, en: f.en } });
      toast('Збережено');
      await window.__adminRefresh();
    } catch (ex) { err.textContent = ex.message; }
  } },
    h('h2', { style: 'margin-top:0' }, 'Магазин'),
    text('uk', 'name', 'Назва', false),
    text('uk', 'about', 'Короткий опис', false),
    text('uk', 'delivery_text', 'Доставка', true),
    text('uk', 'returns_text', 'Повернення та обмін', true),
    text('uk', 'payment_text', 'Оплата', true),
    text('uk', 'pickup_address', 'Адреса самовивозу', false),
    h('div', { class: 'row' },
      h('label', { class: 'field' }, h('span', null, 'Колір акценту'), h('input', { class: 'input', type: 'color', value: f.accent, style: 'padding:4px;height:44px', oninput: e => (f.accent = e.target.value) })),
      h('label', { class: 'field' }, h('span', null, 'Валюта'), h('input', { class: 'input', value: f.currency, maxlength: '4', oninput: e => (f.currency = e.target.value) }))),
    h('details', { class: 'en-box' },
      h('summary', null, 'Англійська версія'),
      h('p', { class: 'hint' }, 'Показується покупцям, які обрали English. Порожні поля замінюються українським текстом.'),
      text('en', 'name', 'Name', false), text('en', 'about', 'About', false), text('en', 'delivery_text', 'Delivery', true),
      text('en', 'returns_text', 'Returns', true), text('en', 'payment_text', 'Payment', true), text('en', 'pickup_address', 'Pickup address', false)),
    err,
    h('button', { class: 'btn', type: 'submit', style: 'max-width:240px' }, 'Зберегти'));

  const notifyBox = h('div', { class: 'stat', style: 'margin-top:16px;max-width:680px' },
    h('b', { style: 'font-size:16px' }, 'Сповіщення про замовлення'),
    h('p', { class: 'hint' }, s.manager_connected
      ? 'Підключено: нові замовлення приходять у Telegram-чат власника.'
      : 'Не підключено. Власник відкриває своє посилання-запрошення або пише боту /manager у потрібному чаті.'),
    s.manager_connected ? h('button', { class: 'btn ghost small', onclick: async () => {
      try { const r = await api('/api/admin/test-notify', { method: 'POST', body: { shop: slug } }); toast(r.sent ? 'Тест надіслано в чат' : 'Telegram не прийняв повідомлення'); }
      catch (ex) { toast(ex.message); }
    } }, 'Надіслати тест') : null);

  const ownersBox = h('div', { style: 'margin-top:24px;max-width:680px' },
    h('h2', null, 'Доступ до адмінки'),
    owners.length ? h('table', null, h('tbody', null, owners.map(o => h('tr', null,
      h('td', null, o.name || '(без імені)', h('div', { class: 'hint' }, `Telegram ID ${o.tg_user_id}`)),
      h('td', { class: 'num' }, h('button', { class: 'btn ghost small', onclick: async () => {
        if (!await confirmDialog(`Прибрати доступ до адмінки для «${o.name || o.tg_user_id}»?`, 'Прибрати')) return;
        try { await api(`/api/admin/owners/${o.id}?shop=${slug}`, { method: 'DELETE' }); toast('Доступ прибрано'); window.__adminRefresh?.(); } catch (ex) { toast(ex.message); }
      } }, 'Прибрати')))))) : h('p', { class: 'hint' }, 'Власників поки немає.'),
    h('div', { style: 'margin-top:10px' }, h('button', { class: 'btn small', onclick: () => showInvite(slug).catch(ex => toast(ex.message)) }, 'Запросити власника або менеджера')));

  const botLink = me.bot ? `https://t.me/${me.bot}?start=${slug}` : '';
  const linkBox = botLink ? h('div', { class: 'stat', style: 'margin-top:16px;max-width:680px' },
    h('b', { style: 'font-size:16px' }, 'Посилання для покупців'),
    h('p', { class: 'hint' }, 'Надсилайте це посилання клієнтам: воно відкриває бота й кнопку «Відкрити магазин».'),
    h('input', { class: 'input mono', readonly: true, value: botLink, onfocus: e => e.target.select(), 'aria-label': 'Посилання для покупців' })) : null;

  return h('div', null, form, notifyBox, linkBox, ownersBox);
}

// ---------- підключення Telegram (лише адміністратор) ----------
// На Vercel бот працює через вебхук: Telegram сам надсилає повідомлення на адресу сайту. Налаштовується одним натисканням.
function telegramBox() {
  const box = h('div', { class: 'stat', style: 'max-width:680px;margin-bottom:20px' });
  const draw = async () => {
    box.replaceChildren(h('b', { style: 'font-size:16px' }, 'Підключення Telegram'), h('p', { class: 'hint' }, 'Перевіряю…'));
    try {
      const s = await api('/api/admin/telegram-status');
      const parts = [h('b', { style: 'font-size:16px' }, 'Підключення Telegram')];
      if (!s.configured) {
        parts.push(h('p', { class: 'imp-line bad' }, `✗ ${s.reason}. Додайте змінну TELEGRAM_BOT_TOKEN у налаштуваннях проєкту на Vercel і задеплойте ще раз.`));
      } else if (s.connected) {
        parts.push(h('p', { class: 'imp-line ok' }, `✓ Бот @${s.bot} підключений до цього сайту. Повідомлення надходять на ${s.expected_url}.`));
        if (s.last_error) parts.push(h('p', { class: 'imp-line warn' }, `Остання помилка Telegram: ${s.last_error}`));
      } else {
        parts.push(h('p', { class: 'imp-line warn' }, `! Бот @${s.bot} ще не підключений до цього сайту. Зараз вебхук: ${s.webhook_url || 'не заданий'}.`));
        parts.push(h('p', { class: 'hint' }, 'Натисніть кнопку, і бот почне відповідати з цього сайту: з\u02bcявляться команди /start, /admin та кнопка «Магазин» у боті.'));
      }
      if (s.configured) {
        parts.push(h('button', { class: 'btn small', style: 'margin-top:6px', onclick: async e => {
          e.target.disabled = true;
          try { const r = await api('/api/admin/telegram-setup', { method: 'POST' }); toast(`Бот @${r.bot} підключено`); }
          catch (ex) { toast(ex.message); }
          draw();
        } }, s.connected ? 'Підключити ще раз' : 'Підключити бота до цього сайту'));
      }
      parts.push(h('p', { class: 'hint', style: 'margin:10px 0 0' }, h('a', { href: '/api/health', target: '_blank', rel: 'noopener' }, 'Перевірити стан сервера та бази даних')));
      box.replaceChildren(...parts);
    } catch (e) { box.replaceChildren(h('b', { style: 'font-size:16px' }, 'Підключення Telegram'), h('p', { class: 'err' }, e.message)); }
  };
  draw();
  return box;
}

// ---------- магазини (лише адміністратор) ----------
async function viewShops() {
  const list = await api('/api/admin/shops');
  const f = { name: '', slug: '', kind: 'clothing' };
  const err = h('div', { class: 'err', role: 'alert' });

  const createForm = h('form', { style: 'max-width:520px', onsubmit: async e => {
    e.preventDefault();
    err.textContent = '';
    try {
      await api('/api/admin/shops', { method: 'POST', body: f });
      slug = f.slug.toLowerCase();
      sessionStorage.setItem('admin-shop', slug);
      toast('Магазин створено');
      await window.__adminRefresh();
    } catch (ex) { err.textContent = ex.message; }
  } },
    h('h2', null, 'Новий магазин'),
    h('label', { class: 'field' }, h('span', null, 'Назва'), h('input', { class: 'input', oninput: e => (f.name = e.target.value) })),
    h('label', { class: 'field' }, h('span', null, 'Адреса (латиницею, наприклад: my-shop)'), h('input', { class: 'input mono', oninput: e => (f.slug = e.target.value) })),
    h('label', { class: 'field' }, h('span', null, 'Тип товарів'),
      h('select', { class: 'input', onchange: e => (f.kind = e.target.value) },
        h('option', { value: 'clothing' }, 'Одяг і взуття (розміри, кольори)'), h('option', { value: 'tech' }, 'Техніка (памʼять, стан, гарантія)'))),
    err,
    h('button', { class: 'btn', type: 'submit', style: 'max-width:240px' }, 'Створити магазин'));

  return h('div', null,
    telegramBox(),
    h('div', { class: 'scroll' }, h('table', null,
      h('thead', null, h('tr', null, ['Магазин', 'Адреса', 'Тип', 'Власники', 'Замовлення в Telegram', ''].map(t => h('th', null, t)))),
      h('tbody', null, list.map(s => h('tr', null,
        h('td', null, s.name),
        h('td', { class: 'mono' }, s.slug),
        h('td', null, s.kind === 'tech' ? 'Техніка' : 'Одяг'),
        h('td', null, s.owners || h('span', { class: 'hint' }, 'немає')),
        h('td', null, s.manager_connected ? 'підключено' : h('span', { class: 'hint' }, 'ні')),
        h('td', { class: 'num' },
          h('button', { class: 'btn ghost small', onclick: () => { slug = s.slug; sessionStorage.setItem('admin-shop', slug); tab = 'settings'; window.__adminRefresh(); } }, 'Відкрити'),
          ' ',
          h('button', { class: 'btn small', onclick: () => showInvite(s.slug).catch(ex => toast(ex.message)) }, 'Запросити власника')))))),
    ),
    h('div', { style: 'margin-top:24px' }, createForm));
}

start();
