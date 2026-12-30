// Счётчики. Дни и часы — в часовом поясе сообщества; считаются только полученные события.
import { all, one, run, sql } from '../utilities/sqlx.js';
import { now, day, local, shiftDay } from '../utilities/time.js';

export const METRICS = ['joins', 'leaves', 'deleted', 'spam', 'ads', 'flood', 'warnings', 'mutes', 'kicks', 'bans', 'reports', 'posts'];

export const bump = (c, metric, n = 1, ts = now()) => run(sql`INSERT INTO statistics_daily (chat_id, day, metric, value)
  VALUES (${c.id}, ${day(ts, c.tz)}, ${metric}, ${n}) ON CONFLICT(chat_id, day, metric) DO UPDATE SET value = value + excluded.value`);
/** Абсолютное значение за день (например, число участников). */
export const gauge = (c, metric, value, ts = now()) => run(sql`INSERT INTO statistics_daily (chat_id, day, metric, value)
  VALUES (${c.id}, ${day(ts, c.tz)}, ${metric}, ${value}) ON CONFLICT(chat_id, day, metric) DO UPDATE SET value = excluded.value`);

/** Учёт сообщения: час, активность участника, служебный индекс. Текст не сохраняется. */
export async function trackMessage(c, m, a) {
  const d = day(m.date, c.tz); const h = local(m.date, c.tz).h;
  await run(sql`INSERT INTO statistics_hourly (chat_id, day, hour, messages) VALUES (${c.id}, ${d}, ${h}, 1)
    ON CONFLICT(chat_id, day, hour) DO UPDATE SET messages = messages + 1`);
  await run(sql`INSERT INTO message_index (chat_id, message_id, user_id, kind, has_link, is_forward, created_at)
    VALUES (${c.id}, ${m.message_id}, ${m.sender_chat ? null : m.from?.id ?? null}, ${a.type}, ${a.links.length ? 1 : 0}, ${a.forwarded ? 1 : 0}, ${m.date})
    ON CONFLICT(chat_id, message_id) DO NOTHING`);
  if (!m.from || m.sender_chat || m.from.is_bot) return;
  const r = await run(sql`INSERT INTO member_activity (chat_id, day, user_id, messages) VALUES (${c.id}, ${d}, ${m.from.id}, 1)
    ON CONFLICT(chat_id, day, user_id) DO UPDATE SET messages = messages + 1 RETURNING messages`);
  if (r.rows[0]?.messages === 1) await seen(c.id, m.from, m.date); // карточка участника — раз в день
}
export const seen = (chatId, u, ts) => run(sql`INSERT INTO known_members (chat_id, user_id, first_name, username, status, last_seen)
  VALUES (${chatId}, ${u.id}, ${(u.first_name ?? '').slice(0, 64)}, ${u.username?.toLowerCase() ?? null}, 'member', ${ts})
  ON CONFLICT(chat_id, user_id) DO UPDATE SET first_name = excluded.first_name, username = excluded.username, last_seen = excluded.last_seen, status = 'member'`);

/** Границы периода в местных датах, включительно. */
export function period(name, tz, from, to) {
  const today = day(now(), tz);
  switch (name) {
    case 'yesterday': { const y = shiftDay(today, -1); return { from: y, to: y }; }
    case '7d': return { from: shiftDay(today, -6), to: today };
    case '30d': return { from: shiftDay(today, -29), to: today };
    case 'month': return { from: `${today.slice(0, 8)}01`, to: today };
    case 'custom': return { from, to };
    default: return { from: today, to: today };
  }
}
const span = (p) => Math.round((Date.parse(p.to) - Date.parse(p.from)) / 86400000) + 1;
export const previous = (p) => ({ from: shiftDay(p.from, -span(p)), to: shiftDay(p.from, -1) });

async function totals(c, p) {
  const rows = await all(sql`SELECT metric, sum(value) AS v FROM statistics_daily WHERE chat_id = ${c.id} AND day BETWEEN ${p.from} AND ${p.to} AND metric <> 'members' GROUP BY metric`);
  const out = Object.fromEntries(METRICS.map((m) => [m, 0]));
  for (const r of rows) out[r.metric] = r.v;
  out.messages = (await one(sql`SELECT coalesce(sum(messages), 0) AS v FROM statistics_hourly WHERE chat_id = ${c.id} AND day BETWEEN ${p.from} AND ${p.to}`)).v;
  out.active = (await one(sql`SELECT count(DISTINCT user_id) AS v FROM member_activity WHERE chat_id = ${c.id} AND day BETWEEN ${p.from} AND ${p.to}`)).v;
  out.growth = out.joins - out.leaves;
  return out;
}

/** Показатели, которые Bot API не даёт для данного чата: отмечаются как недоступные (null), а не 0. */
function mask(c, x, { complete }) {
  const out = { ...x };
  if (c.type === 'channel') for (const k of ['messages', 'active', 'deleted', 'spam', 'ads', 'flood', 'warnings', 'mutes', 'kicks', 'reports']) out[k] = null;
  if (c.status !== 'active') for (const k of ['joins', 'leaves', 'growth']) out[k] = null; // chat_member приходит только администратору
  return { values: out, complete };
}

export async function overview(c, p, { members = null } = {}) {
  const start = day((await one(sql`SELECT created_at FROM communities WHERE chat_id = ${c.id}`)).created_at, c.tz);
  const prev = previous(p);
  const series = {}; const n = Math.min(span(p), 366);
  for (let i = 0; i < n; i++) series[shiftDay(p.from, i)] = { messages: 0, joins: 0, leaves: 0, violations: 0 };
  for (const r of await all(sql`SELECT day, sum(messages) AS v FROM statistics_hourly WHERE chat_id = ${c.id} AND day BETWEEN ${p.from} AND ${p.to} GROUP BY day`)) if (series[r.day]) series[r.day].messages = r.v;
  for (const r of await all(sql`SELECT day, metric, value FROM statistics_daily WHERE chat_id = ${c.id} AND day BETWEEN ${p.from} AND ${p.to} AND metric IN ('joins', 'leaves', 'spam', 'ads', 'flood')`)) {
    if (!series[r.day]) continue;
    if (r.metric === 'joins' || r.metric === 'leaves') series[r.day][r.metric] = r.value; else series[r.day].violations += r.value;
  }
  const hours = Array(24).fill(0); const week = Array(7).fill(0);
  for (const r of await all(sql`SELECT hour, sum(messages) AS v FROM statistics_hourly WHERE chat_id = ${c.id} AND day BETWEEN ${p.from} AND ${p.to} GROUP BY hour`)) hours[r.hour] = r.v;
  for (const [d, v] of Object.entries(series)) week[(new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7] += v.messages;
  return {
    period: p, previousPeriod: prev, since: start, members,
    current: mask(c, await totals(c, p), { complete: start < p.from }),
    // До подключения данных нет: сравнение с пустым периодом не показываем.
    previous: start <= prev.from ? mask(c, await totals(c, prev), { complete: start < prev.from }) : null,
    series: Object.entries(series).map(([d, v]) => ({ day: d, ...v, partial: d <= start })), hours, week,
  };
}
