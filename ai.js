// ШІ-консультант, українською та англійською.
// MOCK_AI=true (за замовчуванням): правила та пошук по каталогу, ключ не потрібен.
// MOCK_AI=false + ANTHROPIC_API_KEY: запит до Claude API (на живому ключі не перевірялося, при помилці відкочується на заглушку).

const STOP = new Set([
  // укр / рос
  'підбери', 'підберіть', 'покажи', 'покажіть', 'хочу', 'потрібен', 'потрібна', 'потрібно', 'потрібні', 'для', 'мені',
  'під', 'гривень', 'дешевше', 'дорожче', 'будь', 'ласка', 'привіт', 'вітаю', 'добрий', 'день', 'вас', 'вам', 'або',
  'при', 'де', 'коли', 'скільки', 'коштує', 'ціна', 'розмір', 'зріст', 'вага', 'бюджет', 'є', 'що', 'який', 'яка', 'які',
  'подбери', 'покажите', 'нужен', 'нужна', 'нужно', 'есть', 'какой', 'какая', 'какие', 'дешевле', 'дороже', 'привет',
  'здравствуйте', 'сколько', 'стоит', 'цена', 'размер', 'рост', 'вес',
  // англ
  'show', 'want', 'need', 'have', 'what', 'which', 'for', 'the', 'under', 'below', 'with', 'and', 'price', 'cost', 'how',
  'much', 'size', 'height', 'weight', 'hello', 'please', 'find', 'looking', 'any', 'you', 'your', 'are', 'can', 'budget',
]);

