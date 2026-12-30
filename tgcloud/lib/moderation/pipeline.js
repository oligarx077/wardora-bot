// Конвейер проверки сообщения: фильтр контента → флуд → риск → санкция.
import { cache, kv } from 'sdk';
import { one, claim, sql } from '../utilities/sqlx.js';
import { now } from '../utilities/time.js';
import { hash, esc } from '../utilities/text.js';
import { mod, lists, hasRight } from '../core/community.js';
import { member, isTgAdmin } from '../core/access.js';
import { audit } from '../core/audit.js';
import { AppError, logError } from '../core/errors.js';
import { send } from '../core/telegram.js';
import { platform } from '../core/platform.js';
import { bump } from '../analytics/stats.js';
import { t, units } from '../localization/index.js';
import { humanDuration } from '../utilities/time.js';
import { skeleton } from './normalize.js';
import { spamSignals, adSignals, riskOf, decide } from './detect.js';
import { warn, punish, deleteNow, scheduleDelete, ban, setSenderChatBan } from './sanctions.js';

const mention = (u) => ({ html: `<a href="tg://user?id=${u.id}">${esc(u.first_name || u.id)}</a>` });
/** Уведомление о нарушении с автоудалением. Не чаще одного в 10 с на участника. */
export async function notice(c, key, user, vars = {}, thread = null) {
  const { cfg } = mod(c, 'moderation');
  if (!cfg.notify || !(await cache.add(`ntc:${c.id}:${user.id}`, 1, { ttl: 10 }).catch(() => true))) return;
  const r = await send(c.id, t(c.notifyLang, key, { user: mention(user), ...vars }), { disable_notification: true, ...(thread ? { message_thread_id: thread } : {}) });
  if (r.ok && cfg.notify_delete) await scheduleDelete(c.id, r.result.message_id, cfg.notify_delete);
}
export const reasonText = (lang, signals) => signals.map((s) => t(lang, `rule.${s.rule}`)).filter((x, i, l) => l.indexOf(x) === i).join(', ');

async function joinedRecently(c, userId, hours) {
  if (!hours) return false;
  const r = await one(sql`SELECT joined_at FROM known_members WHERE chat_id = ${c.id} AND user_id = ${userId}`);
  return !!r?.joined_at && r.joined_at > now() - hours * 3600;
}

/** Счётчики повторов: один участник, несколько участников, медиа по file_unique_id. */
async function repeats(c, m, a, cfg) {
  const ttl = cfg.dup_minutes * 60; const out = { dup: 0, mass: 0, media: 0 };
  const skel = a.text ? skeleton(a.text).trim() : ''; const uid = m.from?.id ?? 0;
  try {
    if (skel.length >= 12) {
      const h = hash(skel);
      out.dup = await cache.incr(`dup:${c.id}:${uid}:${h}`, 1, { ttl });
      if (out.dup === 1) out.mass = await cache.incr(`mass:${c.id}:${h}`, 1, { ttl });
      else out.mass = (await cache.get(`mass:${c.id}:${h}`)) ?? 0;
    }
    if (a.file && a.type !== 'sticker' && a.type !== 'animation') out.media = await cache.incr(`med:${c.id}:${uid}:${a.file.file_unique_id}`, 1, { ttl });
  } catch (e) { await logError('cache', e, c.id); }
  return out;
}

/** Флуд: счётчики в фиксированных окнах. Возвращает имя превышенного правила. */
async function flood(c, m, a, cfg) {
  const slot = Math.floor(m.date / cfg.window); const ttl = cfg.window * 2; const uid = m.from.id;
  // Альбом — одно действие пользователя: считаем только первый элемент.
  if (m.media_group_id && !(await cache.add(`alb:${c.id}:${m.media_group_id}`, 1, { ttl: 60 }))) return null;
  const media = ['photo', 'video', 'document', 'audio'].includes(a.type); const voice = ['voice', 'video_note'].includes(a.type);
  const checks = [['messages', 1, cfg.messages], ['sticker', a.type === 'sticker' ? 1 : 0, cfg.sticker], ['animation', a.type === 'animation' ? 1 : 0, cfg.animation],
    ['media', media ? 1 : 0, cfg.media], ['voice', voice ? 1 : 0, cfg.voice], ['mentions', a.mentions.length, cfg.mentions], ['links', a.links.length, cfg.links]];
  const same = a.text ? hash(skeleton(a.text)) : a.file?.file_unique_id;
  let hit = null;
  for (const [name, n, limit] of checks) if (n && (await cache.incr(`fl:${c.id}:${uid}:${name}:${slot}`, n, { ttl })) > limit) hit ??= name;
  if (same && (await cache.incr(`fl:${c.id}:${uid}:s${same}:${slot}`, 1, { ttl })) > cfg.same) hit ??= 'same';
  return hit ? { rule: hit, slot } : null;
}
/** Лестница: 1 предупреждение → 2 удаление → 3 ограничение → 4 длительное → N блокировка (если включена). */
export function floodStep(strikes, cfg) {
  if (cfg.ban_enabled && strikes >= cfg.ban_after) return 'ban';
  return strikes >= 4 ? 'mute_2' : strikes === 3 ? 'mute_1' : strikes === 2 ? 'delete' : 'warn';
}

