// Демо-дані двох магазинів (одяг та техніка) з англійськими перекладами.
// Використовується при першому запуску на порожній базі (локально та на Vercel).

// Переклад назв варіантів: групи та кольори. Розміри (S, M, 42) не перекладаються.
const DICT_EN = {
  'Розмір': 'Size', 'Колір': 'Color', 'Памʼять': 'Storage',
  'Чорний': 'Black', 'Сірий': 'Grey', 'Графітовий': 'Graphite', 'Молочний': 'Milk', 'Темно-зелений': 'Dark green',
  'Білий': 'White', 'Пісочний': 'Sand', 'Синій': 'Blue', 'Хакі': 'Khaki', 'Оливковий': 'Olive', 'Бежевий': 'Beige',
  'Бордовий': 'Burgundy', 'Рожевий': 'Pink', 'Темно-фіолетовий': 'Deep purple', 'Сріблястий': 'Silver',
  'Космічний сірий': 'Space grey', 'Червоний': 'Red', 'Темна ніч': 'Midnight', 'Сяюча зірка': 'Starlight',
};
const trVal = v => DICT_EN[v] ?? String(v).replace('ГБ', 'GB');
const trOptions = o => Object.fromEntries(Object.entries(o).map(([g, vs]) => [DICT_EN[g] ?? g, vs.map(trVal)]));

const sizesTop = ['S', 'M', 'L', 'XL'];
const sizesPants = ['28', '30', '32', '34', '36'];
const sizesShoes = ['40', '41', '42', '43', '44', '45'];
const R = 'Розмір', C = 'Колір', M = 'Памʼять';

