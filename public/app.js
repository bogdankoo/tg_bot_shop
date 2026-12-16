import { h, fmt, api, toast } from '/common.js';
import { t, getLang, setLang, hasLang } from '/i18n.js';
import { SCENARIOS, applyFilter } from '/scenarios.js';

const view = document.getElementById('view');
const top = document.querySelector('.top');

// ---------- рух: усе вимикається, якщо в системі стоїть «зменшити рух» ----------
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const motionOk = () => !reduceMotion.matches;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const replay = (el, cls) => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };

// Плавне змінення числа (сума в кошику)
function tweenMoney(el, from, to, fmtFn) {
  if (!motionOk() || from === to) { el.textContent = fmtFn(to); return; }
  const start = performance.now(), dur = 320;
  const step = now => {
    const k = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - k, 3);
    el.textContent = fmtFn(Math.round(from + (to - from) * eased));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function checkmark() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 52 52');
  svg.setAttribute('class', 'check');
  svg.setAttribute('aria-hidden', 'true');
  const c = document.createElementNS(ns, 'circle');
  c.setAttribute('cx', '26'); c.setAttribute('cy', '26'); c.setAttribute('r', '24');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M15 27l8 8 15-17');
  svg.append(c, p);
  return svg;
}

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

// ---------- який магазин відкрити: ?shop=slug або start_param із Telegram ----------
const slug = new URLSearchParams(location.search).get('shop') || tg?.initDataUnsafe?.start_param || 'street';

// Дані магазину запитуємо одразу, паралельно з вибором мови: так каталог зʼявляється миттєво після вибору
const dataPromise = Promise.all([
  api(`/api/shop?shop=${encodeURIComponent(slug)}`),
  api(`/api/products?shop=${encodeURIComponent(slug)}`),
]);
dataPromise.catch(() => {}); // помилку покажемо нижче, коли мова вже відома

// ---------- вибір мови при першому вході ----------
function pickLanguage() {
  return new Promise(resolve => {
    document.body.classList.add('picking');
    top.replaceChildren();
    const choose = l => { setLang(l); document.body.classList.remove('picking'); resolve(); };
    view.replaceChildren(h('div', { class: 'lang-pick' },
      h('span', { class: 'globe-lg', 'aria-hidden': 'true' }),
      h('h1', null, 'Оберіть мову'),
      h('p', { class: 'hint' }, 'Choose your language'),
      h('button', { class: 'btn', onclick: () => choose('uk') }, 'Українська'),
      h('button', { class: 'btn ghost', onclick: () => choose('en') }, 'English')));
  });
}
if (!hasLang()) await pickLanguage(); else setLang(getLang());

// Скелетон на час завантаження каталогу
function skeleton() {
  return h('div', { class: 'skeleton', 'aria-hidden': 'true' },
    h('div', { class: 'sk-bar' }),
    h('div', { class: 'grid' }, Array.from({ length: 6 }, () => h('div', null, h('div', { class: 'sk sk-img' }), h('div', { class: 'sk sk-line' }), h('div', { class: 'sk sk-line short' })))));
}
view.replaceChildren(skeleton());

let shop, products;
try {
  [shop, products] = await dataPromise;
} catch (e) {
  view.replaceChildren(h('div', { class: 'empty' }, t('load.fail', { err: e.message })));
  throw e;
}

document.documentElement.style.setProperty('--accent', shop.accent);
const byId = id => products.find(p => p.id === id);
const money = n => `${fmt(n)} ${shop.currency}`;

// ---------- локалізація даних: основний текст українською, англійський у tr.en ----------
const L = (obj, field) => (getLang() === 'en' && obj.tr?.en?.[field]) || obj[field];
const shopName = () => L(shop, 'name');
const pTitle = p => L(p, 'title');

