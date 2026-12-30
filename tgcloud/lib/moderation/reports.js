// Жалобы: создание, карточка, рассмотрение, защита от злоупотреблений.
import { all, one, run, sql } from '../utilities/sqlx.js';
import { now, fmt } from '../utilities/time.js';
import { esc } from '../utilities/text.js';
import { mod, getCommunity } from '../core/community.js';
import { authorize } from '../core/access.js';
import { AppError } from '../core/errors.js';
import { audit } from '../core/audit.js';
import { notifyAdmins } from '../core/lifecycle.js';
import { bump } from '../analytics/stats.js';
import { t, plain } from '../localization/index.js';
import { warn, mute, ban, deleteNow } from './sanctions.js';

export const CATEGORIES = ['spam', 'ads', 'insult', 'fraud', 'rules', 'other'];
export const ACTIONS = ['review', 'dismiss', 'delete', 'warn', 'mute', 'ban'];

export async function draftReport(c, reporterId, message) {
  const { on, cfg } = mod(c, 'reports');
  if (!on) throw new AppError('module_off');
  if (!message) throw new AppError('need_reply');
  const targetId = message.sender_chat?.id ?? message.from?.id;
  if (targetId === reporterId) throw new AppError('self_report');
  const t0 = now();
  const n = (await one(sql`SELECT count(*) AS n FROM reports WHERE chat_id = ${c.id} AND reporter_id = ${reporterId} AND created_at > ${t0 - 86400}`)).n;
  if (n >= cfg.per_day) throw new AppError('report_limit');
  // Много отклонённых жалоб за неделю — приём временно закрыт для этого участника.
  const bad = (await one(sql`SELECT count(*) AS n FROM reports WHERE chat_id = ${c.id} AND reporter_id = ${reporterId} AND status = 'dismissed' AND created_at > ${t0 - 7 * 86400}`)).n;
  if (bad >= cfg.dismiss_block) throw new AppError('report_blocked');
  const r = await run(sql`INSERT INTO reports (chat_id, message_id, reporter_id, target_id, status, created_at)
    VALUES (${c.id}, ${message.message_id}, ${reporterId}, ${targetId ?? null}, 'draft', ${t0}) ON CONFLICT(chat_id, message_id, reporter_id) DO NOTHING RETURNING id`);
  if (!r.rows.length) throw new AppError('report_exists');
  return r.rows[0].id;
}
export const messageLink = (c, messageId) => (c.username ? `https://t.me/${c.username}/${messageId}` : c.type === 'supergroup' ? `https://t.me/c/${String(c.id).slice(4)}/${messageId}` : null);

export function reportCard(c, r, lang) {
  const link = messageLink(c, r.message_id); const person = (id) => (id > 0 ? `<a href="tg://user?id=${id}">${id}</a>` : `<code>${id}</code>`);
  const closed = ['resolved', 'dismissed'].includes(r.status);
  const text = [`⚑ <b>${t(lang, 'rep.title', { id: r.id })}</b> · ${esc(c.title)}`, `${t(lang, 'rep.category')}: ${t(lang, `cat.${r.category}`)}`,
    `${t(lang, 'rep.target')}: ${r.target_id ? person(r.target_id) : '—'}`, `${t(lang, 'rep.reporter')}: ${person(r.reporter_id)}`, `${t(lang, 'rep.date')}: ${fmt(r.created_at, c.tz)}`,
    link ? `<a href="${esc(link)}">${t(lang, 'rep.open')}</a>` : '', `${t(lang, 'rep.status')}: <b>${t(lang, `rs.${r.status}`)}</b>${r.action ? ` (${t(lang, `ra.${r.action}`)})` : ''}`].filter(Boolean).join('\n');
  const b = (a) => ({ text: plain(lang, `ra.${a}`), callback_data: `ra:${r.id}:${a}` });
  const rows = closed ? [] : r.target_id > 0 ? [[b('review'), b('dismiss')], [b('delete'), b('warn')], [b('mute'), b('ban')]] : [[b('review'), b('dismiss')], [b('delete')]];
  return { text, reply_markup: { inline_keyboard: rows } };
}
export async function submitReport(id, reporterId, category) {
  if (!CATEGORIES.includes(category)) throw new AppError('bad_input');
  const r = (await run(sql`UPDATE reports SET category = ${category}, status = 'open' WHERE id = ${id} AND reporter_id = ${reporterId} AND status = 'draft' RETURNING *`)).rows[0];
  if (!r) throw new AppError('not_yours');
  const c = await getCommunity(r.chat_id);
  await bump(c, 'reports'); await audit(c.id, { op: 'report', actor: reporterId, target: String(r.target_id), reason: category });
  if (mod(c, 'reports').cfg.notify_admins) { const card = reportCard(c, r, c.notifyLang); await notifyAdmins(c, card.text, { reply_markup: card.reply_markup }); }
  return c;
}

/** Действие по жалобе. Право проверяется заново по данным Telegram. */
export async function handleReport(id, userId, action, chatId = null) {
  if (!ACTIONS.includes(action)) throw new AppError('bad_input');
  const row = await one(sql`SELECT * FROM reports WHERE id = ${id}`);
  if (!row || row.status === 'draft' || (chatId !== null && row.chat_id !== chatId)) throw new AppError('not_found');
  const right = { delete: 'can_delete_messages', warn: 'can_restrict_members', mute: 'can_restrict_members', ban: 'can_restrict_members' }[action] ?? null;
  const { c } = await authorize(row.chat_id, userId, 'reports', { right, fresh: !!right });
  const status = { review: 'in_review', dismiss: 'dismissed' }[action] ?? 'resolved';
  const upd = (await run(sql`UPDATE reports SET status = ${status}, handled_by = ${userId}, action = ${action}, handled_at = ${now()}
    WHERE id = ${id} AND status IN ('open', 'in_review') AND NOT (status = ${status}) RETURNING *`)).rows[0];
  if (!upd) throw new AppError('already_done');
  const reason = `report #${id}`;
  try {
    if (action === 'delete' && !(await deleteNow(c.id, [row.message_id]))) throw new AppError('delete_failed');
    if (action === 'warn') await warn(c, row.target_id, { by: userId, reason, sourceKey: `r:${id}` });
    if (action === 'mute') await mute(c, row.target_id, mod(c, 'moderation').cfg.mute_default * 60, { by: userId, reason });
    if (action === 'ban') await ban(c, row.target_id, 0, { by: userId, reason });
  } catch (e) { // действие не выполнено — жалоба остаётся открытой
    await run(sql`UPDATE reports SET status = ${row.status}, action = ${row.action}, handled_by = ${row.handled_by}, handled_at = ${row.handled_at} WHERE id = ${id}`);
    throw e;
  }
  await audit(c.id, { op: 'report_handled', actor: userId, target: `#${id}`, reason: action });
  return { c, report: upd };
}
export const listReports = (chatId, { status = null, limit = 30, before = null } = {}) => all(sql`SELECT r.*, m.first_name AS target_name, h.first_name AS reporter_name
  FROM reports r LEFT JOIN known_members m ON m.chat_id = r.chat_id AND m.user_id = r.target_id LEFT JOIN known_members h ON h.chat_id = r.chat_id AND h.user_id = r.reporter_id
  WHERE r.chat_id = ${chatId} AND r.status <> 'draft' AND (${status} IS NULL OR r.status = ${status}) AND (${before} IS NULL OR r.id < ${before}) ORDER BY r.id DESC LIMIT ${Math.min(limit, 50)}`);
