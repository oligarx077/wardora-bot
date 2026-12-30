// Команды модерации в группах. Права инициатора и бота проверяются перед каждым действием.
import { one, run, sql } from '../utilities/sqlx.js';
import { now, fmt, parseDuration, humanDuration } from '../utilities/time.js';
import { esc, cut } from '../utilities/text.js';
import { mod, addEntry, dropCache } from '../core/community.js';
import { authorize, member, requireBotRight } from '../core/access.js';
import { AppError } from '../core/errors.js';
import { audit } from '../core/audit.js';
import { tryApi, send } from '../core/telegram.js';
import { platform } from '../core/platform.js';
import { lockedPermissions } from '../core/lifecycle.js';
import { t, plain, units } from '../localization/index.js';
import { overview, period } from '../analytics/stats.js';
import { statsText } from '../analytics/report.js';
import { mute, unmute, ban, unban, kick, warn, unwarn, warnCount, deleteNow, cleanBy, setSenderChatBan, NO_PERMISSIONS } from './sanctions.js';
import { draftReport, CATEGORIES } from './reports.js';
import { expireReply } from './cleaner.js';

/** /cmd@bot аргументы → { name, args } либо null, если команда адресована другому боту. */
export function parseCommand(text, botUsername) {
  const r = String(text ?? '').match(/^\/([a-z0-9_]{1,32})(?:@([a-z0-9_]+))?(?:\s+([\s\S]*))?$/i);
  if (!r || (r[2] && botUsername && r[2].toLowerCase() !== botUsername.toLowerCase())) return null;
  return { name: r[1].toLowerCase(), args: (r[3] ?? '').trim() };
}

/** Цель: ответ на сообщение, text_mention, User ID или известный боту @username. */
async function resolveTarget(c, m, args) {
  const rep = m.reply_to_message;
  if (rep && !rep.forum_topic_created) {
    if (rep.sender_chat && rep.sender_chat.id !== c.id) return { senderChat: rep.sender_chat, rest: args };
    if (rep.sender_chat) throw new AppError('target_admin');
    if (rep.from) return { id: rep.from.id, name: rep.from.first_name, rest: args };
  }
  const tm = (m.entities ?? []).find((e) => e.type === 'text_mention');
  if (tm) return { id: tm.user.id, name: tm.user.first_name, rest: m.text.slice(tm.offset + tm.length).trim() };
  const [first = '', ...rest] = args.split(/\s+/);
  if (/^\d{5,16}$/.test(first)) return { id: Number(first), name: first, rest: rest.join(' ') };
  if (/^@[a-z][a-z0-9_]{3,31}$/i.test(first)) {
    const r = await one(sql`SELECT user_id, first_name FROM known_members WHERE chat_id = ${c.id} AND username = ${first.slice(1).toLowerCase()} ORDER BY last_seen DESC LIMIT 1`);
    if (!r) throw new AppError('username_unknown');
    return { id: r.user_id, name: r.first_name, rest: rest.join(' ') };
  }
  throw new AppError('need_target');
}
/** «10m причина» → { seconds, reason }. */
function duration(rest) {
  const [first = '', ...tail] = rest.split(/\s+/); const s = parseDuration(first);
  return s ? { seconds: s, reason: tail.join(' ') || null } : { seconds: null, reason: rest || null };
}
const link = (x) => ({ html: `<a href="tg://user?id=${x.id}">${esc(x.name || x.id)}</a>` });
const RESTRICT = { right: 'can_restrict_members', fresh: true }; const DELETE = { right: 'can_delete_messages', fresh: true }; const PIN = { right: 'can_pin_messages', fresh: true };

