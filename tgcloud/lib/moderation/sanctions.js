// Санкции: проверка прав и состояния, выполнение, учёт, предупреждения.
import { tasks } from 'sdk';
import { all, one, run, parse, sql } from '../utilities/sqlx.js';
import { now } from '../utilities/time.js';
import { chunk } from '../utilities/text.js';
import { AppError, logError } from '../core/errors.js';
import { tryApi } from '../core/telegram.js';
import { member, isTgAdmin, forgetMember, requireBotRight } from '../core/access.js';
import { audit } from '../core/audit.js';
import { mod } from '../core/community.js';
import { bump } from '../analytics/stats.js';

const PERMS = ['can_send_messages', 'can_send_audios', 'can_send_documents', 'can_send_photos', 'can_send_videos', 'can_send_video_notes', 'can_send_voice_notes',
  'can_send_polls', 'can_send_other_messages', 'can_add_web_page_previews', 'can_react_to_messages', 'can_change_info', 'can_invite_users', 'can_pin_messages', 'can_manage_topics', 'can_edit_tag'];
export const NO_PERMISSIONS = Object.fromEntries(PERMS.map((p) => [p, false]));
const ALL_PERMISSIONS = Object.fromEntries(PERMS.map((p) => [p, true])); // документация: все true — снять ограничения
const pick = (m) => Object.fromEntries(PERMS.map((p) => [p, m[p] === true]));

const fail = (r) => { throw new AppError(r.code === 429 ? 'flood' : 'tg_error', { text: r.error ?? '' }); };
/** Нельзя наказывать администраторов, ботов-администраторов и отсутствующих. */
async function target(c, userId) {
  const m = await member(c.id, userId, { fresh: true });
  if (!m) throw new AppError('user_unknown');
  if (isTgAdmin(m)) throw new AppError('target_admin');
  return m;
}
const record = (c, userId, kind, source, { until, by, reason, previous = null }) => run(sql`INSERT INTO restrictions
  (chat_id, user_id, kind, source, until, issued_by, reason, previous, active, created_at)
  VALUES (${c.id}, ${userId}, ${kind}, ${source}, ${until}, ${by}, ${reason}, ${previous ? JSON.stringify(previous) : null}, 1, ${now()})`);
const closeActive = (chatId, userId, kind) => run(sql`UPDATE restrictions SET active = 0 WHERE chat_id = ${chatId} AND user_id = ${userId} AND active = 1 AND kind = ${kind}`);

/** Ограничение: seconds = 0 — бессрочно. Возвращает until или null. */
export async function mute(c, userId, seconds, { by = null, reason = null, source = 'manual', quiet = false } = {}) {
  if (c.type !== 'supergroup') throw new AppError('supergroup_only');
  requireBotRight(c, 'can_restrict_members');
  const m = await target(c, userId);
  if (['left', 'kicked'].includes(m.status)) throw new AppError('user_absent');
  const until = seconds ? now() + Math.min(Math.max(seconds, 45), 365 * 86400) : null;
  const current = m.status === 'restricted' && m.can_send_messages === false;
  // Автоматика не сокращает более длительное ограничение, выданное раньше.
  if (source !== 'manual' && current && (!m.until_date || (until && m.until_date >= until))) return m.until_date || null;
  const r = await tryApi('restrictChatMember', { chat_id: c.id, user_id: userId, permissions: NO_PERMISSIONS, use_independent_chat_permissions: true, ...(until ? { until_date: until } : {}) });
  if (!r.ok && !r.queued) fail(r);
  await closeActive(c.id, userId, 'mute');
  // Прежние частичные ограничения сохраняем, чтобы вернуть их при снятии.
  const previous = m.status === 'restricted' && !current ? { permissions: pick(m), until: m.until_date || null } : null;
  await record(c, userId, 'mute', source, { until, by, reason, previous });
  await forgetMember(c.id, userId);
  if (!quiet) { await bump(c, 'mutes'); await audit(c.id, { op: 'mute', actor: by, target: String(userId), reason, result: r.queued ? 'queued' : 'ok' }); }
  return until;
}

/** Состояние ограничения принадлежит нам, если срок в Telegram совпадает с записанным. */
export async function lastOwnMute(chatId, userId) {
  return one(sql`SELECT * FROM restrictions WHERE chat_id = ${chatId} AND user_id = ${userId} AND kind = 'mute' AND active = 1 AND source <> 'external' ORDER BY id DESC LIMIT 1`);
}
export const sameUntil = (m, until) => Math.abs((m.until_date || 0) - (until || 0)) <= 5;