// Групи й значення варіантів перекладаємо за позицією: в англійському варіанті порядок той самий.
function enOptions(p) {
  const en = p.tr?.en?.options;
  if (getLang() !== 'en' || !en) return null;
  const groups = Object.keys(p.options), egroups = Object.keys(en);
  if (groups.length !== egroups.length) return null;
  for (let i = 0; i < groups.length; i++) if (p.options[groups[i]].length !== en[egroups[i]].length) return null;
  return { groups, egroups, en };
}
function optGroup(p, g) {
  const o = enOptions(p);
  return o ? o.egroups[o.groups.indexOf(g)] ?? g : g;
}
function optValue(p, g, v) {
  const o = enOptions(p);
  if (!o) return v;
  const i = o.groups.indexOf(g);
  return o.en[o.egroups[i]]?.[p.options[g].indexOf(v)] ?? v;
}
function specEntries(p) {
  const own = Object.entries(p.specs);
  const en = p.tr?.en?.specs;
  if (getLang() === 'en' && en && Object.keys(en).length === own.length) return Object.entries(en);
  return own;
}
const catLabel = c => (getLang() === 'en' ? products.find(p => p.category === c)?.tr?.en?.category || c : c);
const groupLabel = g => { const p = products.find(x => x.options[g]); return p ? optGroup(p, g) : g; };
const valueLabel = (g, v) => { const p = products.find(x => x.options[g]?.includes(v)); return p ? optValue(p, g, v) : v; };
const imgSrc = (p, i = 0) => {
  const src = p.images[i] || p.images[0];
  return src.includes('/img/') ? `${src}&l=${getLang()}` : src;
};
const errText = e => {
  if (!e.key) return e.message;
  const params = { ...(e.params || {}) };
  const prod = params.id && byId(params.id);
  if (prod) params.title = pTitle(prod);
  return t(`err.${e.key}`, params);
};

// ---------- кошик ----------
const CART_KEY = `cart:${slug}`;
let cart = JSON.parse(localStorage.getItem(CART_KEY) || '[]').filter(l => byId(l.id));
const saveCart = () => { localStorage.setItem(CART_KEY, JSON.stringify(cart)); renderTabs(); };
const sameLine = (a, b) => a.id === b.id && JSON.stringify(a.options) === JSON.stringify(b.options);
const cartCount = () => cart.reduce((s, l) => s + l.qty, 0);
const cartTotal = () => cart.reduce((s, l) => s + (byId(l.id)?.price || 0) * l.qty, 0);

// Значок кошика «підстрибує», коли товар долітає
function bumpCart() {
  if (!motionOk()) return;
  const link = document.querySelector('.tabbar a[data-tab="cart"]');
  link?.classList.remove('bump'); void link?.offsetWidth; link?.classList.add('bump');
  const badge = link?.querySelector('.badge');
  if (badge) replay(badge, 'pop');
}

// Фото товару летить у вкладку «Кошик»
function flyToCart(imgEl, originEl) {
  const target = document.querySelector('.tabbar a[data-tab="cart"]');
  if (!imgEl || !target || !motionOk()) return false;
  let a = imgEl.getBoundingClientRect();
  const visible = a.width > 0 && a.bottom > 0 && a.top < innerHeight;
  if (!visible && originEl) {
    const o = originEl.getBoundingClientRect();
    a = { left: o.left + o.width / 2 - 40, top: o.top - 50, width: 80, height: 100 };
  } else if (!visible) return false;
  const b = target.getBoundingClientRect();
  const ghost = imgEl.cloneNode(false);
  ghost.removeAttribute('loading');
  ghost.className = 'fly';
  ghost.style.cssText = `left:${a.left}px;top:${a.top}px;width:${a.width}px;height:${a.height}px`;
  document.body.append(ghost);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + 14 - (a.top + a.height / 2);
  const end = Math.max(0.12, 26 / a.width);
  const anim = ghost.animate([
    { transform: 'translate(0, 0) scale(1)', opacity: 1 },
    { transform: `translate(${dx * 0.55}px, ${dy * 0.2 - 48}px) scale(${Math.max(0.35, end * 3)})`, opacity: 1, offset: 0.5 },
    { transform: `translate(${dx}px, ${dy}px) scale(${end})`, opacity: 0.35 },
  ], { duration: 680, easing: 'cubic-bezier(.45,.05,.35,1)', fill: 'forwards' });
  anim.finished.catch(() => {}).then(() => { ghost.remove(); bumpCart(); });
  return true;
}

