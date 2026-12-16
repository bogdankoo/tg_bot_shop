// Мови інтерфейсу вітрини: українська та англійська.
// Мова зберігається в localStorage. Тексти товарів і магазинів приходять із сервера (поле tr.en).

const DICT = {
  uk: {
    'tab.catalog': 'Каталог', 'tab.chat': 'Консультант', 'tab.cart': 'Кошик',
    'back': 'Назад', 'lang.switch': 'Змінити мову',
    'search.ph': 'Пошук у каталозі', 'search.aria': 'Пошук',
    'filters': 'Фільтри', 'hide': 'Сховати', 'sort': 'Сортування',
    'sort.def': 'За замовчуванням', 'sort.asc': 'Спершу дешевші', 'sort.desc': 'Спершу дорожчі',
    'price.upto': 'Ціна до, {cur}', 'price.any': 'Будь-яка', 'reset': 'Скинути', 'all': 'Усе',
    'none.found': 'Нічого не знайдено. Скиньте фільтри або запитайте консультанта.',
    'tag.out': 'Немає в наявності', 'tag.new': 'Новинка',
    'product.notfound': 'Товар не знайдено.', 'product': 'Товар', 'to.catalog': 'До каталогу',
    'add': 'До кошика', 'out': 'Немає в наявності', 'choose': 'Оберіть: {name}', 'added': 'Додано до кошика',
    'cart.title': 'Кошик', 'cart.empty': 'У кошику поки порожньо.', 'go.catalog': 'Перейти до каталогу',
    'less': 'Менше', 'more': 'Більше', 'remove': 'Видалити', 'total': 'Разом', 'checkout': 'Оформити замовлення',
    'checkout.title': 'Оформлення', 'name': 'Імʼя', 'phone': 'Телефон', 'receive': 'Отримання',
    'nova': 'Нова пошта', 'pickup': 'Самовивіз',
    'addr': 'Місто та відділення Нової пошти', 'addr.ph': 'Київ, відділення №12', 'comment': 'Коментар',
    'pay.note': 'Оплата при отриманні. Менеджер зателефонує, щоб підтвердити замовлення.',
    'confirm': 'Підтвердити замовлення на {sum}',
    'done.title': 'Замовлення №{id} прийнято',
    'done.text': 'Менеджер незабаром зателефонує, щоб підтвердити замовлення та доставку.',
    'back.catalog': 'Повернутися до каталогу',
    'chat.title': 'Консультант', 'chat.ph': 'Наприклад: худі до 2000', 'chat.aria': 'Повідомлення',
    'chat.send': 'Надіслати', 'chat.typing': 'Консультант друкує…',
    'chat.fail': 'Не вдалося відповісти: {err}. Спробуйте ще раз.',
    'chat.hello.clothing': 'Вітаю! Я консультант магазину «{shop}». Підберу річ під бюджет, підкажу розмір і відповім про доставку.',
    'chat.hello.tech': 'Вітаю! Я консультант магазину «{shop}». Підберу пристрій під бюджет, відповім про гарантію та доставку.',
    'quick.delivery': 'Доставка', 'quick.returns': 'Повернення й обмін', 'quick.hoodie': 'Худі до 2000',
    'quick.size': 'Зріст 178, вага 70', 'quick.iphone': 'iPhone до 20000',
    'mini.choose': 'Обрати', 'mini.add': 'До кошика',
    'chat.hint': 'Оберіть питання нижче або напишіть своє.',
    'scn.none': 'Поки що нічого немає за цим запитом. Спробуйте інший варіант або відкрийте каталог.',
    'scn.all': 'Усі в каталозі ({n})', 'filters.show': 'Показати', 'flag.sale': 'Зі знижкою', 'flag.new': 'Новинки',
    'load.fail': 'Не вдалося відкрити магазин: {err}',
    'err.NAME_REQUIRED': 'Вкажіть імʼя', 'err.PHONE_REQUIRED': 'Вкажіть телефон',
    'err.ADDRESS_REQUIRED': 'Вкажіть місто та відділення Нової пошти', 'err.CART_EMPTY': 'Кошик порожній',
    'err.ITEM_GONE': 'Цей товар більше не продається', 'err.OUT_OF_STOCK': 'Немає в наявності: {title}',
    'err.CHOOSE_OPTION': 'Оберіть варіант для товару: {title}', 'err.EMPTY_MESSAGE': 'Порожнє повідомлення',
  },
  en: {
    'tab.catalog': 'Catalog', 'tab.chat': 'Assistant', 'tab.cart': 'Cart',
    'back': 'Back', 'lang.switch': 'Change language',
    'search.ph': 'Search the catalog', 'search.aria': 'Search',
    'filters': 'Filters', 'hide': 'Hide', 'sort': 'Sorting',
    'sort.def': 'Default', 'sort.asc': 'Cheapest first', 'sort.desc': 'Most expensive first',
    'price.upto': 'Price up to, {cur}', 'price.any': 'Any', 'reset': 'Reset', 'all': 'All',
    'none.found': 'Nothing found. Reset the filters or ask the assistant.',
    'tag.out': 'Out of stock', 'tag.new': 'New',
    'product.notfound': 'Product not found.', 'product': 'Product', 'to.catalog': 'Back to catalog',
    'add': 'Add to cart', 'out': 'Out of stock', 'choose': 'Choose: {name}', 'added': 'Added to cart',
    'cart.title': 'Cart', 'cart.empty': 'Your cart is empty.', 'go.catalog': 'Go to catalog',
    'less': 'Less', 'more': 'More', 'remove': 'Remove', 'total': 'Total', 'checkout': 'Checkout',
    'checkout.title': 'Checkout', 'name': 'Name', 'phone': 'Phone', 'receive': 'Delivery',
    'nova': 'Nova Poshta', 'pickup': 'Pickup',
    'addr': 'City and Nova Poshta branch', 'addr.ph': 'Kyiv, branch No. 12', 'comment': 'Comment',
    'pay.note': 'Payment on delivery. A manager will call you to confirm the order.',
    'confirm': 'Place order for {sum}',
    'done.title': 'Order #{id} placed',
    'done.text': 'A manager will call you shortly to confirm the order and delivery.',
    'back.catalog': 'Back to catalog',
    'chat.title': 'Assistant', 'chat.ph': 'For example: hoodie under 2000', 'chat.aria': 'Message',
    'chat.send': 'Send', 'chat.typing': 'The assistant is typing…',
    'chat.fail': 'Couldn’t answer: {err}. Please try again.',
    'chat.hello.clothing': 'Hello! I’m the assistant of {shop}. I can find something within your budget, suggest a size and answer questions about delivery.',
    'chat.hello.tech': 'Hello! I’m the assistant of {shop}. I can find a device within your budget and answer questions about warranty and delivery.',
    'quick.delivery': 'Delivery', 'quick.returns': 'Returns & exchange', 'quick.hoodie': 'Hoodie under 2000',
    'quick.size': 'Height 178, weight 70', 'quick.iphone': 'iPhone under 20000',
    'mini.choose': 'Choose', 'mini.add': 'Add',
    'chat.hint': 'Pick a question below or type your own.',
    'scn.none': 'Nothing matches this request yet. Try another option or open the catalog.',
    'scn.all': 'All in catalog ({n})', 'filters.show': 'Show', 'flag.sale': 'On sale', 'flag.new': 'New arrivals',
    'load.fail': 'Couldn’t open the store: {err}',
    'err.NAME_REQUIRED': 'Enter your name', 'err.PHONE_REQUIRED': 'Enter your phone number',
    'err.ADDRESS_REQUIRED': 'Enter the city and Nova Poshta branch', 'err.CART_EMPTY': 'Your cart is empty',
    'err.ITEM_GONE': 'This item is no longer available', 'err.OUT_OF_STOCK': 'Out of stock: {title}',
    'err.CHOOSE_OPTION': 'Choose an option for: {title}', 'err.EMPTY_MESSAGE': 'Empty message',
  },
};

let lang = null;
try { lang = localStorage.getItem('lang'); } catch { /* приватний режим */ }

export const hasLang = () => lang === 'uk' || lang === 'en';
export const getLang = () => (lang === 'en' ? 'en' : 'uk');
export const locale = () => (getLang() === 'en' ? 'en-US' : 'uk-UA');

export function setLang(l) {
  lang = l === 'en' ? 'en' : 'uk';
  try { localStorage.setItem('lang', lang); } catch { /* ігноруємо */ }
  document.documentElement.lang = lang;
}

export function t(key, params) {
  let s = DICT[getLang()][key] ?? DICT.uk[key] ?? key;
  for (const [k, v] of Object.entries(params || {})) s = s.split(`{${k}}`).join(v);
  return s;
}