export async function unmute(c, userId, { by = null, source = 'manual', force = false, expectedUntil } = {}) {
  if (c.type !== 'supergroup') throw new AppError('supergroup_only');
  requireBotRight(c, 'can_restrict_members');
  const m = await member(c.id, userId, { fresh: true });
  if (m?.status !== 'restricted') { await closeActive(c.id, userId, 'mute'); if (source === 'manual') throw new AppError('not_muted'); return false; }
  const own = await lastOwnMute(c.id, userId);
  const until = expectedUntil !== undefined ? expectedUntil : own?.until ?? null;
  // Более позднее ограничение другого администратора молча не снимаем.
  if (!force && (!own || !sameUntil(m, until))) { if (source === 'manual') throw new AppError('foreign_restriction'); return false; }
  const prev = parse(own?.previous); const t = now();
  const restore = prev && (!prev.until || prev.until > t + 45);
  const r = await tryApi('restrictChatMember', {
    chat_id: c.id, user_id: userId, permissions: restore ? prev.permissions : ALL_PERMISSIONS, use_independent_chat_permissions: true,
    ...(restore && prev.until ? { until_date: prev.until } : {}),
  });
  if (!r.ok && !r.queued) fail(r);
  await closeActive(c.id, userId, 'mute'); await forgetMember(c.id, userId);
  if (source === 'manual') await audit(c.id, { op: 'unmute', actor: by, target: String(userId) });
  return true;
}

export async function ban(c, userId, seconds = 0, { by = null, reason = null, source = 'manual' } = {}) {
  requireBotRight(c, 'can_restrict_members');
  const m = await target(c, userId);
  if (m.status === 'kicked' && source !== 'manual') return null;
  const until = seconds && c.type !== 'group' ? now() + Math.min(Math.max(seconds, 45), 365 * 86400) : null;
  const r = await tryApi('banChatMember', { chat_id: c.id, user_id: userId, ...(until ? { until_date: until } : {}) });
  if (!r.ok && !r.queued) fail(r);
  await closeActive(c.id, userId, 'ban'); await closeActive(c.id, userId, 'mute');
  await record(c, userId, 'ban', source, { until, by, reason });
  await forgetMember(c.id, userId); await bump(c, 'bans');
  await audit(c.id, { op: 'ban', actor: by, target: String(userId), reason, result: r.queued ? 'queued' : 'ok' });
  return until;
}
export async function unban(c, userId, { by = null } = {}) {
  if (c.type === 'group') throw new AppError('supergroup_only');
  requireBotRight(c, 'can_restrict_members');
  const r = await tryApi('unbanChatMember', { chat_id: c.id, user_id: userId, only_if_banned: true });
  if (!r.ok && !r.queued) fail(r);
  await closeActive(c.id, userId, 'ban'); await forgetMember(c.id, userId);
  await audit(c.id, { op: 'unban', actor: by, target: String(userId) });
}
/** Исключение без постоянной блокировки: краткий бан и снятие. */
export async function kick(c, userId, { by = null, reason = null } = {}) {
  requireBotRight(c, 'can_restrict_members');
  const m = await target(c, userId);
  if (['left', 'kicked'].includes(m.status)) throw new AppError('user_absent');
  // until_date страхует: если второй вызов не пройдёт, блокировка снимется сама.
  const r = await tryApi('banChatMember', { chat_id: c.id, user_id: userId, ...(c.type === 'group' ? {} : { until_date: now() + 60 }) });
  if (!r.ok) fail(r);
  if (c.type !== 'group') await tryApi('unbanChatMember', { chat_id: c.id, user_id: userId, only_if_banned: true });
  await closeActive(c.id, userId, 'mute'); await forgetMember(c.id, userId); await bump(c, 'kicks');
  await audit(c.id, { op: 'kick', actor: by, target: String(userId), reason });
}
export async function setSenderChatBan(c, senderChatId, banned, { by = null, reason = null } = {}) {
  if (c.type === 'group') throw new AppError('supergroup_only');
  requireBotRight(c, 'can_restrict_members');
  const r = await tryApi(banned ? 'banChatSenderChat' : 'unbanChatSenderChat', { chat_id: c.id, sender_chat_id: senderChatId });
  if (!r.ok) fail(r);
  await audit(c.id, { op: banned ? 'ban' : 'unban', actor: by, target: String(senderChatId), reason });
}

// ── Предупреждения ───────────────────────────────────────────────────────────
const ACTIVE = (chatId, userId) => sql`chat_id = ${chatId} AND user_id = ${userId} AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ${now()})`;
export const warnCount = async (chatId, userId) => (await one(sql`SELECT count(*) AS n FROM warnings WHERE ${ACTIVE(chatId, userId)}`)).n;

/**
 * Выдаёт предупреждение. sourceKey делает его единственным для одного нарушения.
 * Возвращает { added, count, limit, action } — action выполнено ровно один раз при достижении лимита.
 */