function addToCart(id, options, qty = 1, fly) {
  const line = { id, options, qty };
  const ex = cart.find(l => sameLine(l, line));
  if (ex) ex.qty = Math.min(10, ex.qty + qty); else cart.push(line);
  saveCart();
  toast(t('added'));
  if (!fly || !flyToCart(fly.img, fly.origin)) bumpCart();
}

// ---------- каркас ----------
function currentRoute() {
  const hash = location.hash.startsWith('#/') ? location.hash.slice(2) : '';
  const [name, arg] = hash.split('/');
  return { name: name || '', arg };
}

const TAB_ORDER = ['catalog', 'chat', 'cart'];
let lastActiveTab = null;

function renderTabs() {
  const name = currentRoute().name;
  const active = { '': 'catalog', p: 'catalog', cart: 'cart', checkout: 'cart', done: 'cart', chat: 'chat' }[name];
  const nav = document.querySelector('.tabbar nav');
  let ind = nav.querySelector('.tab-ind');
  if (!ind) { ind = h('span', { class: 'tab-ind', 'aria-hidden': 'true' }); nav.append(ind); }
  ind.style.transform = `translateX(${Math.max(0, TAB_ORDER.indexOf(active)) * 100}%)`;
  document.querySelectorAll('.tabbar a').forEach(a => {
    const key = a.dataset.tab;
    a.replaceChildren(...[t(`tab.${key}`), key === 'cart' && cartCount() ? h('span', { class: 'badge' }, cartCount()) : null].filter(Boolean));
    if (key === active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    if (key === active && lastActiveTab && lastActiveTab !== key && motionOk()) replay(a, 'pulse');
  });
  lastActiveTab = active;
}

function setTop(title, back) {
  top.replaceChildren(...[
    back ? h('button', { class: 'back', onclick: () => (history.length > 1 ? history.back() : (location.hash = '#/')), 'aria-label': t('back') }, t('back')) : null,
    h('h1', null, title),
    h('button', { class: 'lang', onclick: switchLang, 'aria-label': t('lang.switch') }, getLang() === 'uk' ? 'UA' : 'EN'),
  ].filter(Boolean));
  if (tg) { if (back) tg.BackButton.show(); else tg.BackButton.hide(); }
}
tg?.BackButton.onClick(() => history.back());

function switchLang() {
  setLang(getLang() === 'uk' ? 'en' : 'uk');
  chatState.length = 0;
  sessionStorage.removeItem(`chat:${slug}`);
  route();
}

// ---------- переходи між екранами ----------
// Де є View Transitions, екрани плавно змінюють один одного, а фото товару «перелітає» з картки в галерею.
// Де немає, працює проста поява екрана.
let sharedId = null; // id товару, фото якого перелітає між каталогом і карткою
let firstRoute = true;
let prevRouteName = null; // який екран був до цього
let arrivedFrom = null;   // з якого екрана прийшли в поточний

function render() {
  const { name, arg } = currentRoute();
  arrivedFrom = prevRouteName;
  prevRouteName = name;
  window.scrollTo(0, 0);
  document.title = shopName();
  view.replaceChildren();
  if (name === 'p') viewProduct(Number(arg));
  else if (name === 'cart') viewCart();
  else if (name === 'checkout') viewCheckout();
  else if (name === 'done') viewDone(arg);
  else if (name === 'chat') viewChat();
  else viewCatalog();
  renderTabs();
}

function clearSharedNames() {
  document.querySelectorAll('[style*="view-transition-name"]').forEach(el => { el.style.viewTransitionName = ''; });
  sharedId = null;
}

function route() {
  if (!firstRoute && motionOk() && document.startViewTransition) {
    const vt = document.startViewTransition(render);
    vt.finished.catch(() => {}).finally(clearSharedNames);
  } else {
    // карточки каталога сами влетают с боков (кроме возврата из карточки товара), общий fade экрана им только мешал бы
    const cardsFlyIn = currentRoute().name === '' && prevRouteName !== 'p';
    render();
    if (motionOk() && !cardsFlyIn) replay(view, 'enter');
    sharedId = null;
  }
  firstRoute = false;
}
window.addEventListener('hashchange', route);

// ---------- каталог ----------
const filters = { q: '', cat: '', sort: '', max: '', opts: {}, flag: '' };

function productCard(p, i) {
  return h('a', {
    class: 'card', href: `#/p/${p.id}`, style: `--i:${i};--r:${Math.floor(i / 2)}`,
    onclick: e => { sharedId = p.id; const im = e.currentTarget.querySelector('img'); if (im) im.style.viewTransitionName = 'product-img'; },
  },
    h('img', { src: imgSrc(p), alt: pTitle(p), loading: 'lazy', style: sharedId === p.id ? 'view-transition-name: product-img' : null }),
    h('div', { class: 't' }, pTitle(p)),
    h('div', { class: 'price' }, money(p.price), p.old_price ? h('s', null, money(p.old_price)) : null),
    p.stock === 0 ? h('div', { class: 'tag' }, t('tag.out')) : p.is_new ? h('div', { class: 'tag' }, t('tag.new')) : null,
  );
}

function viewCatalog() {
  setTop(shopName(), false);
  const cats = [...new Set(products.map(p => p.category).filter(Boolean))];
  const groups = {};
  for (const p of products) for (const [g, vals] of Object.entries(p.options)) (groups[g] ||= new Set()), vals.forEach(v => groups[g].add(v));

  // Картки влітають з боків при кожному заході на вкладку «Каталог», крім повернення з картки товару
  // (там фото й так «перелітає»). Той самий рух грає при зміні категорії, чипів і сортування.
  const grid = h('div', { class: `grid${arrivedFrom !== 'p' ? ' stagger' : ''}` });
  const chipsBox = h('div', { class: 'chips' });

  // mode: 'initial' (перший показ), 'fly' (картки влітають: категорії, чипи, сортування), 'fade' (набір тексту: просто проявляється)
  const apply = (mode = 'fade') => {
    let list = products.filter(p => {
      if (filters.cat && p.category !== filters.cat) return false;
      if (filters.max && p.price > Number(filters.max)) return false;
      if (filters.flag === 'sale' && !p.old_price) return false;
      if (filters.flag === 'new' && !p.is_new) return false;
      const q = filters.q.trim().toLowerCase();
      if (q && !`${p.title} ${p.brand} ${p.category} ${p.tr?.en?.title || ''} ${p.tr?.en?.category || ''}`.toLowerCase().includes(q)) return false;
      for (const [g, v] of Object.entries(filters.opts)) if (!(p.options[g] || []).includes(v)) return false;
      return true;
    });
    if (filters.sort === 'asc') list = list.sort((a, b) => a.price - b.price);
    if (filters.sort === 'desc') list = list.sort((a, b) => b.price - a.price);
    if (mode === 'fly') { grid.classList.remove('fade'); grid.classList.add('stagger'); }
    else if (mode === 'fade') { grid.classList.remove('stagger'); if (motionOk()) replay(grid, 'fade'); }
    grid.replaceChildren(...(list.length ? list.map(productCard) : [h('div', { class: 'empty', style: 'grid-column:1/-1' }, t('none.found'))]));
  };

  // Чипи будуємо один раз і лише перемикаємо aria-pressed: так кольори змінюються плавно, а не перемальовуються
  const catBtns = ['', ...cats].map(c => h('button', { class: 'chip', 'data-cat': c, onclick: () => { filters.cat = c; sync(); apply('fly'); } }, c ? catLabel(c) : t('all')));
  chipsBox.replaceChildren(...catBtns);

  const sel = h('select', { class: 'input', 'aria-label': t('sort'), onchange: e => { filters.sort = e.target.value; apply('fly'); } },
    h('option', { value: '' }, t('sort.def')), h('option', { value: 'asc' }, t('sort.asc')), h('option', { value: 'desc' }, t('sort.desc')));
  const maxInput = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: '0', placeholder: t('price.any'), oninput: e => { filters.max = e.target.value; apply(); } });
  const search = h('input', { class: 'input', type: 'search', placeholder: t('search.ph'), value: filters.q, 'aria-label': t('search.aria'), oninput: e => { filters.q = e.target.value; apply(); } });

  const filterBox = h('div', { class: 'filters' },
    h('h3', null, t('sort')), sel,
    h('h3', null, t('price.upto', { cur: shop.currency })), maxInput,
    h('h3', null, t('filters.show')),
    h('div', { class: 'chips wrap' }, [['sale', 'flag.sale'], ['new', 'flag.new']].map(([k, key]) => h('button', {
      class: 'chip', 'data-flag': k,
      onclick: () => { filters.flag = filters.flag === k ? '' : k; sync(); apply('fly'); },
    }, t(key)))),
    ...Object.entries(groups).filter(([, s]) => s.size <= 14).flatMap(([g, set]) => [
      h('h3', null, groupLabel(g)),
      h('div', { class: 'chips wrap' }, [...set].map(v => h('button', {
        class: 'chip', 'data-g': g, 'data-v': v,
        onclick: () => { if (filters.opts[g] === v) delete filters.opts[g]; else filters.opts[g] = v; sync(); apply('fly'); },
      }, valueLabel(g, v)))),
    ]),
    h('button', { class: 'btn ghost small', style: 'margin-top:12px', onclick: () => {
      Object.assign(filters, { q: '', cat: '', sort: '', max: '', opts: {}, flag: '' });
      search.value = ''; sync(); apply('fly');
    } }, t('reset')),
  );

  const sync = () => {
    catBtns.forEach(b => b.setAttribute('aria-pressed', String(filters.cat === b.dataset.cat)));
    filterBox.querySelectorAll('.chip[data-flag]').forEach(b => b.setAttribute('aria-pressed', String(filters.flag === b.dataset.flag)));
    filterBox.querySelectorAll('.chip[data-g]').forEach(b => b.setAttribute('aria-pressed', String(filters.opts[b.dataset.g] === b.dataset.v)));
    sel.value = filters.sort;
    maxInput.value = filters.max;
  };

  // Панель фільтрів плавно розкривається; якщо прийшли зі сценарію чату з активним фільтром, одразу відкрита
  const open = !!(filters.max || filters.flag || Object.keys(filters.opts).length);
  const panel = h('div', { class: `collapse${open ? ' open' : ''}` }, h('div', { class: 'collapse-in' }, filterBox));
  const toggle = h('button', { class: 'btn ghost small', 'aria-expanded': String(open), onclick: () => {
    const now = panel.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(now));
    toggle.textContent = now ? t('hide') : t('filters');
  } }, open ? t('hide') : t('filters'));

  view.append(h('div', { class: 'toolbar' }, search, toggle), panel, chipsBox, grid);
  sync(); apply('initial');
}

