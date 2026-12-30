// Удаление сообщений по очереди и ежеминутное обслуживание.
import { all, run, inList, sql } from '../utilities/sqlx.js';
import { now } from '../utilities/time.js';
import { deleteNow } from '../moderation/sanctions.js';
import { expireCaptchas } from '../moderation/captcha.js';
import { unlockChat } from '../moderation/commands.js';
import { dispatchPosts, markStuck } from '../publishing/posts.js';
import { getCommunity } from './community.js';
import { logError } from './errors.js';

export async function sweepDeletes(chatId = null) {
  const rows = await all(sql`SELECT chat_id, message_id FROM delete_queue WHERE due_at <= ${now() + 1} AND (${chatId} IS NULL OR chat_id = ${chatId}) ORDER BY due_at LIMIT 500`);
  const byChat = new Map(); for (const r of rows) byChat.set(r.chat_id, [...(byChat.get(r.chat_id) ?? []), r.message_id]);
  for (const [id, ids] of byChat) {
    // Сначала убираем из очереди: повтор после 429 делает apiRetry, а не sweep.
    for (let i = 0; i < ids.length; i += 100) await run(sql`DELETE FROM delete_queue WHERE chat_id = ${id} AND message_id IN (${inList(ids.slice(i, i + 100))})`);
    await deleteNow(id, ids);
  }
}
export async function sweep() {
  // Сбой одного шага не мешает остальным.
  const step = async (name, fn) => { try { await fn(); } catch (e) { await logError(`sweep:${name}`, e); } };
  await step('posts', dispatchPosts.bind(null, null));
  await step('deletes', () => sweepDeletes());
  await step('captcha', expireCaptchas);
  await step('stuck', markStuck);
  await step('unlock', async () => { for (const r of await all(sql`SELECT chat_id FROM communities WHERE unlock_at IS NOT NULL AND unlock_at <= ${now()} LIMIT 20`)) await unlockChat(await getCommunity(r.chat_id)); });
  await step('restrictions', () => run(sql`UPDATE restrictions SET active = 0 WHERE active = 1 AND until IS NOT NULL AND until < ${now()}`));
}

/** Ежедневная очистка по срокам хранения, порциями. true — остались данные. */
export async function cleanup() {
  const t = now(); let more = false; const LIMIT = 5000;
  const del = async (table, where) => { const r = await run(sql`DELETE FROM ${sql.raw(table)} WHERE rowid IN (SELECT rowid FROM ${sql.raw(table)} WHERE ${where} LIMIT ${LIMIT})`); if (r.rowsAffected >= LIMIT) more = true; };
  const dayAgo = (n) => new Date((t - n * 86400) * 1000).toISOString().slice(0, 10);
  await del('message_index', sql`created_at < ${t - 48 * 3600}`);
  await del('processed_events', sql`created_at < ${t - 45 * 86400}`);
  await del('error_logs', sql`created_at < ${t - 30 * 86400}`);
  await del('dialogs', sql`expires_at < ${t}`);
  await del('captcha_sessions', sql`status <> 'pending' AND created_at < ${t - 7 * 86400}`);
  await del('warnings', sql`(revoked_at IS NOT NULL AND revoked_at < ${t - 180 * 86400}) OR (expires_at IS NOT NULL AND expires_at < ${t - 180 * 86400})`);
  await del('restrictions', sql`active = 0 AND created_at < ${t - 180 * 86400}`);
  await del('reports', sql`(status = 'draft' AND created_at < ${t - 86400}) OR created_at < ${t - 365 * 86400}`);
  await del('list_entries', sql`expires_at IS NOT NULL AND expires_at < ${t - 86400}`);
  await del('publication_history', sql`created_at < ${t - 365 * 86400}`);
  await del('member_activity', sql`day < ${dayAgo(90)}`);
  await del('statistics_hourly', sql`day < ${dayAgo(400)}`);
  await del('statistics_daily', sql`day < ${dayAgo(1100)}`);
  await del('known_members', sql`left_at IS NOT NULL AND left_at < ${t - 180 * 86400}`);
  // Срок хранения журнала задаёт сообщество; json_extract читает его настройку, 90 — по умолчанию.
  await del('audit_logs', sql`created_at < ${t} - 86400 * coalesce((SELECT json_extract(m.config, '$.retention_days') FROM community_modules m WHERE m.chat_id = audit_logs.chat_id AND m.module = 'audit'), 90)`);
  return more;
}
/** Сообщества, откуда бот удалён более 90 дней назад. */
export const abandoned = () => all(sql`SELECT chat_id FROM communities WHERE status = 'left' AND left_at < ${now() - 90 * 86400} LIMIT 5`);