export async function warn(c, userId, { by = null, reason = null, sourceKey = null, source = 'manual' } = {}) {
  const { cfg } = mod(c, 'moderation');
  await target(c, userId);
  const exp = cfg.warn_ttl_days ? now() + cfg.warn_ttl_days * 86400 : null;
  const ins = await run(sql`INSERT INTO warnings (chat_id, user_id, reason, issued_by, source_key, expires_at, created_at)
    VALUES (${c.id}, ${userId}, ${reason}, ${by}, ${sourceKey}, ${exp}, ${now()}) ON CONFLICT(source_key) DO NOTHING RETURNING id`);
  if (!ins.rows.length) return { added: false, count: await warnCount(c.id, userId), limit: cfg.warn_limit, action: null };
  await bump(c, 'warnings');
  await audit(c.id, { op: 'warn', actor: by, target: String(userId), reason });
  const count = await warnCount(c.id, userId);
  if (count < cfg.warn_limit || cfg.warn_action === 'none') return { added: true, count, limit: cfg.warn_limit, action: null };
  // Параллельные предупреждения: погашение атомарно, санкцию применяет только тот, кто его выполнил.
  const closed = await run(sql`UPDATE warnings SET revoked_at = ${now()} WHERE ${ACTIVE(c.id, userId)} RETURNING id`);
  if (closed.rows.length < cfg.warn_limit) return { added: true, count, limit: cfg.warn_limit, action: null };
  let action = null;
  try {
    await punish(c, userId, cfg.warn_action, cfg.warn_minutes * 60, { reason: `warn_limit ${count}/${cfg.warn_limit}`, source });
    action = cfg.warn_action;
  } catch (e) {
    // Санкцию применить не удалось — возвращаем предупреждения, чтобы лимит не «сгорел».
    for (const w of closed.rows) await run(sql`UPDATE warnings SET revoked_at = NULL WHERE id = ${w.id}`);
    if (!(e instanceof AppError)) throw e;
    await audit(c.id, { op: 'error', target: String(userId), reason: 'warn_limit', result: e.params.text || e.code });
  }
  return { added: true, count, limit: cfg.warn_limit, action };
}
export async function unwarn(c, userId, { by = null, all: every = false } = {}) {
  const r = every
    ? await run(sql`UPDATE warnings SET revoked_at = ${now()} WHERE ${ACTIVE(c.id, userId)} RETURNING id`)
    : await run(sql`UPDATE warnings SET revoked_at = ${now()} WHERE id = (SELECT max(id) FROM warnings WHERE ${ACTIVE(c.id, userId)}) RETURNING id`);
  if (r.rows.length) await audit(c.id, { op: every ? 'resetwarns' : 'unwarn', actor: by, target: String(userId) });
  return r.rows.length;
}
export async function punish(c, userId, action, seconds, opts) {
  if (action === 'kick') return kick(c, userId, opts);
  if (action === 'ban') return ban(c, userId, 0, { source: 'auto', ...opts });
  if (action === 'mute') return mute(c, userId, seconds, { source: 'auto', ...opts });
  return null;
}

// ── Удаление сообщений ───────────────────────────────────────────────────────
/** Немедленно (0) или по очереди; очередь обслуживает расписание sweep. */
export async function scheduleDelete(chatId, messageIds, seconds) {
  const ids = [messageIds].flat().filter(Boolean);
  if (!ids.length) return;
  const due = now() + Math.min(seconds, 47 * 3600);
  for (const id of ids) await run(sql`INSERT INTO delete_queue (chat_id, message_id, due_at) VALUES (${chatId}, ${id}, ${due}) ON CONFLICT(chat_id, message_id) DO UPDATE SET due_at = excluded.due_at`);
  // Короткие интервалы точнее через задачу; если очередь отказала, удалит sweep.
  if (seconds < 300) try { await tasks.enqueue('sweepDeletes', { chatId }, { delay: Math.max(1, Math.ceil(seconds)) }); } catch (e) { await logError('enqueue:sweepDeletes', e, chatId); }
}
/** Запрос на удаление. Возвращает число id, по которым Telegram вернул успех. */
export async function deleteNow(chatId, ids) {
  let done = 0;
  for (const part of chunk([...new Set(ids)], 100)) {
    const r = part.length === 1
      ? await tryApi('deleteMessage', { chat_id: chatId, message_id: part[0] })
      : await tryApi('deleteMessages', { chat_id: chatId, message_ids: part });
    if (r.ok || r.queued) done += part.length;
  }
  return done;
}
/** Удаление по служебному индексу (48 ч): filter = user | link | forward | media | sticker | all. */
export async function cleanBy(c, filter, { userId = null, limit = 500, by = null } = {}) {
  requireBotRight(c, 'can_delete_messages');
  const where = {
    user: sql`user_id = ${userId}`, link: sql`has_link = 1`, forward: sql`is_forward = 1`, sticker: sql`kind IN ('sticker', 'animation')`,
    media: sql`kind IN ('photo', 'video', 'audio', 'voice', 'video_note', 'document', 'animation')`, all: sql`1 = 1`,
  }[filter];
  if (!where || (filter === 'user' && !Number.isInteger(userId))) throw new AppError('bad_input');
  const rows = await all(sql`SELECT message_id FROM message_index WHERE chat_id = ${c.id} AND created_at > ${now() - 47 * 3600} AND ${where} ORDER BY message_id DESC LIMIT ${Math.min(Math.max(limit, 1), 1000)}`);
  const n = await deleteNow(c.id, rows.map((r) => r.message_id));
  if (n) {
    const min = Math.min(...rows.map((r) => r.message_id));
    await run(sql`DELETE FROM message_index WHERE chat_id = ${c.id} AND message_id >= ${min} AND ${where}`);
    await bump(c, 'deleted', n);
  }
  await audit(c.id, { op: 'clean', actor: by, target: filter === 'user' ? String(userId) : filter, result: String(n) });
  return n;
}