// [назва, категорія, бренд, ціна, стара ціна, опис, варіанти, характеристики, новинка, переклад en {t, c, d, s}]
const clothing = [
  ['Худі оверсайз «База»', 'Худі', 'Street Wear', 1890, 2290, 'Щільний футер з начосом, вільний крій, капюшон зі шнурком.',
    { [R]: sizesTop, [C]: ['Чорний', 'Сірий', 'Графітовий'] }, { 'Склад': '80% бавовна, 20% поліестер', 'Щільність': '380 г/м²' }, 1,
    { t: 'Oversized hoodie "Basic"', c: 'Hoodies', d: 'Heavy fleece-back jersey, relaxed fit, drawstring hood.', s: { Material: '80% cotton, 20% polyester', Weight: '380 g/m²' } }],
  ['Світшот без капюшона', 'Худі', 'Street Wear', 1590, null, 'Класичний світшот із круглим вирізом і манжетами в рубчик.',
    { [R]: sizesTop, [C]: ['Молочний', 'Темно-зелений'] }, { 'Склад': '100% бавовна' }, 0,
    { t: 'Crewneck sweatshirt', c: 'Hoodies', d: 'Classic crewneck with ribbed cuffs.', s: { Material: '100% cotton' } }],
  ['Футболка 240 г', 'Футболки', 'Street Wear', 790, null, 'Щільна футболка, що не втрачає форму після прання.',
    { [R]: sizesTop, [C]: ['Білий', 'Чорний', 'Пісочний'] }, { 'Склад': '100% бавовна', 'Щільність': '240 г/м²' }, 0,
    { t: 'T-shirt 240 g', c: 'T-shirts', d: 'Heavy tee that keeps its shape wash after wash.', s: { Material: '100% cotton', Weight: '240 g/m²' } }],
  ['Футболка з принтом «Район»', 'Футболки', 'Street Wear', 890, null, 'Принт на грудях і на спині, нанесений шовкографією.',
    { [R]: sizesTop, [C]: ['Білий', 'Чорний'] }, { 'Склад': '100% бавовна' }, 1,
    { t: 'Graphic T-shirt "District"', c: 'T-shirts', d: 'Screen-printed graphic on the chest and back.', s: { Material: '100% cotton' } }],
  ['Джинси прямі', 'Штани', 'Street Wear', 2290, null, 'Прямий крій, середня посадка, щільний деним.',
    { [R]: sizesPants, [C]: ['Синій', 'Чорний'] }, { 'Склад': '99% бавовна, 1% еластан' }, 0,
    { t: 'Straight jeans', c: 'Pants', d: 'Straight cut, mid rise, heavy denim.', s: { Material: '99% cotton, 1% elastane' } }],
  ['Карго-штани', 'Штани', 'Street Wear', 2490, null, 'Великі накладні кишені, манжети на резинці.',
    { [R]: sizesTop, [C]: ['Хакі', 'Чорний'] }, { 'Склад': '100% бавовна, ріп-стоп' }, 1,
    { t: 'Cargo pants', c: 'Pants', d: 'Large patch pockets, elastic cuffs.', s: { Material: '100% cotton, ripstop' } }],
  ['Спортивні штани', 'Штани', 'Street Wear', 1490, null, 'Легкий футер без начосу, кишені на блискавці.',
    { [R]: sizesTop, [C]: ['Чорний', 'Сірий'] }, { 'Склад': '85% бавовна, 15% поліестер' }, 0,
    { t: 'Sweatpants', c: 'Pants', d: 'Lightweight jersey without fleece, zip pockets.', s: { Material: '85% cotton, 15% polyester' } }],
  ['Бомбер', 'Куртки', 'Street Wear', 3990, null, 'Легкий бомбер на міжсезоння, всередині підкладка із сатину.',
    { [R]: sizesTop, [C]: ['Чорний', 'Оливковий'] }, { 'Склад': 'Нейлон, підкладка поліестер' }, 1,
    { t: 'Bomber jacket', c: 'Jackets', d: 'Lightweight mid-season bomber with a satin lining.', s: { Material: 'Nylon, polyester lining' } }],
  ['Вітрівка з капюшоном', 'Куртки', 'Street Wear', 2790, 3490, 'Захищає від вітру та легкого дощу, складається в кишеню.',
    { [R]: sizesTop, [C]: ['Чорний', 'Синій'] }, { 'Склад': '100% нейлон', 'Захист': 'водовідштовхувальне просочення' }, 0,
    { t: 'Hooded windbreaker', c: 'Jackets', d: 'Blocks wind and light rain, packs into its own pocket.', s: { Material: '100% nylon', Protection: 'water-repellent finish' } }],
  ['Кросівки Runner 01', 'Взуття', 'Nordlight', 3290, null, 'Легкі кросівки на кожен день, амортизувальна підошва.',
    { [R]: sizesShoes, [C]: ['Білий', 'Сірий'] }, { 'Верх': 'сітка та екошкіра' }, 1,
    { t: 'Runner 01 sneakers', c: 'Shoes', d: 'Light everyday sneakers with a cushioned sole.', s: { Upper: 'mesh and faux leather' } }],
  ['Кеди класичні', 'Взуття', 'Nordlight', 1990, null, 'Брезентовий верх, гумова підошва.',
    { [R]: sizesShoes, [C]: ['Білий', 'Чорний'] }, { 'Верх': 'бавовна' }, 0,
    { t: 'Classic canvas sneakers', c: 'Shoes', d: 'Canvas upper, rubber sole.', s: { Upper: 'cotton' } }],
  ['Кепка', 'Аксесуари', 'Street Wear', 590, null, 'Шість панелей, регульована застібка.',
    { [C]: ['Чорний', 'Бежевий'] }, { 'Склад': '100% бавовна' }, 0,
    { t: 'Cap', c: 'Accessories', d: 'Six panels, adjustable strap.', s: { Material: '100% cotton' } }],
  ['Шапка біні', 'Аксесуари', 'Street Wear', 490, null, 'Вʼязана шапка з відворотом.',
    { [C]: ['Чорний', 'Сірий', 'Бордовий'] }, { 'Склад': '70% акрил, 30% вовна' }, 0,
    { t: 'Beanie', c: 'Accessories', d: 'Knitted beanie with a folded cuff.', s: { Material: '70% acrylic, 30% wool' } }],
  ['Рюкзак міський', 'Аксесуари', 'Street Wear', 1690, null, 'Відділення для ноутбука до 15", водовідштовхувальна тканина.',
    { [C]: ['Чорний'] }, { 'Обʼєм': '22 л' }, 0,
    { t: 'City backpack', c: 'Accessories', d: 'Laptop sleeve up to 15", water-repellent fabric.', s: { Capacity: '22 L' } }],
  ['Шкарпетки, 3 пари', 'Аксесуари', 'Street Wear', 290, null, 'Бавовняні шкарпетки середньої висоти.',
    { [R]: ['36-40', '41-45'] }, { 'Склад': '80% бавовна, 20% поліамід' }, 0,
    { t: 'Socks, 3 pairs', c: 'Accessories', d: 'Mid-height cotton socks.', s: { Material: '80% cotton, 20% polyamide' } }],
];

