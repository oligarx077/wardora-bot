// Встроенный словарь. Сравнение идёт по «скелету», поэтому подмена букв не помогает.
// «слово*» — совпадение по началу слова. Дополняется списком ad_word сообщества.
export const VOCAB = {
  gambling: ['казино*', 'casino*', 'kazino*', 'букмекер*', 'bukmeker*', 'ставки на спорт', 'sportga tikish', '1xbet*', '1хбет*', 'mostbet*', 'мостбет*',
    'pin up', 'пин ап', 'melbet*', 'мелбет*', 'aviator oyin*', 'авиатор игра*', 'jackpot*', 'джекпот*', 'online betting', 'фриспин*', 'free spins', 'промокод на ставк*', 'winline*'],
  finance: ['пассивный доход', 'passiv daromad*', 'passive income', 'доход без вложен*', 'заработок без вложен*', 'investitsiyasiz daromad*', 'гарантированный доход', 'гарантированная прибыль',
    'kafolatlangan daromad*', 'guaranteed profit*', 'удвоим ваш*', 'удвою ваш*', 'pulni ikki baravar', 'double your money', 'трейдинг сигнал*', 'крипто сигнал*', 'crypto signals', 'binary option*', 'бинарные опцион*', 'бинарных опцион*',
    'срочный займ', 'займ без отказа', 'кредит без отказа', 'tez kredit', 'kunlik daromad*', 'доход от 100$', 'заработок от', 'в день без опыта', 'арбитраж крипт*', 'p2p daromad*'],
  commercial: ['продаю', 'продам', 'продаётся', 'продается', 'sotiladi', 'sotaman', 'sotuvda', 'for sale', 'buy now', 'купить со скидкой', 'скидка*', 'chegirma*', 'discount*', 'акция', 'aksiya', 'закажите*', 'заказывайте*',
    'buyurtma bering', 'buyurtma uchun', 'order now', 'пишите в лс', 'пиши в лс', 'пишите в личк*', 'lichkaga yozing', 'dm me', 'подпишитесь', 'подписывайтесь', 'подпишись', 'obuna boling', 'kanalga qoshiling', 'subscribe now',
    'реклама*', 'reklama*', 'оптом', 'ulgurji*', 'прайс', 'narxi', 'доставка по', 'yetkazib berish*', 'dostavka*', 'набираем людей', 'ищу людей в команду', 'ishga taklif*', 'вакансия', 'vakansiya*'],
};
export const SHORTENERS = new Set(['bit.ly', 'goo.gl', 'tinyurl.com', 'clck.ru', 'cutt.ly', 'is.gd', 'vk.cc', 'ow.ly', 'rb.gy', 'shorturl.at', 't.ly', 'u.to', 'qps.ru', 'tiny.cc', 'short.io', 's.id']);
export const REFERRAL = /[?&](ref|referral|refid|ref_id|aff|aff_id|affiliate|partner|invite_code|promo|promocode|r)=[\w-]+|\/(ref|r|invite|partner|promo)\/[\w-]+|[?&]start(app)?=(ref|r|p|inv|_tgr)[_-]?\w+/i;
