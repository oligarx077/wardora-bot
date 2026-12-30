// Централизованная проверка прав. Источник истины — Telegram; внутренняя роль может
// только сузить права администратора, но не выдать то, чего у него нет в чате.
import { cache } from 'sdk';
import { all, one, run, sql } from '../utilities/sqlx.js';
import { now } from '../utilities/time.js';
import { tryApi } from './telegram.js';
import { AppError } from './errors.js';
import { getCommunity } from './community.js';

const RANK = { none: 0, moderator: 1, admin: 2, owner: 3 };
export const CAPS = {
  moderate: 'moderator', reports: 'moderator', view: 'moderator',
  settings: 'admin', lists: 'admin', posts: 'admin', stats: 'admin', audit: 'admin',
  roles: 'owner', danger: 'owner',
};
const mk = (chatId, userId) => `mem:${chatId}:${userId}`;

/** Участник чата. fresh: true — всегда запрос к Telegram (перед санкцией). */
export async function member(chatId, userId, { fresh = false } = {}) {
  if (!fresh) { const hit = await cache.get(mk(chatId, userId)).catch(() => null); if (hit) return hit; }
  const r = await tryApi('getChatMember', { chat_id: chatId, user_id: userId });
  if (!r.ok) return null;
  const { user, ...rest } = r.result;
  const m = { ...rest, is_bot: !!user?.is_bot, first_name: user?.first_name, username: user?.username };
  await cache.set(mk(chatId, userId), m, { ttl: 60 }).catch(() => {});
  return m;
}
export const forgetMember = (chatId, userId) => cache.delete(mk(chatId, userId)).catch(() => {});
export const isTgAdmin = (m) => m?.status === 'creator' || m?.status === 'administrator';
export const memberCan = (m, right) => m?.status === 'creator' || (m?.status === 'administrator' && m[right] === true);

export async function roleOf(chatId, userId, opts) {
  const m = await member(chatId, userId, opts);
  if (m?.status === 'creator') return { role: 'owner', member: m };
  if (m?.status !== 'administrator') return { role: 'none', member: m };
  const r = await one(sql`SELECT role FROM community_admins WHERE chat_id = ${chatId} AND user_id = ${userId}`);
  return { role: r?.role ?? 'admin', member: m };
}

/** Возвращает { c, role, member } либо бросает AppError. right — право Telegram у инициатора. */
export async function authorize(chatId, userId, cap, { right = null, fresh = false, allowInactive = false } = {}) {
  if (!Number.isInteger(chatId)) throw new AppError('bad_input');
  const c = await getCommunity(chatId);
  if (!c) throw new AppError('no_community');
  const { role, member: m } = await roleOf(chatId, userId, { fresh });
  // Чужое и несуществующее сообщество неотличимы снаружи.
  if (role === 'none') throw new AppError('no_community');
  if (RANK[role] < RANK[CAPS[cap]]) throw new AppError('no_access');
  if (right && !memberCan(m, right)) throw new AppError('user_right', { right });
  if (c.status === 'suspended') throw new AppError('suspended');
  if (c.status === 'left' && !allowInactive) throw new AppError('bot_left');
  return { c, role, member: m };
}
export const requireBotRight = (c, right) => { if (c.botRights?.[right] !== true) throw new AppError('bot_right', { right }); };

/** Обновляет список администраторов по данным Telegram. */
export async function syncAdmins(chatId) {
  const r = await tryApi('getChatAdministrators', { chat_id: chatId });
  if (!r.ok) return null;
  const humans = r.result.filter((a) => !a.user.is_bot); const t = now();
  for (const a of humans) {
    await run(sql`INSERT INTO community_admins (chat_id, user_id, tg_status, updated_at) VALUES (${chatId}, ${a.user.id}, ${a.status}, ${t})
      ON CONFLICT(chat_id, user_id) DO UPDATE SET tg_status = excluded.tg_status, updated_at = excluded.updated_at`);
    await run(sql`INSERT INTO known_members (chat_id, user_id, first_name, username, status) VALUES (${chatId}, ${a.user.id}, ${a.user.first_name}, ${a.user.username ?? null}, 'member')
      ON CONFLICT(chat_id, user_id) DO UPDATE SET first_name = excluded.first_name, username = excluded.username, status = 'member'`);
  }
  await run(sql`DELETE FROM community_admins WHERE chat_id = ${chatId} AND updated_at < ${t}`);
  const owner = humans.find((a) => a.status === 'creator');
  if (owner) await run(sql`UPDATE communities SET owner_id = ${owner.user.id} WHERE chat_id = ${chatId}`);
  return humans;
}
export async function setRole(chatId, targetId, role) {
  if (!['admin', 'moderator'].includes(role)) throw new AppError('bad_value');
  const m = await member(chatId, targetId, { fresh: true });
  if (m?.status !== 'administrator') throw new AppError('role_needs_admin');
  await run(sql`INSERT INTO community_admins (chat_id, user_id, tg_status, role, updated_at) VALUES (${chatId}, ${targetId}, 'administrator', ${role}, ${now()})
    ON CONFLICT(chat_id, user_id) DO UPDATE SET role = excluded.role`);
}
export const adminsOf = (chatId) => all(sql`SELECT a.user_id, a.tg_status, a.role, m.first_name, m.username, u.started, u.lang
  FROM community_admins a LEFT JOIN known_members m ON m.chat_id = a.chat_id AND m.user_id = a.user_id
  LEFT JOIN users u ON u.id = a.user_id WHERE a.chat_id = ${chatId} ORDER BY a.tg_status DESC, a.user_id LIMIT 60`);
/** Сообщества, где пользователь — администратор (по последним данным; доступ проверяет authorize). */
export const communitiesOf = (userId) => all(sql`SELECT c.chat_id, c.title, c.type, c.status, c.username, a.tg_status, a.role
  FROM community_admins a JOIN communities c ON c.chat_id = a.chat_id
  WHERE a.user_id = ${userId} ORDER BY c.status = 'active' DESC, c.title LIMIT 100`);