const tech = [
  ['iPhone 15, вживаний', 'iPhone', 'Apple', 29900, null, 'Стан як новий, без слідів розкриття. Перевірений у сервісі.',
    { [M]: ['128 ГБ', '256 ГБ'], [C]: ['Чорний', 'Рожевий'] }, { 'Стан': 'Як новий', 'Ємність батареї': '94%', 'Гарантія': '3 місяці' }, 1,
    { t: 'iPhone 15, pre-owned', c: 'iPhone', d: 'Like-new condition, never opened. Checked in our service center.', s: { Condition: 'Like new', 'Battery health': '94%', Warranty: '3 months' } }],
  ['iPhone 14 Pro, вживаний', 'iPhone', 'Apple', 31900, 33900, 'Невеликі сліди використання на рамці, екран без подряпин.',
    { [M]: ['128 ГБ', '256 ГБ'], [C]: ['Темно-фіолетовий', 'Сріблястий'] }, { 'Стан': 'Хороший', 'Ємність батареї': '89%', 'Гарантія': '3 місяці' }, 0,
    { t: 'iPhone 14 Pro, pre-owned', c: 'iPhone', d: 'Minor wear on the frame, screen without scratches.', s: { Condition: 'Good', 'Battery health': '89%', Warranty: '3 months' } }],
  ['iPhone 13, вживаний', 'iPhone', 'Apple', 19900, null, 'Замінено акумулятор, оригінальні деталі.',
    { [M]: ['128 ГБ'], [C]: ['Чорний', 'Синій'] }, { 'Стан': 'Хороший', 'Ємність батареї': '100% (новий акумулятор)', 'Гарантія': '3 місяці' }, 0,
    { t: 'iPhone 13, pre-owned', c: 'iPhone', d: 'Battery replaced, original parts.', s: { Condition: 'Good', 'Battery health': '100% (new battery)', Warranty: '3 months' } }],
  ['MacBook Air M1, 8/256', 'Mac', 'Apple', 33900, null, 'Легкий ноутбук для навчання та роботи, 120 циклів заряджання.',
    { [C]: ['Космічний сірий', 'Сріблястий'] }, { 'Стан': 'Відмінний', 'Цикли батареї': '120', 'Гарантія': '6 місяців' }, 1,
    { t: 'MacBook Air M1, 8/256', c: 'Mac', d: 'Lightweight laptop for study and work, 120 charge cycles.', s: { Condition: 'Excellent', 'Battery cycles': '120', Warranty: '6 months' } }],
  ['iPad 10-го покоління', 'iPad', 'Apple', 14900, null, 'Екран 10,9", Wi-Fi, у комплекті зарядка та кабель.',
    { [M]: ['64 ГБ', '256 ГБ'], [C]: ['Синій', 'Сріблястий'] }, { 'Стан': 'Новий', 'Гарантія': '12 місяців' }, 0,
    { t: 'iPad (10th generation)', c: 'iPad', d: '10.9" display, Wi-Fi, charger and cable included.', s: { Condition: 'New', Warranty: '12 months' } }],
  ['AirPods Pro 2', 'Аксесуари', 'Apple', 8900, 9900, 'Активне шумозаглушення, кейс USB-C.',
    {}, { 'Стан': 'Новий', 'Гарантія': '12 місяців' }, 0,
    { t: 'AirPods Pro 2', c: 'Accessories', d: 'Active noise cancellation, USB-C case.', s: { Condition: 'New', Warranty: '12 months' } }],
  ['Apple Watch SE 2', 'Годинники', 'Apple', 9900, null, '40 мм, спортивний ремінець у комплекті.',
    { [C]: ['Темна ніч', 'Сяюча зірка'] }, { 'Стан': 'Новий', 'Гарантія': '12 місяців' }, 0,
    { t: 'Apple Watch SE 2', c: 'Watch', d: '40 mm, sport band included.', s: { Condition: 'New', Warranty: '12 months' } }],
  ['Чохол MagSafe, силікон', 'Аксесуари', 'Apple', 1290, null, 'Сумісний з iPhone 15 та 14.',
    { [C]: ['Чорний', 'Червоний', 'Синій'] }, { 'Матеріал': 'силікон' }, 0,
    { t: 'MagSafe silicone case', c: 'Accessories', d: 'Compatible with iPhone 15 and 14.', s: { Material: 'silicone' } }],
];

