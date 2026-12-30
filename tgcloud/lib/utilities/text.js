// Работа с текстом без Node API и без недокументированных глобальных объектов.
export const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const stripTags = (v) => String(v ?? '').replace(/<\/?[a-z][^>]*>/gi, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

export const cut = (v, n) => { const s = String(v ?? ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

/** Быстрый некриптографический хеш: сравнение повторов, без хранения текста. */
export function hash(str) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** UTF-8 без TextEncoder: его наличие в среде документацией не гарантировано. */
export function utf8(str) {
  const bin = unescape(encodeURIComponent(str));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** CSV с BOM; формулы в ячейках обезвреживаются (CSV injection). */
export function csv(rows) {
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `\ufeff${rows.map((r) => r.map(cell).join(';')).join('\r\n')}`;
}

export const chunk = (arr, n) => {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};

/** Разметка кнопок: строка = ряд, « && » разделяет кнопки, «Текст | ссылка или #код». */
export function parseButtons(src, limit = 20) {
  const rows = []; const errors = []; let total = 0;
  for (const line of String(src ?? '').split('\n')) {
    if (!line.trim()) continue;
    const row = [];
    for (const part of line.split('&&')) {
      const i = part.lastIndexOf('|');
      const text = part.slice(0, i).trim(); const target = part.slice(i + 1).trim();
      if (i < 1 || !text || !target) { errors.push(cut(part.trim(), 40)); continue; }
      if (/^(https?|tg):\/\/[^\s]+$/i.test(target)) row.push({ text: cut(text, 64), url: target });
      else if (/^#[a-zа-яёўқғҳ\d_-]{1,28}$/i.test(target)) row.push({ text: cut(text, 64), callback_data: `ar:${target.slice(1).toLowerCase()}` });
      else { errors.push(cut(part.trim(), 40)); continue; }
      total++;
    }
    if (row.length) rows.push(row.slice(0, 8));
  }
  if (total > limit) errors.push(`>${limit}`);
  return { rows, errors };
}
