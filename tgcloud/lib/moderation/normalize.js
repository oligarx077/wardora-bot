// Нормализация текста для русского, узбекского (латиница и кириллица) и английского.
// Идея «скелета»: и слово из словаря, и сообщение приводятся к одному алфавиту,
// поэтому «кaзинo» с латинскими буквами и «казино» дают одинаковый результат.
const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0e\ufeff\uffa0]/g;
const APOSTROPHES = /[\u02bb\u02bc\u2018\u2019\u201b\u02b9\u02bd\u0060\u00b4\u2032]/g;

// Кириллица → латинские буквы, похожие по начертанию или звучанию.
const FOLD = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'j', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya',
  ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h', і: 'i', ї: 'i', є: 'e', ј: 'j', ѕ: 's',
  α: 'a', β: 'b', ε: 'e', ι: 'i', κ: 'k', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ν: 'v',
};
// Латинские буквы внутри кириллического слова читаются как похожие русские.
const LAT_IN_CYR = { a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у', u: 'и', n: 'п', r: 'г', i: 'і' };
const CYR_IN_LAT = { а: 'a', в: 'b', с: 'c', е: 'e', н: 'h', к: 'k', м: 'm', о: 'o', р: 'p', т: 't', х: 'x', у: 'y', і: 'i', ѕ: 's', ј: 'j' };
const DIGITS = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 6: 'b', 7: 't', '@': 'a', $: 's' };
const isCyr = (ch) => /[а-яёўқғҳіїєјѕ]/.test(ch);
const isLat = (ch) => /[a-z]/.test(ch);

export const visible = (s) => String(s ?? '').replace(INVISIBLE, '');
export const countInvisible = (s) => {
  // U+200D внутри эмодзи — нормальная часть составного символа, её не считаем.
  const cleaned = String(s ?? '').replace(/[\u2600-\u27bf\ufe0f\ud800-\udfff]\u200d(?=[\u2600-\u27bf\ud800-\udfff])/g, '');
  return (cleaned.match(INVISIBLE) ?? []).length;
};
const base = (s) => {
  let x = visible(s).toLowerCase();
  try { x = x.normalize('NFKC').toLowerCase(); } catch { /* среда без ICU */ }
  return x.replace(APOSTROPHES, "'").replace(/o'/g, 'o').replace(/g'/g, 'g').replace(/[\u0300-\u036f]/g, '');
};

/** Слова, где смешаны алфавиты (кириллица + латиница): признак подмены символов. */
export function mixedWords(s) {
  const words = base(s).split(/[^a-zа-яёўқғҳіїєјѕ]+/).filter((w) => w.length > 2);
  return words.filter((w) => {
    let c = 0, l = 0;
    for (const ch of w) { if (isCyr(ch)) c++; else if (isLat(ch)) l++; }
    // Требуем, чтобы «чужие» буквы имели двойников: иначе это обычное «it-компания».
    return c && l && [...w].every((ch) => (c >= l ? !isLat(ch) || ch in LAT_IN_CYR : !isCyr(ch) || ch in CYR_IN_LAT));
  }).length;
}

function foldWord(w) {
  let c = 0, l = 0;
  for (const ch of w) { if (isCyr(ch)) c++; else if (isLat(ch)) l++; }
  let x = w;
  if (c || l) {
    if (/\d|[@$]/.test(w) && c + l >= 3) x = [...x].map((ch) => DIGITS[ch] ?? ch).join('');
    if (c && l) x = [...x].map((ch) => (c >= l ? LAT_IN_CYR[ch] ?? ch : CYR_IN_LAT[ch] ?? ch)).join('');
    if (c >= l && /\d|[@$]/.test(w)) x = [...x].map((ch) => LAT_IN_CYR[ch] ?? ch).join('');
  }
  return [...x].map((ch) => FOLD[ch] ?? ch).join('').replace(/(.)\1+/g, '$1');
}

/** Скелет: слова через пробел, с пробелами по краям — удобно искать « слово ». */
export function skeleton(s) {
  let words = base(s).split(/[^a-z0-9а-яёўқғҳіїєјѕ@$']+/).map((w) => w.replace(/^['@$]+|['@$]+$/g, '')).filter(Boolean);
  // «к а з и н о» → «казино»: склеиваем цепочки одиночных букв.
  const out = []; let run = [];
  const flush = () => { if (run.length >= 4) out.push(run.join('')); else out.push(...run); run = []; };
  for (const w of words) { if (w.length === 1 && !/\d/.test(w)) run.push(w); else { flush(); out.push(w); } }
  flush();
  return ` ${out.map(foldWord).filter(Boolean).join(' ')} `;
}

/** Поиск выражения: целое слово или фраза; «слово*» — по началу слова. */
export function matchPhrase(skel, phrase) {
  const prefix = phrase.endsWith('*');
  const p = skeleton(prefix ? phrase.slice(0, -1) : phrase).trimEnd();
  return p.trim() !== '' && skel.includes(prefix ? p : `${p} `);
}

/** Доля «шумовых» символов: комбинируемые знаки, псевдографика, длинные серии. */
export function noisy(s) {
  const x = visible(s);
  if (x.length < 12) return false;
  const marks = (x.match(/[\u0300-\u036f\u0483-\u0489\u1ab0-\u1aff\u20d0-\u20f0]/g) ?? []).length;
  const fancy = (x.match(/[\u2460-\u24ff\u2500-\u259f\u1d00-\u1d7f\uff01-\uff5e]|\ud835[\udc00-\udfff]/g) ?? []).length;
  return marks > 5 || fancy / x.length > 0.25 || /([!?*#=~_\-.,|])\1{14,}/.test(x);
}
