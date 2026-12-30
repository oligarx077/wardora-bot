// Шаблоны приветствий: подстановка переменных с экранированием пользовательских данных.
import { esc, parseButtons } from '../utilities/text.js';
import { fmt, now } from '../utilities/time.js';

export const VARIABLES = ['first_name', 'last_name', 'username', 'user_id', 'mention', 'chat_title', 'member_count', 'date', 'time'];

export function renderTemplate(template, { user, chatTitle, memberCount = null, tz, ts = now() }) {
  const [date, time] = fmt(ts, tz).split(' ');
  const v = {
    first_name: esc(user.first_name || user.id), last_name: esc(user.last_name ?? ''),
    username: user.username ? `@${esc(user.username)}` : esc(user.first_name || user.id), // нет username → имя
    user_id: String(user.id), mention: `<a href="tg://user?id=${user.id}">${esc(user.first_name || user.id)}</a>`,
    chat_title: esc(chatTitle ?? ''), member_count: memberCount === null ? '—' : String(memberCount), date, time,
  };
  return template.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m)).replace(/[ \t]{2,}/g, ' ').trim();
}
export const templateMarkup = (buttons, extraRows = []) => {
  const rows = [...parseButtons(buttons).rows, ...extraRows];
  return rows.length ? { reply_markup: { inline_keyboard: rows } } : {};
};