const HANDLERS = {
  async ban({ c, m, args, by, L }) {
    await authorize(c.id, by, 'moderate', RESTRICT);
    const x = await resolveTarget(c, m, args); const d = duration(x.rest); const reason = cut(d.reason, 300);
    if (x.senderChat) { await setSenderChatBan(c, x.senderChat.id, true, { by, reason }); return t(L, 'c.ban', { user: x.senderChat.title, time: '', reason: '' }); }
    const until = await ban(c, x.id, d.seconds ?? 0, { by, reason });
    return t(L, 'c.ban', { user: link(x), time: humanDuration(until ? d.seconds : 0, units(L)) }) + why(L, reason);
  },
  async unban({ c, m, args, by, L }) {
    await authorize(c.id, by, 'moderate', RESTRICT);
    const x = await resolveTarget(c, m, args);
    if (x.senderChat) await setSenderChatBan(c, x.senderChat.id, false, { by }); else await unban(c, x.id, { by });
    return t(L, 'c.unban', { user: x.senderChat ? x.senderChat.title : link(x) });
  },
  async kick({ c, m, args, by, L }) {
    await authorize(c.id, by, 'moderate', RESTRICT);
    const x = await userTarget(c, m, args); const reason = cut(x.rest, 300) || null;
    await kick(c, x.id, { by, reason });
    return t(L, 'c.kick', { user: link(x) }) + why(L, reason);
  },
  async mute({ c, m, args, by, L }) {
    await authorize(c.id, by, 'moderate', RESTRICT);
    const x = await userTarget(c, m, args); const d = duration(x.rest); const reason = d.reason ? cut(d.reason, 300) : null;
    const seconds = d.seconds ?? mod(c, 'moderation').cfg.mute_default * 60;
    await mute(c, x.id, seconds, { by, reason });
    return t(L, 'c.mute', { user: link(x), time: humanDuration(seconds, units(L)) }) + why(L, reason);
  },
  async unmute({ c, m, args, by, L }) {
    await authorize(c.id, by, 'moderate', RESTRICT);
    const x = await userTarget(c, m, args);
    await unmute(c, x.id, { by, force: /^force$/i.test(x.rest) });
    return t(L, 'c.unmute', { user: link(x) });
  },
  async warn({ c, m, args, by, L }) {
    await authorize(c.id, by, 'moderate', RESTRICT);
    const x = await userTarget(c, m, args); const reason = cut(x.rest, 300) || null;
    const w = await warn(c, x.id, { by, reason, sourceKey: `cmd:${c.id}:${m.message_id}` });
    return t(L, 'c.warn', { user: link(x), count: w.count, limit: w.limit }) + why(L, reason) + (w.action ? `\n${t(L, 'c.warn_action', { action: plain(L, `o.${w.action}`) })}` : '');
  },
  async unwarn({ c, m, args, by, L }) {
    await authorize(c.id, by, 'moderate', RESTRICT);
    const x = await userTarget(c, m, args); const n = await unwarn(c, x.id, { by });
    return t(L, n ? 'c.unwarn' : 'c.no_warns', { user: link(x), count: await warnCount(c.id, x.id) });
  },
  async resetwarns({ c, m, args, by, L }) {
    await authorize(c.id, by, 'moderate', RESTRICT);
    const x = await userTarget(c, m, args); const n = await unwarn(c, x.id, { by, all: true });
    return t(L, n ? 'c.resetwarns' : 'c.no_warns', { user: link(x) });
  },
  async warns({ c, m, args, by, L }) {
    // Свои предупреждения видит каждый, чужие — модератор.
    const own = !args && !m.reply_to_message; const x = own ? { id: by, name: m.from.first_name } : await userTarget(c, m, args);
    if (x.id !== by) await authorize(c.id, by, 'view');
    return t(L, 'c.warns', { user: link(x), count: await warnCount(c.id, x.id), limit: mod(c, 'moderation').cfg.warn_limit });
  },
  async del({ c, m, by }) {
    await authorize(c.id, by, 'moderate', DELETE); requireBotRight(c, 'can_delete_messages');
    if (!m.reply_to_message) throw new AppError('need_reply');
    if (!(await deleteNow(c.id, [m.reply_to_message.message_id, m.message_id]))) throw new AppError('delete_failed');
    await audit(c.id, { op: 'delete', actor: by, target: String(m.reply_to_message.from?.id ?? '') });
    return null;
  },
  async purge({ c, m, args, by, L }) {
    await authorize(c.id, by, 'moderate', DELETE); requireBotRight(c, 'can_delete_messages');
    const [filter, num] = args.toLowerCase().split(/\s+/);
    if (['user', 'link', 'forward', 'media', 'sticker'].includes(filter)) {
      const x = filter === 'user' ? await userTarget(c, m, args.split(/\s+/).slice(1).join(' ')) : null;
      return t(L, 'c.purged', { n: await cleanBy(c, filter, { userId: x?.id, limit: Number(num) || 500, by }) });
    }
    if (!m.reply_to_message) throw new AppError('need_reply');
    const from = m.reply_to_message.message_id; const count = m.message_id - from + 1;
    if (count > 1000) throw new AppError('purge_limit');
    if (m.date - m.reply_to_message.date > 47 * 3600) throw new AppError('too_old');
    const n = await deleteNow(c.id, Array.from({ length: count }, (_, i) => from + i));
    if (!n) throw new AppError('delete_failed');
    await audit(c.id, { op: 'clean', actor: by, target: 'range', result: String(n) });
    return t(L, 'c.purged', { n });
  },
  async info({ c, m, args, by, L }) {
    const x = args || m.reply_to_message ? await userTarget(c, m, args) : { id: by, name: m.from.first_name };
    if (x.id !== by) await authorize(c.id, by, 'view');
    const tg = await member(c.id, x.id, { fresh: true });
    if (!tg) throw new AppError('user_unknown');
    const k = await one(sql`SELECT joined_at, last_seen FROM known_members WHERE chat_id = ${c.id} AND user_id = ${x.id}`);
    return t(L, 'c.info', { user: link({ id: x.id, name: tg.first_name }), id: x.id, username: tg.username ? `@${tg.username}` : '—', status: plain(L, `st.${tg.status}`),
      joined: k?.joined_at ? fmt(k.joined_at, c.tz) : plain(L, 'unknown'), seen: k?.last_seen ? fmt(k.last_seen, c.tz) : plain(L, 'unknown'), warns: await warnCount(c.id, x.id) });
  },
  async report({ c, m, by, L }) {
    const id = await draftReport(c, by, m.reply_to_message);
    return { text: t(L, 'rep.choose'), extra: { reply_markup: { inline_keyboard: [CATEGORIES.slice(0, 3), CATEGORIES.slice(3)].map((row) => row.map((k) => ({ text: plain(L, `cat.${k}`), callback_data: `rc:${id}:${k}` }))) } } };
  },
  async rules({ c, L }) {
    const { on, cfg } = mod(c, 'rules');
    if (!on) throw new AppError('module_off');
    return { text: cfg.text || t(L, 'def.rules'), extra: cfg.ack ? { reply_markup: { inline_keyboard: [[{ text: plain(L, 'b.ack'), callback_data: `rk:${c.id}` }]] } } : {} };
  },
  async pin({ c, m, args, by, L }) {
    await authorize(c.id, by, 'moderate', PIN); requireBotRight(c, 'can_pin_messages');
    if (!m.reply_to_message) throw new AppError('need_reply');
    ok(await tryApi('pinChatMessage', { chat_id: c.id, message_id: m.reply_to_message.message_id, disable_notification: args !== 'loud' }));
    await audit(c.id, { op: 'pin', actor: by, target: String(m.reply_to_message.message_id) });
    return t(L, 'c.pin');
  },
  async unpin({ c, m, by, L }) {
    await authorize(c.id, by, 'moderate', PIN); requireBotRight(c, 'can_pin_messages');
    ok(await tryApi('unpinChatMessage', { chat_id: c.id, ...(m.reply_to_message ? { message_id: m.reply_to_message.message_id } : {}) }));
    await audit(c.id, { op: 'unpin', actor: by });
    return t(L, 'c.unpin');
  },
  async lock({ c, args, by, L }) {
    await authorize(c.id, by, 'settings', RESTRICT);
    const s = parseDuration(args); await lockChat(c, by, s);
    return t(L, 'c.lock', { time: humanDuration(s, units(L)) });
  },
  async unlock({ c, by, L }) { await authorize(c.id, by, 'settings', RESTRICT); await unlockChat(c, by); return t(L, 'c.unlock'); },
  async stats({ c, by, L }) {
    await authorize(c.id, by, 'stats');
    const n = await tryApi('getChatMemberCount', { chat_id: c.id });
    return statsText(c, await overview(c, period('7d', c.tz), { members: n.ok ? n.result : null }), L, '7d');
  },
  async adpermit({ c, m, args, by, L }) {
    await authorize(c.id, by, 'lists');
    const x = await userTarget(c, m, args); const s = parseDuration(x.rest) ?? 86400;
    await addEntry(c.id, 'ad_permit', x.id, { by, expiresAt: now() + s });
    await audit(c.id, { op: 'list', actor: by, target: String(x.id), reason: 'ad_permit' });
    return t(L, 'c.adpermit', { user: link(x), time: humanDuration(s, units(L)) });
  },
  async settings({ c, by, L }) {
    await authorize(c.id, by, 'view'); const p = await platform();
    return { text: t(L, 'c.settings'), extra: { reply_markup: { inline_keyboard: [[{ text: plain(L, 'b.open_settings'), url: `https://t.me/${p.bot_username}?start=c_${String(c.id).slice(1)}` }]] } } };
  },
  help: async ({ L }) => t(L, 'help.group'),
  // Telegram сам отправляет /start@bot при добавлении по ссылке startgroup — в группе не отвечаем.
  start: async () => null,
};
const ok = (r) => { if (!r.ok) throw new AppError(r.code === 429 ? 'flood' : 'tg_error', { text: r.error }); };
const why = (L, reason) => (reason ? `\n${t(L, 'reason')}: ${esc(reason)}` : '');
async function userTarget(c, m, args) { const x = await resolveTarget(c, m, args); if (x.senderChat) throw new AppError('channel_target'); return x; }
export const GROUP_COMMANDS = Object.keys(HANDLERS);