// ---------- картка товару ----------
function viewProduct(id) {
  const p = byId(id);
  setTop(p ? pTitle(p) : t('product'), true);
  if (!p) return view.append(h('div', { class: 'empty' }, t('product.notfound'), h('a', { class: 'btn', href: '#/' }, t('to.catalog'))));

  const chosen = {};
  const groups = Object.entries(p.options);
  const btn = h('button', { class: 'btn' });
  let flashing = false;
  const refresh = () => {
    if (flashing) return;
    const missing = groups.find(([g]) => !chosen[g]);
    btn.disabled = p.stock === 0 || !!missing;
    btn.textContent = p.stock === 0 ? t('out') : missing ? t('choose', { name: optGroup(p, missing[0]).toLowerCase() }) : t('add');
  };
  btn.addEventListener('click', () => {
    addToCart(p.id, { ...chosen }, 1, { img: document.querySelector('.gallery img'), origin: btn });
    flashing = true;
    btn.textContent = `✓ ${t('added')}`;
    replay(btn, 'added');
    setTimeout(() => { flashing = false; btn.classList.remove('added'); refresh(); }, 1100);
  });

  const groupEls = groups.map(([g, vals]) => {
    const btns = vals.map(v => h('button', {
      class: 'chip', 'aria-pressed': 'false', 'data-v': v,
      onclick: () => { chosen[g] = v; btns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v))); refresh(); },
    }, optValue(p, g, v)));
    return h('div', { class: 'group' }, h('b', null, optGroup(p, g)), h('div', { class: 'chips wrap' }, btns));
  });

  const specs = specEntries(p);
  view.append(h('div', { class: 'pdp' },
    h('div', { class: 'gallery' }, p.images.map((_, i) => h('img', {
      src: imgSrc(p, i), alt: pTitle(p),
      style: i === 0 && sharedId === p.id ? 'view-transition-name: product-img' : null,
    }))),
    h('h2', null, pTitle(p)),
    L(p, 'brand') ? h('div', { class: 'hint' }, L(p, 'brand')) : null,
    h('div', { class: 'price' }, money(p.price), p.old_price ? h('s', null, money(p.old_price)) : null),
    ...groupEls,
    L(p, 'description') ? h('p', null, L(p, 'description')) : null,
    specs.length ? h('dl', { class: 'specs' }, specs.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v)))) : null,
    h('div', { class: 'sticky' }, btn),
  ));
  refresh();
}

