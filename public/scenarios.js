// Готові сценарії консультанта: питання одним натисканням із «зашитим» фільтром і видачею товарів.
// Працюють без ШІ та ключа. Вільний текст у чаті йде на сервер (заглушка або Claude API).
//
// filter: category, maxPrice, minPrice, onSale, isNew, option {група: значення}, spec {ключ: значення}
// Значення фільтрів береться з основних (українських) даних каталогу.
// faq: імʼя поля з текстом магазину (delivery_text, returns_text, payment_text), відповідь без пошуку.
// {cur} підставляється валютою магазину, {n} кількістю знайдених товарів.

const common = [
  { id: 'sale', uk: { label: 'Зі знижкою', reply: 'Товари зі знижкою: {n} шт.' }, en: { label: 'On sale', reply: 'Items on sale: {n} found.' }, filter: { onSale: true } },
  { id: 'new', uk: { label: 'Новинки', reply: 'Новинки в каталозі: {n} шт.' }, en: { label: 'New arrivals', reply: 'New arrivals: {n} found.' }, filter: { isNew: true } },
];

const faq = [
  { id: 'delivery', uk: { label: 'Доставка' }, en: { label: 'Delivery' }, faq: 'delivery_text' },
  { id: 'returns', uk: { label: 'Повернення й обмін' }, en: { label: 'Returns & exchange' }, faq: 'returns_text' },
];

export const SCENARIOS = {
  clothing: [
    { id: 'hoodie', uk: { label: 'Худі до 2 000 {cur}', reply: 'Підібрав худі до 2 000 {cur}: {n} шт.' }, en: { label: 'Hoodies up to 2,000 {cur}', reply: 'Hoodies up to 2,000 {cur}: {n} found.' }, filter: { category: 'Худі', maxPrice: 2000 } },
    { id: 'gift', uk: { label: 'Подарунок до 1 000 {cur}', reply: 'Ідеї подарунка до 1 000 {cur}: {n} шт.' }, en: { label: 'A gift under 1,000 {cur}', reply: 'Gift ideas under 1,000 {cur}: {n} found.' }, filter: { maxPrice: 1000 } },
    { id: 'shoes42', uk: { label: 'Взуття, розмір 42', reply: 'Взуття розміру 42: {n} шт.' }, en: { label: 'Shoes, size 42', reply: 'Shoes in size 42: {n} found.' }, filter: { category: 'Взуття', option: { 'Розмір': '42' } } },
    { id: 'black', uk: { label: 'Чорні речі до 2 500 {cur}', reply: 'Чорні речі до 2 500 {cur}: {n} шт.' }, en: { label: 'Black pieces under 2,500 {cur}', reply: 'Black pieces under 2,500 {cur}: {n} found.' }, filter: { option: { 'Колір': 'Чорний' }, maxPrice: 2500 } },
    ...common,
    ...faq,
  ],
  tech: [
    { id: 'iphone', uk: { label: 'iPhone до 20 000 {cur}', reply: 'iPhone до 20 000 {cur}: {n} шт.' }, en: { label: 'iPhone under 20,000 {cur}', reply: 'iPhone under 20,000 {cur}: {n} found.' }, filter: { category: 'iPhone', maxPrice: 20000 } },
    { id: 'warranty', uk: { label: 'Нова техніка з гарантією 12 міс.', reply: 'Техніка з гарантією 12 місяців: {n} шт.' }, en: { label: 'New devices with 12-month warranty', reply: 'Devices with a 12-month warranty: {n} found.' }, filter: { spec: { 'Гарантія': '12 місяців' } } },
    { id: 'accessories', uk: { label: 'Аксесуари до 2 000 {cur}', reply: 'Аксесуари до 2 000 {cur}: {n} шт.' }, en: { label: 'Accessories under 2,000 {cur}', reply: 'Accessories under 2,000 {cur}: {n} found.' }, filter: { category: 'Аксесуари', maxPrice: 2000 } },
    { id: 'mac', uk: { label: 'Ноутбуки Mac', reply: 'Ноутбуки Mac в наявності: {n} шт.' }, en: { label: 'Mac laptops', reply: 'Mac laptops in stock: {n} found.' }, filter: { category: 'Mac' } },
    ...common,
    ...faq,
  ],
};

export function applyFilter(p, f = {}) {
  if (p.stock <= 0) return false;
  if (f.category && p.category !== f.category) return false;
  if (f.maxPrice != null && p.price > f.maxPrice) return false;
  if (f.minPrice != null && p.price < f.minPrice) return false;
  if (f.onSale && !p.old_price) return false;
  if (f.isNew && !p.is_new) return false;
  for (const [g, v] of Object.entries(f.option || {})) if (!(p.options[g] || []).includes(v)) return false;
  for (const [k, v] of Object.entries(f.spec || {})) if (p.specs[k] !== v) return false;
  return true;
}
