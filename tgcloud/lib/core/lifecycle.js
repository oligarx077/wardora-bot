// Жизненный цикл сообщества: подключение, права бота, миграция, удаление данных.
import { tasks } from 'sdk';
import { all, one, run, claim, parse, sql } from '../utilities/sqlx.js';
import { now } from '../utilities/time.js';
import { cut } from '../utilities/text.js';
import { tryApi, send } from './telegram.js';
import { platform } from './platform.js';
import { getCommunity, dropCache } from './community.js';
import { syncAdmins } from './access.js';
import { getUser } from './users.js';
import { audit } from './audit.js';
import { logError } from './errors.js';

const RIGHTS = ['can_delete_messages', 'can_restrict_members', 'can_invite_users', 'can_pin_messages', 'can_post_messages', 'can_edit_messages', 'can_change_info', 'can_manage_topics'];
const rightsOf = (m) => Object.fromEntries(RIGHTS.map((r) => [r, m?.status === 'administrator' && m[r] === true]));

/** Регистрирует чат либо обновляет сведения о нём. */
export async function ensureCommunity(chat, { lang = null } = {}) {
  const existing = await getCommunity(chat.id);
  if (existing && existing.title === (chat.title ?? null) && existing.type === chat.type && existing.username === (chat.username ?? null) && existing.isForum === !!chat.is_forum) return existing;
  if (!existing) {
    const p = await platform();
    if (!p.bot_id) return null; // tasks/setup ещё не выполнен
  }
  await run(sql`INSERT INTO communities (chat_id, type, title, username, is_forum, status, lang, created_at, updated_at)
    VALUES (${chat.id}, ${chat.type}, ${cut(chat.title, 128)}, ${chat.username ?? null}, ${chat.is_forum ? 1 : 0}, 'no_rights', ${lang ?? 'uz'}, ${now()}, ${now()})
    ON CONFLICT(chat_id) DO UPDATE SET type = excluded.type, title = excluded.title, username = excluded.username, is_forum = excluded.is_forum, updated_at = excluded.updated_at`);
  await dropCache(chat.id);
  if (!existing) await refresh(chat.id);
  return getCommunity(chat.id);
}

/** Перечитывает права бота, связанный чат и администраторов. */
export async function refresh(chatId) {
  const p = await platform();
  const me = await tryApi('getChatMember', { chat_id: chatId, user_id: p.bot_id });
  if (!me.ok) return null;
  const status = me.result.status === 'administrator' ? 'active' : ['left', 'kicked'].includes(me.result.status) ? 'left' : 'no_rights';
  const full = await tryApi('getChat', { chat_id: chatId });
  await run(sql`UPDATE communities SET bot_rights = ${JSON.stringify(rightsOf(me.result))},
    status = CASE WHEN status = 'suspended' THEN 'suspended' ELSE ${status} END,
    left_at = ${status === 'left' ? now() : null}, linked_chat_id = ${full.result?.linked_chat_id ?? null}, updated_at = ${now()} WHERE chat_id = ${chatId}`);
  if (status !== 'left') await syncAdmins(chatId);
  await dropCache(chatId);
  return getCommunity(chatId);
}

/** Обработка my_chat_member: добавление, изменение прав, удаление бота. */
export async function onBotStatus(upd) {
  const { chat, from, new_chat_member: next } = upd;
  if (chat.type === 'private') {
    await run(sql`UPDATE users SET started = ${next.status === 'member' ? 1 : 0} WHERE id = ${chat.id}`);
    return null;
  }
  const before = await getCommunity(chat.id);
  if (['left', 'kicked'].includes(next.status)) {
    if (!before) return null;
    await run(sql`UPDATE communities SET status = CASE WHEN status = 'suspended' THEN 'suspended' ELSE 'left' END, left_at = ${now()}, bot_rights = '{}' WHERE chat_id = ${chat.id}`);
    await dropCache(chat.id);
    await audit(chat.id, { op: 'bot_removed', actor: from?.id });
    return null;
  }
  const user = from ? await getUser(from.id) : null;
  await ensureCommunity(chat, { lang: user?.lang });
  const c = await refresh(chat.id);
  if (!c) return null;
  const changed = JSON.stringify(before?.botRights ?? null) !== JSON.stringify(c.botRights);
  if (!before || before.status !== c.status || changed) await audit(chat.id, { op: before ? 'bot_rights' : 'connected', actor: from?.id, result: c.status });
  return { c, isNew: !before || before.status !== 'active', actorId: from?.id ?? null };
}