// ---------- кошик ----------
let shownTotal = null; // сума, яка зараз показана: нова сума «докручується» до неї

function viewCart() {
  setTop(t('cart.title'), false);
  if (!cart.length) {
    shownTotal = null;
    return view.append(h('div', { class: 'empty' }, t('cart.empty'), h('div', null, h('a', { class: 'btn', href: '#/' }, t('go.catalog')))));
  }

  const removeLine = async (l, row) => {
    if (motionOk()) {
      row.style.height = `${row.offsetHeight}px`;
      void row.offsetWidth;
      row.classList.add('leaving');
      await sleep(260);
    }
    cart = cart.filter(x => x !== l);
    saveCart();
    cart.length ? draw() : route();
  };

  const draw = (bumpLine) => {
    const total = cartTotal();
    const totalEl = h('span', null, money(shownTotal ?? total));
    view.replaceChildren(
      ...cart.map(l => {
        const p = byId(l.id);
        const opts = Object.entries(l.options).map(([g, v]) => optValue(p, g, v)).join(', ');
        const bump = l === bumpLine ? 'bump' : null;
        const row = h('div', { class: 'line' },
          h('img', { src: imgSrc(p), alt: '' }),
          h('div', null,
            h('div', { class: 't' }, pTitle(p)),
            opts ? h('div', { class: 'hint' }, opts) : null,
            h('div', { class: 'qty' },
              h('button', { 'aria-label': t('less'), onclick: () => { l.qty = Math.max(1, l.qty - 1); saveCart(); draw(l); } }, '−'),
              h('span', { class: bump }, l.qty),
              h('button', { 'aria-label': t('more'), onclick: () => { l.qty = Math.min(10, l.qty + 1); saveCart(); draw(l); } }, '+'),
            ),
          ),
          h('div', { style: 'text-align:right' },
            h('div', { class: `price ${bump || ''}` }, money(p.price * l.qty)),
            h('button', { class: 'rm', onclick: () => removeLine(l, row) }, t('remove')),
          ),
        );
        return row;
      }),
      h('div', { class: 'total' }, h('span', null, t('total')), totalEl),
      h('a', { class: 'btn', href: '#/checkout' }, t('checkout')),
    );
    tweenMoney(totalEl, shownTotal ?? total, total, money);
    shownTotal = total;
  };
  draw();
}