export { clothing, tech, trOptions };

// Магазини для сіду. Поле i18n.en містить англійські тексти.
export const SHOPS = [
  {
    id: 1, slug: 'street', name: 'Street Wear', kind: 'clothing', currency: '₴', accent: '#1f6f50', stock: 10, products: 'clothing',
    about: 'Повсякденний одяг без зайвого.',
    delivery_text: 'Відправляємо Новою поштою по всій Україні, зазвичай у день замовлення. Доставка від 70 ₴ за тарифами перевізника, від 2500 ₴ безкоштовно. Самовивіз із магазину безкоштовний.',
    returns_text: 'Обмін і повернення протягом 14 днів, якщо річ не носили та збережено бирки. Зворотну пересилку оплачує покупець.',
    payment_text: 'Оплата при отриманні на Новій пошті або карткою при самовивозі.',
    pickup_address: 'Київ, вул. Хрещатик, 1',
    en: {
      name: 'Street Wear',
      about: 'Everyday clothing, nothing extra.',
      delivery_text: 'We ship with Nova Poshta across Ukraine, usually on the day of the order. Delivery from 70 ₴ at the carrier\u2019s rates, free for orders over 2,500 ₴. Pickup from the store is free.',
      returns_text: 'Exchanges and returns within 14 days if the item is unworn and the tags are intact. The buyer pays for return shipping.',
      payment_text: 'Pay on delivery at Nova Poshta, or by card when picking up.',
      pickup_address: 'Kyiv, Khreshchatyk St., 1',
    },
  },
  {
    id: 2, slug: 'istore', name: 'iStore Lviv', kind: 'tech', currency: '₴', accent: '#0a64d8', stock: 3, products: 'tech',
    about: 'Нова та перевірена вживана техніка Apple.',
    delivery_text: 'Відправляємо Новою поштою після передоплати 200 ₴ або накладеним платежем для постійних клієнтів. Самовивіз із магазину, поки пристрій є в наявності.',
    returns_text: 'Нову техніку можна повернути протягом 14 днів у заводській упаковці. На вживану діє гарантія магазину 3 місяці.',
    payment_text: 'Оплата при отриманні, карткою або переказом при самовивозі.',
    pickup_address: 'Львів, пр. Свободи, 10',
    en: {
      name: 'iStore Lviv',
      about: 'New and checked pre-owned Apple devices.',
      delivery_text: 'We ship with Nova Poshta after a 200 ₴ prepayment, or cash on delivery for returning customers. Pickup from the store while the device is in stock.',
      returns_text: 'New devices can be returned within 14 days in the original packaging. Pre-owned devices come with a 3-month store warranty.',
      payment_text: 'Pay on delivery, or by card or bank transfer when picking up.',
      pickup_address: 'Lviv, Svobody Ave., 10',
    },
  },
];
