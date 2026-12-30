// Вступления, выходы, рейды, приветствия и заявки.
import { cache, kv } from 'sdk';
import { run, sql } from '../utilities/sqlx.js';
import { now } from '../utilities/time.js';
import { esc } from '../utilities/text.js';
import { mod, lists, hasRight } from '../core/community.js';
import { tryApi, send, sendMedia } from '../core/telegram.js';
import { AppError } from '../core/errors.js';
import { audit } from '../core/audit.js';
import { notifyAdmins } from '../core/lifecycle.js';
import { bump } from '../analytics/stats.js';
import { t, plain } from '../localization/index.js';
import { renderTemplate, templateMarkup } from '../publishing/templates.js';
import { startCaptcha } from './captcha.js';
import { mute, kick, ban, scheduleDelete } from './sanctions.js';

const quietly = async (c, fn) => { try { return await fn(); } catch (e) { if (!(e instanceof AppError)) throw e; await audit(c.id, { op: 'error', result: e.params.text || e.code }); return null; } };
export const raidActive = (chatId) => kv.get(`raid:${chatId}`);

async function checkRaid(c) {
  const { on, cfg } = mod(c, 'antiraid');
  if (!on) return false;
  const n = await cache.incr(`raid:${c.id}:${Math.floor(now() / cfg.window)}`, 1, { ttl: cfg.window * 2 }).catch(() => 0);
  if (n >= cfg.joins && (await kv.add(`raid:${c.id}`, { at: now() }, { ttl: cfg.duration * 60 }))) {
    await audit(c.id, { op: 'raid_on', result: `${n}/${cfg.window}s` });
    if (cfg.notify) await notifyAdmins(c, t(c.notifyLang, 'n.raid', { chat: c.title, n, sec: cfg.window, min: cfg.duration }));
    return true;
  }
  return !!(await raidActive(c.id));
}

/** Приветствие по шаблону. preview = true — отправка администратору без счётчиков. */
export async function sendWelcome(c, user, { to = c.id, kind = 'welcome' } = {}) {
  const { cfg } = mod(c, 'welcome'); const lang = c.lang;
  const tpl = kind === 'welcome' ? cfg.text || t(lang, 'def.welcome') : cfg.farewell_text || t(lang, 'def.farewell');
  const count = tpl.includes('{member_count}') ? (await tryApi('getChatMemberCount', { chat_id: c.id })).result ?? null : null;
  const text = renderTemplate(tpl, { user, chatTitle: c.title, memberCount: count, tz: c.tz });
  const extra = kind === 'welcome' ? templateMarkup(cfg.buttons, cfg.rules_button && mod(c, 'rules').on ? [[{ text: plain(lang, 'b.rules'), callback_data: `ru:${c.id}` }]] : []) : {};
  const r = kind === 'welcome' && cfg.media ? await sendMedia(to, cfg.media, text, extra) : await send(to, text, extra);
  if (r.ok && to === c.id && cfg.delete_after) await scheduleDelete(c.id, r.result.message_id, cfg.delete_after);
  return r;
}
export const welcome = async (c, user) => { if (mod(c, 'welcome').on) await sendWelcome(c, user); };