async function contentRule(c, m, a) {
  const { on, cfg } = mod(c, 'content');
  if (!on) return null;
  const kinds = [a.type];
  if (a.links.length) kinds.push('link');
  if (a.forwarded) kinds.push('forward');
  if (m.sender_chat && m.sender_chat.id !== c.id) kinds.push('channel');
  if (m.via_bot) kinds.push('inline_bot');
  const denied = kinds.find((k) => cfg[`allow_${k}`] === false);
  if (denied) return { kind: denied, newbie: false, warn: cfg.warn };
  if (m.from && cfg.newbie_hours && kinds.some((k) => cfg.newbie_block.includes(k)) && (await joinedRecently(c, m.from.id, cfg.newbie_hours))) {
    return { kind: kinds.find((k) => cfg.newbie_block.includes(k)), newbie: true, warn: false };
  }
  return null;
}

/** true — сообщение удалено или передано на удаление, дальнейшая обработка не нужна. */
export async function moderate(c, m, a, { edited = false } = {}) {
  const base = mod(c, 'moderation').cfg; const u = m.from; const foreignChat = m.sender_chat && m.sender_chat.id !== c.id;
  if (m.is_automatic_forward || (m.sender_chat && m.sender_chat.id === c.id) || m.sender_chat?.id === c.linkedChatId) return false; // связанный канал и анонимный администратор
  if (!u) return false;
  const ls = await lists(c.id);
  if (!foreignChat && ls.trusted_user.has(String(u.id))) return false;
  const active = ['antispam', 'antiads', 'antiflood', 'content'].some((id) => mod(c, id).on);
  if (!active && !ls.blocked_user.size) return false;
  // Быстрая проверка по таблице администраторов; перед самим действием статус подтверждает Telegram.
  const exempt = !foreignChat && base.exempt_admins;
  if (exempt && (await one(sql`SELECT 1 AS x FROM community_admins WHERE chat_id = ${c.id} AND user_id = ${u.id}`))) return false;
  const isAdmin = async () => exempt && isTgAdmin(await member(c.id, u.id));

  const observe = base.observe; const canDelete = hasRight(c, 'can_delete_messages');
  const remove = async () => { if (canDelete && (await deleteNow(c.id, [m.message_id]))) { await bump(c, 'deleted'); return true; } return false; };
  // Один ключ на сообщение (или альбом): повторная доставка и правка не наказываются дважды.
  const eventKey = `v:${c.id}:${m.media_group_id ? `g${m.media_group_id}` : m.message_id}`;
  const thread = m.is_topic_message ? m.message_thread_id : null;
  const guard = async (fn) => {
    try { return await fn(); } catch (e) {
      if (!(e instanceof AppError)) throw e;
      await audit(c.id, { op: 'error', target: String(u.id), result: e.params.text || e.code });
      return null;
    }
  };

  if (!foreignChat && ls.blocked_user.has(String(u.id))) {
    if (observe) return false;
    await remove();
    if (await claim(eventKey)) await guard(() => ban(c, u.id, 0, { reason: 'blacklist', source: 'auto' }));
    return true;
  }

  const denied = await contentRule(c, m, a);
  if (denied && !(await isAdmin())) {
    const why = t(c.notifyLang, `ct.${denied.kind}`);
    if (observe) { if (await claim(eventKey)) await audit(c.id, { op: 'observe', target: String(u.id), reason: `content: ${denied.kind}` }); return false; }
    const done = await remove();
    if (await claim(eventKey)) {
      await audit(c.id, { op: 'delete', target: String(u.id), reason: `content: ${denied.kind}`, result: done ? 'ok' : 'failed' });
      if (denied.warn && !foreignChat) await guard(() => warn(c, u.id, { reason: why, sourceKey: eventKey, source: 'auto' }));
      if (!foreignChat) await notice(c, denied.newbie ? 'n.newbie' : 'n.content', u, { type: why }, thread);
    }
    return done;
  }

  const fl = mod(c, 'antiflood');
  if (fl.on && !edited && !foreignChat) {
    const hit = await flood(c, m, a, fl.cfg).catch(async (e) => { await logError('flood', e, c.id); return null; });
    if (hit && !(await isAdmin())) {
      if (observe) { if (await claim(`f:${c.id}:${u.id}:${hit.slot}`)) { await bump(c, 'flood'); await audit(c.id, { op: 'observe', target: String(u.id), reason: `flood: ${hit.rule}` }); } return false; }
      const done = await remove();
      if (await claim(`f:${c.id}:${u.id}:${hit.slot}`)) { // одно окно — одно нарушение
        await bump(c, 'flood');
        const strikes = await kv.incr(`strike:${c.id}:${u.id}`, 1, { ttl: fl.cfg.strike_hours * 3600 });
        const step = floodStep(strikes, fl.cfg); const reason = t(c.notifyLang, 'rule.flood');
        const minutes = step === 'mute_1' ? fl.cfg.mute_1 : fl.cfg.mute_2; const until = humanDuration(minutes * 60, units(c.notifyLang));
        if (step === 'warn') { await guard(() => warn(c, u.id, { reason, sourceKey: `f:${c.id}:${u.id}:${hit.slot}`, source: 'auto' })); await notice(c, 'n.flood', u, {}, thread); }
        else if (step === 'delete') await audit(c.id, { op: 'delete', target: String(u.id), reason: `flood: ${hit.rule}` });
        else if (step === 'ban') await guard(() => ban(c, u.id, 0, { reason, source: 'auto' }));
        else if ((await guard(() => punish(c, u.id, 'mute', minutes * 60, { reason }))) !== null) await notice(c, 'n.muted', u, { time: until, reason }, thread);
      }
      return done;
    }
  }

  const spam = mod(c, 'antispam'); const ads = mod(c, 'antiads');
  if (edited && !spam.cfg.check_edits) return false;
  const p = await platform();
  const env = {
    lists: ls, counters: spam.on && !edited ? await repeats(c, m, a, spam.cfg) : { dup: 0, mass: 0, media: 0 },
    ownNames: new Set([c.username?.toLowerCase(), p.bot_username?.toLowerCase()].filter(Boolean)), ownIds: new Set([c.id, c.linkedChatId]),
    newcomer: spam.on && (a.links.length > 0 || a.forwarded) && (await joinedRecently(c, u.id, 24)),
  };
  const permitted = ls.ad_permit.has(String(u.id));
  const spamHits = spam.on ? spamSignals(a, spam.cfg, env) : [];
  const adHits = ads.on && !permitted ? adSignals(a, m, ads.cfg, env) : [];
  // Пригласительная ссылка — один признак, а не два: учитываем больший вес.
  const inv = spamHits.find((s) => s.rule === 'invite'); const tme = adHits.find((s) => s.rule === 'tme' && !s.detail);
  if (inv && (permitted || tme)) inv.w = 0;
  const signals = [...spamHits, ...adHits].filter((s) => s.w > 0);
  if (!signals.length) return false;
  const risk = riskOf(signals); const verdict = decide(risk, base);
  if (verdict === 'allow' || (await isAdmin())) return false;
  // Запись «подозрительно» не занимает ключ санкции: после правки сообщение может стать нарушением.
  const first = await claim(verdict === 'log' || observe ? `o:${eventKey}` : eventKey);
  const weightOf = (id) => riskOf(signals.filter((s) => s.mod === id));
  const metric = weightOf('antiads') > weightOf('antispam') ? 'ads' : 'spam';
  const detail = `${risk}: ${signals.map((s) => s.rule).join(', ')}`;
  if (first && verdict !== 'log') await bump(c, metric);
  if (verdict === 'log' || observe) {
    if (first) await audit(c.id, { op: verdict === 'log' ? 'suspicious' : 'observe', target: String(m.sender_chat?.id ?? u.id), reason: detail, result: verdict });
    return false;
  }
  const done = await remove();
  if (!first) return done;
  await audit(c.id, { op: 'delete', target: String(m.sender_chat?.id ?? u.id), reason: detail, result: done ? 'ok' : 'failed' });
  const reason = reasonText(c.notifyLang, signals);
  if (foreignChat) { // от имени канала: предупредить некого, доступна только блокировка канала
    if (verdict === 'restrict') await guard(() => setSenderChatBan(c, m.sender_chat.id, true, { reason: detail }));
    return done;
  }
  if (verdict === 'restrict') {
    const ok = await guard(async () => { await punish(c, u.id, base.restrict_action, base.restrict_minutes * 60, { reason: detail }); return true; });
    if (ok) await notice(c, base.restrict_action === 'mute' ? 'n.muted' : 'n.removed', u, { reason, time: humanDuration(base.restrict_minutes * 60, units(c.notifyLang)) }, thread);
  } else {
    const w = await guard(() => warn(c, u.id, { reason: detail, sourceKey: eventKey, source: 'auto' }));
    if (w) await notice(c, w.action ? 'n.warn_limit' : 'n.warned', u, { reason, count: w.count, limit: w.limit }, thread);
  }
  return done;
}
