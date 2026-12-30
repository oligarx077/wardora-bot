// Текстовые отчёты, регулярная рассылка и экспорт CSV.
import { InputFile } from 'sdk';
import { all, claim, sql } from '../utilities/sqlx.js';
import { now, local, day, shiftDay } from '../utilities/time.js';
import { esc, csv, utf8 } from '../utilities/text.js';
import { getCommunity, mod } from '../core/community.js';
import { tryApi } from '../core/telegram.js';
import { notifyAdmins } from '../core/lifecycle.js';
import { t, plain } from '../localization/index.js';
import { overview, period, gauge, METRICS } from './stats.js';

export const REPORT_METRICS = ['messages', 'active', 'joins', 'leaves', 'growth', ...METRICS.slice(2)];
const BARS = '▁▂▃▄▅▆▇█';
const spark = (v) => { const max = Math.max(...v); return max ? v.map((x) => BARS[Math.min(7, Math.floor((x / max) * 7.99))]).join('') : ''; };

export function statsText(c, o, lang, name) {
  const val = (x) => (x === null ? plain(lang, 'na') : String(x));
  const delta = (k) => {
    const a = o.current.values[k]; const b = o.previous?.values[k];
    if (a === null || b === null || b === undefined) return '';
    return a === b ? ' (=)' : ` (${a > b ? '▲' : '▼'} ${Math.abs(a - b)})`;
  };
  return [`📊 <b>${esc(c.title)}</b>`, `${t(lang, `p.${name}`)}: ${o.period.from} — ${o.period.to}`, '',
    `${t(lang, 'mt.members')}: <b>${val(o.members)}</b>`,
    ...REPORT_METRICS.filter((k) => o.current.values[k] !== null).map((k) => `${t(lang, `mt.${k}`)}: <b>${val(o.current.values[k])}</b>${delta(k)}`),
    o.current.values.messages ? `\n${t(lang, 'st_hours')}: <code>${spark(o.hours)}</code>` : '',
    o.current.complete ? '' : `\n<i>${t(lang, 'incomplete', { day: o.since })}</i>`].join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Ежечасно: снимок числа участников и отчёты, время которых наступило по местным часам. */
export async function runReports(cursor = 0, limit = 40) {
  const rows = await all(sql`SELECT chat_id FROM communities WHERE status = 'active' AND chat_id > ${cursor} ORDER BY chat_id LIMIT ${limit}`);
  for (const { chat_id: chatId } of rows) {
    const c = await getCommunity(chatId); const { on, cfg } = mod(c, 'analytics');
    if (!on) continue;
    const p = local(now(), c.tz);
    if (p.h !== cfg.hour) continue;
    const today = day(now(), c.tz);
    if (!(await claim(`rep:${chatId}:${today}`))) continue;
    const n = await tryApi('getChatMemberCount', { chat_id: chatId }); const members = n.ok ? n.result : null;
    if (members !== null) await gauge(c, 'members', members);
    const y = shiftDay(today, -1);
    const due = [cfg.daily && ['yesterday', period('yesterday', c.tz)], cfg.weekly && p.weekday === 0 && ['7d', { from: shiftDay(y, -6), to: y }],
      cfg.monthly && p.d === 1 && ['month', { from: `${y.slice(0, 8)}01`, to: y }]].filter(Boolean);
    for (const [name, per] of due) await notifyAdmins(c, statsText(c, await overview(c, per, { members }), c.notifyLang, name));
  }
  return rows.length === limit ? rows[rows.length - 1].chat_id : null;
}

export async function exportCsv(c, p, userId, lang) {
  const daily = await all(sql`SELECT day, metric, value FROM statistics_daily WHERE chat_id = ${c.id} AND day BETWEEN ${p.from} AND ${p.to}`);
  const msgs = await all(sql`SELECT day, sum(messages) AS v FROM statistics_hourly WHERE chat_id = ${c.id} AND day BETWEEN ${p.from} AND ${p.to} GROUP BY day`);
  const o = await overview(c, p); const cols = ['messages', ...METRICS, 'members']; const map = {};
  for (const r of daily) (map[r.day] ??= {})[r.metric] = r.value;
  for (const r of msgs) (map[r.day] ??= {}).messages = r.v;
  // Дни до подключения и недоступные показатели остаются пустыми, а не нулевыми.
  const rows = o.series.map((s) => [s.day, ...cols.map((k) => (o.current.values[k] === null || s.day < o.since ? '' : map[s.day]?.[k] ?? (k === 'members' ? '' : 0)))]);
  const body = utf8(csv([[plain(lang, 'day'), ...cols.map((k) => plain(lang, `mt.${k}`))], ...rows]));
  return tryApi('sendDocument', { chat_id: userId, document: new InputFile(body, `stats_${p.from}_${p.to}.csv`, { type: 'text/csv' }), caption: `${c.title ?? ''} · ${p.from} — ${p.to}` });
}
