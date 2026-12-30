import { cache } from 'sdk';
import { one, run, parse, sql } from '../utilities/sqlx.js';
import { now } from '../utilities/time.js';
import { cut } from '../utilities/text.js';

export const LANGS = ['uz', 'ru', 'en'];
const shape = (r) => ({
  id: r.id, firstName: r.first_name, username: r.username, lang: r.lang, panelLang: r.panel_lang,
  started: !!r.started, notifyOptIn: !!r.notify_opt_in,
});
export async function getUser(id) {
  const r = await one(sql`SELECT * FROM users WHERE id = ${id}`);
  return r ? shape(r) : null;
}
/** Создаёт или обновляет пользователя; лишние записи отсекает сравнение полей. */
export async function touchUser(u, { started = false } = {}) {
  const cur = await getUser(u.id);
  const name = cut(u.first_name ?? '', 64); const username = u.username ?? null;
  if (cur && cur.firstName === name && cur.username === username && (!started || cur.started)) return cur;
  await run(sql`INSERT INTO users (id, first_name, username, started, created_at, updated_at)
    VALUES (${u.id}, ${name}, ${username}, ${started ? 1 : 0}, ${now()}, ${now()})
    ON CONFLICT(id) DO UPDATE SET first_name = excluded.first_name, username = excluded.username,
      started = max(users.started, excluded.started), updated_at = excluded.updated_at`);
  return getUser(u.id);
}
export async function setUser(id, patch) {
  if ('lang' in patch) await run(sql`UPDATE users SET lang = ${patch.lang} WHERE id = ${id}`);
  if ('panelLang' in patch) await run(sql`UPDATE users SET panel_lang = ${patch.panelLang} WHERE id = ${id}`);
  if ('notifyOptIn' in patch) await run(sql`UPDATE users SET notify_opt_in = ${patch.notifyOptIn ? 1 : 0} WHERE id = ${id}`);
  return getUser(id);
}

// Состояние диалога хранится в БД: чтение kv может отставать от только что сделанной записи.
export async function getDialog(userId) {
  const r = await one(sql`SELECT state FROM dialogs WHERE user_id = ${userId} AND expires_at > ${now()}`);
  return r ? parse(r.state) : null;
}
export const setDialog = (userId, state) => (state
  ? run(sql`INSERT INTO dialogs (user_id, state, expires_at) VALUES (${userId}, ${JSON.stringify(state)}, ${now() + 3600})
      ON CONFLICT(user_id) DO UPDATE SET state = excluded.state, expires_at = excluded.expires_at`)
  : run(sql`DELETE FROM dialogs WHERE user_id = ${userId}`));

/** Блокировка быстрых повторных нажатий одной кнопки. */
export const pressOnce = (userId, messageId, data) =>
  cache.add(`press:${userId}:${messageId ?? 0}:${data.replace(/[^\w:.-]/g, '_').slice(0, 60)}`, 1, { ttl: 2 }).catch(() => true);