// ---------- оформлення ----------
function viewCheckout() {
  setTop(t('checkout.title'), true);
  if (!cart.length) { location.hash = '#/cart'; return; }
  const saved = JSON.parse(localStorage.getItem('customer') || '{}');
  const f = { name: saved.name || tg?.initDataUnsafe?.user?.first_name || '', phone: saved.phone || '', delivery: 'nova', address: saved.address || '', comment: '' };
  const err = h('div', { class: 'err', role: 'alert' });
  const submit = h('button', { class: 'btn', type: 'submit' }, t('confirm', { sum: money(cartTotal()) }));
  const addr = h('label', { class: 'field' }, h('span', null, t('addr')),
    h('input', { class: 'input', value: f.address, placeholder: t('addr.ph'), autocomplete: 'street-address', oninput: e => (f.address = e.target.value) }));
  const addrWrap = h('div', { class: 'collapse open' }, h('div', { class: 'collapse-in' }, addr));

  const radio = (value, label, sub) => {
    const input = h('input', { type: 'radio', name: 'delivery', value, checked: f.delivery === value, onchange: () => { f.delivery = value; addrWrap.classList.toggle('open', value === 'nova'); } });
    return h('label', { class: 'radio' }, input, h('div', null, h('div', null, label), h('div', { class: 'hint' }, sub)));
  };

  const form = h('form', { novalidate: true, onsubmit: async e => {
    e.preventDefault();
    err.textContent = '';
    submit.disabled = true;
    try {
      const r = await api('/api/order', { method: 'POST', body: {
        shop: slug, lang: getLang(), name: f.name, phone: f.phone, delivery: f.delivery, address: f.address, comment: f.comment,
        items: cart, init_data: tg?.initData || '',
      } });
      localStorage.setItem('customer', JSON.stringify({ name: f.name, phone: f.phone, address: f.address }));
      cart = []; shownTotal = null; saveCart();
      location.hash = `#/done/${r.id}`;
    } catch (ex) {
      err.textContent = errText(ex);
      if (motionOk()) replay(submit, 'shake');
      submit.disabled = false;
    }
  } },
    h('label', { class: 'field' }, h('span', null, t('name')), h('input', { class: 'input', value: f.name, autocomplete: 'name', oninput: e => (f.name = e.target.value) })),
    h('label', { class: 'field' }, h('span', null, t('phone')), h('input', { class: 'input', type: 'tel', value: f.phone, placeholder: '+380', autocomplete: 'tel', oninput: e => (f.phone = e.target.value) })),
    h('div', { class: 'field' }, h('span', null, t('receive')),
      radio('nova', t('nova'), L(shop, 'delivery_text').split('.')[0] + '.'),
      radio('pickup', t('pickup'), L(shop, 'pickup_address'))),
    addrWrap,
    h('label', { class: 'field' }, h('span', null, t('comment')), h('textarea', { class: 'input', oninput: e => (f.comment = e.target.value) })),
    h('p', { class: 'hint' }, t('pay.note')),
    err, submit);
  view.append(form);
}