/** /lock: запоминает права участников; повторный вызов не затирает сохранённое. */
export async function lockChat(c, by, seconds = null) {
  requireBotRight(c, 'can_restrict_members');
  const full = await tryApi('getChat', { chat_id: c.id }); ok(full);
  const r = await run(sql`UPDATE communities SET locked_permissions = ${JSON.stringify(full.result.permissions ?? {})}, unlock_at = ${seconds ? now() + seconds : null} WHERE chat_id = ${c.id} AND locked_permissions IS NULL`);
  if (!r.rowsAffected) throw new AppError('already_locked');
  const x = await tryApi('setChatPermissions', { chat_id: c.id, permissions: NO_PERMISSIONS, use_independent_chat_permissions: true });
  if (!x.ok && !x.queued) { await run(sql`UPDATE communities SET locked_permissions = NULL, unlock_at = NULL WHERE chat_id = ${c.id}`); ok(x); }
  await dropCache(c.id); await audit(c.id, { op: 'lock', actor: by });
}
export async function unlockChat(c, by = null) {
  const saved = await lockedPermissions(c.id);
  if (!saved) throw new AppError('not_locked');
  const x = await tryApi('setChatPermissions', { chat_id: c.id, permissions: saved, use_independent_chat_permissions: true });
  if (!x.ok && !x.queued) ok(x);
  await run(sql`UPDATE communities SET locked_permissions = NULL, unlock_at = NULL WHERE chat_id = ${c.id}`);
  await dropCache(c.id); await audit(c.id, { op: 'unlock', actor: by });
}

/** Выполняет команду. false — команда не относится к боту. */
export async function runCommand(c, m, cmd) {
  const fn = Object.hasOwn(HANDLERS, cmd.name) ? HANDLERS[cmd.name] : null;
  if (!fn) return false;
  const L = c.lang; let out;
  try {
    // Анонимный администратор: Telegram не сообщает, кто он, — права проверить нельзя.
    if (m.sender_chat && !['help', 'rules', 'start'].includes(cmd.name)) throw new AppError('anonymous');
    out = await fn({ c, m, args: cmd.args, by: m.from.id, L });
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    // Обычным участникам не отвечаем на чужие административные команды.
    if (['no_community', 'no_access'].includes(e.code)) return true;
    out = `⚠️ ${esc(plain(L, `e.${e.code}`, e.params))}`;
  }
  if (out) {
    const { text, extra = {} } = typeof out === 'string' ? { text: out } : out;
    const r = await send(c.id, text, { ...extra, disable_notification: true, ...(m.is_topic_message ? { message_thread_id: m.message_thread_id } : {}) });
    await expireReply(c, r);
  }
  return true;
}
