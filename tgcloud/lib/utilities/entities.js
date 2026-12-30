// Преобразование форматирования сообщения Telegram (entities) в HTML Bot API.
import { esc } from './text.js';
const TAGS = { bold: 'b', italic: 'i', underline: 'u', strikethrough: 's', spoiler: 'tg-spoiler', code: 'code', pre: 'pre', blockquote: 'blockquote' };

export function toHtml(text, entities = []) {
  const list = entities.filter((e) => TAGS[e.type] || ['text_link', 'text_mention', 'expandable_blockquote', 'custom_emoji'].includes(e.type))
    .map((e, i) => ({ ...e, end: e.offset + e.length, i })).sort((a, b) => a.offset - b.offset || b.end - a.end || a.i - b.i);
  const open = (e) => (e.type === 'text_link' ? `<a href="${esc(e.url)}">` : e.type === 'text_mention' ? `<a href="tg://user?id=${e.user.id}">`
    : e.type === 'expandable_blockquote' ? '<blockquote expandable>' : e.type === 'custom_emoji' ? `<tg-emoji emoji-id="${esc(e.custom_emoji_id)}">` : `<${TAGS[e.type]}>`);
  const close = (e) => (e.type === 'text_link' || e.type === 'text_mention' ? '</a>' : e.type === 'expandable_blockquote' ? '</blockquote>' : e.type === 'custom_emoji' ? '</tg-emoji>' : `</${TAGS[e.type]}>`);
  let out = ''; let pos = 0; const stack = []; let k = 0;
  const points = [...new Set([0, text.length, ...list.flatMap((e) => [e.offset, e.end])])].filter((p) => p <= text.length).sort((a, b) => a - b);
  for (const p of points) {
    out += esc(text.slice(pos, p)); pos = p;
    const reopen = [];
    while (stack.some((e) => e.end <= p)) { const e = stack.pop(); out += close(e); if (e.end > p) reopen.unshift(e); }
    for (const e of reopen) { out += open(e); stack.push(e); }
    while (k < list.length && list[k].offset === p) { out += open(list[k]); stack.push(list[k]); k++; }
  }
  return out;
}
export const messageHtml = (m) => toHtml(m.text ?? m.caption ?? '', m.entities ?? m.caption_entities ?? []);
