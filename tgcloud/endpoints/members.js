// Участники, известные боту (Bot API не отдаёт полный список), предупреждения и ограничения.
import { endpoint } from '../lib/core/runtime.js';
import { authorize, member } from '../lib/core/access.js';
import { AppError } from '../lib/core/errors.js';
import { mod } from '../lib/core/community.js';
import { all, sql } from '../lib/utilities/sqlx.js';
import { now } from '../lib/utilities/time.js';
import { mute, unmute, ban, unban, kick, warn, unwarn, warnCount } from '../lib/moderation/sanctions.js';

const DO = {
  warn: (c, x, by) => warn(c, x.userId, { by, reason: x.reason }), unwarn: (c, x, by) => unwarn(c, x.userId, { by }), resetwarns: (c, x, by) => unwarn(c, x.userId, { by, all: true }),
  mute: (c, x, by) => mute(c, x.userId, x.seconds ?? mod(c, 'moderation').cfg.mute_default * 60, { by, reason: x.reason }), unmute: (c, x, by) => unmute(c, x.userId, { by, force: x.force === true }),
  kick: (c, x, by) => kick(c, x.userId, { by, reason: x.reason }), ban: (c, x, by) => ban(c, x.userId, x.seconds ?? 0, { by, reason: x.reason }), unban: (c, x, by) => unban(c, x.userId, { by }),
};
export default endpoint('members', async (x, { user }) => {
  if (x.action) {
    if (!Object.hasOwn(DO, x.action) || !Number.isSafeInteger(x.userId) || x.userId <= 0) throw new AppError('bad_input');
    if (x.seconds !== undefined && !(Number.isInteger(x.seconds) && x.seconds >= 0 && x.seconds <= 366 * 86400)) throw new AppError('bad_value');
    const { c } = await authorize(x.chatId, user.id, 'moderate', { right: 'can_restrict_members', fresh: true });
    await DO[x.action](c, { ...x, reason: x.reason ? String(x.reason).slice(0, 300) : null }, user.id);
  }
  const { c } = await authorize(x.chatId, user.id, 'view');
  if (x.view === 'card') {
    const m = await member(c.id, x.userId, { fresh: true });
    return { status: m?.status ?? null, until: m?.until_date ?? null, warns: await warnCount(c.id, x.userId),
      warnings: await all(sql`SELECT id, reason, issued_by, created_at, expires_at, revoked_at FROM warnings WHERE chat_id = ${c.id} AND user_id = ${x.userId} ORDER BY id DESC LIMIT 20`) };
  }
  if (x.view === 'warnings') return { items: await all(sql`SELECT w.user_id, count(*) AS warns, max(w.created_at) AS last, m.first_name, m.username FROM warnings w LEFT JOIN known_members m ON m.chat_id = w.chat_id AND m.user_id = w.user_id
    WHERE w.chat_id = ${c.id} AND w.revoked_at IS NULL AND (w.expires_at IS NULL OR w.expires_at > ${now()}) GROUP BY w.user_id ORDER BY last DESC LIMIT 100`) };
  if (x.view === 'restrictions') return { items: await all(sql`SELECT r.id, r.user_id, r.kind, r.source, r.until, r.reason, r.issued_by, r.created_at, m.first_name, m.username FROM restrictions r LEFT JOIN known_members m ON m.chat_id = r.chat_id AND m.user_id = r.user_id
    WHERE r.chat_id = ${c.id} AND r.active = 1 AND (r.until IS NULL OR r.until > ${now()}) ORDER BY r.id DESC LIMIT 100`) };
  const q = String(x.q ?? '').trim().replace(/^@/, '').toLowerCase().slice(0, 40); const like = `%${q.replace(/[%_\\]/g, '')}%`; const id = /^\d+$/.test(q) ? Number(q) : 0;
  return { items: await all(sql`SELECT user_id, first_name, username, status, joined_at, last_seen, rules_ack_at FROM known_members WHERE chat_id = ${c.id} AND (${q} = '' OR user_id = ${id} OR username LIKE ${like} OR first_name LIKE ${like}) ORDER BY last_seen DESC LIMIT 50`) };
});