function viewDone(id) {
  setTop(shopName(), false);
  view.append(h('div', { class: 'done' },
    checkmark(),
    h('h2', null, t('done.title', { id })),
    h('p', { class: 'hint' }, t('done.text')),
    h('a', { class: 'btn', href: '#/' }, t('back.catalog'))));
}

// ---------- консультант ----------
const chatState = JSON.parse(sessionStorage.getItem(`chat:${slug}`) || '[]');

function viewChat() {
  setTop(t('chat.title'), false);
  const list = h('div', { class: 'chat', 'aria-live': 'polite' });
  const input = h('input', { class: 'input', placeholder: t('chat.ph'), 'aria-label': t('chat.aria'), autocomplete: 'off' });
  const sendBtn = h('button', { class: 'btn', type: 'submit' }, t('chat.send'));
  const save = () => sessionStorage.setItem(`chat:${slug}`, JSON.stringify(chatState.map(m => ({ role: m.role, text: m.text, products: (m.products || []).map(p => (typeof p === 'object' ? p.id : p)), link: m.link }))));

  // Анімуємо лише нові повідомлення: те, що вже було на екрані, не зʼявляється вдруге
  let shown = chatState.length;

  // ---- готові сценарії: фільтр зашитий у scenarios.js, видача рахується тут, без сервера та ШІ ----
  const scenarios = SCENARIOS[shop.kind] || SCENARIOS.clothing;
  const fill = s => s.split('{cur}').join(shop.currency);
  const scenarioLabel = sc => fill((sc[getLang()] || sc.uk).label);

  // Посилання на каталог з тим самим фільтром (лише для фільтрів, які каталог уміє)
  const linkFor = (f, n) => (f.spec || f.minPrice != null ? null
    : { cat: f.category || '', max: f.maxPrice || '', opts: f.option || {}, flag: f.onSale ? 'sale' : f.isNew ? 'new' : '', n });

  function runScenario(sc) {
    const tx = sc[getLang()] || sc.uk;
    chatState.push({ role: 'me', text: fill(tx.label) });
    if (sc.faq) {
      chatState.push({ role: 'bot', text: L(shop, sc.faq) });
    } else {
      const found = products.filter(p => applyFilter(p, sc.filter));
      if (!found.length) chatState.push({ role: 'bot', text: t('scn.none') });
      else chatState.push({ role: 'bot', text: fill(tx.reply).split('{n}').join(found.length), products: found.slice(0, 4).map(p => p.id), link: linkFor(sc.filter, found.length) });
    }
    save(); draw();
  }

  const scenarioChips = isNew => h('div', { class: `chips wrap${isNew ? ' in' : ''}` }, scenarios.map((sc, i) => h('button', { class: 'chip', style: `--d:${i}`, onclick: () => runScenario(sc) }, scenarioLabel(sc))));

  const catalogLink = (link, isNew) => h('button', { class: `btn ghost small${isNew ? ' in' : ''}`, onclick: () => {
    Object.assign(filters, { q: '', sort: '', cat: link.cat, max: link.max ? String(link.max) : '', opts: { ...link.opts }, flag: link.flag });
    location.hash = '#/';
  } }, t('scn.all', { n: link.n }));

  const miniCard = (p, k, isNew) => {
    const needsOptions = Object.keys(p.options).length > 0;
    const img = h('img', { src: imgSrc(p), alt: '' });
    return h('div', { class: `mini${isNew ? ' in' : ''}`, style: `--d:${k}` },
      img,
      h('a', { href: `#/p/${p.id}`, style: 'text-decoration:none;color:inherit' }, h('div', { class: 't' }, pTitle(p)), h('div', { class: 'price' }, money(p.price))),
      needsOptions
        ? h('a', { class: 'btn small', href: `#/p/${p.id}` }, t('mini.choose'))
        : h('button', { class: 'btn small', disabled: p.stock === 0, onclick: e => addToCart(p.id, {}, 1, { img, origin: e.currentTarget }) }, t('mini.add')));
  };

  const draw = () => {
    list.replaceChildren(...chatState.flatMap((m, i) => {
      const isNew = i >= shown;
      return [
        h('div', { class: `msg ${m.role === 'bot' ? 'bot' : 'me'}${isNew ? ' in' : ''}` }, m.text),
        ...(m.products || []).map(x => (typeof x === 'object' ? byId(x.id) : byId(x))).filter(Boolean).map((p, k) => miniCard(p, k, isNew)),
        m.link ? catalogLink(m.link, isNew) : null,
        i === 0 && chatState.length === 1 ? h('p', { class: 'hint' }, t('chat.hint')) : null,
        i === chatState.length - 1 ? scenarioChips(isNew) : null,
      ];
    }).filter(Boolean));
    shown = chatState.length;
    window.scrollTo({ top: document.body.scrollHeight, behavior: motionOk() ? 'smooth' : 'auto' });
  };

  async function ask(text) {
    text = text.trim();
    if (!text) return;
    const history = chatState.map(m => ({ role: m.role, text: m.text }));
    chatState.push({ role: 'me', text });
    input.value = '';
    draw();
    list.append(h('div', { class: 'typing', role: 'status', 'aria-label': t('chat.typing') }, h('span'), h('span'), h('span')));
    window.scrollTo({ top: document.body.scrollHeight, behavior: motionOk() ? 'smooth' : 'auto' });
    sendBtn.disabled = true;
    try {
      // мінімальна пауза, щоб «друкує…» встигало зʼявитися, коли відповідь приходить миттєво
      const [r] = await Promise.all([
        api('/api/chat', { method: 'POST', body: { shop: slug, lang: getLang(), message: text, history } }),
        motionOk() ? sleep(550) : null,
      ]);
      chatState.push({ role: 'bot', text: r.text, products: r.products, quick: r.quick });
    } catch (e) {
      chatState.push({ role: 'bot', text: t('chat.fail', { err: errText(e) }) });
    }
    sendBtn.disabled = false;
    save(); draw();
  }

  if (!chatState.length) {
    const tech = shop.kind === 'tech';
    chatState.push({ role: 'bot', text: t(tech ? 'chat.hello.tech' : 'chat.hello.clothing', { shop: shopName() }) });
  }

  view.append(list, h('form', { class: 'composer', onsubmit: e => { e.preventDefault(); ask(input.value); } }, input, sendBtn));
  draw();
}

// ---------- старт ----------
route();