const norm = s => String(s ?? '').toLowerCase().replace(/ё/g, 'е').replace(/[ʼ’']/g, '');
const stemOf = w => (w.length > 5 ? w.slice(0, w.length - 2) : w.slice(0, Math.max(3, w.length - 1)));

// Текст магазину потрібною мовою: основний (укр) або переклад з shop.tr.en
const S = (shop, field, lang) => (lang === 'en' && shop.tr?.en?.[field]) || shop[field];
const P = (p, field, lang) => (lang === 'en' && p.tr?.en?.[field]) || p[field];

function parseBudget(t) {
  let m = t.match(/(?:до|дешевле|дешевше|не дороже|не дорожче|бюджет|максимум|макс|under|up to|below|max|less than)\s*(\d[\d\s]*)\s*(тыс|тис|к|k)?/);
  if (!m) m = t.match(/(\d[\d\s]{2,})\s*()(?:грн|₴|uah)/);
  if (!m) return null;
  let n = parseInt(m[1].replace(/\s/g, ''), 10);
  if (m[2]) n *= 1000;
  return Number.isFinite(n) && n >= 50 ? n : null;
}

const tokensOf = t => t.split(/[^a-zа-яіїєґ0-9]+/).filter(w => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w));

function searchProducts(products, t) {
  const budget = parseBudget(t);
  const stems = tokensOf(t).map(stemOf);
  const scored = products.map(p => {
    const en = p.tr?.en || {};
    const head = norm([p.title, p.category, p.brand, en.title, en.category, en.brand].join(' '));
    const rest = norm([p.description, en.description, ...Object.values(p.options).flat(), ...Object.values(en.options || {}).flat(), ...Object.values(p.specs), ...Object.values(en.specs || {})].join(' '));
    let score = 0;
    for (const s of stems) {
      if (head.includes(s)) score += 2;
      else if (rest.includes(s)) score += 1;
    }
    return { p, score };
  });

  const matched = scored.filter(x => x.score > 0).sort((a, b) => b.score - a.score || a.p.price - b.p.price);
  const pool = stems.length && matched.length ? matched.map(x => x.p) : (budget ? products.slice() : []);
  if (!pool.length) return { found: [], budget };

  const inBudget = budget ? pool.filter(p => p.price <= budget) : pool;
  if (inBudget.length) return { found: inBudget.slice(0, 3), budget, exact: true };
  return { found: pool.sort((a, b) => a.price - b.price).slice(0, 3), budget, exact: false };
}

function sizeAdvice(t, lang) {
  const h = +(t.match(/(?:зріст|рост|height)\D{0,3}(\d{3})/)?.[1] || t.match(/(\d{3})\s*(?:см|cm)/)?.[1] || 0);
  const w = +(t.match(/(?:вага|вес|weight)\D{0,3}(\d{2,3})/)?.[1] || t.match(/(\d{2,3})\s*(?:кг|kg)/)?.[1] || 0);
  if (!h) {
    return lang === 'en'
      ? 'Tell me your height and weight, for example "height 178, weight 70". I’ll suggest an approximate size.'
      : 'Напишіть зріст і вагу, наприклад: «зріст 178, вага 70». Підкажу орієнтовний розмір.';
  }
  const sizes = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
  let i = h < 160 ? 0 : h < 168 ? 1 : h < 176 ? 2 : h < 184 ? 3 : h < 192 ? 4 : 5;
  if (w) {
    const diff = w - (h - 105);
    if (diff > 12) i += 1;
    if (diff > 25) i += 1;
    if (diff < -12) i -= 1;
  }
  i = Math.max(0, Math.min(sizes.length - 1, i));
  return lang === 'en'
    ? `For ${h} cm${w ? ` and ${w} kg` : ''} the approximate size is ${sizes[i]}. For oversized pieces you can go one size down if you don’t want a loose fit.`
    : `За зростом ${h} см${w ? ` і вагою ${w} кг` : ''} орієнтовно підійде ${sizes[i]}. Оверсайз можна взяти на розмір менше, якщо не потрібна вільна посадка.`;
}

const quickFor = (shop, lang) => {
  const tech = shop.kind === 'tech';
  if (lang === 'en') return ['Delivery', 'Returns & exchange', tech ? 'iPhone under 20000' : 'Hoodie under 2000'];
  return ['Доставка', 'Повернення й обмін', tech ? 'iPhone до 20000' : 'Худі до 2000'];
};

function mockReply(shop, products, message, lang) {
  const t = norm(message);
  const name = S(shop, 'name', lang);
  const cur = shop.currency;
  const n = x => x.toLocaleString(lang === 'en' ? 'en-US' : 'uk-UA');

  if (/достав|нова пошта|новой почт|новою пошт|нової пошт|нова почта|відправ|отправк|самовивіз|самовывоз|deliver|shipping|nova poshta|pickup/.test(t))
    return { text: S(shop, 'delivery_text', lang), answered: true };
  if (/поверн|обмін|обмен|вернуть|не підійшов|не подош|return|exchange|refund/.test(t))
    return { text: S(shop, 'returns_text', lang), answered: true };
  if (/оплат|картк|карт[аоуй]\b|накладен|розстрочк|рассрочк|payment|\bpay\b|\bcard\b|\bcash\b|installment/.test(t))
    return { text: S(shop, 'payment_text', lang), answered: true };
  if (/адрес|де знаход|як добрат|графік|працюєте|режим роб|where are|address|opening hours|working hours/.test(t)) {
    const pick = S(shop, 'pickup_address', lang);
    return { text: lang === 'en' ? `Pickup: ${pick}. Please ask the manager about opening hours.` : `Самовивіз: ${pick}. Години роботи уточніть у менеджера.`, answered: true };
  }
  if (/менеджер|людин|оператор|manager|human|operator/.test(t))
    return { text: lang === 'en' ? 'Place an order in the app and a manager will contact you by phone.' : 'Оформіть замовлення в застосунку, і менеджер звʼяжеться з вами за телефоном.', answered: true };

  if (shop.kind === 'clothing' && (/розмір|размер|зріст|рост|\bsize\b|height/.test(t) || /\d{2,3}\s*(кг|kg)/.test(t)))
    return { text: sizeAdvice(t, lang), answered: true };

  const r = searchProducts(products, t);
  if (r.found.length) {
    const ids = r.found.map(p => p.id);
    if (r.exact) {
      const text = r.budget
        ? (lang === 'en' ? `Here are options up to ${n(r.budget)} ${cur}:` : `Знайшов варіанти до ${n(r.budget)} ${cur}:`)
        : (lang === 'en' ? 'Here’s what fits:' : 'Ось що підійде:');
      return { text, productIds: ids, answered: true };
    }
    return {
      text: lang === 'en' ? `Nothing matches up to ${n(r.budget)} ${cur} exactly. Closest by price:` : `До ${n(r.budget)} ${cur} точних збігів немає. Найближчі за ціною:`,
      productIds: ids, answered: true,
    };
  }

  const quick = quickFor(shop, lang);
  if (/^\s*(привіт|вітаю|добр|здравств|привет|хай|hello|hi\b|hey)/.test(t) || t.trim().length < 3) {
    return {
      text: lang === 'en'
        ? `Hello! I’m the assistant of ${name}. I can find something within your budget, suggest a size and answer questions about delivery.`
        : `Вітаю! Я консультант магазину «${name}». Підберу річ під бюджет, підкажу розмір і відповім про доставку.`,
      quick, answered: true,
    };
  }

  const example = shop.kind === 'tech' ? (lang === 'en' ? 'iPhone under 20000' : 'iPhone до 20000') : (lang === 'en' ? 'hoodie under 2000' : 'худі до 2000');
  return {
    text: lang === 'en'
      ? `I couldn’t find a match in the catalog. Name a category, budget or size, for example: "${example}". For anything else, place an order and a manager will call you.`
      : `Не знайшов відповідного в каталозі. Назвіть категорію, бюджет або розмір, наприклад: «${example}». Якщо питання інше, оформіть замовлення, і менеджер відповість за телефоном.`,
    quick, answered: false,
  };
}

async function claudeReply(shop, products, message, history, lang) {
  const catalog = products.map(p => ({
    id: p.id, title: P(p, 'title', lang), category: P(p, 'category', lang), brand: P(p, 'brand', lang), price: p.price,
    old_price: p.old_price, options: lang === 'en' && p.tr?.en?.options ? p.tr.en.options : p.options,
    specs: lang === 'en' && p.tr?.en?.specs ? p.tr.en.specs : p.specs, in_stock: p.stock > 0,
  }));
  const language = lang === 'en' ? 'English' : 'Ukrainian';
  const system = `You are the shop assistant of "${S(shop, 'name', lang)}" (${S(shop, 'about', lang)}). Always answer in ${language}, briefly and politely.
Use only the data below. If something is not covered, say a manager will clarify. Never invent prices or availability.
Delivery: ${S(shop, 'delivery_text', lang)}
Returns: ${S(shop, 'returns_text', lang)}
Payment: ${S(shop, 'payment_text', lang)}
Pickup: ${S(shop, 'pickup_address', lang)}
Reply strictly as JSON with no extra text: {"text":"...","product_ids":[up to 3 ids from the catalog]}
Catalog: ${JSON.stringify(catalog)}`;

  const msgs = (history || []).slice(-8).map(m => ({ role: m.role === 'bot' ? 'assistant' : 'user', content: String(m.text || '') }));
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  const clean = [];
  for (const m of msgs) if (!clean.length || clean[clean.length - 1].role !== m.role) clean.push(m);
  if (clean.length && clean[clean.length - 1].role === 'user') clean.pop();
  clean.push({ role: 'user', content: message });

  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: 600, system, messages: clean }),
  });
  if (!r.ok) throw new Error(`Claude API ${r.status}`);
  const data = await r.json();
  const raw = data.content?.map(c => c.text || '').join('') || '';
  const json = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
  const ids = (json.product_ids || []).filter(id => products.some(p => p.id === id)).slice(0, 3);
  return { text: String(json.text || ''), productIds: ids, answered: true, quick: [] };
}

export async function reply(shop, products, message, history, lang = 'uk') {
  lang = lang === 'en' ? 'en' : 'uk';
  const useReal = String(process.env.MOCK_AI).toLowerCase() === 'false' && process.env.ANTHROPIC_API_KEY;
  if (useReal) {
    try {
      const out = await claudeReply(shop, products, message, history, lang);
      if (out.text) return out;
    } catch (e) {
      console.warn('ШІ недоступний, відповідаю заглушкою:', e.message);
    }
  }
  return mockReply(shop, products, message, lang);
}