/** Вступление. Событие приходит дважды (chat_member и служебное сообщение) — обрабатываем один раз. */
export async function onJoin(c, user, ts) {
  if (!(await cache.add(`join:${c.id}:${user.id}`, 1, { ttl: 15 }).catch(() => true))) return;
  await run(sql`INSERT INTO known_members (chat_id, user_id, first_name, username, status, joined_at, left_at)
    VALUES (${c.id}, ${user.id}, ${(user.first_name ?? '').slice(0, 64)}, ${user.username?.toLowerCase() ?? null}, 'member', ${ts}, NULL)
    ON CONFLICT(chat_id, user_id) DO UPDATE SET first_name = excluded.first_name, username = excluded.username, status = 'member', joined_at = excluded.joined_at, left_at = NULL`);
  await bump(c, 'joins', 1, ts);
  if (user.is_bot || c.type === 'channel' || c.status !== 'active') return;
  const canRestrict = hasRight(c, 'can_restrict_members'); const ls = await lists(c.id);
  if (ls.blocked_user.has(String(user.id)) && canRestrict) { await quietly(c, () => ban(c, user.id, 0, { reason: 'blacklist', source: 'auto' })); return; }
  if (ls.trusted_user.has(String(user.id))) { await welcome(c, user); return; }
  const raid = await checkRaid(c); const { on, cfg } = mod(c, 'antiraid');
  if (raid && canRestrict) {
    if (cfg.action === 'kick') { await quietly(c, () => kick(c, user.id, { reason: 'raid' })); return; }
    if (c.type === 'supergroup') { await quietly(c, () => mute(c, user.id, cfg.mute_minutes * 60, { reason: 'raid', source: 'raid' })); return; }
  }
  if (mod(c, 'captcha').on && canRestrict) { if (await quietly(c, () => startCaptcha(c, user))) return; }
  else if (on && cfg.newbie_mute && canRestrict && c.type === 'supergroup') await quietly(c, () => mute(c, user.id, cfg.newbie_mute * 60, { reason: 'newbie', source: 'auto' }));
  await welcome(c, user);
}

export async function onLeave(c, user, ts, { removed = false } = {}) {
  if (!(await cache.add(`leave:${c.id}:${user.id}`, 1, { ttl: 15 }).catch(() => true))) return;
  await run(sql`UPDATE known_members SET status = ${removed ? 'kicked' : 'left'}, left_at = ${ts} WHERE chat_id = ${c.id} AND user_id = ${user.id}`);
  await run(sql`UPDATE captcha_sessions SET status = 'cancelled' WHERE chat_id = ${c.id} AND user_id = ${user.id} AND scope = 'join' AND status = 'pending'`);
  await bump(c, 'leaves', 1, ts);
  const w = mod(c, 'welcome');
  if (!user.is_bot && !removed && w.on && w.cfg.farewell && c.type !== 'channel') await sendWelcome(c, user, { kind: 'farewell' });
}

export async function onJoinRequest(c, req) {
  const { on, cfg } = mod(c, 'joinreq');
  if (!on || !hasRight(c, 'can_invite_users')) return;
  const u = req.from; const ls = await lists(c.id);
  if (ls.blocked_user.has(String(u.id))) { await tryApi('declineChatJoinRequest', { chat_id: c.id, user_id: u.id }); await audit(c.id, { op: 'join_declined', target: String(u.id), reason: 'blacklist' }); return; }
  if (cfg.mode === 'captcha') { await startCaptcha(c, u, { scope: 'request', privateChatId: req.user_chat_id }); return; }
  // Во время рейда автоприём приостанавливается: решение за администратором.
  if (cfg.mode === 'auto' && !(await checkRaid(c))) {
    const r = await tryApi('approveChatJoinRequest', { chat_id: c.id, user_id: u.id });
    await audit(c.id, { op: 'join_approved', target: String(u.id), reason: 'auto', result: r.ok ? 'ok' : r.error }); return;
  }
  if (cfg.notify) {
    const l = c.notifyLang;
    await notifyAdmins(c, `${t(l, 'n.request', { chat: c.title, user: { html: `<a href="tg://user?id=${u.id}">${esc(u.first_name)}</a>` }, id: u.id })}${req.bio ? `\n<i>${esc(req.bio.slice(0, 200))}</i>` : ''}`, {
      reply_markup: { inline_keyboard: [[{ text: plain(l, 'b.approve'), callback_data: `jr:${c.id}:${u.id}:1` }, { text: plain(l, 'b.decline'), callback_data: `jr:${c.id}:${u.id}:0` }]] },
    });
  }
}