// Таблицы с chat_id. Порядок удаления: сначала зависимые, затем communities.
const CHAT_TABLES = ['community_modules', 'community_admins', 'known_members', 'list_entries', 'warnings', 'restrictions',
  'captcha_sessions', 'reports', 'message_index', 'delete_queue', 'auto_responses', 'post_targets', 'publication_history',
  'statistics_hourly', 'statistics_daily', 'member_activity', 'audit_logs'];

/** Группа стала супергруппой: переносим данные на новый chat_id ровно один раз. */
export async function migrateCommunity(oldId, newId) {
  if (!(await one(sql`SELECT 1 AS x FROM communities WHERE chat_id = ${oldId}`))) return;
  if (!(await claim(`migrate:${oldId}:${newId}`))) return;
  for (const table of CHAT_TABLES) {
    if (table === 'delete_queue' || table === 'message_index') { // старые message_id в новом чате недействительны
      await run(sql`DELETE FROM ${sql.raw(table)} WHERE chat_id = ${oldId}`);
    } else await run(sql`UPDATE OR REPLACE ${sql.raw(table)} SET chat_id = ${newId} WHERE chat_id = ${oldId}`);
  }
  await run(sql`DELETE FROM communities WHERE chat_id = ${newId}`);
  await run(sql`UPDATE communities SET chat_id = ${newId}, type = 'supergroup', updated_at = ${now()} WHERE chat_id = ${oldId}`);
  await run(sql`UPDATE communities SET log_chat_id = ${newId} WHERE log_chat_id = ${oldId}`);
  await dropCache(oldId); await dropCache(newId);
  await audit(newId, { op: 'migrated', target: String(oldId) });
  await refresh(newId);
}

/** Необратимое удаление данных сообщества порциями; большие объёмы продолжает задача purge. */
export async function purgeCommunity(chatId) {
  const SIZE = 2000; let budget = 15;
  for (const table of CHAT_TABLES) {
    for (;;) {
      if (budget-- <= 0) { await tasks.enqueue('purge', { chatId }); return false; }
      const r = await run(sql`DELETE FROM ${sql.raw(table)} WHERE rowid IN (SELECT rowid FROM ${sql.raw(table)} WHERE chat_id = ${chatId} LIMIT ${SIZE})`);
      if (r.rowsAffected < SIZE) { budget++; break; }
    }
  }
  await run(sql`UPDATE communities SET log_chat_id = NULL WHERE log_chat_id = ${chatId}`);
  await run(sql`DELETE FROM communities WHERE chat_id = ${chatId}`);
  await dropCache(chatId);
  return true;
}
export async function leaveAndPurge(chatId) {
  await run(sql`UPDATE communities SET status = 'left', left_at = ${now()} WHERE chat_id = ${chatId}`);
  await dropCache(chatId);
  const r = await tryApi('leaveChat', { chat_id: chatId });
  if (!r.ok) await logError('leaveChat', { message: r.error }, chatId);
  await purgeCommunity(chatId);
}

/** Уведомляет чат журнала, а если его нет — администраторов, начавших диалог с ботом. */
export async function notifyAdmins(c, text, extra = {}) {
  if (c.logChatId) {
    const r = await send(c.logChatId, text, extra);
    if (r.ok) return 1;
  }
  const admins = await all(sql`SELECT a.user_id FROM community_admins a JOIN users u ON u.id = a.user_id
    WHERE a.chat_id = ${c.id} AND u.started = 1 ORDER BY a.tg_status DESC LIMIT 5`);
  let sent = 0;
  for (const a of admins) if ((await send(a.user_id, text, extra)).ok) sent++;
  return sent;
}
export const lockedPermissions = async (chatId) => parse((await one(sql`SELECT locked_permissions FROM communities WHERE chat_id = ${chatId}`))?.locked_permissions);
